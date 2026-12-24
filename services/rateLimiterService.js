/**
 * HRTA Portal — Shared Durable Rate Limiter Service
 * Backed by PostgreSQL atomic check_rate_limit function with horizontal scale support.
 */

import crypto from 'crypto';
import { extractRealClientIp } from '../middleware/blockManager.js';
import {
  isRedisConfigured,
  distributedIncrWithWindow,
  distributedGetJson,
  distributedSetJson,
  distributedDel,
  setBoundedMapEntry
} from './distributedStore.js';
import { sanitizeForLog } from './securityUtils.js';

const MAX_FALLBACK_BUCKETS = 100_000;
const MAX_LOCKOUT_ENTRIES = 100_000;

// Bounded in-memory fallback bucket for test environments or temporary Redis/DB disconnections
const fallbackMemoryBuckets = new Map();
const fallbackBucketCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, record] of fallbackMemoryBuckets.entries()) {
    if (!record || record.expireAt <= now) fallbackMemoryBuckets.delete(key);
  }
}, 60_000);
if (typeof fallbackBucketCleanupTimer.unref === 'function') fallbackBucketCleanupTimer.unref();

/**
 * Atomic rate limit checker
 * Priority: 1) Upstash Redis (sub-ms, offloads Postgres at 100k RPS) -> 2) Postgres RPC -> 3) Bounded RAM
 * @param {Object} params
 * @param {string} params.key - Unique rate-limit identifier e.g. "app_submit:ip:1.2.3.4"
 * @param {number} params.maxPoints - Maximum requests allowed in window
 * @param {number} params.windowSeconds - Window duration in seconds
 * @param {Object} [params.supabaseAdmin] - Supabase service-role client
 * @returns {Promise<{ allowed: boolean, points: number, remaining: number, resetAt: Date, retryAfter: number }>}
 */
export async function checkRateLimit({ key, maxPoints, windowSeconds, supabaseAdmin }) {
  const now = Date.now();

  // 1. Distributed Redis fast path (prevents PostgreSQL write amplification under 100k concurrency)
  if (isRedisConfigured()) {
    try {
      const redisRes = await distributedIncrWithWindow(`durable:${key}`, windowSeconds);
      if (redisRes.backend === 'redis') {
        const allowed = redisRes.count <= maxPoints;
        return {
          allowed,
          points: redisRes.count,
          remaining: Math.max(0, maxPoints - redisRes.count),
          resetAt: redisRes.resetTime,
          retryAfter: redisRes.retryAfter
        };
      }
    } catch (_) {}
  }

  // 2. PostgreSQL durable RPC fallback when Redis is not configured
  if (supabaseAdmin && typeof supabaseAdmin.rpc === 'function') {
    try {
      const { data, error } = await supabaseAdmin.rpc('check_rate_limit', {
        p_key: key,
        p_max_points: maxPoints,
        p_window_seconds: windowSeconds
      });

      if (!error && data) {
        const resetAt = new Date(data.reset_at);
        const retryAfter = Math.max(1, Math.ceil((resetAt.getTime() - now) / 1000));
        return {
          allowed: !!data.allowed,
          points: data.points || 1,
          remaining: Math.max(0, data.remaining || 0),
          resetAt,
          retryAfter
        };
      }
    } catch (rpcErr) {
      console.warn('[DurableRateLimiter] RPC failed, using memory fallback:', sanitizeForLog(key, 160), sanitizeForLog(rpcErr?.message, 200));
    }
  }

  // 3. Resilient bounded in-memory fallback
  const windowMs = windowSeconds * 1000;
  let record = fallbackMemoryBuckets.get(key);

  if (!record || now > record.expireAt) {
    record = {
      points: 1,
      expireAt: now + windowMs
    };
    setBoundedMapEntry(fallbackMemoryBuckets, key, record, MAX_FALLBACK_BUCKETS);
    return {
      allowed: true,
      points: 1,
      remaining: maxPoints - 1,
      resetAt: new Date(record.expireAt),
      retryAfter: windowSeconds
    };
  }

  record.points += 1;
  const allowed = record.points <= maxPoints;
  const remaining = Math.max(0, maxPoints - record.points);
  const retryAfter = Math.max(1, Math.ceil((record.expireAt - now) / 1000));

  return {
    allowed,
    points: record.points,
    remaining,
    resetAt: new Date(record.expireAt),
    retryAfter
  };
}

/**
 * Hash identifier (email/phone) for rate-limiting key privacy
 */
export function hashRateLimitIdentifier(id) {
  if (!id) return 'anonymous';
  return crypto.createHash('sha256').update(String(id).trim().toLowerCase()).digest('hex').slice(0, 16);
}

/**
 * Express middleware factory for durable rate limiting
 */
export function createDurableRateLimiter({
  keyPrefix = 'rl',
  maxPoints = 10,
  windowSeconds = 60,
  errorMessage = 'Rate limit exceeded. Please wait before retrying.',
  errorCode = 'RATE_LIMIT_EXCEEDED',
  keyGenerator = (req) => extractRealClientIp(req) || req.ip || 'unknown',
  getSupabaseAdmin
}) {
  return async (req, res, next) => {
    if (req.method === 'OPTIONS' || req.method === 'HEAD') return next();

    const clientKey = keyGenerator(req);
    const fullKey = `${keyPrefix}:${clientKey}`;
    const supabaseAdmin = getSupabaseAdmin ? getSupabaseAdmin() : req.app?.locals?.supabaseAdmin;

    const result = await checkRateLimit({
      key: fullKey,
      maxPoints,
      windowSeconds,
      supabaseAdmin
    });

    // Standard headers
    res.setHeader('RateLimit-Limit', maxPoints);
    res.setHeader('RateLimit-Remaining', result.remaining);
    res.setHeader('RateLimit-Reset', result.retryAfter);

    if (!result.allowed) {
      res.setHeader('Retry-After', result.retryAfter);
      return res.status(429).json({
        error: 'Too Many Requests',
        code: errorCode,
        message: errorMessage,
        retryAfter: result.retryAfter
      });
    }

    next();
  };
}

// Bounded in-memory lockout and failure store for progressive brute-force defense
const accountLockoutStore = new Map(); // key -> { lockedUntil, failedAttempts }
const LOCKOUT_FAILURE_TTL_MS = 15 * 60 * 1000;
const lockoutCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, record] of accountLockoutStore.entries()) {
    if (!record || (record.lockedUntil ? record.lockedUntil <= now : now - (record.lastAttemptAt || 0) > LOCKOUT_FAILURE_TTL_MS)) {
      accountLockoutStore.delete(key);
    }
  }
}, 60_000);
if (typeof lockoutCleanupTimer.unref === 'function') lockoutCleanupTimer.unref();

/**
 * Check if a target account / identifier is under a progressive security lock
 */
export function isAccountLocked({ targetId, lockPrefix = 'lock' }) {
  if (!targetId) return { locked: false };
  const key = `${lockPrefix}:${hashRateLimitIdentifier(targetId)}`;
  const record = accountLockoutStore.get(key);
  if (!record) return { locked: false };

  const now = Date.now();
  if (record.lockedUntil && record.lockedUntil > now) {
    const retryAfter = Math.ceil((record.lockedUntil - now) / 1000);
    return { locked: true, retryAfter, reason: record.reason || 'Too many failed authentication attempts.' };
  }

  // Lock has expired; clean up
  if (record.lockedUntil && record.lockedUntil <= now) {
    accountLockoutStore.delete(key);
  }

  return { locked: false };
}

/**
 * Async distributed account lockout check (consults Redis across pods + local cache)
 */
export async function isAccountLockedDistributed({ targetId, lockPrefix = 'lock' }) {
  const local = isAccountLocked({ targetId, lockPrefix });
  if (local.locked || !targetId || !isRedisConfigured()) return local;

  const key = `${lockPrefix}:${hashRateLimitIdentifier(targetId)}`;
  const remote = await distributedGetJson(`acctlock:${key}`);
  if (remote && remote.lockedUntil && remote.lockedUntil > Date.now()) {
    setBoundedMapEntry(accountLockoutStore, key, remote, MAX_LOCKOUT_ENTRIES);
    const retryAfter = Math.ceil((remote.lockedUntil - Date.now()) / 1000);
    return { locked: true, retryAfter, reason: remote.reason || 'Too many failed authentication attempts.' };
  }
  return { locked: false };
}

/**
 * Record a failed attempt for a target identifier and trigger progressive lockout if threshold reached.
 * Uses atomic distributed window counters across pods when Redis is configured.
 */
export async function recordFailedAttempt({
  targetId,
  lockPrefix = 'lock',
  maxFails = 5,
  lockDurationSeconds = 900, // 15 minutes default
  reason = 'Too many failed login attempts. Account temporarily locked for 15 minutes.'
}) {
  if (!targetId) return { locked: false, attempts: 0 };
  const key = `${lockPrefix}:${hashRateLimitIdentifier(targetId)}`;
  const now = Date.now();
  let record = accountLockoutStore.get(key);

  if (!record || (record.lockedUntil && record.lockedUntil <= now)) {
    record = { failedAttempts: 0, lockedUntil: 0, reason: '', lastAttemptAt: now };
  }

  record.failedAttempts = (record.failedAttempts || 0) + 1;
  record.lastAttemptAt = now;

  if (isRedisConfigured()) {
    try {
      const redisIncr = await distributedIncrWithWindow(`acctfail:${key}`, lockDurationSeconds);
      if (redisIncr && redisIncr.backend === 'redis' && Number.isFinite(redisIncr.count)) {
        record.failedAttempts = Math.max(record.failedAttempts, redisIncr.count);
      }
    } catch (_) {}
  }

  if (record.failedAttempts >= maxFails) {
    record.lockedUntil = now + (lockDurationSeconds * 1000);
    record.reason = reason;
    setBoundedMapEntry(accountLockoutStore, key, record, MAX_LOCKOUT_ENTRIES);
    if (isRedisConfigured()) {
      try {
        await distributedSetJson(`acctlock:${key}`, record, lockDurationSeconds);
      } catch (_) {}
    }
    return {
      locked: true,
      attempts: record.failedAttempts,
      retryAfter: lockDurationSeconds,
      reason
    };
  }

  setBoundedMapEntry(accountLockoutStore, key, record, MAX_LOCKOUT_ENTRIES);
  if (isRedisConfigured()) {
    try {
      await distributedSetJson(`acctlock:${key}`, record, lockDurationSeconds);
    } catch (_) {}
  }
  return {
    locked: false,
    attempts: record.failedAttempts,
    remainingAttempts: maxFails - record.failedAttempts
  };
}

/**
 * Clear failure counter and unlock target account upon successful verification
 */
export async function clearFailedAttempts({ targetId, lockPrefix = 'lock' }) {
  if (!targetId) return;
  const key = `${lockPrefix}:${hashRateLimitIdentifier(targetId)}`;
  accountLockoutStore.delete(key);
  if (isRedisConfigured()) {
    try {
      await Promise.all([
        distributedDel(`acctlock:${key}`),
        distributedDel(`acctfail:${key}`)
      ]);
    } catch (_) {}
  }
}

/**
 * Dual-layer rate limiter that evaluates both Client IP and Target Identifier limits simultaneously.
 * Protects against distributed credential-stuffing / brute-forcing (rotating IPs) and IP flooding.
 */
export async function checkDualRateLimit({
  ip,
  targetId,
  ipPrefix = 'ip',
  targetPrefix = 'target',
  ipMax = 10,
  targetMax = 3,
  windowSeconds = 60,
  supabaseAdmin
}) {
  // 1. Check Target Account Rate Limit (protects against proxy rotation targeting one victim)
  if (targetId) {
    const targetKey = `${targetPrefix}:${hashRateLimitIdentifier(targetId)}`;
    const targetCheck = await checkRateLimit({
      key: targetKey,
      maxPoints: targetMax,
      windowSeconds,
      supabaseAdmin
    });

    if (!targetCheck.allowed) {
      return {
        allowed: false,
        type: 'target',
        retryAfter: targetCheck.retryAfter,
        message: `Too many requests for this account. Maximum ${targetMax} attempts per ${windowSeconds}s allowed. Please wait ${targetCheck.retryAfter}s.`
      };
    }
  }

  // 2. Check Client IP Rate Limit (protects against single IP spamming multiple accounts)
  if (ip) {
    const ipKey = `${ipPrefix}:${ip.replace(/^::ffff:/, '').trim()}`;
    const ipCheck = await checkRateLimit({
      key: ipKey,
      maxPoints: ipMax,
      windowSeconds,
      supabaseAdmin
    });

    if (!ipCheck.allowed) {
      return {
        allowed: false,
        type: 'ip',
        retryAfter: ipCheck.retryAfter,
        message: `Too many requests from this IP address. Maximum ${ipMax} requests per ${windowSeconds}s allowed. Please wait ${ipCheck.retryAfter}s.`
      };
    }
  }

  return { allowed: true };
}

