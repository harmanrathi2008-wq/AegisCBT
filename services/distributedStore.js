/**
 * HRTA AEGIS — Distributed State Store (Upstash Redis REST + Bounded Local LRU)
 * Provides horizontally scalable shared state across Node instances without
 * requiring extra native socket drivers. Automatically uses Upstash Redis REST
 * when configured (UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN) and falls
 * back gracefully to a strictly bounded in-memory LRU cache when Redis is
 * unconfigured or transiently unavailable (protected by a circuit breaker).
 */

import crypto from 'crypto';

const DEFAULT_MAX_LOCAL_ENTRIES = 200_000;
const REDIS_CIRCUIT_OPEN_MS = 15_000;
const REDIS_FAILURE_THRESHOLD = 4;
const REDIS_REQUEST_TIMEOUT_MS = 1500;

/**
 * Strictly bounded TTL + LRU Map (prevents unbounded RAM growth under 100k+ traffic).
 */
export class BoundedTtlCache {
  constructor({ maxEntries = DEFAULT_MAX_LOCAL_ENTRIES, defaultTtlMs = 60_000 } = {}) {
    this.maxEntries = Math.max(100, Number(maxEntries) || DEFAULT_MAX_LOCAL_ENTRIES);
    this.defaultTtlMs = Math.max(1000, Number(defaultTtlMs) || 60_000);
    this.store = new Map();
    this.cleanupTimer = setInterval(() => this.prune(), 60_000);
    if (typeof this.cleanupTimer.unref === 'function') this.cleanupTimer.unref();
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh LRU order
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  has(key) {
    return this.get(key) !== undefined;
  }

  set(key, value, ttlMs = this.defaultTtlMs) {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      // Evict oldest (LRU) key
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    const expiresAt = ttlMs > 0 ? Date.now() + ttlMs : 0;
    this.store.set(key, { value, expiresAt });
    return this;
  }

  delete(key) {
    return this.store.delete(key);
  }

  deleteWhere(predicate) {
    if (typeof predicate !== 'function') return 0;
    let deleted = 0;
    for (const [k, entry] of this.store.entries()) {
      if (predicate(k, entry)) {
        this.store.delete(k);
        deleted++;
      }
    }
    return deleted;
  }

  clear() {
    this.store.clear();
  }

  dispose() {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    this.cleanupTimer = null;
    this.store.clear();
  }

  get size() {
    return this.store.size;
  }

  prune() {
    const now = Date.now();
    let removed = 0;
    for (const [k, entry] of this.store.entries()) {
      if (entry.expiresAt && now > entry.expiresAt) {
        this.store.delete(k);
        removed++;
      }
    }
    return removed;
  }
}

/**
 * Enforces a hard upper bound on any plain Map (evicting oldest insertion keys).
 */
export function setBoundedMapEntry(map, key, value, maxEntries = 150_000) {
  if (!map || typeof map.set !== 'function') return;
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
}

/**
 * Drop-in Map subclass with strict LRU upper-bound eviction to prevent OOM under traffic floods.
 */
export class BoundedMap extends Map {
  constructor(maxEntries = 150_000) {
    super();
    this.maxEntries = Math.max(100, Number(maxEntries) || 150_000);
  }

  set(key, value) {
    if (super.has(key)) {
      super.delete(key);
    } else if (super.size >= this.maxEntries) {
      const oldestKey = super.keys().next().value;
      if (oldestKey !== undefined) {
        super.delete(oldestKey);
      }
    }
    return super.set(key, value);
  }
}

// Shared local L1 fallback caches scaled for 100k+ concurrent candidates
const localKvCache = new BoundedTtlCache({ maxEntries: 200_000, defaultTtlMs: 60_000 });
const localWindowCounters = new BoundedTtlCache({ maxEntries: 200_000, defaultTtlMs: 60_000 });
const localLeases = new BoundedTtlCache({ maxEntries: 500, defaultTtlMs: 30_000 });
const localLeaseFences = new BoundedMap(5_000);
const localCachePruneTimer = setInterval(() => {
  localKvCache.prune();
  localWindowCounters.prune();
  localLeases.prune();
}, 60 * 1000);
if (typeof localCachePruneTimer.unref === 'function') localCachePruneTimer.unref();

/**
 * Generates a unique, run-scoped lease owner token so concurrent workers or
 * consecutive runs on the same host never alias on shared INSTANCE_ID.
 */
export function createLeaseOwnerToken(scope = 'worker') {
  const cleanScope = String(scope || 'worker').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'worker';
  return `${INSTANCE_ID}:${cleanScope}:${crypto.randomUUID()}`;
}

function isEvalUnsupportedError(errorMsg) {
  return /unknown command|eval.*not supported|noscript/i.test(String(errorMsg || ''));
}

// Redis circuit breaker & fallback telemetry (prevents request stalls if Upstash is unreachable)
let redisConsecutiveFailures = 0;
let redisCircuitOpenUntil = 0;
let redisRateLimitFallbackCount = 0;
let lastRedisRateLimitError = null;

const HOST_TAG = String(process.env.RENDER_INSTANCE_ID || process.env.HOSTNAME || 'hrta-pod')
  .replace(/[^a-zA-Z0-9_-]/g, '')
  .slice(0, 32) || 'hrta-pod';
export const INSTANCE_ID = `${HOST_TAG}-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;

export function getRedisConfig(env = process.env) {
  const rawUrl = (
    env.UPSTASH_REDIS_REST_URL ||
    env.UPSTASH_REDIS_URL ||
    env.REDIS_REST_URL ||
    ''
  ).trim();
  const token = (
    env.UPSTASH_REDIS_REST_TOKEN ||
    env.UPSTASH_REDIS_TOKEN ||
    env.REDIS_REST_TOKEN ||
    env.REDIS_TOKEN ||
    ''
  ).trim();

  // Only treat HTTPS/HTTP REST URLs as Upstash REST endpoints
  const url = /^https?:\/\//i.test(rawUrl) ? rawUrl.replace(/\/+$/, '') : '';
  const prefix = (env.REDIS_KEY_PREFIX || 'hrta').trim().replace(/:+$/, '');

  return {
    configured: Boolean(url && token),
    url,
    token,
    prefix
  };
}

export function isRedisConfigured(env = process.env) {
  return getRedisConfig(env).configured;
}

export function prefixKey(key, env = process.env) {
  const { prefix } = getRedisConfig(env);
  if (String(key).startsWith(`${prefix}:`)) return String(key);
  return `${prefix}:${key}`;
}

/**
 * Executes a single Upstash REST command with strict timeout and circuit breaker.
 */
export async function executeRedisCommand(command, args = [], { env = process.env, fetchImpl = fetch } = {}) {
  const cfg = getRedisConfig(env);
  if (!cfg.configured) return { ok: false, result: null, skipped: true };

  const now = Date.now();
  if (redisCircuitOpenUntil > now) {
    return { ok: false, result: null, circuitOpen: true };
  }

  try {
    const res = await fetchImpl(cfg.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify([command, ...args]),
      signal: AbortSignal.timeout(REDIS_REQUEST_TIMEOUT_MS)
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const payload = await res.json();
    if (payload && payload.error) {
      throw new Error(String(payload.error));
    }

    redisConsecutiveFailures = 0;
    return { ok: true, result: payload?.result ?? null };
  } catch (err) {
    redisConsecutiveFailures += 1;
    if (redisConsecutiveFailures >= REDIS_FAILURE_THRESHOLD) {
      redisCircuitOpenUntil = Date.now() + REDIS_CIRCUIT_OPEN_MS;
    }
    return { ok: false, result: null, error: err.message };
  }
}

/**
 * Executes a Redis pipeline (multiple commands in 1 HTTP round-trip) on Upstash REST.
 */
export async function executeRedisPipeline(commands = [], { env = process.env, fetchImpl = fetch } = {}) {
  const cfg = getRedisConfig(env);
  if (!cfg.configured || !Array.isArray(commands) || commands.length === 0) {
    return { ok: false, results: null, skipped: true };
  }

  const now = Date.now();
  if (redisCircuitOpenUntil > now) {
    return { ok: false, results: null, circuitOpen: true };
  }

  try {
    const res = await fetchImpl(`${cfg.url}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(REDIS_REQUEST_TIMEOUT_MS)
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const payload = await res.json();
    if (!Array.isArray(payload)) {
      throw new Error('Malformed pipeline response');
    }

    redisConsecutiveFailures = 0;
    return { ok: true, results: payload.map((item) => item?.result ?? null) };
  } catch (err) {
    redisConsecutiveFailures += 1;
    if (redisConsecutiveFailures >= REDIS_FAILURE_THRESHOLD) {
      redisCircuitOpenUntil = Date.now() + REDIS_CIRCUIT_OPEN_MS;
    }
    return { ok: false, results: null, error: err.message };
  }
}

export function resetRedisCircuitForTests() {
  redisConsecutiveFailures = 0;
  redisCircuitOpenUntil = 0;
  redisRateLimitFallbackCount = 0;
  lastRedisRateLimitError = null;
  localKvCache.clear();
  localWindowCounters.clear();
  localLeases.clear();
  localLeaseFences.clear();
}

export async function distributedGetWithStatus(key, opts = {}) {
  const fullKey = prefixKey(key, opts.env);
  const cfg = getRedisConfig(opts.env);
  if (cfg.configured) {
    const redisRes = await executeRedisCommand('GET', [fullKey], opts);
    if (!redisRes.ok) {
      return {
        ok: false,
        value: null,
        error: redisRes.error || (redisRes.circuitOpen ? 'redis_circuit_open' : 'redis_unavailable')
      };
    }
    return { ok: true, value: redisRes.result };
  }
  const localVal = localKvCache.get(fullKey);
  return { ok: true, value: localVal === undefined ? null : localVal };
}

export async function distributedGetStrict(key, opts = {}) {
  const res = await distributedGetWithStatus(key, opts);
  if (!res.ok) {
    const err = new Error(`Distributed read failed: ${res.error || 'redis_unavailable'}`);
    err.code = 'REDIS_UNAVAILABLE';
    err.status = 503;
    throw err;
  }
  return res.value;
}

export async function distributedGet(key, opts = {}) {
  const res = await distributedGetWithStatus(key, opts);
  return res.ok ? res.value : null;
}

export async function distributedSet(key, value, ttlSeconds = 300, opts = {}) {
  const fullKey = prefixKey(key, opts.env);
  const ttl = Math.max(1, Math.floor(Number(ttlSeconds) || 300));
  const strVal = typeof value === 'string' ? value : String(value);

  const cfg = getRedisConfig(opts.env);
  if (cfg.configured) {
    const res = await executeRedisCommand('SET', [fullKey, strVal, 'EX', ttl], opts);
    return res.ok;
  }
  localKvCache.set(fullKey, strVal, ttl * 1000);
  return true;
}

export async function distributedDel(key, opts = {}) {
  const fullKey = prefixKey(key, opts.env);
  localKvCache.delete(fullKey);
  const cfg = getRedisConfig(opts.env);
  if (cfg.configured) {
    const res = await executeRedisCommand('DEL', [fullKey], opts);
    return res.ok;
  }
  return true;
}

export async function distributedGetJson(key, opts = {}) {
  const raw = await distributedGet(key, opts);
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

export async function distributedGetJsonWithStatus(key, opts = {}) {
  const fullKey = prefixKey(key, opts.env);
  const cfg = getRedisConfig(opts.env);
  if (cfg.configured) {
    const redisRes = await executeRedisCommand('GET', [fullKey], opts);
    if (!redisRes.ok) {
      return { ok: false, value: null, error: redisRes.error || (redisRes.circuitOpen ? 'redis_circuit_open' : 'redis_error') };
    }
    if (redisRes.result === null || redisRes.result === undefined) {
      return { ok: true, value: null };
    }
    if (typeof redisRes.result === 'object') {
      return { ok: true, value: redisRes.result };
    }
    try {
      return { ok: true, value: JSON.parse(redisRes.result) };
    } catch (_) {
      return { ok: true, value: null };
    }
  }
  const localVal = localKvCache.get(fullKey);
  if (localVal === undefined || localVal === null) return { ok: true, value: null };
  try {
    return { ok: true, value: typeof localVal === 'object' ? localVal : JSON.parse(localVal) };
  } catch (_) {
    return { ok: true, value: null };
  }
}

export async function distributedSetJson(key, value, ttlSeconds = 300, opts = {}) {
  return distributedSet(key, JSON.stringify(value), ttlSeconds, opts);
}

function incrementLocalWindowCounter(fullKey, winSec = 60, now = Date.now()) {
  const existing = localWindowCounters.get(fullKey);
  if (!existing || now >= existing.resetAt) {
    const resetAt = now + winSec * 1000;
    localWindowCounters.set(fullKey, { count: 1, resetAt }, winSec * 1000);
    return {
      count: 1,
      resetTime: new Date(resetAt),
      retryAfter: winSec,
      backend: 'memory'
    };
  }

  existing.count += 1;
  const remainingMs = Math.max(1000, existing.resetAt - now);
  localWindowCounters.set(fullKey, existing, remainingMs);
  return {
    count: existing.count,
    resetTime: new Date(existing.resetAt),
    retryAfter: Math.max(1, Math.ceil(remainingMs / 1000)),
    backend: 'memory'
  };
}

/**
 * Atomic fixed-window counter across pods via Upstash Redis pipeline.
 * Uses local bounded LRU window counters only when Redis is not configured.
 */
export async function distributedIncrWithWindow(key, windowSeconds = 60, opts = {}) {
  const fullKey = prefixKey(`rl:${key}`, opts.env);
  const winSec = Math.max(1, Math.floor(Number(windowSeconds) || 60));
  const now = Date.now();
  const cfg = getRedisConfig(opts.env);

  if (cfg.configured) {
    const pipeRes = await executeRedisPipeline(
      [
        ['INCR', fullKey],
        ['TTL', fullKey]
      ],
      opts
    );

    if (pipeRes.ok && Array.isArray(pipeRes.results)) {
      const parsedCount = Math.trunc(Number(pipeRes.results[0]));
      const count = Number.isFinite(parsedCount) && parsedCount >= 1 ? parsedCount : 1;
      let ttlSec = Number(pipeRes.results[1]);
      if (!Number.isFinite(ttlSec) || ttlSec < 0) {
        await executeRedisCommand('EXPIRE', [fullKey, winSec], opts);
        ttlSec = winSec;
      }
      return {
        count,
        resetTime: new Date(now + ttlSec * 1000),
        retryAfter: Math.max(1, ttlSec),
        backend: 'redis'
      };
    }

    return {
      count: 0,
      resetTime: new Date(now + winSec * 1000),
      retryAfter: winSec,
      backend: 'redis_unavailable',
      error: pipeRes.error || 'Redis unavailable'
    };
  }

  // Single-instance bounded local window counter (when Redis is not configured)
  return incrementLocalWindowCounter(fullKey, winSec, now);
}

/**
 * Atomic decrement for distributed counters.
 * Decrements the counter in Redis or local memory.
 */
export async function distributedDecr(key, opts = {}) {
  const fullKey = prefixKey(key, opts.env);
  const cfg = getRedisConfig(opts.env);

  const existing = localWindowCounters.get(fullKey);
  if (existing && existing.count > 0) {
    existing.count -= 1;
  }

  if (cfg.configured) {
    const res = await executeRedisCommand('DECR', [fullKey], opts);
    if (res.ok) {
      const val = Number(res.result);
      if (Number.isFinite(val) && val <= 0) {
        await executeRedisCommand('DEL', [fullKey], opts);
      }
      return { ok: true, count: Math.max(0, val) };
    }
    return { ok: false, error: res.error || 'Redis unavailable' };
  }

  return { ok: true, count: existing ? Math.max(0, existing.count) : 0 };
}

/**
 * Distributed leader-election lease (`SET key ownerId NX EX ttlSeconds`).
 * When Redis is configured, fails closed (returns false) if Redis is unreachable
 * so multiple pods never grant themselves duplicate split-brain leadership.
 */
const localLockMutexTails = new Map();
const MAX_LOCAL_LOCK_MUTEXES = 100_000;

export async function acquireDistributedLeaseStatus(leaseName, ttlSeconds = 30, ownerId = INSTANCE_ID, opts = {}) {
  const fullKey = prefixKey(`lease:${leaseName}`, opts.env);
  const ttl = Math.max(2, Math.floor(Number(ttlSeconds) || 30));
  const cfg = getRedisConfig(opts.env);

  if (cfg.configured) {
    const redisRes = await executeRedisCommand('SET', [fullKey, ownerId, 'NX', 'EX', ttl], opts);
    if (!redisRes.ok) {
      return { acquired: false, reason: 'redis_unavailable', ownerId };
    }
    if (redisRes.result === 'OK') {
      localLeases.set(fullKey, ownerId, ttl * 1000);
      return { acquired: true, reason: 'acquired', ownerId };
    }
    return { acquired: false, reason: 'already_held', ownerId };
  }

  // Single-instance local lease guard (only when Redis is not configured)
  const currentOwner = localLeases.get(fullKey);
  if (currentOwner && currentOwner !== ownerId) {
    return { acquired: false, reason: 'already_held', ownerId };
  }
  localLeases.set(fullKey, ownerId, ttl * 1000);
  return { acquired: true, reason: 'acquired', ownerId };
}

export async function acquireDistributedLease(leaseName, ttlSeconds = 30, ownerId = INSTANCE_ID, opts = {}) {
  const status = await acquireDistributedLeaseStatus(leaseName, ttlSeconds, ownerId, opts);
  return status.acquired;
}

export async function acquireFencedLeaseStatus(
  leaseName,
  ttlSeconds = 30,
  ownerId = createLeaseOwnerToken('fenced'),
  opts = {}
) {
  const fullKey = prefixKey(`lease:${leaseName}`, opts.env);
  const fenceKey = prefixKey(`lease_fence:${leaseName}`, opts.env);
  const ttl = Math.max(2, Math.floor(Number(ttlSeconds) || 30));
  const cfg = getRedisConfig(opts.env);

  if (cfg.configured) {
    const luaAcquireFenced =
      "if redis.call('set', KEYS[1], ARGV[1], 'NX', 'EX', tonumber(ARGV[2])) then return redis.call('incr', KEYS[2]) else return 0 end";
    const evalRes = await executeRedisCommand(
      'EVAL',
      [luaAcquireFenced, 2, fullKey, fenceKey, ownerId, ttl],
      opts
    );
    if (evalRes.ok) {
      const fenceNum = Number(evalRes.result);
      if (Number.isFinite(fenceNum) && fenceNum > 0) {
        const leaseExpiresAtMs = Date.now() + ttl * 1000;
        localLeases.set(fullKey, ownerId, ttl * 1000);
        localLeaseFences.set(fenceKey, fenceNum);
        return {
          acquired: true,
          reason: 'acquired',
          ownerId,
          fenceToken: fenceNum,
          leaseExpiresAtMs
        };
      }
      return {
        acquired: false,
        reason: 'already_held',
        ownerId,
        fenceToken: null,
        leaseExpiresAtMs: 0
      };
    }

    if (isEvalUnsupportedError(evalRes.error)) {
      const setRes = await executeRedisCommand('SET', [fullKey, ownerId, 'NX', 'EX', ttl], opts);
      if (!setRes.ok) {
        return {
          acquired: false,
          reason: setRes.circuitOpen ? 'redis_circuit_open' : 'redis_unavailable',
          ownerId,
          fenceToken: null,
          leaseExpiresAtMs: 0,
          error: setRes.error || 'redis_unavailable'
        };
      }
      if (setRes.result !== 'OK') {
        return {
          acquired: false,
          reason: 'already_held',
          ownerId,
          fenceToken: null,
          leaseExpiresAtMs: 0
        };
      }
      const incrRes = await executeRedisCommand('INCR', [fenceKey], opts);
      if (!incrRes.ok) {
        await releaseDistributedLease(leaseName, ownerId, opts).catch(() => {});
        return {
          acquired: false,
          reason: 'redis_unavailable',
          ownerId,
          fenceToken: null,
          leaseExpiresAtMs: 0,
          error: incrRes.error || 'fence_incr_failed'
        };
      }
      const fenceNum = Number(incrRes.result) || 1;
      const leaseExpiresAtMs = Date.now() + ttl * 1000;
      localLeases.set(fullKey, ownerId, ttl * 1000);
      localLeaseFences.set(fenceKey, fenceNum);
      return {
        acquired: true,
        reason: 'acquired',
        ownerId,
        fenceToken: fenceNum,
        leaseExpiresAtMs
      };
    }

    return {
      acquired: false,
      reason: evalRes.circuitOpen ? 'redis_circuit_open' : 'redis_unavailable',
      ownerId,
      fenceToken: null,
      leaseExpiresAtMs: 0,
      error: evalRes.error || 'redis_unavailable'
    };
  }

  const currentOwner = localLeases.get(fullKey);
  if (currentOwner && currentOwner !== ownerId) {
    return {
      acquired: false,
      reason: 'already_held',
      ownerId,
      fenceToken: null,
      leaseExpiresAtMs: 0
    };
  }
  const nextFence = (Number(localLeaseFences.get(fenceKey)) || 0) + 1;
  const leaseExpiresAtMs = Date.now() + ttl * 1000;
  localLeases.set(fullKey, ownerId, ttl * 1000);
  localLeaseFences.set(fenceKey, nextFence);
  return {
    acquired: true,
    reason: 'acquired',
    ownerId,
    fenceToken: nextFence,
    leaseExpiresAtMs
  };
}

export async function getDistributedLeaseFenceToken(leaseName, opts = {}) {
  const fenceKey = prefixKey(`lease_fence:${leaseName}`, opts.env);
  const cfg = getRedisConfig(opts.env);
  if (cfg.configured) {
    const res = await executeRedisCommand('GET', [fenceKey], opts);
    if (!res.ok) {
      return { ok: false, fenceToken: null, error: res.error || 'redis_unavailable' };
    }
    const num = res.result === null || res.result === undefined ? 0 : Number(res.result);
    return { ok: true, fenceToken: Number.isFinite(num) ? num : 0 };
  }
  const localVal = Number(localLeaseFences.get(fenceKey)) || 0;
  return { ok: true, fenceToken: localVal };
}

/**
 * Renews an active distributed lease ONLY if `ownerId` (and optional `expectedFenceToken`)
 * still holds ownership, distinguishing true lease loss from transient Redis errors.
 */
export async function renewDistributedLeaseStatus(leaseName, ownerId, ttlSeconds = 30, opts = {}) {
  if (!ownerId) {
    return {
      renewed: false,
      lost: true,
      transientError: false,
      reason: 'missing_owner',
      ownerId: '',
      leaseExpiresAtMs: 0
    };
  }

  const fullKey = prefixKey(`lease:${leaseName}`, opts.env);
  const fenceKey = prefixKey(`lease_fence:${leaseName}`, opts.env);
  const ttl = Math.max(2, Math.floor(Number(ttlSeconds) || 30));
  const hasFenceCheck = opts.expectedFenceToken !== undefined && opts.expectedFenceToken !== null;
  const expectedFence = hasFenceCheck ? Number(opts.expectedFenceToken) : null;
  const cfg = getRedisConfig(opts.env);

  if (cfg.configured) {
    const luaRenew = hasFenceCheck
      ? "if redis.call('get', KEYS[1]) == ARGV[1] and tonumber(redis.call('get', KEYS[2]) or '0') == tonumber(ARGV[3]) then redis.call('expire', KEYS[1], tonumber(ARGV[2])) return 1 else return 0 end"
      : "if redis.call('get', KEYS[1]) == ARGV[1] then redis.call('expire', KEYS[1], tonumber(ARGV[2])) return 1 else return 0 end";

    const evalArgs = hasFenceCheck
      ? [luaRenew, 2, fullKey, fenceKey, ownerId, ttl, expectedFence]
      : [luaRenew, 1, fullKey, ownerId, ttl];

    const evalRes = await executeRedisCommand('EVAL', evalArgs, opts);
    if (evalRes.ok) {
      if (Number(evalRes.result) > 0) {
        const leaseExpiresAtMs = Date.now() + ttl * 1000;
        localLeases.set(fullKey, ownerId, ttl * 1000);
        return {
          renewed: true,
          lost: false,
          transientError: false,
          reason: 'renewed',
          ownerId,
          leaseExpiresAtMs
        };
      }
      if (localLeases.get(fullKey) === ownerId) {
        localLeases.delete(fullKey);
      }
      return {
        renewed: false,
        lost: true,
        transientError: false,
        reason: 'lease_lost',
        ownerId,
        leaseExpiresAtMs: 0
      };
    }

    return {
      renewed: false,
      lost: false,
      transientError: true,
      reason: evalRes.circuitOpen ? 'redis_circuit_open' : 'redis_unavailable',
      error: evalRes.error || 'redis_unavailable',
      ownerId,
      leaseExpiresAtMs: 0
    };
  }

  const currentOwner = localLeases.get(fullKey);
  const currentFence = Number(localLeaseFences.get(fenceKey)) || 0;
  if (!currentOwner || currentOwner !== ownerId || (hasFenceCheck && currentFence !== expectedFence)) {
    if (currentOwner === ownerId) {
      localLeases.delete(fullKey);
    }
    return {
      renewed: false,
      lost: true,
      transientError: false,
      reason: 'lease_lost',
      ownerId,
      leaseExpiresAtMs: 0
    };
  }

  const leaseExpiresAtMs = Date.now() + ttl * 1000;
  localLeases.set(fullKey, ownerId, ttl * 1000);
  return {
    renewed: true,
    lost: false,
    transientError: false,
    reason: 'renewed',
    ownerId,
    leaseExpiresAtMs
  };
}

export async function renewDistributedLease(leaseName, ownerId, ttlSeconds = 30, opts = {}) {
  const status = await renewDistributedLeaseStatus(leaseName, ownerId, ttlSeconds, opts);
  return status.renewed;
}

/**
 * Ownership-verified periodic lease heartbeat with transient-blip tolerance up to
 * the confirmed lease expiry deadline (aborts cleanly before another worker can take over).
 */
export function createLeaseHeartbeat({
  leaseName,
  ownerId,
  fenceToken = null,
  ttlSeconds = 30,
  renewIntervalMs = null,
  safetyMarginMs = null,
  onLeaseLost = null,
  logger = console,
  opts = {}
} = {}) {
  const ttl = Math.max(2, Math.floor(Number(ttlSeconds) || 30));
  const resolvedMarginMs = safetyMarginMs !== null && safetyMarginMs !== undefined
    ? Math.max(0, Number(safetyMarginMs))
    : Math.min(5000, Math.floor(ttl * 250));
  const resolvedIntervalMs = renewIntervalMs !== null && renewIntervalMs !== undefined
    ? Math.max(50, Number(renewIntervalMs))
    : Math.max(1000, Math.floor((ttl * 1000) / 3));

  const abortController = new AbortController();
  let lastConfirmedExpiryMs = Date.now() + ttl * 1000;
  let lost = false;
  let stopped = false;
  let consecutiveTransientErrors = 0;
  let timer = null;
  let inFlight = null;

  const markLost = (detail) => {
    if (lost) return;
    lost = true;
    stopped = true;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    const reasonMsg = detail?.reason || 'lease_lost';
    if (!abortController.signal.aborted) {
      abortController.abort(new Error(`LEASE_LOST:${reasonMsg}`));
    }
    if (typeof onLeaseLost === 'function') {
      try {
        Promise.resolve(onLeaseLost(detail)).catch(() => {});
      } catch (_) {}
    }
  };

  const renewNow = async () => {
    if (lost) {
      return { ok: false, lost: true, transientError: false, reason: 'lease_lost' };
    }
    if (inFlight) return inFlight;

    inFlight = (async () => {
      const res = await renewDistributedLeaseStatus(leaseName, ownerId, ttl, {
        ...opts,
        expectedFenceToken: fenceToken
      });
      if (res.renewed) {
        consecutiveTransientErrors = 0;
        lastConfirmedExpiryMs = res.leaseExpiresAtMs || (Date.now() + ttl * 1000);
        return { ok: true, lost: false, transientError: false, reason: 'renewed' };
      }
      if (res.lost) {
        markLost(res);
        return { ok: false, lost: true, transientError: false, reason: res.reason || 'lease_lost' };
      }

      consecutiveTransientErrors += 1;
      const now = Date.now();
      if (now >= lastConfirmedExpiryMs - resolvedMarginMs) {
        markLost({ ...res, lost: true, reason: 'renewal_ttl_exhausted' });
        return { ok: false, lost: true, transientError: true, reason: 'renewal_ttl_exhausted' };
      }
      logger?.warn?.(
        `[Distributed Lease] Transient error renewing "${leaseName}" (${res.reason}); ` +
        `${Math.max(0, lastConfirmedExpiryMs - now)}ms remaining before hard lease loss`
      );
      return {
        ok: false,
        lost: false,
        transientError: true,
        reason: res.reason || 'redis_unavailable',
        consecutiveTransientErrors
      };
    })().finally(() => {
      inFlight = null;
    });

    return inFlight;
  };

  timer = setInterval(() => {
    if (stopped || lost) return;
    renewNow().catch(() => {});
  }, resolvedIntervalMs);
  if (typeof timer.unref === 'function') timer.unref();

  return {
    ownerId,
    fenceToken,
    signal: abortController.signal,
    get lost() {
      return lost;
    },
    get consecutiveTransientErrors() {
      return consecutiveTransientErrors;
    },
    get lastConfirmedExpiryMs() {
      return lastConfirmedExpiryMs;
    },
    isValid() {
      return !lost && Date.now() < lastConfirmedExpiryMs;
    },
    renewNow,
    stop() {
      stopped = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    }
  };
}

export async function releaseDistributedLease(leaseName, ownerId = INSTANCE_ID, opts = {}) {
  const fullKey = prefixKey(`lease:${leaseName}`, opts.env);
  const fenceKey = prefixKey(`lease_fence:${leaseName}`, opts.env);
  if (localLeases.get(fullKey) === ownerId) {
    localLeases.delete(fullKey);
  }

  const cfg = getRedisConfig(opts.env);
  if (!cfg.configured) {
    return true;
  }

  const hasFenceCheck = opts.expectedFenceToken !== undefined && opts.expectedFenceToken !== null;
  const expectedFence = hasFenceCheck ? Number(opts.expectedFenceToken) : null;
  const luaUnlock = hasFenceCheck
    ? "if redis.call('get', KEYS[1]) == ARGV[1] and tonumber(redis.call('get', KEYS[2]) or '0') == tonumber(ARGV[2]) then return redis.call('del', KEYS[1]) else return 0 end"
    : "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

  const evalArgs = hasFenceCheck
    ? [luaUnlock, 2, fullKey, fenceKey, ownerId, expectedFence]
    : [luaUnlock, 1, fullKey, ownerId];

  const evalRes = await executeRedisCommand('EVAL', evalArgs, opts);
  if (evalRes.ok) {
    return Number(evalRes.result) > 0;
  }

  // Only fall back when the proxy/mock explicitly does not expose Lua EVAL;
  // never issue a non-atomic GET+DEL on transient network outages.
  if (isEvalUnsupportedError(evalRes.error)) {
    const currentRes = await executeRedisCommand('GET', [fullKey], opts);
    if (currentRes.ok && currentRes.result === ownerId) {
      if (hasFenceCheck) {
        const fenceRes = await executeRedisCommand('GET', [fenceKey], opts);
        if (!fenceRes.ok || Number(fenceRes.result) !== expectedFence) {
          return false;
        }
      }
      const delRes = await executeRedisCommand('DEL', [fullKey], opts);
      return Boolean(delRes.ok);
    }
  }
  return false;
}

/**
 * Serializes critical mutations across BOTH the current process and multi-pod Redis workers
 * using an in-process mutex tail + owner-verified distributed Redis lease.
 */
export async function withDistributedLock(
  lockName,
  fn,
  {
    ttlSeconds = 15,
    waitTimeoutMs = 4000,
    retryDelayMs = 40,
    failOpenOnRedisError,
    fenced = false,
    renewLease = false,
    renewIntervalMs = null,
    onLeaseLost = null,
    env = process.env,
    fetchImpl = fetch
  } = {}
) {
  const resolvedFailOpen = failOpenOnRedisError !== undefined
    ? Boolean(failOpenOnRedisError)
    : String(env?.NODE_ENV || '').trim().toLowerCase() !== 'production';
  const cleanName = String(lockName || 'default').slice(0, 160);
  if (!localLockMutexTails.has(cleanName) && localLockMutexTails.size >= MAX_LOCAL_LOCK_MUTEXES) {
    const err = new Error('Local coordination lock capacity reached.');
    err.code = 'LOCAL_LOCK_CAPACITY';
    err.status = 503;
    throw err;
  }
  const prev = localLockMutexTails.get(cleanName) || Promise.resolve();

  const run = prev.catch(() => {}).then(async () => {
    const ownerToken = `${INSTANCE_ID}:${crypto.randomUUID()}`;
    const opts = { env, fetchImpl };
    const deadline = Date.now() + Math.max(0, Number(waitTimeoutMs) || 0);
    let distributedAcquired = false;
    let fenceToken = null;

    while (true) {
      const lease = fenced
        ? await acquireFencedLeaseStatus(cleanName, ttlSeconds, ownerToken, opts)
        : await acquireDistributedLeaseStatus(cleanName, ttlSeconds, ownerToken, opts);
      if (lease.acquired) {
        distributedAcquired = true;
        fenceToken = lease.fenceToken ?? null;
        break;
      }
      if (lease.reason === 'redis_unavailable' || lease.reason === 'redis_circuit_open') {
        if (resolvedFailOpen) {
          break;
        }
        const err = new Error('Distributed coordination lock is temporarily unavailable.');
        err.code = 'DISTRIBUTED_LOCK_UNAVAILABLE';
        err.status = 503;
        throw err;
      }
      if (Date.now() >= deadline) {
        const err = new Error('Concurrent operation in progress. Please retry in a moment.');
        err.code = 'DISTRIBUTED_LOCK_TIMEOUT';
        err.status = 409;
        throw err;
      }
      const jitter = Math.floor(Math.random() * 20);
      await new Promise((r) => setTimeout(r, Math.max(15, retryDelayMs) + jitter));
    }

    const heartbeat = (distributedAcquired && renewLease)
      ? createLeaseHeartbeat({
          leaseName: cleanName,
          ownerId: ownerToken,
          fenceToken,
          ttlSeconds,
          renewIntervalMs,
          onLeaseLost,
          opts
        })
      : null;

    try {
      return await fn({
        ownerToken,
        fenceToken,
        signal: heartbeat?.signal || null,
        heartbeat
      });
    } finally {
      heartbeat?.stop();
      if (distributedAcquired) {
        await releaseDistributedLease(
          cleanName,
          ownerToken,
          fenceToken !== null ? { ...opts, expectedFenceToken: fenceToken } : opts
        ).catch(() => {});
      }
    }
  });

  const cleanup = run.catch(() => {}).finally(() => {
    if (localLockMutexTails.get(cleanName) === cleanup) {
      localLockMutexTails.delete(cleanName);
    }
  });
  localLockMutexTails.set(cleanName, cleanup);
  return run;
}

/**
 * Controls whether DB-writing background workers run on this process.
 * Set ENABLE_BACKGROUND_WORKERS=false on dedicated HTTP pods when running a separate worker pod.
 */
export function isBackgroundWorkersEnabled(env = process.env) {
  if (env.NODE_ENV === 'test') return false;
  const flag = String(env.ENABLE_BACKGROUND_WORKERS ?? 'true').trim().toLowerCase();
  return flag !== 'false' && flag !== '0' && flag !== 'off';
}

/**
 * Drop-in `express-rate-limit` v8 Store backed by `distributedIncrWithWindow`.
 * Shares rate-limit counts across all pods when Redis is configured, and uses
 * bounded local memory otherwise.
 */
export function createExpressRateLimitRedisStore({ prefix = 'erl', windowMs = 60_000 } = {}) {
  const defaultWindowSec = Math.max(1, Math.ceil(windowMs / 1000));
  let resolvedWindowSec = defaultWindowSec;

  return {
    localKeys: false,
    prefix: `${prefix}:`,
    init(options) {
      if (options?.windowMs) {
        resolvedWindowSec = Math.max(1, Math.ceil(options.windowMs / 1000));
      }
    },
    async increment(key) {
      const res = await distributedIncrWithWindow(`${prefix}:${key}`, resolvedWindowSec);
      if (res && res.backend !== 'redis_unavailable' && Number.isInteger(res.count) && res.count >= 1) {
        return {
          totalHits: res.count,
          resetTime: res.resetTime
        };
      }
      redisRateLimitFallbackCount += 1;
      lastRedisRateLimitError = res?.error || 'redis_unavailable';
      const localRes = incrementLocalWindowCounter(prefixKey(`rl:${prefix}:${key}`), resolvedWindowSec, Date.now());
      return {
        totalHits: Math.max(1, Math.trunc(localRes.count) || 1),
        resetTime: localRes.resetTime
      };
    },
    async decrement(key) {
      const fullKey = prefixKey(`rl:${prefix}:${key}`);
      const existing = localWindowCounters.get(fullKey);
      if (existing && existing.count > 0) {
        existing.count -= 1;
      }
      await executeRedisCommand('DECR', [fullKey]);
    },
    async resetKey(key) {
      const fullKey = prefixKey(`rl:${prefix}:${key}`);
      localWindowCounters.delete(fullKey);
      await executeRedisCommand('DEL', [fullKey]);
    }
  };
}

export function getDistributedStoreStats() {
  const cfg = getRedisConfig();
  return {
    instanceId: INSTANCE_ID,
    redisConfigured: cfg.configured,
    redisCircuitOpen: redisCircuitOpenUntil > Date.now(),
    redisRateLimitFallbackCount,
    lastRedisRateLimitError,
    localKvEntries: localKvCache.size,
    localWindowCounterEntries: localWindowCounters.size,
    backgroundWorkersEnabled: isBackgroundWorkersEnabled()
  };
}
