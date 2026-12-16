/**
 * HRTA Portal — Automated Probing & Reconnaissance Protection Middleware
 * Intercepts common automated security scanner attempts, hidden file requests,
 * and unknown sensitive endpoint probes, returning 403 Forbidden without leaking server info.
 */

import { pushSecurityEvent } from '../services/securityEventQueue.js';
import { extractRealClientIp } from './blockManager.js';

const PROBING_PATHS = [
  '/.env',
  '/.git',
  '/.aws',
  '/config',
  '/phpmyadmin',
  '/wp-admin',
  '/wp-login',
  '/wp-config',
  '/xmlrpc.php',
  '/actuator',
  '/swagger',
  '/v2/',
  '/api/test',
  '/random',
  '/shell',
  '/eval',
  '/console',
  '/server-status',
  '/database',
  '/db',
  '/index.php',
  '/setup.php',
  '/.htaccess'
];

export function probingProtectionMiddleware(req, res, next) {
  if (req.method === 'OPTIONS') {
    return next();
  }

  const path = (req.path || '').toLowerCase();

  // Check exact matches, prefixes, or dotted .env variants (/.env.local, /.env.production, etc.)
  const isProbingAttempt = path.startsWith('/.env.') || PROBING_PATHS.some(probingPath => {
    if (probingPath.endsWith('/')) {
      return path.startsWith(probingPath);
    }
    return path === probingPath || path.startsWith(probingPath + '/');
  });

  if (isProbingAttempt) {
    const clientIp = req.realIp || extractRealClientIp(req) || 'unknown';
    console.warn(`[Probing Blocked] Automated scanner path detected from IP ${clientIp}: ${req.method} ${req.originalUrl}`);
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
