import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  deriveCandidateExamSeed,
  deriveEphemeralSessionKey,
  validateExamAcceptanceWindow
} from '../services/examIntegrityService.js';
import { getAuditSecret, getSecret } from '../services/cryptoService.js';
import {
  isSafeStripeCheckoutUrl,
  sanitizeExamResultUpdatePayload,
  sanitizeBatchPolicyPayload
} from '../services/securityHardeningHelpers.js';
import { sanitizeCsvCell, sanitizeCsvText } from '../middleware/dlpEgressShield.js';
import { verifyLiveKitWebhookJwt } from '../backend/app/routes/proctoringRoutes.js';
import { sanitizeSvgContent } from '../src/lib/svgSanitizer.js';

function signHs256Jwt(payload, secret) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

test('1. Crypto & exam integrity fallbacks never use predictable static seed strings', () => {
  const prevServerSecret = process.env.SERVER_SECRET;
  const prevJwtSecret = process.env.JWT_SECRET;
  const prevExamOrder = process.env.EXAM_ORDER_SECRET;
  const prevAppHmac = process.env.APP_HMAC_SECRET;
  const prevAudit = process.env.AUDIT_SECRET;
  const prevSuperAdmin = process.env.SUPER_ADMIN_SECRET;

  try {
    delete process.env.SERVER_SECRET;
    delete process.env.JWT_SECRET;
    delete process.env.EXAM_ORDER_SECRET;
    delete process.env.APP_HMAC_SECRET;
    delete process.env.AUDIT_SECRET;
    delete process.env.SUPER_ADMIN_SECRET;

    const auditSec = getAuditSecret();
    const randomSec = getSecret('CUSTOM_UNSET_SECRET', 'custom');
    assert.ok(auditSec.length >= 32);
    assert.ok(randomSec.length >= 32);
    assert.equal(auditSec.includes('hrta_dev_'), false);
    assert.equal(randomSec.includes('hrta_dev_'), false);

    const seed = deriveCandidateExamSeed({ examId: 'ex-1', studentId: 'st-1', attemptNumber: 1 });
    assert.equal(Buffer.isBuffer(seed), true);
    assert.equal(seed.length, 32);
    const staticGuessSeed = crypto
      .createHmac('sha256', 'aegis_dev_order_seed')
      .update('exam-order:v1:ex-1:st-1:1')
      .digest();
    assert.notDeepEqual(seed, staticGuessSeed);

    const eph = deriveEphemeralSessionKey({ sessionId: 'sess-1', nonce: 'nonce-1' });
    const staticGuessEph = crypto
      .createHmac('sha256', 'aegis_dev_ephemeral_root')
      .update('ephemeral-telemetry-key:v1:sess-1:nonce-1')
      .digest('hex');
    assert.notEqual(eph, staticGuessEph);
  } finally {
    if (prevServerSecret !== undefined) process.env.SERVER_SECRET = prevServerSecret;
    if (prevJwtSecret !== undefined) process.env.JWT_SECRET = prevJwtSecret;
    if (prevExamOrder !== undefined) process.env.EXAM_ORDER_SECRET = prevExamOrder;
    if (prevAppHmac !== undefined) process.env.APP_HMAC_SECRET = prevAppHmac;
    if (prevAudit !== undefined) process.env.AUDIT_SECRET = prevAudit;
    if (prevSuperAdmin !== undefined) process.env.SUPER_ADMIN_SECRET = prevSuperAdmin;
  }
});

test('2. LiveKit webhook verifier fails closed when claims.sha256 is omitted on non-empty body', () => {
  const secret = 'test_livekit_secret_0123456789abcdef';
  const rawBody = Buffer.from(JSON.stringify({ event: 'participant_left', id: 'evt-1' }), 'utf8');
  const nowSec = Math.floor(Date.now() / 1000);

  // Forged or stripped claim without sha256
  const tokenNoHash = signHs256Jwt({ exp: nowSec + 120, jti: 'jti-missing-hash' }, secret);
  const resMissing = verifyLiveKitWebhookJwt(`Bearer ${tokenNoHash}`, rawBody, secret, { checkReplay: false });
  assert.equal(resMissing.valid, false);
  assert.equal(resMissing.reason, 'missing_body_hash');

  // Mismatching sha256
  const tokenBadHash = signHs256Jwt({ exp: nowSec + 120, jti: 'jti-bad-hash', sha256: 'wrong' }, secret);
  const resMismatch = verifyLiveKitWebhookJwt(`Bearer ${tokenBadHash}`, rawBody, secret, { checkReplay: false });
  assert.equal(resMismatch.valid, false);
  assert.equal(resMismatch.reason, 'body_hash_mismatch');

  // Valid sha256 passes once and rejects replay
  const validSha256 = crypto.createHash('sha256').update(rawBody).digest('base64');
  const validToken = signHs256Jwt({ exp: nowSec + 120, jti: `jti-ok-${Date.now()}`, sha256: validSha256 }, secret);
  const resValid = verifyLiveKitWebhookJwt(`Bearer ${validToken}`, rawBody, secret, { checkReplay: true });
  assert.equal(resValid.valid, true);
  const resReplay = verifyLiveKitWebhookJwt(`Bearer ${validToken}`, rawBody, secret, { checkReplay: true });
  assert.equal(resReplay.valid, false);
  assert.equal(resReplay.reason, 'webhook_replay_detected');
});

test('3. DLP CSV sanitizer preserves quoted commas and neutralizes formula triggers with leading whitespace', () => {
  assert.equal(sanitizeCsvCell('  =CMD("calc")'), `'  =CMD("calc")`);
  assert.equal(sanitizeCsvCell('\t+1+1'), `'\t+1+1`);
  assert.equal(sanitizeCsvCell('Safe Value'), 'Safe Value');

  const csvInput = [
    'Name,Note,Score',
    '"Doe, John",=HYPERLINK("http://evil.example"),95',
    'Alice,"\t-2+3",88'
  ].join('\n');

  const csvOut = sanitizeCsvText(csvInput);
  const lines = csvOut.split('\n');
  assert.equal(lines[0], 'Name,Note,Score');
  assert.equal(lines[1], '"Doe, John","\'=HYPERLINK(""http://evil.example"")",95');
  assert.equal(lines[2], 'Alice,\'\t-2+3,88');
});

test('4. Stripe checkout redirect guard blocks open-redirect and non-HTTPS URLs', () => {
  assert.equal(isSafeStripeCheckoutUrl('https://checkout.stripe.com/c/pay/cs_test_123'), true);
  assert.equal(isSafeStripeCheckoutUrl('https://billing.stripe.com/session/abc'), true);
  assert.equal(isSafeStripeCheckoutUrl('http://checkout.stripe.com/c/pay/cs_test_123'), false);
  assert.equal(isSafeStripeCheckoutUrl('https://checkout.stripe.com.evil.com/pay'), false);
  assert.equal(isSafeStripeCheckoutUrl('javascript:alert(1)'), false);
  assert.equal(isSafeStripeCheckoutUrl('https://evil.com/?next=https://checkout.stripe.com'), false);
});

test('5. Admin exam result override and batch policy payload sanitizers reject malformed inputs', () => {
  const invalidStatus = sanitizeExamResultUpdatePayload({ status: 'hacked_status' });
  assert.equal(invalidStatus.valid, false);

  const invalidNumber = sanitizeExamResultUpdatePayload({ total_score: Number.NaN });
  assert.equal(invalidNumber.valid, false);

  const validUpdate = sanitizeExamResultUpdatePayload({
    status: 'reviewed',
    total_score: 142.5,
    percentage: 71.25,
    correct_count: 38
  });
  assert.equal(validUpdate.valid, true);
  assert.equal(validUpdate.payload.status, 'reviewed');
  assert.equal(validUpdate.payload.total_score, 142.5);

  const badPolicyType = sanitizeBatchPolicyPayload({ ai_daily_limit: -5 });
  assert.equal(badPolicyType.valid, false);

  const badBool = sanitizeBatchPolicyPayload({ exams_enabled: 'yes' });
  assert.equal(badBool.valid, false);

  const goodPolicy = sanitizeBatchPolicyPayload({
    batchType: 'paid',
    exams_enabled: true,
    ai_daily_limit: 50,
    proctoring_strictness: 'strict'
  });
  assert.equal(goodPolicy.valid, true);
  assert.equal(goodPolicy.batchType, 'paid');
  assert.equal(goodPolicy.filteredPolicy.ai_daily_limit, 50);
});

test('6. Exam acceptance window honors accommodations/extraTimeMinutes and blocks expired schedules', () => {
  const startedMs = Date.UTC(2026, 4, 1, 10, 0, 0);
  const exam = {
    duration_minutes: 60,
    start_datetime: new Date(startedMs - 5 * 60 * 1000).toISOString(),
    end_datetime: new Date(startedMs + 180 * 60 * 1000).toISOString()
  };
  const draft = {
    started_at: new Date(startedMs).toISOString(),
    marks_adjustments: {
      accommodations: {
        extraTimeMultiplier: 1.5,
        extraTimeMinutes: 15
      }
    }
  };

  // Effective duration = 60 * 1.5 + 15 = 105 minutes -> at +90m still allowed
  const withinExtended = validateExamAcceptanceWindow({
    exam,
    draft,
    nowMs: startedMs + 90 * 60 * 1000,
    gracePeriodMs: 0
  });
  assert.equal(withinExtended.allowed, true);
  assert.equal(withinExtended.effectiveDurationMinutes, 105);

  // At +110m past effective deadline -> expired
  const afterExtended = validateExamAcceptanceWindow({
    exam,
    draft,
    nowMs: startedMs + 110 * 60 * 1000,
    gracePeriodMs: 0
  });
  assert.equal(afterExtended.allowed, false);
  assert.equal(afterExtended.code, 'ATTEMPT_WINDOW_EXPIRED');

  // Schedule closed blocks candidate without personal override or late approval
  const scheduleClosed = validateExamAcceptanceWindow({
    exam,
    nowMs: Date.parse(exam.end_datetime) + 10 * 60 * 1000,
    hasPersonalOverride: false,
    isLateApproved: false,
    gracePeriodMs: 5 * 60 * 1000
  });
  assert.equal(scheduleClosed.allowed, false);
  assert.equal(scheduleClosed.code, 'EXAM_SCHEDULE_CLOSED');
});

test('7. SVG sanitizer strips script, foreignObject, and unsafe URI schemes in xlink:href/href', () => {
  const dirty = `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><foreignObject><div>x</div></foreignObject><a xlink:href="javascript:alert(2)"><path d="M0 0L10 10" onload="alert(3)"/></a></svg>`;
  const clean = sanitizeSvgContent(dirty);
  assert.doesNotMatch(clean, /<script/i);
  assert.doesNotMatch(clean, /<foreignObject/i);
  assert.doesNotMatch(clean, /javascript:/i);
  assert.doesNotMatch(clean, /onload=/i);
  assert.match(clean, /<path/i);
});

test('8. Route-level authorization & CSRF hardening checks hold across server modules', () => {
  const serverSrc = fs.readFileSync(path.resolve('server.js'), 'utf8');
  const batchRoutesSrc = fs.readFileSync(path.resolve('backend/app/routes/batchRoutes.js'), 'utf8');
  const proctorRoutesSrc = fs.readFileSync(path.resolve('backend/app/routes/proctoringRoutes.js'), 'utf8');

  // dotenv/config is loaded before other imports so secrets exist at init time
  assert.match(serverSrc.slice(0, 200), /^import 'dotenv\/config'/);

  // Broadcasts endpoint checks student exam authorization
  const bIdx = serverSrc.indexOf("app.get('/api/student/exams/:examId/broadcasts'");
  assert.ok(bIdx > 0);
  const bSlice = serverSrc.slice(bIdx, bIdx + 500);
  assert.match(bSlice, /isStudentAuthorizedForExam/);

  // Late request submission checks canRequestLateExamAccess
  const lIdx = serverSrc.indexOf("app.post('/api/student/late-requests'");
  assert.ok(lIdx > 0);
  const lSlice = serverSrc.slice(lIdx, lIdx + 2000);
  assert.match(lSlice, /canRequestLateExamAccess/);

  // Access-status no longer grants directAccess solely for lateReqRes.data.status === 'approved' without direct_access
  const aIdx = serverSrc.indexOf("app.get('/api/student/exams/:examId/access-status'");
  assert.ok(aIdx > 0);
  const aSlice = serverSrc.slice(aIdx, aIdx + 1500);
  assert.match(aSlice, /lateReqRes\.data\.direct_access === true/);
  assert.doesNotMatch(aSlice, /\|\|\s*\(lateReqRes\.data && lateReqRes\.data\.status === 'approved'\)/);

  // Batch banner upload passes sanitized dataUri and broadcast invite caps array length
  assert.match(batchRoutesSrc, /cloudinary\.uploader\.upload\(validatedImage\.dataUri/);
  assert.match(batchRoutesSrc, /recipient_emails\.length > 1000/);

  // Proctoring fallback does not treat submitted/completed results within 4h as active
  assert.doesNotMatch(proctorRoutesSrc, /fourHoursAgo/);
});
