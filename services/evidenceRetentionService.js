/**
 * AegisCBT — Evidence Retention Purge & Student Media Erasure Service
 * Coordinates deletion of expired proctoring records, backing Cloudinary
 * authenticated assets, Supabase Storage objects, and student deletion media/AI cleanup.
 */

import { v2 as cloudinary } from 'cloudinary';
import { parseCloudinaryAssetPath } from './securityHardeningHelpers.js';
import { isMissingPaymentSchemaError } from '../backend/app/services/paymentFlowService.js';
import { acquireDistributedLease, releaseDistributedLease, isBackgroundWorkersEnabled } from './distributedStore.js';

const DEFAULT_RETENTION_DAYS = 30;
const DELETE_BATCH_SIZE = 200;
let evidencePurgeTimer = null;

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
  logger = console
} = {}) {
  if (!db || db.isStub) {
    throw new Error('Database client is required for evidence retention purge.');
  }
  const cleanDays = Math.max(1, Number(retentionDays) || DEFAULT_RETENTION_DAYS);
  const nowIso = new Date(nowMs).toISOString();
  const cutoffIso = new Date(nowMs - cleanDays * 86400 * 1000).toISOString();
  const mediaUrlsToDelete = new Set();
  const tablesSkipped = [];

  // 1. Gather & delete expired proctoring_evidence (expires_at < now OR created_at < cutoff)
  const evidenceRes = await fetchExpiredRows({
    db,
    table: 'proctoring_evidence',
    selectCols: 'id, file_url, expires_at, created_at',
    filterFn: (q) => q.or(`expires_at.lt.${nowIso},and(expires_at.is.null,created_at.lt.${cutoffIso})`),
    dryRun
  });
  if (evidenceRes.skipped) tablesSkipped.push('proctoring_evidence');
  for (const row of evidenceRes.rows) {
    if (row?.file_url) mediaUrlsToDelete.add(String(row.file_url));
  }

  // 2. Gather expired proctoring_events (respecting per-row metadata.retention_expires_at overrides)
  const eventsRes = await fetchExpiredRows({
    db,
    table: 'proctoring_events',
    selectCols: 'id, metadata, occurred_at',
    filterFn: (q) => q.lt('occurred_at', cutoffIso),
    dryRun
  });
  if (eventsRes.skipped) tablesSkipped.push('proctoring_events');
  const eligibleEventRows = [];
  for (const row of eventsRes.rows) {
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
    selectCols: 'id, snapshot_url',
    filterFn: (q) => q.lt('created_at', cutoffIso),
    dryRun
  });
  if (snapshotsRes.skipped) tablesSkipped.push('proctor_snapshots');
  const purgedSnapshotUrls = [];
  for (const row of snapshotsRes.rows) {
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
    selectCols: 'id, snapshot_url',
    filterFn: (q) => q.lt('created_at', cutoffIso),
    dryRun
  });
  if (faceSnapshotsRes.skipped) tablesSkipped.push('proctor_face_snapshots');
  for (const row of faceSnapshotsRes.rows) {
    if (row?.snapshot_url) {
      const url = String(row.snapshot_url);
      mediaUrlsToDelete.add(url);
      purgedSnapshotUrls.push(url);
    }
  }

  const mediaResult = await destroyMediaAssets({
    urls: Array.from(mediaUrlsToDelete),
    supabaseAdmin: db,
    cloudinaryClient,
    dryRun,
    logger
  });

  const failedStorageKeys = new Set(
    (mediaResult.errors || []).map((entry) => {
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

  const counts = {
    events: dryRun ? eligibleEventRows.length : 0,
    evidence: dryRun ? evidenceRes.count : 0,
    snapshots: dryRun ? snapshotsRes.count : 0,
    faceSnapshots: dryRun ? faceSnapshotsRes.count : 0
  };

  if (!dryRun) {
    // Delete DB rows ONLY after remote media assets are destroyed (preserving pointers on storage destroy errors)
    counts.evidence = await deleteRowsByIds({
      db,
      table: 'proctoring_evidence',
      ids: evidenceRes.rows.filter((r) => canDeleteMediaUrl(r?.file_url)).map((r) => r.id).filter(Boolean)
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
      ids: snapshotsRes.rows.filter((r) => canDeleteMediaUrl(r?.snapshot_url)).map((r) => r.id).filter(Boolean)
    });
    counts.faceSnapshots = await deleteRowsByIds({
      db,
      table: 'proctor_face_snapshots',
      ids: faceSnapshotsRes.rows.filter((r) => canDeleteMediaUrl(r?.snapshot_url)).map((r) => r.id).filter(Boolean)
    });

    // Clear stale snapshot references on students and exam_results
    const uniquePurgedUrls = Array.from(new Set(purgedSnapshotUrls.filter((u) => u && canDeleteMediaUrl(u))));
    for (let i = 0; i < uniquePurgedUrls.length; i += 100) {
      const chunk = uniquePurgedUrls.slice(i, i + 100);
      await Promise.allSettled([
        db.from('students').update({ snapshot_url: null }).in('snapshot_url', chunk),
        db.from('exam_results').update({ face_snapshot_url: null }).in('face_snapshot_url', chunk)
      ]);
    }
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

  if (db && !db.isStub) {
    const deleteTableMedia = async (table, urlColumn) => {
      try {
        let selQuery = db.from(table).select(`id, ${urlColumn}`).eq('student_id', cleanId);
        if (cleanExamId) selQuery = selQuery.eq('exam_id', cleanExamId);
        const { data } = await selQuery;
        for (const r of data || []) {
          if (r?.[urlColumn]) mediaUrls.add(String(r[urlColumn]));
        }
        if (data?.length) {
          await db.from(table).delete().in('id', data.map((r) => r.id));
        }
      } catch (err) {
        if (!isMissingSchemaOrColumn(err)) {
          logger.warn?.(`[Consent Withdraw Cleanup] ${table} warning:`, err?.message || err);
        }
      }
    };

    await deleteTableMedia('proctor_snapshots', 'snapshot_url');
    await deleteTableMedia('proctor_face_snapshots', 'snapshot_url');
    await deleteTableMedia('proctoring_evidence', 'file_url');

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

  const mediaResult = await destroyMediaAssets({
    urls: Array.from(mediaUrls),
    supabaseAdmin: db,
    cloudinaryClient,
    dryRun: false,
    logger
  });

  return {
    ok: true,
    mediaDeletedCount: (mediaResult.storageDeletedCount || 0) + (mediaResult.cloudinaryDeletedCount || 0),
    mediaResult
  };
}

/**
 * Starts a distributed-lease-guarded periodic retention purge loop on worker-enabled pods.
 */
export function startEvidenceRetentionWorker({
  db,
  cloudinaryClient = cloudinary,
  intervalMs = Math.max(60_000, Number(process.env.EVIDENCE_PURGE_INTERVAL_MS) || 12 * 60 * 60 * 1000),
  onPurged = null,
  logger = console
} = {}) {
  stopEvidenceRetentionWorker();
  if (!db || db.isStub || !isBackgroundWorkersEnabled()) {
    return null;
  }

  const runCycle = async () => {
    let hasLease = false;
    try {
      hasLease = await acquireDistributedLease('proctoring_evidence_retention_purge', 1800);
      if (!hasLease) return null;
      const result = await purgeExpiredProctoringEvidence({ db, cloudinaryClient, logger });
      if (typeof onPurged === 'function') {
        await Promise.resolve(onPurged(result)).catch(() => {});
      }
      return result;
    } catch (err) {
      logger.warn?.('[Evidence Retention Worker] Cycle warning:', err?.message || err);
      return null;
    } finally {
      if (hasLease) {
        await releaseDistributedLease('proctoring_evidence_retention_purge').catch(() => {});
      }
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
