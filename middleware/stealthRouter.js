/**
 * HRTA Shield — Stealth Router & Security Gate Middleware
 * Serves 403 Forbidden WAF HTML pages for all unauthorized browser navigation,
 * probing paths, health checks, and unauthenticated direct access attempts.
 */

import { buildForbiddenHtmlPage } from './errorTemplates.js';
import { normalizeCanonicalUrlPath, matchSecurityPathPrefix, PROBING_PATHS, sanitizeForLog } from '../services/securityUtils.js';

// Probing paths imported from single-source services/securityUtils.js (`PROBING_PATHS`)

export function stealthRouterMiddleware(req, res, next) {
  // Allow preflight OPTIONS requests to pass to CORS handler
  if (req.method === 'OPTIONS') {
    return next();
  }

  const path = normalizeCanonicalUrlPath(req.path || req.originalUrl || '/');
  const acceptHeader = (req.headers['accept'] || '').toLowerCase();
  const fetchMode = req.headers['sec-fetch-mode'];
  const fetchDest = req.headers['sec-fetch-dest'];

  const isDirectBrowserNavigation = (
    fetchMode === 'navigate' ||
    fetchDest === 'document' ||
    acceptHeader.includes('text/html')
  );

  // 1. Probing paths -> Render 404 HTML Security Gate
  const isProbingPath = path.startsWith('/.env.') || matchSecurityPathPrefix(path, PROBING_PATHS) !== null;
  if (isProbingPath) {
    const safeMethod = sanitizeForLog(req.method || 'GET', 12);
    const safeOrigUrl = sanitizeForLog(req.originalUrl || path || '/', 200);
    console.warn(`[Stealth Router] Probing attempt blocked from IP ${sanitizeForLog(req.realIp || req.ip, 64)}: ${safeMethod} ${safeOrigUrl}`);
    return res.status(404).type('html').send(buildForbiddenHtmlPage(req, 'Access Restricted by Edge Security Policy'));
  }

  // Optional strictly-validated Google Search Console verification filename (only when explicitly configured via env)
  const configuredGoogleVerification = String(process.env.GOOGLE_SITE_VERIFICATION_FILE || '').trim().toLowerCase();
  const isConfiguredGoogleVerificationPath =
    /^google[a-f0-9]{16}\.html$/.test(configuredGoogleVerification) &&
    path === `/${configuredGoogleVerification}`;

  // 2. Direct browser navigation on /api/ paths -> Render 404 Stealth Security Gate
  // Frontend SPA routes (/, /login, etc.) pass through to Vite / static SPA handler
  if (
    isDirectBrowserNavigation &&
    path.startsWith('/api/') &&
    !path.startsWith('/.well-known') &&
    path !== '/security.txt' &&
    path !== '/robots.txt' &&
    path !== '/sitemap.xml' &&
    path !== '/llms.txt' &&
    path !== '/hrta-bimi-logo.svg' &&
    !isConfiguredGoogleVerificationPath
  ) {
    const safeMethod = sanitizeForLog(req.method || 'GET', 12);
    console.warn(`[Stealth Router] Direct browser tab navigation to API path blocked from IP ${sanitizeForLog(req.realIp || req.ip, 64)}: ${safeMethod} ${sanitizeForLog(path, 200)}`);
    return res.status(404).type('html').send(buildForbiddenHtmlPage(req, 'Access Restricted by Edge Security Policy'));
  }

  // 3. Verify presence of frontend CSRF/auth header or session cookie for API requests
  const PUBLIC_EXACT_ROUTES = new Set([
    '/api/health',
    '/api/system-status',
    '/api/wakeup',
    '/api/keepalive',
    '/internal/system/ping',
    '/api/admin/login',
    '/api/send-student-otp',
    '/api/send-admin-otp',
    '/api/send-superadmin-otp',
    '/api/verify-otp',
    '/api/verify-mfa',
    '/api/setup-mfa',
    '/api/verify-recaptcha',
    '/api/scorecard/public-verify',
    '/api/public/verify-scorecard',
    '/api/public/published-exams',
    '/api/audit-log',
    '/api/apply-student',
    '/api/apply-student/verify-otp',
    '/api/security/captcha',
    '/api/student/login',
    '/api/student/send-otp',
    '/api/student/verify-otp',
    '/api/system/report-error',
    '/api/proctoring/livekit-webhook',
    '/api/payments/config',
    '/api/razorpay/webhook'
  ]);

  const PUBLIC_PREFIX_ROUTES = [
    '/api/telemetry/',
    '/api/subjective-paper/',
    '/api/aegis/',
    '/api/public/',
    '/api/payments/webhooks/'
  ];

  const isPublicAuthRoute =
    PUBLIC_EXACT_ROUTES.has(path) ||
    PUBLIC_PREFIX_ROUTES.some(prefix => path.startsWith(prefix));

  const hasFrontendHeader = Boolean(
    req.headers['x-hrta-csrf'] === '1' ||
    req.headers['x-csrf-token'] ||
    req.headers['authorization'] ||
    req.headers['x-hrta-telemetry-active'] === '1' ||
    req.headers['x-hrta-trace-id'] ||
    req.cookies?.hrta_session_token ||
    req.cookies?.adminToken ||
    req.cookies?.studentSessionToken ||
    req.cookies?.token
  );

  if (!isPublicAuthRoute && !hasFrontendHeader && path.startsWith('/api')) {
    console.warn(`[Stealth Router] Unauthenticated direct API call missing client headers from IP ${sanitizeForLog(req.realIp || req.ip, 64)}: ${sanitizeForLog(path, 200)}`);
    return res.status(403).json({ error: '403 Forbidden — Direct API access restricted to authorized HRTA client' });
  }

  next();
}
