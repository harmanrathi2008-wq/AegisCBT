import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { computeAuditEntryHash, signLogEntry, verifyLogChainDetailed } from '../services/cryptoService.js';
import { auditLogQueue } from '../services/auditLogQueue.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('1. HIGH-01: verifyAdminJWT Fast-Paths 3 & 4 reject cross-subnet replay on 1st and 2nd requests', async () => {
  const srv = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const evalFnSrc = srv.slice(
    srv.indexOf('function evaluateSessionOrigin('),
    srv.indexOf('// Global in-memory Admin session registry')
  );
  const verifyFnSrc = srv.slice(
    srv.indexOf('async function verifyAdminJWT('),
    srv.indexOf('// RBAC Middleware: Require Super Admin Role')
  );

  // Compile actual functions from server.js with lightweight test harness dependencies
  const buildVerifier = new Function(
    'deps',
    `
    const {
      crypto, jwt, supabaseAdmin, isAdminRole, extractRealClientIp, extractRequestAuthToken,
      isTokenRevokedInStore, isUserRevokedInStore, isJwtRevokedByCutoff = async () => false,
      logSecurityEvent, getJwtCandidateSecrets,
      sanitizePostgrestValue, UUID_RE, isSupabaseConfigured, activeAdminSessions,
      revokedTokenCache, distributedSet
    } = deps;
    ${evalFnSrc}
    ${verifyFnSrc}
    return { evaluateSessionOrigin, verifyAdminJWT };
    `
  );

  const activeAdminSessions = new Map();
  let mode = 'fastpath3';
  let fp4SaCalls = 0;
  const mockAdmin = { id: '11111111-1111-4111-8111-111111111111', email: 'exec@aegis.test', role: 'super_admin', name: 'Exec', status: 'active' };

  const supabaseAdmin = {
    isStub: false,
    auth: {
      async getUser() {
        return { data: { user: { id: mockAdmin.id, email: mockAdmin.email } }, error: null };
      }
    },
    from(table) {
      const chain = {
        select() { return chain; },
        eq() { return chain; },
        ilike() { return chain; },
        order() { return chain; },
        limit() {
          if (mode === 'fastpath3') {
            return Promise.resolve({
              data: [{ user_id: mockAdmin.id, ip_address: '198.51.100.10', user_agent: 'AegisAdmin/1.0', is_revoked: false, expires_at: new Date(Date.now() + 60_000).toISOString() }],
              error: null
            });
          }
          if (mode === 'fastpath4_missing') {
            return Promise.resolve({ data: [], error: null });
          }
          fp4SaCalls += 1;
          return Promise.resolve({
            data: fp4SaCalls % 2 === 1
              ? []
              : [{ user_id: mockAdmin.id, ip_address: '192.0.2.10', user_agent: 'AegisAdmin/2.0', is_revoked: false, expires_at: new Date(Date.now() + 60_000).toISOString() }],
            error: null
          });
        },
        maybeSingle() {
          return Promise.resolve({ data: table === 'admins' ? mockAdmin : null, error: null });
        }
      };
      return chain;
    }
  };

  const { verifyAdminJWT } = buildVerifier({
    crypto,
    jwt: { verify() { throw new Error('force non-JWT fast-path'); } },
    supabaseAdmin,
    isAdminRole: (r) => r === 'super_admin' || r === 'superadmin' || r === 'admin',
    extractRealClientIp: (req) => req.realIp,
    extractRequestAuthToken: (req) => ({ token: req.headers.authorization.slice(7) }),
    isTokenRevokedInStore: async () => false,
    isUserRevokedInStore: async () => false,
    isJwtRevokedByCutoff: async () => false,
    logSecurityEvent: async () => {},
    getJwtCandidateSecrets: () => [],
    sanitizePostgrestValue: (v) => String(v || ''),
    UUID_RE: /^[0-9a-f-]{36}$/i,
    isSupabaseConfigured: true,
    activeAdminSessions,
    revokedTokenCache: new Set(),
    distributedSet: async () => true
  });

  const makeRes = () => {
    const out = { statusCode: 200, body: null };
    out.status = (code) => { out.statusCode = code; return out; };
    out.json = (data) => { out.body = data; return out; };
    return out;
  };

  // Fast-path 3: 1st request from mismatched subnet -> immediate 401
  const fp3MismatchedRes = makeRes();
  let nextCalled = false;
  await verifyAdminJWT(
    { realIp: '203.0.113.55', headers: { authorization: 'Bearer opaque-fp3-tok-1', 'user-agent': 'AegisAdmin/1.0' } },
    fp3MismatchedRes,
    () => { nextCalled = true; }
  );
  assert.equal(nextCalled, false);
  assert.equal(fp3MismatchedRes.statusCode, 401);
  assert.equal(fp3MismatchedRes.body.code, 'ADMIN_ORIGIN_MISMATCH');

  // Fast-path 3: legitimate origin succeeds & caches origIp, then 2nd request from different subnet rejects in Fast-path 1
  const fp3OkRes = makeRes();
  nextCalled = false;
  await verifyAdminJWT(
    { realIp: '198.51.100.12', headers: { authorization: 'Bearer opaque-fp3-tok-2', 'user-agent': 'AegisAdmin/1.0' } },
    fp3OkRes,
    () => { nextCalled = true; }
  );
  assert.equal(nextCalled, true);

  const fp3ReplayRes = makeRes();
  nextCalled = false;
  await verifyAdminJWT(
    { realIp: '203.0.113.88', headers: { authorization: 'Bearer opaque-fp3-tok-2', 'user-agent': 'AegisAdmin/1.0' } },
    fp3ReplayRes,
    () => { nextCalled = true; }
  );
  assert.equal(nextCalled, false);
  assert.equal(fp3ReplayRes.statusCode, 401);
  assert.equal(fp3ReplayRes.body.code, 'ADMIN_ORIGIN_MISMATCH');

  // Fast-path 4: fails closed when session_activity record is missing
  mode = 'fastpath4_missing';
  const fp4MissingRes = makeRes();
  nextCalled = false;
  await verifyAdminJWT(
    { realIp: '192.0.2.10', headers: { authorization: 'Bearer opaque-fp4-missing-1', 'user-agent': 'AegisAdmin/2.0' } },
    fp4MissingRes,
    () => { nextCalled = true; }
  );
  assert.equal(nextCalled, false);
  assert.equal(fp4MissingRes.statusCode, 401);
  assert.equal(fp4MissingRes.body.code, 'ADMIN_SESSION_ORIGIN_REQUIRED');

  // Fast-path 4: authenticates once from IP A with session_activity origin check and rejects cross-subnet replay on 2nd request via Fast-path 1
  mode = 'fastpath4';
  fp4SaCalls = 0;
  const fp4OkRes = makeRes();
  nextCalled = false;
  await verifyAdminJWT(
    { realIp: '192.0.2.10', headers: { authorization: 'Bearer opaque-fp4-tok-1', 'user-agent': 'AegisAdmin/2.0' } },
    fp4OkRes,
    () => { nextCalled = true; }
  );
  assert.equal(nextCalled, true);

  const fp4ReplayRes = makeRes();
  nextCalled = false;
  await verifyAdminJWT(
    { realIp: '203.0.113.99', headers: { authorization: 'Bearer opaque-fp4-tok-1', 'user-agent': 'AegisAdmin/2.0' } },
    fp4ReplayRes,
    () => { nextCalled = true; }
  );
  assert.equal(nextCalled, false);
  assert.equal(fp4ReplayRes.statusCode, 401);
  assert.equal(fp4ReplayRes.body.code, 'ADMIN_ORIGIN_MISMATCH');
});

test('2. HIGH-02: verifyLogChainDetailed --hash-only rejects stripped entry_hash and seq_num gaps', () => {
  const secret = 'test-audit-secret-32chars-12345678';
  const rows = [];
  let prevSig = '';
  let prevHash = '';
  for (let i = 1; i <= 3; i++) {
    const content = {
      event_type: `EVT_${i}`,
      description: `Entry ${i}`,
      user_id: null,
      ip_address: '198.51.100.1',
      user_agent: 'AegisTest/1.0'
    };
    const sig = signLogEntry(content, prevSig, secret);
    const hash = computeAuditEntryHash(content, prevHash);
    rows.push({
      id: `id-${i}`,
      seq_num: i,
      ...content,
      previous_signature: prevSig,
      signature: sig,
      prev_hash: prevHash,
      entry_hash: hash,
      created_at: new Date(1_760_000_000_000 + i * 1000).toISOString()
    });
    prevSig = sig;
    prevHash = hash;
  }

  assert.equal(verifyLogChainDetailed(rows, { verifyHmac: false }).isValid, true);

  // Stripped entry_hash in hash-only mode MUST fail
  const stripped = structuredClone(rows);
  stripped[1].entry_hash = null;
  const strippedRes = verifyLogChainDetailed(stripped, { verifyHmac: false });
  assert.equal(strippedRes.isValid, false);
  assert.ok(strippedRes.hashMismatches >= 1);

  // Non-contiguous seq_num MUST fail
  const gapped = structuredClone(rows);
  gapped[2].seq_num = 5;
  const gappedRes = verifyLogChainDetailed(gapped, { verifyHmac: false });
  assert.equal(gappedRes.isValid, false);
  assert.ok(gappedRes.refMismatches >= 1);
});

test('3. MEDIUM-01: AuditLogQueue WORM retry re-prepends failed batch and preserves monotonic seq_num order', async () => {
  const savedPending = [...auditLogQueue.wormPending];
  const prevUrl = process.env.AUDIT_WORM_WEBHOOK_URL;
  const prevSecret = process.env.AUDIT_WORM_SECRET;
  try {
    process.env.AUDIT_WORM_WEBHOOK_URL = 'https://worm.invalid.test/hook';
    delete process.env.AUDIT_WORM_SECRET; // Forces immediate synchronous requeue path of spliced batch

    auditLogQueue.wormPending = [
      { id: 'r1', seq_num: 11, entry_hash: 'a'.repeat(64), signature: 's11', created_at: '2026-01-01T00:00:01Z' },
      { id: 'r2', seq_num: 12, entry_hash: 'b'.repeat(64), signature: 's12', created_at: '2026-01-01T00:00:02Z' }
    ];
    await auditLogQueue._queueWormCheckpoint();
    // Simulate a newer entry arriving concurrently before next flush
    auditLogQueue.wormPending.push({ id: 'r3', seq_num: 13, entry_hash: 'c'.repeat(64), signature: 's13', created_at: '2026-01-01T00:00:03Z' });
    assert.deepEqual(auditLogQueue.wormPending.map((r) => r.seq_num), [11, 12, 13]);

    // Even if queued out of order, next checkpoint sorts ascending by seq_num
    auditLogQueue.wormPending = [
      { id: 'r3', seq_num: 13, entry_hash: 'c'.repeat(64), signature: 's13', created_at: '2026-01-01T00:00:03Z' },
      { id: 'r1', seq_num: 11, entry_hash: 'a'.repeat(64), signature: 's11', created_at: '2026-01-01T00:00:01Z' },
      { id: 'r2', seq_num: 12, entry_hash: 'b'.repeat(64), signature: 's12', created_at: '2026-01-01T00:00:02Z' }
    ];
    await auditLogQueue._queueWormCheckpoint();
    assert.deepEqual(auditLogQueue.wormPending.map((r) => r.seq_num), [11, 12, 13]);
  } finally {
    auditLogQueue.wormPending = savedPending;
    if (prevUrl === undefined) delete process.env.AUDIT_WORM_WEBHOOK_URL;
    else process.env.AUDIT_WORM_WEBHOOK_URL = prevUrl;
    if (prevSecret === undefined) delete process.env.AUDIT_WORM_SECRET;
    else process.env.AUDIT_WORM_SECRET = prevSecret;
  }
});

test('4. BOOT SAFETY: production startup fails closed when SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing', () => {
  const mkSecret = () => crypto.randomBytes(24).toString('hex');
  const baseProdEnv = {
    ...process.env,
    NODE_ENV: 'production',
    SUPER_ADMIN_SECRET: mkSecret(),
    JWT_SECRET: mkSecret(),
    SERVER_SECRET: mkSecret(),
    AUDIT_SECRET: mkSecret(),
    SESSION_SECRET: mkSecret(),
    APP_HMAC_SECRET: mkSecret(),
    EXAM_SESSION_SECRET: mkSecret(),
    EXAM_ORDER_SECRET: mkSecret(),
    OTP_HMAC_SECRET: mkSecret(),
    SCORECARD_HMAC_SECRET: mkSecret(),
    DATA_ENCRYPTION_KEY: mkSecret(),
    STUDENT_DATA_ENCRYPTION_KEY: mkSecret(),
    ADMIN_JWT_SECRET: mkSecret()
  };

  // Missing SUPABASE_URL (with SUPABASE_SERVICE_ROLE_KEY set) must fail closed
  const noUrlEnv = { ...baseProdEnv, SUPABASE_SERVICE_ROLE_KEY: 'srv-key-placeholder-for-boot-test', SUPABASE_URL: '', VITE_SUPABASE_URL: '' };
  const resNoUrl = spawnSync(process.execPath, ['server.js'], { cwd: ROOT, env: noUrlEnv, encoding: 'utf8', timeout: 5000 });
  assert.notEqual(resNoUrl.status, 0);
  assert.match(resNoUrl.stderr, /CRITICAL SECURITY CONFIGURATION/);

  // Missing SUPABASE_SERVICE_ROLE_KEY (with SUPABASE_URL set) must fail closed
  const noKeyEnv = { ...baseProdEnv, SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: '' };
  const resNoKey = spawnSync(process.execPath, ['server.js'], { cwd: ROOT, env: noKeyEnv, encoding: 'utf8', timeout: 5000 });
  assert.notEqual(resNoKey.status, 0);
  assert.match(resNoKey.stderr, /CRITICAL SECURITY CONFIGURATION/);
});

test('5. Pass-2 Regressions: subjective CAS/session/consent/rate-limit, quota pagination, safe dry-run default & corrupt payload JSON guard', async () => {
  const srv = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const subjTokStart = srv.indexOf("app.post('/api/student/exams/:examId/subjective-token'");
  const subjTokSlice = srv.slice(subjTokStart, subjTokStart + 1800);
  assert.ok(subjTokSlice.includes('verifyExamSessionToken'));
  assert.ok(subjTokSlice.includes('isExamSessionTokenRevoked'));
  assert.ok(subjTokSlice.includes('isExamSessionJtiActive'));
  assert.ok(subjTokSlice.includes('enforceCandidateConsentGate'));

  const revStart = srv.indexOf("app.post('/api/student/exams/subjective-revoke-token'");
  const revSlice = srv.slice(revStart, srv.indexOf('\napp.', revStart + 10));
  assert.ok(revSlice.includes('verifySubjectiveToken(rawToken)'));
  assert.ok(revSlice.includes('ignoreDuplicates: true'));

  assert.ok(srv.includes("app.post(['/api/subjective-paper/upload', '/api/student/exams/subjective-upload'], heavyUploadPreParseLimiter,"));
  assert.ok(srv.includes("code = 'EXAM_NO_LONGER_IN_PROGRESS'") && srv.includes('.select(\'id\')'));

  const aiRoutesSrc = fs.readFileSync(path.join(ROOT, 'backend/app/routes/aiRoutes.js'), 'utf8');
  const quotaGetIdx = aiRoutesSrc.indexOf("router.get('/admin/quotas'");
  const quotaGetSlice = aiRoutesSrc.slice(quotaGetIdx, aiRoutesSrc.indexOf('\nrouter.', quotaGetIdx + 10));
  assert.ok(quotaGetSlice.includes('Math.min(200, Math.max(1, parseInt(req.query?.limit, 10) || 100))'));
  assert.ok(quotaGetSlice.includes('.in(\'id\', pagedStudentIds)'));

  const purgeSrc = fs.readFileSync(path.join(ROOT, 'scripts/purge-expired-evidence.js'), 'utf8');
  assert.ok(purgeSrc.includes("const dryRun = !args.includes('--apply');"));

  const setupDbSrc = fs.readFileSync(path.join(ROOT, 'scripts/setup-db.js'), 'utf8');
  assert.ok(setupDbSrc.includes('public._aegis_schema_migrations'));

  const { decryptPayload } = await import('../src/lib/webrtcCrypto.js');
  const prevWin = globalThis.window;
  try {
    globalThis.window = {
      crypto: {
        subtle: {
          async decrypt() {
            return new TextEncoder().encode('{corrupted-json').buffer;
          }
        }
      }
    };
    const parsed = await decryptPayload({ iv: [1, 2, 3, 4], ciphertext: [5, 6] }, {});
    assert.equal(parsed, null);
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }
});

test('6. Pass-3 Regressions: active attempt exclusion in retention, Razorpay 24h drift, FK restore order & apiClient timeout/replay guard', async () => {
  const { purgeExpiredProctoringEvidence } = await import('../services/evidenceRetentionService.js');
  const { RAZORPAY_WEBHOOK_REPLAY_WINDOW_SEC, verifyRazorpayWebhookSignature } = await import('../services/paymentService.js');
  const { buildInstitutionalBackupBundle, createRestorePlan } = await import('../services/backupExportService.js');

  // Active in_progress / locked attempts are excluded from purge and face_snapshot_url clear
  const deletedSnapshots = [];
  const clearedUrls = [];
  const retentionDb = {
    from(table) {
      let mode = 'select';
      let ids = [];
      let updateBody = null;
      const chain = {
        select() { return chain; },
        or() { return chain; },
        lt() { return chain; },
        eq() { return chain; },
        in(_col, vals) {
          if (mode === 'delete') ids = vals;
          if (mode === 'update') clearedUrls.push({ table, vals });
          return chain;
        },
        update(vals) { mode = 'update'; updateBody = vals; return chain; },
        delete() { mode = 'delete'; return chain; },
        range() { return chain; },
        then(resolve, reject) {
          if (mode === 'delete') {
            deletedSnapshots.push({ table, ids });
            return Promise.resolve({ data: ids.map((id) => ({ id })), error: null }).then(resolve, reject);
          }
          if (mode === 'update') {
            return Promise.resolve({ data: [], error: null, updateBody }).then(resolve, reject);
          }
          if (table === 'exam_results') {
            return Promise.resolve({
              data: [{
                id: 'res-active',
                exam_id: 'ex-1',
                student_id: 'stu-active',
                status: 'in_progress',
                face_snapshot_url: 'storage://hrta-files/proctor-snapshots/active.jpg'
              }],
              error: null
            }).then(resolve, reject);
          }
          if (table === 'proctor_snapshots') {
            return Promise.resolve({
              data: [
                { id: 'snap-active', student_id: 'stu-active', exam_id: 'ex-1', snapshot_url: 'storage://hrta-files/proctor-snapshots/active.jpg' },
                { id: 'snap-expired', student_id: 'stu-done', exam_id: 'ex-1', snapshot_url: 'storage://hrta-files/proctor-snapshots/old.jpg' }
              ],
              error: null
            }).then(resolve, reject);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        }
      };
      return chain;
    }
  };
  const purgeRes = await purgeExpiredProctoringEvidence({
    db: retentionDb,
    retentionDays: 30,
    cloudinaryClient: { uploader: { destroy: async () => ({ result: 'ok' }) } }
  });
  assert.equal(purgeRes.counts.snapshots, 1);
  assert.ok(deletedSnapshots.some((d) => d.table === 'proctor_snapshots' && d.ids.includes('snap-expired') && !d.ids.includes('snap-active')));
  assert.equal(clearedUrls.some((u) => u.vals.includes('storage://hrta-files/proctor-snapshots/active.jpg')), false);

  // Delayed Razorpay retry (12h) passes with RAZORPAY_WEBHOOK_REPLAY_WINDOW_SEC while default stays 300s
  assert.equal(RAZORPAY_WEBHOOK_REPLAY_WINDOW_SEC, 86400);
  const nowSec = 1780000000;
  const rzpPayload = Buffer.from(JSON.stringify({ event: 'payment.captured', created_at: nowSec - 43200 }), 'utf8');
  const rzpSig = crypto.createHmac('sha256', 'whsec_test_rzp').update(rzpPayload).digest('hex');
  assert.equal(
    verifyRazorpayWebhookSignature({
      rawBodyBuffer: rzpPayload,
      signatureHeader: rzpSig,
      webhookSecret: 'whsec_test_rzp',
      nowSec,
      maxDriftSeconds: RAZORPAY_WEBHOOK_REPLAY_WINDOW_SEC,
      requireTimestamp: true
    }),
    true
  );

  // Restore order puts batches -> batch_vouchers -> batch_payment_orders -> payment_ledger_events -> payment_webhook_deliveries
  const bundle = buildInstitutionalBackupBundle({
    tables: {
      payment_webhook_deliveries: [{ id: 'pwd-1' }],
      payment_ledger_events: [{ id: 'ple-1' }],
      batch_payment_orders: [{ id: 'bpo-1' }],
      batch_vouchers: [{ id: 'bv-1' }],
      batches: [{ id: 'b-1' }],
      candidate_consents: [{ id: 'cc-1' }],
      outbound_webhook_endpoints: [{ id: 'owe-1' }],
      proctor_snapshots: [{ id: 'ps-1' }]
    }
  });
  const plan = createRestorePlan(bundle);
  assert.equal(plan.ready, true);
  const names = plan.steps.map((s) => s.table);
  assert.ok(names.indexOf('batches') < names.indexOf('batch_vouchers'));
  assert.ok(names.indexOf('batch_vouchers') < names.indexOf('batch_payment_orders'));
  assert.ok(names.indexOf('batch_payment_orders') < names.indexOf('payment_ledger_events'));
  assert.ok(names.indexOf('payment_ledger_events') < names.indexOf('payment_webhook_deliveries'));

  // Release workflow includes src/lib/ & smoke check, omits Cosign stub
  const relYml = fs.readFileSync(path.join(ROOT, '.github/workflows/release-provenance.yml'), 'utf8');
  assert.ok(relYml.includes('src/lib/') && relYml.includes('htmlTagSanitizer.js'));
  assert.equal(relYml.includes('cosign-installer'), false);

  // apiClient sets AbortSignal.timeout and skips 401 replay on non-idempotent POST without Idempotency-Key
  const apiSrc = fs.readFileSync(path.join(ROOT, 'src/lib/api.js'), 'utf8');
  assert.ok(apiSrc.includes('AbortSignal.timeout(30_000)'));
  assert.ok(apiSrc.includes("headers.has('Idempotency-Key')"));
});

test('7. Pass-4 Regressions: backup-export sync/order/0o600, restore-verify dotenv, blind-hash parity, MainActivity FLAG_SECURE & ProtectedRoute transient handling', () => {
  const backupSrc = fs.readFileSync(path.join(ROOT, 'scripts/backup-export.js'), 'utf8');
  assert.ok(backupSrc.includes('RESTORE_TABLE_ORDER'));
  assert.ok(backupSrc.includes(".order('id', { ascending: true })"));
  assert.ok(backupSrc.includes('mode: 0o600'));

  const restoreSrc = fs.readFileSync(path.join(ROOT, 'scripts/restore-verify.js'), 'utf8');
  assert.ok(restoreSrc.includes('dotenv.config()'));

  const backfillSrc = fs.readFileSync(path.join(ROOT, 'scripts/backfill-email-blind-hash.mjs'), 'utf8');
  assert.ok(backfillSrc.includes('getPrimaryJwtSecret'));
  assert.ok(backfillSrc.includes('failedDecrypt') && backfillSrc.includes('failedUpdate'));
  assert.ok(backfillSrc.includes('process.exit(1)'));

  const mainActSrc = fs.readFileSync(
    path.join(ROOT, 'android/app/src/main/java/com/aegiscbt/portal/MainActivity.java'),
    'utf8'
  );
  assert.ok(mainActSrc.includes('WindowManager.LayoutParams.FLAG_SECURE'));

  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.equal(indexHtml.includes('Trusted Types DOM Protection'), false);
  assert.ok(indexHtml.includes('Legacy Cache Cleaner'));

  const prSrc = fs.readFileSync(path.join(ROOT, 'src/components/ProtectedRoute.tsx'), 'utf8');
  assert.equal(prSrc.includes("'master'"), false);
  assert.ok(prSrc.includes('setNetworkError(true)'));
  assert.ok(prSrc.includes('Connection interrupted'));
});

test('8. Pass-5 Zero-Trust Regressions: C1-C3, H1-H5, M1, and L2 defenses', async () => {
  const { getJwtCandidateSecrets } = await import('../services/securityUtils.js');

  // [C1] SUPER_ADMIN_SECRET is decoupled from JWT verification; PREVIOUS_JWT_SECRET supported as verify-only
  const secrets = getJwtCandidateSecrets({
    JWT_SECRET: 'jwt_primary',
    ADMIN_JWT_SECRET: 'admin_secondary',
    SUPER_ADMIN_SECRET: 'must_not_verify_jwt',
    PREVIOUS_JWT_SECRET: 'jwt_prev'
  });
  assert.deepEqual(secrets, ['jwt_primary', 'admin_secondary', 'jwt_prev']);
  assert.equal(secrets.includes('must_not_verify_jwt'), false);

  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const mig59 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/59_exam_result_seal_hmac.sql'), 'utf8');

  // [C2] exam_results off-DB result_seal_hmac migration, computation, persistence & public verify check
  assert.ok(mig59.includes('result_seal_hmac TEXT'));
  assert.ok(serverSrc.includes("deriveScopedHmacKey(secretRoot, 'EXAM_RESULT_SEAL_V1')"));
  assert.ok(serverSrc.includes('verifyExamResultSealHmac(targetResult)'));
  assert.ok(serverSrc.includes("code: 'RESULT_SEAL_VERIFICATION_FAILED'"));
  assert.ok(serverSrc.includes('sealVerified: Boolean(sealVerified)'));

  // [C3] admins.mfa_secret AAD encryption/decryption guard
  assert.ok(serverSrc.includes("admins:mfa_secret:"));
  assert.ok(serverSrc.includes('decryptAdminMfaSecret(dbAdmin.mfa_secret'));
  assert.ok(serverSrc.includes("process.env.ALLOW_LEGACY_PLAINTEXT_DECRYPT === 'true'"));

  // [H1] /api/admin/rotate-keys disables ephemeral random key generation
  const rotIdx = serverSrc.indexOf("app.post('/api/admin/rotate-keys'");
  const rotSlice = serverSrc.slice(rotIdx, rotIdx + 1700);
  assert.equal(rotSlice.includes('randomSeed'), false);
  assert.ok(rotSlice.includes('EPHEMERAL_DISK_KEY_ROTATION_BLOCKED'));

  // [H2] High-blast-radius admin routes enforce requireSuperAdmin + requireStepUp2FA + requireAuditReason
  assert.match(serverSrc, /app\.delete\('\/api\/admin\/exams\/:id',\s*verifyAdminJWT,\s*requireSuperAdmin,\s*requireStepUp2FA,\s*requireAuditReason,/);
  assert.match(serverSrc, /app\.put\('\/api\/admin\/policies\/global',\s*verifyAdminJWT,\s*requireSuperAdmin,\s*requireStepUp2FA,\s*requireAuditReason,/);
  assert.match(serverSrc, /app\.put\('\/api\/admin\/policies\/system',\s*verifyAdminJWT,\s*requireSuperAdmin,\s*requireStepUp2FA,\s*requireAuditReason,/);
  assert.ok(serverSrc.includes('validateAndGateResultPatch') && serverSrc.includes('requireStepUp2FA'));

  // [H3] Global user session revocation cutoff & revoke-all endpoint
  assert.ok(serverSrc.includes('user_revoked_before:'));
  assert.ok(serverSrc.includes('isJwtRevokedByCutoff('));
  assert.match(serverSrc, /app\.post\('\/api\/admin\/sessions\/revoke-all',\s*verifyAdminJWT,\s*requireSuperAdmin,\s*requireStepUp2FA,\s*requireAuditReason,/);

  // [H4] Pre-open / unauthorized exam metadata protection
  const accessIdx = serverSrc.indexOf("app.get('/api/student/exams/:examId/access-status'");
  const accessSlice = serverSrc.slice(accessIdx, accessIdx + 2500);
  assert.ok(accessSlice.includes('isExamOpenForCandidates(examRes.data)'));
  const stuExamIdx = serverSrc.indexOf("app.get('/api/student/exams/:examId'");
  const stuExamSlice = serverSrc.slice(stuExamIdx, stuExamIdx + 1500);
  assert.ok(stuExamSlice.includes("code: 'EXAM_NOT_OPEN'"));

  // [H5] Domain-separated HKDF subjective signing, aid claim requirement, and canonical NON_SESSION_JWT_PURPOSES
  assert.ok(serverSrc.includes("deriveScopedHmacKey(baseSecret, 'SUBJECTIVE_UPLOAD_TOKEN_V2')"));
  const verSubjIdx = serverSrc.indexOf('function verifySubjectiveToken(');
  const verSubjSlice = serverSrc.slice(verSubjIdx, verSubjIdx + 900);
  assert.ok(verSubjSlice.includes('!payload.aid'));
  assert.ok(serverSrc.includes('const NON_SESSION_JWT_PURPOSES = new Set(['));

  // [M1] /api/exam-session/start requires valid non-revoked examSessionToken for non-admin callers
  const startIdx = serverSrc.indexOf("app.post('/api/exam-session/start'");
  const startSlice = serverSrc.slice(startIdx, startIdx + 2500);
  assert.ok(startSlice.includes("code: 'EXAM_SESSION_TOKEN_REQUIRED'"));
  assert.ok(startSlice.includes("code: 'EXAM_SESSION_TOKEN_REVOKED'"));

  // [L2] Turnstile outbound calls block redirects / env proxy inheritance
  const aiRoutesSrc = fs.readFileSync(path.join(ROOT, 'backend/app/routes/aiRoutes.js'), 'utf8');
  assert.ok(aiRoutesSrc.includes('maxRedirects: 0') && aiRoutesSrc.includes('proxy: false'));
  assert.ok(serverSrc.includes("redirect: 'manual'"));
});

test('9. Pass-6 Regressions: state transitions, UTF-8 keepalive compare, accommodation deadline, fenced subjective lock, MSQ/negative scoring, crypto & voucher fail-closed', async () => {
  const { validateExamAcceptanceWindow } = await import('../services/examIntegrityService.js');
  const { computeMcqMultiplePartialScore, computeClampedScoreSummary, evaluateExamQuestions } = await import('../services/securityHardeningHelpers.js');
  const { computeMcqMultiplePartialScore: clientPartialScore } = await import('../src/lib/examScoringMath.js');
  const { createPaymentFlowService } = await import('../backend/app/services/paymentFlowService.js');

  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');

  // [C1] Admin result status transitions enforce prior-state & owner predicates with 409 conflict handling
  assert.ok(serverSrc.includes(".in('status', ['submitted', 'reviewed', 'evaluated'])"));
  assert.ok(serverSrc.includes(".eq('status', 'published')"));
  assert.ok(serverSrc.includes(".in('status', ['in_progress', 'submitted', 'reviewed'])"));
  assert.ok(serverSrc.includes("code: 'INVALID_RESULT_STATE_TRANSITION'"));
  const rejIdx = serverSrc.indexOf("app.post('/api/admin/proctor-locks/reject'");
  const rejSlice = serverSrc.slice(rejIdx, rejIdx + 1600);
  assert.ok(rejSlice.includes(".eq('student_id', studentId)") && rejSlice.includes(".in('status', ['in_progress', 'submitted'])"));

  // [H3] Keepalive uses secureCompareStrings instead of string-length + raw timingSafeEqual
  const keepIdx = serverSrc.indexOf('/api/keepalive');
  const keepSlice = serverSrc.slice(keepIdx, keepIdx + 800);
  assert.ok(keepSlice.includes('secureCompareStrings(urlKey, expectedUrlKey)'));
  assert.ok(keepSlice.includes('secureCompareStrings(headerKey, expectedHeaderKey)'));
  assert.equal(keepSlice.includes('urlKey.length === expectedUrlKey.length'), false);

  // [H2] Accommodated candidates keep valid started_at + effectiveDurationMs even after global end_datetime
  const startAt = Date.parse('2026-06-01T09:00:00Z');
  const endAt = Date.parse('2026-06-01T10:00:00Z');
  const accCheck = validateExamAcceptanceWindow({
    exam: { start_datetime: '2026-06-01T09:00:00Z', end_datetime: '2026-06-01T10:00:00Z', duration_minutes: 60 },
    draft: { started_at: new Date(startAt).toISOString() },
    accommodations: { extraTimeMultiplier: 1.5, extraTimeMinutes: 0 },
    nowMs: endAt + 15 * 60 * 1000, // past global end+grace, but inside 90-min accommodated window
    gracePeriodMs: 2 * 60 * 1000
  });
  assert.equal(accCheck.allowed, true);
  assert.equal(accCheck.effectiveDurationMinutes, 90);

  const nonAccCheck = validateExamAcceptanceWindow({
    exam: { start_datetime: '2026-06-01T09:00:00Z', end_datetime: '2026-06-01T10:00:00Z', duration_minutes: 60 },
    draft: { started_at: new Date(startAt).toISOString() },
    nowMs: endAt + 15 * 60 * 1000,
    gracePeriodMs: 2 * 60 * 1000
  });
  assert.equal(nonAccCheck.allowed, false);
  assert.equal(nonAccCheck.code, 'EXAM_SCHEDULE_CLOSED');

  // [C2] withSubjectiveLock uses fenced auto-renewing distributed locks
  const subjIdx = serverSrc.indexOf('async function withSubjectiveLock(');
  const subjSlice = serverSrc.slice(subjIdx, subjIdx + 400);
  assert.ok(subjSlice.includes('fenced: true') && subjSlice.includes('renewLease: true'));

  // [H4] MSQ 2-of-3 awards +2 (not +3), negative rawTotalScore preserved while percentage clamped [0,100], partialCount separate
  assert.equal(computeMcqMultiplePartialScore(2, 3, 4), 2);
  assert.equal(clientPartialScore(2, 3, 4), 2);
  const negSummary = computeClampedScoreSummary(-7, 100);
  assert.equal(negSummary.rawTotalScore, -7);
  assert.equal(negSummary.totalScore, -7);
  assert.equal(negSummary.percentage, 0);

  const evalPartialNeg = evaluateExamQuestions({
    exam: { correct_marks: 4, negative_marks: 1 },
    questions: [
      { id: 'q1', type: 'mcq_multiple', correct_answer: ['A', 'B', 'C'], positive_marks: 4 },
      { id: 'q2', type: 'mcq_single', correct_answer: 'A', positive_marks: 4, negative_marks: 5 }
    ],
    answers: { q1: ['A', 'B'], q2: 'B' } // +2 partial, -5 wrong => raw -3
  });
  assert.equal(evalPartialNeg.rawTotalScore, -3);
  assert.equal(evalPartialNeg.percentage, 0);
  assert.equal(evalPartialNeg.correctCount, 0);
  assert.equal(evalPartialNeg.partialCount, 1);
  assert.equal(evalPartialNeg.wrongCount, 1);

  // [M3] + [M4] Replay cache cap 25k and Redis revocation error logging
  assert.ok(serverSrc.includes('setBoundedMapEntry(_consumedTurnstileTokens, tokenHash, Date.now() + 5 * 60 * 1000, 25_000)'));
  assert.ok(serverSrc.includes('setBoundedMapEntry(consumedTotpCache, replayKey, now + (window + 1) * 30000, 25_000)'));
  assert.ok(serverSrc.includes('[SECURITY] Redis revocation write failed:'));

  // [L1] Production blocks missing atomic voucher RPC fallback
  const prevEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    const flow = createPaymentFlowService({
      supabaseAdmin: {
        rpc: async () => ({ data: null, error: { code: '42883', message: 'function redeem_batch_voucher_for_student_atomic does not exist' } })
      },
      decryptStudent: (x) => x,
      stripSqlLikeWildcards: (x) => x,
      invalidateAccessPolicyCache: () => {},
      invalidateExamAccessCaches: () => {},
      paymentSecurityTelemetry: {},
      pushSecurityEvent: () => {},
      auditLogQueue: { enqueue: () => {} },
      outboundWebhookManager: { emit: async () => {} },
      uuidRegex: /^[0-9a-f-]{36}$/i
    });
    const voucherRes = await flow.reserveVoucherForStudent({
      voucher: { id: 'v1', per_student_limit: 1 },
      studentId: 'stu-1'
    });
    assert.equal(voucherRes.ok, false);
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});

test('10. Final Cleanup Regressions: MFA backfill CLI, voucher toggle & CSV export 2FA gates, bare CREATE POLICY eliminated, and docs sync', () => {
  const backfillMfa = fs.readFileSync(path.join(ROOT, 'scripts/backfill-admin-mfa-encryption.mjs'), 'utf8');
  assert.ok(backfillMfa.includes('dotenv.config()'));
  assert.ok(backfillMfa.includes("encryptData(raw, 'session', { aad: `admins:mfa_secret:"));
  assert.ok(backfillMfa.includes('ALLOW_LEGACY_PLAINTEXT_DECRYPT=false'));

  const pmtAdmin = fs.readFileSync(path.join(ROOT, 'backend/app/routes/paymentWebhookAdminRoutes.js'), 'utf8');
  assert.match(pmtAdmin, /router\.patch\('\/admin\/vouchers\/:id\/toggle',\s*verifyAdminJWT,\s*requireSuperAdmin,\s*stepUp2FaMiddleware,\s*auditReasonMiddleware/);

  const expRoutes = fs.readFileSync(path.join(ROOT, 'backend/app/routes/adminExportWebhookImportRoutes.js'), 'utf8');
  assert.match(expRoutes, /router\.get\('\/admin\/export\/results-csv\/:examId',\s*verifyAdminJWT,\s*requireSuperAdmin,\s*stepUp2FaMiddleware,\s*auditReasonMiddleware,\s*heavyRequestLimiter/);

  const envEx = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  for (const key of ['PREVIOUS_JWT_SECRET=', 'RESULT_SEAL_SECRET=', 'EMAIL_BLIND_INDEX_SECRET=']) {
    assert.ok(envEx.includes(key), `.env.example must document ${key}`);
  }
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.ok(readme.includes('59_exam_result_seal_hmac.sql'));

  const migFiles = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).sort();
  for (const f of migFiles) {
    const lines = fs.readFileSync(path.join(ROOT, 'supabase/migrations', f), 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (/CREATE\s+POLICY/i.test(line)) {
        const prev = lines.slice(Math.max(0, idx - 4), idx).join('\n');
        assert.match(prev, /DROP\s+POLICY\s+IF\s+EXISTS/i, `${f}:${idx + 1} has bare CREATE POLICY without preceding DROP POLICY IF EXISTS`);
      }
    });
  }
});

test('11. Pass-7 Regressions (A-01 through A-20): legal holds, student mutation gates, backup redaction, cache eviction, payment locking, AI/consent hardening & DB search_path pinning', async () => {
  const { purgeWithdrawnConsentMedia } = await import('../services/evidenceRetentionService.js');
  const { buildInstitutionalBackupBundle } = await import('../services/backupExportService.js');
  const { BoundedTtlCache } = await import('../services/distributedStore.js');
  const { parseDecimalCurrencyToMinorUnits } = await import('../services/paymentService.js');
  const { createPaymentFlowService } = await import('../backend/app/services/paymentFlowService.js');
  const { buildConsentNotice, validateConsentGrantPayload, CONSENT_PURPOSES } = await import('../services/consentService.js');
  const { default: aiService } = await import('../backend/app/services/ai/aiService.js');

  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const importExportSrc = fs.readFileSync(path.join(ROOT, 'backend/app/routes/adminExportWebhookImportRoutes.js'), 'utf8');
  const payRoutesSrc = fs.readFileSync(path.join(ROOT, 'backend/app/routes/paymentRoutes.js'), 'utf8');
  const payWhSrc = fs.readFileSync(path.join(ROOT, 'backend/app/routes/paymentWebhookAdminRoutes.js'), 'utf8');
  const proctorSrc = fs.readFileSync(path.join(ROOT, 'backend/app/routes/proctoringRoutes.js'), 'utf8');
  const nonceMwSrc = fs.readFileSync(path.join(ROOT, 'middleware/proctoringNonceMiddleware.js'), 'utf8');
  const aiRoutesSrc = fs.readFileSync(path.join(ROOT, 'backend/app/routes/aiRoutes.js'), 'utf8');
  const aiQuotaSrc = fs.readFileSync(path.join(ROOT, 'backend/app/services/ai/aiQuotaService.js'), 'utf8');
  const tursoSrc = fs.readFileSync(path.join(ROOT, 'backend/app/services/ai/tursoService.js'), 'utf8');
  const advRlSrc = fs.readFileSync(path.join(ROOT, 'middleware/advancedRateLimiter.js'), 'utf8');
  const mig60 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/60_pin_remaining_search_paths.sql'), 'utf8');

  // [A-01] purgeWithdrawnConsentMedia skips legal-held attempts and resolves proctoring_session_id for examId
  const examUuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const heldStudent = '11111111-1111-4111-8111-111111111111';
  const freeStudent = '22222222-2222-4222-8222-222222222222';
  const destroyedPublicIds = [];
  const deletedTables = [];
  let evidenceFilteredBySessionId = false;

  const makeChain = (tableName, rows) => {
    const state = { filters: [] };
    const chain = {
      select() { return chain; },
      eq(col, val) {
        if (tableName === 'proctoring_evidence' && col === 'proctoring_session_id') evidenceFilteredBySessionId = true;
        state.filters.push({ col, val });
        return chain;
      },
      in(col, vals) {
        if (tableName === 'proctoring_evidence' && col === 'proctoring_session_id') evidenceFilteredBySessionId = true;
        return chain;
      },
      is() { return chain; },
      or() { return chain; },
      limit() { return chain; },
      delete() {
        deletedTables.push(tableName);
        return chain;
      },
      update() { return chain; },
      then(resolve, reject) {
        if (typeof rows === 'function') {
          return Promise.resolve(rows(state.filters)).then(resolve, reject);
        }
        return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
      }
    };
    return chain;
  };

  const mockRetentionDb = {
    from(table) {
      if (table === 'proctor_locks') {
        return makeChain(table, [{ id: 'lock-1', student_id: heldStudent, exam_id: examUuid, status: 'locked' }]);
      }
      if (table === 'exam_results') {
        return makeChain(table, [{ id: 'res-held', student_id: heldStudent, exam_id: examUuid, status: 'in_progress' }]);
      }
      if (table === 'proctoring_sessions') {
        return makeChain(table, [{ id: 'psess-1', exam_id: examUuid, student_id: heldStudent, status: 'ended' }]);
      }
      if (table === 'proctor_snapshots') {
        return makeChain(table, (filters) => {
          const stuFilter = filters.find((f) => f.col === 'student_id')?.val;
          const allSnaps = [
            {
              id: 'snap-held',
              student_id: heldStudent,
              exam_id: examUuid,
              snapshot_url: 'https://res.cloudinary.com/testcloud/image/authenticated/s--sig--/v1/hrta_face_verification/held.jpg'
            },
            {
              id: 'snap-free',
              student_id: freeStudent,
              exam_id: examUuid,
              snapshot_url: 'https://res.cloudinary.com/testcloud/image/authenticated/s--sig--/v1/hrta_face_verification/free.jpg'
            }
          ];
          return { data: stuFilter ? allSnaps.filter((s) => s.student_id === stuFilter) : allSnaps, error: null };
        });
      }
      if (table === 'proctoring_evidence') {
        return makeChain(table, []);
      }
      return makeChain(table, []);
    }
  };
  const origCloudName = process.env.CLOUDINARY_CLOUD_NAME;
  let retentionHeldOut;
  let retentionFreeOut;
  try {
    process.env.CLOUDINARY_CLOUD_NAME = 'testcloud';
    const cloudClient = {
      uploader: { destroy: async (pubId) => { destroyedPublicIds.push(pubId); return { result: 'ok' }; } }
    };
    retentionHeldOut = await purgeWithdrawnConsentMedia({
      db: mockRetentionDb,
      cloudinaryClient: cloudClient,
      studentId: heldStudent,
      examId: examUuid
    });
    assert.equal(evidenceFilteredBySessionId, true, 'proctoring_evidence must filter by proctoring_session_id');
    assert.ok(retentionHeldOut.heldSkippedCount >= 1);
    assert.equal(destroyedPublicIds.includes('hrta_face_verification/held'), false);
    assert.equal(deletedTables.includes('proctoring_events'), false, 'proctoring_events delete skipped when attempt is under legal hold');

    retentionFreeOut = await purgeWithdrawnConsentMedia({
      db: mockRetentionDb,
      cloudinaryClient: cloudClient,
      studentId: freeStudent,
      examId: examUuid
    });
    assert.equal(retentionFreeOut.heldSkippedCount, 0);
    assert.equal(destroyedPublicIds.includes('hrta_face_verification/free'), true);
    assert.equal(deletedTables.includes('proctoring_events'), true);
  } finally {
    if (origCloudName === undefined) delete process.env.CLOUDINARY_CLOUD_NAME;
    else process.env.CLOUDINARY_CLOUD_NAME = origCloudName;
  }

  // [A-02] PUT /api/admin/students/:id gates sensitive identity/status/batch mutations
  assert.ok(serverSrc.includes("app.put('/api/admin/students/:id', verifyAdminJWT, gateSensitiveStudentMutation,"));
  assert.ok(serverSrc.includes("code: 'SUPERADMIN_REQUIRED_FOR_STUDENT_MUTATION'"));

  // [A-03] Bulk student CSV import restricts preview/commit to super_admin + 2FA/audit + ignoreDuplicates
  assert.match(importExportSrc, /router\.post\('\/admin\/import\/preview',\s*verifyAdminJWT,\s*requireSuperAdmin,/);
  assert.match(importExportSrc, /router\.post\('\/admin\/import\/commit',\s*verifyAdminJWT,\s*requireSuperAdmin,\s*stepUp2FaMiddleware,\s*auditReasonMiddleware,/);
  assert.ok(importExportSrc.includes("ignoreDuplicates: true"));

  // [A-04] Expired-draft auto-close runs under draft lock + status CAS + result_seal_hmac
  const draftIdx = serverSrc.indexOf("app.post('/api/student/exams/:examId/draft'");
  const draftEndIdx = serverSrc.indexOf("app.post('/api/student/exams/:examId/save-draft'", draftIdx);
  const draftSlice = serverSrc.slice(draftIdx, draftEndIdx > draftIdx ? draftEndIdx : draftIdx + 20000);
  assert.ok(draftSlice.includes('withSubjectiveLock(`draft:${existingDraft.id}`'));
  assert.ok(draftSlice.includes('const autoCloseSeal = computeExamResultSealHmac('));
  assert.match(draftSlice, /\.eq\('status',\s*'in_progress'\)\s*\.select\('id'\)/);

  // [A-05] /admin/export/snapshot enforces step-up 2FA + audit reason unconditionally; backup redacts answers & ignores APP_HMAC_SECRET fallback in prod
  assert.match(importExportSrc, /router\.get\('\/admin\/export\/snapshot',\s*verifyAdminJWT,\s*requireSuperAdmin,\s*stepUp2FaMiddleware,\s*auditReasonMiddleware,\s*heavyRequestLimiter/);
  const origEnv = process.env.NODE_ENV;
  const origBackupSec = process.env.BACKUP_SIGNING_SECRET;
  const origHmacSec = process.env.APP_HMAC_SECRET;
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.BACKUP_SIGNING_SECRET;
    process.env.APP_HMAC_SECRET = 'fallback-must-not-work-in-prod';
    const unsignedBundle = buildInstitutionalBackupBundle({
      tables: { questions: [{ id: 'q1', exam_id: examUuid, question_text: '2+2?', correct_answer: '4', explanation: 'basic math' }] },
      includePii: false
    });
    assert.equal(unsignedBundle.manifest.manifestHmac, undefined);
    assert.equal(unsignedBundle.tables.questions[0].correct_answer, undefined);
    assert.equal(unsignedBundle.tables.questions[0].explanation, undefined);
    assert.equal(unsignedBundle.tables.questions[0].answer_redacted, true);

    process.env.BACKUP_SIGNING_SECRET = 'dedicated-backup-signing-secret-for-test-only-32chars';
    const signedBundle = buildInstitutionalBackupBundle({
      tables: { questions: [{ id: 'q1', exam_id: examUuid, question_text: '2+2?', correct_answer: '4', explanation: 'basic math' }] },
      includePii: false
    });
    assert.match(String(signedBundle.manifest.manifestHmac || ''), /^v1:[0-9a-f]{64}$/);
  } finally {
    if (origEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = origEnv;
    if (origBackupSec === undefined) delete process.env.BACKUP_SIGNING_SECRET; else process.env.BACKUP_SIGNING_SECRET = origBackupSec;
    if (origHmacSec === undefined) delete process.env.APP_HMAC_SECRET; else process.env.APP_HMAC_SECRET = origHmacSec;
  }

  // [A-06] BoundedTtlCache.prototype.deleteWhere + zero remaining .cache?.entries?.() loops in server.js + unban/unsuspend Redis cleanup
  const btc = new BoundedTtlCache(100, 60_000);
  btc.set('t1', { user: { id: 'u1' } });
  btc.set('t2', { user: { id: 'u2' } });
  const evicted = btc.deleteWhere((_k, entry) => entry?.value?.user?.id === 'u1');
  assert.equal(evicted, 1);
  assert.equal(btc.get('t1'), undefined);
  assert.ok(btc.get('t2'));
  assert.equal(serverSrc.includes('.cache?.entries?.()'), false);
  assert.ok(serverSrc.includes('distributedDel(`revoked_user:${id}`)'));

  // [A-07] & [A-08] 30s TTL on userRevokedBeforeCache & tokenIssuedAtMs on all activeAdminSessions stores + Fast-Path 3/4 cutoff checks
  assert.ok(serverSrc.includes('userRevokedBeforeCache.set(cleanId, { cutoffMs, expiresAt: Date.now() + 30 * 1000 })'));
  assert.ok(serverSrc.includes('tokenIssuedAtMs: fp3IssuedAtMs || Date.now()'));
  assert.ok(serverSrc.includes('tokenIssuedAtMs: fp4IssuedAtMs || Date.now()'));

  // [A-09] GET /api/verify-scorecard-token checks result_seal_hmac
  const verScIdx = serverSrc.indexOf("app.get('/api/verify-scorecard-token'");
  const verScSlice = serverSrc.slice(verScIdx, verScIdx + 8000);
  assert.ok(verScSlice.includes('verifyExamResultSealHmac(resultData)'));
  assert.ok(verScSlice.includes("code: 'RESULT_SEAL_VERIFICATION_FAILED'"));

  // [A-10] DELETE subjective-image runs Postgres CAS BEFORE Cloudinary destroy
  const delImgIdx = serverSrc.indexOf("app.delete('/api/student/exams/:examId/subjective-image'");
  const delImgSlice = serverSrc.slice(delImgIdx, delImgIdx + 5000);
  const casPos = delImgSlice.indexOf(".eq('status', 'in_progress')");
  const destroyPos = delImgSlice.indexOf('cloudinary.uploader.destroy');
  assert.ok(casPos > 0 && destroyPos > 0 && casPos < destroyPos);

  // [A-12] & [A-13] Unified payment:order:<id> lock across verify, reconcile, cancel, webhook & admin revoke (+ 2FA/audit gate)
  assert.ok(payRoutesSrc.includes('withDistributedLock(`payment:order:${String(orderId).trim()}`'));
  assert.ok(payWhSrc.includes('withDistributedLock(`payment:order:${order.id}`'));
  assert.match(payWhSrc, /router\.post\('\/admin\/payments\/orders\/:orderId\/revoke',\s*verifyAdminJWT,\s*requireSuperAdmin,\s*stepUp2FaMiddleware,\s*auditReasonMiddleware,/);

  // [A-14] & [A-16] Migration 60 pins search_path & adds increment_student_ai_quota_atomic; INFLIGHT TTL=120s; Turso asset ownership & fail-closed usage
  assert.ok(mig60.includes('SET search_path = public, pg_temp'));
  assert.ok(mig60.includes('CREATE OR REPLACE FUNCTION public.increment_student_ai_quota_atomic('));
  assert.ok(aiQuotaSrc.includes('INFLIGHT_TTL_SECONDS = 120'));
  assert.ok(aiRoutesSrc.indexOf('incrementInFlight(actualStudentId)') < aiRoutesSrc.indexOf('checkAiBurstRateLimit(actualStudentId'));
  assert.ok(aiRoutesSrc.includes('AI usage history store is temporarily unavailable; please retry shortly.'));
  assert.ok(tursoSrc.includes('isAssetOwnedByStudent(pubId, validIds)'));

  // [A-15] Consent service rejects trivial dummy guardian referenceToken on minor consent
  const validPurposes = Object.fromEntries(CONSENT_PURPOSES.map((p) => [p.key, true]));
  const minorDummyCheck = validateConsentGrantPayload({
    noticeVersion: buildConsentNotice().noticeVersion,
    purposes: validPurposes,
    isMinor: true,
    guardianAttestation: {
      guardianName: 'Parent One',
      guardianContact: 'parent@example.org',
      verificationMethod: 'parent_email',
      referenceToken: '1234',
      confirmed: true
    }
  });
  assert.equal(minorDummyCheck.valid, false);
  assert.equal(minorDummyCheck.code, 'GUARDIAN_ATTESTATION_INVALID');

  // [A-17] & [A-18] risk_version CAS in proctoringRoutes + 503 status preservation
  assert.equal((proctorSrc.match(/CONCURRENT_RISK_UPDATE/g) || []).length, 2);
  assert.ok(proctorSrc.includes("const status = err?.status === 503 ? 503 : 500;"));
  assert.ok(nonceMwSrc.includes('Number.isInteger(err?.status)') && nonceMwSrc.includes('status === 503'));

  // [A-19] Exact decimal currency conversion + production fail-closed voucher release
  assert.equal(parseDecimalCurrencyToMinorUnits('19.99'), 1999);
  assert.equal(parseDecimalCurrencyToMinorUnits('100.5'), 10050);
  assert.equal(parseDecimalCurrencyToMinorUnits(undefined), null);
  assert.ok(payWhSrc.includes('parseDecimalCurrencyToMinorUnits(orderObj.order_amount)'));

  const prevNodeEnv2 = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    const flowProd = createPaymentFlowService({
      supabaseAdmin: {
        from() { return makeChain('batch_voucher_redemptions', []); },
        rpc: async () => ({ data: null, error: { code: '42883', message: 'function release_batch_voucher_for_order_atomic does not exist' } })
      },
      decryptStudent: (x) => x,
      stripSqlLikeWildcards: (x) => x,
      invalidateAccessPolicyCache: () => {},
      invalidateExamAccessCaches: () => {},
      paymentSecurityTelemetry: {},
      pushSecurityEvent: () => {},
      auditLogQueue: { enqueue: () => {} },
      outboundWebhookManager: { emit: async () => {} },
      uuidRegex: /^[0-9a-f-]{36}$/i
    });
    const relRes = await flowProd.releaseVoucherSlot({ voucherId: 'v-1', orderId: 'o-1' });
    assert.equal(relRes.ok, false);
  } finally {
    if (prevNodeEnv2 === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevNodeEnv2;
  }

  // [A-20] advrl prefixKey, aiRoutes admin quota step-up/audit gates & scrubPiiForLlm IP/phone redaction
  assert.ok(advRlSrc.includes('prefixKey(`advrl:${key}`)'));
  assert.match(aiRoutesSrc, /router\.post\('\/admin\/quotas',\s*requireAiStepUp2FA,\s*requireAiAuditReason/);
  assert.match(aiRoutesSrc, /router\.post\('\/admin\/quotas\/override',\s*requireAiStepUp2FA,\s*requireAiAuditReason/);
  assert.match(aiRoutesSrc, /router\.post\('\/admin\/quotas\/reset-student',\s*requireAiStepUp2FA,\s*requireAiAuditReason/);
  const origCallGroq = aiService._callGroqChatModel;
  const origActiveModels = aiService.activeChatModels;
  let scrubbedPrompt = '';
  try {
    aiService.activeChatModels = ['mock-json-model'];
    aiService._callGroqChatModel = async (_model, messages) => {
      scrubbedPrompt = String(messages?.[1]?.content || '');
      return 'Clean report';
    };
    await aiService.generateProctoringReport({
      studentName: 'Jane Doe',
      examTitle: 'Chem Final',
      riskScore: 10,
      riskLevel: 'LOW',
      events: [{ timestamp: '2026-06-01T10:00:00Z', event_type: 'TAB_SWITCH', details: 'IP 203.0.113.45 alt 2001:db8:85a3::8a2e:370:7334 call +91-9876543210' }]
    });
    assert.equal(scrubbedPrompt.includes('203.0.113.45'), false);
    assert.equal(scrubbedPrompt.includes('8a2e:370:7334'), false);
    assert.equal(scrubbedPrompt.includes('9876543210'), false);
  } finally {
    aiService._callGroqChatModel = origCallGroq;
    aiService.activeChatModels = origActiveModels;
  }
});
