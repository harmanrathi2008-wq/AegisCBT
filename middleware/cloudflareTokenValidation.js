import crypto from 'crypto';
import { normalizeCanonicalUrlPath, sanitizeForLog } from '../services/securityUtils.js';

const isProduction = process.env.NODE_ENV === 'production';

/**
 * HRTA Portal — Cloudflare Edge Secret Token Verification Middleware (Layer 1)
 * Validates incoming HTTP requests against the shared secret token injected by
 * Cloudflare Transform Rules (`CLOUDFLARE_SECRET_TOKEN`).
 *
 * Security model (fail-closed in production):
 *   - Production: strictly requires `x-render-secret`, `x-hrta-edge-secret`, or
 *     `x-cloudflare-secret` to match `CLOUDFLARE_SECRET_TOKEN` using constant-time
 *     comparison. Forged `cf-connecting-ip` / `cf-ray` headers without the secret
 *     are always rejected with 403.
 *   - Development/Test: bypassed ONLY when `NODE_ENV === 'development'` or
 *     `NODE_ENV === 'test'`. Unset `NODE_ENV` does NOT trigger the bypass.
 */

const EXEMPT_PATHS = [
  '/api/health',
  '/api/wakeup',
  '/api/keepalive',
  '/internal/system/ping',
  '/.well-known/security.txt',
  '/robots.txt',
  '/favicon.ico'
];

export function verifyCloudflareSecret(req, res, next) {
  // 1. Exempt CORS preflights
  if (req.method === 'OPTIONS') {
    return next();
  }

  // 2. Exempt monitoring / health endpoints only
  const path = normalizeCanonicalUrlPath(req.originalUrl || req.path || '/');
  if (EXEMPT_PATHS.includes(path)) {
    return next();
  }

  // 3. Exempt explicit local development & automated test suites only (never unset NODE_ENV)
  const isDevOrTest = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
  if (isDevOrTest) {
    return next();
  }

  // 4. Check expected secret token configuration
  const expectedSecret = (
    process.env.CLOUDFLARE_SECRET_TOKEN ||
    process.env.CLOUDFLARE_SECRET ||
    process.env.RENDER_SECRET_TOKEN ||
    ''
  ).trim();

  // 5. Read incoming Transform Rule token
  const incomingSecret = (
    req.headers['x-render-secret'] ||
    req.headers['x-hrta-edge-secret'] ||
    req.headers['x-cloudflare-secret'] ||
    ''
  ).trim();

  // 6. Strict production token verification (fail closed — forged cf-ray/cf-connecting-ip headers cannot bypass)
  if (!expectedSecret) {
    console.error(`[EdgeShield] BLOCKED request to ${sanitizeForLog(path, 200)} — CLOUDFLARE_SECRET_TOKEN is not configured in production.`);
    return res.status(403).json({ error: 'Direct origin access forbidden: Edge security policy not satisfied.' });
  }

  if (incomingSecret) {
    try {
      const incomingBuf = Buffer.from(incomingSecret, 'utf8');
      const expectedBuf = Buffer.from(expectedSecret, 'utf8');
      if (incomingBuf.length === expectedBuf.length && crypto.timingSafeEqual(incomingBuf, expectedBuf)) {
        req.cfEdgeVerified = true;
        return next();
      }
    } catch (err) {
      console.warn('[EdgeShield] Edge secret comparison error:', err?.message || 'error');
    }
  }

  console.warn(`[EdgeShield] BLOCKED direct-to-origin or invalid edge secret attempt on ${sanitizeForLog(path, 200)}`);
  return res.status(403).json({ error: 'Direct origin access forbidden: Missing or invalid edge security token.' });
}

export const cloudflareTokenValidation = verifyCloudflareSecret;
