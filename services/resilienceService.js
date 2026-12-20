/**
 * HRTA AEGIS — High-Concurrency Resilience & Read-Coalescing Service
 * Protects Node workers and PostgreSQL/Supabase under 100,000 concurrent requests:
 * 1. CircuitBreaker: fast-fails degraded external dependencies (Resend, Cloudinary, LiveKit, Groq).
 * 2. ConcurrencyBulkhead: bounds simultaneous outbound calls + queue depth so slow third-party APIs
 *    cannot exhaust event-loop sockets or heap memory.
 * 3. SingleFlightCache: coalesces concurrent identical reads (e.g. 10,000 students loading exam
 *    questions at the same second) into 1 single upstream DB fetch with L1 LRU + optional Redis L2.
 */

import { BoundedTtlCache, distributedGetJson, distributedSetJson, distributedDel } from './distributedStore.js';

export class CircuitOpenError extends Error {
  constructor(name, retryAfterMs) {
    super(`Circuit breaker [${name}] is OPEN; retry in ${Math.ceil(retryAfterMs / 1000)}s`);
    this.name = 'CircuitOpenError';
    this.code = 'CIRCUIT_OPEN';
    this.statusCode = 503;
    this.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  }
}

export class BulkheadRejectedError extends Error {
  constructor(name) {
    super(`Service [${name}] is currently at peak concurrency capacity. Please retry shortly.`);
    this.name = 'BulkheadRejectedError';
    this.code = 'SERVICE_BUSY';
    this.statusCode = 503;
  }
}

export class OperationTimeoutError extends Error {
  constructor(name, timeoutMs) {
    super(`Upstream operation [${name}] exceeded timeout of ${timeoutMs}ms`);
    this.name = 'OperationTimeoutError';
    this.code = 'UPSTREAM_TIMEOUT';
    this.statusCode = 504;
  }
}

/**
 * Wraps any promise-producing function with a strict abort/timeout ceiling.
 */
export async function withTimeout(fn, timeoutMs = 10_000, label = 'operation') {
  if (!timeoutMs || timeoutMs <= 0) return fn();
  let timer = null;
  try {
    return await Promise.race([
      Promise.resolve().then(() => fn()),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new OperationTimeoutError(label, timeoutMs)), timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Three-state Circuit Breaker (CLOSED -> OPEN -> HALF_OPEN).
 */
export class CircuitBreaker {
  constructor({
    name = 'external',
    failureThreshold = 5,
    cooldownMs = 20_000,
    timeoutMs = 12_000
  } = {}) {
    this.name = name;
    this.failureThreshold = Math.max(1, failureThreshold);
    this.cooldownMs = Math.max(1000, cooldownMs);
    this.timeoutMs = timeoutMs;
    this.state = 'CLOSED';
    this.failures = 0;
    this.openedAt = 0;
  }

  getState() {
    if (this.state === 'OPEN' && Date.now() - this.openedAt >= this.cooldownMs) {
      return 'HALF_OPEN';
    }
    return this.state;
  }

  async execute(fn) {
    const currentState = this.getState();
    if (currentState === 'OPEN') {
      const remainingMs = Math.max(0, this.cooldownMs - (Date.now() - this.openedAt));
      throw new CircuitOpenError(this.name, remainingMs);
    }

    if (currentState === 'HALF_OPEN') {
      this.state = 'HALF_OPEN';
    }

    try {
      const result = await withTimeout(fn, this.timeoutMs, this.name);
      this.failures = 0;
      this.state = 'CLOSED';
      return result;
    } catch (err) {
      this.failures += 1;
      if (this.state === 'HALF_OPEN' || this.failures >= this.failureThreshold) {
        this.state = 'OPEN';
        this.openedAt = Date.now();
      }
      throw err;
    }
  }

  reset() {
    this.state = 'CLOSED';
    this.failures = 0;
    this.openedAt = 0;
  }
}

/**
 * Bounded Concurrency Bulkhead (limits simultaneous in-flight external calls + queue depth).
 */
export class ConcurrencyBulkhead {
  constructor({
    name = 'pool',
    maxConcurrent = 32,
    maxQueue = 128,
    queueTimeoutMs = 5_000
  } = {}) {
    this.name = name;
    this.maxConcurrent = Math.max(1, maxConcurrent);
    this.maxQueue = Math.max(0, maxQueue);
    this.queueTimeoutMs = Math.max(100, queueTimeoutMs);
    this.inFlight = 0;
    this.queue = [];
  }

  async run(fn) {
    if (this.inFlight >= this.maxConcurrent) {
      if (this.queue.length >= this.maxQueue) {
        throw new BulkheadRejectedError(this.name);
      }

      await new Promise((resolve, reject) => {
        const entry = { resolve, reject, timer: null };
        entry.timer = setTimeout(() => {
          const idx = this.queue.indexOf(entry);
          if (idx !== -1) this.queue.splice(idx, 1);
          reject(new BulkheadRejectedError(this.name));
        }, this.queueTimeoutMs);
        if (typeof entry.timer.unref === 'function') entry.timer.unref();
        this.queue.push(entry);
      });
    }

    this.inFlight += 1;
    try {
      return await fn();
    } finally {
      this.inFlight -= 1;
      const next = this.queue.shift();
      if (next) {
        if (next.timer) clearTimeout(next.timer);
        next.resolve();
      }
    }
  }

  getStats() {
    return {
      name: this.name,
      inFlight: this.inFlight,
      queued: this.queue.length,
      maxConcurrent: this.maxConcurrent,
      maxQueue: this.maxQueue
    };
  }
}

/**
 * Single-Flight Coalescing Read Cache (L1 Bounded LRU + optional Redis L2).
 * Prevents database thundering herds when thousands of concurrent users request
 * the same exam metadata, question set, or leaderboard simultaneously.
 */
export class SingleFlightCache {
  constructor({
    namespace = 'sf',
    maxEntries = 1000,
    defaultTtlMs = 20_000,
    useDistributedL2 = true
  } = {}) {
    this.namespace = namespace;
    this.defaultTtlMs = Math.max(1000, defaultTtlMs);
    this.useDistributedL2 = useDistributedL2;
    this.l1 = new BoundedTtlCache({ maxEntries, defaultTtlMs });
    this.inFlight = new Map();
    this.maxInFlight = Math.max(100, Math.min(100_000, Number(maxEntries) || 1000));
  }

  _redisKey(key) {
    return `cache:${this.namespace}:${key}`;
  }

  async getOrLoad(key, loader, { ttlMs = this.defaultTtlMs, skipL2 = false } = {}) {
    // 1. Sub-millisecond L1 hit
    const l1Hit = this.l1.get(key);
    if (l1Hit !== undefined) {
      return l1Hit;
    }

    // 2. Coalesce concurrent callers for the same key into a single upstream load
    if (this.inFlight.has(key)) {
      return this.inFlight.get(key);
    }
    if (this.inFlight.size >= this.maxInFlight) {
      const err = new Error('Read-coalesced load capacity reached.');
      err.code = 'READ_COALESCE_CAPACITY';
      err.status = 503;
      throw err;
    }

    const loadPromise = (async () => {
      try {
        // 2a. Optional Redis L2 check (shares warm reads across pods)
        if (this.useDistributedL2 && !skipL2) {
          const l2Hit = await distributedGetJson(this._redisKey(key));
          if (l2Hit !== null && l2Hit !== undefined) {
            this.l1.set(key, l2Hit, ttlMs);
            return l2Hit;
          }
        }

        // 2b. Authoritative upstream fetch (exactly once per concurrent burst)
        const freshValue = await loader();
        if (freshValue !== undefined) {
          this.l1.set(key, freshValue, ttlMs);
          if (this.useDistributedL2 && !skipL2 && freshValue !== null) {
            const ttlSec = Math.max(1, Math.ceil(ttlMs / 1000));
            distributedSetJson(this._redisKey(key), freshValue, ttlSec).catch(() => {});
          }
        }
        return freshValue;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, loadPromise);
    return loadPromise;
  }

  getOrFetch(key, loader, options) {
    return this.getOrLoad(key, loader, options);
  }

  async invalidate(key) {
    this.l1.delete(key);
    if (this.useDistributedL2) {
      await distributedDel(this._redisKey(key)).catch(() => {});
    }
  }

  clearLocal() {
    this.l1.clear();
  }
}

// Pre-configured shared bulkheads & circuit breakers for external APIs
export const externalResilience = {
  emailBulkhead: new ConcurrencyBulkhead({
    name: 'email_dispatch',
    maxConcurrent: 40,
    maxQueue: 400,
    queueTimeoutMs: 8_000
  }),
  resendBreaker: new CircuitBreaker({
    name: 'resend_api',
    failureThreshold: 6,
    cooldownMs: 25_000,
    timeoutMs: 10_000
  }),
  cloudinaryBulkhead: new ConcurrencyBulkhead({
    name: 'cloudinary_upload',
    maxConcurrent: 25,
    maxQueue: 150,
    queueTimeoutMs: 10_000
  }),
  cloudinaryBreaker: new CircuitBreaker({
    name: 'cloudinary_api',
    failureThreshold: 5,
    cooldownMs: 20_000,
    timeoutMs: 25_000
  }),
  aiBulkhead: new ConcurrencyBulkhead({
    name: 'groq_ai',
    maxConcurrent: 40,
    maxQueue: 200,
    queueTimeoutMs: 10_000
  }),
  livekitBulkhead: new ConcurrencyBulkhead({
    name: 'livekit_api',
    maxConcurrent: 50,
    maxQueue: 300,
    queueTimeoutMs: 6_000
  })
};
