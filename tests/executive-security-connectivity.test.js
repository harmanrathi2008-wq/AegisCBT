import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  TelemetryReplayGuard,
  TelemetryLivenessMonitor,
  validateExamAcceptanceWindow,
  computeTelemetryPayloadHash,
  signTelemetryEventV2
} from '../services/examIntegrityService.js';
import { verifyLiveKitWebhookJwt } from '../backend/app/routes/proctoringRoutes.js';

function signLiveKitWebhook({ payload, apiSecret, expOffsetSec = 120, jti = null }) {
  const rawBody = Buffer.from(JSON.stringify(payload), 'utf8');
  const sha256 = crypto.createHash('sha256').update(rawBody).digest('base64');
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const claims = {
    iss: 'livekit-test-key',
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + expOffsetSec,
    sha256,
    ...(jti ? { jti } : {})
  };
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const sig = crypto.createHmac('sha256', apiSecret).update(`${header}.${body}`).digest('base64url');
  return { rawBody, authHeader: `Bearer ${header}.${body}.${sig}` };
}

test('TelemetryReplayGuard tracks live executive telemetry metrics across accepted, replayed, forged, and gap events', () => {
  const guard = new TelemetryReplayGuard({ maxDriftMs: 60_000 });
  const now = Date.now();
  const session = guard.issueSessionNonce({ studentId: 'stu-101', examId: 'exam-202', nowMs: now });

  // 1. Valid event seq=1
  const payloadHash1 = computeTelemetryPayloadHash({ eventType: 'TAB_SWITCH', examId: 'exam-202', metadata: { count: 1 } });
  const sig1 = signTelemetryEventV2({
    secret: session.ephemeralKey,
    sessionId: session.sessionId,
    studentId: 'stu-101',
    examId: 'exam-202',
    nonce: session.nonce,
    seq: 1,
    timestamp: now,
    payloadHash: payloadHash1
  });
  const ok1 = guard.verifyAndAdvance({
    studentId: 'stu-101',
    examId: 'exam-202',
    sessionId: session.sessionId,
    nonce: session.nonce,
    seq: 1,
    timestamp: now,
    signature: sig1,
    eventType: 'TAB_SWITCH',
    metadata: { count: 1 },
    requireSignature: true,
    nowMs: now
  });
  assert.equal(ok1.valid, true);
  assert.equal(ok1.verifiedWithEphemeralKey, true);

  // 2. Replay of seq=1 must fail and increment replaysRejected
  const replay = guard.verifyAndAdvance({
    studentId: 'stu-101',
    examId: 'exam-202',
    sessionId: session.sessionId,
    nonce: session.nonce,
    seq: 1,
    timestamp: now,
    signature: sig1,
    eventType: 'TAB_SWITCH',
    metadata: { count: 1 },
    requireSignature: true,
    nowMs: now
  });
  assert.equal(replay.valid, false);
  assert.equal(replay.code, 'REPLAY_DETECTED');

  // 3. Forged signature on seq=2 must fail and increment invalidSignaturesRejected
  const forged = guard.verifyAndAdvance({
    studentId: 'stu-101',
    examId: 'exam-202',
    sessionId: session.sessionId,
    nonce: session.nonce,
    seq: 2,
    timestamp: now,
    signature: 'deadbeef'.repeat(8),
    eventType: 'TAB_SWITCH',
    metadata: { count: 2 },
    requireSignature: true,
    nowMs: now
  });
  assert.equal(forged.valid, false);
  assert.equal(forged.code, 'INVALID_SIGNATURE');

  // 4. Sequence gap seq=4 (skipping 2 and 3) increments sequenceGapsDetected
  const gapRes = guard.verifyAndAdvance({
    studentId: 'stu-101',
    examId: 'exam-202',
    sessionId: session.sessionId,
    nonce: session.nonce,
    seq: 4,
    timestamp: now,
    eventType: 'TELEMETRY_HEARTBEAT',
    metadata: {},
    nowMs: now
  });
  assert.equal(gapRes.valid, true);
  assert.equal(gapRes.sequenceGap, 2);

  // 5. Missing-nonce rejection + webhook counters
  guard.recordMissingNonceRejection();
  guard.recordWebhookResult({ accepted: true });
  guard.recordWebhookResult({ accepted: false, replay: true });

  const stats = guard.getStats();
  assert.equal(stats.activeSessions, 1);
  assert.equal(stats.sessionsIssued, 1);
  assert.equal(stats.eventsAccepted, 2);
  assert.equal(stats.replaysRejected, 1);
  assert.equal(stats.invalidSignaturesRejected, 1);
  assert.equal(stats.missingNonceRejected, 1);
  assert.equal(stats.sequenceGapsDetected, 1);
  assert.equal(stats.webhookAccepted, 1);
  assert.equal(stats.webhookRejected, 1);
  assert.equal(stats.webhookReplaysRejected, 1);
});

test('TelemetryLivenessMonitor reports accurate live executive counters', () => {
  const monitor = new TelemetryLivenessMonitor({ maxSilenceMs: 30_000, minCooldownBetweenAlertsMs: 60_000 });
  const t0 = 1_700_000_000_000;
  monitor.registerAttempt({ studentId: 'stu-1', examId: 'exam-1', nowMs: t0 });
  monitor.recordHeartbeat({ studentId: 'stu-1', examId: 'exam-1', cameraTrackActive: true, nowMs: t0 + 5_000 });
  monitor.recordAnswerSave({ studentId: 'stu-1', examId: 'exam-1', changedQuestionIds: ['q1'], nowMs: t0 + 10_000 });
  const silent = monitor.recordAnswerSave({ studentId: 'stu-1', examId: 'exam-1', changedQuestionIds: ['q2'], nowMs: t0 + 50_000 });
  assert.equal(silent.silenceDetected, true);
  assert.equal(silent.shouldEmitSignal, true);
  monitor.recordTimingAnomalies(2);

  const stats = monitor.getStats();
  assert.equal(stats.monitoredAttempts, 1);
  assert.equal(stats.heartbeatsReceived, 1);
  assert.equal(stats.answerSavesTracked, 2);
  assert.equal(stats.silenceAlertsEmitted, 1);
  assert.equal(stats.answerTimingAnomaliesDetected, 2);
});

test('validateExamAcceptanceWindow honors server-stored extraTimeMultiplier accommodations and enforces hard expiry', () => {
  const startedAt = new Date('2026-01-10T10:00:00.000Z');
  const exam = { duration_minutes: 60 };
  const draft = {
    started_at: startedAt.toISOString(),
    marks_adjustments: {
      accommodations: { extraTimeMultiplier: 1.5 }
    }
  };

  // At +75 minutes: expired for standard 60m exam, ALLOWED for 1.5x accommodated candidate (90m)
  const at75m = startedAt.getTime() + 75 * 60 * 1000;
  const standardCheck = validateExamAcceptanceWindow({
    exam,
    draft: { started_at: startedAt.toISOString() },
    nowMs: at75m,
    gracePeriodMs: 2 * 60 * 1000
  });
  assert.equal(standardCheck.allowed, false);
  assert.equal(standardCheck.code, 'ATTEMPT_WINDOW_EXPIRED');

  const accommodatedCheck = validateExamAcceptanceWindow({
    exam,
    draft,
    nowMs: at75m,
    gracePeriodMs: 2 * 60 * 1000
  });
  assert.equal(accommodatedCheck.allowed, true);
  assert.equal(accommodatedCheck.effectiveDurationMinutes, 90);
  assert.equal(accommodatedCheck.extraTimeMultiplier, 1.5);

  // At +95 minutes: even accommodated candidate + 2m grace (92m) is strictly rejected
  const at95m = startedAt.getTime() + 95 * 60 * 1000;
  const expiredAcc = validateExamAcceptanceWindow({
    exam,
    draft,
    nowMs: at95m,
    gracePeriodMs: 2 * 60 * 1000
  });
  assert.equal(expiredAcc.allowed, false);
  assert.equal(expiredAcc.code, 'ATTEMPT_WINDOW_EXPIRED');
});

test('verifyLiveKitWebhookJwt blocks single-use replay of captured server-to-server webhooks', () => {
  const secret = 'test-livekit-secret-key-0123456789';
  const { rawBody, authHeader } = signLiveKitWebhook({
    payload: {
      event: 'track_unpublished',
      room: { name: 'exam_999' },
      participant: { identity: 'student_42' },
      track: { type: 'VIDEO' }
    },
    apiSecret: secret,
    jti: `evt-${crypto.randomUUID()}`
  });

  const first = verifyLiveKitWebhookJwt(authHeader, rawBody, secret);
  assert.equal(first.valid, true);

  const replay = verifyLiveKitWebhookJwt(authHeader, rawBody, secret);
  assert.equal(replay.valid, false);
  assert.equal(replay.reason, 'webhook_replay_detected');
});
