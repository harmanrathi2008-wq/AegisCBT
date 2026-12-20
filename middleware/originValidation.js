/**
 * HRTA AEGIS — Server-Side Origin & Direct Access Validation Middleware
 * Validates request Origin and Referer headers against env-configured frontend domains
 * (PRIMARY_DOMAIN, FRONTEND_URL, API_DOMAIN, ALLOWED_ORIGINS).
 */

import { isTrustedCorsOrigin, normalizeCanonicalUrlPath } from '../services/securityUtils.js';

export function isAllowedOrigin(origin) {
  if (!origin || typeof origin !== 'string') return false;
  let parsed;
  try {
    parsed = new URL(origin.trim());
  } catch (_) {
    return false;
  }
  if (
    parsed.username || parsed.password || parsed.search || parsed.hash ||
    (parsed.pathname && parsed.pathname !== '/') ||
    !['https:', 'http:', 'capacitor:'].includes(parsed.protocol)
  ) return false;
  if (parsed.protocol === 'capacitor:' && parsed.hostname !== 'localhost') return false;
  const normalizedOrigin = parsed.protocol === 'capacitor:'
    ? `${parsed.protocol}//${parsed.host}`
    : parsed.origin;
  return isTrustedCorsOrigin(normalizedOrigin, {
    env: process.env,
    isDevEnv: process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test'
  });
}

export function serverSideOriginValidation(req, res, next) {
  if (req.method === 'OPTIONS') {
    return next();
  }

  const reqPath = normalizeCanonicalUrlPath(req.originalUrl || req.path || '/');
  const isSafeDocumentOrAssetNav =
    (req.method === 'GET' || req.method === 'HEAD') &&
    !reqPath.startsWith('/api/') &&
    reqPath !== '/api' &&
    !reqPath.startsWith('/internal/');

  const origin = req.headers.origin;
  if (origin && !isAllowedOrigin(origin)) {
    return res.status(403).json({
      error: 'Forbidden Origin',
      message: 'Cross-origin request blocked by Origin Shield. Add your frontend URL to ALLOWED_ORIGINS / FRONTEND_URL in .env.'
    });
  }

  const referer = req.headers.referer;
  if (referer) {
    try {
      const parsed = new URL(referer);
      if (!isSafeDocumentOrAssetNav && !isAllowedOrigin(parsed.origin)) {
        return res.status(403).json({
          error: 'Forbidden Referer',
          message: 'Cross-origin request blocked by Origin Shield. Add your frontend URL to ALLOWED_ORIGINS / FRONTEND_URL in .env.'
        });
      }
    } catch (_) {
      return res.status(403).json({
        error: 'Forbidden Referer',
        message: 'Malformed Referer header blocked by Origin Shield.'
      });
    }
  }

  return next();
}
