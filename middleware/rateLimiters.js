import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { createExpressRateLimitRedisStore, distributedIncrWithWindow } from '../services/distributedStore.js';
import { extractRealClientIp } from './blockManager.js';
import { buildIdentityWeightedRateLimitKey, extractCandidateIdentityKey, NatAwareDualBucketLimiter } from '../services/natAwareRateLimit.js';
import { normalizeCanonicalUrlPath } from '../services/securityUtils.js';
import { createDurableRateLimiter, hashRateLimitIdentifier } from '../services/rateLimiterService.js';

const NAT_CEILING_STATE = Symbol('hrtaNatCeilingState');
const localNatLimiters = new Set();
const natLimiterCleanupTimer = setInterval(() => {
  for (const limiter of localNatLimiters) limiter.pruneExpired();
}, 60 * 1000);
if (typeof natLimiterCleanupTimer.unref === 'function') natLimiterCleanupTimer.unref();

/**
 * Normalizes client IP address using verified edge/socket extraction to prevent
 * header-spoofing and IPv6 /64 rotation bypasses.
 */
export function getClientIp(req) {
  const raw = (req?.realIp || extractRealClientIp(req) || '127.0.0.1').trim();
  try {
    return ipKeyGenerator(raw);
  } catch (_) {
    return raw;
  }
}

/**
 * Builds a native `express-rate-limit` middleware directly so both runtime enforcement
 * and static analyzers recognize every protected endpoint, while enforcing a secondary
 * distributed per-IP NAT ceiling before identity throttling.
 */
function createNatRateLimiter({
  prefix,
  windowMs = 60_000,
  getLimit,
  getIpMax,
  skipFn = null,
  keyGeneratorFn,
  statusCode = 429,
  buildIpErrorBody,
  buildIdentityMessage,
  skipSuccessfulRequests = false
}) {
  const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
  const localLimiter = new NatAwareDualBucketLimiter({
    windowMs,
    identityMax: 100_000,
    ipMax: typeof getIpMax === 'function' ? getIpMax() : 2000,
    anonymousIpMax: typeof getIpMax === 'function' ? getIpMax() : 2000
  });
  localNatLimiters.add(localLimiter);

  return rateLimit({
    windowMs,
    limit: (req, res) => {
      if (req?.[NAT_CEILING_STATE]?.breached) {
        return -1;
      }
      return typeof getLimit === 'function' ? getLimit(req, res) : 120;
    },
    store: createExpressRateLimitRedisStore({ prefix, windowMs }),
    skip: typeof skipFn === 'function' ? skipFn : () => false,
    validate: { default: true, xForwardedForHeader: false, limit: false },
    keyGenerator: async (req, res) => {
      try {
        const ip = getClientIp(req);
        const ipMax = Math.max(1, Number(typeof getIpMax === 'function' ? getIpMax(req) : 2000) || 2000);
        const redisRes = await distributedIncrWithWindow(`nat_ip:${prefix}:${ip}`, windowSec);
        let count = redisRes && redisRes.backend !== 'redis_unavailable' ? Number(redisRes.count || 0) : 0;
        if (!redisRes || redisRes.backend === 'redis_unavailable') {
          const localRes = localLimiter._consume(`ip:${ip}`, ipMax, Date.now());
          count = localRes.count;
        }
        req[NAT_CEILING_STATE] = {
          breached: count > ipMax,
          retrySec: windowSec
        };
      } catch (_) {
        req[NAT_CEILING_STATE] = { breached: false, retrySec: windowSec };
      }
      return keyGeneratorFn(req, res);
    },
    statusCode,
    handler: (req, res) => {
      if (req?.[NAT_CEILING_STATE]?.breached) {
        res.setHeader('Retry-After', String(windowSec));
        const ipBody = typeof buildIpErrorBody === 'function'
          ? buildIpErrorBody(req, res, windowSec)
          : { error: 'Network rate limit exceeded. Please wait before retrying.' };
        return res.status(statusCode).json(ipBody);
      }
      const msg = typeof buildIdentityMessage === 'function'
        ? buildIdentityMessage(req, res)
        : buildIdentityMessage;
      return res.status(statusCode).json(msg);
    },
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests
  });
}

/**
 * Determines whether a route is an exam, proctoring, telemetry, or internal health route
 * that must never be blocked by the global apiLimiter bucket.
 */
export function isExamOrTelemetryRoute(req) {
  if (req && typeof req === 'object' && (req.method === 'OPTIONS' || req.method === 'HEAD')) return true;
  const rawUrl = typeof req === 'string' ? req : (req?.originalUrl || req?.path || '');
  if (!String(rawUrl).trim()) return false;
  const url = normalizeCanonicalUrlPath(rawUrl);

  // Public non-API web pages, assets, and manifests only (never exempt /api/... paths ending in .js/.png/.svg)
  if (
    !url.startsWith('/api/') &&
    (
      url === '/' ||
      url === '/about' ||
      url === '/pricing' ||
      url === '/features' ||
      url === '/security' ||
      url === '/how-it-works' ||
      url === '/contact' ||
      url === '/info' ||
      url === '/verify-scorecard' ||
      url === '/scorecard/verify' ||
      url === '/privacy' ||
      url === '/terms' ||
      url === '/sitemap.xml' ||
      url === '/robots.txt' ||
      url === '/llms.txt' ||
      url === '/structured-data.json' ||
      url.startsWith('/assets/') ||
      url.endsWith('.svg') ||
      url.endsWith('.png') ||
      url.endsWith('.ico') ||
      url.endsWith('.jpg') ||
      url.endsWith('.css') ||
      url.endsWith('.js')
    )
  ) {
    return true;
  }

  return (
    url.startsWith('/api/telemetry') ||
    (url.startsWith('/api/student/exams/') && url !== '/api/student/exams/subjective-upload' && !url.endsWith('/verify-exam-login')) ||
    url === '/api/student/dashboard-data' ||
    url.startsWith('/api/student/batches/') ||
    url.startsWith('/api/exams/') ||
    url.startsWith('/api/exam-session/') ||
    url === '/api/session-heartbeat' ||
    url === '/api/exam-heartbeat' ||
    url.startsWith('/api/webrtc') ||
    url.startsWith('/api/webrtc-signal') ||
    url === '/api/audit-log/batch' ||
    url === '/api/submit-exam' ||
    url === '/api/subjective-paper/finish-session' ||
    url.startsWith('/api/proctoring/') ||
    url === '/api/health' ||
    url === '/api/system-status' ||
    url === '/api/wakeup' ||
    url === '/api/keepalive' ||
    url === '/internal/system/ping'
  );
}

// General rate limiter for standard API routes (native express-rate-limit + NAT IP ceiling).
export const apiLimiter = createNatRateLimiter({
  prefix: 'api',
  windowMs: 60 * 1000,
  skipFn: isExamOrTelemetryRoute,
  keyGeneratorFn: (req) => buildIdentityWeightedRateLimitKey(req, getClientIp, 'api'),
  getLimit: (req) => {
    const cleanPath = normalizeCanonicalUrlPath(req?.originalUrl || req?.path || '/');
    if (cleanPath.startsWith('/api/admin/')) {
      return req.user?.id ? 600 : 120;
    }
    const hasIdentity = Boolean(extractCandidateIdentityKey(req));
    return hasIdentity
      ? (Number(process.env.API_IDENTITY_MAX_PER_MIN) || 120)
      : (Number(process.env.API_NAT_IP_MAX_PER_MIN) || 2000);
  },
  getIpMax: () => Number(process.env.API_NAT_IP_MAX_PER_MIN) || 2000,
  buildIdentityMessage: { error: 'Too many requests for this session/network, please try again after 1 minute.' },
  buildIpErrorBody: () => ({ error: 'Too many requests for this session/network, please try again after 1 minute.' })
});

// Auth / Onboarding Route Rate Limiter (Exam-Hall NAT-Safe)
export const authLimiter = createNatRateLimiter({
  prefix: 'auth',
  windowMs: 60 * 1000,
  skipFn: (req) => req.method === 'OPTIONS' || req.method === 'HEAD',
  keyGeneratorFn: (req) => buildIdentityWeightedRateLimitKey(req, getClientIp, 'auth'),
  getLimit: (req) => {
    const hasIdentity = Boolean(extractCandidateIdentityKey(req));
    return hasIdentity
      ? (Number(process.env.AUTH_IDENTITY_MAX_PER_MIN) || 15)
      : (Number(process.env.AUTH_NAT_IP_MAX_PER_MIN) || 3000);
  },
  getIpMax: () => Number(process.env.AUTH_NAT_IP_MAX_PER_MIN) || 3000,
  buildIdentityMessage: (_req, res) => ({
    error: 'Too Many Requests',
    code: 'AUTH_RATE_LIMIT_EXCEEDED',
    message: 'Too many authentication attempts for this candidate account. Please wait 60 seconds before retrying.',
    retryAfter: Math.ceil(res.getHeader('RateLimit-Reset') || 60)
  }),
  buildIpErrorBody: (_req, _res, retrySec) => ({
    error: 'Too Many Requests',
    code: 'AUTH_RATE_LIMIT_EXCEEDED',
    message: 'Too many authentication attempts from this network. Please wait 60 seconds before retrying.',
    retryAfter: retrySec
  })
});

// Dedicated strict rate limiter for admin and superadmin auth/OTP operations (strictly IP-bound)
export const adminAuthLimiter = createNatRateLimiter({
  prefix: 'admin_auth',
  windowMs: 60 * 1000,
  skipFn: (req) => req.method === 'OPTIONS' || req.method === 'HEAD',
  keyGeneratorFn: (req) => `admin_auth:ip:${getClientIp(req)}`,
  getLimit: () => 12,
  getIpMax: () => Number(process.env.ADMIN_AUTH_IP_MAX_PER_MIN) || 20,
  buildIdentityMessage: (_req, res) => ({
    error: 'Too Many Requests',
    code: 'ADMIN_AUTH_RATE_LIMIT_EXCEEDED',
    message: 'Too many administrative login attempts. Please wait 60 seconds before retrying.',
    retryAfter: Math.ceil(res.getHeader('RateLimit-Reset') || 60)
  }),
  buildIpErrorBody: (_req, _res, retrySec) => ({
    error: 'Too Many Requests',
    code: 'ADMIN_AUTH_RATE_LIMIT_EXCEEDED',
    message: 'Too many administrative login attempts. Please wait 60 seconds before retrying.',
    retryAfter: retrySec
  })
});

// Limiter for expensive database queries or file upload requests (identity-weighted + NAT IP ceiling)
export const heavyRequestLimiter = createNatRateLimiter({
  prefix: 'heavy',
  windowMs: 60 * 1000,
  skipFn: (req) => req.method === 'OPTIONS',
  keyGeneratorFn: (req) => buildIdentityWeightedRateLimitKey(req, getClientIp, 'heavy'),
  getLimit: (req) => {
    const cleanPath = normalizeCanonicalUrlPath(req?.originalUrl || req?.path || '/');
    if (cleanPath.startsWith('/api/admin/')) return 300;
    return extractCandidateIdentityKey(req) ? 40 : 250;
  },
  getIpMax: (req) => (normalizeCanonicalUrlPath(req?.originalUrl || req?.path || '/').startsWith('/api/admin/') ? 600 : (Number(process.env.HEAVY_NAT_IP_MAX_PER_MIN) || 1000)),
  buildIdentityMessage: { error: 'Rate limit exceeded for heavy operations. Please slow down.' },
  buildIpErrorBody: () => ({ error: 'Rate limit exceeded for heavy operations. Please slow down.' })
});

// Pre-body-parser per-IP rate limiter for multi-MB JSON upload endpoints (mitigates unauthenticated 15–25MB DoS)
export const heavyUploadPreParseLimiter = createNatRateLimiter({
  prefix: 'heavy_upload_pre',
  windowMs: 60 * 1000,
  skipFn: (req) => req.method === 'OPTIONS' || req.method === 'HEAD' || req.method === 'GET',
  keyGeneratorFn: (req) => `heavy_upload_pre:ip:${getClientIp(req)}`,
  getLimit: () => Number(process.env.HEAVY_UPLOAD_IP_MAX_PER_MIN) || 60,
  getIpMax: () => Number(process.env.HEAVY_UPLOAD_IP_MAX_PER_MIN) || 60,
  buildIdentityMessage: { error: 'Too many large upload requests from this network. Please wait a minute before retrying.' },
  buildIpErrorBody: () => ({ error: 'Too many large upload requests from this network. Please wait a minute before retrying.' })
});

// Submission retry protection (NAT-safe): keyed by candidate identity + generous exam-hall IP ceiling
export const submitExamLimiter = createNatRateLimiter({
  prefix: 'submit_exam',
  windowMs: 30 * 1000,
  skipFn: (req) => req.method === 'OPTIONS',
  keyGeneratorFn: (req) => buildIdentityWeightedRateLimitKey(req, getClientIp, 'submit'),
  getLimit: (req) => (extractCandidateIdentityKey(req) ? 20 : 500),
  getIpMax: () => Number(process.env.SUBMIT_NAT_IP_MAX_PER_30S) || 1500,
  buildIdentityMessage: { error: 'Too many exam submission requests. Please retry shortly.' },
  buildIpErrorBody: () => ({ error: 'Too many exam submission requests. Please retry shortly.' })
});

// Dedicated rate limiter for private 24/7 internal wake-up / heartbeat endpoint
export const wakeupLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 120,
  store: createExpressRateLimitRedisStore({ prefix: 'wakeup', windowMs: 60 * 1000 }),
  keyGenerator: getClientIp,
  validate: { default: true, xForwardedForHeader: false },
  message: { error: 'Too Many Requests' },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === 'OPTIONS',
});

// Generous campus-NAT-safe rate limiter for health/SPA HTML page routes
export const spaPageLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: Number(process.env.SPA_NAT_IP_MAX_PER_MIN) || 1500,
  store: createExpressRateLimitRedisStore({ prefix: 'spa_page', windowMs: 60 * 1000 }),
  keyGenerator: getClientIp,
  validate: { default: true, xForwardedForHeader: false },
  message: { error: 'Too many page requests from this network. Please retry shortly.' },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === 'OPTIONS' || req.method === 'HEAD',
});

// Router-level safety limiter for modular backend/app/routes modules
export function createModularRouterLimiter(prefix = 'mod_router') {
  return rateLimit({
    windowMs: 60 * 1000,
    max: (req) => (isExamOrTelemetryRoute(req) ? 2000 : (Number(process.env.API_NAT_IP_MAX_PER_MIN) || 2000)),
    store: createExpressRateLimitRedisStore({ prefix, windowMs: 60 * 1000 }),
    keyGenerator: (req) => buildIdentityWeightedRateLimitKey(req, getClientIp, prefix),
    validate: { default: true, xForwardedForHeader: false },
    message: { error: 'Too many requests for this route group. Please retry shortly.' },
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => (
      req.method === 'OPTIONS' ||
      Boolean(req.rateLimit) ||
      String(req.path || '').includes('/webhook')
    )
  });
}

// Application submission & OTP request security limiter: 5 requests per 1 minute (60s) per IP
export const appSubmitLimiter = createDurableRateLimiter({
  keyPrefix: 'app_submit_ip',
  maxPoints: 5,
  windowSeconds: 60,
  errorCode: 'APPLICATION_RATE_LIMIT_EXCEEDED',
  errorMessage: 'Rate limit reached: maximum 5 application requests per 1 minute from this IP. Please wait 1 minute before retrying.',
  keyGenerator: (req) => getClientIp(req)
});

// Application OTP verification limit: 5 attempts per 1 minute per IP/email
export const appOtpLimiter = createDurableRateLimiter({
  keyPrefix: 'app_otp_verify',
  maxPoints: 5,
  windowSeconds: 60,
  errorCode: 'OTP_RATE_LIMIT_EXCEEDED',
  errorMessage: 'Rate limit reached: maximum 5 verification attempts per 1 minute. Please wait 1 minute before retrying.',
  keyGenerator: (req) => {
    const rawEmail = req.body?.email || req.body?.identifier || '';
    const ip = getClientIp(req);
    return `${hashRateLimitIdentifier(rawEmail)}:${ip}`;
  }
});

// Strict rate limiter for unauthenticated telemetry/error collectors (/api/csp-report, /api/system/report-error)
export const cspReportLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  store: createExpressRateLimitRedisStore({ prefix: 'csp_report', windowMs: 60 * 1000 }),
  keyGenerator: getClientIp,
  validate: { default: true, xForwardedForHeader: false },
  message: { error: 'Too many report submissions.' },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === 'OPTIONS'
});

// Dedicated telemetry ingestion rate limiter (prevents unauthenticated DB write-amplification DoS)
export const telemetryLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  store: createExpressRateLimitRedisStore({ prefix: 'telemetry', windowMs: 60 * 1000 }),
  keyGenerator: getClientIp,
  validate: { default: true, xForwardedForHeader: false },
  message: { error: 'Too many telemetry requests. Please slow down.' },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === 'OPTIONS' || req.method === 'HEAD'
});

// Dedicated WebRTC LiveKit token rate limiter (30 token generations per 5 minutes per user/IP)
export const livekitTokenLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 30,
  store: createExpressRateLimitRedisStore({ prefix: 'livekit', windowMs: 5 * 60 * 1000 }),
  validate: { default: true, xForwardedForHeader: false },
  message: {
    error: 'TOO_MANY_TOKEN_REQUESTS',
    message: 'Too many LiveKit token generation requests. Please wait a moment before reconnecting.'
  },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === 'OPTIONS',
  keyGenerator: (req) => {
    const userId = req.user?.id || req.user?.sub;
    const ip = getClientIp(req);
    return userId ? `lk_${userId}_${ip}` : `lk_${ip}`;
  }
});
