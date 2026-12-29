/**
 * AegisCBT — Evidence Retention Purge & Student Media Erasure Service
 * Coordinates deletion of expired proctoring records, backing Cloudinary
 * authenticated assets, Supabase Storage objects, and student deletion media/AI cleanup.
 */

import crypto from 'crypto';
import { v2 as cloudinary } from 'cloudinary';
import { parseCloudinaryAssetPath } from './securityHardeningHelpers.js';
import { isMissingPaymentSchemaError } from '../backend/app/services/paymentFlowService.js';
import {
  acquireDistributedLease,
  acquireFencedLeaseStatus,
  createLeaseHeartbeat,
  createLeaseOwnerToken,
  distributedGetJsonWithStatus,
  distributedSetJson,
  isBackgroundWorkersEnabled,
  releaseDistributedLease,
  renewDistributedLeaseStatus
} from './distributedStore.js';

const DEFAULT_RETENTION_DAYS = 30;
const DELETE_BATCH_SIZE = 200;
const RETENTION_LEASE_NAME = 'proctoring_evidence_retention_purge';
let evidencePurgeTimer = null;

export class RetentionOutboxError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'RetentionOutboxError';
    this.code = code;
    Object.assign(this, details);
  }
}

export function buildRetentionIdempotencyKey({
  opType = 'RETENTION_PURGE',
  cutoffIso = '',
  urls = [],
  ids = []
} = {}) {
  const sortedUrls = Array.from(new Set((urls || []).filter(Boolean).map(String))).sort();
  const sortedIds = Array.from(new Set((ids || []).filter(Boolean).map(String))).sort();
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ opType, cutoffIso, urls: sortedUrls, ids: sortedIds }))
    .digest('hex');
}

/**
 * In-memory (and optional backing receipt) fenced retention outbox store.
 * Guarantees compare-and-set lease claims, monotonic fencing validation on
 * every checkpoint transition, and durable idempotency receipts across crashes.
 */
export function createInMemoryRetentionOutboxStore() {
  const items = new Map();
  const byIdempotencyKey = new Map();
  const externalReceipts = new Map();
  let seq = 0;

  const clone = (row) => (row ? JSON.parse(JSON.stringify(row)) : null);

  const assertFencedOwner = (item, ownerId, fenceToken) => {
    if (!item) {
      throw new RetentionOutboxError('OUTBOX_ITEM_NOT_FOUND', 'Retention outbox item not found.');
    }
    if (
      !ownerId ||
      item.lease_owner !== ownerId ||
      Number(item.fence_token) !== Number(fenceToken)
    ) {
      throw new RetentionOutboxError(
        'STALE_LEASE_FENCE',
        `Fencing token mismatch on retention outbox item ${item.id} (expected owner=${item.lease_owner} fence=${item.fence_token}, got owner=${ownerId} fence=${fenceToken}).`,
        {
          itemId: item.id,
          expectedOwner: item.lease_owner,
          currentFenceToken: item.fence_token,
          attemptedOwner: ownerId,
          attemptedFenceToken: fenceToken
        }
      );
    }
  };

  return {
    async enqueue({
      idempotencyKey,
      opType = 'RETENTION_PURGE',
      payload = {},
      maxAttempts = 5,
      nowMs = Date.now()
    } = {}) {
      const cleanKey = String(idempotencyKey || buildRetentionIdempotencyKey({ opType, ...payload })).trim();
      const existingId = byIdempotencyKey.get(cleanKey);
      if (existingId && items.has(existingId)) {
        const existing = items.get(existingId);
        if (existing.status !== 'FAILED') {
          return { inserted: false, item: clone(existing) };
        }
      }
      const id = `ret_obx_${++seq}_${crypto.randomUUID().slice(0, 8)}`;
      const item = {
        id,
        idempotency_key: cleanKey,
        op_type: opType,
        payload: JSON.parse(JSON.stringify(payload || {})),
        status: 'PENDING',
        lease_owner: null,
        fence_token: 0,
        lease_expires_at_ms: 0,
        attempts: 0,
        max_attempts: Math.max(1, Number(maxAttempts) || 5),
        external_completed_at: null,
        external_result: null,
        local_result: null,
        last_error: null,
        created_at: new Date(nowMs).toISOString(),
        updated_at: new Date(nowMs).toISOString(),
        completed_at: null
      };
      items.set(id, item);
      byIdempotencyKey.set(cleanKey, id);
      return { inserted: true, item: clone(item) };
    },

    async claimNext({
      workerId,
      fenceToken,
      leaseTtlMs = 30_000,
      nowMs = Date.now(),
      supersedeLowerFence = false
    } = {}) {
      const cleanWorkerId = String(workerId || '').trim();
      const numericFence = Number(fenceToken);
      if (!cleanWorkerId || !Number.isFinite(numericFence) || numericFence <= 0) {
        throw new RetentionOutboxError('INVALID_FENCE_CLAIM', 'Valid workerId and positive fenceToken are required to claim outbox work.');
      }
      for (const item of items.values()) {
        if (item.status === 'COMPLETED' || item.status === 'FAILED') continue;
        if (item.attempts >= item.max_attempts) {
          item.status = 'FAILED';
          item.updated_at = new Date(nowMs).toISOString();
          continue;
        }
        const canSupersede = Boolean(supersedeLowerFence) && numericFence > Number(item.fence_token || 0);
        const leaseActive = item.lease_expires_at_ms > nowMs && item.lease_owner && item.lease_owner !== cleanWorkerId;
        if (leaseActive && !canSupersede) continue;
        if (numericFence <= Number(item.fence_token || 0)) {
          throw new RetentionOutboxError(
            'STALE_LEASE_FENCE',
            `Cannot claim outbox item ${item.id} with stale fence token ${numericFence} <= ${item.fence_token}.`,
            { itemId: item.id, currentFenceToken: item.fence_token, attemptedFenceToken: numericFence }
          );
        }
        item.lease_owner = cleanWorkerId;
        item.fence_token = numericFence;
        item.lease_expires_at_ms = nowMs + Math.max(100, Number(leaseTtlMs) || 30_000);
        item.attempts += 1;
        item.status = item.external_completed_at ? 'EXTERNAL_SUCCEEDED' : 'PROCESSING';
        item.updated_at = new Date(nowMs).toISOString();
        return clone(item);
      }
      return null;
    },

    async hasExternalReceipt(idempotencyKey) {
      return externalReceipts.get(String(idempotencyKey || '')) || null;
    },

    async recordExternalReceipt(idempotencyKey, result = {}, nowMs = Date.now()) {
      const cleanKey = String(idempotencyKey || '').trim();
      if (!cleanKey) return null;
      const existing = externalReceipts.get(cleanKey);
      if (existing) return clone(existing);
      const entry = {
        idempotencyKey: cleanKey,
        completedAt: new Date(nowMs).toISOString(),
        result: JSON.parse(JSON.stringify(result || {}))
      };
      externalReceipts.set(cleanKey, entry);
      return clone(entry);
    },

    async markExternalCompleted({ itemId, ownerId, fenceToken, externalResult = {}, nowMs = Date.now() } = {}) {
      const item = items.get(itemId);
      assertFencedOwner(item, ownerId, fenceToken);
      if (!item.external_completed_at) {
        item.external_completed_at = new Date(nowMs).toISOString();
      }
      item.external_result = JSON.parse(JSON.stringify(externalResult || {}));
      if (item.status !== 'COMPLETED') {
        item.status = 'EXTERNAL_SUCCEEDED';
      }
      item.updated_at = new Date(nowMs).toISOString();
      return clone(item);
    },

    async markCompleted({ itemId, ownerId, fenceToken, localResult = {}, nowMs = Date.now() } = {}) {
      const item = items.get(itemId);
      assertFencedOwner(item, ownerId, fenceToken);
      item.status = 'COMPLETED';
      item.local_result = JSON.parse(JSON.stringify(localResult || {}));
      item.lease_owner = null;
      item.lease_expires_at_ms = 0;
      item.last_error = null;
      item.completed_at = new Date(nowMs).toISOString();
      item.updated_at = new Date(nowMs).toISOString();
      return clone(item);
    },

    async markFailed({ itemId, ownerId, fenceToken, errorMessage = 'Retention step failed', nowMs = Date.now() } = {}) {
      const item = items.get(itemId);
      assertFencedOwner(item, ownerId, fenceToken);
      item.last_error = String(errorMessage || 'Retention step failed').slice(0, 500);
      item.lease_owner = null;
      item.lease_expires_at_ms = 0;
      if (item.attempts >= item.max_attempts) {
        item.status = 'FAILED';
      } else {
        item.status = item.external_completed_at ? 'EXTERNAL_SUCCEEDED' : 'PENDING';
      }
      item.updated_at = new Date(nowMs).toISOString();
      return clone(item);
    },

    async getById(itemId) {
      return clone(items.get(itemId) || null);
    },

    async getByIdempotencyKey(idempotencyKey) {
      const id = byIdempotencyKey.get(String(idempotencyKey || ''));
      return id ? clone(items.get(id) || null) : null;
    }
  };
}

/**
 * Verifies active lease ownership (heartbeat + optional distributed Redis check + fence match).
 * Rejects stale workers with RetentionOutboxError('STALE_LEASE_FENCE') before side effects or commits.
 */
async function assertRetentionLeaseValid(leaseContext) {
  if (!leaseContext) return;
  const { leaseName = RETENTION_LEASE_NAME, ownerId, fenceToken, heartbeat, opts = {} } = leaseContext;
  if (heartbeat?.lost) {
    throw new RetentionOutboxError('STALE_LEASE_FENCE', `Retention lease "${leaseName}" already lost by owner ${ownerId}.`, {
      ownerId,
      fenceToken
    });
  }
  if (heartbeat && typeof heartbeat.renewNow === 'function') {
    const renewRes = await heartbeat.renewNow();
    if (renewRes.lost) {
      throw new RetentionOutboxError('STALE_LEASE_FENCE', `Retention lease "${leaseName}" lost during renewal for owner ${ownerId}.`, {
        ownerId,
        fenceToken
      });
    }
    if (renewRes.transientError && !heartbeat.isValid()) {
      throw new RetentionOutboxError('STALE_LEASE_FENCE', `Retention lease "${leaseName}" TTL exhausted during transient outage.`, {
        ownerId,
        fenceToken
      });
    }
    return;
  }
  if (ownerId) {
    const renewRes = await renewDistributedLeaseStatus(leaseName, ownerId, leaseContext.ttlSeconds || 30, {
      ...opts,
      expectedFenceToken: fenceToken
    });
    if (renewRes.lost) {
      throw new RetentionOutboxError('STALE_LEASE_FENCE', `Retention lease "${leaseName}" expired or taken over by another worker.`, {
        ownerId,
        fenceToken
      });
    }
  }
}

/**
 * Executes a single claimed retention outbox item crash-safely and idempotently:
 * 1. Checks durable external completion (outbox row + receipt store + Redis KV) to avoid duplicate external calls.
 * 2. Verifies fenced lease ownership BEFORE external ops AND BEFORE committing external/local checkpoints.
 * 3. Persists external receipt immediately upon external success, then checks fence again prior to local state commit.
 */
export async function processRetentionOutboxItem({
  store,
  item,
  leaseName = RETENTION_LEASE_NAME,
  ownerId,
  fenceToken,
  ttlSeconds = 30,
  heartbeat = null,
  executeExternal,
  commitLocal,
  verifyLease = true,
  opts = {}
} = {}) {
  if (!store || !item) {
    throw new RetentionOutboxError('INVALID_ARGS', 'store and claimed item are required.');
  }
  if (!ownerId || item.lease_owner !== ownerId || Number(item.fence_token) !== Number(fenceToken)) {
    throw new RetentionOutboxError('STALE_LEASE_FENCE', 'Caller does not hold the current fence token for this outbox item.', {
      itemId: item.id,
      expectedOwner: item.lease_owner,
      currentFenceToken: item.fence_token,
      attemptedOwner: ownerId,
      attemptedFenceToken: fenceToken
    });
  }

  const leaseContext = verifyLease
    ? { leaseName, ownerId, fenceToken, ttlSeconds, heartbeat, opts }
    : null;
  const distReceiptKey = `retention:ext_done:${item.idempotency_key}`;

  // 1. Check whether external operation already completed in a prior crashed attempt
  let externalResult = item.external_result || null;
  let externalAlreadyDone = Boolean(item.external_completed_at);

  if (!externalAlreadyDone && typeof store.hasExternalReceipt === 'function') {
    const localReceipt = await store.hasExternalReceipt(item.idempotency_key);
    if (localReceipt) {
      externalAlreadyDone = true;
      externalResult = localReceipt.result || {};
    }
  }

  if (!externalAlreadyDone && Object.keys(opts || {}).length > 0) {
    const distReceipt = await distributedGetJsonWithStatus(distReceiptKey, opts);
    if (distReceipt.ok && distReceipt.value) {
      externalAlreadyDone = true;
      externalResult = distReceipt.value.result || {};
    }
  }

  // 2. Run external operation ONLY if no idempotent completion receipt exists
  if (!externalAlreadyDone) {
    if (leaseContext) await assertRetentionLeaseValid(leaseContext);
    externalResult = await executeExternal(item, {
      idempotencyKey: item.idempotency_key,
      ownerId,
      fenceToken
    });

    // Persist idempotent external completion receipt immediately so any crash/takeover after this line skips re-running external effects
    if (typeof store.recordExternalReceipt === 'function') {
      await store.recordExternalReceipt(item.idempotency_key, externalResult || {});
    }
    if (Object.keys(opts || {}).length > 0) {
      await distributedSetJson(distReceiptKey, {
        idempotencyKey: item.idempotency_key,
        completedAt: new Date().toISOString(),
        result: externalResult || {}
      }, 86400, opts).catch(() => {});
    }

    // Re-verify lease BEFORE committing external checkpoint (handles lease loss right after external op succeeded)
    if (leaseContext) await assertRetentionLeaseValid(leaseContext);
    await store.markExternalCompleted({
      itemId: item.id,
      ownerId,
      fenceToken,
      externalResult: externalResult || {}
    });
  } else if (!item.external_completed_at) {
    // Reconcile missing local external checkpoint from durable external receipt
    if (leaseContext) await assertRetentionLeaseValid(leaseContext);
    await store.markExternalCompleted({
      itemId: item.id,
      ownerId,
      fenceToken,
      externalResult: externalResult || {}
    });
  }

  // 3. Re-verify fenced ownership right before committing local state changes
  if (leaseContext) await assertRetentionLeaseValid(leaseContext);
  const localResult = await commitLocal(item, {
    idempotencyKey: item.idempotency_key,
    externalResult: externalResult || {},
    ownerId,
    fenceToken
  });

  if (leaseContext) await assertRetentionLeaseValid(leaseContext);
  const completedItem = await store.markCompleted({
    itemId: item.id,
    ownerId,
    fenceToken,
    localResult: localResult || {}
  });

  return {
    ok: true,
    skippedDuplicateExternal: externalAlreadyDone,
    item: completedItem,
    externalResult,
    localResult
  };
}

/**
 * Parses internal `storage://<bucket>/<path>` and Supabase `/storage/v1/object/...` URLs.
 */
function isSafeStorageSegmentPath(value) {
  if (!value || typeof value !== 'string') return false;
  const clean = value.replace(/\\/g, '/').trim();
  if (!clean || clean.startsWith('/')) return false;
  return !clean.split('/').some((seg) => seg === '..' || seg === '.');
}

export function parseStorageObjectRef(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('storage://')) {
    const rest = trimmed.slice('storage://'.length);
    const slashIdx = rest.indexOf('/');
    if (slashIdx <= 0) return null;
    const bucket = rest.slice(0, slashIdx).trim();
    const objectPath = rest.slice(slashIdx + 1).trim();
    if (!isSafeStorageSegmentPath(bucket) || !isSafeStorageSegmentPath(objectPath) || bucket.includes('/')) {
      return null;
    }
    return bucket && objectPath ? { bucket, objectPath } : null;
  }

  try {
    const parsed = new URL(trimmed);
    const match = parsed.pathname.match(/^\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/);
    if (!match) return null;
    const bucket = decodeURIComponent(match[1] || '').trim();
    const objectPath = decodeURIComponent(match[2] || '').trim();
    if (!isSafeStorageSegmentPath(bucket) || !isSafeStorageSegmentPath(objectPath) || bucket.includes('/')) {
      return null;
    }
    return bucket && objectPath ? { bucket, objectPath } : null;
  } catch (_) {
    return null;
  }
}

const RETENTION_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isMissingSchemaOrColumn(err) {
  if (!err) return false;
  if (isMissingPaymentSchemaError(err)) return true;
  if (String(err.code || '') === '22P02') return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('column') && msg.includes('does not exist');
}

function collectImageRefsFromAnswerPayload(answers, cloudinaryAssets, mediaUrls) {
  if (!answers || typeof answers !== 'object') return;
  for (const ans of Object.values(answers)) {
    const imgs = Array.isArray(ans?.images) ? ans.images : [];
    for (const img of imgs) {
      if (!img) continue;
      if (typeof img === 'string') {
        mediaUrls.add(img);
        continue;
      }
      if (typeof img.public_id === 'string' && img.public_id.trim()) {
        cloudinaryAssets.set(`image:authenticated:${img.public_id.trim()}`, {
          publicId: img.public_id.trim(),
          resourceType: 'image',
          deliveryType: 'authenticated'
        });
      }
      if (typeof img.secure_url === 'string' && img.secure_url.trim()) {
        mediaUrls.add(img.secure_url.trim());
      }
    }
  }
}

/**
 * Deletes backing Cloudinary and Supabase Storage objects referenced by URLs or explicit public IDs.
 */
export async function destroyMediaAssets({
  urls = [],
  cloudinaryPublicIds = [],
  supabaseAdmin = null,
  cloudinaryClient = cloudinary,
  dryRun = false,
  logger = console
} = {}) {
  const storageByBucket = new Map();
  const cloudinaryTargets = new Map();
  const configuredCloud = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();

  for (const item of cloudinaryPublicIds) {
    if (!item) continue;
    const pubId = typeof item === 'string' ? item.trim() : String(item.publicId || item.public_id || '').trim();
    if (!pubId) continue;
    const resourceType = typeof item === 'object' && item.resourceType ? item.resourceType : 'image';
    const deliveryType = typeof item === 'object' && item.deliveryType ? item.deliveryType : 'authenticated';
    cloudinaryTargets.set(`${resourceType}:${deliveryType}:${pubId}`, {
      publicId: pubId,
      resourceType,
      deliveryType
    });
  }

  for (const rawUrl of urls) {
    if (!rawUrl || typeof rawUrl !== 'string') continue;
    const storageRef = parseStorageObjectRef(rawUrl);
    if (storageRef) {
      if (!storageByBucket.has(storageRef.bucket)) {
        storageByBucket.set(storageRef.bucket, new Set());
      }
      storageByBucket.get(storageRef.bucket).add(storageRef.objectPath);
      continue;
    }

    const cloudRef = parseCloudinaryAssetPath(rawUrl, configuredCloud);
    if (cloudRef && cloudRef.publicIdWithExt) {
      // Strip extension for image/video public_id lookup unless raw asset
      const noExt = cloudRef.resourceType === 'raw'
        ? cloudRef.publicIdWithExt
        : cloudRef.publicIdWithExt.replace(/\.[^/.]+$/, '');
      const pubId = noExt || cloudRef.publicIdWithExt;
      cloudinaryTargets.set(`${cloudRef.resourceType}:${cloudRef.deliveryType}:${pubId}`, {
        publicId: pubId,
        resourceType: cloudRef.resourceType,
        deliveryType: cloudRef.deliveryType
      });
    }
  }

  const totalPlanned =
    Array.from(storageByBucket.values()).reduce((sum, set) => sum + set.size, 0) +
    cloudinaryTargets.size;

  if (dryRun || totalPlanned === 0) {
    return {
      plannedCount: totalPlanned,
      storageDeletedCount: 0,
      cloudinaryDeletedCount: 0,
      errors: []
    };
  }

  let storageDeletedCount = 0;
  let cloudinaryDeletedCount = 0;
  const errors = [];

  if (supabaseAdmin?.storage) {
    for (const [bucket, pathSet] of storageByBucket.entries()) {
      const paths = Array.from(pathSet);
      for (let i = 0; i < paths.length; i += 100) {
        const chunk = paths.slice(i, i + 100);
        try {
          const { error } = await supabaseAdmin.storage.from(bucket).remove(chunk);
          if (error) {
            errors.push(`storage:${bucket}:${error.message}`);
          } else {
            storageDeletedCount += chunk.length;
          }
        } catch (err) {
          errors.push(`storage:${bucket}:${err?.message || 'remove_failed'}`);
        }
      }
    }
  }

  if (cloudinaryClient?.uploader && typeof cloudinaryClient.uploader.destroy === 'function') {
    for (const target of cloudinaryTargets.values()) {
      try {
        const res = await cloudinaryClient.uploader.destroy(target.publicId, {
          type: target.deliveryType,
          resource_type: target.resourceType
        });
        if (res?.result === 'not found' && target.deliveryType !== 'upload') {
          await cloudinaryClient.uploader.destroy(target.publicId, {
            type: 'upload',
            resource_type: target.resourceType
          }).catch(() => {});
        }
        cloudinaryDeletedCount += 1;
      } catch (err) {
        errors.push(`cloudinary:${target.publicId}:${err?.message || 'destroy_failed'}`);
        logger.warn?.(`[Evidence Retention] Cloudinary destroy failed for ${target.publicId}:`, err?.message || err);
      }
    }
  }

  return {
    plannedCount: totalPlanned,
    storageDeletedCount,
    cloudinaryDeletedCount,
    errors
  };
}

async function fetchExpiredRows({ db, table, selectCols, filterFn, dryRun, maxRows = 5000 }) {
  try {
    if (dryRun) {
      const baseQuery = db.from(table).select(selectCols, { count: 'exact' });
      const filteredQuery = filterFn(baseQuery);
      const boundedQuery = typeof filteredQuery?.limit === 'function' ? filteredQuery.limit(maxRows) : filteredQuery;
      const { data, count, error } = await boundedQuery;
      if (error) {
        if (isMissingSchemaOrColumn(error)) return { skipped: true, rows: [], count: 0 };
        throw error;
      }
      const rows = Array.isArray(data) ? data : [];
      return { skipped: false, rows, count: typeof count === 'number' ? count : rows.length };
    }

    const pageSize = 1000;
    const rows = [];
    let offset = 0;
    while (rows.length < maxRows) {
      const baseQuery = db.from(table).select(selectCols);
      const filteredQuery = filterFn(baseQuery);
      const pageQuery = typeof filteredQuery?.range === 'function'
        ? filteredQuery.range(offset, offset + pageSize - 1)
        : (typeof filteredQuery?.limit === 'function' ? filteredQuery.limit(maxRows) : filteredQuery);
      const { data, error } = await pageQuery;
      if (error) {
        if (isMissingSchemaOrColumn(error)) return { skipped: true, rows: [], count: 0 };
        throw error;
      }
      const batch = Array.isArray(data) ? data : [];
      rows.push(...batch);
      if (typeof filteredQuery?.range !== 'function' || batch.length < pageSize) break;
      offset += pageSize;
    }
    return { skipped: false, rows, count: rows.length };
  } catch (err) {
    if (isMissingSchemaOrColumn(err)) return { skipped: true, rows: [], count: 0 };
    throw err;
  }
}

async function deleteRowsByIds({ db, table, ids }) {
  if (!ids || ids.length === 0) return 0;
  let deletedTotal = 0;
  for (let i = 0; i < ids.length; i += DELETE_BATCH_SIZE) {
    const chunk = ids.slice(i, i + DELETE_BATCH_SIZE);
    const { data, error } = await db
      .from(table)
      .delete()
      .in('id', chunk)
      .select('id');
    if (error) {
      if (isMissingSchemaOrColumn(error)) return deletedTotal;
      throw error;
    }
    deletedTotal += Array.isArray(data) ? data.length : chunk.length;
  }
  return deletedTotal;
}

async function fetchActiveHoldScope({ db }) {
  const protectedAttemptPairs = new Set();
  const protectedSessionIds = new Set();
  const protectedSnapshotUrls = new Set();

  const [heldResultsRes, activeLocksRes, activeSessionsRes] = await Promise.all([
    Promise.resolve()
      .then(() =>
        db
          .from('exam_results')
          .select('id, exam_id, student_id, status, face_snapshot_url')
          .in('status', ['in_progress', 'flagged', 'under_review'])
      )
      .catch(() => ({ data: [], error: null })),
    Promise.resolve()
      .then(() =>
        db
          .from('proctor_locks')
          .select('id, exam_id, student_id, status')
          .eq('status', 'locked')
      )
      .catch(() => ({ data: [], error: null })),
    Promise.resolve()
      .then(() =>
        db
          .from('proctoring_sessions')
          .select('id, exam_id, student_id, status')
          .eq('status', 'active')
      )
      .catch(() => ({ data: [], error: null }))
  ]);

  const heldRows = Array.isArray(heldResultsRes?.data) ? heldResultsRes.data : [];
  for (const row of heldRows) {
    const st = String(row?.status || '').toLowerCase();
    if (!['in_progress', 'flagged', 'under_review'].includes(st)) continue;
    if (row.exam_id && row.student_id) {
      protectedAttemptPairs.add(`${row.exam_id}:${row.student_id}`);
    }
    if (row.face_snapshot_url) {
      protectedSnapshotUrls.add(String(row.face_snapshot_url));
    }
  }

  const lockRows = Array.isArray(activeLocksRes?.data) ? activeLocksRes.data : [];
  for (const row of lockRows) {
    const st = row?.status ? String(row.status).toLowerCase() : '';
    if (st && st !== 'locked') continue;
    if (row?.exam_id && row?.student_id) {
      protectedAttemptPairs.add(`${row.exam_id}:${row.student_id}`);
    }
  }

  const sessRows = Array.isArray(activeSessionsRes?.data) ? activeSessionsRes.data : [];
  for (const row of sessRows) {
    const st = String(row?.status || '').toLowerCase();
    const pairKey = row?.exam_id && row?.student_id ? `${row.exam_id}:${row.student_id}` : '';
    if (st === 'active' || (pairKey && protectedAttemptPairs.has(pairKey))) {
      if (row.id) protectedSessionIds.add(String(row.id));
      if (pairKey) protectedAttemptPairs.add(pairKey);
    }
  }

  return {
    protectedAttemptPairs,
    protectedSessionIds,
    protectedSnapshotUrls,
    isProtectedRow(row) {
      if (!row || typeof row !== 'object') return false;
      const sessId = row.session_id || row.proctoring_session_id || row.metadata?.sessionId;
      if (sessId && protectedSessionIds.has(String(sessId))) return true;
      if (row.exam_id && row.student_id && protectedAttemptPairs.has(`${row.exam_id}:${row.student_id}`)) {
        return true;
      }
      const rowUrl = row.file_url || row.snapshot_url;
      if (rowUrl && protectedSnapshotUrls.has(String(rowUrl))) return true;
      return false;
    }
  };
}

/**
 * Purges expired proctoring events, evidence rows, face snapshots, backing media
 * (Cloudinary authenticated assets & Supabase Storage objects), and stale URL references.
 */
export async function purgeExpiredProctoringEvidence({
  db,
  retentionDays = Number(process.env.PROCTORING_EVIDENCE_RETENTION_DAYS) || DEFAULT_RETENTION_DAYS,
  nowMs = Date.now(),
  cloudinaryClient = cloudinary,
  dryRun = false,
  logger = console,
  leaseContext = null,
  outboxStore = null,
  opts = {}
} = {}) {
  if (!db || db.isStub) {
    throw new Error('Database client is required for evidence retention purge.');
  }
  if (leaseContext) {
    await assertRetentionLeaseValid(leaseContext);
  }
  const cleanDays = Math.max(1, Number(retentionDays) || DEFAULT_RETENTION_DAYS);
  const nowIso = new Date(nowMs).toISOString();
  const cutoffIso = new Date(nowMs - cleanDays * 86400 * 1000).toISOString();
  const mediaUrlsToDelete = new Set();
  const tablesSkipped = [];
  const activeHoldScope = await fetchActiveHoldScope({ db });

  // 1. Gather & delete expired proctoring_evidence (expires_at < now OR created_at < cutoff)
  const evidenceRes = await fetchExpiredRows({
    db,
    table: 'proctoring_evidence',
    selectCols: 'id, proctoring_session_id, student_id, file_url, expires_at, created_at',
    filterFn: (q) => q.or(`expires_at.lt.${nowIso},and(expires_at.is.null,created_at.lt.${cutoffIso})`),
    dryRun
  });
  if (evidenceRes.skipped) tablesSkipped.push('proctoring_evidence');
  const eligibleEvidenceRows = evidenceRes.rows.filter((row) => !activeHoldScope.isProtectedRow(row));
  for (const row of eligibleEvidenceRows) {
    if (row?.file_url) mediaUrlsToDelete.add(String(row.file_url));
  }

  // 2. Gather expired proctoring_events (respecting per-row metadata.retention_expires_at overrides & active holds)
  const eventsRes = await fetchExpiredRows({
    db,
    table: 'proctoring_events',
    selectCols: 'id, session_id, exam_id, student_id, metadata, occurred_at',
    filterFn: (q) => q.lt('occurred_at', cutoffIso),
    dryRun
  });
  if (eventsRes.skipped) tablesSkipped.push('proctoring_events');
  const eligibleEventRows = [];
  for (const row of eventsRes.rows) {
    if (activeHoldScope.isProtectedRow(row)) continue;
    const meta = row?.metadata;
    const explicitExp = meta && typeof meta === 'object' ? meta.retention_expires_at : null;
    if (explicitExp && Number.isFinite(Date.parse(explicitExp)) && Date.parse(explicitExp) > nowMs) {
      continue;
    }
    eligibleEventRows.push(row);
    if (meta && typeof meta === 'object') {
      const snap = meta.snapshotUrl || meta.snapshot_url || meta.imageUrl || meta.evidenceUrl;
      if (snap && typeof snap === 'string') mediaUrlsToDelete.add(snap);
    }
  }

  // 3. Gather & delete expired proctor_snapshots
  const snapshotsRes = await fetchExpiredRows({
    db,
    table: 'proctor_snapshots',
    selectCols: 'id, student_id, exam_id, snapshot_url',
    filterFn: (q) => q.lt('created_at', cutoffIso),
    dryRun
  });
  if (snapshotsRes.skipped) tablesSkipped.push('proctor_snapshots');
  const eligibleSnapshotRows = snapshotsRes.rows.filter((row) => !activeHoldScope.isProtectedRow(row));
  const purgedSnapshotUrls = [];
  for (const row of eligibleSnapshotRows) {
    if (row?.snapshot_url) {
      const url = String(row.snapshot_url);
      mediaUrlsToDelete.add(url);
      purgedSnapshotUrls.push(url);
    }
  }

  // 4. Gather & delete expired proctor_face_snapshots (optional table)
  const faceSnapshotsRes = await fetchExpiredRows({
    db,
    table: 'proctor_face_snapshots',
    selectCols: 'id, student_id, exam_id, snapshot_url',
    filterFn: (q) => q.lt('created_at', cutoffIso),
    dryRun
  });
  if (faceSnapshotsRes.skipped) tablesSkipped.push('proctor_face_snapshots');
  const eligibleFaceSnapshotRows = faceSnapshotsRes.rows.filter((row) => !activeHoldScope.isProtectedRow(row));
  for (const row of eligibleFaceSnapshotRows) {
    if (row?.snapshot_url) {
      const url = String(row.snapshot_url);
      mediaUrlsToDelete.add(url);
      purgedSnapshotUrls.push(url);
    }
  }

  const evidenceIds = eligibleEvidenceRows.map((r) => r.id).filter(Boolean);
  const eventIds = eligibleEventRows.map((r) => r.id).filter(Boolean);
  const snapshotIds = eligibleSnapshotRows.map((r) => r.id).filter(Boolean);
  const faceSnapshotIds = eligibleFaceSnapshotRows.map((r) => r.id).filter(Boolean);
  const sortedMediaUrls = Array.from(mediaUrlsToDelete).sort();

  const counts = {
    events: dryRun ? eligibleEventRows.length : 0,
    evidence: dryRun ? eligibleEvidenceRows.length : 0,
    snapshots: dryRun ? eligibleSnapshotRows.length : 0,
    faceSnapshots: dryRun ? eligibleFaceSnapshotRows.length : 0
  };

  let mediaResult = {
    plannedCount: sortedMediaUrls.length,
    storageDeletedCount: 0,
    cloudinaryDeletedCount: 0,
    errors: []
  };

  const commitDbDeletesAndClearUrls = async (effectiveMediaResult) => {
    const failedStorageKeys = new Set(
      (effectiveMediaResult?.errors || []).map((entry) => {
        const parts = String(entry).split(':');
        return parts.length >= 2 ? parts.slice(1, -1).join(':') : String(entry);
      }).filter(Boolean)
    );
    const canDeleteMediaUrl = (url) => {
      if (!url || failedStorageKeys.size === 0) return true;
      for (const key of failedStorageKeys) {
        if (String(url).includes(key)) return false;
      }
      return true;
    };

    if (leaseContext) await assertRetentionLeaseValid(leaseContext);

    counts.evidence = await deleteRowsByIds({
      db,
      table: 'proctoring_evidence',
      ids: eligibleEvidenceRows.filter((r) => canDeleteMediaUrl(r?.file_url)).map((r) => r.id).filter(Boolean)
    });
    counts.events = await deleteRowsByIds({
      db,
      table: 'proctoring_events',
      ids: eligibleEventRows
        .filter((r) => canDeleteMediaUrl(r?.metadata?.snapshotUrl || r?.metadata?.snapshot_url || r?.metadata?.imageUrl || r?.metadata?.evidenceUrl))
        .map((r) => r.id)
        .filter(Boolean)
    });
    counts.snapshots = await deleteRowsByIds({
      db,
      table: 'proctor_snapshots',
      ids: eligibleSnapshotRows.filter((r) => canDeleteMediaUrl(r?.snapshot_url)).map((r) => r.id).filter(Boolean)
    });
    counts.faceSnapshots = await deleteRowsByIds({
      db,
      table: 'proctor_face_snapshots',
      ids: eligibleFaceSnapshotRows.filter((r) => canDeleteMediaUrl(r?.snapshot_url)).map((r) => r.id).filter(Boolean)
    });

    if (leaseContext) await assertRetentionLeaseValid(leaseContext);

    const uniquePurgedUrls = Array.from(
      new Set(
        purgedSnapshotUrls.filter(
          (u) => u && canDeleteMediaUrl(u) && !activeHoldScope.protectedSnapshotUrls.has(String(u))
        )
      )
    );
    for (let i = 0; i < uniquePurgedUrls.length; i += 100) {
      const chunk = uniquePurgedUrls.slice(i, i + 100);
      await Promise.allSettled([
        db.from('students').update({ snapshot_url: null }).in('snapshot_url', chunk),
        db.from('exam_results').update({ face_snapshot_url: null }).in('face_snapshot_url', chunk)
      ]);
    }
    return { counts: { ...counts } };
  };

  if (dryRun) {
    mediaResult = await destroyMediaAssets({
      urls: sortedMediaUrls,
      supabaseAdmin: db,
      cloudinaryClient,
      dryRun: true,
      logger
    });
  } else if (outboxStore) {
    const idempotencyKey = buildRetentionIdempotencyKey({
      opType: 'RETENTION_PURGE_SWEEP',
      cutoffIso: cutoffIso.slice(0, 10),
      urls: sortedMediaUrls,
      ids: [...evidenceIds, ...eventIds, ...snapshotIds, ...faceSnapshotIds]
    });
    const enq = await outboxStore.enqueue({
      idempotencyKey,
      opType: 'RETENTION_PURGE_SWEEP',
      payload: {
        retentionDays: cleanDays,
        cutoffIso,
        mediaCount: sortedMediaUrls.length
      }
    });
    if (enq.item?.status === 'COMPLETED') {
      mediaResult = enq.item.external_result || mediaResult;
    } else {
      const workerId = leaseContext?.ownerId || createLeaseOwnerToken('retention_sweep');
      const fenceToken = Number(leaseContext?.fenceToken) > 0
        ? Number(leaseContext.fenceToken)
        : Number(enq.item?.fence_token || 0) + 1;
      const claimed = await outboxStore.claimNext({
        workerId,
        fenceToken,
        leaseTtlMs: Math.max(5000, ((leaseContext?.ttlSeconds || 60) * 1000)),
        supersedeLowerFence: Boolean(leaseContext?.fenceToken)
      });
      if (!claimed) {
        throw new RetentionOutboxError(
          'OUTBOX_CLAIM_CONFLICT',
          `Retention outbox item for sweep ${idempotencyKey.slice(0, 12)} is currently leased by another active worker.`
        );
      }
      const obxOutcome = await processRetentionOutboxItem({
        store: outboxStore,
        item: claimed,
        leaseName: leaseContext?.leaseName || RETENTION_LEASE_NAME,
        ownerId: workerId,
        fenceToken,
        ttlSeconds: leaseContext?.ttlSeconds || 60,
        heartbeat: leaseContext?.heartbeat || null,
        verifyLease: Boolean(leaseContext),
        opts,
        executeExternal: async () => destroyMediaAssets({
          urls: sortedMediaUrls,
          supabaseAdmin: db,
          cloudinaryClient,
          dryRun: false,
          logger
        }),
        commitLocal: async (_item, { externalResult }) => commitDbDeletesAndClearUrls(externalResult)
      });
      mediaResult = obxOutcome.externalResult || mediaResult;
    }
  } else {
    if (leaseContext) await assertRetentionLeaseValid(leaseContext);
    mediaResult = await destroyMediaAssets({
      urls: sortedMediaUrls,
      supabaseAdmin: db,
      cloudinaryClient,
      dryRun: false,
      logger
    });
    await commitDbDeletesAndClearUrls(mediaResult);
  }

  const purgedCount = counts.events + counts.evidence + counts.snapshots + counts.faceSnapshots;

  return {
    success: true,
    dryRun,
    retentionDays: cleanDays,
    cutoffIso,
    purgedCount,
    counts,
    mediaAssetsPlanned: mediaResult.plannedCount,
    mediaDeletedCount: mediaResult.storageDeletedCount + mediaResult.cloudinaryDeletedCount,
    mediaDetails: mediaResult,
    tablesSkipped
  };
}

/**
 * Collects and erases a deleted student's backing media (Cloudinary, Supabase Storage)
 * and Turso AI conversation/attachment data prior to or alongside student deletion.
 */
export async function purgeStudentMediaAndRecords({
  studentId,
  studentRow = null,
  aliasIds = [],
  db,
  cloudinaryClient = cloudinary,
  tursoService = null,
  logger = console
} = {}) {
  const cleanId = String(studentId || '').trim();
  if (!cleanId) {
    return { ok: false, error: 'studentId is required.' };
  }

  const candidateIds = Array.from(
    new Set([cleanId, ...aliasIds, studentRow?.id, studentRow?.user_id, studentRow?.application_id, studentRow?.roll_no].filter(Boolean).map(String))
  );
  const uuidCandidateIds = candidateIds.filter((id) => RETENTION_UUID_RE.test(id));
  const queryTargetIds = uuidCandidateIds.length > 0 ? uuidCandidateIds : candidateIds;
  const mediaUrls = new Set();
  const cloudinaryPublicIds = new Map();

  for (const field of ['snapshot_url', 'photo_url', 'id_card_url', 'avatar_url']) {
    if (studentRow?.[field]) mediaUrls.add(String(studentRow[field]));
  }

  if (db && !db.isStub && queryTargetIds.length > 0) {
    const safeQueries = [
      async () => {
        const { data } = await db.from('proctor_snapshots').select('id, snapshot_url').in('student_id', queryTargetIds);
        for (const r of data || []) if (r?.snapshot_url) mediaUrls.add(String(r.snapshot_url));
        if (data?.length) {
          await db.from('proctor_snapshots').delete().in('id', data.map((r) => r.id));
        }
      },
      async () => {
        const { data } = await db.from('proctor_face_snapshots').select('id, snapshot_url').in('student_id', queryTargetIds);
        for (const r of data || []) if (r?.snapshot_url) mediaUrls.add(String(r.snapshot_url));
        if (data?.length) {
          await db.from('proctor_face_snapshots').delete().in('id', data.map((r) => r.id));
        }
      },
      async () => {
        const { data } = await db.from('proctoring_evidence').select('id, file_url').in('student_id', queryTargetIds);
        for (const r of data || []) if (r?.file_url) mediaUrls.add(String(r.file_url));
        if (data?.length) {
          await db.from('proctoring_evidence').delete().in('id', data.map((r) => r.id));
        }
      },
      async () => {
        const { data } = await db.from('exam_results').select('face_snapshot_url, answers').in('student_id', queryTargetIds);
        for (const r of data || []) {
          if (r?.face_snapshot_url) mediaUrls.add(String(r.face_snapshot_url));
          collectImageRefsFromAnswerPayload(r?.answers, cloudinaryPublicIds, mediaUrls);
        }
      }
    ];

    for (const runQuery of safeQueries) {
      try {
        await runQuery();
      } catch (err) {
        if (!isMissingSchemaOrColumn(err)) {
          logger.warn?.('[Student Media Purge] Sub-query warning:', err?.message || err);
        }
      }
    }
  }

  const mediaResult = await destroyMediaAssets({
    urls: Array.from(mediaUrls),
    cloudinaryPublicIds: Array.from(cloudinaryPublicIds.values()),
    supabaseAdmin: db,
    cloudinaryClient,
    dryRun: false,
    logger
  });

  let tursoResult = null;
  if (tursoService && typeof tursoService.purgeAllDataForStudent === 'function') {
    try {
      tursoResult = await tursoService.purgeAllDataForStudent(candidateIds, { cloudinaryClient });
    } catch (err) {
      logger.warn?.('[Student Media Purge] Turso cleanup warning:', err?.message || err);
    }
  }

  return {
    ok: true,
    mediaResult,
    tursoResult
  };
}

/**
 * Deletes proctoring media and non-essential snapshot/event rows when a candidate
 * withdraws privacy/proctoring consent (leaves core exam results/audit chain intact).
 */
export async function purgeWithdrawnConsentMedia({
  studentId,
  examId = null,
  db,
  cloudinaryClient = cloudinary,
  logger = console
} = {}) {
  const cleanId = String(studentId || '').trim();
  if (!cleanId) return { ok: false, error: 'studentId is required.' };
  const cleanExamId = examId && RETENTION_UUID_RE.test(String(examId).trim()) ? String(examId).trim() : null;
  const mediaUrls = new Set();
  const pendingDeletes = [];
  let heldSkippedCount = 0;

  const activeHoldScope = (db && !db.isStub)
    ? await fetchActiveHoldScope({ db })
    : { protectedAttemptPairs: new Set(), protectedSessionIds: new Set(), protectedSnapshotUrls: new Set(), isProtectedRow: () => false };

  if (db && !db.isStub) {
    const resolveProctoringSessionIds = async () => {
      if (!cleanExamId) return null;
      try {
        const { data } = await db
          .from('proctoring_sessions')
          .select('id')
          .eq('student_id', cleanId)
          .eq('exam_id', cleanExamId);
        return (Array.isArray(data) ? data : []).map((r) => r?.id).filter(Boolean);
      } catch (err) {
        if (!isMissingSchemaOrColumn(err)) {
          logger.warn?.('[Consent Withdraw Cleanup] proctoring_sessions resolve warning:', err?.message || err);
        }
        return [];
      }
    };

    const collectTableMedia = async (table, urlColumn, selectCols = 'id, student_id, exam_id') => {
      try {
        let selQuery = db.from(table).select(`${selectCols}, ${urlColumn}`).eq('student_id', cleanId);
        if (table === 'proctoring_evidence') {
          if (cleanExamId) {
            const sessionIds = await resolveProctoringSessionIds();
            if (!sessionIds || sessionIds.length === 0) return;
            selQuery = selQuery.in('proctoring_session_id', sessionIds);
          }
        } else if (cleanExamId) {
          selQuery = selQuery.eq('exam_id', cleanExamId);
        }
        const { data } = await selQuery;
        const rows = Array.isArray(data) ? data : [];
        const unheldRows = [];
        for (const r of rows) {
          const holdCheckRow = table === 'proctoring_evidence' && cleanExamId && !r.exam_id
            ? { ...r, exam_id: cleanExamId }
            : r;
          if (activeHoldScope.isProtectedRow(holdCheckRow)) {
            heldSkippedCount += 1;
            continue;
          }
          unheldRows.push(r);
          if (r?.[urlColumn]) mediaUrls.add(String(r[urlColumn]));
        }
        if (unheldRows.length > 0) {
          pendingDeletes.push({ table, urlColumn, rows: unheldRows });
        }
      } catch (err) {
        if (!isMissingSchemaOrColumn(err)) {
          logger.warn?.(`[Consent Withdraw Cleanup] ${table} warning:`, err?.message || err);
        }
      }
    };

    await collectTableMedia('proctor_snapshots', 'snapshot_url', 'id, student_id, exam_id');
    await collectTableMedia('proctor_face_snapshots', 'snapshot_url', 'id, student_id, exam_id');
    await collectTableMedia('proctoring_evidence', 'file_url', 'id, student_id, proctoring_session_id');
  }

  // Destroy remote backing media FIRST so DB pointers remain intact for retry on partial storage errors
  const mediaResult = await destroyMediaAssets({
    urls: Array.from(mediaUrls),
    supabaseAdmin: db,
    cloudinaryClient,
    dryRun: false,
    logger
  });

  const failedStorageKeys = new Set(
    (mediaResult.errors || []).map((entry) => {
      const parts = String(entry).split(':');
      return parts.length >= 2 ? parts.slice(1, -1).join(':') : String(entry);
    }).filter(Boolean)
  );
  const canDeleteUrl = (url) => {
    if (!url || failedStorageKeys.size === 0) return true;
    for (const key of failedStorageKeys) {
      if (String(url).includes(key)) return false;
    }
    return true;
  };

  if (db && !db.isStub) {
    for (const { table, urlColumn, rows } of pendingDeletes) {
      try {
        const safeIds = rows.filter((r) => canDeleteUrl(r?.[urlColumn])).map((r) => r.id).filter(Boolean);
        if (safeIds.length > 0) {
          await db.from(table).delete().in('id', safeIds);
        }
      } catch (err) {
        if (!isMissingSchemaOrColumn(err)) {
          logger.warn?.(`[Consent Withdraw Cleanup] ${table} delete warning:`, err?.message || err);
        }
      }
    }

    const hasHeldStudentExam = cleanExamId
      ? activeHoldScope.protectedAttemptPairs.has(`${cleanExamId}:${cleanId}`)
      : Array.from(activeHoldScope.protectedAttemptPairs).some((pair) => pair.endsWith(`:${cleanId}`));
    if (hasHeldStudentExam) {
      heldSkippedCount += 1;
    } else {
      try {
        let evtQuery = db.from('proctoring_events').delete().eq('student_id', cleanId);
        if (cleanExamId) evtQuery = evtQuery.eq('exam_id', cleanExamId);
        await evtQuery;
      } catch (err) {
        if (!isMissingSchemaOrColumn(err)) {
          logger.warn?.('[Consent Withdraw Cleanup] proctoring_events warning:', err?.message || err);
        }
      }
    }
  }

  return {
    ok: true,
    heldSkippedCount,
    mediaDeletedCount: (mediaResult.storageDeletedCount || 0) + (mediaResult.cloudinaryDeletedCount || 0),
    mediaResult
  };
}

/**
 * Runs a single fenced-lease-guarded retention purge cycle with active heartbeat renewal.
 */
export async function runFencedRetentionCycle({
  db,
  cloudinaryClient = cloudinary,
  outboxStore = null,
  retentionDays = Number(process.env.PROCTORING_EVIDENCE_RETENTION_DAYS) || DEFAULT_RETENTION_DAYS,
  ttlSeconds = 1800,
  ownerId = createLeaseOwnerToken('retention'),
  leaseName = RETENTION_LEASE_NAME,
  onPurged = null,
  logger = console,
  opts = {}
} = {}) {
  const lease = await acquireFencedLeaseStatus(leaseName, ttlSeconds, ownerId, opts);
  if (!lease.acquired) {
    return {
      skipped: true,
      reason: lease.reason,
      ownerId: lease.ownerId,
      fenceToken: null
    };
  }

  const heartbeat = createLeaseHeartbeat({
    leaseName,
    ownerId,
    fenceToken: lease.fenceToken,
    ttlSeconds,
    logger,
    opts
  });

  try {
    const result = await purgeExpiredProctoringEvidence({
      db,
      retentionDays,
      cloudinaryClient,
      logger,
      outboxStore,
      opts,
      leaseContext: {
        leaseName,
        ownerId,
        fenceToken: lease.fenceToken,
        ttlSeconds,
        heartbeat,
        opts
      }
    });
    if (typeof onPurged === 'function') {
      await Promise.resolve(onPurged(result)).catch(() => {});
    }
    return result;
  } finally {
    heartbeat.stop();
    await releaseDistributedLease(leaseName, ownerId, {
      ...opts,
      expectedFenceToken: lease.fenceToken
    }).catch(() => {});
  }
}

/**
 * Starts a distributed-lease-guarded periodic retention purge loop on worker-enabled pods.
 */
export function startEvidenceRetentionWorker({
  db,
  cloudinaryClient = cloudinary,
  outboxStore = null,
  intervalMs = Math.max(60_000, Number(process.env.EVIDENCE_PURGE_INTERVAL_MS) || 12 * 60 * 60 * 1000),
  onPurged = null,
  logger = console
} = {}) {
  stopEvidenceRetentionWorker();
  if (!db || db.isStub || !isBackgroundWorkersEnabled()) {
    return null;
  }

  const runCycle = async () => {
    try {
      const result = await runFencedRetentionCycle({
        db,
        cloudinaryClient,
        outboxStore,
        onPurged,
        logger
      });
      return result?.skipped ? null : result;
    } catch (err) {
      logger.warn?.('[Evidence Retention Worker] Cycle warning:', err?.message || err);
      return null;
    }
  };

  // Run first cycle after short startup warmup, then periodically
  const initialTimer = setTimeout(() => {
    runCycle().catch(() => {});
  }, 30_000);
  if (typeof initialTimer.unref === 'function') initialTimer.unref();

  evidencePurgeTimer = setInterval(() => {
    runCycle().catch(() => {});
  }, intervalMs);
  if (typeof evidencePurgeTimer.unref === 'function') evidencePurgeTimer.unref();

  return evidencePurgeTimer;
}

export function stopEvidenceRetentionWorker() {
  if (evidencePurgeTimer) {
    clearInterval(evidencePurgeTimer);
    evidencePurgeTimer = null;
  }
}
