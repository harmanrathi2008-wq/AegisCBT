import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { configureSecurityHeaders, markCloudflareEdgeHeaders } from '../middleware/securityHeaders.js';
import {
  createProctoringNonceIssuerMiddleware,
  createProctoringNonceValidatorMiddleware
} from '../middleware/proctoringNonceMiddleware.js';
import { TelemetryReplayGuard, computeTelemetryPayloadHash, signTelemetryEventV2 } from '../services/examIntegrityService.js';
import { createLiveKitWebhookHandler } from '../backend/app/routes/proctoringRoutes.js';
import { getAuditSecret, getSecret } from '../services/cryptoService.js';
import {
  parseStorageObjectRef,
  destroyMediaAssets,
  purgeExpiredProctoringEvidence,
  purgeStudentMediaAndRecords
} from '../services/evidenceRetentionService.js';

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function createMockHttpRes() {
  const headers = {};
  let headStatus = null;
  return {
    statusCode: 200,
    body: null,
    headers,
    getHeader(name) {
      return headers[String(name).toLowerCase()];
    },
    setHeader(name, value) {
      headers[String(name).toLowerCase()] = value;
      return this;
    },
    removeHeader(name) {
      delete headers[String(name).toLowerCase()];
      return this;
    },
    writeHead(code, ..._args) {
      headStatus = code;
      this.statusCode = code;
      return this;
    },
    getHeadStatus() {
      return headStatus;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    send(payload) {
      this.body = payload;
      return this;
    }
  };
}

test('1. High-Priority: LiveKit webhook handler verifies exact raw wire bytes before JSON serialization', async () => {
  const prevSecret = process.env.LIVEKIT_API_SECRET;
  const secret = 'livekit-secret-for-raw-byte-test-123456';
  process.env.LIVEKIT_API_SECRET = secret;

  try {
    const handler = createLiveKitWebhookHandler();
    // Pretty-printed JSON whose formatting differs from JSON.stringify(obj)
    const rawWire = Buffer.from('{\n  "event":   "participant_left",\n  "room": { "name": "exam_ex-1" }\n}', 'utf8');
    const bodyHash = crypto.createHash('sha256').update(rawWire).digest('base64');

    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const claims = Buffer.from(JSON.stringify({
      iss: 'livekit-test',
      jti: `jti-${crypto.randomUUID()}`,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 60,
      sha256: bodyHash
    })).toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(`${header}.${claims}`).digest('base64url');
    const authHeader = `Bearer ${header}.${claims}.${sig}`;

    // When rawBuffer is missing (e.g. JSON parsed prematurely without Buffer), reject 400
    const parsedOnlyRes = createMockHttpRes();
    await handler({ headers: { authorization: authHeader }, body: { event: 'participant_left' } }, parsedOnlyRes);
    assert.equal(parsedOnlyRes.statusCode, 400);

    // When req.rawBodyBuffer preserves pretty-printed bytes, SHA-256 passes cleanly
    const rawRes = createMockHttpRes();
    await handler({
      headers: { authorization: authHeader },
      rawBodyBuffer: rawWire,
      body: rawWire,
      app: { locals: {} }
    }, rawRes);
    assert.equal(rawRes.statusCode, 200);
    assert.equal(rawRes.body.success, true);

    const serverSrc = readRel('server.js');
    const rawBlockStart = serverSrc.indexOf("'/api/proctoring/livekit-webhook'");
    const parseJsonIdx = serverSrc.indexOf('app.use(parseJson1mb)');
    assert.ok(rawBlockStart !== -1 && rawBlockStart < parseJsonIdx, 'livekit-webhook raw middleware must precede parseJson1mb');
  } finally {
    if (prevSecret === undefined) delete process.env.LIVEKIT_API_SECRET;
    else process.env.LIVEKIT_API_SECRET = prevSecret;
  }
});

test('2. High-Priority: evidenceRetentionService purges DB rows, clears snapshot URLs, and deletes Cloudinary & Supabase Storage media', async () => {
  const destroyedCalls = [];
  const storageRemovedCalls = [];
  const updatedNullColumns = [];
  const deletedIdsByTable = new Map();

  const sampleRows = {
    proctoring_evidence: [
      { id: 'evid-1', file_url: 'storage://hrta-files/proctor-snapshots/snap_evid_1.jpg', expires_at: '2025-01-01T00:00:00.000Z' }
    ],
    proctoring_events: [
      { id: 'evt-1', metadata: { snapshotUrl: 'https://res.cloudinary.com/demo/image/authenticated/v1/proctor_snaps/s1.jpg' } }
    ],
    proctor_snapshots: [
      { id: 'snap-1', snapshot_url: 'storage://hrta-files/proctor-snapshots/proctor_stu1_ex1_1.jpg' }
    ],
    proctor_face_snapshots: [
      { id: 'fsnap-1', snapshot_url: 'https://res.cloudinary.com/demo/image/authenticated/v1/face_snaps/f1.png' }
    ],
    exam_results: [
      {
        face_snapshot_url: 'storage://hrta-files/proctor-snapshots/proctor_stu1_ex1_1.jpg',
        answers: { q1: { images: [{ public_id: 'hrta_subjective_work/ex1/stu1/page1' }] } }
      }
    ]
  };

  const fakeDb = {
    storage: {
      from(bucket) {
        return {
          async remove(paths) {
            storageRemovedCalls.push({ bucket, paths });
            return { data: paths, error: null };
          }
        };
      }
    },
    from(table) {
      let mode = 'select';
      let updatePayload = null;
      const filters = [];
      const builder = {
        select() { return builder; },
        or() { return builder; },
        lt() { return builder; },
        in(col, vals) { filters.push([col, vals]); return builder; },
        eq(col, val) { filters.push([col, [val]]); return builder; },
        update(vals) { mode = 'update'; updatePayload = vals; return builder; },
        delete() { mode = 'delete'; return builder; },
        then(resolve, reject) {
          if (mode === 'delete') {
            const ids = filters.find(([c]) => c === 'id')?.[1] || [];
            deletedIdsByTable.set(table, (deletedIdsByTable.get(table) || []).concat(ids));
            return Promise.resolve({ data: ids.map((id) => ({ id })), error: null }).then(resolve, reject);
          }
          if (mode === 'update') {
            updatedNullColumns.push({ table, updatePayload, filters });
            return Promise.resolve({ data: [], error: null }).then(resolve, reject);
          }
          const rows = sampleRows[table] || [];
          return Promise.resolve({ data: rows, count: rows.length, error: null }).then(resolve, reject);
        }
      };
      return builder;
    }
  };

  const fakeCloudinary = {
    uploader: {
      async destroy(publicId, opts) {
        destroyedCalls.push({ publicId, opts });
        return { result: 'ok' };
      }
    }
  };

  assert.deepEqual(parseStorageObjectRef('storage://hrta-files/proctor-snapshots/a.jpg'), {
    bucket: 'hrta-files',
    objectPath: 'proctor-snapshots/a.jpg'
  });

  const purgeRes = await purgeExpiredProctoringEvidence({
    db: fakeDb,
    retentionDays: 30,
    cloudinaryClient: fakeCloudinary
  });
  assert.equal(purgeRes.purgedCount, 4);
  assert.deepEqual(purgeRes.counts, { events: 1, evidence: 1, snapshots: 1, faceSnapshots: 1 });
  assert.ok(storageRemovedCalls.some((c) => c.bucket === 'hrta-files' && c.paths.includes('proctor-snapshots/proctor_stu1_ex1_1.jpg')));
  assert.ok(destroyedCalls.some((c) => c.publicId === 'proctor_snaps/s1' && c.opts.type === 'authenticated'));
  assert.ok(destroyedCalls.some((c) => c.publicId === 'face_snaps/f1' && c.opts.type === 'authenticated'));
  assert.ok(updatedNullColumns.some((u) => u.table === 'students' && u.updatePayload.snapshot_url === null));
  assert.ok(updatedNullColumns.some((u) => u.table === 'exam_results' && u.updatePayload.face_snapshot_url === null));

  let tursoWipedFor = null;
  destroyedCalls.length = 0;
  storageRemovedCalls.length = 0;
  const studentPurgeRes = await purgeStudentMediaAndRecords({
    studentId: 'stu-1',
    studentRow: { id: 'stu-1', avatar_url: 'https://res.cloudinary.com/demo/image/upload/v1/avatars/stu1.jpg', id_card_url: 'storage://hrta-files/idcards/stu1.png' },
    db: fakeDb,
    cloudinaryClient: fakeCloudinary,
    tursoService: {
      async purgeAllDataForStudent(ids) {
        tursoWipedFor = ids;
        return { ok: true, destroyedCount: 1 };
      }
    }
  });
  assert.equal(studentPurgeRes.ok, true);
  assert.ok(tursoWipedFor.includes('stu-1'));
  assert.ok(destroyedCalls.some((c) => c.publicId === 'hrta_subjective_work/ex1/stu1/page1' && c.opts.type === 'authenticated'));
  assert.ok(destroyedCalls.some((c) => c.publicId === 'avatars/stu1' && c.opts.type === 'upload'));
  assert.ok(storageRemovedCalls.some((c) => c.bucket === 'hrta-files' && c.paths.includes('idcards/stu1.png')));
  await destroyMediaAssets({ urls: [], cloudinaryPublicIds: [], supabaseAdmin: fakeDb, cloudinaryClient: fakeCloudinary });
});

test('3. High-Priority: check_schema.sql uses PostgreSQL catalogs instead of MySQL key_column_usage columns', () => {
  const sql = readRel('supabase/diagnostics/check_schema.sql');
  assert.equal(sql.includes('referenced_table_schema'), false);
  assert.equal(sql.includes('pg_catalog.pg_constraint'), true);
  assert.equal(sql.includes('relrowsecurity'), true);
  assert.equal(sql.includes('has_function_privilege'), true);
  assert.equal(sql.includes('pg_catalog.pg_trigger'), true);
});

test('4. Medium-Priority: Dockerfile/compose target /healthz, securityHeaders sync X-HRTA-Edge-Node post-verifyCloudflareSecret, and blockManager prioritizes verified CF-Connecting-IP', async () => {
  const dockerfile = readRel('Dockerfile');
  const compose = readRel('docker-compose.yml');
  assert.ok(dockerfile.includes('http://127.0.0.1:3000/healthz'));
  assert.equal(dockerfile.includes('/api/health'), false);
  assert.ok(compose.includes('http://127.0.0.1:3000/healthz'));
  assert.equal(compose.includes('/api/health'), false);

  // Header sync: configureSecurityHeaders runs before req.cfEdgeVerified = true, then markCloudflareEdgeHeaders + writeHead
  const req = { method: 'GET', headers: {}, originalUrl: '/api/exams', path: '/api/exams' };
  const res = createMockHttpRes();
  await new Promise((resolve) => configureSecurityHeaders(req, res, resolve));
  assert.equal(res.getHeader('x-hrta-edge-node'), 'ORIGIN_DIRECT');

  req.cfEdgeVerified = true;
  await new Promise((resolve) => markCloudflareEdgeHeaders(req, res, resolve));
  assert.equal(res.getHeader('x-hrta-edge-node'), 'CLOUDFLARE_EDGE');
  assert.equal(res.getHeader('server'), 'cloudflare');

  // Early 403 before verifyCloudflareSecret keeps Helmet headers & ORIGIN_DIRECT
  const unverifiedRes = createMockHttpRes();
  await new Promise((resolve) => configureSecurityHeaders({ method: 'GET', headers: {}, originalUrl: '/api/exams', path: '/api/exams' }, unverifiedRes, resolve));
  unverifiedRes.writeHead(403);
  assert.equal(unverifiedRes.getHeader('x-hrta-edge-node'), 'ORIGIN_DIRECT');
  assert.equal(unverifiedRes.getHeader('server'), undefined);
  assert.ok(unverifiedRes.getHeader('x-content-type-options'));

  // blockManager extractRealClientIp prefers CF-Connecting-IP over proxyaddr Cloudflare POP IP
  const prevCidrs = process.env.TRUSTED_PROXY_CIDRS;
  const prevEnv = process.env.NODE_ENV;
  process.env.TRUSTED_PROXY_CIDRS = '10.0.0.0/8';
  process.env.NODE_ENV = 'production';
  try {
    const bm = await import(`../middleware/blockManager.js?trusted_proxy_test=${Date.now()}`);
    const ip = bm.extractRealClientIp({
      cfEdgeVerified: true,
      socket: { remoteAddress: '10.0.0.5' },
      headers: {
        'cf-connecting-ip': '203.0.113.42',
        'x-forwarded-for': '203.0.113.42, 172.64.0.10'
      }
    });
    assert.equal(ip, '203.0.113.42');
    bm.stopBlocklistSync();
  } finally {
    if (prevCidrs === undefined) delete process.env.TRUSTED_PROXY_CIDRS;
    else process.env.TRUSTED_PROXY_CIDRS = prevCidrs;
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
  }
});

test('5. Medium-Priority: proctoringNonceMiddleware preserves lastSeq across 503 REPLAY_STORE_UNAVAILABLE so retry succeeds', async () => {
  const keys = ['NODE_ENV', 'ALLOW_LOCAL_TELEMETRY_REPLAY_FALLBACK', 'APP_HMAC_SECRET', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN'];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  delete process.env.ALLOW_LOCAL_TELEMETRY_REPLAY_FALLBACK;
  process.env.NODE_ENV = 'production';
  process.env.APP_HMAC_SECRET = 'test-prod-hmac-secret-0123456789abcd';

  try {
    const guard = new TelemetryReplayGuard({ maxDriftMs: 60_000 });
    const issuer = createProctoringNonceIssuerMiddleware({ guard });
    const validator = createProctoringNonceValidatorMiddleware({ streamType: 'event', guard });

    const issueReq = { user: { id: 'stu-retry', role: 'student' }, body: { examId: 'ex-retry' }, headers: {} };
    await new Promise((r) => issuer(issueReq, createMockHttpRes(), r));
    const { sessionId, nonce, ephemeralKey } = issueReq.proctoringNonceSession;

    const ts = Date.now();
    const metadata = { tabSwitchCount: 1 };
    const sig = signTelemetryEventV2({
      secret: ephemeralKey,
      sessionId,
      studentId: 'stu-retry',
      examId: 'ex-retry',
      nonce,
      seq: 1,
      timestamp: ts,
      payloadHash: computeTelemetryPayloadHash({ eventType: 'TAB_SWITCH', examId: 'ex-retry', metadata })
    });

    const buildReq = () => ({
      user: { id: 'stu-retry', role: 'student' },
      headers: {},
      body: { examId: 'ex-retry', eventType: 'TAB_SWITCH', metadata, sessionId, nonce, seq: 1, timestamp: ts, signature: sig }
    });

    const res503 = createMockHttpRes();
    let next503 = false;
    await validator(buildReq(), res503, () => { next503 = true; });
    assert.equal(next503, false);
    assert.equal(res503.statusCode, 503);
    assert.equal(res503.body.code, 'REPLAY_STORE_UNAVAILABLE');
    assert.equal(guard.getSessionState({ studentId: 'stu-retry', examId: 'ex-retry', sessionId }).lastSeq, 0);

    // Retry same seq=1 after replay store availability returns must succeed cleanly
    process.env.ALLOW_LOCAL_TELEMETRY_REPLAY_FALLBACK = 'true';
    const res200 = createMockHttpRes();
    let next200 = false;
    await validator(buildReq(), res200, () => { next200 = true; });
    assert.equal(next200, true);
    assert.equal(guard.getSessionState({ studentId: 'stu-retry', examId: 'ex-retry', sessionId }).lastSeq, 1);
  } finally {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
});

test('6. Medium & Low-Priority: Migration 53 RPC revokes, distinct AUDIT_SECRET in production, narrow anomaly bypass, Razorpay dedup, Android FileProvider, CI & docs sync', () => {
  const mig53 = readRel('supabase/migrations/53_revoke_post_06_rpc_exec.sql');
  for (const sig of [
    'public.cleanup_expired_signaling()',
    'public.prune_stale_active_sessions()',
    'public.clean_expired_security_tokens()',
    'public.redeem_batch_voucher_atomic(uuid)',
    'public.release_batch_voucher_atomic(uuid)'
  ]) {
    assert.ok(mig53.includes(sig), `Migration 53 must cover ${sig}`);
  }
  assert.ok(/REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated/.test(mig53));

  const prevEnv = process.env.NODE_ENV;
  const prevAudit = process.env.AUDIT_SECRET;
  const prevSa = process.env.SUPER_ADMIN_SECRET;
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.AUDIT_SECRET;
    process.env.SUPER_ADMIN_SECRET = 'super_admin_secret_0123456789abcdef0123';
    assert.throws(() => getAuditSecret(), /AUDIT_SECRET/);

    process.env.AUDIT_SECRET = process.env.SUPER_ADMIN_SECRET;
    assert.throws(() => getSecret('AUDIT_SECRET'), /distinct from SUPER_ADMIN_SECRET/);

    process.env.AUDIT_SECRET = 'distinct_audit_secret_0123456789abcdef0123';
    assert.equal(getAuditSecret(), process.env.AUDIT_SECRET);
  } finally {
    if (prevEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevEnv;
    if (prevAudit === undefined) delete process.env.AUDIT_SECRET; else process.env.AUDIT_SECRET = prevAudit;
    if (prevSa === undefined) delete process.env.SUPER_ADMIN_SECRET; else process.env.SUPER_ADMIN_SECRET = prevSa;
  }

  const aiShield = readRel('middleware/aiAnomalyShield.js');
  assert.equal(aiShield.includes("path.startsWith('/api/ai/')"), false);
  assert.equal(aiShield.includes("path.startsWith('/api/admin/')"), false);

  const payWh = readRel('backend/app/routes/paymentWebhookAdminRoutes.js');
  assert.equal(payWh.includes("gatewayEventId = String(req.headers['x-razorpay-event-id']"), false);

  const filePaths = readRel('android/app/src/main/res/xml/file_paths.xml');
  assert.equal(filePaths.includes('path="."'), false);

  const ciYml = readRel('.github/workflows/ci.yml');
  assert.ok(ciYml.includes('npm ci --ignore-scripts'));
  assert.ok(ciYml.includes('actions/checkout@11d5960a326750d5838078e36cf38b85af677262'));
  assert.ok(ciYml.includes('actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020'));
  assert.ok(ciYml.includes('npm run setup:db -- --apply'));
  assert.ok(ciYml.includes('check_schema.sql'));

  assert.ok(readRel('README.md').includes('53_revoke_post_06_rpc_exec.sql'));
  assert.ok(readRel('SELF_HOSTING.md').includes('/readyz'));
  assert.ok(readRel('THREAT_MODEL.md').includes('API_NAT_IP_MAX_PER_MIN=2000'));
});
