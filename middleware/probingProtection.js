/**
 * HRTA Portal — Automated Probing & Reconnaissance Protection Middleware
 * Intercepts common automated security scanner attempts, hidden file requests,
 * and unknown sensitive endpoint probes, returning 403 Forbidden without leaking server info.
 */

import { pushSecurityEvent } from '../services/securityEventQueue.js';
import { extractRealClientIp } from './blockManager.js';
import { normalizeCanonicalUrlPath, isProbingAttemptPath, sanitizeForLog } from '../services/securityUtils.js';

// Reconnaissance probing routes live in services/securityUtils.js (`PROBING_PATHS`)

export function probingProtectionMiddleware(req, res, next) {
  if (req.method === 'OPTIONS') {
    return next();
  }

  const path = normalizeCanonicalUrlPath(req.path || req.originalUrl || '/');

  // Check exact matches, prefixes, or dotted .env variants (/.env.local, /.env.production, etc.)
  const isProbingAttempt = isProbingAttemptPath(path);

  if (isProbingAttempt) {
    const clientIp = req.realIp || extractRealClientIp(req) || 'unknown';
    const safeMethod = sanitizeForLog(req.method || 'GET', 12);
    const safeOrigUrl = sanitizeForLog(req.originalUrl || path || '/', 200);
    console.warn(`[Probing Blocked] Automated scanner path detected from IP ${sanitizeForLog(clientIp, 64)}: ${safeMethod} ${safeOrigUrl}`);
    pushSecurityEvent({
      severity: 'high',
      alert_type: 'PROBING_ATTEMPT',
      description: `Automated reconnaissance probe blocked: ${req.method} ${path}`,
      ip_address: clientIp,
      metadata: {
        path: req.originalUrl || path,
        method: req.method,
        userAgent: req.headers?.['user-agent'] || ''
      }
    });
    return res.status(403).json({ error: 'Access Denied' });
  }

  next();
}
