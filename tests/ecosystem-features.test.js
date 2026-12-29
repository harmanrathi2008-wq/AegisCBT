import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  sanitizeBrandUrl,
  sanitizeHexColor,
  sanitizeSupportEmail,
  getPublicBrandingConfig
} from '../services/brandingService.js';

import {
  isPrivateOrReservedIp,
  validateWebhookUrl,
  verifyWebhookDnsSafety,
  signWebhookPayload,
  verifyWebhookSignature,
  OutboundWebhookManager
} from '../services/outboundWebhookService.js';

import {
  parseCsvText,
  sanitizeImportCell,
  parseAndValidateStudentsCsv,
  parseAndValidateQuestionsCsv,
  MAX_IMPORT_ROWS
} from '../services/bulkImportService.js';

import {
  sanitizeBroadcastMessage,
  publishExamBroadcast,
  getExamBroadcasts,
  computeValidatedTimeExtension
} from '../services/liveExamOpsService.js';

import { validateExamAcceptanceWindow } from '../services/examIntegrityService.js';
import { escapeHtmlText } from '../src/lib/printableDocument.js';

describe('White-Label Institutional Branding Service', () => {
  it('blocks dangerous URL schemes and protocol-relative URLs while allowing safe relative and HTTPS logos', () => {
    assert.equal(sanitizeBrandUrl('javascript:alert(1)', '/fallback.png'), '/fallback.png');
    assert.equal(sanitizeBrandUrl('data:text/html,<script>alert(1)</script>', '/fallback.png'), '/fallback.png');
    assert.equal(sanitizeBrandUrl('http://insecure.example.com/logo.png', '/fallback.png'), '/fallback.png');
    assert.equal(sanitizeBrandUrl('//evil.example.com/logo.png', '/fallback.png'), '/fallback.png');
    assert.equal(sanitizeBrandUrl('/assets/custom-logo.png', '/fallback.png'), '/assets/custom-logo.png');
    assert.equal(sanitizeBrandUrl('https://cdn.school.edu/logo.png', '/fallback.png'), 'https://cdn.school.edu/logo.png');
  });

  it('validates accent hex color and strips unsafe markup from env-driven branding', () => {
    assert.equal(sanitizeHexColor('#10b981'), '#10b981');
    assert.equal(sanitizeHexColor('red; background:url(javascript:1)'), '#14b8a6');
    assert.equal(sanitizeSupportEmail('bad-email'), 'support@example.org');
    assert.equal(sanitizeSupportEmail('exams@school.edu'), 'exams@school.edu');

    const cfg = getPublicBrandingConfig({
      INSTITUTE_NAME: '<b>St. Xavier</b> Institute',
      INSTITUTE_SHORT_NAME: 'SXI',
      INSTITUTE_LOGO_URL: 'javascript:evil()',
      INSTITUTE_ACCENT_COLOR: '#22d3ee',
      INSTITUTE_SUPPORT_EMAIL: 'help@sxi.edu'
    });
    assert.equal(cfg.name, 'St. Xavier Institute');
    assert.equal(cfg.shortName, 'SXI');
    assert.equal(cfg.logoUrl, '/assets/brand/aegis-emblem.png');
    assert.equal(cfg.accentColor, '#22d3ee');
    assert.equal(cfg.supportEmail, 'help@sxi.edu');
  });
});

describe('SSRF-Protected Signed Outbound Webhooks', () => {
  it('blocks HTTP, localhost, RFC1918, cloud metadata, IPv6 loopback, and internal suffixes', () => {
    const blockedUrls = [
      'http://erp.school.edu/hook',
      'https://localhost/hook',
      'https://127.0.0.1/hook',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.5/internal',
      'https://192.168.1.10/admin',
      'https://172.16.4.2/hook',
      'https://[::1]/hook',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://db.service.local/hook',
      'https://user:pass@erp.school.edu/hook'
    ];
    for (const url of blockedUrls) {
      const res = validateWebhookUrl(url);
      assert.equal(res.valid, false, `Expected SSRF block for ${url}`);
    }

    assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('::ffff:169.254.169.254'), true);
    assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);

    const allowed = validateWebhookUrl('https://erp.school.edu/hooks/aegiscbt');
    assert.equal(allowed.valid, true);
  });

  it('blocks DNS rebinding to private IPs on delivery', async () => {
    const dnsSafePrivate = await verifyWebhookDnsSafety('rebind.example.com', async () => [
      { address: '169.254.169.254', family: 4 }
    ]);
    assert.equal(dnsSafePrivate, false);

    const dnsSafePublic = await verifyWebhookDnsSafety('erp.school.edu', async () => [
      { address: '93.184.216.34', family: 4 }
    ]);
    assert.equal(dnsSafePublic, true);

    const mgr = new OutboundWebhookManager();
    const shortSecretRes = mgr.registerEndpoint({
      name: 'Short Secret Reject',
      url: 'https://erp.school.edu/hook',
      events: ['exam.submitted'],
      secret: 'short-secret-123'
    });
    assert.equal(shortSecretRes.ok, false);
    const reg = mgr.registerEndpoint({
      name: 'Campus ERP',
      url: 'https://erp.school.edu/hook',
      events: ['exam.submitted'],
      secret: 'test-webhook-secret-minimum-32-bytes-ok'
    });
    assert.equal(reg.ok, true);

    const ep = mgr.endpoints.get(reg.endpoint.id);
    const blockedDelivery = await mgr.deliverToEndpoint(ep, 'exam.submitted', { score: 80 }, {
      lookupFn: async () => [{ address: '10.0.0.12', family: 4 }],
      fetchImpl: async () => {
        throw new Error('fetch should never run when DNS resolves to private IP');
      }
    });
    assert.equal(blockedDelivery.ok, false);
    assert.match(blockedDelivery.error, /private or reserved/i);
  });

  it('signs and verifies HMAC-SHA256 webhook payloads and rejects tampering or stale timestamps', () => {
    const payload = JSON.stringify({ event: 'exam.submitted', score: 92 });
    const secret = 'whsec_super_secret_key';
    const now = 1750000000;
    const header = signWebhookPayload(payload, secret, now);

    assert.equal(verifyWebhookSignature(payload, header, secret, { nowSec: now + 30 }), true);
    assert.equal(verifyWebhookSignature(payload + ' ', header, secret, { nowSec: now + 30 }), false);
    assert.equal(verifyWebhookSignature(payload, header, 'wrong_secret', { nowSec: now + 30 }), false);
    assert.equal(verifyWebhookSignature(payload, header, secret, { nowSec: now + 600 }), false);
  });
});

describe('Secure Bulk CSV Importer', () => {
  it('parses RFC-4180 quoted commas, neutralizes formula injection, strips HTML, and flags duplicates', () => {
    const csv = [
      'full_name,application_id,email,dob,phone',
      '"=CMD|\' /C calc\'!A0",APP-2026-001,aarav@school.edu,2008-05-14,+919876543210',
      '"<script>alert(1)</script>Meera, Nair",APP-2026-002,meera@school.edu,2008-09-21,9876543211'
    ].join('\n');

    const result = parseAndValidateStudentsCsv(csv);
    assert.equal(result.ok, true);
    assert.equal(result.validCount, 2);
    assert.equal(/^[=+\-@]/.test(result.validRows[0].full_name), false);
    assert.equal(result.validRows[1].full_name, 'alert(1)Meera, Nair');
    assert.equal(sanitizeImportCell('+SUM(A1:A5)'), 'SUM(A1:A5)');

    const dupCsv = [
      'full_name,application_id',
      'Student One,APP-001',
      'Student Two,APP-001'
    ].join('\n');
    const dupRes = parseAndValidateStudentsCsv(dupCsv);
    assert.equal(dupRes.ok, false);
    assert.equal(dupRes.errorCount, 1);
    assert.match(dupRes.errors[0].reasons[0], /duplicate application_id/i);
  });

  it('preserves LaTeX math in questions CSV while rejecting invalid MCQ rows and oversized batches', () => {
    const qCsv = [
      'question_text,question_type,option_a,option_b,option_c,option_d,correct_answer,positive_marks,negative_marks,topic',
      '"Compute $E = mc^2$ when $m=2$ and $c=3$.",mcq_single,18,12,9,6,18,4,1,Physics',
      '"Broken MCQ with 1 option",mcq_single,OnlyOne,,,,OnlyOne,4,0,Math'
    ].join('\n');

    const res = parseAndValidateQuestionsCsv(qCsv);
    assert.equal(res.ok, false);
    assert.equal(res.validCount, 1);
    assert.equal(res.errorCount, 1);
    assert.match(res.validRows[0].question_text, /\$E = mc\^2\$/);

    const hugeRows = ['full_name,application_id'];
    for (let i = 1; i <= MAX_IMPORT_ROWS + 2; i++) {
      hugeRows.push(`Student ${i},APP-${i}`);
    }
    const hugeRes = parseAndValidateStudentsCsv(hugeRows.join('\n'));
    assert.equal(hugeRes.ok, false);
    assert.match(hugeRes.error, /exceeds maximum/i);
    assert.equal(parseCsvText('a,b\n"c,d","e""f"')[1][1], 'e"f');
  });
});

describe('Live Exam-Hall Control Plane & Server-Authoritative Time Extensions', () => {
  it('sanitizes broadcast HTML/control chars and publishes/retrieves exam broadcasts', async () => {
    const clean = sanitizeBroadcastMessage('<b>Errata</b>: Q4 uses g = 9.8 m/s²\u0007');
    assert.equal(clean, 'Errata: Q4 uses g = 9.8 m/s²');

    const pub = await publishExamBroadcast({
      examId: 'exam-live-ops-test',
      message: '<script>x()</script>Please check Question 7 units.',
      severity: 'warning',
      senderName: 'Chief Invigilator'
    });
    assert.equal(pub.ok, true);
    assert.equal(pub.broadcast.message.includes('<script>'), false);

    const list = await getExamBroadcasts('exam-live-ops-test');
    assert.equal(list.length >= 1, true);
    assert.equal(list[0].id, pub.broadcast.id);
  });

  it('enforces bounded time extensions and honors extraTimeMinutes in server acceptance window', () => {
    assert.equal(computeValidatedTimeExtension({ currentExtraMinutes: 0, addMinutes: 0 }).ok, false);
    assert.equal(computeValidatedTimeExtension({ currentExtraMinutes: 0, addMinutes: 150 }).ok, false);
    assert.equal(computeValidatedTimeExtension({ currentExtraMinutes: 170, addMinutes: 15 }).ok, false);

    const granted = computeValidatedTimeExtension({
      currentExtraMinutes: 15,
      addMinutes: 15,
      reason: 'Power outage in Hall B'
    });
    assert.equal(granted.ok, true);
    assert.equal(granted.newTotalExtraMinutes, 30);

    const startMs = Date.UTC(2026, 4, 1, 9, 0, 0);
    const exam = { duration_minutes: 60 };
    const draft = { started_at: new Date(startMs).toISOString() };
    // 60-min exam + 30m extra time = 90m deadline (10:30 UTC). At 10:20 UTC it MUST be accepted; without extra time it must fail.
    const withoutExtra = validateExamAcceptanceWindow({
      exam,
      draft,
      nowMs: startMs + 80 * 60 * 1000
    });
    assert.equal(withoutExtra.allowed, false);

    const withExtra = validateExamAcceptanceWindow({
      exam,
      draft,
      nowMs: startMs + 80 * 60 * 1000,
      accommodations: { extraTimeMinutes: 30 }
    });
    assert.equal(withExtra.allowed, true);
    assert.equal(withExtra.effectiveDurationMinutes, 90);

    // Still strictly rejected once even the extended window + grace expires
    const afterExtendedExpiry = validateExamAcceptanceWindow({
      exam,
      draft,
      nowMs: startMs + 95 * 60 * 1000,
      accommodations: { extraTimeMinutes: 30 }
    });
    assert.equal(afterExtendedExpiry.allowed, false);
  });
});

describe('Printable Admit Card & Scorecard XSS Escaping', () => {
  it('neutralizes HTML tags and attribute breakouts in candidate/exam names', () => {
    const escaped = escapeHtmlText(`<img src=x onerror="alert('xss')">`);
    assert.equal(escaped.includes('<'), false);
    assert.equal(escaped.includes('>'), false);
    assert.equal(escaped.includes('"'), false);
    assert.equal(escaped, '&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;');
  });
});
