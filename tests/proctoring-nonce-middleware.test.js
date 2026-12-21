import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  TelemetryReplayGuard,
  computeTelemetryPayloadHash,
  signTelemetryEventV2
} from '../services/examIntegrityService.js';
import {
  createProctoringNonceIssuerMiddleware,
  createProctoringNonceValidatorMiddleware
} from '../middleware/proctoringNonceMiddleware.js';

function createMockRes() {
  const headers = {};
  return {
    statusCode: 200,
    body: null,
    headers,
    setHeader(name, value) {
      headers[String(name).toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

async function runMiddleware(mw, req) {
  const res = createMockRes();
  let nextCalled = false;
  await mw(req, res, () => {
    nextCalled = true;
  });
  return { res, nextCalled };
}

test('createProctoringNonceIssuerMiddleware mints 256-bit cryptographic nonce and sets non-cacheable headers', async () => {
  const guard = new TelemetryReplayGuard({ maxDriftMs: 60_000 });
  const issuer = createProctoringNonceIssuerMiddleware({ guard });

  const req = {
    user: { id: 'student-100', role: 'student' },
    body: { examId: 'exam-500' },
    headers: {}
  };

  const { res, nextCalled } = await runMiddleware(issuer, req);
  assert.equal(nextCalled, true);
  assert.ok(req.proctoringNonceSession);
  assert.match(req.proctoringNonceSession.nonce, /^[0-9a-f]{64}$/);
  assert.match(req.proctoringNonceSession.ephemeralKey, /^[0-9a-f]{64}$/);
  assert.equal(req.proctoringNonceSession.nextSeq, 1);
  assert.equal(res.headers['x-proctoring-nonce'], req.proctoringNonceSession.nonce);
  assert.equal(res.headers['x-proctoring-session-id'], req.proctoringNonceSession.sessionId);
  assert.equal(res.headers['x-proctoring-next-seq'], '1');
  assert.match(res.headers['cache-control'], /no-store/i);
});

test('createProctoringNonceValidatorMiddleware validates signed events (body & headers) and blocks all replay vectors', async () => {
  const guard = new TelemetryReplayGuard({ maxDriftMs: 60_000 });
  const issuer = createProctoringNonceIssuerMiddleware({ guard });
  const validator = createProctoringNonceValidatorMiddleware({ streamType: 'event', guard });

  const issueReq = {
    user: { id: 'student-200', role: 'student' },
    body: { examId: 'exam-700' },
    headers: {}
  };
  await runMiddleware(issuer, issueReq);
  const { sessionId, nonce, ephemeralKey } = issueReq.proctoringNonceSession;

  const now = Date.now();
  const evNonce1 = crypto.randomBytes(16).toString('hex');
  const meta1 = { tabSwitchCount: 1 };
  const sig1 = signTelemetryEventV2({
    secret: ephemeralKey,
    sessionId,
    studentId: 'student-200',
    examId: 'exam-700',
    nonce,
    seq: 1,
    timestamp: now,
    payloadHash: computeTelemetryPayloadHash({ eventType: 'TAB_SWITCH', examId: 'exam-700', metadata: meta1 })
  });

  // 1. Valid body-based event seq=1
  const req1 = {
    user: { id: 'student-200', role: 'student' },
    headers: {},
    body: {
      examId: 'exam-700',
      eventType: 'TAB_SWITCH',
      metadata: meta1,
      sessionId,
      nonce,
      seq: 1,
      eventNonce: evNonce1,
      timestamp: now,
      signature: sig1
    }
  };
  const r1 = await runMiddleware(validator, req1);
  assert.equal(r1.nextCalled, true);
  assert.equal(r1.res.headers['x-proctoring-accepted-seq'], '1');
  assert.equal(req1.proctoringTelemetry.signatureVerified, true);
  assert.equal(req1.proctoringTelemetry.verifiedWithEphemeralKey, true);
  assert.equal(req1.proctoringTelemetry.eventNonceVerified, true);

  // 2. Exact replay of seq=1 is blocked with 403 REPLAY_DETECTED
  const r1Replay = await runMiddleware(validator, { ...req1, headers: {} });
  assert.equal(r1Replay.nextCalled, false);
  assert.equal(r1Replay.res.statusCode, 403);
  assert.equal(r1Replay.res.body.code, 'REPLAY_DETECTED');

  // 3. Reusing evNonce1 even with higher seq=2 is blocked by single-use eventNonce guard
  const sig2SameEvNonce = signTelemetryEventV2({
    secret: ephemeralKey,
    sessionId,
    studentId: 'student-200',
    examId: 'exam-700',
    nonce,
    seq: 2,
    timestamp: now,
    payloadHash: computeTelemetryPayloadHash({ eventType: 'WINDOW_BLUR', examId: 'exam-700', metadata: {} })
  });
  const rDupEvNonce = await runMiddleware(validator, {
    user: { id: 'student-200', role: 'student' },
    headers: {},
    body: {
      examId: 'exam-700',
      eventType: 'WINDOW_BLUR',
      metadata: {},
      sessionId,
      nonce,
      seq: 2,
      eventNonce: evNonce1,
      timestamp: now,
      signature: sig2SameEvNonce
    }
  });
  assert.equal(rDupEvNonce.nextCalled, false);
  assert.equal(rDupEvNonce.res.statusCode, 403);
  assert.equal(rDupEvNonce.res.body.code, 'REPLAY_DETECTED');

  // 4. Header-based credentials work cleanly for valid seq=2 + fresh eventNonce
  const evNonce2 = crypto.randomBytes(16).toString('hex');
  const req2 = {
    user: { id: 'student-200', role: 'student' },
    headers: {
      'x-proctoring-session-id': sessionId,
      'x-proctoring-nonce': nonce,
      'x-proctoring-seq': '2',
      'x-proctoring-timestamp': String(now),
      'x-proctoring-event-nonce': evNonce2,
      'x-proctoring-signature': sig2SameEvNonce
    },
    body: {
      examId: 'exam-700',
      eventType: 'WINDOW_BLUR',
      metadata: {}
    }
  };
  const r2 = await runMiddleware(validator, req2);
  assert.equal(r2.nextCalled, true);
  assert.equal(r2.res.headers['x-proctoring-accepted-seq'], '2');

  // 5. Missing nonce bypass attempt is strictly rejected (403 MISSING_SESSION_NONCE)
  const rBypass = await runMiddleware(validator, {
    user: { id: 'student-200', role: 'student' },
    headers: {},
    body: { examId: 'exam-700', eventType: 'TAB_SWITCH' }
  });
  assert.equal(rBypass.nextCalled, false);
  assert.equal(rBypass.res.statusCode, 403);
  assert.equal(rBypass.res.body.code, 'MISSING_SESSION_NONCE');

  // 6. Tampered signature on seq=3 is rejected (403 INVALID_SIGNATURE)
  const rTampered = await runMiddleware(validator, {
    user: { id: 'student-200', role: 'student' },
    headers: {},
    body: {
      examId: 'exam-700',
      eventType: 'TAB_SWITCH',
      sessionId,
      nonce,
      seq: 3,
      timestamp: now,
      signature: '0'.repeat(64)
    }
  });
  assert.equal(rTampered.nextCalled, false);
  assert.equal(rTampered.res.statusCode, 403);
  assert.equal(rTampered.res.body.code, 'INVALID_SIGNATURE');

  // 7. Stale timestamp outside 60s drift window is rejected (403 TIMESTAMP_OUT_OF_WINDOW)
  const rStale = await runMiddleware(validator, {
    user: { id: 'student-200', role: 'student' },
    headers: {},
    body: {
      examId: 'exam-700',
      eventType: 'TAB_SWITCH',
      sessionId,
      nonce,
      seq: 3,
      timestamp: now - 120_000
    }
  });
  assert.equal(rStale.nextCalled, false);
  assert.equal(rStale.res.statusCode, 403);
  assert.equal(rStale.res.body.code, 'TIMESTAMP_OUT_OF_WINDOW');

  // 8. Cross-exam JWT token binding mismatch is rejected (403 EXAM_TOKEN_BINDING_MISMATCH)
  const rCrossExam = await runMiddleware(validator, {
    user: { id: 'student-200', role: 'student', tokenType: 'exam_session', examId: 'exam-OTHER' },
    headers: {},
    body: {
      examId: 'exam-700',
      eventType: 'TAB_SWITCH',
      sessionId,
      nonce,
      seq: 3,
      timestamp: now
    }
  });
  assert.equal(rCrossExam.nextCalled, false);
  assert.equal(rCrossExam.res.statusCode, 403);
  assert.equal(rCrossExam.res.body.code, 'EXAM_TOKEN_BINDING_MISMATCH');
});

test('TelemetryReplayGuard cross-pod hydration preserves monotonic watermark and blocks replayed sequences', () => {
  const podA = new TelemetryReplayGuard({ maxDriftMs: 60_000 });
  const podB = new TelemetryReplayGuard({ maxDriftMs: 60_000 });
  const now = Date.now();

  const issued = podA.issueSessionNonce({ studentId: 'stu-sync', examId: 'exam-sync', nowMs: now });
  const ok1 = podA.verifyAndAdvance({
    studentId: 'stu-sync',
    examId: 'exam-sync',
    sessionId: issued.sessionId,
    nonce: issued.nonce,
    seq: 1,
    timestamp: now,
    nowMs: now
  });
  assert.equal(ok1.valid, true);

  // Replicate state from Pod A to Pod B
  const snapshot = podA.getSessionState({ studentId: 'stu-sync', examId: 'exam-sync', sessionId: issued.sessionId });
  assert.equal(podB.hydrateSessionState(snapshot, now), true);

  // Replaying seq=1 on Pod B must fail
  const replayOnB = podB.verifyAndAdvance({
    studentId: 'stu-sync',
    examId: 'exam-sync',
    sessionId: issued.sessionId,
    nonce: issued.nonce,
    seq: 1,
    timestamp: now,
    nowMs: now
  });
  assert.equal(replayOnB.valid, false);
  assert.equal(replayOnB.code, 'REPLAY_DETECTED');

  // Advancing seq=2 on Pod B succeeds
  const ok2OnB = podB.verifyAndAdvance({
    studentId: 'stu-sync',
    examId: 'exam-sync',
    sessionId: issued.sessionId,
    nonce: issued.nonce,
    seq: 2,
    timestamp: now,
    nowMs: now
  });
  assert.equal(ok2OnB.valid, true);
  assert.equal(ok2OnB.acceptedSeq, 2);
});

test('proctoring telemetry fails closed in production without shared replay storage', async () => {
  const keys = [
    'NODE_ENV',
    'ALLOW_LOCAL_TELEMETRY_REPLAY_FALLBACK',
    'APP_HMAC_SECRET',
    'UPSTASH_REDIS_REST_URL',
    'UPSTASH_REDIS_REST_TOKEN',
    'UPSTASH_REDIS_URL',
    'UPSTASH_REDIS_TOKEN',
    'REDIS_REST_URL',
    'REDIS_REST_TOKEN',
    'REDIS_URL',
    'REDIS_TOKEN'
  ];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys.slice(2)) delete process.env[key];
  process.env.NODE_ENV = 'production';
  process.env.APP_HMAC_SECRET = 'test-only-production-secret';
  delete process.env.ALLOW_LOCAL_TELEMETRY_REPLAY_FALLBACK;

  try {
    const guard = new TelemetryReplayGuard({ maxDriftMs: 60_000 });
    const issuer = createProctoringNonceIssuerMiddleware({ guard });
    const validator = createProctoringNonceValidatorMiddleware({ streamType: 'event', guard });
    const issueReq = {
      user: { id: 'student-production', role: 'student' },
      body: { examId: 'exam-production' },
      headers: {}
    };
    await runMiddleware(issuer, issueReq);

    const { sessionId, nonce, ephemeralKey } = issueReq.proctoringNonceSession;
    const timestamp = Date.now();
    const metadata = { tabSwitchCount: 1 };
    const signature = signTelemetryEventV2({
      secret: ephemeralKey,
      sessionId,
      studentId: 'student-production',
      examId: 'exam-production',
      nonce,
      seq: 1,
      timestamp,
      payloadHash: computeTelemetryPayloadHash({
        eventType: 'TAB_SWITCH',
        examId: 'exam-production',
        metadata
      })
    });

    const result = await runMiddleware(validator, {
      user: { id: 'student-production', role: 'student' },
      headers: {},
      body: {
        examId: 'exam-production',
        eventType: 'TAB_SWITCH',
        metadata,
        sessionId,
        nonce,
        seq: 1,
        timestamp,
        signature
      }
    });

    assert.equal(result.nextCalled, false);
    assert.equal(result.res.statusCode, 503);
    assert.equal(result.res.body.code, 'REPLAY_STORE_UNAVAILABLE');
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

test('legacy telemetry HMAC binds event content and consumes signatures once', async () => {
  const keys = ['NODE_ENV', 'ALLOW_LEGACY_TELEMETRY_V1', 'APP_HMAC_SECRET'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  process.env.NODE_ENV = 'test';
  process.env.ALLOW_LEGACY_TELEMETRY_V1 = 'true';
  process.env.APP_HMAC_SECRET = 'test-only-legacy-secret';

  try {
    const guard = new TelemetryReplayGuard({ maxDriftMs: 60_000 });
    const validator = createProctoringNonceValidatorMiddleware({ streamType: 'event', guard });
    const studentId = 'student-legacy';
    const examId = 'exam-legacy';
    const timestamp = Date.now();
    const eventType = 'TAB_SWITCH';
    const metadata = { tabSwitchCount: 1 };
    const payloadHash = computeTelemetryPayloadHash({ eventType, examId, metadata });
    const signature = crypto.createHmac('sha256', process.env.APP_HMAC_SECRET)
      .update(`legacy-v1:${studentId}:${examId}:${timestamp}:${payloadHash}`)
      .digest('hex');
    const request = {
      user: { id: studentId, role: 'student' },
      headers: {},
      body: { examId, eventType, metadata, timestamp, signature }
    };

    const accepted = await runMiddleware(validator, request);
    assert.equal(accepted.nextCalled, true);

    const tampered = await runMiddleware(validator, {
      ...request,
      headers: {},
      body: { ...request.body, metadata: { tabSwitchCount: 2 } }
    });
    assert.equal(tampered.nextCalled, false);
    assert.equal(tampered.res.statusCode, 403);
    assert.equal(tampered.res.body.code, 'INVALID_TELEMETRY_SIGNATURE');

    const replay = await runMiddleware(validator, request);
    assert.equal(replay.nextCalled, false);
    assert.equal(replay.res.statusCode, 403);
    assert.equal(replay.res.body.code, 'REPLAY_DETECTED');
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});
