import crypto from 'crypto';
import { extractRealClientIp } from './blockManager.js';
import {
  prefixKey,
  setBoundedMapEntry,
  isRedisConfigured,
  distributedSet,
  distributedIncrWithWindow,
  executeRedisPipeline
} from '../services/distributedStore.js';
import { sanitizeForLog } from '../services/securityUtils.js';

const MAX_RATE_LIMIT_CACHE_ENTRIES = 100_000;

// Bounded in-memory token bucket/sliding-window rate limiter
// Key format: type:identifier
const rateLimitCache = new Map();

// Periodic cleanup of expired entries (every 5 minutes)
if (process.env.NODE_ENV !== 'test') {
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, record] of rateLimitCache.entries()) {
      if (now > record.resetTime && (!record.blockedUntil || now > record.blockedUntil)) {
        rateLimitCache.delete(key);
      }
    }
  }, 5 * 60 * 1000);
  if (cleanupTimer && typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
  }
}

/**
 * Multi-dimensional NAT-aware rate limiter.
 * Applies tight per-identity ceilings (User ID, Application ID, Session) and a generous
 * shared-NAT IP ceiling so hundreds of exam-hall candidates sharing one campus IP are
 * never blocked together.
 */
export function advancedRateLimiter(options = {}) {
  const windowMs = options.windowMs || 60 * 1000; // default 1 minute
  const max = options.max || 20; // per-identity limit
  const ipMax = options.ipMax || Math.max(max * 20, 400); // generous shared exam-hall NAT IP ceiling
  const blockDurationMs = options.blockDurationMs || 5 * 60 * 1000; // default 5 minutes block on breach
  const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));
  const blockSeconds = Math.max(1, Math.ceil(blockDurationMs / 1000));

  return async (req, res, next) => {
    const now = Date.now();

    // 1. Gather all dimensions using verified edge-resolved IP (never raw spoofed headers)
    const clientIp = String(req.realIp || extractRealClientIp(req) || req.ip || 'unknown-ip')
      .replace('::ffff:', '')
      .trim();
    const userId = req.user?.id || 'anonymous';
    const appId = String(req.body?.applicationId || req.body?.application_id || req.headers['x-application-id'] || '').trim().toLowerCase();
    const ipHash = crypto.createHash('sha256').update(clientIp).digest('hex').slice(0, 16);
    // Server-derived IP fingerprint only (never allow rotating User-Agent/Accept-Language/X-Session-Id to bypass rate limits)
    const fingerprint = crypto
      .createHash('sha256')
      .update(`${clientIp}`)
      .digest('hex')
      .slice(0, 32);

    const reqPath = String(req.originalUrl || req.path || '').split('?')[0].toLowerCase();
    const isExamContinuityPath = (
      reqPath.startsWith('/api/student/exams/') ||
      reqPath === '/api/submit-exam' ||
      reqPath === '/api/exam-heartbeat' ||
      reqPath === '/api/session-heartbeat' ||
      reqPath.startsWith('/api/proctoring/') ||
      reqPath.startsWith('/api/subjective-paper/')
    );

    // 2. Define active tracking specs with NAT-safe & spoof-resistant per-dimension ceilings
    const trackingSpecs = [];
    // Never fail exam-continuity routes on shared campus NAT IP exhaustion; enforce per-identity instead
    if (!isExamContinuityPath) {
      trackingSpecs.push({ key: `ip:${clientIp}`, limit: ipMax });
    }
    if (userId !== 'anonymous') {
      trackingSpecs.push({ key: `user:${userId}`, limit: max });
    }
    if (appId) {
      const appHash = crypto.createHash('sha256').update(appId).digest('hex').slice(0, 20);
      // Bind unauthenticated application ID buckets to caller IP so remote IPs cannot lock out victims
      trackingSpecs.push({ key: userId !== 'anonymous' ? `app:${appHash}` : `app:${appHash}:${ipHash}`, limit: max });
    }
    if (userId === 'anonymous' && !appId) {
      trackingSpecs.push({ key: `fingerprint:${fingerprint}`, limit: Math.min(ipMax, Math.max(max * 3, 60)) });
    }

    const useRedis = isRedisConfigured();

    // Check local block cache synchronously first (zero network latency)
    for (const { key } of trackingSpecs) {
      const record = rateLimitCache.get(key);
      if (record && record.blockedUntil && now < record.blockedUntil) {
        return res.status(429).json({
          error: 'Rate limit exceeded. Temporary access block is active.',
          resetTime: new Date(record.blockedUntil).toISOString()
        });
      }
    }

    // Batched distributed block check (1 Upstash pipeline round-trip instead of N)
    if (useRedis && trackingSpecs.length > 0) {
      const blockPipe = await executeRedisPipeline(
        trackingSpecs.map(({ key }) => ['GET', prefixKey(`advrl:block:${key}`)])
      );
      if (blockPipe.ok && Array.isArray(blockPipe.results)) {
        for (let i = 0; i < trackingSpecs.length; i++) {
          const { key, limit } = trackingSpecs[i];
          const rawItem = blockPipe.results[i];
          const blockedUntilStr = (rawItem && typeof rawItem === 'object' && 'result' in rawItem) ? rawItem.result : rawItem;
          if (blockedUntilStr && Number(blockedUntilStr) > now) {
            const until = Number(blockedUntilStr);
            setBoundedMapEntry(
              rateLimitCache,
              key,
              { count: limit + 1, resetTime: until, blockedUntil: until },
              MAX_RATE_LIMIT_CACHE_ENTRIES
            );
            return res.status(429).json({
              error: 'Rate limit exceeded. Temporary access block is active.',
              resetTime: new Date(until).toISOString()
            });
          }
        }
      }
    }

    // 3. Process requests and update window (1 batched Redis pipeline in Redis mode)
    let limitBreached = false;
    let breachedKey = '';

    if (useRedis && trackingSpecs.length > 0) {
      const incrCommands = [];
      for (const { key } of trackingSpecs) {
        const redisKey = prefixKey(`advrl:${key}`);
        incrCommands.push(['INCR', redisKey]);
        incrCommands.push(['EXPIRE', redisKey, String(windowSeconds), 'NX']);
      }
      const incrPipe = await executeRedisPipeline(incrCommands);
      const counts = trackingSpecs.map(({ key, limit }, idx) => {
        if (incrPipe.ok && Array.isArray(incrPipe.results)) {
          const rawItem = incrPipe.results[idx * 2];
          const unpacked = (rawItem && typeof rawItem === 'object' && 'result' in rawItem) ? rawItem.result : rawItem;
          const countVal = Number(unpacked ?? 1);
          return { key, limit, resCount: { count: countVal, backend: 'redis' } };
        }
        return { key, limit, resCount: { backend: 'redis_unavailable' } };
      });
      const blockWrites = [];
      for (const { key, limit, resCount } of counts) {
        if (resCount?.backend === 'redis_unavailable') {
          let record = rateLimitCache.get(key);
          if (!record || now > record.resetTime) {
            record = {
              count: 1,
              resetTime: now + windowMs,
              blockedUntil: 0
            };
            setBoundedMapEntry(rateLimitCache, key, record, MAX_RATE_LIMIT_CACHE_ENTRIES);
          } else {
            record.count++;
            if (record.count > limit) {
              record.blockedUntil = now + blockDurationMs;
              limitBreached = true;
              breachedKey = key;
            }
          }
        } else if (resCount && resCount.count > limit) {
          const blockedUntil = now + blockDurationMs;
          blockWrites.push(distributedSet(prefixKey(`advrl:block:${key}`), String(blockedUntil), blockSeconds));
          setBoundedMapEntry(
            rateLimitCache,
            key,
            { count: resCount.count, resetTime: blockedUntil, blockedUntil },
            MAX_RATE_LIMIT_CACHE_ENTRIES
          );
          limitBreached = true;
          breachedKey = key;
        }
      }
      if (blockWrites.length > 0) {
        await Promise.allSettled(blockWrites);
      }
    } else {
      for (const { key, limit } of trackingSpecs) {
        let record = rateLimitCache.get(key);
        if (!record || now > record.resetTime) {
          record = {
            count: 1,
            resetTime: now + windowMs,
            blockedUntil: 0
          };
          setBoundedMapEntry(rateLimitCache, key, record, MAX_RATE_LIMIT_CACHE_ENTRIES);
        } else {
          record.count++;
          if (record.count > limit) {
            record.blockedUntil = now + blockDurationMs;
            limitBreached = true;
            breachedKey = key;
          }
        }
      }
    }

    if (limitBreached) {
      console.warn(`[Rate Limiter Breach] Rate limit breached on key: ${sanitizeForLog(breachedKey, 160)}`);
      return res.status(429).json({
        error: 'Too many requests. Access temporarily blocked.',
        resetTime: new Date(now + blockDurationMs).toISOString()
      });
    }

    next();
  };
}
