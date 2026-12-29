/**
 * Automated Unit & Structural Invariant Tests — 100k Concurrent Scale,
 * Hacker Reverse-Engineering Hardening, and Student Exam Continuity
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { NatAwareDualBucketLimiter } from '../services/natAwareRateLimit.js';
import { hashVoucherCode } from '../services/paymentService.js';
import { evaluateSoarPlaybook } from '../services/soarEngine.js';
import {
  mergeExamAnswersPreservingSubjective,
  maskDobForPublicVerification,
  evaluateStudyMaterialRowAccess,
  evaluateBatchStudyMaterialRowAccess,
  isStudentAuthorizedForCloudinaryAsset,
  resolveExamProctoringFlags,
  normalizeExamProctoringWriteFields
} from '../services/securityHardeningHelpers.js';
import {
  enqueueOfflineDraft,
  getQueuedOfflineDraft,
  clearQueuedOfflineDraft,
  flushOfflineDraft
} from '../src/lib/offlineDraftQueue.js';
import {
  clearInMemoryAuthTokens,
  setInMemoryAuthTokens,
  getInMemoryDraftKeyMaterial,
  getInMemoryExamSessionToken
} from '../src/lib/authToken.js';

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('NatAwareDualBucketLimiter respects maxEntries bounds and preserves memory safety', () => {
  const limiter = new NatAwareDualBucketLimiter({
    windowMs: 60_000,
    identityMax: 10,
    ipMax: 100,
    maxEntries: 50
  });

  const now = Date.now();
  for (let i = 0; i < 100; i++) {
    limiter.check({ ip: `192.168.1.${i % 30}`, identityKey: `user_${i}`, nowMs: now });
  }

  assert.ok(limiter.buckets.size <= 50, `Bucket size ${limiter.buckets.size} should not exceed maxEntries 50`);
});

test('hashVoucherCode fails closed in production when pepper is absent or placeholder', () => {
  const origEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    assert.throws(
      () => hashVoucherCode('DISCOUNT50', ''),
      /High-entropy SERVER_SECRET or APP_HMAC_SECRET must be configured/
    );
    assert.throws(
      () => hashVoucherCode('DISCOUNT50', 'aegis_voucher_domain_v1'),
      /High-entropy SERVER_SECRET or APP_HMAC_SECRET must be configured/
    );

    const validHash = hashVoucherCode('DISCOUNT50', 'super-secure-production-pepper-secret-32chars');
    assert.ok(typeof validHash === 'string' && validHash.length === 64);
  } finally {
    process.env.NODE_ENV = origEnv;
  }
});

test('offlineDraftQueue supports polymorphic call signatures (object & positional)', async () => {
  const prevStorage = globalThis.localStorage;
  const prevSessionStorage = globalThis.sessionStorage;
  const prevWindow = globalThis.window;
  const prevExamTok = getInMemoryExamSessionToken();
  const prevDraftKey = getInMemoryDraftKeyMaterial();
  const mem = new Map();
  const sessionMem = new Map([['examSessionToken', 'offline-queue-unit-test-session-token-32chars']]);
  clearInMemoryAuthTokens();
  if (globalThis.window !== undefined) delete globalThis.window;
  globalThis.localStorage = {
    get length() { return mem.size; },
    key: (i) => Array.from(mem.keys())[i] || null,
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, String(v)); },
    removeItem: (k) => { mem.delete(k); }
  };
  globalThis.sessionStorage = {
    getItem: (k) => (sessionMem.has(k) ? sessionMem.get(k) : null),
    setItem: (k, v) => { sessionMem.set(k, String(v)); },
    removeItem: (k) => { sessionMem.delete(k); }
  };

  try {
    const examId = 'exam-polymorphic-test-1';
    const draftId = 'draft-polymorphic-test-1';
    const answers = { q1: 'A', q2: 'B' };

    const posOk = await enqueueOfflineDraft(examId, draftId, { answers, currentIndex: 1 });
    assert.equal(posOk, true);
    assert.equal(mem.size, 0, 'Answer data must never use plaintext localStorage.');
    const queued1 = await getQueuedOfflineDraft(examId, draftId);
    assert.ok(queued1);
    assert.equal(queued1.examId, examId);
    assert.equal(queued1.draftId, draftId);

    await clearQueuedOfflineDraft(examId, draftId);
    const cleared1 = await getQueuedOfflineDraft(examId, draftId);
    assert.equal(cleared1, null);

    const objOk = await enqueueOfflineDraft({ examId, draftId, answers, currentIndex: 2 });
    assert.equal(objOk, true);
    const queued2 = await getQueuedOfflineDraft(examId, draftId);
    assert.ok(queued2);
    assert.equal(queued2.currentIndex, 2);

    let synced = false;
    const flushRes = await flushOfflineDraft({
      examId,
      draftId,
      sendFn: async (payload) => {
        synced = true;
        assert.deepEqual(payload.answers, answers);
        return { ok: true, status: 200 };
      }
    });

    assert.equal(flushRes.flushed, true);
    assert.equal(synced, true);
    const remaining = await getQueuedOfflineDraft(examId, draftId);
    assert.equal(remaining, null);

    const expiredDraftId = 'draft-polymorphic-expired';
    assert.equal(await enqueueOfflineDraft({ examId, draftId: expiredDraftId, answers, revision: 7 }), true);
    const expired = await flushOfflineDraft({
      examId,
      draftId: expiredDraftId,
      sendFn: async () => ({ ok: false, status: 409 })
    });
    assert.equal(expired.expiredOrClosed, true);
    assert.match(expired.receiptCode, /^AEGIS-[A-F0-9]{8}-[A-Z0-9]{5}$/);
    assert.equal(await getQueuedOfflineDraft(examId, expiredDraftId), null);
  } finally {
    setInMemoryAuthTokens({ examSessionToken: prevExamTok, draftKeyMaterial: prevDraftKey });
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
    if (prevSessionStorage === undefined) delete globalThis.sessionStorage;
    else globalThis.sessionStorage = prevSessionStorage;
  }
});

test('advancedRateLimiter derives server fingerprint, batches Redis pipeline, and protects exam routes', () => {
  const src = readRel('middleware/advancedRateLimiter.js');
  assert.equal(src.includes("req.headers['x-fingerprint']"), false, 'Must never trust spoofable x-fingerprint header');
  assert.ok(src.includes('executeRedisPipeline'), 'Must batch Redis commands into single pipeline');
  assert.ok(src.includes('isExamContinuityPath'), 'Must exempt exam continuity routes from shared NAT IP exhaustion');
  assert.ok(src.includes('MAX_RATE_LIMIT_CACHE_ENTRIES = 100_000'));
});

test('aiAnomalyShield and aiThreatPredictor skip blocking remote Redis velocity on exam continuity paths', () => {
  const shieldSrc = readRel('middleware/aiAnomalyShield.js');
  const predSrc = readRel('services/aiThreatPredictor.js');
  assert.ok(shieldSrc.includes('skipRemoteVelocity: isExamContinuityPath'));
  assert.ok(predSrc.includes('skipRemoteVelocity = false'));
  assert.ok(predSrc.includes('!skipRemoteVelocity'));
});

test('blockManager and rateLimiterService harden IP extraction and telemetry memory', () => {
  const bmSrc = readRel('middleware/blockManager.js');
  const rlSrc = readRel('services/rateLimiterService.js');
  assert.ok(bmSrc.includes('activeBlockedIps: Array.from(ramBlocklistCache.keys()).slice(0, 250)'));
  assert.ok(bmSrc.includes('lastBlockManagerError = err?.message || String(err)'));
  assert.ok(rlSrc.includes('extractRealClientIp(req)'));
  assert.equal(rlSrc.includes("req.headers['cf-connecting-ip']"), false, 'Must not read raw spoofable cf-connecting-ip header directly');
});

test('backend routes fix effectiveStudentId enrollment, chunked analytics, and bounded queries', () => {
  const batchSrc = readRel('backend/app/routes/batchRoutes.js');
  const superSrc = readRel('backend/app/routes/superAdminRoutes.js');
  const proctorSrc = readRel('backend/app/routes/proctoringRoutes.js');
  assert.ok(batchSrc.includes('student_id: effectiveStudentId'));
  assert.equal(batchSrc.includes('student_id: sId'), false, 'Batch enrollment must always use resolved effectiveStudentId');
  assert.ok(superSrc.includes('CHUNK_SIZE = 200'));
  assert.ok(proctorSrc.includes(".eq('exam_id', examId).limit(5000)"));
});

test('server.js bounds resendClientPool, replaces Math.random relay ID, removes stale bun.lock scan, and uses NAT-safe student IP ceilings', () => {
  const srvSrc = readRel('server.js');
  assert.ok(srvSrc.includes('setBoundedMapEntry(resendClientPool, apiKey, new Resend(apiKey), 500)'));
  assert.ok(srvSrc.includes("crypto.randomBytes(4).toString('hex')"));
  assert.equal(srvSrc.includes('hasBunLock'), false);
  // Ensure school exam halls sharing a NAT IP are never throttled at 5 or 10 requests/min on student login/OTP/scorecard
  assert.ok(srvSrc.includes("ipPrefix: 'student_otp:ip',\n    targetPrefix: 'student_otp:app',\n    ipMax: Number(process.env.AUTH_NAT_IP_MAX_PER_MIN) || 600") ||
            srvSrc.includes("ipPrefix: 'student_otp:ip',\r\n    targetPrefix: 'student_otp:app',\r\n    ipMax: Number(process.env.AUTH_NAT_IP_MAX_PER_MIN) || 600"));
  assert.ok(srvSrc.includes("ipPrefix: 'dob_login:ip'") && !srvSrc.includes("ipPrefix: 'dob_login:ip',\n      targetPrefix: 'dob_login:app',\n      ipMax: 10"));
  assert.ok(srvSrc.includes("ipPrefix: 'pub_scorecard:ip'") && !srvSrc.includes("ipPrefix: 'pub_scorecard:ip',\n      targetPrefix: 'pub_scorecard:global',\n      ipMax: 15"));
  assert.ok(srvSrc.includes("ipPrefix: 'apply_student:ip'") && !srvSrc.includes("ipPrefix: 'apply_student:ip',\n    targetPrefix: 'apply_student:email',\n    ipMax: 5"));
});

test('Migration 47 SQL locks down active_visitor_sessions RLS and adds 100k composite indexes', () => {
  const sqlPath = path.join(ROOT, 'supabase/migrations/47_rls_telemetry_lockdown_and_scale_indexes.sql');
  assert.ok(fs.existsSync(sqlPath), 'Migration 47 must exist');
  const content = fs.readFileSync(sqlPath, 'utf8');

  assert.ok(content.includes('DROP POLICY IF EXISTS "anon_read_active_sessions"'));
  assert.ok(content.includes('idx_exam_results_exam_student_status'));
  assert.ok(content.includes('idx_exam_results_student_exam_started'));
  assert.ok(content.includes('idx_sbe_batch_status_student'));
  assert.ok(content.includes('idx_pa_student_exam_status'));
  assert.ok(content.includes('idx_elr_student_exam_status'));
  assert.ok(content.includes('idx_questions_exam_order'));
});

test('SOAR engine never IP-bans shared school NAT routers on student exam/login paths, while banning admin/canary probes', async () => {
  let bannedIps = [];
  const banIpFn = async (ip) => {
    bannedIps.push(ip);
    return true;
  };

  // Student exam path mistypes/anomalies must NOT ban shared campus NAT IP
  const examOutcome = await evaluateSoarPlaybook({
    ip_address: '198.51.100.44',
    alert_type: 'AUTH_BRUTE_FORCE',
    severity: 'critical',
    threat_score: 95,
    description: 'Repeated failure on exam login behind school NAT',
    endpoint: '/api/student/login',
    metadata: { path: '/api/student/login' }
  }, { banIpFn });
  assert.equal(examOutcome.actionsTaken.includes('AUTO_BAN_IP'), false);
  assert.equal(bannedIps.length, 0);

  // Canary / SQLi attack on non-exam path MUST still auto-ban IP
  const attackOutcome = await evaluateSoarPlaybook({
    ip_address: '198.51.100.99',
    alert_type: 'CANARY_TRAP_TRIGGERED',
    severity: 'critical',
    threat_score: 98,
    description: 'Honeytrap endpoint accessed',
    endpoint: '/.env.production',
    metadata: { path: '/.env.production' }
  }, { banIpFn });
  assert.equal(attackOutcome.actionsTaken.includes('AUTO_BAN_IP'), true);
  assert.deepEqual(bannedIps, ['198.51.100.99']);

  const idsSrc = readRel('middleware/idsWatcher.js');
  assert.ok(idsSrc.includes('isStudentNatAuthPath'));
  assert.ok(idsSrc.includes('autoBanExempt: isStudentNatAuthPath'));
});

test('Codebase hygiene, CSP frameAncestors, public CSRF, and brand refactoring invariants hold', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'public/assets/aistudio')), false, 'Orphan aistudio assets folder must be deleted');

  const secHdrSrc = readRel('middleware/securityHeaders.js');
  assert.equal(secHdrSrc.includes('aistudio.google.com'), false, 'CSP frameAncestors must not trust aistudio.google.com');

  const srvSrc = readRel('server.js');
  assert.ok(srvSrc.includes("'/api/public/verify-scorecard'"), 'Public scorecard verification must bypass CSRF block when unauthenticated');
  assert.ok(srvSrc.includes("'/api/contact'"), 'Public contact form must bypass CSRF block when unauthenticated');

  const verifyViewSrc = readRel('src/pages/public/VerifyScorecardSearch.jsx');
  assert.ok(verifyViewSrc.includes("apiClient('/api/public/verify-scorecard'"));

  const profileSrc = readRel('src/pages/student/StudentProfile.jsx');
  assert.equal(/\bfetch\s*\(/.test(profileSrc), false, 'StudentProfile should use centralized apiClient with credentials/CSRF');

  const chatSrc = readRel('src/components/HRTAChat/HRTAChat.jsx');
  const cssSrc = readRel('src/index.css');
  assert.equal(/GeminiMidnightCanvas|GeminiStarMark|animate-gemini/i.test(chatSrc + cssSrc), false);
});

test('Reverse-engineered exam & auth exploits are blocked (subjective injection, submit crash, attemptNumber spoofing, token confusion)', () => {
  // 1. Subjective answer injection bypass & prototype pollution must be rejected
  const maliciousPayload = Object.create(null);
  maliciousPayload.q_subj = {
    type: 'subjective',
    text: 'Student typed explanation',
    images: [{ id: 'fake', secure_url: 'https://evil.example/cheat.png', public_id: 'fake' }]
  };
  maliciousPayload._internal_score = 999;
  Object.defineProperty(maliciousPayload, 'constructor', {
    value: { prototype: { admin: true } },
    enumerable: true
  });

  const mergedNoExisting = mergeExamAnswersPreservingSubjective({}, maliciousPayload);
  assert.equal(mergedNoExisting.q_subj.text, 'Student typed explanation');
  assert.deepEqual(mergedNoExisting.q_subj.images, [], 'Untrusted client subjective images[] must be dropped even when DB has none');
  assert.equal(mergedNoExisting._internal_score, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(mergedNoExisting, 'constructor'), false);

  const serverExisting = {
    q_subj: {
      type: 'subjective',
      text: 'Old text',
      images: [{ id: 'real-1', secure_url: 'https://res.cloudinary.com/demo/image/upload/page1.jpg' }]
    }
  };
  const mergedWithExisting = mergeExamAnswersPreservingSubjective(serverExisting, maliciousPayload);
  assert.equal(mergedWithExisting.q_subj.images.length, 1);
  assert.equal(mergedWithExisting.q_subj.images[0].id, 'real-1');

  // 2. Server.js submit crash fix + locking + accommodations + token purpose separation
  const srvSrc = readRel('server.js');
  assert.equal(srvSrc.includes('Math.max(0, totalScore)'), false, 'Undefined totalScore ReferenceError in submit-exam must stay fixed');
  assert.ok(srvSrc.includes("return await withSubjectiveLock(`draft:${targetDraftId}`, async () => {"), 'submit-exam must acquire per-draft mutex');
  assert.ok(srvSrc.includes("purpose: 'subjective_upload'"), 'Subjective upload token must enforce dedicated purpose');
  assert.ok(srvSrc.includes("const NON_SESSION_JWT_PURPOSES = new Set(["));
  for (const purpose of ['mfa_setup', 'mfa_verify', 'mfa_temp', 'scorecard', 'scorecard_verify', 'subjective_upload', 'email_verify', 'password_reset']) {
    assert.ok(srvSrc.includes(`'${purpose}'`), `NON_SESSION_JWT_PURPOSES must include ${purpose}`);
  }
  assert.equal(srvSrc.includes('Number(req.query?.attemptNumber)'), false, '/api/exams/:id/questions must compute authoritativeAttemptNumber from DB');
});

test('Public scorecard verification masks full DOB credential while preserving birth year', () => {
  assert.equal(maskDobForPublicVerification('2008-05-14'), '**/**/2008');
  assert.equal(maskDobForPublicVerification('14-05-2008'), '**/**/2008');
  assert.equal(maskDobForPublicVerification('14/05/2008'), '**/**/2008');
  assert.equal(maskDobForPublicVerification('1999-12-31T00:00:00Z'), '**/**/1999');
  assert.equal(maskDobForPublicVerification('invalid-date'), null);
  assert.equal(maskDobForPublicVerification(null), null);

  const srvSrc = readRel('server.js');
  assert.ok(srvSrc.includes('dob_masked: dobMasked'), 'public-verify response must expose dob_masked rather than raw dob');
  assert.equal(srvSrc.includes('dob: decryptedStudent.date_of_birth || decryptedStudent.dob || null'), false, 'public-verify must never leak full DOB login secret');

  const viewSrc = readRel('src/pages/public/ScorecardVerificationView.jsx');
  assert.ok(viewSrc.includes('student.dob_masked'));
});

test('Cloudinary asset authorization enforces target_student_id, batch enrollment, and multi-exam image reuse', async () => {
  // Pure helper invariants
  assert.equal(evaluateStudyMaterialRowAccess({ row: { id: 'm1', status: 'draft' }, hasBatchAccess: true }), false);
  assert.equal(evaluateStudyMaterialRowAccess({ row: { id: 'm2' } }), true); // Legacy minimal schema
  assert.equal(evaluateStudyMaterialRowAccess({ row: { id: 'm3', batch_id: 'b1' }, hasBatchAccess: false }), false);
  assert.equal(evaluateStudyMaterialRowAccess({ row: { id: 'm4', batch_id: 'b1', is_public: true }, hasBatchAccess: false }), true);
  assert.equal(evaluateStudyMaterialRowAccess({ row: { id: 'm5', batch_id: 'b1', is_public: true, target_student_id: 'stu-A' }, hasBatchAccess: true, matchesTargetStudent: false }), false);

  assert.equal(evaluateBatchStudyMaterialRowAccess({ row: { id: 'bm1', batch_id: 'b1', target_student_id: 'stu-A' }, hasBatchAccess: true, matchesTargetStudent: false }), false);
  assert.equal(evaluateBatchStudyMaterialRowAccess({ row: { id: 'bm1', batch_id: 'b1', target_student_id: 'stu-A' }, hasBatchAccess: true, matchesTargetStudent: true }), true);
  assert.equal(evaluateBatchStudyMaterialRowAccess({ row: { id: 'bm2', batch_id: 'b1', target_student_id: null }, hasBatchAccess: true }), true);

  // Mock Supabase builder supporting chained filters & limit/maybeSingle
  const makeMockDb = (tableData) => ({
    from: (table) => {
      const filters = [];
      const builder = {
        select: () => builder,
        eq: (col, val) => {
          filters.push((row) => String(row?.[col] ?? '') === String(val ?? ''));
          return builder;
        },
        ilike: () => builder,
        limit: () => builder,
        maybeSingle: async () => {
          const rows = (tableData[table] || []).filter((r) => filters.every((fn) => fn(r)));
          return { data: rows[0] || null, error: null };
        },
        then: (resolve, reject) => {
          const rows = (tableData[table] || []).filter((r) => filters.every((fn) => fn(r)));
          return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
        }
      };
      return builder;
    }
  });

  const sharedMaterialUrl = 'https://res.cloudinary.com/demo/image/upload/v1/notes/personal_sheet.pdf';
  const reusedQuestionImg = 'https://res.cloudinary.com/demo/image/upload/v1/diagrams/circuit.png';

  const db = makeMockDb({
    subjective_uploads: [],
    students: [],
    questions: [
      { exam_id: 'exam-draft-other', image_url: reusedQuestionImg },
      { exam_id: 'exam-enrolled', image_url: reusedQuestionImg }
    ],
    study_materials: [],
    batch_study_materials: [
      { id: 'bm-private', batch_id: 'batch-1', target_student_id: 'stu-owner', file_url: sharedMaterialUrl }
    ],
    batches: [],
    course_batches: []
  });

  // Same-batch peer stu-intruder must be denied access to stu-owner's targeted file
  const intruderAllowed = await isStudentAuthorizedForCloudinaryAsset({
    callerId: 'stu-intruder',
    role: 'student',
    cleanUrl: sharedMaterialUrl,
    publicIdWithExt: 'notes/personal_sheet.pdf',
    isAdminRoleFn: () => false,
    supabaseAdmin: db,
    stripSqlLikeWildcardsFn: (s) => s,
    isStudentAuthorizedForExamFn: async () => false,
    hasStudentBatchAccessFn: async (_sid, bid) => bid === 'batch-1',
    areStudentIdentitiesMatchingFn: async (a, b) => a === b
  });
  assert.equal(intruderAllowed, false, 'Enrolled peer must not access batch material targeted to another student');

  // Target owner must be allowed
  const ownerAllowed = await isStudentAuthorizedForCloudinaryAsset({
    callerId: 'stu-owner',
    role: 'student',
    cleanUrl: sharedMaterialUrl,
    publicIdWithExt: 'notes/personal_sheet.pdf',
    isAdminRoleFn: () => false,
    supabaseAdmin: db,
    stripSqlLikeWildcardsFn: (s) => s,
    isStudentAuthorizedForExamFn: async () => false,
    hasStudentBatchAccessFn: async (_sid, bid) => bid === 'batch-1',
    areStudentIdentitiesMatchingFn: async (a, b) => a === b
  });
  assert.equal(ownerAllowed, true, 'Target student in batch must access their targeted material');

  // Student enrolled in second exam sharing diagram URL must succeed even when first row denies
  const diagramAllowed = await isStudentAuthorizedForCloudinaryAsset({
    callerId: 'stu-exam2',
    role: 'student',
    cleanUrl: reusedQuestionImg,
    publicIdWithExt: 'diagrams/circuit.png',
    isAdminRoleFn: () => false,
    supabaseAdmin: db,
    stripSqlLikeWildcardsFn: (s) => s,
    isStudentAuthorizedForExamFn: async (_sid, eid) => eid === 'exam-enrolled',
    hasStudentBatchAccessFn: async () => false,
    areStudentIdentitiesMatchingFn: async (a, b) => a === b
  });
  assert.equal(diagramAllowed, true, 'Student enrolled in second exam reusing image_url must be authorized');

  const srvSrc = readRel('server.js');
  const assetHelperCalls = (srvSrc.match(/await isStudentAuthorizedForCloudinaryAsset\(/g) || []).length;
  assert.equal(assetHelperCalls, 2, 'Both /api/sign-url and /api/assets/secure-stream must share isStudentAuthorizedForCloudinaryAsset');
});

test('Proctoring policy engine resolves Live-only, AI, Strict-only, and Standard exams identically across stack', () => {
  // 1. Live WebRTC/Face ON with AI Vision OFF must keep proctoring active (no silent shutoff)
  const liveOnly = resolveExamProctoringFlags({
    enable_proctoring: true,
    enable_ai_proctoring: false,
    strict_mode: true,
    is_proctored: false
  });
  assert.deepEqual(liveOnly, {
    proctoringEnabled: true,
    aiProctoringEnabled: false,
    strictModeEnabled: true
  });

  // 2. Strict CBT without camera must keep camera/AI off while keeping strictModeEnabled true
  const strictOnly = resolveExamProctoringFlags({
    enable_proctoring: false,
    enable_ai_proctoring: true,
    strict_mode: true
  });
  assert.deepEqual(strictOnly, {
    proctoringEnabled: false,
    aiProctoringEnabled: false,
    strictModeEnabled: true
  });

  // 3. All off -> nothing activates (students not trapped in fullscreen or camera)
  const allOff = resolveExamProctoringFlags({
    enable_proctoring: false,
    enable_ai_proctoring: false,
    strict_mode: false
  });
  assert.deepEqual(allOff, {
    proctoringEnabled: false,
    aiProctoringEnabled: false,
    strictModeEnabled: false
  });

  // 4. Webcam proctoring without fullscreen strict_mode
  const camRelaxed = resolveExamProctoringFlags({
    enable_proctoring: true,
    enable_ai_proctoring: true,
    strict_mode: false
  });
  assert.deepEqual(camRelaxed, {
    proctoringEnabled: true,
    aiProctoringEnabled: true,
    strictModeEnabled: false
  });

  // 5. Outgoing writes normalize schema columns cleanly without emitting nonexistent is_proctored
  const writeCreate = normalizeExamProctoringWriteFields({ enable_proctoring: false }, { applyDefaults: true });
  assert.deepEqual(writeCreate, {
    enable_proctoring: false,
    enable_ai_proctoring: false,
    strict_mode: false
  });
  assert.equal(Object.prototype.hasOwnProperty.call(writeCreate, 'is_proctored'), false);

  const writePartial = normalizeExamProctoringWriteFields({ enable_proctoring: true, enable_ai_proctoring: false }, { applyDefaults: false });
  assert.deepEqual(writePartial, {
    enable_proctoring: true,
    enable_ai_proctoring: false
  });
});

test('Proctoring activation bypasses and split-brain checks remain closed across frontend and backend', () => {
  const instructionsSrc = readRel('src/pages/student/ExamInstructions.jsx');
  assert.equal(instructionsSrc.includes("cachedProctoring !== 'false'"), false, 'sessionStorage proctoring bypass must remain removed');
  assert.ok(instructionsSrc.includes('resolveExamProctoringFlags'));

  const routesSrc = readRel('backend/app/routes/proctoringRoutes.js');
  assert.equal(routesSrc.includes('enable_proctoring, enable_ai_proctoring, is_proctored, proctoring_config'), false, 'Nonexistent DB columns must not be selected on exams');
  assert.ok(routesSrc.includes('resolveExamProctoringFlags'));

  const srvSrc = readRel('server.js');
  assert.ok(srvSrc.includes('normalizeExamProctoringWriteFields'));
  assert.ok(srvSrc.includes('const proctorFlags = resolveExamProctoringFlags(exam);'));

  const terminalSrc = readRel('src/pages/student/ExamInterface.jsx');
  assert.ok(terminalSrc.includes('if (!examProctorFlags.strictModeEnabled)'));
  assert.ok(terminalSrc.includes('{isStrictModeActive && !isFullscreen && ('));
  assert.ok(terminalSrc.includes('if (isAiProctoringActive) {'));
  assert.ok(terminalSrc.includes('isDesktopScreenCapable && !screenStreamRef.current'));

  const createExamSrc = readRel('src/pages/admin/CreateExam.jsx');
  assert.ok(createExamSrc.includes('normalizeExamProctoringWriteFields'), 'CreateExam.jsx must normalize outgoing proctoring flags');

  for (const relPath of [
    'src/pages/student/ExamLogin.jsx',
    'src/pages/student/ExamFaceVerification.jsx',
    'src/components/proctoring/SystemCheckGate.jsx',
    'src/pages/admin/AdminDashboard.jsx',
    'src/pages/admin/EditExam.jsx'
  ]) {
    assert.ok(readRel(relPath).includes('resolveExamProctoringFlags'), `${relPath} must use canonical resolveExamProctoringFlags`);
  }
});

test('Migration 48 reconciles critical schema parity, ON CONFLICT unique constraints, and broken server queries', () => {
  const srvSrc = readRel('server.js');
  assert.equal(srvSrc.includes(", 'completed_at'") || srvSrc.includes(', completed_at'), false, 'exam_results batch dashboard must query submitted_at rather than nonexistent completed_at');
  assert.equal(srvSrc.includes(".select('id, full_name, application_id, study_streak')"), false, 'resolveStudentIdentity must not select study_streak if missing on minimal schema');
  assert.equal(srvSrc.includes(".from('published_exams')\n        .select('id, title, description, subject, duration_minutes, exam_type"), false, '/api/student/exams-overview must query exams directly cleanly');

  const m48 = readRel('supabase/migrations/48_complete_schema_and_constraint_reconciliation.sql');
  for (const requiredToken of [
    'ADD COLUMN IF NOT EXISTS start_datetime TIMESTAMPTZ',
    'ADD COLUMN IF NOT EXISTS mfa_secret TEXT',
    'uq_personal_assignments_student_exam',
    'uq_proctor_locks_student_exam',
    'CREATE TABLE IF NOT EXISTS public.audit_logs',
    'CREATE TABLE IF NOT EXISTS public.batch_students',
    'CREATE TABLE IF NOT EXISTS public.login_logs',
    'CREATE TABLE IF NOT EXISTS public.mail_logs',
    'ADD COLUMN IF NOT EXISTS is_resolved BOOLEAN DEFAULT false',
    'ADD COLUMN IF NOT EXISTS proctoring_strictness TEXT',
    'DROP VIEW IF EXISTS public.published_exams'
  ]) {
    assert.ok(m48.includes(requiredToken), `Migration 48 must include ${requiredToken}`);
  }

  assert.equal(/\bsupabase\s*\.\s*from\(\s*['"`]login_logs['"`]\s*\)/.test(srvSrc), false, 'resolveGeoLocationAndUpdate must use supabaseAdmin instead of anon supabase client');
});



