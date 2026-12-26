import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  acquireFencedLeaseStatus,
  createLeaseHeartbeat,
  createLeaseOwnerToken,
  getDistributedLeaseFenceToken,
  releaseDistributedLease,
  renewDistributedLeaseStatus,
  resetRedisCircuitForTests,
  withDistributedLock
} from '../services/distributedStore.js';
import {
  RetentionOutboxError,
  buildRetentionIdempotencyKey,
  createInMemoryRetentionOutboxStore,
  processRetentionOutboxItem,
  purgeExpiredProctoringEvidence,
  purgeWithdrawnConsentMedia,
  runFencedRetentionCycle
} from '../services/evidenceRetentionService.js';
import { processOutboxBatch } from '../services/notificationOutboxService.js';
import {
  CONSENT_NOTICE_VERSION,
  buildConsentNotice,
  hasValidActiveConsent,
  recordCandidateConsent,
  withdrawCandidateConsent
} from '../services/consentService.js';

const ROOT = process.cwd();

function mockRedisEnv() {
  return {
    UPSTASH_REDIS_REST_URL: 'https://redis.aegis.test',
    UPSTASH_REDIS_REST_TOKEN: 'test-token-123'
  };
}

/**
 * Deterministic mock Upstash REST backend implementing SET NX EX, GET, DEL, INCR,
 * and atomic Lua EVAL for acquireFenced / renew / unlock with virtual clock support.
 */
function createStatefulRedisMock() {
  let nowMs = 1_000_000;
  const kv = new Map(); // key -> { value, expiresAtMs: number | null }
  let forceOutage = false;

  const isExpired = (entry) => entry && entry.expiresAtMs !== null && nowMs >= entry.expiresAtMs;
  const getRaw = (key) => {
    const entry = kv.get(key);
    if (!entry || isExpired(entry)) {
      kv.delete(key);
      return null;
    }
    return entry.value;
  };
  const setRaw = (key, value, ttlSec = null) => {
    kv.set(key, {
      value: String(value),
      expiresAtMs: ttlSec !== null ? nowMs + Number(ttlSec) * 1000 : null
    });
  };

  const fetchImpl = async (_url, init) => {
    if (forceOutage) {
      throw new Error('simulated redis network blip');
    }
    const body = JSON.parse(init.body);
    const cmd = String(body[0] || '').toUpperCase();

    if (cmd === 'GET') {
      return { ok: true, json: async () => ({ result: getRaw(body[1]) }) };
    }
    if (cmd === 'DEL') {
      const existed = getRaw(body[1]) !== null;
      kv.delete(body[1]);
      return { ok: true, json: async () => ({ result: existed ? 1 : 0 }) };
    }
    if (cmd === 'INCR') {
      const next = (Number(getRaw(body[1])) || 0) + 1;
      setRaw(body[1], String(next), null);
      return { ok: true, json: async () => ({ result: next }) };
    }
    if (cmd === 'SET') {
      const [key, val, opt1, opt2, ttl] = body.slice(1);
      if (opt1 === 'NX' && getRaw(key) !== null) {
        return { ok: true, json: async () => ({ result: null }) };
      }
      setRaw(key, val, opt2 === 'EX' ? Number(ttl) : null);
      return { ok: true, json: async () => ({ result: 'OK' }) };
    }
    if (cmd === 'EVAL') {
      const lua = String(body[1] || '');
      const numKeys = Number(body[2]);
      const keys = body.slice(3, 3 + numKeys);
      const args = body.slice(3 + numKeys);

      // acquireFenced Lua
      if (lua.includes("'set'") && lua.includes("'incr'")) {
        const [leaseKey, fenceKey] = keys;
        const [ownerId, ttl] = args;
        if (getRaw(leaseKey) !== null) {
          return { ok: true, json: async () => ({ result: 0 }) };
        }
        setRaw(leaseKey, ownerId, Number(ttl));
        const nextFence = (Number(getRaw(fenceKey)) || 0) + 1;
        setRaw(fenceKey, String(nextFence), null);
        return { ok: true, json: async () => ({ result: nextFence }) };
      }

      // renew Lua (with optional fence check)
      if (lua.includes("'expire'")) {
        const leaseKey = keys[0];
        const fenceKey = keys[1];
        const ownerId = String(args[0]);
        const ttl = Number(args[1]);
        const expectedFence = args[2] !== undefined ? Number(args[2]) : null;
        if (getRaw(leaseKey) !== ownerId) {
          return { ok: true, json: async () => ({ result: 0 }) };
        }
        if (expectedFence !== null && (Number(getRaw(fenceKey)) || 0) !== expectedFence) {
          return { ok: true, json: async () => ({ result: 0 }) };
        }
        setRaw(leaseKey, ownerId, ttl);
        return { ok: true, json: async () => ({ result: 1 }) };
      }

      // release Lua (with optional fence check)
      if (lua.includes("'del'")) {
        const leaseKey = keys[0];
        const fenceKey = keys[1];
        const ownerId = String(args[0]);
        const expectedFence = args[1] !== undefined ? Number(args[1]) : null;
        if (getRaw(leaseKey) !== ownerId) {
          return { ok: true, json: async () => ({ result: 0 }) };
        }
        if (expectedFence !== null && (Number(getRaw(fenceKey)) || 0) !== expectedFence) {
          return { ok: true, json: async () => ({ result: 0 }) };
        }
        kv.delete(leaseKey);
        return { ok: true, json: async () => ({ result: 1 }) };
      }
    }

    throw new Error(`Unsupported mock Redis command: ${cmd}`);
  };

  return {
    fetchImpl,
    advanceTimeMs(ms) {
      nowMs += ms;
    },
    setOutage(val) {
      forceOutage = Boolean(val);
    },
    getRaw,
    expireKeyNow(key) {
      kv.delete(key);
    }
  };
}

test('1. Redis lease renewal verifies owner+fence, prevents stale renewal/release, and tolerates brief blips', async () => {
  resetRedisCircuitForTests();
  const env = mockRedisEnv();
  const redis = createStatefulRedisMock();
  const opts = { env, fetchImpl: redis.fetchImpl };

  const ownerA = createLeaseOwnerToken('worker-a');
  const ownerB = createLeaseOwnerToken('worker-b');
  assert.notEqual(ownerA, ownerB);

  const leaseA = await acquireFencedLeaseStatus('retention_job_1', 10, ownerA, opts);
  assert.equal(leaseA.acquired, true);
  assert.equal(leaseA.fenceToken, 1);

  // Legitimate owner renews while lease is active
  const okRenew = await renewDistributedLeaseStatus('retention_job_1', ownerA, 10, {
    ...opts,
    expectedFenceToken: leaseA.fenceToken
  });
  assert.equal(okRenew.renewed, true);
  assert.equal(okRenew.lost, false);

  // Brief transient Redis outage during heartbeat renewal does NOT falsely drop lease inside TTL margin
  const hb = createLeaseHeartbeat({
    leaseName: 'retention_job_1',
    ownerId: ownerA,
    fenceToken: leaseA.fenceToken,
    ttlSeconds: 10,
    renewIntervalMs: 60_000,
    safetyMarginMs: 2000,
    opts
  });
  try {
    redis.setOutage(true);
    const blipRes = await hb.renewNow();
    assert.equal(blipRes.ok, false);
    assert.equal(blipRes.lost, false);
    assert.equal(blipRes.transientError, true);
    assert.equal(hb.lost, false);
    assert.equal(hb.signal.aborted, false);

    // Redis recovers -> heartbeat succeeds cleanly
    redis.setOutage(false);
    const recoveredRes = await hb.renewNow();
    assert.equal(recoveredRes.ok, true);
    assert.equal(hb.consecutiveTransientErrors, 0);
  } finally {
    hb.stop();
  }

  // Simulate Worker A stalling until its 10s lease expires and Worker B acquires it (fenceToken = 2)
  redis.advanceTimeMs(11_000);
  const leaseB = await acquireFencedLeaseStatus('retention_job_1', 10, ownerB, opts);
  assert.equal(leaseB.acquired, true);
  assert.equal(leaseB.fenceToken, 2);
  const fenceCheck = await getDistributedLeaseFenceToken('retention_job_1', opts);
  assert.equal(fenceCheck.fenceToken, 2);

  // Stale Worker A tries to renew -> rejected with lost=true, and Worker B stays owner
  const staleRenew = await renewDistributedLeaseStatus('retention_job_1', ownerA, 30, {
    ...opts,
    expectedFenceToken: leaseA.fenceToken
  });
  assert.equal(staleRenew.renewed, false);
  assert.equal(staleRenew.lost, true);
  assert.equal(staleRenew.reason, 'lease_lost');
  assert.equal(redis.getRaw('hrta:lease:retention_job_1'), ownerB);

  // Stale Worker A tries to release -> rejected, Worker B's lease stays intact
  const staleRelease = await releaseDistributedLease('retention_job_1', ownerA, {
    ...opts,
    expectedFenceToken: leaseA.fenceToken
  });
  assert.equal(staleRelease, false);
  assert.equal(redis.getRaw('hrta:lease:retention_job_1'), ownerB);

  // Worker B with wrong fence fails release; Worker B with matching fence=2 succeeds
  assert.equal(await releaseDistributedLease('retention_job_1', ownerB, { ...opts, expectedFenceToken: 1 }), false);
  assert.equal(await releaseDistributedLease('retention_job_1', ownerB, { ...opts, expectedFenceToken: 2 }), true);
  assert.equal(redis.getRaw('hrta:lease:retention_job_1'), null);

  resetRedisCircuitForTests();
});

test('2. Lease heartbeat aborts safely if transient Redis outage outlasts lease TTL margin (prevents stuck runs / split-brain)', async () => {
  resetRedisCircuitForTests();
  const env = mockRedisEnv();
  const redis = createStatefulRedisMock();
  const opts = { env, fetchImpl: redis.fetchImpl };

  const owner = createLeaseOwnerToken('blip-exhaust');
  const lease = await acquireFencedLeaseStatus('blip_test_lease', 5, owner, opts);
  assert.equal(lease.acquired, true);

  let lostCallbackCount = 0;
  const hb = createLeaseHeartbeat({
    leaseName: 'blip_test_lease',
    ownerId: owner,
    fenceToken: lease.fenceToken,
    ttlSeconds: 5,
    renewIntervalMs: 60_000,
    safetyMarginMs: 10_000, // Force margin exhaustion immediately when Redis is down
    onLeaseLost: () => { lostCallbackCount += 1; },
    opts
  });
  try {
    redis.setOutage(true);
    const res = await hb.renewNow();
    assert.equal(res.lost, true);
    assert.equal(res.reason, 'renewal_ttl_exhausted');
    assert.equal(hb.lost, true);
    assert.equal(hb.signal.aborted, true);
    assert.equal(lostCallbackCount, 1);
  } finally {
    hb.stop();
    resetRedisCircuitForTests();
  }
});

test('3. Worker crash mid-execution recovers cleanly after lease expiry and rejects stale outbox commits', async () => {
  resetRedisCircuitForTests();
  const env = mockRedisEnv();
  const redis = createStatefulRedisMock();
  const opts = { env, fetchImpl: redis.fetchImpl };
  const store = createInMemoryRetentionOutboxStore();

  const idempotencyKey = buildRetentionIdempotencyKey({
    opType: 'RETENTION_PURGE_UNIT',
    cutoffIso: '2026-01-01',
    ids: ['row-1', 'row-2'],
    urls: ['storage://hrta-files/proctor-snapshots/a.jpg']
  });

  await store.enqueue({ idempotencyKey, opType: 'RETENTION_PURGE_UNIT', payload: { batch: 1 } });

  // Worker A acquires fenced lease=1, claims item, starts work, and crashes BEFORE external completion
  const workerA = createLeaseOwnerToken('worker-a');
  const leaseA = await acquireFencedLeaseStatus('retention_crash_job', 5, workerA, opts);
  assert.equal(leaseA.acquired, true);
  assert.equal(leaseA.fenceToken, 1);

  let now = Date.now();
  const claimA = await store.claimNext({
    workerId: workerA,
    fenceToken: leaseA.fenceToken,
    leaseTtlMs: 5000,
    nowMs: now
  });
  assert.equal(claimA.status, 'PROCESSING');
  assert.equal(claimA.fence_token, 1);

  // Worker B cannot acquire while leaseA is live
  const workerB = createLeaseOwnerToken('worker-b');
  const prematureB = await acquireFencedLeaseStatus('retention_crash_job', 10, workerB, opts);
  assert.equal(prematureB.acquired, false);
  assert.equal(prematureB.reason, 'already_held');

  // Lease expires after 6s -> Worker B acquires fenceToken=2 and reclaims expired outbox item
  redis.advanceTimeMs(6000);
  const leaseB = await acquireFencedLeaseStatus('retention_crash_job', 10, workerB, opts);
  assert.equal(leaseB.acquired, true);
  assert.equal(leaseB.fenceToken, 2);

  const claimB = await store.claimNext({
    workerId: workerB,
    fenceToken: leaseB.fenceToken,
    leaseTtlMs: 10_000,
    nowMs: now + 6000
  });
  assert.equal(claimB.id, claimA.id);
  assert.equal(claimB.lease_owner, workerB);
  assert.equal(claimB.fence_token, 2);
  assert.equal(claimB.attempts, 2);

  // Stale Worker A wakes up and tries to commit -> MUST fail with STALE_LEASE_FENCE
  await assert.rejects(
    () => store.markExternalCompleted({ itemId: claimA.id, ownerId: workerA, fenceToken: leaseA.fenceToken }),
    (err) => err instanceof RetentionOutboxError && err.code === 'STALE_LEASE_FENCE'
  );
  await assert.rejects(
    () => store.markCompleted({ itemId: claimA.id, ownerId: workerA, fenceToken: leaseA.fenceToken }),
    (err) => err instanceof RetentionOutboxError && err.code === 'STALE_LEASE_FENCE'
  );

  // Worker B completes external & local commits cleanly
  let externalCalls = 0;
  let localCommits = 0;
  const resultB = await processRetentionOutboxItem({
    store,
    item: claimB,
    leaseName: 'retention_crash_job',
    ownerId: workerB,
    fenceToken: leaseB.fenceToken,
    executeExternal: async () => {
      externalCalls += 1;
      return { deleted: 1 };
    },
    commitLocal: async () => {
      localCommits += 1;
      return { purgedRows: 2 };
    },
    opts
  });
  assert.equal(resultB.ok, true);
  assert.equal(resultB.skippedDuplicateExternal, false);
  assert.equal(externalCalls, 1);
  assert.equal(localCommits, 1);
  assert.equal(resultB.item.status, 'COMPLETED');

  resetRedisCircuitForTests();
});

test('4. Lease loss right after external op succeeds before local checkpoint commit prevents duplicate external effects & stale commits', async () => {
  resetRedisCircuitForTests();
  const env = mockRedisEnv();
  const redis = createStatefulRedisMock();
  const opts = { env, fetchImpl: redis.fetchImpl };
  const store = createInMemoryRetentionOutboxStore();

  const idempotencyKey = buildRetentionIdempotencyKey({
    opType: 'MEDIA_DESTROY_FAIL_WINDOW',
    ids: ['snap-99'],
    urls: ['https://res.cloudinary.com/demo/image/authenticated/s--sig--/v1/proctor/snap99.jpg']
  });
  await store.enqueue({ idempotencyKey, opType: 'MEDIA_DESTROY_FAIL_WINDOW', payload: { snap: 'snap-99' } });

  const workerA = createLeaseOwnerToken('slow-worker-a');
  const workerB = createLeaseOwnerToken('recovery-worker-b');
  const leaseA = await acquireFencedLeaseStatus('retention_window_lease', 5, workerA, opts);
  assert.equal(leaseA.acquired, true);
  assert.equal(leaseA.fenceToken, 1);

  const t0 = Date.now();
  const claimA = await store.claimNext({
    workerId: workerA,
    fenceToken: leaseA.fenceToken,
    leaseTtlMs: 5000,
    nowMs: t0
  });

  let externalEffectsExecuted = 0;
  let localCommitsExecuted = 0;
  let leaseB = null;

  // Worker A executes external destroy, which SUCCEEDS, and immediately loses its lease BEFORE committing local checkpoint
  await assert.rejects(
    () =>
      processRetentionOutboxItem({
        store,
        item: claimA,
        leaseName: 'retention_window_lease',
        ownerId: workerA,
        fenceToken: leaseA.fenceToken,
        ttlSeconds: 5,
        opts,
        executeExternal: async () => {
          externalEffectsExecuted += 1;
          // Exact failure window: external delete succeeds, then Worker A stalls and Worker B acquires lease
          redis.advanceTimeMs(6000);
          leaseB = await acquireFencedLeaseStatus('retention_window_lease', 10, workerB, opts);
          assert.equal(leaseB.acquired, true);
          assert.equal(leaseB.fenceToken, 2);
          return { cloudinaryDestroyed: ['proctor/snap99'] };
        },
        commitLocal: async () => {
          localCommitsExecuted += 1;
          return { deletedDb: true };
        }
      }),
    (err) => err instanceof RetentionOutboxError && err.code === 'STALE_LEASE_FENCE'
  );

  // External effect ran once; stale Worker A MUST NOT execute commitLocal or mark COMPLETED
  assert.equal(externalEffectsExecuted, 1);
  assert.equal(localCommitsExecuted, 0);
  const midItem = await store.getById(claimA.id);
  assert.notEqual(midItem.status, 'COMPLETED');

  // Recovery Worker B claims expired item with fenceToken=2
  const claimB = await store.claimNext({
    workerId: workerB,
    fenceToken: leaseB.fenceToken,
    leaseTtlMs: 10_000,
    nowMs: t0 + 6000
  });

  const recoverOutcome = await processRetentionOutboxItem({
    store,
    item: claimB,
    leaseName: 'retention_window_lease',
    ownerId: workerB,
    fenceToken: leaseB.fenceToken,
    ttlSeconds: 10,
    opts,
    executeExternal: async () => {
      externalEffectsExecuted += 1;
      throw new Error('Should never duplicate already-completed external effect!');
    },
    commitLocal: async (_item, { externalResult }) => {
      localCommitsExecuted += 1;
      assert.deepEqual(externalResult, { cloudinaryDestroyed: ['proctor/snap99'] });
      return { deletedDb: true };
    }
  });

  assert.equal(recoverOutcome.ok, true);
  assert.equal(recoverOutcome.skippedDuplicateExternal, true);
  assert.equal(externalEffectsExecuted, 1);
  assert.equal(localCommitsExecuted, 1);
  assert.equal(recoverOutcome.item.status, 'COMPLETED');

  resetRedisCircuitForTests();
});

test('5. End-to-end purgeExpiredProctoringEvidence aborts DB deletes if lease is lost right after media destruction and recovers via outbox', async () => {
  resetRedisCircuitForTests();
  const env = mockRedisEnv();
  const redis = createStatefulRedisMock();
  const opts = { env, fetchImpl: redis.fetchImpl };
  const store = createInMemoryRetentionOutboxStore();

  const expiredSnapshots = [
    { id: 'snap-1', snapshot_url: 'https://res.cloudinary.com/demo/image/authenticated/s--sig--/v1/proctor/s1.jpg' }
  ];
  const deletedTables = [];
  const clearedTables = [];

  const db = {
    from(table) {
      let mode = 'select';
      let ids = [];
      const chain = {
        select() { return chain; },
        or() { return chain; },
        lt() { return chain; },
        in(_col, vals) { ids = vals; return chain; },
        update() { mode = 'update'; return chain; },
        delete() { mode = 'delete'; return chain; },
        range() { return chain; },
        then(resolve, reject) {
          if (mode === 'delete') {
            deletedTables.push({ table, ids });
            return Promise.resolve({ data: ids.map((id) => ({ id })), error: null }).then(resolve, reject);
          }
          if (mode === 'update') {
            clearedTables.push(table);
            return Promise.resolve({ data: [], error: null }).then(resolve, reject);
          }
          const rows = table === 'proctor_snapshots' ? expiredSnapshots : [];
          return Promise.resolve({ data: rows, count: rows.length, error: null }).then(resolve, reject);
        }
      };
      return chain;
    }
  };

  let destroyCount = 0;
  const workerA = createLeaseOwnerToken('sweep-a');
  const workerB = createLeaseOwnerToken('sweep-b');
  const leaseA = await acquireFencedLeaseStatus('proctoring_evidence_retention_purge', 5, workerA, opts);

  // Worker A loses its lease inside cloudinary destroy before DB delete commits
  await assert.rejects(
    () =>
      purgeExpiredProctoringEvidence({
        db,
        outboxStore: store,
        opts,
        leaseContext: {
          leaseName: 'proctoring_evidence_retention_purge',
          ownerId: workerA,
          fenceToken: leaseA.fenceToken,
          ttlSeconds: 5,
          opts
        },
        cloudinaryClient: {
          uploader: {
            async destroy() {
              destroyCount += 1;
              redis.advanceTimeMs(6000);
              await acquireFencedLeaseStatus('proctoring_evidence_retention_purge', 15, workerB, opts);
              return { result: 'ok' };
            }
          }
        }
      }),
    (err) => err instanceof RetentionOutboxError && err.code === 'STALE_LEASE_FENCE'
  );

  // DB rows were NOT deleted by deposed Worker A
  assert.equal(destroyCount, 1);
  assert.equal(deletedTables.length, 0);

  // Force expiry for fresh recovery cycle via runFencedRetentionCycle
  redis.expireKeyNow('hrta:lease:proctoring_evidence_retention_purge');
  const cycleRes = await runFencedRetentionCycle({
    db,
    outboxStore: store,
    ownerId: workerB,
    ttlSeconds: 15,
    opts,
    cloudinaryClient: {
      uploader: {
        async destroy() {
          destroyCount += 1;
          return { result: 'ok' };
        }
      }
    }
  });

  assert.equal(cycleRes.success, true);
  assert.equal(destroyCount, 1, 'Recovery cycle must skip duplicate Cloudinary destroy using outbox receipt');
  assert.equal(cycleRes.counts.snapshots, 1);
  assert.ok(deletedTables.some((d) => d.table === 'proctor_snapshots' && d.ids.includes('snap-1')));

  resetRedisCircuitForTests();
});

test('6. notificationOutboxService enforces fenced batch lease & atomic claim-attempt commit', async () => {
  resetRedisCircuitForTests();
  const item = {
    id: 'outbox-1',
    recipient_email: 'candidate@example.com',
    template_type: 'STUDENT_LOGIN_OTP',
    payload: { otp: '123456' },
    status: 'PENDING',
    attempts: 0,
    max_attempts: 5,
    next_retry_at: new Date(Date.now() - 1000).toISOString()
  };

  let sentCommitBlockedByStaleAttempt = false;
  const mockDb = {
    from() {
      let mode = 'select';
      let updateBody = null;
      const eqFilters = {};
      const chain = {
        select() { return chain; },
        in() { return chain; },
        lte() { return chain; },
        lt() { return chain; },
        eq(col, val) { eqFilters[col] = val; return chain; },
        order() { return chain; },
        limit() { return chain; },
        update(vals) { mode = 'update'; updateBody = vals; return chain; },
        then(resolve, reject) {
          if (mode === 'select') {
            return Promise.resolve({ data: [{ ...item }], error: null }).then(resolve, reject);
          }
          if (updateBody?.status === 'PROCESSING') {
            item.status = 'PROCESSING';
            item.attempts = updateBody.attempts;
            return Promise.resolve({ data: [{ id: item.id }], error: null }).then(resolve, reject);
          }
          if (updateBody?.status === 'SENT') {
            // Simulate concurrent worker reclaim raising item.attempts before stale worker commits SENT
            if (eqFilters.attempts !== item.attempts || eqFilters.status !== item.status) {
              sentCommitBlockedByStaleAttempt = true;
              return Promise.resolve({ data: [], error: null }).then(resolve, reject);
            }
            item.status = 'SENT';
            return Promise.resolve({ data: [{ id: item.id }], error: null }).then(resolve, reject);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        }
      };
      return chain;
    }
  };

  await processOutboxBatch(mockDb, async () => {
    // Another worker reclaims stale item during slow SMTP send
    item.attempts += 1;
  });

  assert.equal(sentCommitBlockedByStaleAttempt, true);
  assert.notEqual(item.status, 'SENT');

  // Fenced lock passes { ownerToken, fenceToken, signal } into withDistributedLock callback
  const lockSeen = await withDistributedLock('fenced_lock_smoke', async (ctx) => ctx, { fenced: true });
  assert.ok(lockSeen.ownerToken);
  assert.equal(lockSeen.fenceToken, 1);
  resetRedisCircuitForTests();
});

test('7. Pre-exam consent cannot be bypassed on server-side routes, incomplete grants, or consent withdrawal', async () => {
  const notice = buildConsentNotice();
  const rows = [];
  let seq = 0;

  const db = {
    from(table) {
      assert.equal(table, 'candidate_consents');
      let filters = [];
      let insertRows = null;
      const chain = {
        select() { return chain; },
        eq(col, val) { filters.push([col, val]); return chain; },
        order() { return chain; },
        limit() { return chain; },
        insert(items) {
          insertRows = items;
          return {
            select() {
              return {
                async single() {
                  const row = {
                    id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`,
                    recorded_at: new Date(Date.now() + seq * 1000).toISOString(),
                    ...insertRows[0]
                  };
                  rows.push(row);
                  return { data: row, error: null };
                }
              };
            }
          };
        },
        then(resolve, reject) {
          const matched = rows
            .filter((r) => filters.every(([c, v]) => r[c] === v))
            .sort((a, b) => Date.parse(b.recorded_at) - Date.parse(a.recorded_at));
          return Promise.resolve({ data: matched, error: null }).then(resolve, reject);
        }
      };
      return chain;
    }
  };

  const studentId = '30000000-0000-4000-8000-000000000007';
  const examId = '10000000-0000-4000-8000-000000000007';

  // 1. No consent recorded -> fail closed
  const initialCheck = await hasValidActiveConsent({ db, studentId, examId, noticeVersion: CONSENT_NOTICE_VERSION });
  assert.equal(initialCheck.allowed, false);
  assert.equal(initialCheck.code, 'CONSENT_REQUIRED');

  // 2. Malformed/partial GRANTED row (e.g., missing live_proctoring_stream) still fails closed
  rows.push({
    id: '00000000-0000-4000-8000-000000000099',
    student_id: studentId,
    exam_id: examId,
    notice_version: CONSENT_NOTICE_VERSION,
    notice_sha256: notice.noticeSha256,
    purposes: { exam_delivery: true, live_proctoring_stream: false, identity_face_snapshot: true, integrity_audit_logging: true },
    consent_action: 'GRANTED',
    is_minor: false,
    recorded_at: new Date().toISOString()
  });
  const incompleteRowCheck = await hasValidActiveConsent({ db, studentId, examId, noticeVersion: CONSENT_NOTICE_VERSION });
  assert.equal(incompleteRowCheck.allowed, false);
  assert.equal(incompleteRowCheck.status, 'INCOMPLETE');

  // 3. Explicit full affirmative consent succeeds, then withdrawal immediately blocks access again
  const grantRes = await recordCandidateConsent({
    db,
    studentId,
    examId,
    noticeVersion: CONSENT_NOTICE_VERSION,
    purposes: {
      exam_delivery: true,
      live_proctoring_stream: true,
      identity_face_snapshot: true,
      integrity_audit_logging: true
    }
  });
  assert.equal(grantRes.ok, true);
  assert.equal((await hasValidActiveConsent({ db, studentId, examId })).allowed, true);

  const withdrawRes = await withdrawCandidateConsent({ db, studentId, examId, reason: 'User opt-out' });
  assert.equal(withdrawRes.ok, true);
  assert.equal((await hasValidActiveConsent({ db, studentId, examId })).allowed, false);

  // 4. purgeWithdrawnConsentMedia deletes backing media BEFORE removing snapshot row pointers
  const orderLog = [];
  const snapshotDb = {
    from(table) {
      let mode = 'select';
      const chain = {
        select() { return chain; },
        eq() { return chain; },
        in() { return chain; },
        delete() { mode = 'delete'; return chain; },
        then(resolve, reject) {
          if (mode === 'delete') {
            orderLog.push(`db_delete:${table}`);
            return Promise.resolve({ data: [], error: null }).then(resolve, reject);
          }
          const rowsOut = table === 'proctor_snapshots'
            ? [{ id: 's1', snapshot_url: 'https://res.cloudinary.com/demo/image/authenticated/s--x--/v1/proctor/s1.jpg' }]
            : [];
          return Promise.resolve({ data: rowsOut, error: null }).then(resolve, reject);
        }
      };
      return chain;
    }
  };
  await purgeWithdrawnConsentMedia({
    studentId,
    examId,
    db: snapshotDb,
    cloudinaryClient: {
      uploader: {
        async destroy() {
          orderLog.push('cloudinary_destroy');
          return { result: 'ok' };
        }
      }
    }
  });
  assert.ok(orderLog.indexOf('cloudinary_destroy') < orderLog.indexOf('db_delete:proctor_snapshots'));

  // 5. Server-side route parity audit: every exam access, question fetch, rehydrate, draft, session, & WebRTC endpoint enforces server consent
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const extractRoute = (sig) => {
    const start = serverSrc.indexOf(sig);
    assert.notEqual(start, -1, `Missing expected route signature: ${sig}`);
    const nextApp = serverSrc.indexOf('\napp.', start + sig.length);
    return serverSrc.slice(start, nextApp === -1 ? start + 8000 : nextApp);
  };

  for (const sig of [
    "app.post('/api/webrtc/livekit-token'",
    "app.post('/api/student/upload-face-snapshot'",
    "app.post('/api/exam-session/start'",
    "app.post('/api/exam-session/verify'",
    "app.get('/api/student/exams/:examId/questions'",
    "app.post('/api/student/exams/:examId/rehydrate-session'",
    "app.post('/api/student/exams/:examId/draft'",
    "app.post('/api/student/exams/:examId/save-draft'",
    "app.get('/api/exams/:id/questions'"
  ]) {
    const slice = extractRoute(sig);
    assert.ok(slice.includes('enforceCandidateConsentGate'), `${sig} must enforce enforceCandidateConsentGate server-side`);
  }

  // WebRTC context resolver also enforces hasValidActiveConsent
  const rtcStart = serverSrc.indexOf('async function resolveVerifiedWebRtcContext(req)');
  const rtcSlice = serverSrc.slice(rtcStart, rtcStart + 3000);
  assert.ok(rtcSlice.includes('hasValidActiveConsent'));

  // Never trust client-supplied consent bypass headers or body flags
  assert.equal(/x-consent-granted|req\.body\??\.\s*consentGranted|req\.body\??\.\s*skipConsent/i.test(serverSrc), false);
});
