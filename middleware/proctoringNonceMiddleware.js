/**
 * AegisCBT — Server-Side Cryptographic Nonce Generation & Validation Middleware
 * Reusable Express middleware for proctoring telemetry streams (`/events`, `/event`,
 * `/log-incident`, `/heartbeat`, `/session-nonce`) to prevent event replay attacks:
 *
 *  1. Generation (`issueProctoringSessionNonce` / `createProctoringNonceIssuerMiddleware`):
 *     - Mints a 256-bit CSPRNG cryptographic nonce + per-session ephemeral HMAC key
 *       bound strictly to `(studentId, examId, sessionId)`.
 *     - Replicates session state to Upstash Redis (`distributedStore`) when configured
 *       for horizontal multi-pod consistency, while maintaining local L1 validation.
 *     - Exposes non-cacheable `X-Proctoring-Session-Id`, `X-Proctoring-Nonce`, and
 *       `X-Proctoring-Next-Seq` response headers alongside JSON payloads.
 *
 *  2. Validation (`createProctoringNonceValidatorMiddleware`):
 *     - Extracts nonce credentials from request body OR `X-Proctoring-*` headers.
 *     - Enforces constant-time nonce validation, strictly monotonic sequence numbers
 *       (`seq > lastSeq`), atomic distributed single-use sequence leases, optional
 *       per-event `eventNonce` single-use checks, short timestamp drift windows,
 *       and per-session ephemeral HMAC-SHA256 payload signatures.
 *     - Emits every blocked replay, forgery, or missing-nonce bypass attempt directly
 *       to `securityEventQueue` (Executive Console) and `auditLogQueue` (`signed_audit_logs`).
 */

import crypto from 'crypto';
import {
  telemetryReplayGuard,
  computeTelemetryPayloadHash
} from '../services/examIntegrityService.js';
import {
  isRedisConfigured,
  distributedGetJson,
  distributedSetJson,
  acquireDistributedLeaseStatus,
  BoundedTtlCache
} from '../services/distributedStore.js';
import { isAdminRole } from '../services/securityUtils.js';
import { pushSecurityEvent } from '../services/securityEventQueue.js';
import { auditLogQueue } from '../services/auditLogQueue.js';

const SESSION_REDIS_PREFIX = 'proctor_nonce_session';
const SEQ_LEASE_PREFIX = 'proctor_nonce_seq';
const EVENT_NONCE_LEASE_PREFIX = 'proctor_event_nonce';
const LEGACY_SIGNATURE_LEASE_PREFIX = 'proctor_legacy_signature';

// Local single-use eventNonce cache (bounded LRU+TTL) to backstop per-event nonces
const consumedEventNonces = new BoundedTtlCache({
  maxEntries: 50_000,
  defaultTtlMs: 5 * 60 * 1000
});

function getClientIp(req) {
  return String(req?.realIp || req?.ip || req?.socket?.remoteAddress || 'Unknown')
    .replace(/^::ffff:/, '')
    .trim();
}

function getDb(req) {
  return req?.app?.locals?.supabaseAdmin || null;
}

function emitNonceSecurityAlert(req, { alertType, severity = 'high', threatScore = 70, description = '', metadata = {} }) {
  try {
    pushSecurityEvent({
      ip: getClientIp(req),
      alert_type: String(alertType || 'PROCTORING_NONCE_VIOLATION').slice(0, 80),
      attack_category: 'EXAM_INTEGRITY',
      severity,
      threat_score: threatScore,
      description: String(description || '').slice(0, 500),
      endpoint: req?.originalUrl || req?.path || '/api/proctoring',
      method: req?.method || 'POST',
      user_agent: req?.headers?.['user-agent'] || 'Unknown',
      metadata,
      _soarHandled: true // Never auto-ban a shared exam-hall NAT IP on telemetry anomalies
    });
  } catch (_) {}
}

function enqueueNonceAudit(req, eventType, description, userId = null) {
  const db = getDb(req);
  if (!db || db.isStub) return;
  auditLogQueue.enqueue({
    eventType: String(eventType || 'PROCTOR_NONCE_AUDIT').slice(0, 80),
    description: String(description || '').slice(0, 500),
    userId: userId || req?.user?.id || null,
    ip: getClientIp(req),
    userAgent: req?.headers?.['user-agent'] || 'Unknown'
  }, db).catch(() => {});
}

function sessionStoreKey(studentId, examId, sessionId) {
  return `${SESSION_REDIS_PREFIX}:${String(studentId).trim()}:${String(examId).trim()}:${String(sessionId).trim()}`;
}

function verifyLegacyProctoringHmac(signature, studentId, examId, timestamp, eventType, metadata) {
  if (!signature) return false;
  const secret = process.env.APP_HMAC_SECRET || process.env.SUPER_ADMIN_SECRET || process.env.JWT_SECRET;
  if (!secret) return false;
  const expected = crypto.createHmac('sha256', secret)
    .update(`legacy-v1:${studentId}:${examId}:${timestamp}:${computeTelemetryPayloadHash({ eventType, examId, metadata })}`)
    .digest('hex');
  const provided = Buffer.from(String(signature), 'hex');
  const expectedBuffer = Buffer.from(expected, 'hex');
  return provided.length === expectedBuffer.length && crypto.timingSafeEqual(provided, expectedBuffer);
}

function allowLocalReplayFallback() {
  return process.env.NODE_ENV !== 'production' ||
    String(process.env.ALLOW_LOCAL_TELEMETRY_REPLAY_FALLBACK || '').trim().toLowerCase() === 'true';
}

async function consumeSingleUseToken(prefix, rawKey, ttlMs) {
  const digest = crypto.createHash('sha256').update(String(rawKey)).digest('hex');
  const ttlSec = Math.max(10, Math.ceil(ttlMs / 1000));

  if (isRedisConfigured()) {
    try {
      const lease = await acquireDistributedLeaseStatus(`${prefix}:${digest}`, ttlSec);
      if (lease.acquired) {
        consumedEventNonces.set(`${prefix}:${digest}`, true, ttlMs);
        return true;
      }
      if (lease.reason === 'already_held') {
        return false;
      }
    } catch (_) {
      // Fall through only when local replay state is explicitly acceptable.
    }
  }

  if (!allowLocalReplayFallback()) return null;

  const localKey = `${prefix}:${digest}`;
  if (consumedEventNonces.has(localKey)) {
    return false;
  }
  consumedEventNonces.set(localKey, true, ttlMs);
  return true;
}

/**
 * Generates a server-side 256-bit cryptographic session nonce + ephemeral HMAC key,
 * stores it in the replay guard, and replicates to distributed Redis when configured.
 */
export async function issueProctoringSessionNonce({
  studentId,
  examId,
  sessionId = null,
  guard = telemetryReplayGuard,
  nowMs = Date.now()
}) {
  const issued = guard.issueSessionNonce({
    studentId,
    examId,
    sessionId: sessionId || undefined,
    nowMs
  });

  if (isRedisConfigured()) {
    const state = guard.getSessionState({ studentId, examId, sessionId: issued.sessionId });
    if (state) {
      const ttlSec = Math.max(60, Math.ceil((state.expiresAt - nowMs) / 1000));
      let persisted = false;
      try {
        persisted = await distributedSetJson(sessionStoreKey(studentId, examId, issued.sessionId), state, ttlSec);
      } catch (redisErr) {
        console.warn('[ProctoringNonce] Failed to persist session nonce state to Redis:', redisErr?.message || redisErr);
        persisted = false;
      }
      if (!persisted && process.env.NODE_ENV === 'production') {
        const err = new Error('Proctoring session persistence store unavailable.');
        err.status = 503;
        err.code = 'PROCTORING_NONCE_STORE_UNAVAILABLE';
        throw err;
      }
    }
  }

  return issued;
}

/**
 * Express middleware that mints a fresh cryptographic nonce session for the authenticated
 * candidate + exam, attaches it to `req.proctoringNonceSession`, and sets standard
 * non-cacheable `X-Proctoring-*` response headers.
 */
export function createProctoringNonceIssuerMiddleware({ guard = telemetryReplayGuard } = {}) {
  return async function proctoringNonceIssuerMiddleware(req, res, next) {
    try {
      const studentId = req.user?.id;
      const providedExamIds = new Set(
        [req.body?.examId, req.body?.exam_id, req.params?.examId, req.headers?.['x-proctoring-exam-id']]
          .map((v) => String(v || '').trim())
          .filter(Boolean)
      );
      if (providedExamIds.size > 1) {
        return res.status(400).json({
          success: false,
          code: 'CONFLICTING_EXAM_IDS',
          error: 'Conflicting examId values provided across request fields.'
        });
      }
      const examId = Array.from(providedExamIds)[0] || '';
      if (!studentId || !examId) {
        return res.status(400).json({
          success: false,
          code: 'MISSING_NONCE_CONTEXT',
          error: 'examId and authenticated student session are required to issue a cryptographic nonce.'
        });
      }

      const issued = await issueProctoringSessionNonce({
        studentId,
        examId,
        sessionId: req.body?.sessionId || req.headers['x-proctoring-session-id'] || undefined,
        guard
      });

      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('X-Proctoring-Session-Id', issued.sessionId);
      res.setHeader('X-Proctoring-Nonce', issued.nonce);
      res.setHeader('X-Proctoring-Next-Seq', String(issued.nextSeq));

      req.proctoringNonceSession = issued;
      return next();
    } catch (err) {
      const status = (Number.isInteger(err?.status) && err.status >= 400 && err.status < 600) ? err.status : 500;
      return res.status(status).json({
        success: false,
        code: err?.code || 'NONCE_ISSUE_FAILED',
        error: status === 503
          ? (err.message || 'Proctoring nonce persistence store unavailable.')
          : 'Failed to generate cryptographic telemetry nonce.'
      });
    }
  };
}

/**
 * Extracts telemetry nonce fields from either JSON body or `X-Proctoring-*` headers.
 */
function extractTelemetryCredentials(req, streamType) {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const headers = req.headers || {};

  const uniqueExamIds = new Set(
    [body.exam_id, body.examId, req.params?.examId, headers['x-proctoring-exam-id']]
      .map((v) => String(v || '').trim())
      .filter(Boolean)
  );
  const conflictingExamIds = uniqueExamIds.size > 1;
  const examId = conflictingExamIds ? '' : (Array.from(uniqueExamIds)[0] || '');
  const sessionId = String(body.sessionId || headers['x-proctoring-session-id'] || '').trim() || null;
  const nonce = String(body.nonce || headers['x-proctoring-nonce'] || '').trim() || null;
  const rawSeq = body.seq !== undefined ? body.seq : headers['x-proctoring-seq'];
  const seq = rawSeq !== undefined && rawSeq !== '' ? Number(rawSeq) : undefined;
  const rawTimestamp = body.timestamp !== undefined ? body.timestamp : headers['x-proctoring-timestamp'];
  const timestamp = rawTimestamp !== undefined && rawTimestamp !== '' ? Number(rawTimestamp) : Date.now();
  const signature = String(body.signature || headers['x-proctoring-signature'] || '').trim() || null;
  const eventNonce = String(body.eventNonce || headers['x-proctoring-event-nonce'] || '').trim() || null;

  let eventType;
  let metadata;

  if (streamType === 'heartbeat') {
    eventType = 'TELEMETRY_HEARTBEAT';
    metadata = {
      cameraTrackActive: Boolean(body.cameraTrackActive),
      audioTrackActive: Boolean(body.audioTrackActive),
      visibilityState: String(body.visibilityState || 'visible')
    };
  } else {
    const rawEventType = body.eventType || body.type || body.event_type || '';
    eventType = String(rawEventType).trim().toUpperCase();
    metadata = (body.metadata && typeof body.metadata === 'object')
      ? body.metadata
      : ((body.payload && typeof body.payload === 'object') ? body.payload : {});
  }

  return {
    examId,
    conflictingExamIds,
    sessionId,
    nonce,
    seq,
    timestamp,
    signature,
    eventNonce,
    eventType,
    metadata
  };
}

/**
 * Reusable Express validation middleware for proctoring telemetry streams.
 * Prevents replay attacks using server-issued 256-bit nonces, monotonic sequence
 * numbers, short timestamp drift windows, distributed single-use leases, and
 * per-session ephemeral HMAC signatures.
 *
 * Options:
 *  - streamType: 'event' | 'heartbeat'
 *  - guard: TelemetryReplayGuard instance (defaults to singleton `telemetryReplayGuard`)
 *  - allowAdminBypass: allow authenticated admins to post synthetic test events without a nonce
 */
export function createProctoringNonceValidatorMiddleware({
  streamType = 'event',
  guard = telemetryReplayGuard,
  allowAdminBypass = true
} = {}) {
  return async function proctoringNonceValidatorMiddleware(req, res, next) {
    try {
      const studentId = req.user?.id;
      if (!studentId) {
        return res.status(401).json({
          success: false,
          code: 'UNAUTHORIZED_TELEMETRY',
          error: 'Unauthorized: Verified student session required.'
        });
      }

      const creds = extractTelemetryCredentials(req, streamType);
      if (creds.conflictingExamIds) {
        return res.status(400).json({
          success: false,
          code: 'CONFLICTING_EXAM_IDS',
          error: 'Conflicting examId values provided across request fields.'
        });
      }
      if (!creds.examId) {
        return res.status(400).json({
          success: false,
          code: 'MISSING_EXAM_ID',
          error: 'examId is required.'
        });
      }

      if (streamType === 'event') {
        if (!creds.eventType) {
          return res.status(400).json({
            success: false,
            code: 'MISSING_EVENT_TYPE',
            error: 'eventType is required.'
          });
        }
        // Short-circuit nominal FACE_VISIBLE pings before consuming sequence numbers
        if (creds.eventType === 'FACE_VISIBLE') {
          return res.json({ success: true, ignored: true, reason: 'nominal_state' });
        }
      }

      // Enforce exam-bound session JWT scoping
      if (
        req.user?.tokenType === 'exam_session' &&
        req.user?.examId &&
        String(req.user.examId).trim() !== creds.examId
      ) {
        return res.status(403).json({
          success: false,
          code: 'EXAM_TOKEN_BINDING_MISMATCH',
          error: 'Exam session token cannot be used for a different exam.'
        });
      }

      const requesterRole = req.role || req.user?.role || 'student';
      const isAdmin = isAdminRole(requesterRole);
      const requireNonceMode = String(process.env.REQUIRE_TELEMETRY_NONCE || 'true').trim().toLowerCase();
      const allowLegacyV1 = String(process.env.ALLOW_LEGACY_TELEMETRY_V1 || 'false').trim().toLowerCase() === 'true';
      const requireSignatureMode = String(process.env.REQUIRE_TELEMETRY_SIGNATURE || 'false').trim().toLowerCase() === 'true';
      const prefixLabel = streamType === 'heartbeat' ? 'HEARTBEAT' : 'PROCTORING';

      // Primary path: v2 server-issued cryptographic nonce + monotonic sequence
      if (creds.sessionId || creds.nonce || creds.seq !== undefined) {
        // Hydrate from distributed Redis if this request landed on another pod
        if (
          creds.sessionId &&
          !guard.getSessionState({ studentId, examId: creds.examId, sessionId: creds.sessionId }) &&
          isRedisConfigured()
        ) {
          const remoteState = await distributedGetJson(
            sessionStoreKey(studentId, creds.examId, creds.sessionId)
          ).catch(() => null);
          if (remoteState) {
            guard.hydrateSessionState(remoteState);
          }
        }

        // Optional per-event CSPRNG eventNonce single-use replay guard (prevents duplicate packet delivery)
        let eventNonceVerified = false;
        if (creds.eventNonce) {
          if (!/^[a-zA-Z0-9_-]{16,128}$/.test(creds.eventNonce)) {
            guard.metrics.invalidSignaturesRejected += 1;
            emitNonceSecurityAlert(req, {
              alertType: `${prefixLabel}_INVALID_EVENT_NONCE`,
              severity: 'medium',
              threatScore: 55,
              description: `Rejected malformed per-event nonce on exam ${creds.examId}.`,
              metadata: { examId: creds.examId, studentId, streamType }
            });
            return res.status(403).json({
              success: false,
              code: 'INVALID_EVENT_NONCE',
              error: 'Per-event cryptographic nonce format is invalid.'
            });
          }
          const freshEventNonce = await consumeSingleUseToken(
            EVENT_NONCE_LEASE_PREFIX,
            `${studentId}:${creds.examId}:${creds.sessionId || ''}:${creds.eventNonce}`,
            Math.max(120_000, guard.maxDriftMs * 3)
          );
          if (freshEventNonce === null) {
            return res.status(503).json({
              success: false,
              code: 'REPLAY_STORE_UNAVAILABLE',
              error: 'Shared replay protection is unavailable. Telemetry was not accepted.'
            });
          }
          if (!freshEventNonce) {
            guard.metrics.replaysRejected += 1;
            emitNonceSecurityAlert(req, {
              alertType: `${prefixLabel}_EVENT_NONCE_REPLAY`,
              severity: 'high',
              threatScore: 80,
              description: `Blocked replayed per-event cryptographic nonce on exam ${creds.examId} (${creds.eventType}).`,
              metadata: { examId: creds.examId, studentId, streamType, eventType: creds.eventType }
            });
            enqueueNonceAudit(req, `PROCTOR_${prefixLabel}_EVENT_NONCE_REPLAY`, `Exam ${creds.examId}: replayed eventNonce for ${creds.eventType}`, studentId);
            return res.status(403).json({
              success: false,
              code: 'REPLAY_DETECTED',
              error: 'Replay detected: per-event cryptographic nonce was already consumed.'
            });
          }
          eventNonceVerified = true;
        }

        const legacySecret = allowLegacyV1
          ? (process.env.APP_HMAC_SECRET || process.env.SUPER_ADMIN_SECRET || process.env.JWT_SECRET || null)
          : null;

        const replayCheck = guard.verifyAndAdvance({
          studentId,
          examId: creds.examId,
          sessionId: creds.sessionId,
          nonce: creds.nonce,
          seq: creds.seq,
          timestamp: creds.timestamp,
          signature: creds.signature,
          secret: legacySecret,
          eventType: creds.eventType,
          metadata: creds.metadata,
          requireSignature: Boolean(creds.signature) || requireSignatureMode,
          advance: false
        });

        if (!replayCheck.valid) {
          const isHigh = replayCheck.code === 'REPLAY_DETECTED' || replayCheck.code === 'INVALID_SIGNATURE' || replayCheck.code === 'NONCE_MISMATCH';
          emitNonceSecurityAlert(req, {
            alertType: `${prefixLabel}_${replayCheck.code}`,
            severity: isHigh ? 'high' : 'medium',
            threatScore: replayCheck.code === 'REPLAY_DETECTED' ? 80 : 60,
            description: `Blocked ${streamType} telemetry (${creds.eventType}) on exam ${creds.examId}: ${replayCheck.code} (${replayCheck.reason})`,
            metadata: { examId: creds.examId, studentId, streamType, eventType: creds.eventType, code: replayCheck.code }
          });
          enqueueNonceAudit(req, `PROCTOR_${prefixLabel}_${replayCheck.code}`, `Exam ${creds.examId}: rejected ${creds.eventType} (${replayCheck.code})`, studentId);
          return res.status(403).json({
            success: false,
            code: replayCheck.code,
            error: replayCheck.reason
          });
        }

        // Acquire the distributed sequence lease BEFORE mutating local lastSeq so
        // transient 503 REPLAY_STORE_UNAVAILABLE outages never poison client retries.
        const seqFresh = await consumeSingleUseToken(
          SEQ_LEASE_PREFIX,
          `${studentId}:${creds.examId}:${creds.sessionId}:${replayCheck.acceptedSeq}`,
          guard.sessionTtlMs
        );
        if (seqFresh === null) {
          return res.status(503).json({
            success: false,
            code: 'REPLAY_STORE_UNAVAILABLE',
            error: 'Shared replay protection is unavailable. Telemetry was not accepted.'
          });
        }
        if (!seqFresh) {
          guard.metrics.replaysRejected += 1;
          emitNonceSecurityAlert(req, {
            alertType: `${prefixLabel}_DISTRIBUTED_REPLAY_DETECTED`,
            severity: 'high',
            threatScore: 85,
            description: `Blocked cross-instance replay of seq=${replayCheck.acceptedSeq} on exam ${creds.examId}.`,
            metadata: { examId: creds.examId, studentId, seq: replayCheck.acceptedSeq }
          });
          enqueueNonceAudit(req, `PROCTOR_${prefixLabel}_DISTRIBUTED_REPLAY`, `Exam ${creds.examId}: cross-pod replay seq=${replayCheck.acceptedSeq}`, studentId);
          return res.status(403).json({
            success: false,
            code: 'REPLAY_DETECTED',
            error: `Sequence number ${replayCheck.acceptedSeq} was already consumed on another instance.`
          });
        }

        if (typeof guard.commitAcceptedSequence === 'function') {
          guard.commitAcceptedSequence({
            studentId,
            examId: creds.examId,
            sessionId: creds.sessionId,
            acceptedSeq: replayCheck.acceptedSeq
          });
        }

        if (isRedisConfigured()) {
          const updatedState = guard.getSessionState({ studentId, examId: creds.examId, sessionId: creds.sessionId });
          if (updatedState) {
            const ttlSec = Math.max(60, Math.ceil((updatedState.expiresAt - Date.now()) / 1000));
            distributedSetJson(sessionStoreKey(studentId, creds.examId, creds.sessionId), updatedState, ttlSec).catch((redisErr) => {
              console.warn('[ProctoringNonce] Failed to replicate accepted sequence state to Redis:', redisErr?.message || redisErr);
            });
          }
        }

        res.setHeader('X-Proctoring-Accepted-Seq', String(replayCheck.acceptedSeq));
        req.proctoringTelemetry = {
          valid: true,
          replayProtected: true,
          sessionId: replayCheck.sessionId,
          acceptedSeq: replayCheck.acceptedSeq,
          sequenceGap: replayCheck.sequenceGap || 0,
          signatureVerified: Boolean(replayCheck.signatureVerified),
          verifiedWithEphemeralKey: Boolean(replayCheck.verifiedWithEphemeralKey),
          eventNonceVerified,
          payloadHash: computeTelemetryPayloadHash({
            eventType: creds.eventType,
            examId: creds.examId,
            metadata: creds.metadata
          })
        };
        return next();
      }

      // Optional legacy v1 HMAC fallback (disabled by default unless ALLOW_LEGACY_TELEMETRY_V1=true)
      if (streamType === 'event' && allowLegacyV1 && creds.signature) {
        const isFreshTimestamp = Number.isFinite(creds.timestamp) && Math.abs(Date.now() - creds.timestamp) <= 60 * 1000;
        let signatureVerified = false;
        try {
          signatureVerified = isFreshTimestamp && verifyLegacyProctoringHmac(
            creds.signature,
            studentId,
            creds.examId,
            creds.timestamp,
            creds.eventType,
            creds.metadata
          );
        } catch (_) {
          signatureVerified = false;
        }
        if (!signatureVerified) {
          guard.metrics.invalidSignaturesRejected += 1;
          emitNonceSecurityAlert(req, {
            alertType: 'PROCTORING_INVALID_LEGACY_SIGNATURE',
            severity: 'high',
            threatScore: 70,
            description: `Rejected invalid legacy v1 proctoring signature on exam ${creds.examId}.`,
            metadata: { examId: creds.examId, studentId, eventType: creds.eventType }
          });
          enqueueNonceAudit(req, 'PROCTOR_INVALID_LEGACY_SIGNATURE', `Exam ${creds.examId}: invalid v1 signature for ${creds.eventType}`, studentId);
          return res.status(403).json({
            success: false,
            code: 'INVALID_TELEMETRY_SIGNATURE',
            error: 'Invalid or expired proctoring telemetry signature.'
          });
        }

        const legacyReplayKey = `${studentId}:${creds.examId}:${creds.timestamp}:${creds.signature}`;
        const legacySignatureFresh = await consumeSingleUseToken(
          LEGACY_SIGNATURE_LEASE_PREFIX,
          legacyReplayKey,
          2 * 60 * 1000
        );
        if (legacySignatureFresh === null) {
          return res.status(503).json({
            success: false,
            code: 'REPLAY_STORE_UNAVAILABLE',
            error: 'Shared replay protection is unavailable. Telemetry was not accepted.'
          });
        }
        if (!legacySignatureFresh) {
          guard.metrics.replaysRejected += 1;
          emitNonceSecurityAlert(req, {
            alertType: 'PROCTORING_REPLAY_DETECTED',
            severity: 'high',
            threatScore: 80,
            description: `Rejected replayed legacy v1 telemetry event on exam ${creds.examId}.`,
            metadata: { examId: creds.examId, studentId, eventType: creds.eventType }
          });
          enqueueNonceAudit(req, 'PROCTOR_REPLAY_DETECTED', `Exam ${creds.examId}: replayed v1 signature for ${creds.eventType}`, studentId);
          return res.status(403).json({
            success: false,
            code: 'REPLAY_DETECTED',
            error: 'Replayed telemetry signature rejected.'
          });
        }

        req.proctoringTelemetry = {
          valid: true,
          replayProtected: true,
          sessionId: null,
          acceptedSeq: null,
          sequenceGap: 0,
          signatureVerified: true,
          verifiedWithEphemeralKey: false,
          eventNonceVerified: false
        };
        return next();
      }

      // Strict default: reject any non-admin telemetry stream missing cryptographic nonce + sequence
      const isProdEnv = String(process.env.NODE_ENV || '').toLowerCase() === 'production';
      const bypassAllowed = (allowAdminBypass && isAdmin) || (!isProdEnv && streamType === 'event' && requireNonceMode === 'false');
      if (!bypassAllowed) {
        guard.recordMissingNonceRejection();
        emitNonceSecurityAlert(req, {
          alertType: `${prefixLabel}_NONCE_BYPASS_BLOCKED`,
          severity: 'high',
          threatScore: 70,
          description: `Blocked ${streamType} telemetry (${creds.eventType}) lacking cryptographic sessionId/nonce/seq on exam ${creds.examId}.`,
          metadata: { examId: creds.examId, studentId, streamType, eventType: creds.eventType }
        });
        enqueueNonceAudit(req, `PROCTOR_${prefixLabel}_NONCE_BYPASS_BLOCKED`, `Exam ${creds.examId}: blocked unsigned ${creds.eventType} missing sessionId/nonce/seq`, studentId);
        return res.status(403).json({
          success: false,
          code: 'MISSING_SESSION_NONCE',
          error: 'Replay-protected cryptographic sessionId, nonce, and monotonic seq are required for active exam telemetry.'
        });
      }

      req.proctoringTelemetry = {
        valid: true,
        replayProtected: false,
        sessionId: null,
        acceptedSeq: null,
        sequenceGap: 0,
        signatureVerified: false,
        verifiedWithEphemeralKey: false,
        eventNonceVerified: false
      };
      return next();
    } catch (err) {
      return res.status(500).json({
        success: false,
        code: 'TELEMETRY_NONCE_VALIDATION_ERROR',
        error: 'Failed to validate cryptographic telemetry nonce.'
      });
    }
  };
}

export const proctoringEventNonceValidator = createProctoringNonceValidatorMiddleware({
  streamType: 'event',
  allowAdminBypass: true
});

export const proctoringHeartbeatNonceValidator = createProctoringNonceValidatorMiddleware({
  streamType: 'heartbeat',
  allowAdminBypass: false
});

export default {
  issueProctoringSessionNonce,
  createProctoringNonceIssuerMiddleware,
  createProctoringNonceValidatorMiddleware,
  proctoringEventNonceValidator,
  proctoringHeartbeatNonceValidator
};
