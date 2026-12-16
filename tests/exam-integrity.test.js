/**
 * Automated Unit Tests — Server-Authoritative Exam Integrity & Telemetry Replay Protection
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveCandidateExamSeed,
  randomizeQuestionsForCandidate,
  validateExamAcceptanceWindow,
  computeTelemetryPayloadHash,
  signTelemetryEventV2,
  TelemetryReplayGuard
} from '../services/examIntegrityService.js';

const SAMPLE_QUESTIONS = [
  {
    id: 'q-phy-1',
    topic: 'Physics',
    order_index: 1,
    question_type: 'mcq_single',
    question_text: 'Range of projectile at 45 deg?',
    options: ['v^2/g', 'v^2/(2g)', '2v^2/g', 'v/g']
  },
  {
    id: 'q-phy-2',
    topic: 'Physics',
    order_index: 2,
    question_type: 'mcq_single',
    question_text: 'Constant entropy process?',
    options: ['Reversible adiabatic', 'Isobaric', 'Isochoric', 'Isothermal']
  },
  {
    id: 'q-phy-3',
    topic: 'Physics',
    order_index: 3,
    question_type: 'mcq_single',
    question_text: 'SI unit of flux?',
    options: ['Weber', 'Tesla', 'Henry', 'None of the above']
  },
  {
    id: 'q-phy-4',
    topic: 'Physics',
    order_index: 4,
    question_type: 'mcq_multiple',
    question_text: 'Conservative forces?',
    options: ['Gravity', 'Electrostatic', 'Friction', 'Spring force']
  },
  {
    id: 'q-math-1',
    topic: 'Mathematics',
    order_index: 5,
    question_type: 'numerical_integer',
    question_text: 'Integral of 2x from 0 to 3',
    options: []
  }
];

test('seeded randomization is deterministic across reloads for the same candidate', () => {
  const r1 = randomizeQuestionsForCandidate(SAMPLE_QUESTIONS, {
    examId: 'exam-101',
    studentId: 'STU-A',
    attemptNumber: 1,
    serverSecret: 'test-server-secret-32-bytes'
  });
  const r2 = randomizeQuestionsForCandidate(SAMPLE_QUESTIONS, {
    examId: 'exam-101',
    studentId: 'STU-A',
    attemptNumber: 1,
    serverSecret: 'test-server-secret-32-bytes'
  });

  assert.equal(r1.orderSeedFingerprint, r2.orderSeedFingerprint);
  assert.deepEqual(r1.questions.map((q) => q.id), r2.questions.map((q) => q.id));
  assert.deepEqual(r1.questions.map((q) => q.options), r2.questions.map((q) => q.options));
});

test('different candidates receive distinct question/option permutations from server seed', () => {
  const candidates = ['STU-01', 'STU-02', 'STU-03', 'STU-04', 'STU-05'];
  const permutations = new Set();
  for (const studentId of candidates) {
    const res = randomizeQuestionsForCandidate(SAMPLE_QUESTIONS, {
      examId: 'exam-101',
      studentId,
      attemptNumber: 1,
      serverSecret: 'test-server-secret-32-bytes'
    });
    const sig = JSON.stringify(res.questions.map((q) => ({ id: q.id, opts: q.options })));
    permutations.add(sig);
  }
  assert.ok(permutations.size >= 4, 'Expected distinct per-candidate question/option layouts');
});

test('anchored options like "None of the above" stay at the bottom after option shuffling', () => {
  const res = randomizeQuestionsForCandidate(SAMPLE_QUESTIONS, {
    examId: 'exam-101',
    studentId: 'STU-ANCHOR-CHECK',
    serverSecret: 'test-server-secret-32-bytes'
  });
  const fluxQ = res.questions.find((q) => q.id === 'q-phy-3');
  assert.ok(fluxQ);
  assert.equal(fluxQ.options[fluxQ.options.length - 1], 'None of the above');
  assert.equal(fluxQ.options.length, 4);
});

test('section grouping preserves topic blocks while shuffling questions inside each topic', () => {
  const res = randomizeQuestionsForCandidate(SAMPLE_QUESTIONS, {
    examId: 'exam-101',
    studentId: 'STU-SEC',
    serverSecret: 'test-server-secret-32-bytes',
    shuffleWithinSections: true
  });
  assert.deepEqual(res.questions.slice(0, 4).map((q) => q.topic), ['Physics', 'Physics', 'Physics', 'Physics']);
  assert.equal(res.questions[4].topic, 'Mathematics');
});

test('server-authoritative acceptance window rejects early starts and expired drafts', () => {
  const baseNow = Date.parse('2026-06-01T10:00:00.000Z');
  const futureExam = { start_datetime: '2026-06-01T11:00:00.000Z', duration_minutes: 60 };
  const early = validateExamAcceptanceWindow({ exam: futureExam, nowMs: baseNow });
  assert.equal(early.allowed, false);
  assert.equal(early.code, 'EXAM_NOT_STARTED');

  const activeExam = { start_datetime: '2026-06-01T09:00:00.000Z', end_datetime: '2026-06-01T12:00:00.000Z', duration_minutes: 60 };
  const expiredDraft = { started_at: '2026-06-01T08:50:00.000Z' }; // 70 min elapsed > 60 + 2 min grace
  const expired = validateExamAcceptanceWindow({ exam: activeExam, draft: expiredDraft, nowMs: baseNow, gracePeriodMs: 2 * 60 * 1000 });
  assert.equal(expired.allowed, false);
  assert.equal(expired.code, 'ATTEMPT_WINDOW_EXPIRED');

  const validDraft = { started_at: '2026-06-01T09:30:00.000Z' }; // 30 min elapsed
  const ok = validateExamAcceptanceWindow({ exam: activeExam, draft: validDraft, nowMs: baseNow });
  assert.equal(ok.allowed, true);
  assert.equal(ok.inGraceWindow, false);
});

test('telemetry replay guard enforces server nonce, monotonic seq, and short timestamp drift', () => {
  const guard = new TelemetryReplayGuard({ maxDriftMs: 30_000 });
  const secret = 'server-hmac-secret-test';
  const now = 1_750_000_000_000;
  const issued = guard.issueSessionNonce({ studentId: 'stu-1', examId: 'ex-1', nowMs: now });

  const payloadHash = computeTelemetryPayloadHash({ eventType: 'TAB_SWITCH', examId: 'ex-1', metadata: { count: 1 } });
  const sig1 = signTelemetryEventV2({
    secret,
    sessionId: issued.sessionId,
    studentId: 'stu-1',
    examId: 'ex-1',
    nonce: issued.nonce,
    seq: 1,
    timestamp: now,
    payloadHash
  });

  // 1. Fresh seq=1 succeeds
  const first = guard.verifyAndAdvance({
    studentId: 'stu-1',
    examId: 'ex-1',
    sessionId: issued.sessionId,
    nonce: issued.nonce,
    seq: 1,
    timestamp: now,
    signature: sig1,
    secret,
    eventType: 'TAB_SWITCH',
    metadata: { count: 1 },
    requireSignature: true,
    nowMs: now + 500
  });
  assert.equal(first.valid, true);
  assert.equal(first.acceptedSeq, 1);

  // 2. Replaying exact same seq=1 is rejected
  const replay = guard.verifyAndAdvance({
    studentId: 'stu-1',
    examId: 'ex-1',
    sessionId: issued.sessionId,
    nonce: issued.nonce,
    seq: 1,
    timestamp: now,
    signature: sig1,
    secret,
    eventType: 'TAB_SWITCH',
    metadata: { count: 1 },
    requireSignature: true,
    nowMs: now + 1000
  });
  assert.equal(replay.valid, false);
  assert.equal(replay.code, 'REPLAY_DETECTED');

  // 3. Stale timestamp beyond drift window is rejected even with seq=2
  const sig2 = signTelemetryEventV2({
    secret,
    sessionId: issued.sessionId,
    studentId: 'stu-1',
    examId: 'ex-1',
    nonce: issued.nonce,
    seq: 2,
    timestamp: now - 90_000,
    payloadHash
  });
  const stale = guard.verifyAndAdvance({
    studentId: 'stu-1',
    examId: 'ex-1',
    sessionId: issued.sessionId,
    nonce: issued.nonce,
    seq: 2,
    timestamp: now - 90_000,
    signature: sig2,
    secret,
    eventType: 'TAB_SWITCH',
    metadata: { count: 1 },
    requireSignature: true,
    nowMs: now
  });
  assert.equal(stale.valid, false);
  assert.equal(stale.code, 'TIMESTAMP_OUT_OF_WINDOW');

  // 4. Wrong nonce is rejected
  const wrongNonce = guard.verifyAndAdvance({
    studentId: 'stu-1',
    examId: 'ex-1',
    sessionId: issued.sessionId,
    nonce: '0'.repeat(48),
    seq: 2,
    timestamp: now,
    nowMs: now
  });
  assert.equal(wrongNonce.valid, false);
  assert.equal(wrongNonce.code, 'NONCE_MISMATCH');
});
