/**
 * AegisCBT — Optional Multi-Gateway Batch Payment, Hashed Voucher & Verification Engine
 * Modular, optional payment security layer:
 *   - Supports Razorpay (UPI / Google Pay / Paytm / Cards / NetBanking), Cashfree, and Stripe.
 *   - Institutions without gateway API keys continue using manual enrollment / free / passcode batches seamlessly.
 *   - Pure integer minor-unit (paise/cents) math; client amounts/discounts are NEVER trusted.
 *   - SHA-256 hashed voucher codes + atomic usage enforcement.
 *   - Constant-time HMAC / webhook signature verification + replay timestamp window checks.
 *   - Server-to-server gateway verification (no blind URL redirect or client callback trust).
 *   - Centralized batch access state evaluator (`evaluateBatchAccessState`) closing all free/join-code bypasses.
 */

import crypto from 'crypto';

export const SUPPORTED_GATEWAYS = ['razorpay', 'cashfree', 'stripe'];
export const ALLOWED_CURRENCIES = ['INR', 'USD', 'EUR', 'GBP'];
export const DEFAULT_WEBHOOK_REPLAY_WINDOW_SEC = 300;
export const RAZORPAY_WEBHOOK_REPLAY_WINDOW_SEC = 86400;
export const MIN_GATEWAY_CHARGE_MINOR = 100; // e.g., ₹1.00 / $1.00 minimum chargeable gateway order
export const UNIFORM_VOUCHER_ERROR = 'Voucher code is invalid or not eligible for this checkout.';

const ACTIVE_ENROLLMENT_STATUSES = new Set(['active', 'enrolled', 'approved', 'verified']);

export function parseDecimalCurrencyToMinorUnits(rawAmount) {
  if (typeof rawAmount === 'number') {
    if (!Number.isFinite(rawAmount)) return null;
    rawAmount = String(rawAmount);
  }
  const str = String(rawAmount ?? '').trim();
  const match = str.match(/^([+-]?)(\d+)(?:\.(\d+))?$/);
  if (!match) return null;
  const sign = match[1] === '-' ? -1 : 1;
  const whole = Number(match[2]);
  const fracRaw = (match[3] || '').padEnd(2, '0');
  const cents = Number(fracRaw.slice(0, 2));
  if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(cents)) return null;
  const roundUp = fracRaw.length > 2 && Number(fracRaw[2]) >= 5 ? 1 : 0;
  return sign * (whole * 100 + cents + roundUp);
}

export function normalizeVoucherCode(code) {
  return String(code || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

export function hashVoucherCode(code, pepper = process.env.SERVER_SECRET || process.env.APP_HMAC_SECRET || '') {
  const normalized = normalizeVoucherCode(code);
  if (!normalized || normalized.length < 4 || normalized.length > 48) {
    return null;
  }
  const secretPepper = String(pepper || '').trim();
  if (process.env.NODE_ENV === 'production' && (!secretPepper || secretPepper === 'aegis_voucher_domain_v1')) {
    throw new Error('[CRITICAL SECURITY] High-entropy SERVER_SECRET or APP_HMAC_SECRET must be configured for voucher hashing in production.');
  }
  const effectivePepper = secretPepper || 'aegis_voucher_dev_pepper';
  const h = crypto
    .createHmac('sha256', effectivePepper)
    .update(`voucher:${normalized}`)
    .digest('hex');
  return h;
}

export function buildVoucherPreview(code) {
  const normalized = normalizeVoucherCode(code);
  if (!normalized) return 'VOUCHER';
  if (normalized.length <= 6) return `${normalized.slice(0, 2)}***`;
  return `${normalized.slice(0, 4)}***${normalized.slice(-2)}`;
}

export function timingSafeEqualHexOrUtf8(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a.trim(), 'utf8');
  const bufB = Buffer.from(b.trim(), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function sha256Hex(rawInput) {
  const buf = Buffer.isBuffer(rawInput) ? rawInput : Buffer.from(String(rawInput || ''), 'utf8');
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function generateServerReceiptNumber(prefix = 'AEGIS-REC') {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randPart = crypto.randomBytes(8).toString('hex').toUpperCase();
  return `${prefix}-${datePart}-${randPart}`;
}

/**
 * Strictly validates payment return URLs using URL origin parsing (never startsWith)
 * to block lookalike domain prefix attacks and unsafe protocols.
 */
export function sanitizePaymentReturnUrl(returnUrl, canonicalOrigin, fallbackPath = '/student/dashboard') {
  const envOrigin = String(process.env.PRIMARY_DOMAIN || process.env.FRONTEND_URL || '').trim();
  let baseOrigin = 'http://localhost:3000';
  for (const candidate of [canonicalOrigin, envOrigin]) {
    if (!candidate) continue;
    try {
      const parsedBase = new URL(String(candidate).trim());
      if (parsedBase.protocol === 'https:' || parsedBase.protocol === 'http:') {
        baseOrigin = parsedBase.origin;
        break;
      }
    } catch (_) {}
  }

  const fallback = `${baseOrigin}${fallbackPath.startsWith('/') ? fallbackPath : `/${fallbackPath}`}`;
  if (!returnUrl || typeof returnUrl !== 'string') return fallback;

  try {
    const parsed = new URL(returnUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return fallback;
    if (parsed.origin !== baseOrigin) return fallback;
    return parsed.toString();
  } catch (_) {
    return fallback;
  }
}

/**
 * Discovers which optional payment gateways have complete credentials configured in env.
 * Never returns private keys or secrets.
 */
export function getAvailableGateways(env = process.env) {
  const razorpayKeyId = String(env.RAZORPAY_KEY_ID || '').trim();
  const razorpayKeySecret = String(env.RAZORPAY_KEY_SECRET || '').trim();
  const cashfreeAppId = String(env.CASHFREE_APP_ID || '').trim();
  const cashfreeSecretKey = String(env.CASHFREE_SECRET_KEY || '').trim();
  const stripeSecretKey = String(env.STRIPE_SECRET_KEY || '').trim();
  const stripePublishableKey = String(env.STRIPE_PUBLISHABLE_KEY || '').trim();

  const gateways = [];

  if (razorpayKeyId && razorpayKeySecret) {
    gateways.push({
      id: 'razorpay',
      label: 'Razorpay (UPI / Google Pay / Paytm / Cards)',
      publicKey: razorpayKeyId,
      mode: razorpayKeyId.startsWith('rzp_live_') ? 'live' : 'test',
      webhookConfigured: Boolean(String(env.RAZORPAY_WEBHOOK_SECRET || '').trim()),
      supportedMethods: ['upi', 'gpay', 'paytm', 'phonepe', 'card', 'netbanking']
    });
  }

  if (cashfreeAppId && cashfreeSecretKey) {
    const cfEnv = String(env.CASHFREE_ENV || 'sandbox').trim().toLowerCase() === 'production' ? 'production' : 'sandbox';
    gateways.push({
      id: 'cashfree',
      label: 'Cashfree (UPI Intent / Cards / NetBanking)',
      publicKey: cashfreeAppId,
      mode: cfEnv,
      webhookConfigured: Boolean(String(env.CASHFREE_WEBHOOK_SECRET || cashfreeSecretKey).trim()),
      supportedMethods: ['upi', 'gpay', 'paytm', 'card', 'netbanking']
    });
  }

  if (stripeSecretKey) {
    gateways.push({
      id: 'stripe',
      label: 'Stripe (Global Cards / Google Pay / Apple Pay)',
      publicKey: stripePublishableKey || null,
      mode: stripeSecretKey.startsWith('sk_live_') ? 'live' : 'test',
      webhookConfigured: Boolean(String(env.STRIPE_WEBHOOK_SECRET || '').trim()),
      supportedMethods: ['card', 'gpay', 'applepay']
    });
  }

  return {
    paymentsEnabled: gateways.length > 0,
    gateways
  };
}

/**
 * Authoritative integer minor-unit pricing and voucher calculator.
 * All monetary inputs and outputs are non-negative integers (paise/cents).
 */
export function calculateServerOrderPricing({
  batch,
  voucher = null,
  nowMs = Date.now(),
  studentUsageCount = null
}) {
  if (!batch || !batch.id) {
    return { ok: false, code: 'BATCH_NOT_FOUND', error: 'Target batch not found.' };
  }
  if (batch.status && String(batch.status).trim().toLowerCase() !== 'active') {
    return { ok: false, code: 'BATCH_INACTIVE', error: 'This batch is archived or inactive.' };
  }
  if (String(batch.access_policy || '').trim().toLowerCase() === 'invite_only') {
    return { ok: false, code: 'BATCH_INVITE_ONLY', error: 'This batch is invite-only and requires administrator enrollment.' };
  }

  const rawPriceNum = Number(batch.price_paise || 0);
  const subtotalPaise = Number.isFinite(rawPriceNum) ? Math.max(0, Math.round(rawPriceNum)) : 0;
  const currency = ALLOWED_CURRENCIES.includes(String(batch.currency || 'INR').toUpperCase())
    ? String(batch.currency || 'INR').toUpperCase()
    : 'INR';
  const rawTaxNum = Number(batch.tax_percent || 0);
  const taxPercent = Number.isFinite(rawTaxNum) ? Math.min(50, Math.max(0, rawTaxNum)) : 0;

  if (!Number.isSafeInteger(subtotalPaise) || subtotalPaise <= 0) {
    return { ok: false, code: 'BATCH_NOT_PAID', error: 'This batch does not require paid checkout.' };
  }

  let discountPaise = 0;
  let appliedVoucher = null;

  if (voucher) {
    if (!voucher.is_active) {
      return { ok: false, code: 'VOUCHER_INACTIVE', error: 'Voucher code is inactive.' };
    }
    if (voucher.expires_at && new Date(voucher.expires_at).getTime() <= nowMs) {
      return { ok: false, code: 'VOUCHER_EXPIRED', error: 'Voucher code has expired.' };
    }
    if (Number(voucher.used_count || 0) >= Number(voucher.max_uses || 1)) {
      return { ok: false, code: 'VOUCHER_EXHAUSTED', error: 'Voucher usage limit has been reached.' };
    }
    const perStudentLimit = Math.max(1, Math.round(Number(voucher.per_student_limit || 1)));
    if (studentUsageCount !== null && studentUsageCount !== undefined && Number(studentUsageCount) >= perStudentLimit) {
      return {
        ok: false,
        code: 'VOUCHER_STUDENT_LIMIT_REACHED',
        error: 'You have already used this voucher up to its per-student limit.'
      };
    }
    if (voucher.batch_id && String(voucher.batch_id) !== String(batch.id)) {
      return { ok: false, code: 'VOUCHER_WRONG_BATCH', error: 'This voucher is not valid for the selected batch.' };
    }
    const minOrder = Math.max(0, Math.round(Number(voucher.min_order_paise || 0)));
    if (subtotalPaise < minOrder) {
      return {
        ok: false,
        code: 'VOUCHER_MIN_ORDER_NOT_MET',
        error: `Voucher requires a minimum order of ${(minOrder / 100).toFixed(2)} ${currency}.`
      };
    }

    const dtype = String(voucher.discount_type || '').toLowerCase();
    const dval = Math.max(0, Math.round(Number(voucher.discount_value || 0)));

    if (dtype === 'full_waiver') {
      discountPaise = subtotalPaise;
    } else if (dtype === 'percent') {
      const pct = Math.min(100, Math.max(0, Number(voucher.discount_value || 0)));
      discountPaise = Math.round((subtotalPaise * pct) / 100);
    } else if (dtype === 'flat_paise') {
      discountPaise = Math.min(subtotalPaise, dval);
    } else {
      return { ok: false, code: 'VOUCHER_INVALID_TYPE', error: 'Unsupported voucher discount type.' };
    }

    discountPaise = Math.min(subtotalPaise, Math.max(0, discountPaise));
    appliedVoucher = {
      id: voucher.id,
      codePreview: voucher.code_preview,
      discountType: dtype,
      discountValue: voucher.discount_value
    };
  }

  const discountedBasePaise = Math.max(0, subtotalPaise - discountPaise);
  const taxPaise = discountedBasePaise > 0 ? Math.round((discountedBasePaise * taxPercent) / 100) : 0;
  const totalPaise = discountedBasePaise + taxPaise;

  if (totalPaise > 0 && totalPaise < MIN_GATEWAY_CHARGE_MINOR) {
    return {
      ok: false,
      code: 'AMOUNT_BELOW_GATEWAY_MINIMUM',
      error: `Final payable amount must be 0 (full waiver) or at least ${(MIN_GATEWAY_CHARGE_MINOR / 100).toFixed(2)} ${currency}.`
    };
  }

  return {
    ok: true,
    currency,
    subtotalPaise,
    discountPaise,
    taxPercent,
    taxPaise,
    totalPaise,
    isZeroPayableWaiver: totalPaise === 0,
    appliedVoucher
  };
}

/**
 * Razorpay payment checkout callback signature verification:
 * expected = HMAC_SHA256(key_secret, `${razorpay_order_id}|${razorpay_payment_id}`)
 */
export function verifyRazorpayPaymentSignature({
  orderId,
  paymentId,
  signature,
  keySecret
}) {
  if (!orderId || !paymentId || !signature || !keySecret) return false;
  const expected = crypto
    .createHmac('sha256', String(keySecret).trim())
    .update(`${String(orderId).trim()}|${String(paymentId).trim()}`)
    .digest('hex');
  return timingSafeEqualHexOrUtf8(String(signature), expected);
}

/**
 * Razorpay webhook signature verification (raw request bytes + X-Razorpay-Signature).
 */
export function verifyRazorpayWebhookSignature({
  rawBodyBuffer,
  signatureHeader,
  webhookSecret,
  nowSec = Math.floor(Date.now() / 1000),
  maxDriftSeconds = DEFAULT_WEBHOOK_REPLAY_WINDOW_SEC,
  requireTimestamp = false
}) {
  if (!rawBodyBuffer || !signatureHeader || !webhookSecret) return false;
  const bodyBuf = Buffer.isBuffer(rawBodyBuffer) ? rawBodyBuffer : Buffer.from(String(rawBodyBuffer), 'utf8');
  const expected = crypto
    .createHmac('sha256', String(webhookSecret).trim())
    .update(bodyBuf)
    .digest('hex');
  if (!timingSafeEqualHexOrUtf8(String(signatureHeader), expected)) {
    return false;
  }
  let createdAt;
  try {
    const parsed = JSON.parse(bodyBuf.toString('utf8'));
    createdAt = parsed?.created_at;
  } catch (_) {
    return false;
  }
  if (createdAt !== undefined || requireTimestamp) {
    const tsNum = Number(createdAt);
    if (!Number.isFinite(tsNum) || tsNum <= 0 || Math.abs(nowSec - tsNum) > maxDriftSeconds) {
      return false;
    }
  }
  return true;
}

/**
 * Cashfree webhook signature verification:
 * Cashfree v2023+ signs Base64(HMAC_SHA256(secret, `${timestamp}${rawBodyString}`))
 * headers: `x-webhook-timestamp`, `x-webhook-signature`
 */
export function verifyCashfreeWebhookSignature({
  rawBodyBuffer,
  timestampHeader,
  signatureHeader,
  webhookSecret,
  nowSec = Math.floor(Date.now() / 1000),
  maxDriftSeconds = DEFAULT_WEBHOOK_REPLAY_WINDOW_SEC
}) {
  if (!rawBodyBuffer || !timestampHeader || !signatureHeader || !webhookSecret) return false;

  const tsRaw = String(timestampHeader).trim();
  const tsNum = Number(tsRaw);
  if (!Number.isFinite(tsNum) || tsNum <= 0) return false;
  // Cashfree sends milliseconds or seconds depending on API version
  const tsSeconds = tsNum > 1e12 ? Math.floor(tsNum / 1000) : Math.floor(tsNum);
  if (Math.abs(nowSec - tsSeconds) > maxDriftSeconds) return false;

  const rawStr = Buffer.isBuffer(rawBodyBuffer) ? rawBodyBuffer.toString('utf8') : String(rawBodyBuffer);
  const expectedBase64 = crypto
    .createHmac('sha256', String(webhookSecret).trim())
    .update(`${tsRaw}${rawStr}`)
    .digest('base64');

  return timingSafeEqualHexOrUtf8(String(signatureHeader), expectedBase64);
}

/**
 * Stripe webhook signature verification (`Stripe-Signature: t=...,v1=...`)
 * Uses timestamp replay window check (`<= 300s`) and constant-time comparison across `v1` signatures.
 */
export function verifyStripeWebhookSignature({
  rawBodyBuffer,
  signatureHeader,
  webhookSecret,
  nowSec = Math.floor(Date.now() / 1000),
  maxDriftSeconds = DEFAULT_WEBHOOK_REPLAY_WINDOW_SEC
}) {
  if (!rawBodyBuffer || !signatureHeader || !webhookSecret) return false;
  const parts = String(signatureHeader).split(',').map((s) => s.trim());
  let timestamp = null;
  const v1Sigs = [];
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const k = part.slice(0, eqIdx).trim();
    const v = part.slice(eqIdx + 1).trim();
    if (k === 't') timestamp = Number(v);
    else if (k === 'v1' && v) v1Sigs.push(v);
  }
  if (!Number.isFinite(timestamp) || timestamp <= 0 || v1Sigs.length === 0) return false;
  if (Math.abs(nowSec - timestamp) > maxDriftSeconds) return false;

  const rawStr = Buffer.isBuffer(rawBodyBuffer) ? rawBodyBuffer.toString('utf8') : String(rawBodyBuffer);
  const signedPayload = `${timestamp}.${rawStr}`;
  const expected = crypto
    .createHmac('sha256', String(webhookSecret).trim())
    .update(signedPayload)
    .digest('hex');

  return v1Sigs.some((sig) => timingSafeEqualHexOrUtf8(sig, expected));
}

/**
 * Creates a server-authoritative payment order on the chosen gateway (Razorpay / Cashfree / Stripe).
 * Uses `fetchImpl` injection for clean unit testing and deterministic timeout defense.
 */
async function safeFetchGatewayJson(fetchImpl, url, options, networkErrorMessage, timeoutMs = 10000) {
  try {
    const res = await fetchImpl(url, {
      ...options,
      signal: options?.signal || AbortSignal.timeout(timeoutMs)
    });
    const data = await res.json().catch(() => ({}));
    return { ok: true, res, data };
  } catch (err) {
    return {
      ok: false,
      networkError: true,
      error: `${networkErrorMessage}: ${err?.message || 'gateway unreachable'}`
    };
  }
}

export async function createGatewayOrder({
  gateway,
  amountPaise,
  currency = 'INR',
  receiptNo,
  batch,
  student,
  returnUrl = '',
  env = process.env,
  fetchImpl = fetch
}) {
  const gw = String(gateway || '').trim().toLowerCase();
  if (!SUPPORTED_GATEWAYS.includes(gw)) {
    return { ok: false, error: `Unsupported payment gateway "${gateway}".` };
  }

  if (gw === 'razorpay') {
    const keyId = String(env.RAZORPAY_KEY_ID || '').trim();
    const keySecret = String(env.RAZORPAY_KEY_SECRET || '').trim();
    if (!keyId || !keySecret) {
      return { ok: false, error: 'Razorpay credentials are not configured on this server.' };
    }
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const fetched = await safeFetchGatewayJson(
      fetchImpl,
      'https://api.razorpay.com/v1/orders',
      {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${auth}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency,
          receipt: receiptNo,
          payment_capture: 1,
          notes: {
            batch_id: String(batch.id),
            student_id: String(student.id),
            receipt_no: receiptNo
          }
        })
      },
      'Failed to contact Razorpay order API'
    );
    if (!fetched.ok) return { ok: false, error: fetched.error };
    const { res, data } = fetched;
    if (!res.ok || !data?.id) {
      return { ok: false, error: data?.error?.description || 'Failed to create Razorpay order.' };
    }
    return {
      ok: true,
      gateway: 'razorpay',
      gatewayOrderId: data.id,
      clientPayload: {
        gateway: 'razorpay',
        keyId,
        orderId: data.id,
        amountPaise: data.amount,
        currency: data.currency || currency,
        name: batch.title || 'Batch Enrollment',
        prefill: {
          name: student.full_name || 'Student',
          email: student.email || '',
          contact: student.phone || ''
        }
      }
    };
  }

  if (gw === 'cashfree') {
    const appId = String(env.CASHFREE_APP_ID || '').trim();
    const secretKey = String(env.CASHFREE_SECRET_KEY || '').trim();
    if (!appId || !secretKey) {
      return { ok: false, error: 'Cashfree credentials are not configured on this server.' };
    }
    const isProd = String(env.CASHFREE_ENV || 'sandbox').trim().toLowerCase() === 'production';
    const baseUrl = isProd ? 'https://api.cashfree.com/pg/orders' : 'https://sandbox.cashfree.com/pg/orders';
    const cfOrderId = receiptNo.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 45);
    const fetched = await safeFetchGatewayJson(
      fetchImpl,
      baseUrl,
      {
        method: 'POST',
        headers: {
          'x-client-id': appId,
          'x-client-secret': secretKey,
          'x-api-version': '2023-08-01',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          order_id: cfOrderId,
          order_amount: Number((amountPaise / 100).toFixed(2)),
          order_currency: currency,
          customer_details: {
            customer_id: String(student.id).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48),
            customer_name: String(student.full_name || 'Student').slice(0, 80),
            customer_email: student.email || 'student@aegiscbt.local',
            customer_phone: String(student.phone || '9999999999').replace(/\D/g, '').slice(-10) || '9999999999'
          },
          order_meta: returnUrl ? { return_url: returnUrl } : undefined,
          order_note: `Batch:${batch.id}`
        })
      },
      'Failed to contact Cashfree order API'
    );
    if (!fetched.ok) return { ok: false, error: fetched.error };
    const { res, data } = fetched;
    if (!res.ok || !data?.order_id || !data?.payment_session_id) {
      return { ok: false, error: data?.message || 'Failed to create Cashfree order.' };
    }
    return {
      ok: true,
      gateway: 'cashfree',
      gatewayOrderId: data.order_id,
      clientPayload: {
        gateway: 'cashfree',
        mode: isProd ? 'production' : 'sandbox',
        orderId: data.order_id,
        paymentSessionId: data.payment_session_id,
        amountPaise,
        currency
      }
    };
  }

  if (gw === 'stripe') {
    const secretKey = String(env.STRIPE_SECRET_KEY || '').trim();
    const publishableKey = String(env.STRIPE_PUBLISHABLE_KEY || '').trim();
    if (!secretKey) {
      return { ok: false, error: 'Stripe credentials are not configured on this server.' };
    }
    const params = new URLSearchParams();
    params.set('mode', 'payment');
    params.set('success_url', returnUrl ? `${returnUrl}${returnUrl.includes('?') ? '&' : '?'}session_id={CHECKOUT_SESSION_ID}` : 'https://localhost:3000/student/dashboard?payment=success');
    params.set('cancel_url', returnUrl ? `${returnUrl}${returnUrl.includes('?') ? '&' : '?'}payment=cancelled` : 'https://localhost:3000/student/dashboard?payment=cancelled');
    params.set('line_items[0][price_data][currency]', currency.toLowerCase());
    params.set('line_items[0][price_data][unit_amount]', String(amountPaise));
    params.set('line_items[0][price_data][product_data][name]', String(batch.title || 'Batch Access').slice(0, 120));
    params.set('line_items[0][quantity]', '1');
    params.set('client_reference_id', receiptNo);
    params.set('metadata[batch_id]', String(batch.id));
    params.set('metadata[student_id]', String(student.id));
    params.set('metadata[receipt_no]', receiptNo);
    params.set('payment_intent_data[metadata][batch_id]', String(batch.id));
    params.set('payment_intent_data[metadata][student_id]', String(student.id));
    params.set('payment_intent_data[metadata][receipt_no]', receiptNo);
    if (student.email) params.set('customer_email', student.email);

    const fetched = await safeFetchGatewayJson(
      fetchImpl,
      'https://api.stripe.com/v1/checkout/sessions',
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${secretKey}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: params.toString()
      },
      'Failed to contact Stripe checkout API'
    );
    if (!fetched.ok) return { ok: false, error: fetched.error };
    const { res, data } = fetched;
    if (!res.ok || !data?.id) {
      return { ok: false, error: data?.error?.message || 'Failed to create Stripe checkout session.' };
    }
    return {
      ok: true,
      gateway: 'stripe',
      gatewayOrderId: data.id,
      clientPayload: {
        gateway: 'stripe',
        publishableKey: publishableKey || null,
        sessionId: data.id,
        checkoutUrl: data.url || null,
        amountPaise,
        currency
      }
    };
  }

  return { ok: false, error: 'Unsupported gateway.' };
}

/**
 * Authoritative Server-to-Server Gateway Status Verification.
 * Queries Razorpay / Cashfree / Stripe directly to verify amount, currency, order binding, and captured/paid state.
 */
export async function fetchGatewayPaymentStatus({
  gateway,
  gatewayOrderId,
  gatewayPaymentId = null,
  expectedAmountPaise,
  expectedCurrency = 'INR',
  expectedStudentId = null,
  expectedReceiptNo = null,
  env = process.env,
  fetchImpl = fetch
}) {
  const gw = String(gateway || '').trim().toLowerCase();
  const cleanCurrency = String(expectedCurrency || 'INR').toUpperCase();

  if (gw === 'razorpay') {
    const keyId = String(env.RAZORPAY_KEY_ID || '').trim();
    const keySecret = String(env.RAZORPAY_KEY_SECRET || '').trim();
    if (!keyId || !keySecret) return { ok: false, verified: false, error: 'Razorpay keys unavailable.' };
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');

    if (gatewayPaymentId) {
      const fetchedPay = await safeFetchGatewayJson(
        fetchImpl,
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(gatewayPaymentId)}`,
        { headers: { 'Authorization': `Basic ${auth}` } },
        'Failed to contact Razorpay payment API'
      );
      if (!fetchedPay.ok) return { ok: false, verified: false, error: fetchedPay.error };
      const { res: pRes, data: payment } = fetchedPay;
      if (!pRes.ok || !payment?.id) {
        return { ok: false, verified: false, error: payment?.error?.description || 'Failed to fetch Razorpay payment.' };
      }
      const orderMatches = String(payment.order_id || '') === String(gatewayOrderId || '');
      const amountMatches = Number(payment.amount) === Number(expectedAmountPaise);
      const currencyMatches = String(payment.currency || '').toUpperCase() === cleanCurrency;
      const isCaptured = payment.status === 'captured';
      const isRefunded = payment.status === 'refunded' || Number(payment.amount_refunded || 0) > 0;

      if (isRefunded) {
        return { ok: true, verified: false, status: 'refunded', gatewayPaymentId: payment.id, error: 'Payment was refunded.' };
      }
      if (!orderMatches || !amountMatches || !currencyMatches) {
        return {
          ok: false,
          verified: false,
          tamperDetected: true,
          error: 'Gateway payment order, amount, or currency mismatch.'
        };
      }
      return {
        ok: true,
        verified: isCaptured,
        status: isCaptured ? 'verified' : (payment.status === 'authorized' ? 'pending' : 'failed'),
        gatewayPaymentId: payment.id,
        amountPaise: Number(payment.amount),
        currency: String(payment.currency).toUpperCase()
      };
    }

    // Reconcile via order payments endpoint
    const fetchedOrderPays = await safeFetchGatewayJson(
      fetchImpl,
      `https://api.razorpay.com/v1/orders/${encodeURIComponent(gatewayOrderId)}/payments`,
      { headers: { 'Authorization': `Basic ${auth}` } },
      'Failed to contact Razorpay order payments API'
    );
    if (!fetchedOrderPays.ok) return { ok: false, verified: false, error: fetchedOrderPays.error };
    const { res: oRes, data: payload } = fetchedOrderPays;
    if (!oRes.ok) return { ok: false, verified: false, error: 'Failed to inspect Razorpay order payments.' };
    const items = Array.isArray(payload.items) ? payload.items : [];
    const captured = items.find(
      (p) =>
        p.status === 'captured' &&
        Number(p.amount_refunded || 0) === 0 &&
        String(p.order_id || '') === String(gatewayOrderId) &&
        Number(p.amount) === Number(expectedAmountPaise) &&
        String(p.currency || '').toUpperCase() === cleanCurrency
    );
    if (captured) {
      return {
        ok: true,
        verified: true,
        status: 'verified',
        gatewayPaymentId: captured.id,
        amountPaise: Number(captured.amount),
        currency: String(captured.currency).toUpperCase()
      };
    }
    return { ok: true, verified: false, status: 'pending', error: 'No captured payment found yet.' };
  }

  if (gw === 'cashfree') {
    const appId = String(env.CASHFREE_APP_ID || '').trim();
    const secretKey = String(env.CASHFREE_SECRET_KEY || '').trim();
    if (!appId || !secretKey) return { ok: false, verified: false, error: 'Cashfree keys unavailable.' };
    const isProd = String(env.CASHFREE_ENV || 'sandbox').trim().toLowerCase() === 'production';
    const baseUrl = isProd ? 'https://api.cashfree.com/pg/orders' : 'https://sandbox.cashfree.com/pg/orders';

    const fetchedOrder = await safeFetchGatewayJson(
      fetchImpl,
      `${baseUrl}/${encodeURIComponent(gatewayOrderId)}`,
      {
        headers: {
          'x-client-id': appId,
          'x-client-secret': secretKey,
          'x-api-version': '2023-08-01'
        }
      },
      'Failed to contact Cashfree order API'
    );
    if (!fetchedOrder.ok) return { ok: false, verified: false, error: fetchedOrder.error };
    const { res, data: order } = fetchedOrder;
    if (!res.ok || !order?.order_id) {
      return { ok: false, verified: false, error: order?.message || 'Failed to fetch Cashfree order.' };
    }
    const orderIdMatches = String(order.order_id) === String(gatewayOrderId || '');
    const fetchedMinor = parseDecimalCurrencyToMinorUnits(order.order_amount);
    const amountMatches = fetchedMinor !== null && fetchedMinor === Number(expectedAmountPaise);
    const currencyMatches = String(order.order_currency || '').toUpperCase() === cleanCurrency;
    if (!orderIdMatches || !amountMatches || !currencyMatches) {
      return { ok: false, verified: false, tamperDetected: true, error: 'Cashfree order ID, amount, or currency mismatch.' };
    }
    const cfOrderStatus = String(order.order_status || '').toUpperCase();
    const paid = cfOrderStatus === 'PAID';
    const expired = cfOrderStatus === 'EXPIRED' || cfOrderStatus === 'TERMINATED';
    let resolvedCfPaymentId = order.cf_order_id ? String(order.cf_order_id) : gatewayPaymentId;

    // Cross-check Cashfree order payments sub-resource when PAID to extract verified cf_payment_id
    if (paid) {
      const fetchedCfPays = await safeFetchGatewayJson(
        fetchImpl,
        `${baseUrl}/${encodeURIComponent(gatewayOrderId)}/payments`,
        {
          headers: {
            'x-client-id': appId,
            'x-client-secret': secretKey,
            'x-api-version': '2023-08-01'
          }
        },
        'Failed to contact Cashfree payments sub-resource',
        8000
      );
      if (!fetchedCfPays.ok || !fetchedCfPays.res.ok) {
        return {
          ok: false,
          verified: false,
          status: 'pending',
          error: 'Unable to confirm Cashfree payment settlement record; please retry shortly.'
        };
      }
      const payList = fetchedCfPays.data;
      if (!Array.isArray(payList) || payList.length === 0) {
        return {
          ok: false,
          verified: false,
          status: 'pending',
          error: 'Cashfree payment settlement list was empty; please retry shortly.'
        };
      }
      const successPay = payList.find(
        (p) =>
          String(p?.payment_status || '').toUpperCase() === 'SUCCESS' &&
          parseDecimalCurrencyToMinorUnits(p?.payment_amount ?? 0) === Number(expectedAmountPaise) &&
          String(p?.payment_currency || cleanCurrency).toUpperCase() === cleanCurrency
      );
      if (!successPay) {
        return {
          ok: false,
          verified: false,
          tamperDetected: true,
          error: 'Cashfree payment settlement amount or status did not match order.'
        };
      }
      if (successPay.cf_payment_id) {
        resolvedCfPaymentId = String(successPay.cf_payment_id);
      }
    }

    return {
      ok: true,
      verified: paid,
      status: paid ? 'verified' : (expired ? 'failed' : 'pending'),
      gatewayPaymentId: resolvedCfPaymentId,
      amountPaise: fetchedMinor,
      currency: String(order.order_currency || cleanCurrency).toUpperCase()
    };
  }

  if (gw === 'stripe') {
    const secretKey = String(env.STRIPE_SECRET_KEY || '').trim();
    if (!secretKey) return { ok: false, verified: false, error: 'Stripe key unavailable.' };
    const fetchedSession = await safeFetchGatewayJson(
      fetchImpl,
      `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(gatewayOrderId)}`,
      { headers: { 'Authorization': `Bearer ${secretKey}` } },
      'Failed to contact Stripe checkout session API'
    );
    if (!fetchedSession.ok) return { ok: false, verified: false, error: fetchedSession.error };
    const { res, data: session } = fetchedSession;
    if (!res.ok || !session?.id) {
      return { ok: false, verified: false, error: session?.error?.message || 'Failed to fetch Stripe checkout session.' };
    }
    const idMatches = String(session.id) === String(gatewayOrderId || '');
    const amountMatches = Number(session.amount_total) === Number(expectedAmountPaise);
    const currencyMatches = String(session.currency || '').toUpperCase() === cleanCurrency;
    const hasOwnershipMetadata = Boolean(session.metadata?.student_id || session.client_reference_id);
    const studentMatches = !expectedStudentId || !session.metadata?.student_id || String(session.metadata.student_id) === String(expectedStudentId);
    const receiptMatches = !expectedReceiptNo || !session.client_reference_id || String(session.client_reference_id) === String(expectedReceiptNo);

    if (!idMatches || !amountMatches || !currencyMatches || !hasOwnershipMetadata || !studentMatches || !receiptMatches) {
      return {
        ok: false,
        verified: false,
        tamperDetected: true,
        error: 'Stripe session amount, currency, or ownership metadata mismatch.'
      };
    }
    const paid = session.payment_status === 'paid';
    const isExpired = session.status === 'expired';
    return {
      ok: true,
      verified: paid,
      status: paid ? 'verified' : (isExpired ? 'failed' : 'pending'),
      gatewayPaymentId: session.payment_intent || session.id,
      amountPaise: Number(session.amount_total),
      currency: String(session.currency).toUpperCase(),
      ...(isExpired && !paid ? { error: 'Stripe checkout session has expired.' } : {})
    };
  }

  return { ok: false, verified: false, error: 'Unsupported gateway.' };
}

/**
 * Pure, centralized zero-bypass batch access evaluator.
 * Closes every side-door:
 *  - Paid batches (`price_paise > 0` or `access_policy === 'paid'`) NEVER allow `is_free` or `join_code` bypasses.
 *  - Checks enrollment active status AND `expires_at` validity.
 *  - Passcode/invite batches never allow unenrolled `is_free` access.
 */
export function evaluateBatchAccessState({ batch, enrollment, nowMs = Date.now() }) {
  if (!batch) {
    return { allowed: false, reason: 'BATCH_NOT_FOUND' };
  }
  const batchStatus = String(batch.status || 'active').toLowerCase();
  if (batchStatus === 'inactive' || batchStatus === 'archived' || batchStatus === 'disabled') {
    return { allowed: false, reason: 'BATCH_INACTIVE' };
  }

  const pricePaise = Math.max(0, Math.round(Number(batch.price_paise || 0)));
  const accessPolicy = String(batch.access_policy || (batch.is_free && pricePaise === 0 ? 'free' : (pricePaise > 0 ? 'paid' : 'passcode'))).toLowerCase();
  const isPaidBatch = pricePaise > 0 || accessPolicy === 'paid';

  if (enrollment) {
    const enrStatus = String(enrollment.status || '').trim().toLowerCase();
    if (!ACTIVE_ENROLLMENT_STATUSES.has(enrStatus)) {
      return { allowed: false, reason: 'ENROLLMENT_SUSPENDED_OR_REVOKED' };
    }
    if (enrollment.expires_at) {
      const expMs = new Date(enrollment.expires_at).getTime();
      if (!Number.isFinite(expMs) || expMs <= nowMs) {
        return { allowed: false, reason: 'ENROLLMENT_EXPIRED' };
      }
    }
    return {
      allowed: true,
      accessSource: enrollment.access_source || 'enrollment'
    };
  }

  // Only truly open free batches (`price_paise === 0 && access_policy === 'free' && is_free === true`) permit open access without pre-enrollment
  if (!isPaidBatch && batch.is_free === true && accessPolicy === 'free') {
    return { allowed: true, accessSource: 'open_free_batch' };
  }

  return {
    allowed: false,
    reason: isPaidBatch ? 'PAYMENT_REQUIRED' : 'ENROLLMENT_REQUIRED'
  };
}

/**
 * Checks whether a batch can be unlocked via join_code self-enrollment.
 * Paid batches (`price_paise > 0` or `access_policy === 'paid'`) STRICTLY forbid join_code bypasses.
 */
export function canEnrollViaJoinCode(batch) {
  if (!batch) return { allowed: false, reason: 'BATCH_NOT_FOUND' };
  if (batch.status && batch.status !== 'active') {
    return { allowed: false, reason: 'BATCH_INACTIVE' };
  }
  const pricePaise = Math.max(0, Math.round(Number(batch.price_paise || 0)));
  const accessPolicy = String(batch.access_policy || (pricePaise > 0 ? 'paid' : 'passcode')).toLowerCase();
  if (pricePaise > 0 || accessPolicy === 'paid') {
    return {
      allowed: false,
      code: 'PAID_BATCH_PASSCODE_BLOCKED',
      reason: 'Paid batches cannot be unlocked via join passcode. Complete checkout or apply a superadmin voucher code.'
    };
  }
  if (accessPolicy === 'invite_only') {
    return {
      allowed: false,
      code: 'INVITE_ONLY_BATCH',
      reason: 'This batch is invite-only and requires administrator enrollment.'
    };
  }
  return { allowed: true };
}

export function isEnrollmentCurrentlyActive(enrollment, nowMs = Date.now()) {
  if (!enrollment) return false;
  const st = String(enrollment.status || '').trim().toLowerCase();
  if (!ACTIVE_ENROLLMENT_STATUSES.has(st)) return false;
  if (enrollment.expires_at) {
    const expMs = new Date(enrollment.expires_at).getTime();
    if (!Number.isFinite(expMs) || expMs <= nowMs) return false;
  }
  return true;
}

export function isTerminalOrderStatus(status) {
  return ['refunded', 'disputed', 'cancelled'].includes(String(status || '').trim().toLowerCase());
}

export function canCancelPendingOrder(status) {
  return ['created', 'pending'].includes(String(status || '').trim().toLowerCase());
}

/**
 * Prevents suspended students or blocked accounts from self-reactivating
 * via join code or free batch enrollment.
 */
export function evaluateEnrollMutationGuard({
  batch,
  existingEnrollment = null,
  student = null,
  isAdmin = false
} = {}) {
  if (!batch) {
    return { allowed: false, status: 404, code: 'BATCH_NOT_FOUND', error: 'Batch not found.' };
  }

  if (!isAdmin) {
    if (student && typeof student === 'object') {
      const stStatus = String(student.status || '').trim().toLowerCase();
      if (
        stStatus === 'disabled' ||
        stStatus === 'suspended' ||
        stStatus === 'banned' ||
        student.is_suspended ||
        student.is_banned
      ) {
        return {
          allowed: false,
          status: 403,
          code: 'STUDENT_ACCOUNT_BLOCKED',
          error: 'Student account is suspended or disabled.'
        };
      }
    }

    const batchStatus = String(batch.status || 'active').trim().toLowerCase();
    if (batchStatus !== 'active') {
      return {
        allowed: false,
        status: 403,
        code: 'BATCH_INACTIVE',
        error: 'This batch is currently archived or inactive.'
      };
    }

    if (existingEnrollment) {
      const enrStatus = String(existingEnrollment.status || '').trim().toLowerCase();
      if (enrStatus === 'suspended' || enrStatus === 'revoked' || enrStatus === 'banned') {
        return {
          allowed: false,
          status: 403,
          code: 'ENROLLMENT_SUSPENDED',
          error: 'Your enrollment in this batch was suspended or revoked. Contact an administrator.'
        };
      }
    }
  }

  return { allowed: true };
}

/**
 * Filters batch catalog rows for non-admin viewers so inactive and private batches
 * are never leaked via public catalog endpoints.
 */
export function filterBatchesForViewer(batches = [], { isAdmin = false } = {}) {
  if (!Array.isArray(batches)) return [];
  if (isAdmin) return batches;
  return batches.filter((b) => {
    if (!b) return false;
    const status = String(b.status || 'active').trim().toLowerCase();
    const visibility = String(b.visibility || 'public').trim().toLowerCase();
    return status === 'active' && visibility !== 'private';
  });
}

/**
 * Prevents unenrolled students from submitting late-entry access requests
 * for private, draft, or paid-batch-restricted exams they do not belong to.
 */
export function canRequestLateExamAccess({
  exam = null,
  hasDirectOrBatchAccess = false,
  hasRestrictions = false
} = {}) {
  if (!exam || !exam.id) {
    return { allowed: false, status: 404, error: 'Exam not found.' };
  }
  if (hasDirectOrBatchAccess) {
    return { allowed: true };
  }
  const examStatus = String(exam.status || '').trim().toLowerCase();
  if (hasRestrictions) {
    return {
      allowed: false,
      status: 403,
      code: 'BATCH_OR_ASSIGNMENT_REQUIRED',
      error: 'Late-entry access requests are restricted to students enrolled in an eligible batch or assigned to this exam.'
    };
  }
  if (examStatus !== 'active' && examStatus !== 'published') {
    return {
      allowed: false,
      status: 403,
      code: 'EXAM_NOT_PUBLISHED',
      error: 'Access requests are not open for unpublished examinations.'
    };
  }
  return { allowed: true };
}

export default {
  SUPPORTED_GATEWAYS,
  ALLOWED_CURRENCIES,
  DEFAULT_WEBHOOK_REPLAY_WINDOW_SEC,
  MIN_GATEWAY_CHARGE_MINOR,
  UNIFORM_VOUCHER_ERROR,
  normalizeVoucherCode,
  hashVoucherCode,
  buildVoucherPreview,
  timingSafeEqualHexOrUtf8,
  sha256Hex,
  generateServerReceiptNumber,
  sanitizePaymentReturnUrl,
  getAvailableGateways,
  calculateServerOrderPricing,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
  verifyCashfreeWebhookSignature,
  verifyStripeWebhookSignature,
  createGatewayOrder,
  fetchGatewayPaymentStatus,
  evaluateBatchAccessState,
  canEnrollViaJoinCode,
  isEnrollmentCurrentlyActive,
  isTerminalOrderStatus,
  canCancelPendingOrder,
  evaluateEnrollMutationGuard,
  filterBatchesForViewer,
  canRequestLateExamAccess
};
