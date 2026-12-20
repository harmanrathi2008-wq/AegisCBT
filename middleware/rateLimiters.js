import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { createExpressRateLimitRedisStore, distributedIncrWithWindow } from '../services/distributedStore.js';
import { extractRealClientIp } from './blockManager.js';
import { buildIdentityWeightedRateLimitKey, extractCandidateIdentityKey, NatAwareDualBucketLimiter } from '../services/natAwareRateLimit.js';
import { normalizeCanonicalUrlPath } from '../services/securityUtils.js';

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
 * Wraps an identity-weighted rate limiter with a secondary distributed per-IP NAT ceiling
 * so spoofable headers (X-Session-Id, X-Application-Id) cannot grant infinite unthrottled requests from one IP.
 */
function withNatIpCeiling(limiter, { prefix, windowMs = 60_000, getIpMax, statusCode = 429, buildErrorBody, skipFn = null } = {}) {
  const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
  const localLimiter = new NatAwareDualBucketLimiter({
    windowMs,
    identityMax: 100_000,
    ipMax: typeof getIpMax === 'function' ? getIpMax() : 2000,
    anonymousIpMax: typeof getIpMax === 'function' ? getIpMax() : 2000
  });
  localNatLimiters.add(localLimiter);

  const wrapped = async (req, res, next) => {
    if (typeof skipFn === 'function' && skipFn(req)) {
      return next();
    }
    try {
      const ip = getClientIp(req);
      const ipMax = Math.max(1, Number(typeof getIpMax === 'function' ? getIpMax(req) : 2000) || 2000);
      const redisRes = await distributedIncrWithWindow(`nat_ip:${prefix}:${ip}`, windowSec);
      let count = redisRes && redisRes.backend !== 'redis_unavailable' ? Number(redisRes.count || 0) : 0;
      if (!redisRes || redisRes.backend === 'redis_unavailable') {
        const localRes = localLimiter._consume(`ip:${ip}`, ipMax, Date.now());
        count = localRes.count;
      }
      if (count > ipMax) {
        const retrySec = windowSec;
        res.setHeader('Retry-After', String(retrySec));
        const body = typeof buildErrorBody === 'function'
          ? buildErrorBody(req, res, retrySec)
          : { error: 'Network rate limit exceeded. Please wait before retrying.' };
        return res.status(statusCode).json(body);
      }
    } catch (_) {
      // Fall through to primary limiter on telemetry store errors
    }
    return limiter(req, res, next);
  };

  if (typeof limiter.resetKey === 'function') {
    wrapped.resetKey = limiter.resetKey.bind(limiter);
  }
  if (typeof limiter.getKey === 'function') {
    wrapped.getKey = limiter.getKey.bind(limiter);
  }
  return wrapped;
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
    (url.startsWith('/api/student/exams/') && url !== '/api/student/exams/subjective-upload') ||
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

// General rate limiter for standard API routes.
// NAT-safe: weights verified user/session identity above IP, with a secondary per-IP NAT ceiling.
const baseApiLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: (req) => {
    const cleanPath = normalizeCanonicalUrlPath(req?.originalUrl || req?.path || '/');
    if (cleanPath.startsWith('/api/admin/')) {
      return req.user?.id ? 600 : 120;
    }
    const hasIdentity = Boolean(extractCandidateIdentityKey(req));
    return hasIdentity
      ? (Number(process.env.API_IDENTITY_MAX_PER_MIN) || 120)
      : (Number(process.env.API_NAT_IP_MAX_PER_MIN) || 2000);
  },
  store: createExpressRateLimitRedisStore({ prefix: 'api', windowMs: 60 * 1000 }),
  keyGenerator: (req) => buildIdentityWeightedRateLimitKey(req, getClientIp, 'api'),
  validate: { default: true, xForwardedForHeader: false },
  message: { error: 'Too many requests for this session/network, please try again after 1 minute.' },
  standardHeaders: true,
  legacyHeaders: false,
  skip: isExamOrTelemetryRoute,
});

export const apiLimiter = withNatIpCeiling(baseApiLimiter, {
  prefix: 'api',
  windowMs: 60 * 1000,
  skipFn: isExamOrTelemetryRoute,
  getIpMax: () => Number(process.env.API_NAT_IP_MAX_PER_MIN) || 2000,
  buildErrorBody: () => ({ error: 'Too many requests for this session/network, please try again after 1 minute.' })
});

// Auth / Onboarding Route Rate Limiter (Exam-Hall NAT-Safe)
const baseAuthLimiter = rateLimit({
  windowMs: 60 * 1000, // 60-second rolling window
  max: (req) => {
    const hasIdentity = Boolean(extractCandidateIdentityKey(req));
    return hasIdentity
      ? (Number(process.env.AUTH_IDENTITY_MAX_PER_MIN) || 15)
      : (Number(process.env.AUTH_NAT_IP_MAX_PER_MIN) || 3000);
  },
  store: createExpressRateLimitRedisStore({ prefix: 'auth', windowMs: 60 * 1000 }),
  skip: (req) => req.method === 'OPTIONS' || req.method === 'HEAD',
  validate: { default: true, xForwardedForHeader: false },
  keyGenerator: (req) => buildIdentityWeightedRateLimitKey(req, getClientIp, 'auth'),
  statusCode: 429,
  message: (req, res) => ({
    error: 'Too Many Requests',
    code: 'AUTH_RATE_LIMIT_EXCEEDED',
    message: 'Too many authentication attempts for this candidate account. Please wait 60 seconds before retrying.',
    retryAfter: Math.ceil(res.getHeader('RateLimit-Reset') || 60),
  }),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
});

export const authLimiter = withNatIpCeiling(baseAuthLimiter, {
  prefix: 'auth',
  windowMs: 60 * 1000,
  skipFn: (req) => req.method === 'OPTIONS' || req.method === 'HEAD',
  getIpMax: () => Number(process.env.AUTH_NAT_IP_MAX_PER_MIN) || 3000,
  buildErrorBody: (_req, _res, retrySec) => ({
    error: 'Too Many Requests',
    code: 'AUTH_RATE_LIMIT_EXCEEDED',
    message: 'Too many authentication attempts from this network. Please wait 60 seconds before retrying.',
    retryAfter: retrySec
  })
});

// Dedicated strict rate limiter for admin and superadmin auth/OTP operations (strictly IP-bound against header spoofing)
const baseAdminAuthLimiter = rateLimit({
  windowMs: 60 * 1000, // 60-second rolling window
  max: 12,             // Maximum 12 requests per 60-second window (Strict Brute-Force Shield)
  store: createExpressRateLimitRedisStore({ prefix: 'admin_auth', windowMs: 60 * 1000 }),
  skip: (req) => req.method === 'OPTIONS' || req.method === 'HEAD',
  validate: { default: true, xForwardedForHeader: false },
  keyGenerator: (req) => `admin_auth:ip:${getClientIp(req)}`,
  statusCode: 429,
  message: (req, res) => ({
    error: 'Too Many Requests',
    code: 'ADMIN_AUTH_RATE_LIMIT_EXCEEDED',
    message: 'Too many administrative login attempts. Please wait 60 seconds before retrying.',
    retryAfter: Math.ceil(res.getHeader('RateLimit-Reset') || 60),
  }),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
});

export const adminAuthLimiter = withNatIpCeiling(baseAdminAuthLimiter, {
  prefix: 'admin_auth',
  windowMs: 60 * 1000,
  skipFn: (req) => req.method === 'OPTIONS' || req.method === 'HEAD',
  getIpMax: () => Number(process.env.ADMIN_AUTH_IP_MAX_PER_MIN) || 20,
  buildErrorBody: (_req, _res, retrySec) => ({
    error: 'Too Many Requests',
    code: 'ADMIN_AUTH_RATE_LIMIT_EXCEEDED',
    message: 'Too many administrative login attempts. Please wait 60 seconds before retrying.',
    retryAfter: retrySec
  })
});

// Limiter for expensive database queries or file upload requests (identity-weighted + NAT IP ceiling)
const baseHeavyRequestLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: (req) => {
    const cleanPath = normalizeCanonicalUrlPath(req?.originalUrl || req?.path || '/');
    if (cleanPath.startsWith('/api/admin/')) return 300;
    return extractCandidateIdentityKey(req) ? 40 : 250;
  },
  store: createExpressRateLimitRedisStore({ prefix: 'heavy', windowMs: 60 * 1000 }),
  keyGenerator: (req) => buildIdentityWeightedRateLimitKey(req, getClientIp, 'heavy'),
  validate: { default: true, xForwardedForHeader: false },
  message: { error: 'Rate limit exceeded for heavy operations. Please slow down.' },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === 'OPTIONS',
});

export const heavyRequestLimiter = withNatIpCeiling(baseHeavyRequestLimiter, {
  prefix: 'heavy',
  windowMs: 60 * 1000,
  skipFn: (req) => req.method === 'OPTIONS',
  getIpMax: (req) => (normalizeCanonicalUrlPath(req?.originalUrl || req?.path || '/').startsWith('/api/admin/') ? 600 : (Number(process.env.HEAVY_NAT_IP_MAX_PER_MIN) || 1000)),
  buildErrorBody: () => ({ error: 'Rate limit exceeded for heavy operations. Please slow down.' })
});

// Pre-body-parser per-IP rate limiter for multi-MB JSON upload endpoints (mitigates unauthenticated 15–25MB DoS)
const baseHeavyUploadPreParseLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: () => Number(process.env.HEAVY_UPLOAD_IP_MAX_PER_MIN) || 60,
  store: createExpressRateLimitRedisStore({ prefix: 'heavy_upload_pre', windowMs: 60 * 1000 }),
  keyGenerator: (req) => `heavy_upload_pre:ip:${getClientIp(req)}`,
  validate: { default: true, xForwardedForHeader: false },
  message: { error: 'Too many large upload requests from this network. Please wait a minute before retrying.' },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === 'OPTIONS' || req.method === 'HEAD' || req.method === 'GET',
});

export const heavyUploadPreParseLimiter = withNatIpCeiling(baseHeavyUploadPreParseLimiter, {
  prefix: 'heavy_upload_pre',
  windowMs: 60 * 1000,
  skipFn: (req) => req.method === 'OPTIONS' || req.method === 'HEAD' || req.method === 'GET',
  getIpMax: () => Number(process.env.HEAVY_UPLOAD_IP_MAX_PER_MIN) || 60,
  buildErrorBody: () => ({ error: 'Too many large upload requests from this network. Please wait a minute before retrying.' })
});

// Submission retry protection (NAT-safe): keyed by candidate identity + generous exam-hall IP ceiling
const baseSubmitExamLimiter = rateLimit({
  windowMs: 30 * 1000,
  max: (req) => (extractCandidateIdentityKey(req) ? 20 : 500),
  store: createExpressRateLimitRedisStore({ prefix: 'submit_exam', windowMs: 30 * 1000 }),
  keyGenerator: (req) => buildIdentityWeightedRateLimitKey(req, getClientIp, 'submit'),
  validate: { default: true, xForwardedForHeader: false },
  message: { error: 'Too many exam submission requests. Please retry shortly.' },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === 'OPTIONS',
});

export const submitExamLimiter = withNatIpCeiling(baseSubmitExamLimiter, {
  prefix: 'submit_exam',
  windowMs: 30 * 1000,
  skipFn: (req) => req.method === 'OPTIONS',
  getIpMax: () => Number(process.env.SUBMIT_NAT_IP_MAX_PER_30S) || 1500,
  buildErrorBody: () => ({ error: 'Too many exam submission requests. Please retry shortly.' })
});

// Dedicated rate limiter for private 24/7 internal wake-up / heartbeat endpoint
export const wakeupLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute window
  max: 120, // max 120 requests per 60s per IP
  store: createExpressRateLimitRedisStore({ prefix: 'wakeup', windowMs: 60 * 1000 }),
  keyGenerator: getClientIp,
  validate: { default: true, xForwardedForHeader: false },
  message: { error: 'Too Many Requests' },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === 'OPTIONS',
});

// Public Student Application & OTP Limiters (Durable, Horizontal-Scale)
import { createDurableRateLimiter, hashRateLimitIdentifier } from '../services/rateLimiterService.js';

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
  windowSeconds: 60, // 1 minute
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
// Calibrated to allow candidates & invigilators plenty of headroom for camera switching & reconnects
// while preventing DoS flooding of LiveKit JWT token minting.
export const livekitTokenLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minutes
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
