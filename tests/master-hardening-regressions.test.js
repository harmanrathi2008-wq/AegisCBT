import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildInstitutionalBackupBundle,
  verifyBackupBundle
} from '../services/backupExportService.js';
import { hashOtp, verifyOtp } from '../services/otpService.js';
import { pushCloudflareEdgeBan, removeCloudflareEdgeBan, getCloudflareEdgeSyncStats } from '../services/cloudflareEdgeSync.js';
import { inspectAndRedactOutboundPayload } from '../middleware/dlpEgressShield.js';
import { isAllowedOrigin } from '../middleware/originValidation.js';
import { createPaymentFlowService } from '../backend/app/services/paymentFlowService.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('backup manifest HMAC, admin-secret stripping, and extra-table rejection are enforced', () => {
  const priorSecret = process.env.BACKUP_SIGNING_SECRET;
  process.env.BACKUP_SIGNING_SECRET = 'unit-test-backup-key';
  try {
    const bundle = buildInstitutionalBackupBundle({
      includePii: true,
      tables: {
        admins: [{ id: 'admin-1', password_hash: 'pw-hash', mfa_secret: 'mfa', totp_secret: 'totp', refresh_token_hash: 'refresh', role: 'admin' }],
        exams: [{ id: 'exam-1' }]
      }
    });
    assert.match(bundle.manifest.manifestHmac, /^v1:[a-f0-9]{64}$/);
    assert.deepEqual(bundle.tables.admins[0], { id: 'admin-1', role: 'admin' });
    assert.equal(verifyBackupBundle(bundle).valid, true);

    const tamperedHmac = structuredClone(bundle);
    tamperedHmac.manifest.manifestHmac = `v1:${'0'.repeat(64)}`;
    assert.equal(verifyBackupBundle(tamperedHmac).valid, false);

    const extraTable = structuredClone(bundle);
    extraTable.tables.unlisted_sensitive_table = [{ secret: 'not checksummed' }];
    assert.equal(verifyBackupBundle(extraTable).errors.some((error) => error.includes('unlisted_sensitive_table')), true);
  } finally {
    if (priorSecret === undefined) delete process.env.BACKUP_SIGNING_SECRET;
    else process.env.BACKUP_SIGNING_SECRET = priorSecret;
  }
});

test('OTP hashes are keyed and recipient/purpose separated; legacy unkeyed SHA-256 rows are rejected (AUDIT-L7-005)', async () => {
  const priorSecret = process.env.OTP_HMAC_SECRET;
  process.env.OTP_HMAC_SECRET = 'unit-test-otp-key';
  try {
    const base = hashOtp('123456', { recipient: ' Student@Example.edu ', purpose: 'student_login' });
    assert.match(base, /^v2:[a-f0-9]{64}$/);
    assert.notEqual(base, hashOtp('123456', { recipient: 'other@example.edu', purpose: 'student_login' }));
    assert.notEqual(base, hashOtp('123456', { recipient: 'student@example.edu', purpose: 'admin_login' }));

    const legacyOtp = '654321';
    const legacyRecord = {
      id: 'otp-1',
      email: 'student@example.edu',
      purpose: 'STUDENT_LOGIN',
      otp_hash: crypto.createHash('sha256').update(legacyOtp).digest('hex'),
      attempts: 0
    };
    const fakeSupabase = {
      rpc: async () => ({ data: 1, error: null }),
      from() {
        return Object.assign({
          operation: 'select',
          select() { return this; },
          eq() { return this; },
          gt() { return this; },
          order() { return this; },
          limit() { return this; },
          maybeSingle: async () => ({ data: legacyRecord, error: null }),
          delete() { this.operation = 'delete'; return this; },
          then(resolve) { resolve({ data: this.operation === 'delete' ? [{ id: legacyRecord.id }] : [], error: null }); return this; }
        });
      }
    };
    const rejected = await verifyOtp({
      supabase: fakeSupabase,
      recipient: legacyRecord.email,
      purpose: legacyRecord.purpose,
      otp: legacyOtp
    });
    assert.equal(rejected.success, false, 'Legacy unsalted SHA-256 OTP hashes must be rejected');

    const v2Record = {
      id: 'otp-2',
      email: 'student@example.edu',
      purpose: 'STUDENT_LOGIN',
      otp_hash: hashOtp('123456', { recipient: 'student@example.edu', purpose: 'STUDENT_LOGIN' }),
      attempts: 0
    };
    const v2Supabase = {
      rpc: async () => ({ data: 1, error: null }),
      from() {
        return Object.assign({
          operation: 'select',
          select() { return this; },
          eq() { return this; },
          gt() { return this; },
          order() { return this; },
          limit() { return this; },
          maybeSingle: async () => ({ data: v2Record, error: null }),
          delete() { this.operation = 'delete'; return this; },
          then(resolve) { resolve({ data: this.operation === 'delete' ? [{ id: v2Record.id }] : [], error: null }); return this; }
        });
      }
    };
    const verified = await verifyOtp({
      supabase: v2Supabase,
      recipient: v2Record.email,
      purpose: v2Record.purpose,
      otp: '123456'
    });
    assert.equal(verified.success, true);
  } finally {
    if (priorSecret === undefined) delete process.env.OTP_HMAC_SECRET;
    else process.env.OTP_HMAC_SECRET = priorSecret;
  }
});

test('Cloudflare edge bans default to managed challenge and their lookup includes all rule modes', async () => {
  const env = { CLOUDFLARE_API_TOKEN: 'unit-token', CLOUDFLARE_ZONE_ID: 'unit-zone' };
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (options.method === 'POST') {
      return { ok: true, status: 200, json: async () => ({ result: { id: 'rule-1' } }) };
    }
    if (options.method === 'DELETE') {
      return { ok: true, status: 200, json: async () => ({ success: true }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ result: [{ id: 'rule-1', notes: 'HRTA_AEGIS_AUTO_BAN: test' }] })
    };
  };
  const pushed = await pushCloudflareEdgeBan('8.8.4.4', 'test rule', { env, fetchImpl, ttlMinutes: 10 });
  assert.equal(pushed.ok, true);
  assert.equal(JSON.parse(calls[0].options.body).mode, 'managed_challenge');
  assert.ok(getCloudflareEdgeSyncStats(env).activeTrackedBans >= 1);
  const removed = await removeCloudflareEdgeBan('8.8.4.4', { env, fetchImpl });
  assert.equal(removed.ok, true);
  assert.equal(calls.some((call) => call.url.includes('&mode=block')), false);
});

test('unauthorized error responses redact database diagnostics and origins reject paths', () => {
  const inspected = inspectAndRedactOutboundPayload({
    error: 'relation "students_private" does not exist',
    hint: 'SQLSTATE 42P01'
  }, { isErrorResponse: true });
  assert.equal(inspected.sanitized.error, 'An internal error occurred.');
  assert.equal(inspected.sanitized.hint, 'An internal error occurred.');

  const priorFrontend = process.env.FRONTEND_URL;
  process.env.FRONTEND_URL = 'https://portal.example.test';
  try {
    assert.equal(isAllowedOrigin('https://portal.example.test'), true);
    assert.equal(isAllowedOrigin('https://portal.example.test/untrusted-path'), false);
    assert.equal(isAllowedOrigin('javascript://portal.example.test'), false);
  } finally {
    if (priorFrontend === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = priorFrontend;
  }
});

test('payment revocation uses a status CAS and only suspends enrollment after the order transition', async () => {
  const operations = [];
  const supabaseAdmin = {
    from(table) {
      const state = { table, operation: 'select' };
      const chain = {
        update(payload) { state.operation = 'update'; state.payload = payload; return chain; },
        eq(key, value) { state[key] = value; return chain; },
        in(key, values) { state[key] = values; return chain; },
        select() { return chain; },
        maybeSingle: async () => {
          operations.push(state);
          return { data: { id: 'order-1', status: 'refunded' }, error: null };
        },
        then(resolve) {
          operations.push(state);
          resolve({ error: null });
          return chain;
        }
      };
      return chain;
    }
  };
  const flow = createPaymentFlowService({
    supabaseAdmin,
    invalidateAccessPolicyCache: () => {},
    invalidateExamAccessCaches: () => {},
    paymentSecurityTelemetry: { autoRevocations: 0 },
    pushSecurityEvent: () => {},
    auditLogQueue: { enqueue: () => {} },
    outboundWebhookManager: { emit: async () => {} }
  });
  const result = await flow.revokeEnrollmentForOrder({
    order: { id: 'order-1', student_id: 'student-1', batch_id: 'batch-1' },
    newOrderStatus: 'refunded'
  });
  assert.equal(result.ok, true);
  assert.equal(operations[0].table, 'batch_payment_orders');
  assert.deepEqual(operations[0].status, ['created', 'pending', 'verified']);
  assert.equal(operations[1].table, 'student_batch_enrollments');
  assert.equal(operations[1].payload.status, 'suspended');
});

test('route and migration regressions preserve the hardening requirements', () => {
  const server = fs.readFileSync(path.join(repoRoot, 'server.js'), 'utf8');
  const migration = fs.readFileSync(path.join(repoRoot, 'supabase/migrations/51_aegis_security_hardening.sql'), 'utf8');
  const backupCli = fs.readFileSync(path.join(repoRoot, 'scripts/backup-export.js'), 'utf8');
  const paymentWebhook = fs.readFileSync(path.join(repoRoot, 'backend/app/routes/paymentWebhookAdminRoutes.js'), 'utf8');
  const paymentFlow = fs.readFileSync(path.join(repoRoot, 'backend/app/services/paymentFlowService.js'), 'utf8');
  const nonceRoutes = fs.readFileSync(path.join(repoRoot, 'backend/app/routes/proctoringRoutes.js'), 'utf8');
  const auditQueue = fs.readFileSync(path.join(repoRoot, 'services/auditLogQueue.js'), 'utf8');
  const runner = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

  assert.match(server, /canonicalLockKey\s*=\s*cleanAppId\.toLowerCase\(\)\.replace\(\/\[\^a-z0-9\]\/g, ''\)/);
  assert.match(server, /PROCTOR_LOCK_IMMUTABLE/);
  assert.match(server, /timeSpent total exceeds the server-authoritative attempt duration/);
  assert.match(server, /Valid subjective upload token or authenticated session required/);
  assert.match(migration, /increment_persistent_otp_attempts/);
  assert.match(migration, /Service role full access on active_visitor_sessions/);
  assert.match(migration, /prevent_proctor_lock_downgrade/);
  assert.match(migration, /SET search_path =/);
  assert.match(backupCli, /\.range\(from, from \+ PAGE_SIZE - 1\)/);
  assert.match(paymentWebhook, /sameIdempotentEvent/);
  assert.match(paymentWebhook, /if \(!finalized\?\.ok\)/);
  assert.match(paymentFlow, /\.in\('status', allowedPriorStatuses\)/);
  assert.match(paymentFlow, /if \(enrollmentError\)/);
  assert.match(nonceRoutes, /MAX_PROCTORING_REPLAY_KEYS = 20_000/);
  assert.match(auditQueue, /async drain\(timeoutMs = 5000\)/);
  assert.match(runner.scripts.test, /--input-type=module/);
});
