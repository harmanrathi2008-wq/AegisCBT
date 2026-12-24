/**
 * HRTA Portal — Automated Probing & Reconnaissance Protection Middleware
 * Intercepts common automated security scanner attempts, hidden file requests,
 * and unknown sensitive endpoint probes, returning 403 Forbidden without leaking server info.
 */

import { pushSecurityEvent } from '../services/securityEventQueue.js';
import { extractRealClientIp } from './blockManager.js';
import { normalizeCanonicalUrlPath, isProbingAttemptPath } from '../services/securityUtils.js';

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
    const safeMethod = String(req.method || 'GET').replace(/[\r\n\x00-\x1F\x7F]/g, '').slice(0, 12);
    const safeOrigUrl = String(req.originalUrl || path || '/').replace(/[\r\n\x00-\x1F\x7F]/g, '').slice(0, 200);
    console.warn(`[Probing Blocked] Automated scanner path detected from IP ${clientIp}: ${safeMethod} ${safeOrigUrl}`);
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
