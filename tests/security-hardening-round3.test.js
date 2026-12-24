import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  sanitizeExamForCandidate,
  isTrustedCorsOrigin,
  isTrustedServerHost,
  sanitizeEmailHtmlBody,
  isSafeEmailFormat,
  trimTrailingSlashes
} from '../services/securityUtils.js';
import {
  parseCloudinaryAssetPath,
  signCloudinaryAssetUrl,
  resolvePrivateMediaUrl,
  signSubjectiveAnswersMedia,
  isCloudinaryAssetUrl
} from '../services/securityHardeningHelpers.js';
import { sanitizeBroadcastMessage } from '../services/liveExamOpsService.js';
import { sanitizeImportCell, parseAndValidateStudentsCsv } from '../services/bulkImportService.js';
import { redactWebhookPayload } from '../services/paymentTelemetryService.js';
import { sanitizeString } from '../middleware/inputSanitizer.js';
import { sanitizeSvgContent } from '../src/lib/svgSanitizer.js';
import { isExamOrTelemetryRoute, heavyUploadPreParseLimiter } from '../middleware/rateLimiters.js';
import {
  calculateServerOrderPricing
} from '../services/paymentService.js';
import { createPaymentFlowService } from '../backend/app/services/paymentFlowService.js';
import { isOpenPublishedExamFallbackAllowed } from '../services/examAccessFallback.js';
import proctoringRoutes from '../backend/app/routes/proctoringRoutes.js';

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('1. proctoringRoutes loads cleanly and verifyStudentExamAccess does not re-declare assignRes', () => {
  assert.ok(proctoringRoutes);
  const src = readRel('backend/app/routes/proctoringRoutes.js');
  const assignDeclMatches = src.match(/\bconst\s+\[[^\]]*\bassignRes\b/g) || [];
  assert.equal(assignDeclMatches.length, 1);
  assert.ok(readRel('package.json').includes('--experimental-vm-modules'));
});

test('open published-exam fallback fails closed when any restriction lookup errors', () => {
  const examMetaRes = { data: { id: 'exam-1', status: 'published' }, error: null };
  const restrictionTables = ['exam_batch_access', 'exam_assignments', 'personal_assignments'];

  for (const failedTable of restrictionTables) {
    const restrictionResults = restrictionTables.map((table) => ({
      data: [],
      error: table === failedTable ? new Error(`${table} lookup failed`) : null
    }));
    assert.equal(
      isOpenPublishedExamFallbackAllowed(examMetaRes, restrictionResults),
      false,
      `${failedTable} lookup errors must not make an exam unrestricted`
    );
  }

  assert.equal(isOpenPublishedExamFallbackAllowed(examMetaRes, restrictionTables.map(() => ({ data: [], error: null }))), true);
});

test('2. sanitizeExamForCandidate strips source_pdf_url and source_pdf_state', () => {
  const clean = sanitizeExamForCandidate({
    id: 'exam-1',
    title: 'Mock 1',
    secret_code: 'SEC',
    solution_pdf_url: 'https://res.cloudinary.com/demo/raw/authenticated/sol.pdf',
    source_pdf_url: 'https://res.cloudinary.com/demo/raw/authenticated/paper.pdf',
    source_pdf_state: { currentPage: 3 }
  });
  assert.equal(clean.id, 'exam-1');
  assert.equal(clean.secret_code, undefined);
  assert.equal(clean.solution_pdf_url, undefined);
  assert.equal(clean.source_pdf_url, undefined);
  assert.equal(clean.source_pdf_state, undefined);
});

test('3. isTrustedCorsOrigin blocks untrusted wildcard subdomains unless explicitly opted in, and server host rejects prod .run.app', () => {
  const env = { PRIMARY_DOMAIN: 'https://exam.university.edu' };
  assert.equal(isTrustedCorsOrigin('https://exam.university.edu', { env, isDevEnv: false }), true);
  assert.equal(isTrustedCorsOrigin('https://www.exam.university.edu', { env, isDevEnv: false }), true);
  assert.equal(isTrustedCorsOrigin('https://blogs.exam.university.edu', { env, isDevEnv: false }), false);
  assert.equal(
    isTrustedCorsOrigin('https://blogs.exam.university.edu', {
      env: { ...env, ALLOW_PRIMARY_DOMAIN_SUBDOMAINS: 'true' },
      isDevEnv: false
    }),
    true
  );
  assert.equal(isTrustedServerHost('evil.a.run.app', { env: {}, isDevEnv: false }), false);
});

test('4. svgSanitizer blocks protocol-relative //evil.com URLs while keeping safe single-slash paths', () => {
  const dirty = '<svg xmlns="http://www.w3.org/2000/svg"><a href="//evil.example/phish"><rect width="10" height="10"/></a><a href="/safe/page"><circle r="4"/></a></svg>';
  assert.equal(sanitizeSvgContent(dirty), '');
  const cleaned = sanitizeSvgContent(dirty, { domPurify: { isSupported: true, sanitize: (s) => s } });
  assert.equal(cleaned.includes('//evil.example'), false);
  assert.equal(cleaned.includes('/safe/page'), true);
});

test('5. Multi-MB upload paths are gated by heavyUploadPreParseLimiter and not broadly skipped by apiLimiter', () => {
  assert.equal(typeof heavyUploadPreParseLimiter, 'function');
  assert.equal(isExamOrTelemetryRoute({ method: 'POST', originalUrl: '/api/subjective-paper/upload' }), false);
  assert.equal(isExamOrTelemetryRoute({ method: 'POST', originalUrl: '/api/student/exams/subjective-upload' }), false);
  assert.equal(isExamOrTelemetryRoute({ method: 'POST', originalUrl: '/api/subjective-paper/finish-session' }), true);
});

test('6. ensureActiveBatchEnrollment preserves existing active expires_at and computes duration expiry when omitted', async () => {
  const upserts = [];
  const existingExpiry = '2027-06-01T00:00:00.000Z';

  const makeMockDb = (priorRow) => ({
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        maybeSingle: async () => {
          if (table === 'student_batch_enrollments') {
            return { data: priorRow, error: null };
          }
          if (table === 'batches') {
            return { data: { id: 'b1', access_duration_days: 30 }, error: null };
          }
          return { data: null, error: null };
        },
        upsert: async (rows) => {
          upserts.push(...rows);
          return { error: null };
        }
      };
    }
  });

  // Case A: First activation with omitted expiresAt computes 30d duration (never null!)
  const svcA = createPaymentFlowService({
    supabaseAdmin: makeMockDb(null),
    decryptStudent: (s) => s,
    stripSqlLikeWildcards: (s) => s,
    paymentSecurityTelemetry: {},
    pushSecurityEvent: () => {},
    auditLogQueue: { enqueue: () => {} },
    outboundWebhookManager: { emit: async () => {} }
  });
  const resA = await svcA.ensureActiveBatchEnrollment({ studentId: 's1', batchId: 'b1', orderId: 'ord-1' });
  assert.equal(resA.ok, true);
  assert.ok(resA.expiresAt && typeof resA.expiresAt === 'string');
  assert.ok(Date.parse(upserts[0].expires_at) > Date.now() + 25 * 24 * 60 * 60 * 1000);

  // Case B: Idempotent replay preserves existing active expires_at (never extends or wipes to null)
  const svcB = createPaymentFlowService({
    supabaseAdmin: makeMockDb({ id: 'enr-1', status: 'active', expires_at: existingExpiry }),
    decryptStudent: (s) => s,
    stripSqlLikeWildcards: (s) => s,
    paymentSecurityTelemetry: {},
    pushSecurityEvent: () => {},
    auditLogQueue: { enqueue: () => {} },
    outboundWebhookManager: { emit: async () => {} }
  });
  const resB = await svcB.ensureActiveBatchEnrollment({ studentId: 's1', batchId: 'b1', orderId: 'ord-1' });
  assert.equal(resB.ok, true);
  assert.equal(resB.expiresAt, existingExpiry);
});

test('7. Private Cloudinary & Supabase storage signing helpers sign authenticated raw/image assets cleanly', async () => {
  const calls = [];
  const fakeCloudinary = {
    url(publicId, opts) {
      calls.push({ publicId, opts });
      return `https://res.cloudinary.com/demo/${opts.resource_type}/${opts.type}/s--sig123--/${publicId}`;
    }
  };
  const fakeSupabase = {
    storage: {
      from: (bucket) => ({
        createSignedUrl: async (objPath, ttl) => ({
          data: { signedUrl: `https://db.supabase.co/storage/v1/object/sign/${bucket}/${objPath}?token=abc&ttl=${ttl}` },
          error: null
        })
      })
    }
  };

  const parsedPdf = parseCloudinaryAssetPath('https://res.cloudinary.com/demo/raw/authenticated/v1700/hrta_exam_source_pdfs/ex1/paper.pdf', 'demo');
  assert.equal(parsedPdf.resourceType, 'raw');
  assert.equal(parsedPdf.deliveryType, 'authenticated');

  const signedPdf = signCloudinaryAssetUrl('https://res.cloudinary.com/demo/raw/authenticated/s--old--/v1700/hrta_exam_source_pdfs/ex1/paper.pdf', {
    cloudinaryClient: fakeCloudinary,
    cloudName: 'demo',
    onlyPrivateTypes: true
  });
  assert.ok(signedPdf.includes('/raw/authenticated/s--sig123--/'));

  const signedStorage = await resolvePrivateMediaUrl('storage://hrta-files/proctor-snapshots/snap.jpg', {
    supabaseAdmin: fakeSupabase,
    ttlSeconds: 900
  });
  assert.match(signedStorage, /^https:\/\/db\.supabase\.co\/storage\/v1\/object\/sign\/hrta-files\/proctor-snapshots\/snap\.jpg/);

  const signedAnswers = await signSubjectiveAnswersMedia(
    { q1: { type: 'subjective', images: [{ id: '1', secure_url: 'https://res.cloudinary.com/demo/image/authenticated/v1/hrta_subjective_work/a.webp' }] } },
    { cloudinaryClient: fakeCloudinary, cloudName: 'demo' }
  );
  assert.ok(signedAnswers.q1.images[0].secure_url.includes('s--sig123--'));
});

test('8. Server & infra hardening invariants hold (/api/exams/:id/questions, production secrets, CSP nonces, Vite, .dockerignore, LICENSE)', () => {
  const srv = readRel('server.js');
  // Stage-2 bypass removed on /api/exams/:id/questions
  const qIdx = srv.indexOf("app.get('/api/exams/:id/questions'");
  const qSlice = srv.slice(qIdx, qIdx + 1800);
  assert.equal(qSlice.includes('if (!hasDirectAccess)'), false);
  // Production secrets validated beyond SUPER_ADMIN_SECRET
  assert.ok(srv.includes("for (const secretName of ['SUPER_ADMIN_SECRET', 'JWT_SECRET', 'SERVER_SECRET', 'AUDIT_SECRET'])"));
  // Policy GET endpoints validate UUIDs
  assert.ok(srv.includes('Valid batchId UUID is required.'));
  assert.ok(srv.includes('Valid studentId UUID is required.'));
  // CSP nonce injected on HTML scripts
  assert.ok(srv.includes('injectCspScriptNonce('));
  // Both authorization paths use the shared fail-closed open-exam fallback.
  const proctorSrc = readRel('backend/app/routes/proctoringRoutes.js');
  const examAccessFallbackSrc = readRel('services/examAccessFallback.js');
  assert.ok(srv.includes('isOpenPublishedExamFallbackAllowed(examMetaRes, [batchRes, assignRes, personalRes])'));
  assert.ok(proctorSrc.includes('isOpenPublishedExamFallbackAllowed(examMetaRes, [batchRes, examAssignRes, examPersonalRes])'));
  assert.ok(examAccessFallbackSrc.includes("['published', 'active', 'live'].includes(examStatus)"));

  const webhookAdminRoutes = readRel('backend/app/routes/adminExportWebhookImportRoutes.js');
  assert.ok(webhookAdminRoutes.includes("router.get('/admin/webhooks', verifyAdminJWT, requireSuperAdmin"));

  const viteCfg = readRel('vite.config.js');
  assert.equal(viteCfg.includes("host: '0.0.0.0'"), false);

  const indexHtml = readRel('index.html');
  const metaScriptIdx = indexHtml.indexOf('script-src');
  const metaStyleIdx = indexHtml.indexOf('style-src');
  assert.equal(indexHtml.slice(metaScriptIdx, metaStyleIdx).includes("'unsafe-inline'"), false);

  assert.equal(fs.existsSync(path.join(ROOT, '.dockerignore')), true);
  assert.ok(readRel('.dockerignore').includes('.env'));
  assert.ok(readRel('LICENSE').includes('GNU AFFERO GENERAL PUBLIC LICENSE'));
  assert.ok(readRel('README.md').includes('50_scale_100k_indexes.sql'));
});

test('9. Round-4 security & stability guards (token-confusion, UUID cast, session reconnect, invite-only/voucher, NaN batch, AI asset ownership)', () => {
  const srv = readRel('server.js');

  // verifyAdminJWT blocks purpose-scoped non-session JWTs & checks adminRecord.id revocation
  const adminJwtIdx = srv.indexOf('async function verifyAdminJWT(');
  const adminJwtSlice = srv.slice(adminJwtIdx, adminJwtIdx + 6500);
  assert.ok(adminJwtSlice.includes("nonSessionPurposes = new Set(['mfa_setup', 'mfa_verify', 'subjective_upload', 'scorecard_verify', 'email_verify', 'password_reset'])"));
  assert.ok(adminJwtSlice.includes('isUserRevokedInStore(adminRecord.id)'));

  // access-status filters alias IDs to valid UUIDs before .in('student_id', ...)
  const accessIdx = srv.indexOf("app.get('/api/student/exams/:examId/access-status'");
  const accessSlice = srv.slice(accessIdx, accessIdx + 1200);
  assert.ok(accessSlice.includes('uuidCandidateIds'));

  // exam-session/start accepts 'live' exams and only reconnects active/paused unexpired sessions
  const startIdx = srv.indexOf("app.post('/api/exam-session/start'");
  const startSlice = srv.slice(startIdx, startIdx + 5500);
  assert.ok(startSlice.includes("['published', 'active', 'live'].includes(normalizedExamStatus)"));
  assert.ok(startSlice.includes("['active', 'paused'].includes(String(existing.status || '').trim().toLowerCase())"));

  // exams-overview includes published/active/live and workspace signs materials & computes free expiry
  const overIdx = srv.indexOf("app.get('/api/student/exams-overview'");
  assert.ok(srv.slice(overIdx, overIdx + 1200).includes("['published', 'active', 'live']"));
  const wsIdx = srv.indexOf("app.get('/api/student/batches/:batchId/workspace'");
  assert.ok(srv.slice(wsIdx, wsIdx + 12500).includes('const materials = signCloudinaryMaterialRows(rawMaterials)'));
  assert.ok(srv.slice(wsIdx, wsIdx + 3200).includes('freeExpiresAt'));

  // invite_only batch blocked in calculateServerOrderPricing and paymentRoutes uses cleanBatchId
  const inviteRes = calculateServerOrderPricing({
    batch: { id: 'b-inv', status: 'active', price_paise: 50000, access_policy: 'invite_only' }
  });
  assert.equal(inviteRes.ok, false);
  assert.equal(inviteRes.code, 'BATCH_INVITE_ONLY');

  const paySrc = readRel('backend/app/routes/paymentRoutes.js');
  assert.ok(!paySrc.includes(".eq('batch_id', batchId)"));

  const vAdminSrc = readRel('backend/app/routes/paymentWebhookAdminRoutes.js');
  assert.ok(vAdminSrc.includes('Invalid batch_id UUID format.'));

  const batchSrc = readRel('backend/app/routes/batchRoutes.js');
  assert.ok(batchSrc.includes('access_duration_days must be a positive number.'));

  const aiSrc = readRel('backend/app/routes/aiRoutes.js');
  assert.ok(aiSrc.includes('tursoService.isAssetOwnedByStudent(publicIdNoExt, ownershipIds)'));

  const examUiSrc = readRel('src/pages/student/ExamInterface.jsx');
  const revIdx = examUiSrc.indexOf('subjective-revoke-token');
  assert.ok(examUiSrc.slice(revIdx, revIdx + 400).includes("'X-HRTA-CSRF': '1'"));
});

test('10. CodeQL hardening: pinned SSRF DNS guard, strict Cloudinary URL host check, crypto.randomInt, and fixed-point tag sanitizers', () => {
  assert.equal(isCloudinaryAssetUrl('https://res.cloudinary.com/demo/image/upload/v1/test.png'), true);
  assert.equal(isCloudinaryAssetUrl('https://evil.com/?q=res.cloudinary.com'), false);
  assert.equal(isCloudinaryAssetUrl('https://res.cloudinary.com.attacker.example/test.png'), false);

  const cleanEmail = sanitizeEmailHtmlBody('<scr<script>ipt>alert(1)</script foo="bar"><img/onload=alert(1)><b>Hello</b>');
  assert.ok(!/<script/i.test(cleanEmail));
  assert.ok(!/onload\s*=/i.test(cleanEmail));
  assert.ok(cleanEmail.includes('<b>Hello</b>'));

  const cleanBroadcast = sanitizeBroadcastMessage('<<script>>alert(1)<</script>>Exam extended');
  assert.ok(!/[<>]/.test(cleanBroadcast));
  assert.equal(cleanBroadcast, 'alert(1)Exam extended');

  assert.equal(sanitizeImportCell('<scr<script>ipt>Physics 101</script foo>'), 'Physics 101');
  assert.ok(!/<script/i.test(sanitizeString('<scr<script>ipt>alert(1)</script foo>')));
  assert.ok(!/<script/i.test(sanitizeSvgContent('<svg><scr<script>ipt>alert(1)</script foo><rect/></svg>', { domPurify: { isSupported: true, sanitize: (s) => s } })));

  const srv = readRel('server.js');
  const streamIdx = srv.indexOf("app.get('/api/assets/secure-stream'");
  const streamEnd = srv.indexOf('\n});', streamIdx);
  const streamSlice = srv.slice(streamIdx, streamEnd > streamIdx ? streamEnd + 4 : streamIdx + 7500);
  assert.ok(streamSlice.includes('resolveSafePublicDnsRecords'));
  assert.ok(streamSlice.includes('createPinnedDnsLookup'));
  assert.ok(streamSlice.includes('proxy: false'));
  assert.ok(streamSlice.includes('maxRedirects: 0'));
  assert.ok(srv.includes('crypto.randomInt(0, chars.length)'));

  assert.equal(isSafeEmailFormat('student@example.edu'), true);
  assert.equal(isSafeEmailFormat('bad@@example.com'), false);
  assert.equal(isSafeEmailFormat('a@' + 'b.'.repeat(200) + 'com'), false);
  assert.equal(trimTrailingSlashes('https://example.org///'), 'https://example.org');
  assert.ok(readRel('src/pages/public/MobileSubjectiveUpload.jsx').includes("prev.url.startsWith('blob:')"));

  const csvRes = parseAndValidateStudentsCsv('full_name,application_id,constructor,__proto__\nAlice Test,APP-901,pollute,bad');
  assert.equal(csvRes.ok, true);
  assert.equal(Object.prototype.polluted, undefined);

  const redacted = redactWebhookPayload(JSON.parse('{"__proto__":{"polluted":true},"constructor":"x","apiKey":"secret123"}'));
  assert.equal(redacted.apiKey, '[REDACTED]');
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(readRel('services/cryptoService.js').includes('key_rotation.json'), false);
});
