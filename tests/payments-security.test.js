import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  UNIFORM_VOUCHER_ERROR,
  normalizeVoucherCode,
  hashVoucherCode,
  buildVoucherPreview,
  sanitizePaymentReturnUrl,
  getAvailableGateways,
  calculateServerOrderPricing,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
  verifyCashfreeWebhookSignature,
  verifyStripeWebhookSignature,
  fetchGatewayPaymentStatus,
  generateServerReceiptNumber,
  evaluateBatchAccessState,
  canEnrollViaJoinCode
} from '../services/paymentService.js';

const TEST_BATCH = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'JEE Rankers 2026',
  status: 'active',
  price_paise: 100000, // ₹1,000.00
  currency: 'INR',
  tax_percent: 18,
  access_policy: 'paid',
  is_free: false
};

test('1. Server-authoritative integer minor-unit pricing calculates GST cleanly', () => {
  const quote = calculateServerOrderPricing({ batch: TEST_BATCH });
  assert.equal(quote.ok, true);
  assert.equal(quote.subtotalPaise, 100000);
  assert.equal(quote.discountPaise, 0);
  assert.equal(quote.taxPaise, 18000);
  assert.equal(quote.totalPaise, 118000);
  assert.equal(quote.isZeroPayableWaiver, false);
});

test('2. Superadmin vouchers compute exact discounts and support 100% fee waivers without gateway charges', () => {
  const percentVoucher = {
    id: 'v1',
    code_preview: 'SCHO***25',
    discount_type: 'percent',
    discount_value: 25,
    max_uses: 10,
    used_count: 2,
    is_active: true,
    min_order_paise: 50000,
    batch_id: null
  };
  const q1 = calculateServerOrderPricing({ batch: TEST_BATCH, voucher: percentVoucher });
  assert.equal(q1.ok, true);
  assert.equal(q1.discountPaise, 25000);
  assert.equal(q1.taxPaise, Math.round(75000 * 0.18)); // 13500
  assert.equal(q1.totalPaise, 88500);

  const flatVoucher = {
    id: 'v2',
    code_preview: 'FLAT***00',
    discount_type: 'flat_paise',
    discount_value: 40000,
    max_uses: 5,
    used_count: 0,
    is_active: true,
    min_order_paise: 0,
    batch_id: TEST_BATCH.id
  };
  const q2 = calculateServerOrderPricing({ batch: TEST_BATCH, voucher: flatVoucher });
  assert.equal(q2.ok, true);
  assert.equal(q2.discountPaise, 40000);
  assert.equal(q2.taxPaise, Math.round(60000 * 0.18));
  assert.equal(q2.totalPaise, 70800);

  const waiverVoucher = {
    id: 'v3',
    code_preview: 'FREE***00',
    discount_type: 'full_waiver',
    discount_value: 100,
    max_uses: 1,
    used_count: 0,
    is_active: true,
    min_order_paise: 0,
    batch_id: TEST_BATCH.id
  };
  const q3 = calculateServerOrderPricing({ batch: TEST_BATCH, voucher: waiverVoucher });
  assert.equal(q3.ok, true);
  assert.equal(q3.discountPaise, 100000);
  assert.equal(q3.taxPaise, 0);
  assert.equal(q3.totalPaise, 0);
  assert.equal(q3.isZeroPayableWaiver, true);
});

test('3. Voucher validation rejects wrong batch, expired date, exhausted redemptions, min-order shortfalls, and per-student limits', () => {
  const nowMs = Date.UTC(2026, 5, 1, 12, 0, 0);

  const wrongBatch = calculateServerOrderPricing({
    batch: TEST_BATCH,
    nowMs,
    voucher: {
      id: 'v-wrong',
      discount_type: 'percent',
      discount_value: 20,
      max_uses: 5,
      used_count: 0,
      is_active: true,
      batch_id: '22222222-2222-4222-8222-222222222222'
    }
  });
  assert.equal(wrongBatch.ok, false);
  assert.equal(wrongBatch.code, 'VOUCHER_WRONG_BATCH');

  const expired = calculateServerOrderPricing({
    batch: TEST_BATCH,
    nowMs,
    voucher: {
      id: 'v-exp',
      discount_type: 'percent',
      discount_value: 20,
      max_uses: 5,
      used_count: 0,
      is_active: true,
      expires_at: new Date(nowMs - 1000).toISOString()
    }
  });
  assert.equal(expired.ok, false);
  assert.equal(expired.code, 'VOUCHER_EXPIRED');

  const exhausted = calculateServerOrderPricing({
    batch: TEST_BATCH,
    nowMs,
    voucher: {
      id: 'v-max',
      discount_type: 'percent',
      discount_value: 20,
      max_uses: 3,
      used_count: 3,
      is_active: true
    }
  });
  assert.equal(exhausted.ok, false);
  assert.equal(exhausted.code, 'VOUCHER_EXHAUSTED');

  const subMinimum = calculateServerOrderPricing({
    batch: TEST_BATCH,
    nowMs,
    voucher: {
      id: 'v-min',
      discount_type: 'percent',
      discount_value: 20,
      max_uses: 3,
      used_count: 0,
      is_active: true,
      min_order_paise: 250000
    }
  });
  assert.equal(subMinimum.ok, false);
  assert.equal(subMinimum.code, 'VOUCHER_MIN_ORDER_NOT_MET');

  const studentLimitReached = calculateServerOrderPricing({
    batch: TEST_BATCH,
    nowMs,
    studentUsageCount: 1,
    voucher: {
      id: 'v-stu',
      discount_type: 'percent',
      discount_value: 20,
      max_uses: 100,
      used_count: 1,
      per_student_limit: 1,
      is_active: true
    }
  });
  assert.equal(studentLimitReached.ok, false);
  assert.equal(studentLimitReached.code, 'VOUCHER_STUDENT_LIMIT_REACHED');
});

test('4. Voucher hashing is deterministic HMAC-SHA256, normalized, and irreversible in preview', () => {
  assert.equal(normalizeVoucherCode('  scholar 100 '), 'SCHOLAR100');
  const h1 = hashVoucherCode('scholar100', 'pepper-secret');
  const h2 = hashVoucherCode(' SCHOLAR 100 ', 'pepper-secret');
  assert.equal(h1, h2);
  assert.equal(h1.length, 64);
  assert.equal(buildVoucherPreview('SCHOLAR100'), 'SCHO***00');
  assert.equal(hashVoucherCode('AB', 'pepper-secret'), null);
  assert.equal(typeof UNIFORM_VOUCHER_ERROR, 'string');
  assert.ok(UNIFORM_VOUCHER_ERROR.length > 10);
});

test('5. Razorpay checkout callback HMAC-SHA256 rejects forged signatures and swapped order_ids', () => {
  const keySecret = 'rzp_test_secret_123456';
  const orderId = 'order_ABC123';
  const paymentId = 'pay_XYZ987';
  const validSig = crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  assert.equal(verifyRazorpayPaymentSignature({ orderId, paymentId, signature: validSig, keySecret }), true);
  assert.equal(verifyRazorpayPaymentSignature({ orderId: 'order_OTHER', paymentId, signature: validSig, keySecret }), false);
  assert.equal(verifyRazorpayPaymentSignature({ orderId, paymentId, signature: '0'.repeat(64), keySecret }), false);
  assert.equal(verifyRazorpayPaymentSignature({ orderId, paymentId, signature: validSig, keySecret: '' }), false);
});

test('6. Raw-bytes Webhook HMAC verification succeeds for Razorpay, Cashfree, and Stripe and blocks replay/tamper', () => {
  const payload = Buffer.from('{"event":"payment.captured","amount":118000}', 'utf8');

  // Razorpay
  const rzpSecret = 'whsec_rzp_1';
  const rzpSig = crypto.createHmac('sha256', rzpSecret).update(payload).digest('hex');
  assert.equal(verifyRazorpayWebhookSignature({ rawBodyBuffer: payload, signatureHeader: rzpSig, webhookSecret: rzpSecret }), true);
  assert.equal(verifyRazorpayWebhookSignature({ rawBodyBuffer: Buffer.from('{"event":"payment.captured","amount":100}'), signatureHeader: rzpSig, webhookSecret: rzpSecret }), false);

  // Cashfree
  const cfSecret = 'whsec_cf_1';
  const nowSec = 1780000000;
  const cfTs = String(nowSec);
  const cfSig = crypto.createHmac('sha256', cfSecret).update(`${cfTs}${payload.toString('utf8')}`).digest('base64');
  assert.equal(verifyCashfreeWebhookSignature({ rawBodyBuffer: payload, timestampHeader: cfTs, signatureHeader: cfSig, webhookSecret: cfSecret, nowSec }), true);
  // Replay outside 300s window blocked
  assert.equal(verifyCashfreeWebhookSignature({ rawBodyBuffer: payload, timestampHeader: cfTs, signatureHeader: cfSig, webhookSecret: cfSecret, nowSec: nowSec + 601 }), false);

  // Stripe
  const stripeSecret = 'whsec_stripe_1';
  const stripeSig = crypto.createHmac('sha256', stripeSecret).update(`${nowSec}.${payload.toString('utf8')}`).digest('hex');
  assert.equal(verifyStripeWebhookSignature({ rawBodyBuffer: payload, signatureHeader: `t=${nowSec},v1=${stripeSig}`, webhookSecret: stripeSecret, nowSec }), true);
  assert.equal(verifyStripeWebhookSignature({ rawBodyBuffer: payload, signatureHeader: `t=${nowSec - 450},v1=${stripeSig}`, webhookSecret: stripeSecret, nowSec }), false);
});

test('7. Server-to-server gateway verification catches ₹1 / swapped-order & partial-refund tamper attacks', async () => {
  const fakeFetch = async () => ({
    ok: true,
    json: async () => ({
      id: 'pay_tampered',
      order_id: 'order_EXPECTED',
      amount: 100, // Attacker paid ₹1 instead of ₹1,180
      currency: 'INR',
      status: 'captured'
    })
  });

  const tampered = await fetchGatewayPaymentStatus({
    gateway: 'razorpay',
    gatewayOrderId: 'order_EXPECTED',
    gatewayPaymentId: 'pay_tampered',
    expectedAmountPaise: 118000,
    expectedCurrency: 'INR',
    env: { RAZORPAY_KEY_ID: 'rzp_test_1', RAZORPAY_KEY_SECRET: 'sec_1' },
    fetchImpl: fakeFetch
  });

  assert.equal(tampered.ok, false);
  assert.equal(tampered.verified, false);
  assert.equal(tampered.tamperDetected, true);

  // Partial refund on Razorpay must block access grant
  const partialRefundFetch = async () => ({
    ok: true,
    json: async () => ({
      id: 'pay_partial_ref',
      order_id: 'order_EXPECTED',
      amount: 118000,
      amount_refunded: 50000,
      currency: 'INR',
      status: 'captured'
    })
  });

  const partialRefund = await fetchGatewayPaymentStatus({
    gateway: 'razorpay',
    gatewayOrderId: 'order_EXPECTED',
    gatewayPaymentId: 'pay_partial_ref',
    expectedAmountPaise: 118000,
    expectedCurrency: 'INR',
    env: { RAZORPAY_KEY_ID: 'rzp_test_1', RAZORPAY_KEY_SECRET: 'sec_1' },
    fetchImpl: partialRefundFetch
  });

  assert.equal(partialRefund.verified, false);
  assert.equal(partialRefund.status, 'refunded');
});

test('8. Paid batch join-code bypass & unenrolled access are strictly blocked even with legacy is_free flags', () => {
  const dirtyPaidBatch = {
    ...TEST_BATCH,
    is_free: true, // Legacy flag accidentally true on paid batch
    access_policy: 'paid',
    price_paise: 49900
  };

  const joinCheck = canEnrollViaJoinCode(dirtyPaidBatch);
  assert.equal(joinCheck.allowed, false);
  assert.equal(joinCheck.code, 'PAID_BATCH_PASSCODE_BLOCKED');

  const noEnrollment = evaluateBatchAccessState({ batch: dirtyPaidBatch, enrollment: null });
  assert.equal(noEnrollment.allowed, false);
  assert.equal(noEnrollment.reason, 'PAYMENT_REQUIRED');

  const nowMs = Date.UTC(2026, 6, 1);
  const expiredEnr = evaluateBatchAccessState({
    batch: dirtyPaidBatch,
    enrollment: { status: 'active', access_source: 'payment', expires_at: new Date(nowMs - 1000).toISOString() },
    nowMs
  });
  assert.equal(expiredEnr.allowed, false);
  assert.equal(expiredEnr.reason, 'ENROLLMENT_EXPIRED');

  const suspendedEnr = evaluateBatchAccessState({
    batch: dirtyPaidBatch,
    enrollment: { status: 'suspended', access_source: 'payment' },
    nowMs
  });
  assert.equal(suspendedEnr.allowed, false);
  assert.equal(suspendedEnr.reason, 'ENROLLMENT_SUSPENDED_OR_REVOKED');

  const validEnr = evaluateBatchAccessState({
    batch: dirtyPaidBatch,
    enrollment: { status: 'active', access_source: 'payment', expires_at: new Date(nowMs + 86400000).toISOString() },
    nowMs
  });
  assert.equal(validEnr.allowed, true);
});

test('9. Optionality: empty gateway credentials disable checkout safely and NEVER expose secret env keys', () => {
  const empty = getAvailableGateways({});
  assert.equal(empty.paymentsEnabled, false);
  assert.deepEqual(empty.gateways, []);

  const configured = getAvailableGateways({
    RAZORPAY_KEY_ID: 'rzp_test_pub',
    RAZORPAY_KEY_SECRET: 'rzp_super_secret_do_not_leak',
    RAZORPAY_WEBHOOK_SECRET: 'wh_secret_do_not_leak',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_pub',
    STRIPE_SECRET_KEY: 'sk_test_secret_do_not_leak'
  });
  assert.equal(configured.paymentsEnabled, true);
  assert.equal(configured.gateways.length, 2);
  const serialized = JSON.stringify(configured);
  assert.equal(serialized.includes('rzp_super_secret_do_not_leak'), false);
  assert.equal(serialized.includes('wh_secret_do_not_leak'), false);
  assert.equal(serialized.includes('sk_test_secret_do_not_leak'), false);
});

test('10. sanitizePaymentReturnUrl strictly blocks prefix-bypass domains and unsafe protocols', () => {
  const canonical = 'https://portal.aegis.edu';
  assert.equal(
    sanitizePaymentReturnUrl('https://portal.aegis.edu/student/dashboard?paid=1', canonical),
    'https://portal.aegis.edu/student/dashboard?paid=1'
  );
  // Lookalike prefix attack MUST fall back to canonical dashboard
  assert.equal(
    sanitizePaymentReturnUrl('https://portal.aegis.edu.attacker.com/phish', canonical),
    'https://portal.aegis.edu/student/dashboard'
  );
  assert.equal(
    sanitizePaymentReturnUrl('javascript:alert(1)', canonical),
    'https://portal.aegis.edu/student/dashboard'
  );
  assert.equal(
    sanitizePaymentReturnUrl(null, canonical),
    'https://portal.aegis.edu/student/dashboard'
  );
});

test('11. Cashfree /payments sub-resource verification checks real payment status and catches tampered payment rows', async () => {
  const validFetch = async (url) => {
    if (String(url).endsWith('/payments')) {
      return {
        ok: true,
        json: async () => ([{
          cf_payment_id: 'cf_pay_999',
          payment_status: 'SUCCESS',
          payment_amount: 1180,
          payment_currency: 'INR'
        }])
      };
    }
    return {
      ok: true,
      json: async () => ({
        order_id: 'AEGIS-REC-20261215-AABBCCDD',
        cf_order_id: '123456',
        order_status: 'PAID',
        order_amount: 1180,
        order_currency: 'INR'
      })
    };
  };

  const okRes = await fetchGatewayPaymentStatus({
    gateway: 'cashfree',
    gatewayOrderId: 'AEGIS-REC-20261215-AABBCCDD',
    expectedAmountPaise: 118000,
    expectedCurrency: 'INR',
    env: { CASHFREE_APP_ID: 'cf_app', CASHFREE_SECRET_KEY: 'cf_sec' },
    fetchImpl: validFetch
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.verified, true);
  assert.equal(okRes.gatewayPaymentId, 'cf_pay_999');

  // If /payments reports no matching SUCCESS payment, must fail closed even if order says PAID
  const forgedOrderStatusFetch = async (url) => {
    if (String(url).endsWith('/payments')) {
      return {
        ok: true,
        json: async () => ([{
          cf_payment_id: 'cf_pay_failed',
          payment_status: 'FAILED',
          payment_amount: 1180,
          payment_currency: 'INR'
        }])
      };
    }
    return {
      ok: true,
      json: async () => ({
        order_id: 'AEGIS-REC-20261215-AABBCCDD',
        order_status: 'PAID',
        order_amount: 1180,
        order_currency: 'INR'
      })
    };
  };

  const blockedRes = await fetchGatewayPaymentStatus({
    gateway: 'cashfree',
    gatewayOrderId: 'AEGIS-REC-20261215-AABBCCDD',
    expectedAmountPaise: 118000,
    expectedCurrency: 'INR',
    env: { CASHFREE_APP_ID: 'cf_app', CASHFREE_SECRET_KEY: 'cf_sec' },
    fetchImpl: forgedOrderStatusFetch
  });
  assert.equal(blockedRes.verified, false);
});

test('12. Stripe session verification detects swapped student ownership metadata', async () => {
  const swappedSessionFetch = async () => ({
    ok: true,
    json: async () => ({
      id: 'cs_test_session_1',
      payment_status: 'paid',
      payment_intent: 'pi_123',
      amount_total: 118000,
      currency: 'inr',
      client_reference_id: 'other-student-uuid',
      metadata: {
        student_id: 'other-student-uuid',
        receipt_no: 'AEGIS-REC-20261215-11112222'
      }
    })
  });

  const hijack = await fetchGatewayPaymentStatus({
    gateway: 'stripe',
    gatewayOrderId: 'cs_test_session_1',
    expectedAmountPaise: 118000,
    expectedCurrency: 'INR',
    expectedStudentId: 'intended-student-uuid',
    expectedReceiptNo: 'AEGIS-REC-20261215-11112222',
    env: { STRIPE_SECRET_KEY: 'sk_test_1' },
    fetchImpl: swappedSessionFetch
  });

  assert.equal(hijack.ok, false);
  assert.equal(hijack.verified, false);
  assert.equal(hijack.tamperDetected, true);
});

test('13. Modularization & Migration 43 security invariants hold cleanly on disk', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const serverSource = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const m43 = fs.readFileSync(path.join(root, 'supabase/migrations/43_voucher_per_student_and_payment_hardening.sql'), 'utf8');

  assert.ok(serverSource.includes('createPaymentFlowService'));
  assert.ok(serverSource.includes('createPaymentRoutes'));
  assert.ok(serverSource.includes('createPaymentWebhookAdminRoutes'));
  assert.equal(serverSource.includes("app.post('/api/payments/create-order'"), false);
  assert.equal(serverSource.includes("app.post('/api/admin/vouchers'"), false);

  assert.ok(m43.includes('per_student_limit'));
  assert.ok(m43.includes('batch_voucher_redemptions'));
  assert.ok(m43.includes('idx_unique_active_pending_order_per_student_batch'));
  assert.ok(m43.includes('redeem_batch_voucher_for_student_atomic'));
});

test('14. AUDIT-L9-001..005 Regressions: Stripe payment_status=paid gate, webhook 401 DB sampling, Cashfree fail-closed sub-resource, receipt masking/entropy, Razorpay replay window & cancel lock', async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const webhookSrc = fs.readFileSync(path.join(root, 'backend/app/routes/paymentWebhookAdminRoutes.js'), 'utf8');
  const payRoutesSrc = fs.readFileSync(path.join(root, 'backend/app/routes/paymentRoutes.js'), 'utf8');

  // AUDIT-L9-001: Stripe checkout.session.completed must require payment_status === paid
  assert.ok(webhookSrc.includes("stripePaymentStatus === 'paid'"));
  assert.ok(webhookSrc.includes('awaiting_async_payment'));
  assert.ok(webhookSrc.includes('checkout.session.async_payment_succeeded'));

  // AUDIT-L9-002: 401 signature failures & malformed JSON are rate-sampled before writing to DB/audit queue
  assert.ok(webhookSrc.includes('shouldPersistInvalidWebhookSample(gw, clientIp'));

  // AUDIT-L9-003: Cashfree PAID fails closed if /payments sub-resource fails
  const cfUnavailable = await fetchGatewayPaymentStatus({
    gateway: 'cashfree',
    gatewayOrderId: 'cf_order_503',
    expectedAmountPaise: 100000,
    expectedCurrency: 'INR',
    env: { CASHFREE_APP_ID: 'cf_app', CASHFREE_SECRET_KEY: 'cf_sec', CASHFREE_ENV: 'sandbox' },
    fetchImpl: async (url) => {
      if (String(url).endsWith('/payments')) {
        return { ok: false, status: 503, json: async () => ({ message: 'Service unavailable' }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          order_id: 'cf_order_503',
          order_amount: 1000,
          order_currency: 'INR',
          order_status: 'PAID',
          cf_order_id: 'cf_123'
        })
      };
    }
  });
  assert.equal(cfUnavailable.ok, false);
  assert.equal(cfUnavailable.verified, false);

  // AUDIT-L9-004: 64-bit random suffix on receipt numbers + masked candidate PII + dedicated rate limit on public verify-receipt
  const rec = generateServerReceiptNumber();
  assert.match(rec, /^AEGIS-REC-[0-9]{8}-[A-F0-9]{16}$/);
  assert.ok(payRoutesSrc.includes('maskReceiptName(order.student_snapshot?.name)'));
  assert.ok(payRoutesSrc.includes('maskReceiptAppId(order.student_snapshot?.applicationId)'));
  assert.ok(payRoutesSrc.includes("ipPrefix: 'pay_receipt_verify:ip'"));
  assert.equal(payRoutesSrc.includes('subtotalPaise: order.subtotal_paise'), false);

  // AUDIT-L9-005: Razorpay stale created_at rejected + cancel wrapped in serializeCheckoutOp
  const nowSec = 1780000000;
  const rzpSecret = 'whsec_rzp_stale';
  const stalePayload = Buffer.from(JSON.stringify({ event: 'payment.captured', created_at: nowSec - 3600 }), 'utf8');
  const staleSig = crypto.createHmac('sha256', rzpSecret).update(stalePayload).digest('hex');
  assert.equal(
    verifyRazorpayWebhookSignature({ rawBodyBuffer: stalePayload, signatureHeader: staleSig, webhookSecret: rzpSecret, nowSec, requireTimestamp: true }),
    false
  );
  const cancelIdx = payRoutesSrc.indexOf("router.post('/payments/orders/:orderId/cancel'");
  assert.ok(payRoutesSrc.slice(cancelIdx, cancelIdx + 700).includes('serializeCheckoutOp(String(orderId).trim()'));
});
