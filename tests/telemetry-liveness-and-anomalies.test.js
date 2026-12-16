import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  TelemetryReplayGuard,
  TelemetryLivenessMonitor,
  deriveEphemeralSessionKey,
  computeTelemetryPayloadHash,
  signTelemetryEventV2,
  applyAccommodationWeighting,
  analyzeAnswerTimingAnomalies,
  detectPostExamCollusionPairs
} from '../services/examIntegrityService.js';
import { verifyLiveKitWebhookJwt } from '../backend/app/routes/proctoringRoutes.js';

test('per-session ephemeral HMAC key verifies own session and fails if reused on another candidate session', () => {
  const guard = new TelemetryReplayGuard({ maxDriftMs: 60_000 });
  const now = 1_760_000_000_000;
  const masterSecret = 'server-only-master-root-secret';

  const sessA = guard.issueSessionNonce({ studentId: 'stu-A', examId: 'exam-1', masterSecret, nowMs: now });
  const sessB = guard.issueSessionNonce({ studentId: 'stu-B', examId: 'exam-1', masterSecret, nowMs: now });

  assert.ok(sessA.ephemeralKey && sessB.ephemeralKey);
  assert.notEqual(sessA.ephemeralKey, sessB.ephemeralKey);
  assert.notEqual(sessA.ephemeralKey, masterSecret);

  const meta = { detail: 'face dip' };
  const payloadHash = computeTelemetryPayloadHash({ eventType: 'FACE_NOT_VISIBLE', examId: 'exam-1', metadata: meta });

  // Valid signature using Session A's ephemeral key
  const sigA = signTelemetryEventV2({
    secret: sessA.ephemeralKey,
    sessionId: sessA.sessionId,
    studentId: 'stu-A',
    examId: 'exam-1',
    nonce: sessA.nonce,
    seq: 1,
    timestamp: now + 1000,
    payloadHash
  });
  const okA = guard.verifyAndAdvance({
    studentId: 'stu-A',
    examId: 'exam-1',
    sessionId: sessA.sessionId,
    nonce: sessA.nonce,
    seq: 1,
    timestamp: now + 1000,
    signature: sigA,
    eventType: 'FACE_NOT_VISIBLE',
    metadata: meta,
    requireSignature: true,
    nowMs: now + 1000
  });
  assert.equal(okA.valid, true);
  assert.equal(okA.verifiedWithEphemeralKey, true);
  assert.equal(okA.sequenceGap, 0);

  // Attempting to forge Session B using Session A's extracted ephemeral key must fail
  const forgedB = signTelemetryEventV2({
    secret: sessA.ephemeralKey,
    sessionId: sessB.sessionId,
    studentId: 'stu-B',
    examId: 'exam-1',
    nonce: sessB.nonce,
    seq: 1,
    timestamp: now + 1500,
    payloadHash
  });
  const rejectedB = guard.verifyAndAdvance({
    studentId: 'stu-B',
    examId: 'exam-1',
    sessionId: sessB.sessionId,
    nonce: sessB.nonce,
    seq: 1,
    timestamp: now + 1500,
    signature: forgedB,
    eventType: 'FACE_NOT_VISIBLE',
    metadata: meta,
    requireSignature: true,
    nowMs: now + 1500
  });
  assert.equal(rejectedB.valid, false);
  assert.equal(rejectedB.code, 'INVALID_SIGNATURE');
});

test('monotonic sequence gap is surfaced to the server when client suppresses intermediate events', () => {
  const guard = new TelemetryReplayGuard({ maxDriftMs: 60_000 });
  const now = 1_760_000_000_000;
  const sess = guard.issueSessionNonce({ studentId: 'stu-gap', examId: 'exam-1', nowMs: now });

  const first = guard.verifyAndAdvance({
    studentId: 'stu-gap',
    examId: 'exam-1',
    sessionId: sess.sessionId,
    nonce: sess.nonce,
    seq: 1,
    timestamp: now + 1000,
    nowMs: now + 1000
  });
  assert.equal(first.valid, true);
  assert.equal(first.sequenceGap, 0);

  // Client skips seq 2, 3, 4 (dropped/suppressed) and sends seq=5
  const jumped = guard.verifyAndAdvance({
    studentId: 'stu-gap',
    examId: 'exam-1',
    sessionId: sess.sessionId,
    nonce: sess.nonce,
    seq: 5,
    timestamp: now + 4000,
    nowMs: now + 4000
  });
  assert.equal(jumped.valid, true);
  assert.equal(jumped.sequenceGap, 3);
});

test('dead-man switch detects silent telemetry when answer saves continue, and respects webcamExempt accommodations', () => {
  const monitor = new TelemetryLivenessMonitor({ maxSilenceMs: 45_000, minCooldownBetweenAlertsMs: 90_000 });
  const t0 = 1_760_000_000_000;

  // Candidate 1: blocks telemetry (never sends heartbeats) but saves answers for 60s
  monitor.registerAttempt({ studentId: 'stu-silent', examId: 'exam-1', nowMs: t0 });
  const save1 = monitor.recordAnswerSave({ studentId: 'stu-silent', examId: 'exam-1', changedQuestionIds: ['q1'], nowMs: t0 + 20_000 });
  assert.equal(save1.silenceDetected, false);

  const save2 = monitor.recordAnswerSave({ studentId: 'stu-silent', examId: 'exam-1', changedQuestionIds: ['q2'], nowMs: t0 + 60_000 });
  assert.equal(save2.silenceDetected, true);
  assert.equal(save2.shouldEmitSignal, true);
  assert.equal(save2.event.eventType, 'TELEMETRY_SILENCE_DETECTED');
  assert.equal(save2.event.evidenceTrust, 'server_observed_liveness_gap');

  // Cooldown suppresses duplicate alert spam 10s later
  const save3 = monitor.recordAnswerSave({ studentId: 'stu-silent', examId: 'exam-1', changedQuestionIds: ['q3'], nowMs: t0 + 70_000 });
  assert.equal(save3.silenceDetected, true);
  assert.equal(save3.shouldEmitSignal, false);

  // Candidate 2: sends normal heartbeats — never flagged
  monitor.registerAttempt({ studentId: 'stu-normal', examId: 'exam-1', nowMs: t0 });
  monitor.recordHeartbeat({ studentId: 'stu-normal', examId: 'exam-1', cameraTrackActive: true, nowMs: t0 + 25_000 });
  monitor.recordHeartbeat({ studentId: 'stu-normal', examId: 'exam-1', cameraTrackActive: true, nowMs: t0 + 50_000 });
  const okSave = monitor.recordAnswerSave({ studentId: 'stu-normal', examId: 'exam-1', changedQuestionIds: ['q1', 'q2'], nowMs: t0 + 60_000 });
  assert.equal(okSave.silenceDetected, false);

  // Candidate 3: approved webcamExempt accommodation — never flagged for silence
  monitor.registerAttempt({ studentId: 'stu-exempt', examId: 'exam-1', accommodations: { webcamExempt: true }, nowMs: t0 });
  monitor.recordAnswerSave({ studentId: 'stu-exempt', examId: 'exam-1', changedQuestionIds: ['q1'], nowMs: t0 + 30_000 });
  const exemptSave = monitor.recordAnswerSave({ studentId: 'stu-exempt', examId: 'exam-1', changedQuestionIds: ['q2'], nowMs: t0 + 90_000 });
  assert.equal(exemptSave.silenceDetected, false);
  assert.equal(exemptSave.reason, 'accommodation_exempt');
});

test('accommodation weighting & false-positive debouncing protect assistive tech and transient OS blurs', () => {
  const webcamExempt = applyAccommodationWeighting({
    eventType: 'FACE_NOT_VISIBLE',
    baseWeight: 15,
    durationMs: 10_000,
    accommodations: { webcamExempt: true }
  });
  assert.equal(webcamExempt.effectiveWeight, 0);

  const screenReaderBlur = applyAccommodationWeighting({
    eventType: 'TAB_SWITCH',
    baseWeight: 15,
    durationMs: 5000,
    accommodations: { screenReader: true }
  });
  assert.ok(screenReaderBlur.effectiveWeight <= 2);

  const briefOsPopup = applyAccommodationWeighting({
    eventType: 'WINDOW_BLUR',
    baseWeight: 15,
    durationMs: 1200,
    accommodations: {}
  });
  assert.ok(briefOsPopup.effectiveWeight < 15);
  assert.equal(briefOsPopup.reason, 'brief_os_blur_debounce');
});

test('server-side behavioral engine catches rapid answer bursts and post-exam shared-wrong-answer collusion leads', () => {
  const base = 1_760_000_000_000;
  const rapidTimings = [
    { questionId: 'q1', savedAtMs: base },
    { questionId: 'q2', savedAtMs: base + 1500 },
    { questionId: 'q3', savedAtMs: base + 3000 },
    { questionId: 'q4', savedAtMs: base + 4200 },
    { questionId: 'q5', savedAtMs: base + 6000 }
  ];
  const timingReport = analyzeAnswerTimingAnomalies(rapidTimings);
  assert.ok(timingReport.signals.some((s) => s.eventType === 'RAPID_ANSWER_BURST'));
  assert.ok(timingReport.reviewScoreBonus > 0);

  // Post-exam collusion check: A & B share 4 identical wrong answers within 45s; C has correct answers
  const answerKey = { q1: 'A', q2: 'B', q3: 'C', q4: 'D', q5: 'A' };
  const submissions = [
    { id: 'sub-A', student_id: 'stu-A', submitted_at: '2026-12-15T10:00:00Z', responses: { q1: 'C', q2: 'D', q3: 'A', q4: 'B', q5: 'A' } },
    { id: 'sub-B', student_id: 'stu-B', submitted_at: '2026-12-15T10:00:45Z', responses: { q1: 'C', q2: 'D', q3: 'A', q4: 'B', q5: 'A' } },
    { id: 'sub-C', student_id: 'stu-C', submitted_at: '2026-12-15T10:00:20Z', responses: { q1: 'A', q2: 'B', q3: 'C', q4: 'D', q5: 'A' } }
  ];
  const pairs = detectPostExamCollusionPairs(submissions, { answerKeyByQuestionId: answerKey, minSharedWrongAnswers: 4 });
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].studentA, 'stu-A');
  assert.equal(pairs[0].studentB, 'stu-B');
  assert.equal(pairs[0].sharedWrongAnswers, 4);
  assert.equal(pairs[0].autoDisqualified, false);
  assert.equal(pairs[0].humanReviewRequired, true);
});

test('LiveKit server webhook JWT + SHA-256 body verifier accepts valid signed payloads and rejects tampered ones', () => {
  const secret = 'test-livekit-api-secret';
  const rawBody = Buffer.from(JSON.stringify({ event: 'track_unpublished', room: { name: 'exam_101' }, participant: { identity: 'student_42' } }), 'utf8');
  const sha256 = crypto.createHash('sha256').update(rawBody).digest('base64');

  const headerB64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify({ sha256, exp: Math.floor(Date.now() / 1000) + 120 })).toString('base64url');
  const sigB64 = crypto.createHmac('sha256', secret).update(`${headerB64}.${payloadB64}`).digest('base64url');
  const token = `Bearer ${headerB64}.${payloadB64}.${sigB64}`;

  const ok = verifyLiveKitWebhookJwt(token, rawBody, secret);
  assert.equal(ok.valid, true);

  const tamperedBody = Buffer.from(JSON.stringify({ event: 'track_unpublished', room: { name: 'exam_999' } }), 'utf8');
  const badBody = verifyLiveKitWebhookJwt(token, tamperedBody, secret);
  assert.equal(badBody.valid, false);
  assert.equal(badBody.reason, 'body_hash_mismatch');

  const badSecret = verifyLiveKitWebhookJwt(token, rawBody, 'wrong-secret');
  assert.equal(badSecret.valid, false);
  assert.equal(badSecret.reason, 'invalid_signature');
});

test('deriveEphemeralSessionKey is deterministic for the same session+nonce and unique across nonces', () => {
  const k1 = deriveEphemeralSessionKey({ masterSecret: 'root', sessionId: 's1', nonce: 'n1' });
  const k2 = deriveEphemeralSessionKey({ masterSecret: 'root', sessionId: 's1', nonce: 'n1' });
  const k3 = deriveEphemeralSessionKey({ masterSecret: 'root', sessionId: 's1', nonce: 'n2' });
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
});
