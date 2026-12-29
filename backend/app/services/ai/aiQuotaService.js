/**
 * HRTA Portal — Pure & Distributed AI Quota Policy Service
 * Centralizes deterministic AI quota resolution (daily/hourly/minute),
 * IST calendar-day window boundaries, reset-window timestamp extraction,
 * distributed Redis cache/lockout synchronization, and burst/hourly guards
 * so /api/ai/chat, /api/ai/doubt-solver, /api/ai/student/quota-status,
 * and /api/ai/admin/quotas stay strictly consistent across pods.
 */

import {
  BoundedTtlCache,
  distributedGetJson,
  distributedSetJson,
  distributedDel,
  distributedIncrWithWindow,
  distributedDecr
} from '../../../../services/distributedStore.js';

const RESET_MARKER_PREFIX = 'RESET_AT:';
const POLICY_CACHE_TTL_SEC = 30;
const LOCK_FALLBACK_TTL_MS = 24 * 60 * 60 * 1000;
const INFLIGHT_TTL_SECONDS = 120;
const INFLIGHT_TTL_MS = INFLIGHT_TTL_SECONDS * 1000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export const BATCH_TIER_PRIORITY = {
  ULTRA_ADVANCED: 3,
  ADVANCED: 2,
  NORMAL: 1
};

// Strictly bounded local caches (used when Redis is unconfigured/unavailable or for short in-flight guards)
export const localInFlightCache = new BoundedTtlCache({ maxEntries: 20_000, defaultTtlMs: INFLIGHT_TTL_MS });
export const localDailyCountCache = new BoundedTtlCache({ maxEntries: 25_000, defaultTtlMs: 24 * 60 * 60 * 1000 });
export const localLockCache = new BoundedTtlCache({ maxEntries: 25_000, defaultTtlMs: LOCK_FALLBACK_TTL_MS });
export const localBurstWindowCache = new BoundedTtlCache({ maxEntries: 25_000, defaultTtlMs: 120_000 });
export const localHourlyWindowCache = new BoundedTtlCache({ maxEntries: 25_000, defaultTtlMs: 2 * 60 * 60 * 1000 });

/**
 * Returns YYYY-MM-DD in Asia/Kolkata (IST, UTC+05:30) so daily quotas
 * and reset markers never drift across UTC midnight vs Indian midnight.
 */
export function getIstDateString(nowMs = Date.now()) {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  return ist.toISOString().slice(0, 10);
}

/**
 * Returns the UTC ISO timestamp for 00:00:00.000 IST of the given instant's IST day.
 */
export function getIstDayStartIso(nowMs = Date.now()) {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth();
  const day = ist.getUTCDate();
  const istMidnightUtcMs = Date.UTC(year, month, day, 0, 0, 0, 0) - IST_OFFSET_MS;
  return new Date(istMidnightUtcMs).toISOString();
}

/**
 * Returns the UTC ISO timestamp for the next 00:00:00.000 IST midnight.
 */
export function getIstNextMidnightIso(nowMs = Date.now()) {
  const startMs = Date.parse(getIstDayStartIso(nowMs));
  return new Date(startMs + 24 * 60 * 60 * 1000).toISOString();
}

/**
 * Formats an ISO timestamp into SQLite UTC DATETIME string ('YYYY-MM-DD HH:MM:SS')
 * for reliable string + datetime() comparison against CURRENT_TIMESTAMP in Turso.
 */
export function toSqlUtcDatetime(isoTimestamp) {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().replace('T', ' ').replace(/\.\d+Z$/, '').replace('Z', '');
}

/**
 * Builds a persistent reset marker stored in student_ai_quotas.lock_reason
 * so Turso message recounting stays anchored to an explicit admin reset time
 * even after subsequent questions increment queries_used to 1, 2, 3...
 */
export function formatResetMarker(isoTimestamp) {
  const ts = isoTimestamp || new Date().toISOString();
  return `${RESET_MARKER_PREFIX}${ts}`;
}

/**
 * Extracts the authoritative counting start timestamp for the current IST day.
 * Only honors RESET_AT markers that occurred during the SAME IST calendar day
 * (e.g. explicit admin unlock/reset), never allowing stale or cross-day resets
 * to leak into another day.
 */
export function extractResetSinceTimestamp(dbQuota, todayIstDateStr, distributedResetIso = null) {
  const candidates = [];

  if (distributedResetIso && typeof distributedResetIso === 'string') {
    const ms = Date.parse(distributedResetIso);
    if (Number.isFinite(ms) && getIstDateString(ms) === todayIstDateStr) {
      candidates.push(ms);
    }
  }

  if (dbQuota && dbQuota.last_reset_date === todayIstDateStr) {
    const reason = typeof dbQuota.lock_reason === 'string' ? dbQuota.lock_reason : '';
    if (reason.startsWith(RESET_MARKER_PREFIX)) {
      const parsed = Date.parse(reason.slice(RESET_MARKER_PREFIX.length).trim());
      if (Number.isFinite(parsed) && getIstDateString(parsed) === todayIstDateStr) {
        candidates.push(parsed);
      }
    } else if (dbQuota.queries_used === 0 && dbQuota.is_locked === false && dbQuota.updated_at) {
      const parsed = Date.parse(dbQuota.updated_at);
      if (Number.isFinite(parsed) && getIstDateString(parsed) === todayIstDateStr) {
        candidates.push(parsed);
      }
    }
  }

  if (candidates.length === 0) return null;
  return new Date(Math.max(...candidates)).toISOString();
}

/**
 * Deterministically resolves a student's effective daily/hourly/minute AI quota & access decision.
 * Priority:
 *   1. Student-specific override (student_ai_quotas / student_policy_overrides)
 *   2. Explicit batch policies (if requestedBatchId is specified, that batch governs;
 *      otherwise highest-tier enrolled batch with enabled AI wins; disabled only if all
 *      configured batch policies disable AI)
 *   3. Global default policy (system_policies.GLOBAL_DEFAULT) for students enrolled in
 *      at least one active batch that has no explicit blocking batch_policy row
 */
export function resolveEffectiveAiQuota({
  studentQuotaRow = null,
  studentPolicyRow = null,
  batchPolicies = [],
  batchMetaById = {},
  enrolledBatchIds = [],
  requestedBatchId = null,
  globalPolicy = null
} = {}) {
  const normalizedEnrolledIds = Array.isArray(enrolledBatchIds) ? enrolledBatchIds.map(String) : [];
  if (requestedBatchId && !normalizedEnrolledIds.includes(String(requestedBatchId))) {
    return {
      allowed: false,
      disabled: true,
      noBatchAccess: true,
      limit: 0,
      hourlyLimit: 0,
      minuteLimit: 0,
      source: 'NO_BATCH_ACCESS',
      error: 'You are not enrolled in this batch. Please enroll first to use its AI Doubt Solver.'
    };
  }

  const targetBatchIds = requestedBatchId
    ? [String(requestedBatchId)]
    : normalizedEnrolledIds;

  const relevantPolicies = (Array.isArray(batchPolicies) ? batchPolicies : []).filter((bp) =>
    bp && targetBatchIds.includes(String(bp.batch_id))
  );

  // Resolve highest-tier enabled batch policy for inheriting hourly/minute limits cleanly
  const enabledBatchPolicies = relevantPolicies
    .filter((bp) => bp.ai_chat_enabled !== false && Number(bp.ai_daily_limit) > 0)
    .map((bp) => {
      const meta = batchMetaById[String(bp.batch_id)] || {};
      const tier = String(meta.batch_type || 'NORMAL').toUpperCase();
      return {
        batchId: String(bp.batch_id),
        tierPriority: BATCH_TIER_PRIORITY[tier] || 1,
        limit: Math.floor(Number(bp.ai_daily_limit)),
        hourlyLimit:
          typeof bp.ai_hourly_limit === 'number' && bp.ai_hourly_limit > 0
            ? Math.floor(bp.ai_hourly_limit)
            : null,
        minuteLimit:
          typeof bp.ai_minute_limit === 'number' && bp.ai_minute_limit > 0
            ? Math.floor(bp.ai_minute_limit)
            : null
      };
    })
    .sort((a, b) => (b.tierPriority - a.tierPriority) || (b.limit - a.limit));

  const winningBatch = enabledBatchPolicies[0] || null;
  const globalHourly =
    typeof globalPolicy?.ai_hourly_limit === 'number' && globalPolicy.ai_hourly_limit > 0
      ? Math.floor(globalPolicy.ai_hourly_limit)
      : 15;
  const globalMinute =
    typeof globalPolicy?.ai_minute_limit === 'number' && globalPolicy.ai_minute_limit > 0
      ? Math.floor(globalPolicy.ai_minute_limit)
      : 3;

  const resolvedHourlyLimit =
    typeof studentPolicyRow?.ai_hourly_limit === 'number' && studentPolicyRow.ai_hourly_limit > 0
      ? Math.floor(studentPolicyRow.ai_hourly_limit)
      : (winningBatch?.hourlyLimit ?? globalHourly);

  const resolvedMinuteLimit =
    typeof studentPolicyRow?.ai_minute_limit === 'number' && studentPolicyRow.ai_minute_limit > 0
      ? Math.floor(studentPolicyRow.ai_minute_limit)
      : (winningBatch?.minuteLimit ?? globalMinute);

  // 1. Individual student override (highest precedence)
  if (studentPolicyRow && studentPolicyRow.ai_chat_enabled === false) {
    return {
      allowed: false,
      disabled: true,
      limit: 0,
      hourlyLimit: 0,
      minuteLimit: 0,
      source: 'STUDENT_OVERRIDE_DISABLED',
      error: 'AI Doubt Solving access has been disabled for your student account by administrator.'
    };
  }

  const studentCustomLimit =
    studentQuotaRow && studentQuotaRow.daily_quota !== null && studentQuotaRow.daily_quota !== undefined
      ? Number(studentQuotaRow.daily_quota)
      : studentPolicyRow && studentPolicyRow.ai_daily_limit !== null && studentPolicyRow.ai_daily_limit !== undefined
        ? Number(studentPolicyRow.ai_daily_limit)
        : null;

  if (studentCustomLimit !== null && Number.isFinite(studentCustomLimit)) {
    if (studentCustomLimit <= 0) {
      return {
        allowed: false,
        disabled: true,
        limit: 0,
        hourlyLimit: 0,
        minuteLimit: 0,
        source: 'STUDENT_OVERRIDE_ZERO',
        error: 'AI Doubt Solving daily quota is set to 0 for your student account by administrator.'
      };
    }
    const dailyCap = Math.floor(studentCustomLimit);
    return {
      allowed: true,
      disabled: false,
      limit: dailyCap,
      hourlyLimit: Math.min(dailyCap, resolvedHourlyLimit),
      minuteLimit: Math.min(dailyCap, resolvedMinuteLimit),
      source: 'STUDENT_OVERRIDE'
    };
  }

  // 2. Batch-level policies (deterministic tier-aware resolution)
  if (relevantPolicies.length > 0) {
    if (winningBatch) {
      return {
        allowed: true,
        disabled: false,
        limit: winningBatch.limit,
        hourlyLimit: Math.min(winningBatch.limit, winningBatch.hourlyLimit ?? globalHourly),
        minuteLimit: Math.min(winningBatch.limit, winningBatch.minuteLimit ?? globalMinute),
        source: 'BATCH_POLICY',
        batchId: winningBatch.batchId
      };
    }

    // All matching batch policies explicitly disabled AI (ai_chat_enabled === false or limit <= 0)
    const explicitlyBlockedAll = targetBatchIds.every((bId) =>
      relevantPolicies.some(
        (bp) => String(bp.batch_id) === bId && (bp.ai_chat_enabled === false || Number(bp.ai_daily_limit) <= 0)
      )
    );
    if (explicitlyBlockedAll) {
      return {
        allowed: false,
        disabled: true,
        limit: 0,
        hourlyLimit: 0,
        minuteLimit: 0,
        source: 'BATCH_POLICY_DISABLED',
        error: 'AI Doubt Solving access is disabled for this batch by administrator.'
      };
    }
  }

  // 3. Global system_policies default (applies only to students enrolled in at least one non-blocked batch)
  const hasUnblockedBatch = targetBatchIds.some((bId) => {
    const bp = relevantPolicies.find((p) => String(p.batch_id) === bId);
    return !bp || (bp.ai_chat_enabled !== false && (bp.ai_daily_limit === null || bp.ai_daily_limit === undefined));
  });

  if (
    hasUnblockedBatch &&
    globalPolicy &&
    globalPolicy.ai_chat_enabled !== false &&
    Number(globalPolicy.ai_daily_limit) > 0
  ) {
    const dailyCap = Math.floor(Number(globalPolicy.ai_daily_limit));
    return {
      allowed: true,
      disabled: false,
      limit: dailyCap,
      hourlyLimit: Math.min(dailyCap, resolvedHourlyLimit),
      minuteLimit: Math.min(dailyCap, resolvedMinuteLimit),
      source: 'GLOBAL_DEFAULT'
    };
  }

  return {
    allowed: false,
    disabled: true,
    noBatchAccess: true,
    limit: 0,
    hourlyLimit: 0,
    minuteLimit: 0,
    source: 'NO_BATCH_ACCESS',
    error: 'Access Denied: Administrator has not granted AI Doubt Solving access to your batch.'
  };
}

/**
 * Normalizes a system_policies.GLOBAL_DEFAULT database row without silently
 * overriding an explicit admin-configured 0 limit or disabled flag.
 */
export function normalizeGlobalPolicyRow(data, envFallbackLimit = 30) {
  const safeFallback = Math.max(1, Number.isFinite(Number(envFallbackLimit)) ? Math.floor(Number(envFallbackLimit)) : 30);
  if (!data || typeof data !== 'object') {
    return {
      ai_chat_enabled: true,
      ai_daily_limit: safeFallback,
      ai_hourly_limit: 15,
      ai_minute_limit: 3
    };
  }

  const rawLimit = data.ai_daily_limit;
  const hasExplicitLimit = rawLimit !== null && rawLimit !== undefined && rawLimit !== '' && Number.isFinite(Number(rawLimit));
  const parsedLimit = hasExplicitLimit ? Math.max(0, Math.floor(Number(rawLimit))) : safeFallback;
  const enabled = data.ai_chat_enabled !== false && parsedLimit > 0;

  return {
    ai_chat_enabled: enabled,
    ai_daily_limit: enabled ? parsedLimit : 0,
    ai_hourly_limit:
      typeof data.ai_hourly_limit === 'number' && data.ai_hourly_limit > 0
        ? Math.floor(data.ai_hourly_limit)
        : 15,
    ai_minute_limit:
      typeof data.ai_minute_limit === 'number' && data.ai_minute_limit > 0
        ? Math.floor(data.ai_minute_limit)
        : 3
  };
}

/**
 * Reset-anchored local daily count reader/writer.
 * Prevents stale in-memory counts on secondary pods from re-locking a student
 * after an explicit admin reset on another pod.
 */
export function getResetAwareLocalCount(keys = [], todayDateStr, resetAnchorIso = null) {
  const anchorMs = resetAnchorIso ? Date.parse(resetAnchorIso) : null;
  let maxCount = 0;

  for (const rawKey of keys) {
    if (!rawKey) continue;
    const cacheKey = `${String(rawKey).trim().toLowerCase()}_${todayDateStr}`;
    const entry = localDailyCountCache.get(cacheKey);
    if (entry === undefined || entry === null) continue;

    if (typeof entry === 'number') {
      if (anchorMs && Number.isFinite(anchorMs)) {
        localDailyCountCache.delete(cacheKey);
        continue;
      }
      maxCount = Math.max(maxCount, entry);
      continue;
    }

    const entryAnchorMs = entry.resetAt ? Date.parse(entry.resetAt) : null;
    if (anchorMs && Number.isFinite(anchorMs)) {
      if (!entryAnchorMs || entryAnchorMs < anchorMs) {
        localDailyCountCache.delete(cacheKey);
        continue;
      }
    }
    maxCount = Math.max(maxCount, Number(entry.count) || 0);
  }

  return maxCount;
}

export function setResetAwareLocalCount(keys = [], todayDateStr, count, resetAnchorIso = null) {
  const safeCount = Math.max(0, Math.floor(Number(count) || 0));
  const payload = {
    count: safeCount,
    resetAt: resetAnchorIso || null
  };
  for (const rawKey of keys) {
    if (!rawKey) continue;
    const cacheKey = `${String(rawKey).trim().toLowerCase()}_${todayDateStr}`;
    localDailyCountCache.set(cacheKey, payload);
  }
}

/**
 * Distributed cache helpers for admin quota mutations & cross-pod lockouts.
 */
export async function getCachedGlobalPolicy(supabaseAdmin) {
  const cacheKey = 'ai:policy:global';
  const cached = await distributedGetJson(cacheKey);
  if (cached && typeof cached.ai_daily_limit === 'number' && typeof cached.ai_chat_enabled === 'boolean') {
    return cached;
  }

  const envFallback = parseInt(process.env.DAILY_AI_QUOTA || '30', 10) || 30;
  let policy = normalizeGlobalPolicyRow(null, envFallback);

  if (supabaseAdmin) {
    try {
      const { data } = await supabaseAdmin
        .from('system_policies')
        .select('ai_daily_limit, ai_chat_enabled, ai_hourly_limit, ai_minute_limit')
        .eq('id', 'GLOBAL_DEFAULT')
        .maybeSingle();
      if (data) {
        policy = normalizeGlobalPolicyRow(data, envFallback);
      }
    } catch (_) {}
  }

  await distributedSetJson(cacheKey, policy, POLICY_CACHE_TTL_SEC);
  return policy;
}

export async function invalidateGlobalPolicyCache() {
  await distributedDel('ai:policy:global');
}

export async function getStudentResetTimestamp(studentUuid, todayDateStr) {
  if (!studentUuid || !todayDateStr) return null;
  const cached = await distributedGetJson(`ai:reset_at:${studentUuid}:${todayDateStr}`);
  return cached?.resetAt || null;
}

export async function setStudentResetTimestamp(studentUuid, todayDateStr, resetIso) {
  if (!studentUuid || !todayDateStr || !resetIso) return;
  await distributedSetJson(`ai:reset_at:${studentUuid}:${todayDateStr}`, { resetAt: resetIso }, 24 * 60 * 60);
}

export async function getDistributedStudentLock(studentUuid, todayDateStr) {
  if (!studentUuid || !todayDateStr) return null;
  const lock = await distributedGetJson(`ai:lock:${String(studentUuid).trim().toLowerCase()}:${todayDateStr}`);
  if (!lock || !lock.lockUntil) return null;
  const lockMs = Date.parse(lock.lockUntil);
  if (!Number.isFinite(lockMs) || Date.now() >= lockMs) {
    return null;
  }
  return lock;
}

export async function setDistributedStudentLock(studentUuid, todayDateStr, lockPayload) {
  if (!studentUuid || !todayDateStr || !lockPayload?.lockUntil) return;
  const lockMs = Date.parse(lockPayload.lockUntil);
  const ttlSec = Math.max(60, Math.ceil((lockMs - Date.now()) / 1000));
  await distributedSetJson(
    `ai:lock:${String(studentUuid).trim().toLowerCase()}:${todayDateStr}`,
    lockPayload,
    ttlSec
  );
}

export async function clearDistributedStudentLock(studentUuid, todayDateStr) {
  if (!studentUuid || !todayDateStr) return;
  await distributedDel(`ai:lock:${String(studentUuid).trim().toLowerCase()}:${todayDateStr}`);
}

export async function getDistributedDailyUsed(studentUuid, todayDateStr, resetAnchorIso = null) {
  if (!studentUuid || !todayDateStr) return 0;
  const cached = await distributedGetJson(`ai:daily_used:${String(studentUuid).trim().toLowerCase()}:${todayDateStr}`);
  if (!cached || typeof cached.count !== 'number') return 0;
  if (resetAnchorIso) {
    const anchorMs = Date.parse(resetAnchorIso);
    const entryAnchorMs = cached.resetAt ? Date.parse(cached.resetAt) : null;
    if (Number.isFinite(anchorMs) && (!entryAnchorMs || entryAnchorMs < anchorMs)) {
      return 0;
    }
  }
  return Math.max(0, Math.floor(cached.count));
}

export async function setDistributedDailyUsed(studentUuid, todayDateStr, count, resetAnchorIso = null) {
  if (!studentUuid || !todayDateStr) return;
  await distributedSetJson(
    `ai:daily_used:${String(studentUuid).trim().toLowerCase()}:${todayDateStr}`,
    { count: Math.max(0, Math.floor(Number(count) || 0)), resetAt: resetAnchorIso || null },
    24 * 60 * 60
  );
}

export async function clearStudentQuotaLocalState(keys = [], todayDateStr = getIstDateString()) {
  for (const rawKey of keys) {
    if (!rawKey) continue;
    const k = String(rawKey).trim().toLowerCase();
    localLockCache.delete(k);
    localDailyCountCache.delete(`${k}_${todayDateStr}`);
    localInFlightCache.delete(k);
    localBurstWindowCache.delete(k);
    localHourlyWindowCache.delete(k);
    await distributedDel(`ai:lock:${k}:${todayDateStr}`);
    await distributedDel(`ai:daily_used:${k}:${todayDateStr}`);
    await distributedDel(`rl:ai_inflight:${k}`);
  }
}

function incrementBoundedWindow(cache, key, limit, windowMs, now = Date.now()) {
  const existing = cache.get(key);
  if (!existing || now >= existing.resetAt) {
    const resetAt = now + windowMs;
    cache.set(key, { count: 1, resetAt }, windowMs);
    return {
      allowed: 1 <= limit,
      count: 1,
      limit,
      retryAfter: Math.ceil(windowMs / 1000)
    };
  }
  existing.count += 1;
  const remainingMs = Math.max(1000, existing.resetAt - now);
  cache.set(key, existing, remainingMs);
  return {
    allowed: existing.count <= limit,
    count: existing.count,
    limit,
    retryAfter: Math.max(1, Math.ceil(remainingMs / 1000))
  };
}

/**
 * Distributed per-minute burst limiter (with bounded local fallback on Redis outage — NEVER fails open).
 */
export async function checkAiBurstRateLimit(studentKey, maxPerMinute = 3) {
  const cleanKey = String(studentKey || '').trim().toLowerCase();
  const limit = Math.max(1, Number(maxPerMinute) || 3);
  const res = await distributedIncrWithWindow(`ai_burst:${cleanKey}`, 60);
  if (res.backend === 'redis_unavailable') {
    return incrementBoundedWindow(localBurstWindowCache, cleanKey, limit, 60_000);
  }
  return {
    allowed: res.count <= limit,
    count: res.count,
    limit,
    retryAfter: res.retryAfter
  };
}

/**
 * Distributed per-hour limiter (with bounded local fallback on Redis outage — NEVER fails open).
 */
export async function checkAiHourlyRateLimit(studentKey, maxPerHour = 15) {
  const cleanKey = String(studentKey || '').trim().toLowerCase();
  const limit = Math.max(1, Number(maxPerHour) || 15);
  const res = await distributedIncrWithWindow(`ai_hour:${cleanKey}`, 3600);
  if (res.backend === 'redis_unavailable') {
    return incrementBoundedWindow(localHourlyWindowCache, cleanKey, limit, 3_600_000);
  }
  return {
    allowed: res.count <= limit,
    count: res.count,
    limit,
    retryAfter: res.retryAfter
  };
}

/**
 * Distributed + local in-flight slot reservation (prevents concurrent double-spend across pods).
 * Uses matching `rl:ai_inflight:` key prefix on increment, get, and decrement.
 */
export async function incrementInFlight(studentUuid) {
  const key = String(studentUuid || '').trim().toLowerCase();
  if (!key) return 1;
  const currentLocal = (localInFlightCache.get(key) || 0) + 1;
  localInFlightCache.set(key, currentLocal, INFLIGHT_TTL_MS);

  const dist = await distributedIncrWithWindow(`ai_inflight:${key}`, INFLIGHT_TTL_SECONDS);
  if (dist.backend === 'redis') {
    return Math.max(currentLocal, dist.count);
  }
  return currentLocal;
}

export async function getDistributedInFlightCount(studentUuid) {
  const key = String(studentUuid || '').trim().toLowerCase();
  if (!key) return 0;
  const localCount = Number(localInFlightCache.get(key) || 0);
  try {
    const { distributedGet } = await import('../../../../services/distributedStore.js');
    const rawDist = await distributedGet(`rl:ai_inflight:${key}`);
    const parsedDist = Number(rawDist);
    if (Number.isFinite(parsedDist) && parsedDist > 0) {
      return Math.max(localCount, Math.floor(parsedDist));
    }
  } catch (_) {}
  return Math.max(0, localCount);
}

export async function decrementInFlight(studentUuid) {
  const key = String(studentUuid || '').trim().toLowerCase();
  if (!key) return;
  const currentLocal = localInFlightCache.get(key) || 1;
  if (currentLocal <= 1) {
    localInFlightCache.delete(key);
  } else {
    localInFlightCache.set(key, currentLocal - 1, INFLIGHT_TTL_MS);
  }
  try {
    const decRes = await distributedDecr(`rl:ai_inflight:${key}`);
    if (decRes && decRes.ok && decRes.count <= 0) {
      await distributedDel(`rl:ai_inflight:${key}`);
    }
  } catch (_) {
    try {
      await distributedDel(`rl:ai_inflight:${key}`);
    } catch {
      // ignore fallback cleanup errors
    }
  }
}

const studentQuotaMutexTails = new Map();
const MAX_STUDENT_QUOTA_MUTEXES = 20_000;

/**
 * Serializes asynchronous quota check/reserve/release operations per student key
 * on this pod so concurrent HTTP requests cannot double-spend the final quota slot
 * or overwrite each other's monotonic queries_used counter.
 */
export async function serializeStudentQuotaOp(studentKey, fn) {
  const cleanKey = String(studentKey || '').trim().toLowerCase();
  if (!cleanKey) return fn();

  if (!studentQuotaMutexTails.has(cleanKey) && studentQuotaMutexTails.size >= MAX_STUDENT_QUOTA_MUTEXES) {
    const err = new Error('Student quota coordination capacity reached.');
    err.code = 'STUDENT_QUOTA_LOCK_CAPACITY';
    err.status = 503;
    throw err;
  }

  const prev = studentQuotaMutexTails.get(cleanKey) || Promise.resolve();
  let resultPromise;
  const next = prev
    .catch(() => {})
    .then(() => {
      resultPromise = Promise.resolve().then(fn);
      return resultPromise;
    });

  const settledTail = next.catch(() => {});
  studentQuotaMutexTails.set(cleanKey, settledTail);

  try {
    return await next;
  } finally {
    if (studentQuotaMutexTails.get(cleanKey) === settledTail) {
      studentQuotaMutexTails.delete(cleanKey);
    }
  }
}
