import test from 'node:test';
import assert from 'node:assert/strict';

import {
  redactWebhookPayload,
  redactWebhookHeaders,
  normalizeApiRouteGroup,
  classifyApiCategory,
  computeVoucherAnalytics,
  mergeAndFilterWebhookLogs,
  createRuntimeTelemetryStore,
  isInternalTelemetryOrHealthPath
} from '../services/paymentTelemetryService.js';

import {
  formatBytes,
  escapeSafeCsvCell,
  buildWebhookLogsCsv,
  describeWebhookOutcome
} from '../src/lib/paymentAnalyticsLogic.js';

import {
  parseNumericalRangeSafe as serverParseRange,
  computeMcqMultiplePartialScore as serverPartialScore
} from '../services/securityHardeningHelpers.js';

import {
  parseNumericalRangeSafe as clientParseRange,
  computeMcqMultiplePartialScore as clientPartialScore
} from '../src/lib/examScoringMath.js';

import proctoringService from '../backend/app/services/proctoring/proctoringService.js';

test('redactWebhookPayload strips secrets/tokens/card fields while preserving structural metadata', () => {
  const raw = {
    event: 'payment.captured',
    webhook_secret: 'whsec_12345',
    callback_url: 'https://example.com/hook?token=tok_abc987&order=ord_1',
    debug_note: 'Authorization Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9_sample',
    gateway_key: 'sk_test_SampleRedactionFixture123',
    payload: {
      payment: {
        entity: {
          id: 'pay_999',
          amount: 149900,
          currency: 'INR',
          card_number: '4111111111111111',
          cvv: '123',
          token: 'tok_secret'
        }
      }
    }
  };
  const redacted = redactWebhookPayload(raw);
  assert.equal(redacted.event, 'payment.captured');
  assert.equal(redacted.webhook_secret, '[REDACTED]');
  assert.ok(!redacted.callback_url.includes('tok_abc987'));
  assert.ok(redacted.callback_url.includes('order=ord_1'));
  assert.ok(!redacted.debug_note.includes('eyJhbGci'));
  assert.equal(redacted.gateway_key, '[REDACTED]');
  assert.equal(redacted.payload.payment.entity.id, 'pay_999');
  assert.equal(redacted.payload.payment.entity.amount, 149900);
  assert.equal(redacted.payload.payment.entity.card_number, '[REDACTED]');
  assert.equal(redacted.payload.payment.entity.cvv, '[REDACTED]');
  assert.equal(redacted.payload.payment.entity.token, '[REDACTED]');
});

test('redactWebhookHeaders masks HMAC digests and omits cookie/authorization headers', () => {
  const redacted = redactWebhookHeaders({
    'x-razorpay-signature': 'abcdef1234567890abcdef1234567890',
    'stripe-signature': 't=1700000000,v1=99887766554433221100aabbccddeeff',
    'x-razorpay-event-id': 'evt_rzp_001',
    authorization: 'Bearer super_secret',
    cookie: 'adminToken=secret'
  });

  assert.equal(redacted.authorization, undefined);
  assert.equal(redacted.cookie, undefined);
  assert.equal(redacted['x-razorpay-event-id'], 'evt_rzp_001');
  assert.ok(redacted['x-razorpay-signature'].includes('abcdef12'));
  assert.ok(!redacted['x-razorpay-signature'].includes('abcdef1234567890abcdef1234567890'));
  assert.ok(redacted['stripe-signature'].includes('t=1700000000'));
  assert.ok(!redacted['stripe-signature'].includes('99887766554433221100aabbccddeeff'));
});

test('normalizeApiRouteGroup & classifyApiCategory normalize dynamic IDs cleanly', () => {
  const path1 = normalizeApiRouteGroup('/api/payments/orders/550e8400-e29b-41d4-a716-446655440000/reconcile?foo=1');
  assert.equal(path1, '/api/payments/orders/:id/reconcile');
  assert.equal(classifyApiCategory(path1), 'payments_vouchers');

  const path2 = normalizeApiRouteGroup('/api/public/verify-receipt/HRTA-PAY-2026-AB12CD');
  assert.equal(path2, '/api/public/verify-receipt/:receipt');
  assert.equal(classifyApiCategory('/api/payments/webhooks/razorpay'), 'payment_webhooks');
  assert.equal(classifyApiCategory('/api/admin/system/storage-api-analytics'), 'health_telemetry');
});

test('computeVoucherAnalytics returns exact zero metrics when empty (zero mock data)', () => {
  const res = computeVoucherAnalytics({ vouchers: [], redemptions: [], orders: [], batches: [] });
  assert.equal(res.summary.totalIssued, 0);
  assert.equal(res.summary.totalUsedCount, 0);
  assert.equal(res.summary.conversionRatePercent, 0);
  assert.deepEqual(res.byCurrency, []);
  assert.deepEqual(res.vouchers, []);
});

test('computeVoucherAnalytics aggregates currencies separately and computes conversion accurately', () => {
  const now = Date.parse('2026-06-01T00:00:00Z');
  const res = computeVoucherAnalytics({
    batches: [
      { id: 'b1', title: 'JEE Gold', currency: 'INR' },
      { id: 'b2', title: 'SAT Global', currency: 'USD' }
    ],
    vouchers: [
      {
        id: 'v1',
        code_preview: 'SCHO****',
        batch_id: 'b1',
        discount_type: 'percent',
        discount_value: 20,
        max_uses: 10,
        used_count: 3,
        per_student_limit: 1,
        is_active: true,
        expires_at: '2026-12-01T00:00:00Z'
      },
      {
        id: 'v2',
        code_preview: 'EXPI****',
        batch_id: 'b2',
        discount_type: 'full_waiver',
        discount_value: 100,
        max_uses: 5,
        used_count: 5,
        per_student_limit: 1,
        is_active: true,
        expires_at: '2026-05-01T00:00:00Z'
      }
    ],
    redemptions: [
      { voucher_id: 'v1', status: 'redeemed' },
      { voucher_id: 'v1', status: 'reserved' },
      { voucher_id: 'v1', status: 'released' }
    ],
    orders: [
      { voucher_id: 'v1', status: 'verified', subtotal_paise: 100000, discount_paise: 20000, tax_paise: 0, total_paise: 80000, currency: 'INR', created_at: '2026-05-10T10:00:00Z' },
      { voucher_id: 'v1', status: 'pending', subtotal_paise: 100000, discount_paise: 20000, tax_paise: 0, total_paise: 80000, currency: 'INR', created_at: '2026-05-11T10:00:00Z' },
      { voucher_id: 'v2', status: 'verified', subtotal_paise: 5000, discount_paise: 5000, tax_paise: 0, total_paise: 0, currency: 'USD', created_at: '2026-04-15T10:00:00Z' }
    ]
  }, now);

  assert.equal(res.summary.totalIssued, 2);
  assert.equal(res.summary.activeCount, 1);
  assert.equal(res.summary.expiredCount, 1);
  assert.equal(res.summary.totalUsedCount, 8);
  assert.equal(res.summary.totalCapacity, 15);
  assert.equal(res.summary.verifiedOrdersCount, 2);
  assert.equal(res.summary.linkedOrdersCount, 3);
  assert.equal(res.summary.reservedCount, 1);
  assert.equal(res.summary.redeemedCount, 1);
  assert.equal(res.summary.releasedCount, 1);

  const inr = res.byCurrency.find((c) => c.currency === 'INR');
  const usd = res.byCurrency.find((c) => c.currency === 'USD');
  assert.equal(inr.netCollectedPaise, 80000);
  assert.equal(inr.discountGrantedPaise, 20000);
  assert.equal(usd.netCollectedPaise, 0);
  assert.equal(usd.discountGrantedPaise, 5000);
});

test('createRuntimeTelemetryStore ignores 2xx observer polling, tracks real API calls and observer errors', () => {
  const store = createRuntimeTelemetryStore();
  const emptySnap = store.getApiAnalyticsSnapshot();
  assert.equal(emptySnap.totalRequests, 0);
  assert.equal(emptySnap.topRoutes.length, 0);

  // Idle dashboard self-polling (2xx) must not inflate totalRequests
  assert.equal(isInternalTelemetryOrHealthPath('/api/admin/vouchers/analytics'), true);
  assert.equal(isInternalTelemetryOrHealthPath('/api/admin/telemetry'), true);
  store.recordApiRequest({ method: 'GET', path: '/api/admin/vouchers/analytics', statusCode: 200, durationMs: 12 });
  store.recordApiRequest({ method: 'GET', path: '/api/health', statusCode: 200, durationMs: 4 });
  assert.equal(store.getApiAnalyticsSnapshot().totalRequests, 0);

  // Genuine business API traffic + 5xx failures on observer endpoints ARE recorded
  store.recordApiRequest({ method: 'GET', path: '/api/batches', statusCode: 200, durationMs: 24 });
  store.recordApiRequest({ method: 'POST', path: '/api/payments/verify', statusCode: 400, durationMs: 60 });
  store.recordApiRequest({ method: 'GET', path: '/api/admin/vouchers/analytics', statusCode: 500, durationMs: 36 });
  store.recordApiRequest({ method: 'GET', path: '/non-api-static', statusCode: 200, durationMs: 5 }); // ignored

  const snap = store.getApiAnalyticsSnapshot();
  assert.equal(snap.totalRequests, 3);
  assert.equal(snap.status2xx, 1);
  assert.equal(snap.status4xx, 1);
  assert.equal(snap.status5xx, 1);
  assert.equal(snap.avgLatencyMs, 40);
  assert.equal(snap.p95LatencyMs, 60);

  store.recordWebhookDelivery({
    gateway: 'razorpay',
    gateway_event_id: 'evt_1',
    delivery_outcome: 'verified',
    http_status: 200,
    signature_valid: true,
    raw_payload_sha256: 'abc123'
  });
  const rep1 = store.recordIdempotencyReplay({
    scope: 'webhook',
    gateway: 'razorpay',
    idempotencyKey: 'evt_1',
    reason: 'Duplicate delivery'
  });
  const rep2 = store.recordIdempotencyReplay({
    scope: 'webhook',
    gateway: 'razorpay',
    idempotencyKey: 'evt_1',
    reason: 'Duplicate delivery'
  });
  assert.equal(rep1.replay_sequence, 1);
  assert.equal(rep2.replay_sequence, 2);
  assert.equal(store.getWebhookRuntimeLogs().length, 1);
});

test('mergeAndFilterWebhookLogs deduplicates ledger/runtime rows and applies duplicatesOnly & search filters', () => {
  const orderMap = new Map([['o1', { receipt_no: 'HRTA-PAY-001', status: 'verified' }]]);
  const rows = mergeAndFilterWebhookLogs({
    dbDeliveries: [
      {
        id: 'd1',
        created_at: '2026-06-01T10:00:00Z',
        gateway: 'razorpay',
        gateway_event_id: 'evt_dup',
        event_type: 'payment.captured',
        delivery_outcome: 'duplicate_replay',
        is_duplicate_replay: true,
        http_status: 200,
        signature_valid: true,
        order_id: 'o1',
        raw_payload_sha256: 'sha_dup'
      }
    ],
    dbLedgerEvents: [
      {
        id: 'l1',
        created_at: '2026-06-01T09:59:00Z',
        gateway: 'stripe',
        gateway_event_id: 'evt_stripe_1',
        event_type: 'checkout.session.completed',
        signature_valid: true,
        raw_payload_sha256: 'sha_str'
      }
    ],
    orderMap,
    filters: { duplicatesOnly: true }
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].receipt_no, 'HRTA-PAY-001');
  assert.equal(rows[0].is_duplicate_replay, true);
});

test('frontend formatting and safe CSV neutralization work deterministically', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1536), '1.50 KB');
  assert.equal(escapeSafeCsvCell('=CMD("calc")'), '"\'=CMD(""calc"")"');
  const csv = buildWebhookLogsCsv([
    {
      created_at: '2026-06-01T00:00:00Z',
      gateway: 'razorpay',
      gateway_event_id: '+EVIL',
      event_type: 'payment.captured',
      outcome: 'verified',
      is_duplicate_replay: false,
      replay_count: 0,
      http_status: 200,
      signature_valid: true
    }
  ]);
  assert.ok(csv.includes('"\'+EVIL"'));
  assert.equal(describeWebhookOutcome('duplicate_replay').tone, 'cyan');
});

test('proctoringService preserves null confidence when omitted and does not invent 0.85', () => {
  const evt = proctoringService.normalizeEvent({ eventType: 'TAB_SWITCH' });
  assert.equal(evt.confidence, null);

  const evtWithConf = proctoringService.normalizeEvent({ eventType: 'PHONE_DETECTED', confidence: 0.92 });
  assert.equal(evtWithConf.confidence, 0.92);

  const report = proctoringService.generatePostExamReport([evt, evtWithConf]);
  const tabItem = report.timeline.find((t) => t.event_type === 'TAB_SWITCH');
  const phoneItem = report.timeline.find((t) => t.event_type === 'PHONE_DETECTED');
  assert.equal(tabItem.confidence, null);
  assert.equal(phoneItem.confidence, 92);
});

test('client examScoringMath matches backend securityHardeningHelpers 1:1', () => {
  for (const raw of ['-5 to -2', '-3.5--1.5', '10.2-10.8', '42', '']) {
    assert.deepEqual(clientParseRange(raw), serverParseRange(raw));
  }
  for (const [sel, total, pos] of [[1, 3, 4], [2, 3, 4], [1, 4, 8], [2, 4, 8], [3, 3, 6]]) {
    assert.equal(clientPartialScore(sel, total, pos), serverPartialScore(sel, total, pos));
  }
});
