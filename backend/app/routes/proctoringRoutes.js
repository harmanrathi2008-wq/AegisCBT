/**
 * HRTA Portal — Proctoring Service Express Routes
 * Handlers for proctoring event recording, real-time risk analysis, post-exam audit reports, and admin reviews
 */

import express from 'express';
import { createModularRouterLimiter } from '../../../middleware/rateLimiters.js';
import crypto from 'crypto';
import { v2 as cloudinary } from 'cloudinary';
import proctoringService from '../services/proctoring/proctoringService.js';
import { createClient } from '@supabase/supabase-js';
import config from '../config/index.js';
import { stripSqlLikeWildcards, isAdminRole, isActiveEnrollmentStatus } from '../../../services/securityUtils.js';
import { resolvePrivateMediaUrl } from '../../../services/securityHardeningHelpers.js';
import { decryptData } from '../../../services/cryptoService.js';
import { auditLogQueue } from '../../../services/auditLogQueue.js';
import { pushSecurityEvent } from '../../../services/securityEventQueue.js';
import {
  telemetryReplayGuard,
  telemetryLivenessMonitor,
  applyAccommodationWeighting,
  normalizeAccommodations,
  detectPostExamCollusionPairs
} from '../../../services/examIntegrityService.js';
import {
  issueProctoringSessionNonce,
  proctoringEventNonceValidator,
  proctoringHeartbeatNonceValidator
} from '../../../middleware/proctoringNonceMiddleware.js';
import { isEnrollmentCurrentlyActive } from '../../../services/paymentService.js';
import { isOpenPublishedExamFallbackAllowed } from '../../../services/examAccessFallback.js';
import { isRedisConfigured, acquireDistributedLease } from '../../../services/distributedStore.js';
import { resolveExamProctoringFlags } from '../../../src/lib/proctoringPolicy.js';
import { purgeExpiredProctoringEvidence } from '../../../services/evidenceRetentionService.js';

const router = express.Router();
router.use(createModularRouterLimiter('proctoring_router'));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fallbackSupabaseAdmin = (config.supabaseUrl && config.supabaseServiceRoleKey)
  ? createClient(config.supabaseUrl, config.supabaseServiceRoleKey)
  : null;

// Short-lived replay guard for legacy signed payloads (only used when ALLOW_LEGACY_TELEMETRY_V1=true)
const consumedLegacySignatures = new Map();
const LEGACY_SIG_TTL_MS = 2 * 60 * 1000;

// Single-use replay cache for LiveKit server-to-server webhook JWTs
const consumedLiveKitWebhooks = new Map();
const LIVEKIT_WEBHOOK_REPLAY_TTL_MS = 10 * 60 * 1000;
const MAX_PROCTORING_REPLAY_KEYS = 20_000;
const proctoringReplayCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, expiresAt] of consumedLiveKitWebhooks.entries()) {
    if (expiresAt <= now) consumedLiveKitWebhooks.delete(key);
  }
  for (const [key, expiresAt] of consumedLegacySignatures.entries()) {
    if (expiresAt <= now) consumedLegacySignatures.delete(key);
  }
}, 60_000);
if (typeof proctoringReplayCleanupTimer.unref === 'function') proctoringReplayCleanupTimer.unref();

function consumeWebhookReplayKeyOnce(replayKey, nowMs = Date.now()) {
  if (consumedLiveKitWebhooks.size >= MAX_PROCTORING_REPLAY_KEYS && !consumedLiveKitWebhooks.has(replayKey)) {
    for (const [k, exp] of consumedLiveKitWebhooks.entries()) {
      if (nowMs >= exp) consumedLiveKitWebhooks.delete(k);
    }
  }
  const existing = consumedLiveKitWebhooks.get(replayKey);
  if (existing && nowMs < existing) return false;
  if (!existing && consumedLiveKitWebhooks.size >= MAX_PROCTORING_REPLAY_KEYS) return false;
  consumedLiveKitWebhooks.set(replayKey, nowMs + LIVEKIT_WEBHOOK_REPLAY_TTL_MS);
  return true;
}

function getClientIp(req) {
  return String(req?.realIp || req?.ip || req?.socket?.remoteAddress || 'Unknown').replace(/^::ffff:/, '').trim();
}

function enqueueSignedAudit(db, req, eventType, description, userIdOverride = null) {
  if (!db || db.isStub) return;
  auditLogQueue.enqueue({
    eventType: String(eventType || 'PROCTOR_AUDIT').slice(0, 80),
    description: String(description || '').slice(0, 500),
    userId: userIdOverride || req?.user?.id || null,
    ip: getClientIp(req),
    userAgent: req?.headers?.['user-agent'] || 'Unknown'
  }, db).catch((e) => {
    console.warn('[Proctoring Routes] signed_audit_logs enqueue warning:', e.message);
  });
}

function emitExamSecuritySignal(req, { alertType, severity = 'medium', threatScore = 45, description = '', metadata = {} }) {
  try {
    pushSecurityEvent({
      ip: getClientIp(req),
      alert_type: String(alertType || 'EXAM_INTEGRITY_SIGNAL').slice(0, 80),
      attack_category: 'EXAM_INTEGRITY',
      severity,
      threat_score: threatScore,
      description: String(description || '').slice(0, 500),
      endpoint: req?.originalUrl || '/api/proctoring',
      method: req?.method || 'POST',
      user_agent: req?.headers?.['user-agent'] || 'Unknown',
      metadata,
      _soarHandled: true // Never auto-ban an exam-hall NAT IP on candidate telemetry anomalies
    });
  } catch (_) {}
}

function getDb(req) {
  return req?.app?.locals?.supabaseAdmin || fallbackSupabaseAdmin;
}

function requireProctoringDb(req, res) {
  const db = getDb(req);
  if (!db || db.isStub) {
    res.status(503).json({
      success: false,
      error: 'Proctoring service database is not configured (SUPABASE_SERVICE_ROLE_KEY required).'
    });
    return null;
  }
  return db;
}

/**
 * Legacy v1 HMAC verification fallback (deprecated in favor of v2 nonce + monotonic seq).
 * Note: Client-side HMAC provides in-transit integrity + replay rejection only; it cannot
 * prevent an untrusted client from suppressing events locally. All client telemetry is
 * therefore treated strictly as a human-review risk signal, never standalone proof.
 */
function verifyLegacyProctoringHmac(signature, studentId, examId, timestamp) {
  if (!signature) return false;
  const secret = process.env.APP_HMAC_SECRET || process.env.SUPER_ADMIN_SECRET || process.env.JWT_SECRET;
  if (!secret) return false;
  const expected = crypto.createHmac('sha256', secret)
    .update(`${studentId}:${examId}:${timestamp}`)
    .digest('hex');
  const provided = Buffer.from(signature, 'hex');
  const expectedBuffer = Buffer.from(expected, 'hex');
  return provided.length === expectedBuffer.length && crypto.timingSafeEqual(provided, expectedBuffer);
}

async function resolveAllStudentIds(db, studentId) {
  const safeId = stripSqlLikeWildcards(studentId);
  const ids = safeId ? [safeId] : [];
  if (!safeId) return ids;

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(safeId);
  const orClauses = [
    `application_id.ilike.${safeId}`,
    `roll_no.ilike.${safeId}`
  ];
  if (isUuid) {
    orClauses.unshift(`id.eq.${safeId}`, `user_id.eq.${safeId}`);
  }

  try {
    const { data: st } = await db
      .from('students')
      .select('id, application_id, roll_no, user_id')
      .or(orClauses.join(','))
      .maybeSingle();
    if (st) {
      if (st.id && !ids.includes(st.id)) ids.push(st.id);
      if (st.application_id && !ids.includes(st.application_id)) ids.push(st.application_id);
      if (st.roll_no && !ids.includes(st.roll_no)) ids.push(st.roll_no);
      if (st.user_id && !ids.includes(st.user_id)) ids.push(st.user_id);
    }
  } catch (_) {}
  return ids;
}

async function verifyActiveExamAttempt(db, studentId, examId, preResolvedIds = null) {
  const candidateIds = Array.isArray(preResolvedIds) && preResolvedIds.length > 0
    ? preResolvedIds
    : await resolveAllStudentIds(db, studentId);
  if (candidateIds.length === 0) return null;

  const now = new Date().toISOString();
  const { data: sessions, error: sessionError } = await db
    .from('exam_sessions')
    .select('id, status, expires_at')
    .in('student_id', candidateIds)
    .eq('exam_id', examId)
    .in('status', ['active', 'paused'])
    .gt('expires_at', now)
    .order('created_at', { ascending: false })
    .limit(1);

  if (!sessionError && sessions && sessions.length > 0) return sessions[0];

  // Compatibility fallback for deployments predating exam_sessions or using exam_results
  const { data: results, error: resultError } = await db
    .from('exam_results')
    .select('id, status')
    .in('student_id', candidateIds)
    .eq('exam_id', examId)
    .in('status', ['in_progress', 'started', 'nominal'])
    .order('created_at', { ascending: false })
    .limit(1);

  if (!resultError && results && results.length > 0) return results[0];

  return null;
}

async function verifyStudentExamAccess(db, studentId, examId, preResolvedIds = null) {
  const candidateIds = Array.isArray(preResolvedIds) && preResolvedIds.length > 0
    ? preResolvedIds
    : await resolveAllStudentIds(db, studentId);
  if (candidateIds.length === 0) return false;

  const [personalRes, assignRes, resultRes] = await Promise.all([
    db.from('personal_assignments').select('id, status').in('student_id', candidateIds).eq('exam_id', examId),
    db.from('exam_assignments').select('id').in('student_id', candidateIds).eq('exam_id', examId).limit(1),
    db.from('exam_results').select('id, status').in('student_id', candidateIds).eq('exam_id', examId).in('status', ['in_progress', 'started']).limit(1)
  ]);

  const hasActivePersonal = (personalRes?.data || []).some(
    (p) => !p.status || String(p.status).trim().toLowerCase() === 'active'
  );
  if (hasActivePersonal) return true;
  if ((assignRes?.data || []).length > 0 || (resultRes?.data || []).length > 0) return true;

  const { data: enrollments, error: enrollmentError } = await db
    .from('student_batch_enrollments')
    .select('batch_id, status, expires_at')
    .in('student_id', candidateIds);

  if (!enrollmentError && enrollments?.length) {
    const batchIds = enrollments
      .filter((e) => e.batch_id && isEnrollmentCurrentlyActive(e))
      .map(({ batch_id }) => batch_id);
    if (batchIds.length > 0) {
      const [{ data: batchAccess }, { data: batchAssignments }] = await Promise.all([
        db.from('exam_batch_access').select('id').eq('exam_id', examId).in('batch_id', batchIds).limit(1),
        db.from('exam_assignments').select('id').eq('exam_id', examId).in('batch_id', batchIds).is('student_id', null).limit(1)
      ]);
      if (batchAccess?.length || batchAssignments?.length) return true;
    }
  }

  // Open / unrestricted published mock exam fallback (never allows draft/unpublished/closed or restricted exams)
  const [examMetaRes, batchRes, examAssignRes, examPersonalRes] = await Promise.all([
    db.from('exams').select('id, status').eq('id', examId).maybeSingle(),
    db.from('exam_batch_access').select('id').eq('exam_id', examId).limit(1),
    db.from('exam_assignments').select('id').eq('exam_id', examId).limit(1),
    db.from('personal_assignments').select('id').eq('exam_id', examId).limit(1)
  ]);

  return isOpenPublishedExamFallbackAllowed(examMetaRes, [batchRes, examAssignRes, examPersonalRes]);
}

const defaultPolicy = {
  cameraRequired: true,
  microphoneRequired: true,
  screenRequired: true,
  mobilePhoneDetection: true,
  multiplePersonDetection: true,
  headsetDetection: true,
  objectDetection: true,
  facePresence: true,
  attentionSignals: true,
  fullscreenRequired: true,
  tabMonitoring: true,
  clipboardMonitoring: true,
  audioSignals: true,
  automaticAdminAlert: true,
  humanReviewRequired: true,
  dryRunEnabled: false,
  reviewThreshold: 50
};

router.get('/policy/:examId', async (req, res) => {
  const db = requireProctoringDb(req, res);
  if (!db) return;
  try {
    const examId = String(req.params.examId || '').trim();
    if (!examId || !UUID_RE.test(examId)) {
      return res.status(400).json({ success: false, error: 'Valid examId is required.' });
    }

    const requesterRole = req.role || req.user?.role || 'student';
    const isAdmin = isAdminRole(requesterRole);
    if (!isAdmin) {
      if (req.user?.tokenType === 'exam_session' && req.user?.examId && String(req.user.examId).trim() !== examId) {
        return res.status(403).json({
          success: false,
          code: 'EXAM_TOKEN_BINDING_MISMATCH',
          error: 'Exam session token is not authorized for this specific examination policy.'
        });
      }
      const studentId = req.user?.id;
      if (!studentId || !(await verifyStudentExamAccess(db, studentId, examId))) {
        return res.status(403).json({ success: false, error: 'Access denied for this examination policy.' });
      }
    }

    // 1. Query dedicated exam-specific policy table with short bounded L1 cache + in-flight coalescing
    if (!router._policyReadCache) {
      router._policyReadCache = new Map();
      router._policyInFlight = new Map();
      router._policyCacheCleanupTimer = setInterval(() => {
        const now = Date.now();
        for (const [key, entry] of router._policyReadCache.entries()) {
          if (!entry || entry.expiresAt <= now) router._policyReadCache.delete(key);
        }
      }, 60_000);
      if (typeof router._policyCacheCleanupTimer.unref === 'function') router._policyCacheCleanupTimer.unref();
    }
    const nowMs = Date.now();
    const cachedPolicyEntry = router._policyReadCache.get(examId);
    let policyRes;
    let examRes;
    if (cachedPolicyEntry && nowMs < cachedPolicyEntry.expiresAt) {
      ({ policyRes, examRes } = cachedPolicyEntry);
    } else if (router._policyInFlight.has(examId)) {
      ({ policyRes, examRes } = await router._policyInFlight.get(examId));
    } else {
      if (router._policyInFlight.size >= 2000) {
        return res.status(503).json({ success: false, error: 'Proctoring policy load capacity reached; retry shortly.' });
      }
      const pendingPolicyLoad = Promise.all([
        db
          .from('proctoring_policies')
          .select('*')
          .eq('exam_id', examId)
          .maybeSingle(),
        db
          .from('exams')
          .select('id, enable_proctoring, enable_ai_proctoring, strict_mode, proctoring_settings')
          .eq('id', examId)
          .maybeSingle()
      ]).then(([pRes, eRes]) => {
        if (!eRes.error && (eRes.data || pRes.data)) {
          if (router._policyReadCache.size >= 2000) {
            const oldestKey = router._policyReadCache.keys().next().value;
            if (oldestKey !== undefined) router._policyReadCache.delete(oldestKey);
          }
          router._policyReadCache.set(examId, {
            policyRes: pRes,
            examRes: eRes,
            expiresAt: Date.now() + 30_000
          });
        }
        return { policyRes: pRes, examRes: eRes };
      }).finally(() => {
        router._policyInFlight.delete(examId);
      });
      router._policyInFlight.set(examId, pendingPolicyLoad);
      ({ policyRes, examRes } = await pendingPolicyLoad);
    }

    if (examRes.error && !policyRes.data) {
      return res.status(500).json({ success: false, error: 'Failed to query exam proctoring configuration.' });
    }
    if (!examRes.data && !policyRes.data) {
      return res.status(404).json({ success: false, error: 'Exam not found.' });
    }

    const dbPolicy = policyRes.data && !policyRes.error ? policyRes.data : null;
    const examFlags = examRes.data || {};
    const resolvedFlags = resolveExamProctoringFlags(examFlags);

    const examConfigObj =
      (examFlags.proctoring_settings && typeof examFlags.proctoring_settings === 'object'
        ? examFlags.proctoring_settings
        : (examFlags.proctoring_config && typeof examFlags.proctoring_config === 'object'
          ? examFlags.proctoring_config
          : {}));

    const dbJsonPolicy =
      dbPolicy?.policy && typeof dbPolicy.policy === 'object' ? dbPolicy.policy : {};

    const mergedPolicy = {
      ...defaultPolicy,
      ...examConfigObj,
      ...dbJsonPolicy,
      ...(dbPolicy
        ? {
            cameraRequired: dbPolicy.camera_required ?? dbJsonPolicy.cameraRequired ?? defaultPolicy.cameraRequired,
            microphoneRequired: dbPolicy.microphone_required ?? dbJsonPolicy.microphoneRequired ?? defaultPolicy.microphoneRequired,
            screenRequired: dbPolicy.screen_required ?? dbJsonPolicy.screenRequired ?? defaultPolicy.screenRequired,
            mobilePhoneDetection: dbPolicy.mobile_phone_detection ?? dbJsonPolicy.mobilePhoneDetection ?? defaultPolicy.mobilePhoneDetection,
            multiplePersonDetection: dbPolicy.multiple_person_detection ?? dbJsonPolicy.multiplePersonDetection ?? defaultPolicy.multiplePersonDetection,
            headsetDetection: dbPolicy.headset_detection ?? dbJsonPolicy.headsetDetection ?? defaultPolicy.headsetDetection,
            objectDetection: dbPolicy.object_detection ?? dbJsonPolicy.objectDetection ?? defaultPolicy.objectDetection,
            facePresence: dbPolicy.face_presence ?? dbJsonPolicy.facePresence ?? defaultPolicy.facePresence,
            attentionSignals: dbPolicy.attention_signals ?? dbJsonPolicy.attentionSignals ?? defaultPolicy.attentionSignals,
            fullscreenRequired: dbPolicy.fullscreen_required ?? dbJsonPolicy.fullscreenRequired ?? defaultPolicy.fullscreenRequired,
            tabMonitoring: dbPolicy.tab_monitoring ?? dbJsonPolicy.tabMonitoring ?? defaultPolicy.tabMonitoring,
            clipboardMonitoring: dbPolicy.clipboard_monitoring ?? dbJsonPolicy.clipboardMonitoring ?? defaultPolicy.clipboardMonitoring,
            audioSignals: dbPolicy.audio_signals ?? dbJsonPolicy.audioSignals ?? defaultPolicy.audioSignals,
            automaticAdminAlert: dbPolicy.automatic_admin_alert ?? dbJsonPolicy.automaticAdminAlert ?? defaultPolicy.automaticAdminAlert,
            humanReviewRequired: dbPolicy.human_review_required ?? dbJsonPolicy.humanReviewRequired ?? defaultPolicy.humanReviewRequired,
            dryRunEnabled: dbPolicy.dry_run_enabled ?? dbJsonPolicy.dryRunEnabled ?? defaultPolicy.dryRunEnabled,
            reviewThreshold: dbPolicy.review_threshold ?? dbJsonPolicy.reviewThreshold ?? defaultPolicy.reviewThreshold
          }
        : {}),
      enabled: resolvedFlags.proctoringEnabled,
      aiProctoringEnabled: resolvedFlags.aiProctoringEnabled,
      strictMode: resolvedFlags.strictModeEnabled
    };

    if (!resolvedFlags.proctoringEnabled) {
      mergedPolicy.cameraRequired = false;
      mergedPolicy.microphoneRequired = false;
      mergedPolicy.screenRequired = false;
      mergedPolicy.facePresence = false;
      mergedPolicy.audioSignals = false;
    }
    if (!resolvedFlags.aiProctoringEnabled) {
      mergedPolicy.mobilePhoneDetection = false;
      mergedPolicy.multiplePersonDetection = false;
      mergedPolicy.objectDetection = false;
      mergedPolicy.attentionSignals = false;
    }
    if (!resolvedFlags.strictModeEnabled) {
      mergedPolicy.fullscreenRequired = false;
      mergedPolicy.tabMonitoring = false;
      mergedPolicy.clipboardMonitoring = false;
    }

    return res.json({
      success: true,
      examId,
      source: dbPolicy ? 'proctoring_policies' : 'exam_configuration',
      policy: mergedPolicy
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to load proctoring policy.' });
  }
});

/**
 * POST /api/proctoring/session-nonce
 * Issues a server-generated per-session telemetry nonce, monotonic sequence anchor,
 * and per-session ephemeral signing key (scoped strictly to this single session — never a global bundle secret).
 */
router.post('/session-nonce', async (req, res) => {
  const db = requireProctoringDb(req, res);
  if (!db) return;
  try {
    const studentId = req.user?.id;
    const bodyExamId = req.body?.examId ? String(req.body.examId).trim() : '';
    const bodyExamSnake = req.body?.exam_id ? String(req.body.exam_id).trim() : '';
    if (bodyExamId && bodyExamSnake && bodyExamId !== bodyExamSnake) {
      return res.status(400).json({ success: false, code: 'CONFLICTING_EXAM_IDS', error: 'Conflicting examId values in request.' });
    }
    const examId = bodyExamId || bodyExamSnake;
    if (!studentId || !examId || !UUID_RE.test(examId)) {
      return res.status(400).json({ success: false, error: 'Valid examId and authenticated student session are required.' });
    }
    const candidateIds = await resolveAllStudentIds(db, studentId);
    const hasAccess = isAdminRole(req.role || req.user?.role) || (await verifyStudentExamAccess(db, studentId, examId, candidateIds));
    if (!hasAccess) {
      return res.status(403).json({ success: false, error: 'Access denied for this examination.' });
    }

    // Load any server-stored candidate accommodations for this attempt
    let accommodations = normalizeAccommodations({});
    try {
      const { data: activeRows } = await db
        .from('exam_results')
        .select('marks_adjustments')
        .in('student_id', candidateIds)
        .eq('exam_id', examId)
        .eq('status', 'in_progress')
        .order('created_at', { ascending: false })
        .limit(1);
      if (activeRows?.[0]?.marks_adjustments?.accommodations) {
        accommodations = normalizeAccommodations(activeRows[0].marks_adjustments.accommodations);
      }
    } catch (_) {
      // Non-fatal fallback to nominal accommodations
    }

    const issued = await issueProctoringSessionNonce({
      studentId,
      examId,
      sessionId: req.body?.sessionId || undefined
    });
    telemetryLivenessMonitor.registerAttempt({
      studentId,
      examId,
      accommodations
    });

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('X-Proctoring-Session-Id', issued.sessionId);
    res.setHeader('X-Proctoring-Nonce', issued.nonce);
    res.setHeader('X-Proctoring-Next-Seq', String(issued.nextSeq));

    return res.json({
      success: true,
      ...issued,
      heartbeatIntervalMs: 25000,
      accommodations,
      trustModel: 'client_reported_signal'
    });
  } catch (err) {
    const status = err?.status === 503 ? 503 : 500;
    return res.status(status).json({
      success: false,
      ...(err?.code ? { code: err.code } : {}),
      error: err?.message || 'Failed to issue telemetry session nonce.'
    });
  }
});

/**
 * POST /api/proctoring/heartbeat
 * Protected by `proctoringHeartbeatNonceValidator` middleware.
 * Dead-man's-switch liveness heartbeat: allows the server to distinguish normal exams
 * from sessions where browser telemetry has been silently blocked/suppressed while answer saves continue.
 */
router.post('/heartbeat', proctoringHeartbeatNonceValidator, async (req, res) => {
  const db = requireProctoringDb(req, res);
  if (!db) return;
  try {
    const studentId = req.user?.id;
    const { examId, exam_id, cameraTrackActive } = req.body || {};
    const cleanCamel = examId ? String(examId).trim() : '';
    const cleanSnake = exam_id ? String(exam_id).trim() : '';
    if (cleanCamel && cleanSnake && cleanCamel !== cleanSnake) {
      return res.status(400).json({ success: false, code: 'CONFLICTING_EXAM_IDS', error: 'Conflicting examId values in request.' });
    }
    const resolvedExamId = cleanCamel || cleanSnake;
    if (!resolvedExamId || !UUID_RE.test(resolvedExamId)) {
      return res.status(400).json({ success: false, error: 'Valid examId is required.' });
    }
    if (!isAdminRole(req.role || req.user?.role)) {
      const candidateIds = await resolveAllStudentIds(db, studentId);
      const activeAttempt = await verifyActiveExamAttempt(db, studentId, resolvedExamId, candidateIds);
      if (!activeAttempt) {
        return res.status(403).json({ success: false, error: 'No active exam attempt exists for this student and exam.' });
      }
    }
    const replayCheck = req.proctoringTelemetry || {};

    const liveness = telemetryLivenessMonitor.recordHeartbeat({
      studentId,
      examId: resolvedExamId,
      cameraTrackActive: typeof cameraTrackActive === 'boolean' ? cameraTrackActive : null
    });

    // Record server-observed sequence gap if client skipped monotonic numbers (possible dropped/suppressed events)
    if (replayCheck.sequenceGap > 0) {
      const retentionDays = Math.max(1, Number(process.env.PROCTORING_EVIDENCE_RETENTION_DAYS) || 30);
      const retentionExpiresAt = new Date(Date.now() + retentionDays * 86400 * 1000).toISOString();
      await db.from('proctoring_events').insert([{
        student_id: studentId,
        exam_id: resolvedExamId,
        event_type: 'TELEMETRY_SEQUENCE_GAP',
        severity: 'medium',
        confidence: 1.0,
        duration_seconds: 0,
        technical_or_behavioral: 'behavioral',
        metadata: {
          skipped_sequences: replayCheck.sequenceGap,
          accepted_seq: replayCheck.acceptedSeq,
          evidence_trust: 'server_observed_liveness_gap',
          review_status: 'PENDING_HUMAN_REVIEW',
          effective_weight: 8,
          retention_expires_at: retentionExpiresAt,
          auto_disqualified: false
        },
        occurred_at: new Date().toISOString()
      }]).catch(() => {});

      emitExamSecuritySignal(req, {
        alertType: 'TELEMETRY_SEQUENCE_GAP',
        severity: 'medium',
        threatScore: 50,
        description: `Server observed ${replayCheck.sequenceGap} skipped telemetry sequence number(s) on exam ${resolvedExamId} (student ${studentId}).`,
        metadata: { examId: resolvedExamId, studentId, skippedSequences: replayCheck.sequenceGap, acceptedSeq: replayCheck.acceptedSeq }
      });
      enqueueSignedAudit(db, req, 'PROCTOR_TELEMETRY_SEQUENCE_GAP', `Exam ${resolvedExamId}: skipped ${replayCheck.sequenceGap} telemetry seq(s) before seq=${replayCheck.acceptedSeq}`, studentId);
    }

    return res.json({
      success: true,
      acceptedSeq: replayCheck.acceptedSeq,
      sequenceGap: replayCheck.sequenceGap || 0,
      signatureVerified: Boolean(replayCheck.signatureVerified),
      eventNonceVerified: Boolean(replayCheck.eventNonceVerified),
      heartbeatCount: liveness.heartbeatCount,
      serverNowIso: new Date().toISOString()
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to process proctoring heartbeat.' });
  }
});

/**
 * POST /api/proctoring/events & /api/proctoring/event
 * Record a client-reported proctoring risk signal in database and compute updated human-review score.
 * Never triggers automatic disqualification on client-reported events alone.
 */
const recordEventHandler = async (req, res) => {
  const db = requireProctoringDb(req, res);
  if (!db) return;
  try {
    const studentId = req.user?.id;
    if (!studentId) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Verified student session required.' });
    }

    const {
      exam_id,
      examId,
      eventType,
      type,
      event_type,
      confidence,
      payload,
      metadata,
      duration,
      technical_or_behavioral,
      signature,
      timestamp,
      sessionId,
      nonce,
      seq
    } = req.body || {};
    const rawEventType = eventType || type || event_type;

    if (!rawEventType || typeof rawEventType !== 'string') {
      return res.status(400).json({ success: false, error: 'eventType is required.' });
    }

    const cleanSnakeExam = exam_id ? String(exam_id).trim() : '';
    const cleanCamelExam = examId ? String(examId).trim() : '';
    if (cleanSnakeExam && cleanCamelExam && cleanSnakeExam !== cleanCamelExam) {
      return res.status(400).json({ success: false, code: 'CONFLICTING_EXAM_IDS', error: 'Conflicting examId values in request.' });
    }
    const resolvedExamId = cleanSnakeExam || cleanCamelExam;
    const resolvedEventType = rawEventType.trim().toUpperCase();
    if (!resolvedExamId || !UUID_RE.test(resolvedExamId)) {
      return res.status(400).json({ success: false, error: 'Valid examId is required.' });
    }

    if (resolvedEventType === 'FACE_VISIBLE') {
      return res.json({ success: true, ignored: true, reason: 'nominal_state' });
    }

    if (req.user?.tokenType === 'exam_session' && req.user?.examId && String(req.user.examId).trim() !== String(resolvedExamId).trim()) {
      return res.status(403).json({
        success: false,
        code: 'EXAM_TOKEN_BINDING_MISMATCH',
        error: 'Exam session token cannot be used for a different exam.'
      });
    }

    const requesterRole = req.role || req.user?.role || 'student';
    const isStudentOrCandidate = ['student', 'candidate', 'user', 'examinee'].includes(requesterRole);
    if (!isStudentOrCandidate && !isAdminRole(requesterRole)) {
      return res.status(403).json({ success: false, error: 'Only an active student exam session may submit telemetry.' });
    }

    const candidateIds = await resolveAllStudentIds(db, studentId);
    const activeAttempt = await verifyActiveExamAttempt(db, studentId, resolvedExamId, candidateIds);
    if (!activeAttempt) {
      return res.status(403).json({ success: false, error: 'No active exam attempt exists for this student and exam.' });
    }

    // Verified cryptographic nonce, sequence, and ephemeral HMAC state provided by `proctoringEventNonceValidator`
    const telemetryAuth = req.proctoringTelemetry || {};
    const signatureVerified = Boolean(telemetryAuth.signatureVerified);
    const replayProtected = Boolean(telemetryAuth.replayProtected);
    const acceptedSeq = telemetryAuth.acceptedSeq ?? null;
    const sequenceGap = telemetryAuth.sequenceGap || 0;

    // Load active candidate accommodations + apply false-positive debounce weighting
    let activeAccommodations = normalizeAccommodations({});
    try {
      const { data: accRows } = await db
        .from('exam_results')
        .select('marks_adjustments')
        .in('student_id', candidateIds)
        .eq('exam_id', resolvedExamId)
        .in('status', ['in_progress', 'submitted', 'reviewed'])
        .order('created_at', { ascending: false })
        .limit(1);
      if (accRows?.[0]?.marks_adjustments?.accommodations) {
        activeAccommodations = normalizeAccommodations(accRows[0].marks_adjustments.accommodations);
      }
    } catch (_) {}

    const isCritical = (
      resolvedEventType.includes('MULTIPLE_FACES') ||
      resolvedEventType.includes('MULTIPLE_PERSON') ||
      resolvedEventType.includes('UFM') ||
      resolvedEventType.includes('TAB_SWITCH') ||
      resolvedEventType.includes('SCREEN_SHARE_STOPPED') ||
      resolvedEventType.includes('DEVTOOLS')
    );
    const isHigh = (
      resolvedEventType.includes('FACE_MISSING') ||
      resolvedEventType.includes('FACE_LOST') ||
      resolvedEventType.includes('FACE_NOT_VISIBLE') ||
      resolvedEventType.includes('FACE_OBSTRUCTION') ||
      resolvedEventType.includes('CAMERA_BLOCKED') ||
      resolvedEventType.includes('CAMERA_OBSTRUCTED') ||
      resolvedEventType.includes('HAND_MOVEMENT') ||
      resolvedEventType.includes('MOBILE_PHONE')
    );
    const rawDurationSec = typeof duration === 'number' && Number.isFinite(duration) ? Math.max(0, duration) : 0;
    const baseWeight = isCritical ? 15 : isHigh ? 8 : 4;
    const weighted = applyAccommodationWeighting({
      eventType: resolvedEventType,
      baseWeight,
      durationMs: rawDurationSec * 1000,
      accommodations: activeAccommodations
    });

    const retentionDays = Math.max(1, Number(process.env.PROCTORING_EVIDENCE_RETENTION_DAYS) || 30);
    const retentionExpiresAt = new Date(Date.now() + retentionDays * 86400 * 1000).toISOString();

    // Server-enforces confidence and validates event as a human-reviewable risk signal (never standalone proof)
    const normalized = proctoringService.normalizeEvent({
      eventType: resolvedEventType,
      confidence: typeof confidence === 'number' && Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : null,
      metadata: {
        ...(typeof metadata === 'object' && metadata !== null ? metadata : (typeof payload === 'object' && payload !== null ? payload : {})),
        signature_verified: signatureVerified,
        replay_protected: replayProtected,
        telemetry_seq: acceptedSeq,
        sequence_gap: sequenceGap,
        evidence_trust: 'client_reported_signal',
        review_status: 'PENDING_HUMAN_REVIEW',
        effective_weight: weighted.effectiveWeight,
        weighting_reason: weighted.reason,
        retention_expires_at: retentionExpiresAt,
        auto_disqualified: false
      },
      duration: rawDurationSec,
      technical_or_behavioral: technical_or_behavioral,
      timestamp: new Date().toISOString()
    });

    const warningText = proctoringService.generateWarningMessage(resolvedEventType);

    // Save to proctoring_events table and verify Supabase did not return a silent error
    if (resolvedExamId) {
      const { error: insertErr } = await db.from('proctoring_events').insert([{
        student_id: studentId,
        exam_id: resolvedExamId,
        event_type: resolvedEventType,
        severity: normalized.severity.toLowerCase(),
        confidence: normalized.confidence,
        duration_seconds: normalized.duration,
        technical_or_behavioral: normalized.technical_or_behavioral,
        metadata: normalized.metadata,
        occurred_at: normalized.timestamp
      }]);

      if (insertErr) {
        console.error('[Proctoring Routes] Failed to persist proctoring_events row:', insertErr.message);
        return res.status(500).json({
          success: false,
          logged: false,
          error: 'Failed to persist proctoring event.'
        });
      }

      // Authoritative AI Risk Score increment calculation (accommodation-adjusted & debounced)
      if (studentId && weighted.effectiveWeight > 0 && (normalized.technical_or_behavioral === 'behavioral' || !normalized.technical_or_behavioral)) {
        try {
          const penaltyIncrement = weighted.effectiveWeight;

          // Optimistic compare-and-swap retry loop to avoid lost risk-score increments under concurrent events
          for (let attempt = 0; attempt < 3; attempt++) {
            const { data: activeResults } = await db
              .from('exam_results')
              .select('id, marks_adjustments')
              .in('student_id', candidateIds)
              .eq('exam_id', resolvedExamId)
              .in('status', ['in_progress', 'submitted', 'reviewed'])
              .order('created_at', { ascending: false })
              .limit(1);

            if (!activeResults || activeResults.length === 0) break;

            const currentResult = activeResults[0];
            const prevAdjustments = currentResult.marks_adjustments || {};
            const prevScore = typeof prevAdjustments.ai_risk_score === 'number' ? prevAdjustments.ai_risk_score : 0;
            const hasRiskVersion = prevAdjustments.risk_version !== undefined && prevAdjustments.risk_version !== null;
            const prevVersion = hasRiskVersion && Number.isFinite(Number(prevAdjustments.risk_version))
              ? Number(prevAdjustments.risk_version)
              : 0;
            const newScore = Math.min(100, prevScore + penaltyIncrement);

            const nextAdjustments = {
              ...prevAdjustments,
              ai_risk_score: newScore,
              risk_version: prevVersion + 1,
              last_violation: resolvedEventType,
              last_violation_at: normalized.timestamp
            };

            let updateQuery = db
              .from('exam_results')
              .update({ marks_adjustments: nextAdjustments })
              .eq('id', currentResult.id);

            if (hasRiskVersion) {
              updateQuery = updateQuery.eq('marks_adjustments->>risk_version', String(prevVersion));
            } else {
              updateQuery = updateQuery.is('marks_adjustments->>risk_version', null);
            }

            const { data: updatedRows } = await updateQuery.select('id');
            if (updatedRows && updatedRows.length > 0) {
              break;
            }
          }
        } catch (riskErr) {
          console.warn('[Proctoring Risk Score Increment Non-fatal Error]:', riskErr.message);
        }
      }

      // Record operational audit log + chain HIGH/CRITICAL events into cryptographically signed_audit_logs
      const ip = String(req.realIp || req.ip || req.socket?.remoteAddress || 'Unknown').replace(/^::ffff:/, '').trim();
      const { error: auditErr } = await db.from('audit_logs').insert([{
        user_id: studentId,
        user_role: requesterRole,
        display_name: req.user?.name || req.user?.email || 'Candidate',
        action: String(resolvedEventType).substring(0, 120),
        details: {
          exam_id: resolvedExamId,
          confidence: normalized.confidence,
          duration: normalized.duration,
          technical_or_behavioral: normalized.technical_or_behavioral,
          timestamp: normalized.timestamp,
          ...normalized.metadata
        },
        ip_address: ip
      }]);
      if (auditErr) {
        console.warn('[Proctoring Routes] audit_logs insert warning:', auditErr.message);
      }

      if (sequenceGap > 0) {
        emitExamSecuritySignal(req, {
          alertType: 'TELEMETRY_SEQUENCE_GAP',
          severity: 'medium',
          threatScore: 50,
          description: `Server observed ${sequenceGap} skipped telemetry sequence number(s) before ${resolvedEventType} on exam ${resolvedExamId}.`,
          metadata: { examId: resolvedExamId, studentId, skippedSequences: sequenceGap, acceptedSeq }
        });
        enqueueSignedAudit(db, req, 'PROCTOR_TELEMETRY_SEQUENCE_GAP', `Exam ${resolvedExamId}: ${sequenceGap} skipped seq(s) before ${resolvedEventType}`, studentId);
      }

      if (normalized.severity === 'HIGH' || normalized.severity === 'CRITICAL') {
        enqueueSignedAudit(
          db,
          req,
          `PROCTOR_${resolvedEventType}`,
          `Exam ${resolvedExamId}: ${resolvedEventType} (severity=${normalized.severity}, conf=${normalized.confidence}, weight=${weighted.effectiveWeight})`,
          studentId
        );
        emitExamSecuritySignal(req, {
          alertType: `PROCTOR_${resolvedEventType}`,
          severity: normalized.severity === 'CRITICAL' ? 'high' : 'medium',
          threatScore: normalized.severity === 'CRITICAL' ? 65 : 45,
          description: `Client proctoring signal (review-only): ${resolvedEventType} on exam ${resolvedExamId} (weight=${weighted.effectiveWeight}, reason=${weighted.reason}).`,
          metadata: {
            examId: resolvedExamId,
            studentId,
            evidenceTrust: 'client_reported_signal',
            effectiveWeight: weighted.effectiveWeight,
            autoDisqualified: false
          }
        });
      }
    }

    return res.json({
      success: true,
      logged: true,
      eventType: resolvedEventType,
      warningText,
      normalized,
      timestamp: normalized.timestamp
    });
  } catch (err) {
    console.error('[Proctoring Routes] Event recording error:', err);
    return res.status(500).json({ success: false, error: 'Failed to process proctoring event.' });
  }
};

router.post('/event', proctoringEventNonceValidator, recordEventHandler);
router.post('/events', proctoringEventNonceValidator, recordEventHandler);
router.post('/log-incident', proctoringEventNonceValidator, recordEventHandler);

/**
 * GET /api/proctoring/report/:examId
 * Fetch full chronological proctoring report, category breakdown, timeline & AI summary
 */
router.get('/report/:examId', async (req, res) => {
  const db = requireProctoringDb(req, res);
  if (!db) return;
  try {
    const requesterRole = req.role || req.user?.role;
    const isAdmin = isAdminRole(requesterRole);
    const studentId = (isAdmin && req.query.studentId) ? req.query.studentId : req.user?.id;
    const examId = String(req.params.examId || '').trim();

    if (!studentId || !examId || !UUID_RE.test(examId)) {
      return res.status(400).json({ success: false, error: 'studentId and valid examId are required.' });
    }
    if (!isAdmin && req.user?.tokenType === 'exam_session' && req.user?.examId && String(req.user.examId).trim() !== String(examId).trim()) {
      return res.status(403).json({
        success: false,
        code: 'EXAM_TOKEN_BINDING_MISMATCH',
        error: 'Exam session token is not authorized for this specific examination report.'
      });
    }
    const candidateIds = await resolveAllStudentIds(db, studentId);
    if (!isAdmin && !(await verifyStudentExamAccess(db, studentId, examId, candidateIds))) {
      return res.status(403).json({ success: false, error: 'Access denied for this examination.' });
    }

    const uuidIds = candidateIds.filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));

    // 1. Fetch minimal safe exam details, student details, proctoring events, and terminal proctor locks
    const [examRes, studentRes, eventsRes, locksRes] = await Promise.all([
      db.from('exams').select('id, title, subject, duration_minutes').eq('id', examId).maybeSingle(),
      uuidIds.length > 0
        ? db.from('students').select('id, full_name, application_id, roll_no').in('id', uuidIds).limit(1).maybeSingle()
        : Promise.resolve({ data: null }),
      db.from('proctoring_events')
        .select('id, event_type, severity, confidence, duration_seconds, technical_or_behavioral, metadata, occurred_at, review_status, admin_notes, reviewed_at')
        .in('student_id', candidateIds)
        .eq('exam_id', examId)
        .order('occurred_at', { ascending: true })
        .limit(1000),
      db.from('proctor_locks')
        .select('id, violation_type, status, admin_notes, reason, snapshot_url, created_at')
        .in('student_id', candidateIds)
        .eq('exam_id', examId)
        .order('created_at', { ascending: true })
        .limit(200)
    ]);

    const exam = examRes.data || { id: examId, title: 'Exam' };
    const rawStudent = studentRes.data || { id: studentId, full_name: 'Candidate' };
    let decodedName = rawStudent.full_name || 'Candidate';
    if (typeof decodedName === 'string' && /^v\d+:/.test(decodedName)) {
      const sid = rawStudent.id || studentId || '';
      try {
        decodedName = decryptData(decodedName, 'student', sid ? { aad: `students:full_name:${String(sid).trim()}` } : {}) || 'Candidate';
      } catch (_) {
        decodedName = 'Candidate';
      }
    }
    const student = {
      ...rawStudent,
      full_name: decodedName
    };
    const rawEvents = eventsRes.data || [];
    const rawLocks = (locksRes.data || []).map(l => ({
      id: l.id,
      event_type: l.violation_type || 'PROCTOR_LOCK',
      severity: 'CRITICAL',
      confidence: 1.0,
      technical_or_behavioral: 'behavioral',
      timestamp: l.created_at,
      review_status: l.status || 'REVIEW_REQUIRED',
      admin_notes: l.admin_notes || l.reason || null,
      metadata: {
        snapshot_url: l.snapshot_url || null,
        lock_reason: l.reason || null
      }
    }));

    const combinedEvents = [...rawEvents, ...rawLocks];
    const report = proctoringService.generatePostExamReport(combinedEvents, exam, student);

    return res.json({
      success: true,
      report
    });
  } catch (err) {
    console.error('[Proctoring Routes] Report generation error:', err);
    return res.status(500).json({ success: false, error: 'Failed to generate proctoring report.' });
  }
});

/**
 * POST /api/proctoring/review
 * Administrator reviews a proctoring incident / event (Mark CLEARED or FLAGGED)
 */
router.post('/review', async (req, res) => {
  const db = requireProctoringDb(req, res);
  if (!db) return;
  try {
    const requesterRole = req.role || req.user?.role;
    const isAdmin = isAdminRole(requesterRole);
    if (!isAdmin) {
      return res.status(403).json({ success: false, error: 'Access Denied: Administrative privileges required to review proctoring incidents.' });
    }

    const { eventId, status, adminNotes } = req.body || {};
    const reviewerId = req.user?.id;
    if (!reviewerId) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Authenticated administrative identity required.' });
    }

    if (!eventId || !status) {
      return res.status(400).json({ success: false, error: 'eventId and status (approved/rejected/dismissed/reviewed) are required.' });
    }
    if (!UUID_RE.test(String(eventId).trim())) {
      return res.status(400).json({ success: false, error: 'Invalid eventId format.' });
    }
    const normalizedStatus = String(status).toLowerCase();
    if (!['approved', 'rejected', 'dismissed', 'reviewed'].includes(normalizedStatus)) {
      return res.status(400).json({ success: false, error: 'Invalid review status.' });
    }

    const reviewedAt = new Date().toISOString();
    const [eventUpdate, lockUpdate] = await Promise.allSettled([
      db
        .from('proctoring_events')
        .update({
          review_status: normalizedStatus,
          admin_notes: adminNotes || null,
          reviewed_at: reviewedAt
        })
        .eq('id', eventId)
        .select('id'),
      db
        .from('proctor_locks')
        .update({
          status: normalizedStatus,
          admin_notes: adminNotes || null,
          updated_at: reviewedAt
        })
        .eq('id', eventId)
        .select('id')
    ]);

    const eventUpdated =
      eventUpdate.status === 'fulfilled' &&
      !eventUpdate.value.error &&
      Array.isArray(eventUpdate.value.data) &&
      eventUpdate.value.data.length > 0;
    const lockUpdated =
      lockUpdate.status === 'fulfilled' &&
      !lockUpdate.value.error &&
      Array.isArray(lockUpdate.value.data) &&
      lockUpdate.value.data.length > 0;

    if (!eventUpdated && !lockUpdated) {
      const eventErr = eventUpdate.status === 'rejected' ? eventUpdate.reason?.message : eventUpdate.value?.error?.message;
      const lockErr = lockUpdate.status === 'rejected' ? lockUpdate.reason?.message : lockUpdate.value?.error?.message;
      if (eventErr && lockErr) {
        return res.status(500).json({
          success: false,
          error: 'Failed to persist proctoring review update to database.'
        });
      }
      return res.status(404).json({
        success: false,
        error: 'Proctoring event or lock record not found for the specified eventId.'
      });
    }

    enqueueSignedAudit(
      db,
      req,
      'PROCTORING_INCIDENT_REVIEWED',
      `Reviewer ${reviewerId} marked event ${eventId} as ${normalizedStatus}`,
      reviewerId
    );

    return res.json({
      success: true,
      eventId,
      status: normalizedStatus,
      updatedTargets: {
        proctoringEvent: eventUpdated,
        proctorLock: lockUpdated
      },
      reviewerId,
      reviewedAt
    });
  } catch (err) {
    console.error('[Proctoring Routes] Review error:', err);
    return res.status(500).json({ success: false, error: 'Failed to submit review.' });
  }
});

router.get('/summary/:examId', async (req, res) => {
  const db = requireProctoringDb(req, res);
  if (!db) return;
  try {
    const requesterRole = req.role || req.user?.role;
    const isAdmin = isAdminRole(requesterRole);
    const studentId = (isAdmin && req.query.studentId) ? req.query.studentId : req.user?.id;
    const examId = String(req.params.examId || '').trim();
    if (!UUID_RE.test(examId)) {
      return res.status(400).json({ success: false, error: 'Invalid examId format.' });
    }

    if (!studentId) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Missing student identifier.' });
    }
    if (!isAdmin && req.user?.tokenType === 'exam_session' && req.user?.examId && String(req.user.examId).trim() !== String(examId).trim()) {
      return res.status(403).json({
        success: false,
        code: 'EXAM_TOKEN_BINDING_MISMATCH',
        error: 'Exam session token is not authorized for this specific examination summary.'
      });
    }
    const candidateIds = await resolveAllStudentIds(db, studentId);
    if (!isAdmin && !(await verifyStudentExamAccess(db, studentId, examId, candidateIds))) {
      return res.status(403).json({ success: false, error: 'Access denied for this examination.' });
    }

    const { data: events } = await db
      .from('proctoring_events')
      .select('id, event_type, severity, confidence, duration_seconds, technical_or_behavioral, occurred_at')
      .in('student_id', candidateIds)
      .eq('exam_id', examId)
      .limit(1000);

    const risk = proctoringService.calculateRiskScore(events || []);

    return res.json({
      success: true,
      examId,
      summary: {
        riskScore: risk.riskScore,
        riskLevel: risk.riskLevel,
        totalEvents: risk.totalEvents,
        categories: risk.categories,
        status: risk.riskScore >= 50 ? 'REVIEW_REQUIRED' : 'NOMINAL'
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to summarize exam proctoring data.' });
  }
});

export function computeReviewScoreFromEvents(events = []) {
  let total = 0;
  for (const ev of events) {
    const meta = ev.metadata || {};
    const status = String(ev.review_status || meta.review_status || 'PENDING_HUMAN_REVIEW').toUpperCase();
    if (status === 'CLEARED_FALSE_POSITIVE' || status === 'DISMISSED' || status === 'APPROVED') continue;
    const rawWeight = typeof ev.effective_weight === 'number'
      ? ev.effective_weight
      : (typeof meta.effective_weight === 'number'
        ? meta.effective_weight
        : (String(ev.severity || '').toLowerCase() === 'critical' ? 15 : String(ev.severity || '').toLowerCase() === 'high' ? 8 : 4));
    total += Math.max(0, Number(rawWeight) || 0);
  }
  return Math.min(100, total);
}

/**
 * GET /api/proctoring/review/:submissionId
 * Admin human-in-the-loop review feed for a specific submission, returning raw proctoring
 * events (client-reported and server-observed), evidence URLs, accommodations, and recalculated score.
 */
router.get('/review/:submissionId', async (req, res) => {
  const db = requireProctoringDb(req, res);
  if (!db) return;
  try {
    if (!isAdminRole(req.role || req.user?.role)) {
      return res.status(403).json({ success: false, error: 'Administrative privileges required.' });
    }
    const { submissionId } = req.params;
    if (!UUID_RE.test(String(submissionId || '').trim())) {
      return res.status(400).json({ success: false, error: 'Invalid submissionId format.' });
    }
    const { data: sub, error: subErr } = await db
      .from('exam_results')
      .select('id, student_id, exam_id, marks_adjustments, started_at, submitted_at, status')
      .eq('id', submissionId)
      .maybeSingle();

    if (subErr || !sub) {
      return res.status(404).json({ success: false, error: 'Submission not found.' });
    }

    const candidateIds = await resolveAllStudentIds(db, sub.student_id);
    const { data: rawEvents, error: evErr } = await db
      .from('proctoring_events')
      .select('*')
      .in('student_id', candidateIds)
      .eq('exam_id', sub.exam_id)
      .order('occurred_at', { ascending: false })
      .limit(500);

    if (evErr) {
      return res.status(500).json({ success: false, error: 'Failed to load proctoring review events.' });
    }

    const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
    const events = await Promise.all((rawEvents || []).map(async (ev) => {
      const meta = ev.metadata || {};
      const reviewStatus = String(ev.review_status || meta.review_status || 'PENDING_HUMAN_REVIEW').toUpperCase();
      const evidenceTrust = String(ev.evidence_trust || meta.evidence_trust || 'client_reported_signal');
      const effectiveWeight = typeof ev.effective_weight === 'number'
        ? ev.effective_weight
        : (typeof meta.effective_weight === 'number'
          ? meta.effective_weight
          : (String(ev.severity || '').toLowerCase() === 'critical' ? 15 : String(ev.severity || '').toLowerCase() === 'high' ? 8 : 4));
      const rawSnapUrl = meta.snapshotUrl || meta.snapshot_url || meta.imageUrl || null;
      const snapshotUrl = rawSnapUrl
        ? await resolvePrivateMediaUrl(rawSnapUrl, {
            cloudinaryClient: cloudinary,
            supabaseAdmin: db,
            cloudName,
            ttlSeconds: 1800,
            onlyPrivateCloudinary: true
          }).catch(() => rawSnapUrl)
        : null;
      return {
        id: ev.id,
        eventType: ev.event_type,
        severity: ev.severity,
        confidence: ev.confidence,
        durationSeconds: ev.duration_seconds || 0,
        occurredAt: ev.occurred_at || ev.created_at,
        reviewStatus,
        evidenceTrust,
        effectiveWeight,
        adminNotes: ev.admin_notes || meta.admin_notes || '',
        reviewedAt: ev.reviewed_at || meta.reviewed_at || null,
        snapshotUrl,
        detail: meta.detail || meta.reason || meta.message || '',
        weightingReason: meta.weighting_reason || 'nominal'
      };
    }));

    const calculatedRiskScore = computeReviewScoreFromEvents(rawEvents || []);
    const accommodations = normalizeAccommodations(sub.marks_adjustments?.accommodations || {});
    const serverBehavioralSignals = Array.isArray(sub.marks_adjustments?.server_behavioral_signals)
      ? sub.marks_adjustments.server_behavioral_signals
      : [];

    return res.json({
      success: true,
      submissionId: sub.id,
      examId: sub.exam_id,
      studentId: sub.student_id,
      autoDisqualificationEnabled: false,
      reviewRiskScore: calculatedRiskScore,
      accommodations,
      serverBehavioralSignals,
      events
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to load proctoring review queue.' });
  }
});

/**
 * PATCH /api/proctoring/events/:eventId/review
 * Human invigilator marks a proctoring signal as CLEARED_FALSE_POSITIVE, CONFIRMED_FLAGGED,
 * or PENDING_HUMAN_REVIEW, recalculating the submission's review score and writing an audit log.
 */
router.patch('/events/:eventId/review', async (req, res) => {
  const db = requireProctoringDb(req, res);
  if (!db) return;
  try {
    if (!isAdminRole(req.role || req.user?.role)) {
      return res.status(403).json({ success: false, error: 'Administrative privileges required.' });
    }
    const { eventId } = req.params;
    if (!UUID_RE.test(String(eventId || '').trim())) {
      return res.status(400).json({ success: false, error: 'Invalid eventId format.' });
    }
    const { reviewStatus, reviewerNote = '', submissionId = null } = req.body || {};
    const normalized = String(reviewStatus || '').trim().toUpperCase();
    const allowed = ['CLEARED_FALSE_POSITIVE', 'CONFIRMED_FLAGGED', 'PENDING_HUMAN_REVIEW'];
    if (!allowed.includes(normalized)) {
      return res.status(400).json({ success: false, error: `reviewStatus must be one of: ${allowed.join(', ')}` });
    }

    const { data: ev, error: fetchErr } = await db
      .from('proctoring_events')
      .select('*')
      .eq('id', eventId)
      .maybeSingle();

    if (fetchErr || !ev) {
      return res.status(404).json({ success: false, error: 'Proctoring event not found.' });
    }

    const reviewedAt = new Date().toISOString();
    const safeNote = String(reviewerNote || '').trim().slice(0, 500);
    const updatedMeta = {
      ...(ev.metadata || {}),
      review_status: normalized,
      admin_notes: safeNote,
      reviewer_id: req.user?.id || 'admin',
      reviewed_at: reviewedAt
    };

    // Update metadata always (works across both pre-40 and post-40 schemas), plus top-level columns if present
    let updateErr = null;
    const fullUpdate = await db
      .from('proctoring_events')
      .update({
        review_status: normalized,
        reviewer_id: req.user?.id || 'admin',
        admin_notes: safeNote,
        reviewed_at: reviewedAt,
        metadata: updatedMeta
      })
      .eq('id', eventId);

    if (fullUpdate.error) {
      const fallbackUpdate = await db
        .from('proctoring_events')
        .update({ metadata: updatedMeta })
        .eq('id', eventId);
      updateErr = fallbackUpdate.error;
    }

    if (updateErr) {
      return res.status(500).json({ success: false, error: 'Failed to update proctoring event disposition.' });
    }

    // Recalculate submission risk score excluding cleared false positives
    const candidateIds = await resolveAllStudentIds(db, ev.student_id);
    const { data: allEvents } = await db
      .from('proctoring_events')
      .select('*')
      .in('student_id', candidateIds)
      .eq('exam_id', ev.exam_id)
      .limit(500);

    const recalculatedScore = computeReviewScoreFromEvents(allEvents || []);

    const targetId = submissionId && UUID_RE.test(String(submissionId).trim()) ? String(submissionId).trim() : null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const targetQuery = targetId
        ? db.from('exam_results').select('id, marks_adjustments').eq('id', targetId).limit(1)
        : db.from('exam_results').select('id, marks_adjustments').in('student_id', candidateIds).eq('exam_id', ev.exam_id).order('created_at', { ascending: false }).limit(1);

      const { data: subRows } = await targetQuery;
      if (!subRows || !subRows[0]) break;
      const curAdj = subRows[0].marks_adjustments || {};
      const hasRiskVersion = curAdj.risk_version !== undefined && curAdj.risk_version !== null;
      const expectedVersion = hasRiskVersion && Number.isFinite(Number(curAdj.risk_version))
        ? Number(curAdj.risk_version)
        : 0;
      const nextAdj = {
        ...curAdj,
        ai_risk_score: recalculatedScore,
        risk_version: expectedVersion + 1,
        last_human_review_at: reviewedAt,
        last_human_reviewer: req.user?.id || 'admin'
      };
      let updQ = db.from('exam_results').update({ marks_adjustments: nextAdj }).eq('id', subRows[0].id);
      updQ = hasRiskVersion
        ? updQ.eq('marks_adjustments->>risk_version', String(expectedVersion))
        : updQ.is('marks_adjustments->>risk_version', null);
      const { data: updatedRows, error: revUpdErr } = await updQ.select('id');
      if (revUpdErr) {
        return res.status(500).json({ success: false, error: 'Failed to persist recalculated risk score.' });
      }
      if (!Array.isArray(updatedRows) || updatedRows.length > 0) {
        break;
      }
      if (attempt === 2) {
        return res.status(409).json({ success: false, code: 'CONCURRENT_RISK_UPDATE', error: 'Risk score updated concurrently; please retry.' });
      }
    }

    enqueueSignedAudit(
      db,
      req,
      'PROCTORING_EVENT_REVIEWED',
      `Event ${eventId} (exam=${ev.exam_id}, student=${ev.student_id}) marked ${normalized}; recalculatedRiskScore=${recalculatedScore}`,
      req.user?.id || 'admin'
    );

    return res.json({
      success: true,
      eventId,
      reviewStatus: normalized,
      reviewerNote: safeNote,
      reviewedAt,
      recalculatedRiskScore: recalculatedScore
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to record human review disposition.' });
  }
});

/**
 * PATCH /api/proctoring/accommodations/:examId/:studentId
 * Admin sets accessibility/fairness accommodations (extra time, screen reader, webcam exemption, etc.).
 */
router.patch('/accommodations/:examId/:studentId', async (req, res) => {
  const db = requireProctoringDb(req, res);
  if (!db) return;
  try {
    if (!isAdminRole(req.role || req.user?.role)) {
      return res.status(403).json({ success: false, error: 'Administrative privileges required.' });
    }
    const { examId, studentId } = req.params;
    if (!UUID_RE.test(String(examId || '').trim())) {
      return res.status(400).json({ success: false, error: 'Invalid examId format.' });
    }
    const normalizedAcc = normalizeAccommodations(req.body || {});
    const candidateIds = await resolveAllStudentIds(db, studentId);

    for (let attempt = 0; attempt < 3; attempt++) {
      const { data: rows } = await db
        .from('exam_results')
        .select('id, marks_adjustments')
        .in('student_id', candidateIds)
        .eq('exam_id', examId)
        .order('created_at', { ascending: false })
        .limit(1);

      if (!rows?.[0]) break;
      const curAdj = rows[0].marks_adjustments || {};
      const hasRiskVersion = curAdj.risk_version !== undefined && curAdj.risk_version !== null;
      const expectedVersion = hasRiskVersion && Number.isFinite(Number(curAdj.risk_version))
        ? Number(curAdj.risk_version)
        : 0;
      const nextAdj = {
        ...curAdj,
        risk_version: expectedVersion + 1,
        accommodations: normalizedAcc
      };
      let accQ = db.from('exam_results').update({ marks_adjustments: nextAdj }).eq('id', rows[0].id);
      accQ = hasRiskVersion
        ? accQ.eq('marks_adjustments->>risk_version', String(expectedVersion))
        : accQ.is('marks_adjustments->>risk_version', null);
      const { data: updatedAccRows, error: accUpdErr } = await accQ.select('id');
      if (accUpdErr) {
        return res.status(500).json({ success: false, error: 'Failed to persist candidate accommodations.' });
      }
      if (!Array.isArray(updatedAccRows) || updatedAccRows.length > 0) {
        break;
      }
      if (attempt === 2) {
        return res.status(409).json({ success: false, code: 'CONCURRENT_RISK_UPDATE', error: 'Accommodations updated concurrently; please retry.' });
      }
    }

    telemetryLivenessMonitor.setAccommodations({
      studentId,
      examId,
      accommodations: normalizedAcc
    });

    enqueueSignedAudit(
      db,
      req,
      'CANDIDATE_ACCOMMODATIONS_UPDATED',
      `Updated accommodations for student ${studentId} on exam ${examId}: extraTime=${normalizedAcc.extraTimeMultiplier}x, webcamExempt=${normalizedAcc.webcamExempt}, screenReader=${normalizedAcc.screenReader}`,
      req.user?.id || 'admin'
    );

    return res.json({ success: true, examId, studentId, accommodations: normalizedAcc });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to save candidate accommodations.' });
  }
});

/**
 * GET /api/proctoring/collusion-report/:examId
 * Server-side post-exam shared-wrong-answer collusion lead report (strictly for human review).
 */
router.get('/collusion-report/:examId', async (req, res) => {
  const db = requireProctoringDb(req, res);
  if (!db) return;
  try {
    if (!isAdminRole(req.role || req.user?.role)) {
      return res.status(403).json({ success: false, error: 'Administrative privileges required.' });
    }
    const { examId } = req.params;
    if (!UUID_RE.test(String(examId || '').trim())) {
      return res.status(400).json({ success: false, error: 'Invalid examId format.' });
    }
    const [{ data: questions }, { data: submissions }] = await Promise.all([
      db.from('questions').select('id, correct_answer').eq('exam_id', examId).limit(5000),
      db.from('exam_results')
        .select('id, student_id, answers, submitted_at')
        .eq('exam_id', examId)
        .in('status', ['submitted', 'completed', 'reviewed', 'published'])
        .limit(5000)
    ]);

    const answerKeyByQuestionId = {};
    for (const q of (questions || [])) {
      answerKeyByQuestionId[q.id] = q.correct_answer;
    }

    const pairs = detectPostExamCollusionPairs(
      (submissions || []).map((s) => ({
        id: s.id,
        student_id: s.student_id,
        submitted_at: s.submitted_at,
        responses: s.answers || {}
      })),
      { answerKeyByQuestionId }
    );

    enqueueSignedAudit(
      db,
      req,
      'COLLUSION_REPORT_VIEWED',
      `Generated post-exam wrong-answer collusion report for exam ${examId} (${(submissions || []).length} submissions analyzed, ${pairs.length} pairs flagged for human review)`,
      req.user?.id || 'admin'
    );

    return res.json({
      success: true,
      examId,
      submissionsAnalyzed: (submissions || []).length,
      flaggedPairs: pairs,
      trustModelNotice: 'Shared wrong-answer clusters are statistical review leads only and never constitute standalone proof or automatic disqualification.'
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to compute post-exam collusion report.' });
  }
});

/**
 * POST /api/proctoring/purge-expired
 * Super-admin retention cleanup deleting raw proctoring_events older than retention TTL.
 */
router.post('/purge-expired', async (req, res) => {
  const db = requireProctoringDb(req, res);
  if (!db) return;
  try {
    const role = String(req.role || req.user?.role || '').toLowerCase();
    if (role !== 'super_admin' && role !== 'superadmin') {
      return res.status(403).json({ success: false, error: 'Super-admin privileges required to purge expired evidence.' });
    }
    const retentionDays = Math.max(1, Number(req.body?.retentionDays || process.env.PROCTORING_EVIDENCE_RETENTION_DAYS) || 30);
    const result = await purgeExpiredProctoringEvidence({
      db,
      retentionDays,
      cloudinaryClient: cloudinary
    });

    const { purgedCount, cutoffIso, counts, mediaDeletedCount } = result;
    enqueueSignedAudit(
      db,
      req,
      'PROCTORING_EVIDENCE_RETENTION_PURGE',
      `Purged ${purgedCount} expired proctoring records (events=${counts.events}, evidence=${counts.evidence}, snapshots=${counts.snapshots}, faceSnapshots=${counts.faceSnapshots}, mediaDeleted=${mediaDeletedCount}) older than ${retentionDays} days (cutoff=${cutoffIso})`,
      req.user?.id || 'super_admin'
    );
    emitExamSecuritySignal(req, {
      alertType: 'EVIDENCE_RETENTION_PURGE',
      severity: 'low',
      threatScore: 10,
      description: `Super-admin purged ${purgedCount} expired proctoring records and ${mediaDeletedCount} backing media objects older than ${retentionDays} days.`,
      metadata: { retentionDays, cutoffIso, purgedCount, counts, mediaDeletedCount }
    });

    return res.json({
      success: true,
      retentionDays,
      cutoffIso,
      purgedCount,
      counts,
      mediaDeletedCount
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to execute evidence retention purge.' });
  }
});

/**
 * Verifies a LiveKit server-to-server webhook Authorization JWT (HS256 signed with LIVEKIT_API_SECRET
 * plus sha256 payload digest claim and single-use replay protection).
 */
export function verifyLiveKitWebhookJwt(
  authHeader,
  rawBodyBuffer,
  apiSecret,
  { checkReplay = true, nowMs = Date.now(), expectedIssuer } = {}
) {
  if (!authHeader || !apiSecret) return { valid: false, reason: 'missing_header_or_secret' };
  const token = String(authHeader).replace(/^Bearer\s+/i, '').trim();
  const parts = token.split('.');
  if (parts.length !== 3) return { valid: false, reason: 'malformed_jwt' };
  const [headerB64, payloadB64, sigB64] = parts;

  let header;
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
  } catch (_) {
    return { valid: false, reason: 'invalid_header_json' };
  }
  if (!header || header.alg !== 'HS256') {
    return { valid: false, reason: 'unsupported_alg' };
  }

  const expectedSig = crypto
    .createHmac('sha256', apiSecret)
    .update(`${headerB64}.${payloadB64}`)
    .digest('base64url');
  const providedBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return { valid: false, reason: 'invalid_signature' };
  }

  let claims;
  try {
    claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch (_) {
    return { valid: false, reason: 'invalid_payload_json' };
  }

  const expectedIss = String(expectedIssuer ?? process.env.LIVEKIT_API_KEY ?? '').trim();
  if (expectedIss && String(claims?.iss || '').trim() !== expectedIss) {
    return { valid: false, reason: 'invalid_issuer' };
  }

  const nowSec = Math.floor(nowMs / 1000);
  const expNum = Number(claims?.exp);
  if (claims?.exp === undefined || claims?.exp === null || !Number.isFinite(expNum) || expNum <= 0) {
    return { valid: false, reason: 'missing_exp' };
  }
  if (nowSec > expNum + 30) {
    return { valid: false, reason: 'expired_token' };
  }

  if (rawBodyBuffer) {
    if (!claims.sha256) {
      return { valid: false, reason: 'missing_body_hash' };
    }
    const bodyHashB64 = crypto.createHash('sha256').update(rawBodyBuffer).digest('base64');
    const a = Buffer.from(String(claims.sha256), 'utf8');
    const b = Buffer.from(bodyHashB64, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { valid: false, reason: 'body_hash_mismatch' };
    }
  }

  if (checkReplay) {
    const replayKey = claims.jti
      ? `jti:${claims.jti}`
      : `sig:${claims.sha256 || ''}:${claims.iat || ''}:${sigB64}`;
    if (!consumeWebhookReplayKeyOnce(replayKey, nowMs)) {
      return { valid: false, reason: 'webhook_replay_detected' };
    }
  }

  return { valid: true, claims };
}

export function createLiveKitWebhookHandler() {
  return async (req, res) => {
    const apiSecret = process.env.LIVEKIT_API_SECRET || '';
    if (!apiSecret) {
      return res.status(503).json({ success: false, error: 'LIVEKIT_API_SECRET not configured.' });
    }
    const rawBody = Buffer.isBuffer(req.rawBodyBuffer)
      ? req.rawBodyBuffer
      : (Buffer.isBuffer(req.body) ? req.body : null);
    if (!rawBody || rawBody.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Raw request body buffer is required for LiveKit webhook verification.'
      });
    }
    const verified = verifyLiveKitWebhookJwt(req.headers.authorization || '', rawBody, apiSecret);
    if (!verified.valid) {
      const isReplay = verified.reason === 'webhook_replay_detected';
      telemetryReplayGuard.recordWebhookResult({ accepted: false, replay: isReplay });
      emitExamSecuritySignal(req, {
        alertType: isReplay ? 'LIVEKIT_WEBHOOK_REPLAY_BLOCKED' : 'LIVEKIT_WEBHOOK_REJECTED',
        severity: 'high',
        threatScore: isReplay ? 80 : 70,
        description: `Rejected LiveKit webhook request: ${verified.reason}`,
        metadata: { reason: verified.reason }
      });
      const db = getDb(req);
      enqueueSignedAudit(db, req, isReplay ? 'LIVEKIT_WEBHOOK_REPLAY' : 'LIVEKIT_WEBHOOK_REJECTED', `LiveKit webhook rejected (${verified.reason})`);
      return res.status(401).json({ success: false, error: 'Invalid LiveKit webhook signature.', reason: verified.reason });
    }

    if (isRedisConfigured()) {
      const authHeader = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
      const claims = verified.claims || {};
      const replayKey = claims.jti ? `jti:${claims.jti}` : `tok:${crypto.createHash('sha256').update(authHeader).digest('hex')}`;
      const { acquireDistributedLeaseStatus } = await import('../../../services/distributedStore.js');
      const lease = await acquireDistributedLeaseStatus(`livekit_wh:${replayKey}`, 600);
      if (lease.reason === 'redis_unavailable' && process.env.NODE_ENV === 'production') {
        return res.status(503).json({
          success: false,
          error: 'Distributed replay verification store unavailable.'
        });
      }
      if (!lease.acquired && lease.reason === 'already_held') {
        telemetryReplayGuard.recordWebhookResult({ accepted: false, replay: true });
        emitExamSecuritySignal(req, {
          alertType: 'LIVEKIT_WEBHOOK_REPLAY_BLOCKED',
          severity: 'high',
          threatScore: 80,
          description: 'Rejected distributed LiveKit webhook replay.',
          metadata: { reason: 'distributed_webhook_replay' }
        });
        const db = getDb(req);
        enqueueSignedAudit(db, req, 'LIVEKIT_WEBHOOK_REPLAY', 'LiveKit webhook rejected (distributed_webhook_replay)');
        return res.status(401).json({ success: false, error: 'Invalid LiveKit webhook signature.', reason: 'webhook_replay_detected' });
      }
    }

    telemetryReplayGuard.recordWebhookResult({ accepted: true, replay: false });

    let event;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch (_) {
      return res.status(400).json({ success: false, error: 'Malformed webhook JSON payload.' });
    }

    const eventName = String(event?.event || '').toLowerCase();
    if (!['participant_left', 'track_unpublished'].includes(eventName)) {
      return res.json({ success: true, ignored: true, event: eventName });
    }

    const roomName = String(event?.room?.name || '');
    const participantIdentity = String(event?.participant?.identity || '');
    // Expected room format: exam_<examId> or proctor_<examId>
    const examMatch = roomName.match(/^(?:exam|proctor)[_-](.+)$/i);
    const examId = examMatch ? examMatch[1].trim() : roomName.trim();
    const colonIdentityMatch = participantIdentity.match(/^student:([^:]+)(?::session:([^:]+))?$/i);
    const legacyIdentityMatch = participantIdentity.match(/^student[_-](.+)$/i);
    const studentId = (colonIdentityMatch ? colonIdentityMatch[1] : (legacyIdentityMatch ? legacyIdentityMatch[1] : '')).trim();
    const sessionId = colonIdentityMatch?.[2] ? colonIdentityMatch[2].trim() : null;

    if (!examId || !studentId || participantIdentity.toLowerCase().startsWith('admin')) {
      return res.json({ success: true, ignored: true, reason: 'non_candidate_participant' });
    }
    if (!UUID_RE.test(studentId) || !UUID_RE.test(examId)) {
      console.warn(`[LiveKit Webhook] Ignoring event with malformed UUID identity/room (event=${eventName})`);
      return res.json({ success: true, ignored: true, reason: 'invalid_uuid_identity' });
    }

    const db = getDb(req);
    if (!db || db.isStub) {
      return res.status(503).json({ success: false, error: 'Database unavailable.' });
    }

    const trackType = String(event?.track?.type || '').toUpperCase();
    const mappedType = eventName === 'participant_left'
      ? 'MEDIA_SERVER_PARTICIPANT_LEFT'
      : (trackType === 'VIDEO' ? 'MEDIA_SERVER_CAMERA_UNPUBLISHED' : 'MEDIA_SERVER_TRACK_UNPUBLISHED');

    const retentionDays = Math.max(1, Number(process.env.PROCTORING_EVIDENCE_RETENTION_DAYS) || 30);
    const retentionExpiresAt = new Date(Date.now() + retentionDays * 86400 * 1000).toISOString();

    const { error: insertErr } = await db.from('proctoring_events').insert([{
      student_id: studentId,
      exam_id: examId,
      event_type: mappedType,
      severity: 'high',
      confidence: 1.0,
      duration_seconds: 0,
      technical_or_behavioral: 'behavioral',
      metadata: {
        room: roomName,
        participant_identity: participantIdentity,
        session_id: sessionId,
        track_type: trackType || null,
        evidence_trust: 'server_observed_media_event',
        review_status: 'PENDING_HUMAN_REVIEW',
        effective_weight: 12,
        retention_expires_at: retentionExpiresAt,
        auto_disqualified: false,
        detail: `LiveKit media server observed ${eventName} (${trackType || 'session'}) for ${participantIdentity}.`
      },
      occurred_at: new Date().toISOString()
    }]);

    if (insertErr) {
      console.error('[LiveKit Webhook] Failed to persist proctoring_events row:', insertErr.message || insertErr);
      return res.status(503).json({ success: false, error: 'Failed to persist server-observed proctoring event.' });
    }

    emitExamSecuritySignal(req, {
      alertType: mappedType,
      severity: 'high',
      threatScore: 65,
      description: `LiveKit media server observed ${eventName} (${trackType || 'session'}) for candidate ${studentId} in exam ${examId}.`,
      metadata: { examId, studentId, room: roomName, trackType, evidenceTrust: 'server_observed_media_event' }
    });
    enqueueSignedAudit(db, req, mappedType, `LiveKit observed ${eventName} (${trackType || 'session'}) for student=${studentId} exam=${examId}`, studentId);

    return res.json({ success: true, recorded: mappedType, evidenceTrust: 'server_observed_media_event' });
  };
}

export default router;

