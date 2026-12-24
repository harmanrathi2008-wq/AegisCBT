import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  acquireDistributedLeaseStatus,
  releaseDistributedLease,
  withDistributedLock,
  resetRedisCircuitForTests
} from '../services/distributedStore.js';
import { isPrivateOrReservedIp } from '../services/outboundWebhookService.js';
import { evaluateSoarPlaybook } from '../services/soarEngine.js';
import { pushCloudflareEdgeBan } from '../services/cloudflareEdgeSync.js';
import { isCloudflareIpv4, isCloudflareIpv6 } from '../middleware/cloudflareHeaderShield.js';
import { isExamOrTelemetryRoute } from '../middleware/rateLimiters.js';
import { isInternalTelemetryOrHealthPath } from '../services/paymentTelemetryService.js';
import { sanitizeHrefUrl, safeMarkdownUrlTransform } from '../src/lib/urlSafety.js';
import { sanitizeSvgContent } from '../src/lib/svgSanitizer.js';

const ROOT = process.cwd();

function mockRedisEnv() {
  return {
    UPSTASH_REDIS_REST_URL: 'https://redis.aegis.test',
    UPSTASH_REDIS_REST_TOKEN: 'test-token-123'
  };
}

test('distributedStore distinguishes acquired vs already_held vs redis_unavailable leases', async () => {
  resetRedisCircuitForTests();
  const env = mockRedisEnv();

  const okRes = await acquireDistributedLeaseStatus('captcha_consume:abc', 60, 'pod-1', {
    env,
    fetchImpl: async () => ({ ok: true, json: async () => ({ result: 'OK' }) })
  });
  assert.deepEqual(okRes, { acquired: true, reason: 'acquired', ownerId: 'pod-1' });

  const heldRes = await acquireDistributedLeaseStatus('captcha_consume:abc', 60, 'pod-2', {
    env,
    fetchImpl: async () => ({ ok: true, json: async () => ({ result: null }) })
  });
  assert.deepEqual(heldRes, { acquired: false, reason: 'already_held', ownerId: 'pod-2' });

  const errRes = await acquireDistributedLeaseStatus('totp_replay:xyz', 60, 'pod-1', {
    env,
    fetchImpl: async () => {
      throw new Error('network timeout');
    }
  });
  assert.deepEqual(errRes, { acquired: false, reason: 'redis_unavailable', ownerId: 'pod-1' });

  resetRedisCircuitForTests();
});

test('releaseDistributedLease only unlocks when caller owns the distributed lock token', async () => {
  resetRedisCircuitForTests();
  const env = mockRedisEnv();
  let seenLuaArgs = null;

  const released = await releaseDistributedLease('checkout:stu-1', 'pod-1:tok-a', {
    env,
    fetchImpl: async (_url, init) => {
      seenLuaArgs = JSON.parse(init.body);
      return { ok: true, json: async () => ({ result: 1 }) };
    }
  });
  assert.equal(released, true);
  assert.equal(seenLuaArgs[0], 'EVAL');
  assert.equal(seenLuaArgs[4], 'pod-1:tok-a');

  const notOwner = await releaseDistributedLease('checkout:stu-1', 'pod-2:tok-b', {
    env,
    fetchImpl: async () => ({ ok: true, json: async () => ({ result: 0 }) })
  });
  assert.equal(notOwner, false);
  resetRedisCircuitForTests();
});

test('withDistributedLock serializes concurrent execution, releases lock, and enforces wait timeout', async () => {
  resetRedisCircuitForTests();
  const env = {};
  const timeline = [];

  await Promise.all([
    withDistributedLock(
      'approve_app:app-1',
      async () => {
        timeline.push('start-1');
        await new Promise((r) => setTimeout(r, 25));
        timeline.push('end-1');
      },
      { env }
    ),
    withDistributedLock(
      'approve_app:app-1',
      async () => {
        timeline.push('start-2');
        timeline.push('end-2');
      },
      { env }
    )
  ]);

  assert.deepEqual(timeline, ['start-1', 'end-1', 'start-2', 'end-2']);

  await assert.rejects(
    () =>
      withDistributedLock(
        'checkout:contended',
        async () => 'should-not-run',
        {
          env: mockRedisEnv(),
          waitTimeoutMs: 30,
          retryDelayMs: 15,
          fetchImpl: async () => ({ ok: true, json: async () => ({ result: null }) })
        }
      ),
    (err) => err?.code === 'DISTRIBUTED_LOCK_TIMEOUT' && err?.status === 409
  );
  resetRedisCircuitForTests();
});

test('isPrivateOrReservedIp blocks expanded IPv6 loopback, mapped hex IPv4, NAT64, 6to4, and Teredo', () => {
  assert.equal(isPrivateOrReservedIp('0:0:0:0:0:0:0:1'), true);
  assert.equal(isPrivateOrReservedIp('0000:0000:0000:0000:0000:0000:0000:0000'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:7f00:1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:a9fe:a9fe'), true);
  assert.equal(isPrivateOrReservedIp('64:ff9b::127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('2002:7f00:0001::'), true);
  assert.equal(isPrivateOrReservedIp('2001:0000::1'), true);
  assert.equal(isPrivateOrReservedIp('2606:4700:4700::1111'), false);
  assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);
});

test('urlSafety rejects javascript/data/vbscript URIs even with defaultHttps enabled', () => {
  assert.equal(sanitizeHrefUrl('javascript:alert(1)', { defaultHttps: true }), '');
  assert.equal(sanitizeHrefUrl('  java\tscript:alert(1)', { defaultHttps: true }), '');
  assert.equal(sanitizeHrefUrl('data:text/html,<script>alert(1)</script>', { defaultHttps: true }), '');
  assert.equal(sanitizeHrefUrl('vbscript:msgbox(1)', { defaultHttps: true }), '');
  assert.equal(sanitizeHrefUrl('cdn.example.com/notes.pdf', { defaultHttps: true }), 'https://cdn.example.com/notes.pdf');
  assert.equal(sanitizeHrefUrl('https://res.cloudinary.com/demo/image/upload/doc.pdf'), 'https://res.cloudinary.com/demo/image/upload/doc.pdf');

  assert.equal(safeMarkdownUrlTransform('javascript:alert(1)'), '');
  assert.equal(safeMarkdownUrlTransform('//evil.example/phish'), '');
  assert.equal(safeMarkdownUrlTransform('https://aegis.example/guide'), 'https://aegis.example/guide');
  assert.equal(safeMarkdownUrlTransform('/student/batches'), '/student/batches');
  assert.equal(safeMarkdownUrlTransform('mailto:support@example.com'), 'mailto:support@example.com');
});

test('svgSanitizer fails closed without DOMPurify and strips active SVG tags/SSRF refs in linear sanitizer', () => {
  const dirty = '<svg><script>alert(1)</script><foreignObject><b>hi</b></foreignObject><animate attributeName="href"/><use href="https://evil.example/leak.svg#p"/><use href="#local-shape"/><image xlink:href="http://169.254.169.254/latest"/><rect width="10" height="10"/></svg>';
  assert.equal(sanitizeSvgContent(dirty), '');
  const cleaned = sanitizeSvgContent(dirty, { domPurify: { isSupported: true, sanitize: (s) => s } });

  assert.equal(/<script/i.test(cleaned), false);
  assert.equal(/<foreignObject/i.test(cleaned), false);
  assert.equal(/<animate/i.test(cleaned), false);
  assert.equal(/evil\.example/i.test(cleaned), false);
  assert.equal(/169\.254\.169\.254/i.test(cleaned), false);
  assert.equal(/<use\s+href="#local-shape"/i.test(cleaned), true);
  assert.equal(/<rect\b/i.test(cleaned), true);
});

test('hardened server endpoints, middlewares, and frontend renderers include multi-pod & XSS safeguards', () => {
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const nonceSrc = fs.readFileSync(path.join(ROOT, 'middleware/proctoringNonceMiddleware.js'), 'utf8');
  const proctoringRoutesSrc = fs.readFileSync(path.join(ROOT, 'backend/app/routes/proctoringRoutes.js'), 'utf8');
  const paymentRoutesSrc = fs.readFileSync(path.join(ROOT, 'backend/app/routes/paymentRoutes.js'), 'utf8');
  const batchRoutesSrc = fs.readFileSync(path.join(ROOT, 'backend/app/routes/batchRoutes.js'), 'utf8');
  const chatMsgSrc = fs.readFileSync(path.join(ROOT, 'src/components/HRTAChat/ChatMessage.jsx'), 'utf8');
  const socSrc = fs.readFileSync(path.join(ROOT, 'src/pages/admin/SecurityCommandCenter.jsx'), 'utf8');

  assert.equal(serverSrc.includes('acquireDistributedLeaseStatus'), true);
  assert.equal(serverSrc.includes('withDistributedLock'), true);
  assert.equal(serverSrc.includes('resolveBatchStudentAliasIds'), true);
  assert.equal(serverSrc.includes('signCloudinaryMaterialRows'), true);
  assert.equal(serverSrc.includes('missing on Render'), false);

  assert.equal(nonceSrc.includes('acquireDistributedLeaseStatus'), true);
  assert.equal(proctoringRoutesSrc.includes('acquireDistributedLeaseStatus'), true);
  assert.equal(paymentRoutesSrc.includes('withDistributedLock'), true);
  assert.equal(batchRoutesSrc.includes('enrList.find'), true);

  assert.equal(chatMsgSrc.includes('trust: false'), true);
  assert.equal(chatMsgSrc.includes('urlTransform={safeMarkdownUrlTransform}'), true);
  assert.equal(socSrc.includes('proctoring.flag_confirmed'), false);
  assert.equal(socSrc.includes('proctor.review_required'), true);

  assert.equal(fs.existsSync(path.join(ROOT, 'SECURITY.md')), true);
  assert.equal(serverSrc.includes("app.post('/api/send-admin-otp', adminAuthLimiter"), true);
  assert.equal(serverSrc.includes("app.post('/api/send-superadmin-otp', adminAuthLimiter"), true);
  assert.equal(serverSrc.includes("app.post('/api/verify-mfa', adminAuthLimiter"), true);
});

test('CTI/SOAR, Cloudflare Edge sync, and canonical path shields prevent SSRF, CIDR overflow, and path traversal bypass', async () => {
  // 1. Cloudflare Edge sync skips RFC1918, CGNAT, loopback, and reserved IPv6 even when configured
  const edgeCfg = { CLOUDFLARE_API_TOKEN: 'cf_tok_123', CLOUDFLARE_ZONE_ID: 'cf_zone_123' };
  for (const internalIp of ['127.0.0.1', '10.0.0.5', '100.64.1.2', '169.254.169.254', 'fc00::1', '::ffff:192.168.1.10']) {
    const res = await pushCloudflareEdgeBan(internalIp, 'test', { env: edgeCfg, fetchImpl: async () => { throw new Error('must not call CF'); } });
    assert.equal(res.skipped, true, `Expected internal IP ${internalIp} to be skipped`);
  }

  // 2. SOAR playbook never auto-bans internal/private/CGNAT IPs and blocks SSRF webhook targets
  const banned = [];
  const origWebhook = process.env.SOAR_ALERT_WEBHOOK_URL;
  process.env.SOAR_ALERT_WEBHOOK_URL = 'http://169.254.169.254/latest/meta-data/';
  try {
    const outcome = await evaluateSoarPlaybook({
      ip_address: '10.24.0.9',
      alert_type: 'CANARY_HONEYPOT_TRIGGERED',
      severity: 'critical',
      threat_score: 98,
      description: 'Internal probe simulation',
      endpoint: '/.env'
    }, { banIpFn: async (ip) => { banned.push(ip); return true; } });
    assert.equal(outcome.actionsTaken.includes('AUTO_BAN_IP'), false);
    assert.equal(outcome.actionsTaken.includes('WEBHOOK_ALERT_SENT'), false);
    assert.equal(banned.length, 0);
  } finally {
    if (origWebhook === undefined) delete process.env.SOAR_ALERT_WEBHOOK_URL;
    else process.env.SOAR_ALERT_WEBHOOK_URL = origWebhook;
  }

  // 3. Cloudflare CIDR matchers reject out-of-range octets and accept full 2a06:98c0::/29 block
  assert.equal(isCloudflareIpv4('300.0.0.1'), false);
  assert.equal(isCloudflareIpv4('104.16.0.5'), true);
  assert.equal(isCloudflareIpv6('2a06:98c5:3100::1'), true);
  assert.equal(isCloudflareIpv6('2001:db8::1'), false);

  // 4. Path canonicalization blocks /.. traversal & double-slash bypasses on exemptions
  assert.equal(isExamOrTelemetryRoute({ method: 'GET', originalUrl: '/api/telemetry/../admin/users' }), false);
  assert.equal(isExamOrTelemetryRoute({ method: 'POST', originalUrl: '//api//submit-exam' }), true);
  assert.equal(isInternalTelemetryOrHealthPath('/api/telemetry/../admin/users'), false);
  assert.equal(isInternalTelemetryOrHealthPath('///api//health'), true);
});
