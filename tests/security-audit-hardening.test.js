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
import { getAuditSecret, getSecret, verifyLogChainDetailed } from '../services/cryptoService.js';
import {
  isSafeStripeCheckoutUrl,
  sanitizeExamResultUpdatePayload,
  sanitizeBatchPolicyPayload,
  evaluateExamQuestions,
  hasCsrfExemptBearerToken
} from '../services/securityHardeningHelpers.js';
import { extractCandidateIdentityKey } from '../services/natAwareRateLimit.js';
import { INSTANCE_ID } from '../services/distributedStore.js';
import { parseAndValidateQuestionsCsv } from '../services/bulkImportService.js';
import { sanitizeCsvCell, sanitizeCsvText } from '../middleware/dlpEgressShield.js';
import { verifyLiveKitWebhookJwt } from '../backend/app/routes/proctoringRoutes.js';
import { createGatewayOrder, fetchGatewayPaymentStatus } from '../services/paymentService.js';
import { createPaymentFlowService } from '../backend/app/services/paymentFlowService.js';
import { processOutboxBatch } from '../services/notificationOutboxService.js';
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
  assert.equal(sanitizeSvgContent(dirty), '');
  const clean = sanitizeSvgContent(dirty, { domPurify: { isSupported: true, sanitize: (s) => s } });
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
  const aEnd = serverSrc.indexOf('\n});', aIdx);
  const aSlice = serverSrc.slice(aIdx, aEnd > aIdx ? aEnd + 4 : aIdx + 2500);
  assert.match(aSlice, /lateReqRes\.data\.direct_access === true/);
  assert.doesNotMatch(aSlice, /\|\|\s*\(lateReqRes\.data && lateReqRes\.data\.status === 'approved'\)/);

  // Batch banner upload passes sanitized dataUri and broadcast invite caps array length
  assert.match(batchRoutesSrc, /cloudinary\.uploader\.upload\(validatedImage\.dataUri/);
  assert.match(batchRoutesSrc, /recipient_emails\.length > 1000/);

  // Proctoring fallback does not treat submitted/completed results within 4h as active
  assert.doesNotMatch(proctorRoutesSrc, /fourHoursAgo/);
});

test('9. Subjective handwritten images, marks_adjustments sync, and exam review endpoint completeness', () => {
  const evalOut = evaluateExamQuestions({
    questions: [
      { id: 'q-subj-1', question_type: 'subjective', positive_marks: 10, negative_marks: 0, topic: 'Physics' },
      { id: 'q-mcq-1', question_type: 'mcq_single', options: [{ text: 'Option A' }, { text: 'Option B' }], correct_answer: JSON.stringify(['Option A']), positive_marks: 4, negative_marks: 1 }
    ],
    answers: {
      'q-subj-1': { type: 'subjective', text: '', images: [{ secure_url: 'https://res.cloudinary.com/demo/image/upload/page1.jpg' }] },
      'q-mcq-1': { text: 'Option A' }
    },
    marksAdjustments: { 'q-subj-1': 7 }
  });

  assert.equal(evalOut.totalScore, 11);
  assert.equal(evalOut.unattemptedCount, 0);
  assert.equal(evalOut.evaluatedQuestions[0].is_attempted, true);
  assert.equal(evalOut.evaluatedQuestions[0].marks_awarded, 7);
  assert.equal(evalOut.evaluatedQuestions[1].is_correct, true);

  const validSubj = sanitizeExamResultUpdatePayload({
    subjective_scores: { 'q-subj-1': 8.5 },
    marks_adjustments: { 'q-subj-1': 8.5, ai_risk_score: 12 }
  });
  assert.equal(validSubj.valid, true);
  assert.equal(validSubj.payload.subjective_scores['q-subj-1'], 8.5);

  const badSubj = sanitizeExamResultUpdatePayload({ subjective_scores: { 'q-subj-1': 50000 } });
  assert.equal(badSubj.valid, false);

  const serverSrc = fs.readFileSync(path.resolve('server.js'), 'utf8');
  const revIdx = serverSrc.indexOf("app.get('/api/student/exams/:examId/review'");
  assert.ok(revIdx > 0);
  const revSlice = serverSrc.slice(revIdx, revIdx + 16000);
  assert.match(revSlice, /\.from\('questions'\)/);
  assert.match(revSlice, /marksAdjustments:\s*resultData\.marks_adjustments/);
  assert.match(revSlice, /attempt_number/);

  const snipIdx = serverSrc.indexOf('/snip-question');
  assert.ok(snipIdx > 0);
  const snipSlice = serverSrc.slice(snipIdx, snipIdx + 6000);
  assert.match(snipSlice, /positive_marks:\s*safeMarks/);
});

test('10. WAF strict media base64 validation, CSRF bearer tightening, and rate-limiter static bypass blocks', async () => {
  assert.equal(hasCsrfExemptBearerToken({ headers: { authorization: 'Bearer ' + 'z'.repeat(32) }, cookies: {} }), false);
  assert.equal(hasCsrfExemptBearerToken({ headers: { authorization: 'Bearer headerPart.payloadPart.signaturePart' }, cookies: {} }), true);

  assert.equal(extractCandidateIdentityKey({ headers: { 'x-session-id': 'tiny' } }), null);
  assert.ok(INSTANCE_ID.includes(`-${process.pid}-`), 'INSTANCE_ID must include process.pid to prevent PM2/cluster lease collisions');

  const csvRes = parseAndValidateQuestionsCsv(
    'question_text,question_type,correct_answer,positive_marks,negative_marks\n' +
    '"Find integer root of x^2 - 9 = 0",numerical_integer,3,0,0\n' +
    '"True or False question sample",true_false,true,2,0.5\n'
  );
  assert.equal(csvRes.ok, true);
  assert.equal(csvRes.validRows[0].positive_marks, 0);
  assert.equal(csvRes.validRows[1].question_type, 'true_false');

  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  try {
    const { isSafeMediaDataUri, inspectPayload } = await import('../middleware/inspectionEngine.js');
    const { isExamOrTelemetryRoute } = await import('../middleware/rateLimiters.js');

    assert.equal(isSafeMediaDataUri('data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=='), true);
    assert.equal(isSafeMediaDataUri('data:image/png;base64,iVBORw0KGgo=<script>alert(1)</script>'), false);
    assert.equal(isSafeMediaDataUri('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), false);
    assert.notEqual(inspectPayload({ name: 'data:image/png;base64,abc=<script>alert(1)</script>' }), null);

    assert.equal(isExamOrTelemetryRoute({ method: 'POST', originalUrl: '/api/verify-otp/bypass.png' }), false);
    assert.equal(isExamOrTelemetryRoute({ method: 'GET', originalUrl: '/api/admin/users' }), false);
    assert.equal(isExamOrTelemetryRoute({ method: 'GET', originalUrl: '/assets/logo.png' }), true);
  } finally {
    process.env.NODE_ENV = prevEnv;
  }

  const headersSrc = fs.readFileSync(path.resolve('middleware/securityHeaders.js'), 'utf8');
  assert.match(headersSrc, /getConfiguredConnectSources\(\)/);
  const scriptBlock = headersSrc.slice(headersSrc.indexOf('scriptSrc:'), headersSrc.indexOf('scriptSrcAttr:'));
  const connectBlock = headersSrc.slice(headersSrc.indexOf('connectSrc:'), headersSrc.indexOf('fontSrc:'));
  assert.equal(scriptBlock.includes("'unsafe-inline'"), false);
  assert.equal(connectBlock.includes('"https:"'), false);
  assert.equal(connectBlock.includes('"wss:"'), false);

  const paymentWebhookSrc = fs.readFileSync(path.resolve('backend/app/routes/paymentWebhookAdminRoutes.js'), 'utf8');
  assert.match(paymentWebhookSrc, /normalizedEventLower\.includes\('dispute'\)/);
  assert.match(paymentWebhookSrc, /normalizedEventLower\.includes\('chargeback'\)/);

  const tursoSrc = fs.readFileSync(path.resolve('backend/app/config/turso.js'), 'utf8');
  const tursoSvcSrc = fs.readFileSync(path.resolve('backend/app/services/ai/tursoService.js'), 'utf8');
  assert.match(tursoSrc, /export function getTursoClient\(\)/);
  assert.match(tursoSvcSrc, /getTursoClient\(\)/);
});

test('11. Round 2 scale & security hardening: sanitizer smuggling guard, batch audit chaining, policy coalescing, server scale fixes, and client jitter', async () => {
  const { sanitizeString } = await import('../middleware/inputSanitizer.js');
  assert.equal(
    sanitizeString('data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=='),
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=='
  );
  const smuggledDataUri = sanitizeString('data:image/png;base64,iVBORw0KGgo=<script>alert(1)</script> onclick=evil()');
  assert.equal(smuggledDataUri.includes('<script>'), false);
  assert.equal(smuggledDataUri.includes('data-blocked-onclick='), true);

  const prevRedisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevRedisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;

  const { auditLogQueue } = await import('../services/auditLogQueue.js');
  const { getEffectivePolicyForStudent, invalidateAccessPolicyCache } = await import('../services/accessPolicyService.js');

  try {
    const insertedRows = [];
    const makeAuditBuilder = () => {
      let pendingSelect = false;
      const builder = {
        select() {
          pendingSelect = true;
          return builder;
        },
        order() { return builder; },
        limit() { return builder; },
        maybeSingle() {
          if (pendingSelect) {
            const head = insertedRows.length > 0 ? insertedRows[insertedRows.length - 1] : null;
            return Promise.resolve({ data: head, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        insert(rows) {
          const batchArr = (Array.isArray(rows) ? rows : [rows]).map((r) => {
            const row = { id: insertedRows.length + 1, ...r };
            insertedRows.push(row);
            return row;
          });
          return {
            select: async () => ({ data: batchArr, error: null })
          };
        }
      };
      return builder;
    };

    const mockAuditClient = {
      from: () => makeAuditBuilder(),
      async rpc(name, { p_records } = {}) {
        assert.equal(name, 'append_signed_audit_batch');
        const head = insertedRows[insertedRows.length - 1];
        const expectedSignature = head?.signature || '';
        const expectedHash = head?.entry_hash || '';
        if (p_records[0]?.previous_signature !== expectedSignature || p_records[0]?.prev_hash !== expectedHash) {
          return { data: null, error: { code: '40001', message: 'AUDIT_CHAIN_HEAD_CHANGED' } };
        }
        for (const record of p_records) {
          insertedRows.push({ id: `log-${insertedRows.length + 1}`, seq_num: insertedRows.length + 1, ...record });
        }
        return {
          data: {
            inserted_count: p_records.length,
            seq_nums: p_records.map((_, index) => insertedRows.length - p_records.length + index + 1)
          },
          error: null
        };
      }
    };
    auditLogQueue.resetCache();
    auditLogQueue.lastAssignedTimestampMs = 0;

    await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        auditLogQueue.enqueue({
          eventType: 'SCALE_TEST_EVENT',
          description: `Concurrent audit event #${idx}`,
          userId: '00000000-0000-4000-8000-000000000001',
          ip: '203.0.113.10',
          userAgent: 'TestHarness/1.0'
        }, mockAuditClient)
      )
    );
    await auditLogQueue.drain(3000);

    assert.equal(insertedRows.length, 12);
    assert.ok(auditLogQueue.getStats().maxCapacity >= 50_000);
    const verification = verifyLogChainDetailed(insertedRows);
    assert.equal(verification.isValid, true);
    assert.equal(verification.refMismatches, 0);
    assert.equal(verification.sigMismatches, 0);
    assert.equal(verification.hashMismatches, 0);

    // Policy cache single-flight coalescing verification
    invalidateAccessPolicyCache();
    const queryCounts = {
      system_policies: 0,
      student_policy_overrides: 0,
      student_batch_enrollments: 0
    };
    const delayResolve = (value) => new Promise((r) => setTimeout(() => r(value), 10));
    const mockPolicyDb = {
      from(table) {
        if (Object.prototype.hasOwnProperty.call(queryCounts, table)) {
          queryCounts[table] += 1;
        }
        const b = {
          select() { return b; },
          eq() { return b; },
          maybeSingle() {
            if (table === 'system_policies') {
              return delayResolve({ data: { ai_chat_enabled: true, ai_daily_limit: 40 }, error: null });
            }
            return delayResolve({ data: null, error: null });
          },
          then(resolve) {
            return delayResolve({ data: [], error: null }).then(resolve);
          }
        };
        return b;
      }
    };

    const policyResults = await Promise.all(
      Array.from({ length: 10 }, () => getEffectivePolicyForStudent('stu-coalesce-100k', mockPolicyDb))
    );
    assert.equal(policyResults.length, 10);
    assert.equal(policyResults[0].aiDailyLimit, 40);
    assert.equal(queryCounts.system_policies, 1);
    assert.equal(queryCounts.student_policy_overrides, 1);
    assert.equal(queryCounts.student_batch_enrollments, 1);
  } finally {
    auditLogQueue.resetCache();
    auditLogQueue.setClient(null);
    invalidateAccessPolicyCache();
    if (prevRedisUrl !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevRedisUrl;
    if (prevRedisToken !== undefined) process.env.UPSTASH_REDIS_REST_TOKEN = prevRedisToken;
  }

  const serverSrc = fs.readFileSync(path.resolve('server.js'), 'utf8');
  const sitemapMatches = serverSrc.match(/app\.get\(\s*['"]\/sitemap\.xml['"]/g) || [];
  assert.equal(sitemapMatches.length, 1, 'Expected only one canonical /sitemap.xml route without static shadowing');
  assert.match(serverSrc, /EXIT_ON_UNHANDLED_REJECTION === 'true'/);
  assert.match(serverSrc, /examAccessMatrixCache\.getOrLoad/);
  assert.match(serverSrc, /batchWorkspaceSharedCache\.getOrLoad/);

  const liveOpsStart = serverSrc.indexOf("app.get('/api/admin/exams/:examId/live-ops'");
  assert.ok(liveOpsStart > 0);
  const liveOpsSlice = serverSrc.slice(liveOpsStart, liveOpsStart + 1400);
  assert.match(liveOpsSlice, /head:\s*true/);
  assert.match(liveOpsSlice, /count:\s*'exact'/);

  const activeSessStart = serverSrc.indexOf("app.get('/api/admin/proctoring/active-sessions'");
  assert.ok(activeSessStart > 0);
  const activeSessSlice = serverSrc.slice(activeSessStart, activeSessStart + 2500);
  assert.match(activeSessSlice, /\.range\(offset,\s*offset \+ limit - 1\)/);
  assert.match(activeSessSlice, /totalActive/);

  const proctorSrc = fs.readFileSync(path.resolve('backend/app/routes/proctoringRoutes.js'), 'utf8');
  assert.match(proctorSrc, /_policyReadCache/);

  const examUiSrc = fs.readFileSync(path.resolve('src/pages/student/ExamInterface.jsx'), 'utf8');
  assert.match(examUiSrc, /23000 \+ Math\.floor\(Math\.random\(\) \* 6000\)/);
  assert.match(examUiSrc, /13000 \+ Math\.floor\(Math\.random\(\) \* 5000\)/);

  const telemetryClientSrc = fs.readFileSync(path.resolve('src/lib/proctoringTelemetryClient.js'), 'utf8');
  assert.match(telemetryClientSrc, /800 \+ Math\.floor\(Math\.random\(\) \* 3200\)/);
});

test('12. Round 3 Audit: Payment identity/fail-closed activation, webhook events, blind-index lookup, outbox batching & CAS guards', async () => {
  // 1. Gateway network exceptions never reject uncaught from paymentService
  const throwingFetch = async () => {
    throw new Error('ECONNRESET upstream timeout');
  };
  const orderErr = await createGatewayOrder({
    gateway: 'stripe',
    amountPaise: 19900,
    currency: 'INR',
    receiptNo: 'AEGIS-REC-20260101-AABBCCDD',
    batch: { id: '11111111-1111-4111-8111-111111111111', title: 'Test Batch' },
    student: { id: '22222222-2222-4222-8222-222222222222', full_name: 'Candidate', email: 'c@example.com' },
    env: { STRIPE_SECRET_KEY: 'sk_test_mock_only' },
    fetchImpl: throwingFetch
  });
  assert.equal(orderErr.ok, false);
  assert.match(orderErr.error, /Failed to contact Stripe checkout API/i);

  const statusErr = await fetchGatewayPaymentStatus({
    gateway: 'razorpay',
    gatewayOrderId: 'order_mock123',
    expectedAmountPaise: 19900,
    expectedCurrency: 'INR',
    env: { RAZORPAY_KEY_ID: 'rzp_test_id', RAZORPAY_KEY_SECRET: 'rzp_test_sec' },
    fetchImpl: throwingFetch
  });
  assert.equal(statusErr.ok, false);
  assert.equal(statusErr.verified, false);
  assert.match(statusErr.error, /Failed to contact Razorpay/i);

  // Expired Stripe session resolves cleanly as status 'failed'
  const expiredStripeFetch = async () => ({
    ok: true,
    json: async () => ({
      id: 'cs_test_expired',
      amount_total: 19900,
      currency: 'inr',
      payment_status: 'unpaid',
      status: 'expired',
      client_reference_id: 'AEGIS-REC-20260101-AABBCCDD',
      metadata: { student_id: '22222222-2222-4222-8222-222222222222' }
    })
  });
  const expiredRes = await fetchGatewayPaymentStatus({
    gateway: 'stripe',
    gatewayOrderId: 'cs_test_expired',
    expectedAmountPaise: 19900,
    expectedCurrency: 'INR',
    expectedStudentId: '22222222-2222-4222-8222-222222222222',
    expectedReceiptNo: 'AEGIS-REC-20260101-AABBCCDD',
    env: { STRIPE_SECRET_KEY: 'sk_test_mock_only' },
    fetchImpl: expiredStripeFetch
  });
  assert.equal(expiredRes.ok, true);
  assert.equal(expiredRes.verified, false);
  assert.equal(expiredRes.status, 'failed');

  // 2. finalizeVerifiedPaymentOrder fails closed if both upsert and fallback insert fail to activate enrollment
  const invalidatedAccessStudents = [];
  const invalidatedExamCaches = [];
  const mockFailEnrollmentDb = {
    rpc: async () => ({ data: null, error: null }),
    from(table) {
      return {
        update() { return this; },
        upsert: async () => ({ error: { message: 'upsert denied' } }),
        insert: async () => ({ error: { message: 'insert denied' } }),
        select() { return this; },
        eq() { return this; },
        in() { return this; },
        maybeSingle: async () => {
          if (table === 'batch_payment_orders') {
            return {
              data: {
                id: '33333333-3333-4333-8333-333333333333',
                student_id: '22222222-2222-4222-8222-222222222222',
                batch_id: '11111111-1111-4111-8111-111111111111',
                gateway: 'stripe',
                status: 'verified'
              },
              error: null
            };
          }
          if (table === 'batches') {
            return { data: { id: '11111111-1111-4111-8111-111111111111', access_duration_days: 90 }, error: null };
          }
          return { data: null, error: null };
        }
      };
    }
  };
  const flowFail = createPaymentFlowService({
    supabaseAdmin: mockFailEnrollmentDb,
    decryptStudent: (s) => s,
    stripSqlLikeWildcards: (s) => s,
    invalidateAccessPolicyCache: (id) => invalidatedAccessStudents.push(id),
    invalidateExamAccessCaches: (examId, batchId) => invalidatedExamCaches.push({ examId, batchId }),
    paymentSecurityTelemetry: { ordersVerified: 0, autoRevocations: 0 },
    pushSecurityEvent: () => {},
    auditLogQueue: { enqueue: () => {} },
    outboundWebhookManager: { emit: async () => {} }
  });
  const failFinal = await flowFail.finalizeVerifiedPaymentOrder({
    order: {
      id: '33333333-3333-4333-8333-333333333333',
      student_id: '22222222-2222-4222-8222-222222222222',
      batch_id: '11111111-1111-4111-8111-111111111111',
      gateway: 'stripe'
    }
  });
  assert.equal(failFinal.ok, false);
  assert.match(failFinal.error, /enrollment failed to activate/i);

  const mockHealEnrollmentDb = {
    ...mockFailEnrollmentDb,
    from(table) {
      let op = 'select';
      return {
        update() { op = 'update'; return this; },
        upsert: async () => ({ error: null }),
        select() { return this; },
        eq() { return this; },
        in() { return this; },
        maybeSingle: async () => {
          if (table === 'batch_payment_orders') {
            if (op === 'update') {
              return { data: null, error: null };
            }
            return {
              data: {
                id: '33333333-3333-4333-8333-333333333333',
                student_id: '22222222-2222-4222-8222-222222222222',
                batch_id: '11111111-1111-4111-8111-111111111111',
                gateway: 'stripe',
                status: 'verified'
              },
              error: null
            };
          }
          if (table === 'batches') {
            return { data: { id: '11111111-1111-4111-8111-111111111111', access_duration_days: 30 }, error: null };
          }
          return { data: null, error: null };
        }
      };
    }
  };
  const flowOk = createPaymentFlowService({
    supabaseAdmin: mockHealEnrollmentDb,
    decryptStudent: (s) => s,
    stripSqlLikeWildcards: (s) => s,
    invalidateAccessPolicyCache: (id) => invalidatedAccessStudents.push(id),
    invalidateExamAccessCaches: (examId, batchId) => invalidatedExamCaches.push({ examId, batchId }),
    paymentSecurityTelemetry: { ordersVerified: 0, autoRevocations: 0 },
    pushSecurityEvent: () => {},
    auditLogQueue: { enqueue: () => {} },
    outboundWebhookManager: { emit: async () => {} }
  });
  const okHealed = await flowOk.finalizeVerifiedPaymentOrder({
    order: {
      id: '33333333-3333-4333-8333-333333333333',
      student_id: '22222222-2222-4222-8222-222222222222',
      batch_id: '11111111-1111-4111-8111-111111111111',
      gateway: 'stripe'
    }
  });
  assert.equal(okHealed.ok, true);
  assert.equal(okHealed.alreadyFinalized, true);
  assert.equal(invalidatedExamCaches.some((c) => c.batchId === '11111111-1111-4111-8111-111111111111'), true);

  // 3. Outbox pulls 50 items per batch and dispatches claims concurrently without shared state corruption
  let queriedLimit = 0;
  const dispatchedEmails = [];
  const sampleItems = Array.from({ length: 4 }, (_, i) => ({
    id: `outbox-${i}`,
    recipient_email: `student${i}@example.com`,
    template_type: 'STUDENT_LOGIN_OTP',
    payload: { fullName: `Student ${i}`, otp: '123456', expiresMinutes: 5 },
    status: 'PENDING',
    attempts: 0,
    max_attempts: 5,
    next_retry_at: '2020-01-01T00:00:00.000Z'
  }));
  const mockOutboxDb = {
    from() {
      let mode = 'select';
      let eqId = null;
      return {
        select() { return this; },
        update() { mode = 'update'; return this; },
        eq(_k, v) { if (_k === 'id') eqId = v; return this; },
        in() { return this; },
        lte() { return this; },
        lt() { return this; },
        order() { return this; },
        limit(n) {
          queriedLimit = n;
          return Promise.resolve({ data: sampleItems, error: null });
        },
        then(resolve) {
          if (mode === 'update') {
            return Promise.resolve({ data: [{ id: eqId }], error: null }).then(resolve);
          }
          return Promise.resolve({ data: sampleItems, error: null }).then(resolve);
        }
      };
    }
  };
  await processOutboxBatch(
    mockOutboxDb,
    async (mail) => {
      dispatchedEmails.push(mail.to);
    },
    { skipLease: true, drainCyclesRemaining: 0 }
  );
  assert.equal(queriedLimit, 50);
  assert.equal(dispatchedEmails.length, 4);

  // 4. Static structural invariants across updated routes & server
  const payRoutesSrc = fs.readFileSync(path.resolve('backend/app/routes/paymentRoutes.js'), 'utf8');
  assert.match(payRoutesSrc, /collectCandidateStudentUuids/);
  assert.match(payRoutesSrc, /serializeCheckoutOp\(`verify:/);
  assert.match(payRoutesSrc, /student:\s*\{\s*\.\.\.student,\s*id:\s*sId\s*\}/);
  assert.match(payRoutesSrc, /ensureActiveBatchEnrollment/);

  const webhookSrc = fs.readFileSync(path.resolve('backend/app/routes/paymentWebhookAdminRoutes.js'), 'utf8');
  assert.match(webhookSrc, /payment_intent\.payment_failed/);
  assert.match(webhookSrc, /checkout\.session\.expired/);
  assert.match(webhookSrc, /payment_user_dropped_webhook/);

  const aiRoutesSrc = fs.readFileSync(path.resolve('backend/app/routes/aiRoutes.js'), 'utf8');
  assert.match(aiRoutesSrc, /computeAiEmailBlindHash/);
  assert.match(aiRoutesSrc, /\.eq\('email_blind_hash',\s*blindHash\)/);
  assert.doesNotMatch(aiRoutesSrc, /maxPages\s*=\s*200/);
  assert.match(aiRoutesSrc, /escapeHtml\(process\.env\.ORG_NAME/);

  const batchRoutesSrc = fs.readFileSync(path.resolve('backend/app/routes/batchRoutes.js'), 'utf8');
  assert.match(batchRoutesSrc, /invalidateExamAccessCaches\?\.\(null,\s*id\)/);
  assert.match(batchRoutesSrc, /invalidateExamAccessCaches\?\.\(null,\s*bData\.id\)/);

  const superAdminSrc = fs.readFileSync(path.resolve('backend/app/routes/superAdminRoutes.js'), 'utf8');
  assert.match(superAdminSrc, /invalidateExamAccessCaches\?\.\(examId,\s*batchId\)/);

  const serverSrc = fs.readFileSync(path.resolve('server.js'), 'utf8');
  assert.match(serverSrc, /batchWorkspaceSharedCache\.invalidate\(`ws:\$\{String\(batchId\)\}`\)/);
  const subjDeleteIdx = serverSrc.indexOf("app.delete('/api/student/exams/:examId/subjective-image'");
  assert.ok(subjDeleteIdx > 0);
  const subjDeleteEnd = serverSrc.indexOf('// 3. Admin: Manage Candidates CRUD API Proxy', subjDeleteIdx);
  assert.ok(subjDeleteEnd > subjDeleteIdx);
  const subjDeleteSlice = serverSrc.slice(subjDeleteIdx, subjDeleteEnd);
  assert.match(subjDeleteSlice, /\.eq\('exam_id',\s*examId\)/);
  assert.match(subjDeleteSlice, /\.eq\('student_id',\s*studentId\)/);
  assert.match(subjDeleteSlice, /\.eq\('status',\s*'in_progress'\)/);
  assert.match(serverSrc, /retakeCandidateIds\s*=\s*Array\.from/);
  assert.match(serverSrc, /isExamSessionTokenRevoked\(examSessionToken,\s*id,\s*studentId\)/);
});
