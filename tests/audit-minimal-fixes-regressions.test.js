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
      isTokenRevokedInStore, isUserRevokedInStore, logSecurityEvent, getJwtCandidateSecrets,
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
          return Promise.resolve({
            data: mode === 'fastpath3'
              ? [{ user_id: mockAdmin.id, ip_address: '198.51.100.10', user_agent: 'AegisAdmin/1.0', is_revoked: false, expires_at: new Date(Date.now() + 60_000).toISOString() }]
              : [],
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

  // Fast-path 4: authenticates once from IP A and rejects cross-subnet replay on 2nd request via Fast-path 1
  mode = 'fastpath4';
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
