/**
 * AegisCBT — Modular Payment Webhook & Super-Admin Voucher/Ledger Router
 * Extracted from server.js into a dedicated ~430-line module handling:
 *   - Fail-closed raw-bytes payment webhook handlers (Razorpay, Cashfree, Stripe)
 *   - Super-Admin hashed voucher creation/listing/toggling (with per_student_limit)
 *   - Super-Admin payment ledger listing & revocation
 */

import express from 'express';
import { createModularRouterLimiter } from '../../../middleware/rateLimiters.js';
import { BoundedMap, withDistributedLock } from '../../../services/distributedStore.js';
import {
  SUPPORTED_GATEWAYS,
  normalizeVoucherCode,
  hashVoucherCode,
  buildVoucherPreview,
  sha256Hex,
  parseDecimalCurrencyToMinorUnits,
  RAZORPAY_WEBHOOK_REPLAY_WINDOW_SEC,
  verifyRazorpayWebhookSignature,
  verifyCashfreeWebhookSignature,
  verifyStripeWebhookSignature,
  fetchGatewayPaymentStatus,
  canCancelPendingOrder
} from '../../../services/paymentService.js';
import { isMissingPaymentSchemaError } from '../services/paymentFlowService.js';
import { redactWebhookPayload, redactWebhookHeaders } from '../../../services/paymentTelemetryService.js';

const webhookInvalidSampleMap = new BoundedMap(20_000);
const WEBHOOK_INVALID_PERSIST_WINDOW_MS = 60_000;

function shouldPersistInvalidWebhookSample(gw, clientIp, outcome) {
  const key = `${String(gw || 'unknown')}:${String(outcome || 'err')}:${String(clientIp || 'unknown')}`;
  const now = Date.now();
  const lastAt = webhookInvalidSampleMap.get(key) || 0;
  if (now - lastAt < WEBHOOK_INVALID_PERSIST_WINDOW_MS) {
    return false;
  }
  webhookInvalidSampleMap.set(key, now);
  return true;
}

export function createPaymentWebhookAdminRoutes(deps) {
  const {
    supabaseAdmin,
    verifyAdminJWT,
    requireSuperAdmin,
    requireStepUp2FA,
    requireAuditReason,
    extractRealClientIp,
    pushSecurityEvent,
    auditLogQueue,
    paymentSecurityTelemetry,
    telemetryStore,
    paymentFlow
  } = deps;

  const {
    UUID_RE,
    releaseVoucherSlot,
    finalizeVerifiedPaymentOrder,
    revokeEnrollmentForOrder
  } = paymentFlow;

  const router = express.Router();
  router.use(createModularRouterLimiter('payment_webhook_admin_router'));
  const stepUp2FaMiddleware = typeof requireStepUp2FA === 'function'
    ? requireStepUp2FA
    : (_req, res) => res.status(503).json({ error: 'Step-up 2FA middleware not configured.' });
  const auditReasonMiddleware = typeof requireAuditReason === 'function'
    ? requireAuditReason
    : (_req, res) => res.status(503).json({ error: 'Audit reason middleware not configured.' });

  function getClientIp(req) {
    return (req?.realIp || extractRealClientIp(req) || '127.0.0.1').trim();
  }

  async function persistWebhookDelivery({
    startedAtMs,
    ledgerEventId = null,
    orderId = null,
    receiptNo = null,
    gateway,
    gatewayEventId = null,
    eventType = null,
    deliveryOutcome,
    isDuplicateReplay = false,
    httpStatus,
    signatureValid,
    amountPaise = null,
    currency = null,
    rawPayloadSha256,
    rawPayloadRedacted = null,
    headersRedacted = {},
    sourceIp = null,
    errorReason = null
  }) {
    const processingMs = Math.max(0, Date.now() - startedAtMs);
    if (telemetryStore) {
      telemetryStore.recordWebhookDelivery({
        ledger_event_id: ledgerEventId,
        order_id: orderId,
        receipt_no: receiptNo,
        gateway,
        gateway_event_id: gatewayEventId,
        event_type: eventType,
        delivery_outcome: deliveryOutcome,
        is_duplicate_replay: isDuplicateReplay,
        http_status: httpStatus,
        signature_valid: signatureValid,
        amount_paise: amountPaise,
        currency,
        raw_payload_sha256: rawPayloadSha256,
        raw_payload_redacted: rawPayloadRedacted,
        headers_redacted: headersRedacted,
        source_ip: sourceIp,
        error_reason: errorReason,
        processing_ms: processingMs
      });
    }
    if (supabaseAdmin && !supabaseAdmin.isStub) {
      try {
        const { error: deliveryErr } = await supabaseAdmin
          .from('payment_webhook_deliveries')
          .insert([{
            ledger_event_id: ledgerEventId,
            order_id: orderId,
            gateway,
            gateway_event_id: gatewayEventId,
            event_type: eventType,
            delivery_outcome: deliveryOutcome,
            is_duplicate_replay: isDuplicateReplay,
            http_status: httpStatus,
            signature_valid: signatureValid,
            amount_paise: amountPaise,
            currency,
            raw_payload_sha256: rawPayloadSha256,
            raw_payload_redacted: rawPayloadRedacted,
            headers_redacted: headersRedacted,
            source_ip: sourceIp,
            error_reason: errorReason,
            processing_ms: processingMs
          }]);
        if (deliveryErr) {
          console.warn('[PaymentWebhook] Delivery audit insert failed:', deliveryErr.message);
        }
      } catch (err) {
        console.warn('[PaymentWebhook] Delivery audit insert exception:', err?.message || err);
      }
    }
  }

  // 1. POST /api/payments/webhooks/:gateway & /api/razorpay/webhook — Fail-closed Raw-Bytes Webhook Handler
  router.post(['/payments/webhooks/:gateway', '/razorpay/webhook'], async (req, res) => {
    const startedAtMs = Date.now();
    const clientIp = getClientIp(req);
    const headersRedacted = redactWebhookHeaders(req.headers);
    const gw = String(req.params.gateway || 'razorpay').trim().toLowerCase();
    if (!SUPPORTED_GATEWAYS.includes(gw)) {
      return res.status(400).json({ error: 'Unsupported payment webhook gateway.' });
    }

    const rawBuf = Buffer.isBuffer(req.rawBodyBuffer)
      ? req.rawBodyBuffer
      : (Buffer.isBuffer(req.body) ? req.body : null);

    if (!rawBuf || rawBuf.length === 0) {
      await persistWebhookDelivery({
        startedAtMs,
        gateway: gw,
        deliveryOutcome: 'malformed_json',
        httpStatus: 400,
        signatureValid: false,
        rawPayloadSha256: sha256Hex(''),
        rawPayloadRedacted: { error: 'Empty body buffer' },
        headersRedacted,
        sourceIp: clientIp,
        errorReason: 'Raw request body buffer missing'
      });
      return res.status(400).json({ error: 'Raw request body buffer is required for webhook signature verification.' });
    }

    const rawHash = sha256Hex(rawBuf);
    let bestEffortPayload = null;
    try {
      bestEffortPayload = redactWebhookPayload(JSON.parse(rawBuf.toString('utf8')));
    } catch (_) {
      bestEffortPayload = { rawPreview: rawBuf.toString('utf8').slice(0, 500) };
    }

    let signatureValid = false;
    if (gw === 'razorpay') {
      const secret = String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
      const sig = req.headers['x-razorpay-signature'];
      signatureValid = verifyRazorpayWebhookSignature({
        rawBodyBuffer: rawBuf,
        signatureHeader: sig,
        webhookSecret: secret,
        maxDriftSeconds: RAZORPAY_WEBHOOK_REPLAY_WINDOW_SEC,
        requireTimestamp: process.env.NODE_ENV === 'production'
      });
    } else if (gw === 'cashfree') {
      const secret = String(process.env.CASHFREE_WEBHOOK_SECRET || process.env.CASHFREE_SECRET_KEY || '').trim();
      const sig = req.headers['x-webhook-signature'];
      const ts = req.headers['x-webhook-timestamp'];
      signatureValid = verifyCashfreeWebhookSignature({ rawBodyBuffer: rawBuf, timestampHeader: ts, signatureHeader: sig, webhookSecret: secret });
    } else if (gw === 'stripe') {
      const secret = String(process.env.STRIPE_WEBHOOK_SECRET || '').trim();
      const sig = req.headers['stripe-signature'];
      signatureValid = verifyStripeWebhookSignature({ rawBodyBuffer: rawBuf, signatureHeader: sig, webhookSecret: secret });
    }

    if (!signatureValid) {
      paymentSecurityTelemetry.webhookSignaturesBlocked += 1;
      if (shouldPersistInvalidWebhookSample(gw, clientIp, 'signature_failed')) {
        persistWebhookDelivery({
          startedAtMs,
          gateway: gw,
          gatewayEventId: req.headers['x-razorpay-event-id'] ? String(req.headers['x-razorpay-event-id']) : null,
          eventType: bestEffortPayload?.event || bestEffortPayload?.type || 'signature_rejected',
          deliveryOutcome: 'signature_failed',
          httpStatus: 401,
          signatureValid: false,
          rawPayloadSha256: rawHash,
          rawPayloadRedacted: bestEffortPayload,
          headersRedacted,
          sourceIp: clientIp,
          errorReason: 'Invalid or expired HMAC webhook signature (sampled 1/60s per IP)'
        }).catch(() => {});
        pushSecurityEvent({
          severity: 'critical',
          alert_type: 'PAYMENT_WEBHOOK_SIGNATURE_FAILED',
          attack_category: 'PAYMENT_TAMPER',
          description: `Rejected forged/replayed ${gw} webhook from ${clientIp}`,
          ip_address: clientIp,
          endpoint: req.originalUrl || `/api/payments/webhooks/${gw}`,
          _soarHandled: true
        });
        Promise.resolve(auditLogQueue.enqueue({
          eventType: 'PAYMENT_WEBHOOK_SIGNATURE_FAILED',
          description: `Rejected invalid ${gw} webhook signature from ${clientIp} (sampled)`,
          userId: null,
          ip: clientIp,
          userAgent: req.headers['user-agent'] || 'Webhook'
        }, supabaseAdmin)).catch(() => {});
      }
      return res.status(401).json({ error: 'Invalid or expired webhook signature.' });
    }

    let payload = {};
    try {
      payload = JSON.parse(rawBuf.toString('utf8'));
    } catch (_) {
      if (shouldPersistInvalidWebhookSample(gw, clientIp, 'malformed_json')) {
        persistWebhookDelivery({
          startedAtMs,
          gateway: gw,
          deliveryOutcome: 'malformed_json',
          httpStatus: 400,
          signatureValid: true,
          rawPayloadSha256: rawHash,
          rawPayloadRedacted: bestEffortPayload,
          headersRedacted,
          sourceIp: clientIp,
          errorReason: 'Malformed webhook JSON payload'
        }).catch(() => {});
      }
      return res.status(400).json({ error: 'Malformed webhook JSON payload.' });
    }

    const redactedPayload = redactWebhookPayload(payload);
    let gatewayEventId = '';
    let eventType = '';
    let gatewayOrderId = '';
    let gatewayPaymentId = '';
    let amountPaise = null;
    let currency = null;

    let stripePaymentStatus = '';
    if (gw === 'razorpay') {
      eventType = String(payload.event || '').toLowerCase();
      const payEntity = payload.payload?.payment?.entity || payload.payload?.refund?.entity || payload.payload?.dispute?.entity || {};
      gatewayPaymentId = payEntity.payment_id || payEntity.id || '';
      gatewayOrderId = payEntity.order_id || payload.payload?.order?.entity?.id || '';
      // Derive Razorpay idempotency key deterministically from HMAC-signed payload fields/hash,
      // never from the unsigned X-Razorpay-Event-Id header.
      gatewayEventId = `${eventType}:${gatewayPaymentId || gatewayOrderId || 'none'}:${rawHash.slice(0, 24)}`;
      if (payEntity.amount != null) amountPaise = Number(payEntity.amount);
      if (payEntity.currency) currency = String(payEntity.currency).toUpperCase();
    } else if (gw === 'cashfree') {
      eventType = String(payload.type || '').toUpperCase();
      const orderObj = payload.data?.order || {};
      const payObj = payload.data?.payment || {};
      const refundObj = payload.data?.refund || {};
      gatewayOrderId = String(orderObj.order_id || refundObj.order_id || '');
      gatewayPaymentId = String(payObj.cf_payment_id || refundObj.cf_payment_id || orderObj.cf_order_id || '');
      gatewayEventId = String(payload.event_time ? `${eventType}:${gatewayOrderId}:${payload.event_time}` : `${eventType}:${rawHash.slice(0, 16)}`);
      if (orderObj.order_amount != null) amountPaise = parseDecimalCurrencyToMinorUnits(orderObj.order_amount);
      else if (refundObj.refund_amount != null) amountPaise = parseDecimalCurrencyToMinorUnits(refundObj.refund_amount);
      if (orderObj.order_currency) currency = String(orderObj.order_currency).toUpperCase();
      else if (refundObj.refund_currency) currency = String(refundObj.refund_currency).toUpperCase();
    } else if (gw === 'stripe') {
      eventType = String(payload.type || '').toLowerCase();
      const obj = payload.data?.object || {};
      stripePaymentStatus = String(obj.payment_status || '').toLowerCase();
      gatewayOrderId = String(obj.object === 'checkout.session' ? obj.id : (obj.metadata?.checkout_session_id || ''));
      gatewayPaymentId = String(obj.payment_intent || obj.id || '');
      gatewayEventId = String(payload.id || `${eventType}:${rawHash.slice(0, 16)}`);
      if (obj.amount_total != null) amountPaise = Number(obj.amount_total);
      else if (obj.amount != null) amountPaise = Number(obj.amount);
      if (obj.currency) currency = String(obj.currency).toUpperCase();
    }

    let order = null;
    if (gatewayOrderId) {
      const { data } = await supabaseAdmin
        .from('batch_payment_orders')
        .select('*')
        .eq('gateway_order_id', gatewayOrderId)
        .maybeSingle();
      order = data || null;
    }
    if (!order && gatewayPaymentId) {
      const { data } = await supabaseAdmin
        .from('batch_payment_orders')
        .select('*')
        .eq('gateway_payment_id', gatewayPaymentId)
        .maybeSingle();
      order = data || null;
    }

    const isStripePaidSessionCompleted =
      eventType === 'checkout.session.completed' &&
      (gw !== 'stripe' || stripePaymentStatus === 'paid');
    const isCaptureEvent =
      eventType === 'payment.captured' ||
      eventType === 'order.paid' ||
      eventType === 'PAYMENT_SUCCESS_WEBHOOK' ||
      eventType === 'checkout.session.async_payment_succeeded' ||
      isStripePaidSessionCompleted;
    const normalizedEventLower = String(eventType || '').toLowerCase();
    const FAIL_ONLY_EVENTS = new Set([
      'payment.failed',
      'payment_failed_webhook',
      'payment_user_dropped_webhook',
      'payment_intent.payment_failed',
      'checkout.session.expired',
      'checkout.session.async_payment_failed'
    ]);
    const isFailOnly = FAIL_ONLY_EVENTS.has(normalizedEventLower);
    const isRevokeEvent =
      normalizedEventLower.includes('refund') ||
      normalizedEventLower.includes('dispute') ||
      normalizedEventLower.includes('chargeback') ||
      isFailOnly;
    const revokeTargetStatus = isFailOnly
      ? 'failed'
      : (normalizedEventLower.includes('dispute') || normalizedEventLower.includes('chargeback') ? 'disputed' : 'refunded');

    const cleanAmount = Number.isFinite(amountPaise) ? amountPaise : null;
    const ledgerMetadata = {
      source_ip: clientIp,
      headers_redacted: headersRedacted,
      raw_payload_redacted: redactedPayload,
      processing_ms: Math.max(0, Date.now() - startedAtMs)
    };

    let { data: ledgerRow, error: ledgerErr } = await supabaseAdmin
      .from('payment_ledger_events')
      .insert([{
        order_id: order?.id || null,
        gateway: gw,
        gateway_event_id: gatewayEventId,
        event_type: eventType || 'unknown',
        amount_paise: cleanAmount,
        currency,
        signature_valid: true,
        raw_payload_sha256: rawHash,
        metadata: ledgerMetadata
      }])
      .select('id')
      .maybeSingle();

    if (ledgerErr && String(ledgerErr.code) === '23505') {
      paymentSecurityTelemetry.webhookDuplicatesBlocked = (paymentSecurityTelemetry.webhookDuplicatesBlocked || 0) + 1;
      try {
        await supabaseAdmin.rpc('increment_payment_ledger_replay', {
          p_gateway: gw,
          p_gateway_event_id: gatewayEventId
        });
      } catch (_) {}
      const { data: existingLedgerRow, error: existingLedgerReadError } = await supabaseAdmin
        .from('payment_ledger_events')
        .select('id, order_id, event_type, raw_payload_sha256')
        .eq('gateway', gw)
        .eq('gateway_event_id', gatewayEventId)
        .maybeSingle();

      if (existingLedgerReadError || !existingLedgerRow) {
        return res.status(503).json({ error: 'Payment ledger temporarily unavailable; retry webhook.' });
      }

      const sameIdempotentEvent =
        (existingLedgerRow.order_id || null) === (order?.id || null) &&
        String(existingLedgerRow.event_type || '') === String(eventType || 'unknown') &&
        String(existingLedgerRow.raw_payload_sha256 || '') === rawHash;
      const orderStatus = String(order?.status || '').toLowerCase();
      const canRecoverIncompleteTransition = Boolean(order) && sameIdempotentEvent && (
        (isCaptureEvent && ['created', 'pending', 'verified'].includes(orderStatus)) ||
        (isRevokeEvent && (
          ['created', 'pending', 'verified'].includes(orderStatus) ||
          orderStatus === revokeTargetStatus
        ))
      );

      if (canRecoverIncompleteTransition) {
        // The same signed event can safely retry its idempotent database CAS after
        // a transient failure between the ledger insert and order/enrollment writes.
        ledgerRow = existingLedgerRow;
        ledgerErr = null;
      } else {
      if (telemetryStore) {
        telemetryStore.recordIdempotencyReplay({
          scope: 'webhook',
          gateway: gw,
          idempotencyKey: gatewayEventId,
          orderId: order?.id || null,
          receiptNo: order?.receipt_no || null,
          sourceIp: clientIp,
          reason: `Duplicate webhook delivery rejected by payment_ledger_events unique index (${gw}:${gatewayEventId})`
        });
      }
      await persistWebhookDelivery({
        startedAtMs,
        orderId: order?.id || null,
        receiptNo: order?.receipt_no || null,
        gateway: gw,
        gatewayEventId,
        eventType: eventType || 'unknown',
        deliveryOutcome: 'duplicate_replay',
        isDuplicateReplay: true,
        httpStatus: 200,
        signatureValid: true,
        amountPaise: cleanAmount,
        currency,
        rawPayloadSha256: rawHash,
        rawPayloadRedacted: redactedPayload,
        headersRedacted,
        sourceIp: clientIp,
        errorReason: sameIdempotentEvent
          ? 'Duplicate webhook event already settled/logged in payment_ledger_events'
          : 'Webhook event ID was reused with different order or payload data'
      });
      return res.status(200).json({ received: true, duplicate: true });
      }
    } else if (ledgerErr) {
      console.error('[Payment Webhook] Failed to write payment_ledger_events:', ledgerErr.message);
      await persistWebhookDelivery({
        startedAtMs,
        orderId: order?.id || null,
        receiptNo: order?.receipt_no || null,
        gateway: gw,
        gatewayEventId,
        eventType: eventType || 'unknown',
        deliveryOutcome: 'ledger_error',
        httpStatus: 503,
        signatureValid: true,
        amountPaise: cleanAmount,
        currency,
        rawPayloadSha256: rawHash,
        rawPayloadRedacted: redactedPayload,
        headersRedacted,
        sourceIp: clientIp,
        errorReason: 'Payment ledger persistence failed'
      });
      return res.status(503).json({ error: 'Payment ledger temporarily unavailable; retry webhook.' });
    }

    paymentSecurityTelemetry.webhooksVerified += 1;

    if (!order) {
      await persistWebhookDelivery({
        startedAtMs,
        ledgerEventId: ledgerRow?.id || null,
        gateway: gw,
        gatewayEventId,
        eventType: eventType || 'unknown',
        deliveryOutcome: 'unmatched_order',
        httpStatus: 200,
        signatureValid: true,
        amountPaise: cleanAmount,
        currency,
        rawPayloadSha256: rawHash,
        rawPayloadRedacted: redactedPayload,
        headersRedacted,
        sourceIp: clientIp,
        errorReason: 'Valid signature, but no matching batch_payment_orders row found'
      });
      return res.status(200).json({ received: true, matched: false });
    }

    const processLockedOrderWebhook = async () => {
      const { data: lockedOrder } = await supabaseAdmin
        .from('batch_payment_orders')
        .select('*')
        .eq('id', order.id)
        .maybeSingle();
      if (lockedOrder) {
        order = lockedOrder;
      }

    if (isRevokeEvent) {
      if (isFailOnly && order.status === 'verified') {
        await persistWebhookDelivery({
          startedAtMs,
          ledgerEventId: ledgerRow?.id || null,
          orderId: order.id,
          receiptNo: order.receipt_no,
          gateway: gw,
          gatewayEventId,
          eventType: eventType || 'unknown',
          deliveryOutcome: 'ignored',
          httpStatus: 200,
          signatureValid: true,
          amountPaise: cleanAmount,
          currency,
          rawPayloadSha256: rawHash,
          rawPayloadRedacted: redactedPayload,
          headersRedacted,
          sourceIp: clientIp,
          errorReason: 'Ignored failure webhook because order is already verified'
        });
        return res.status(200).json({ received: true, action: 'ignored_already_verified' });
      }
      if (isFailOnly && canCancelPendingOrder(order.status)) {
        if (order.voucher_id) {
          const released = await releaseVoucherSlot({ voucherId: order.voucher_id, orderId: order.id });
          if (released?.ok === false) {
            return res.status(503).json({ error: 'Voucher reservation release failed; retry webhook.' });
          }
        }
        const { data: failedOrder, error: failedOrderError } = await supabaseAdmin
          .from('batch_payment_orders')
          .update({
            status: 'failed',
            failure_reason: `Gateway webhook event: ${eventType}`,
            updated_at: new Date().toISOString()
          })
          .eq('id', order.id)
          .in('status', ['created', 'pending'])
          .select('id, status')
          .maybeSingle();
        if (failedOrderError || !failedOrder) {
          const { data: currentOrder } = await supabaseAdmin
            .from('batch_payment_orders')
            .select('status')
            .eq('id', order.id)
            .maybeSingle();
          if (currentOrder?.status !== 'failed') {
            await persistWebhookDelivery({
              startedAtMs,
              ledgerEventId: ledgerRow?.id || null,
              orderId: order.id,
              receiptNo: order.receipt_no,
              gateway: gw,
              gatewayEventId,
              eventType: eventType || 'unknown',
              deliveryOutcome: 'error',
              httpStatus: 503,
              signatureValid: true,
              amountPaise: cleanAmount,
              currency,
              rawPayloadSha256: rawHash,
              rawPayloadRedacted: redactedPayload,
              headersRedacted,
              sourceIp: clientIp,
              errorReason: failedOrderError?.message || 'Payment order status changed before failure transition'
            });
            return res.status(503).json({ error: 'Payment failure transition failed; retry webhook.' });
          }
        }
        await persistWebhookDelivery({
          startedAtMs,
          ledgerEventId: ledgerRow?.id || null,
          orderId: order.id,
          receiptNo: order.receipt_no,
          gateway: gw,
          gatewayEventId,
          eventType: eventType || 'unknown',
          deliveryOutcome: 'failed_order',
          httpStatus: 200,
          signatureValid: true,
          amountPaise: cleanAmount,
          currency,
          rawPayloadSha256: rawHash,
          rawPayloadRedacted: redactedPayload,
          headersRedacted,
          sourceIp: clientIp
        });
        return res.status(200).json({ received: true, action: 'failed_voucher_released', status: 'failed' });
      }

      const statusTarget = normalizedEventLower.includes('dispute') || normalizedEventLower.includes('chargeback')
        ? 'disputed'
        : (normalizedEventLower.includes('fail') ? 'failed' : 'refunded');
      const revocation = await revokeEnrollmentForOrder({
        order,
        newOrderStatus: statusTarget,
        reason: `Gateway webhook event: ${eventType}`,
        actorIp: clientIp,
        userAgent: req.headers['user-agent'] || 'Webhook'
      });
      if (!revocation?.ok) {
        await persistWebhookDelivery({
          startedAtMs,
          ledgerEventId: ledgerRow?.id || null,
          orderId: order.id,
          receiptNo: order.receipt_no,
          gateway: gw,
          gatewayEventId,
          eventType: eventType || 'unknown',
          deliveryOutcome: 'error',
          httpStatus: 503,
          signatureValid: true,
          amountPaise: cleanAmount,
          currency,
          rawPayloadSha256: rawHash,
          rawPayloadRedacted: redactedPayload,
          headersRedacted,
          sourceIp: clientIp,
          errorReason: revocation.error || 'Payment revocation transition failed'
        });
        return res.status(503).json({ error: 'Payment access update failed; retry webhook.' });
      }
      await persistWebhookDelivery({
        startedAtMs,
        ledgerEventId: ledgerRow?.id || null,
        orderId: order.id,
        receiptNo: order.receipt_no,
        gateway: gw,
        gatewayEventId,
        eventType: eventType || 'unknown',
        deliveryOutcome: 'revoked',
        httpStatus: 200,
        signatureValid: true,
        amountPaise: cleanAmount,
        currency,
        rawPayloadSha256: rawHash,
        rawPayloadRedacted: redactedPayload,
        headersRedacted,
        sourceIp: clientIp
      });
      return res.status(200).json({ received: true, action: 'revoked', status: statusTarget });
    }

    if (gw === 'stripe' && eventType === 'checkout.session.completed' && stripePaymentStatus !== 'paid') {
      await persistWebhookDelivery({
        startedAtMs,
        ledgerEventId: ledgerRow?.id || null,
        orderId: order.id,
        receiptNo: order.receipt_no,
        gateway: gw,
        gatewayEventId,
        eventType,
        deliveryOutcome: 'ignored',
        httpStatus: 200,
        signatureValid: true,
        amountPaise: cleanAmount,
        currency,
        rawPayloadSha256: rawHash,
        rawPayloadRedacted: redactedPayload,
        headersRedacted,
        sourceIp: clientIp,
        errorReason: `Stripe checkout.session.completed deferred because payment_status=${stripePaymentStatus || 'unpaid'}`
      });
      return res.status(200).json({ received: true, action: 'awaiting_async_payment', status: 'pending' });
    }

    if (isCaptureEvent) {
      // Fail-closed: if amount or currency is missing in webhook payload, require S2S confirmation
      const webhookHasCompleteAmounts =
        amountPaise !== null &&
        Number.isFinite(amountPaise) &&
        Boolean(currency);

      if (webhookHasCompleteAmounts) {
        if (
          Number(amountPaise) !== Number(order.total_paise) ||
          String(currency).toUpperCase() !== String(order.currency).toUpperCase()
        ) {
          paymentSecurityTelemetry.clientTamperBlocked += 1;
          await persistWebhookDelivery({
            startedAtMs,
            ledgerEventId: ledgerRow?.id || null,
            orderId: order.id,
            receiptNo: order.receipt_no,
            gateway: gw,
            gatewayEventId,
            eventType: eventType || 'unknown',
            deliveryOutcome: 'amount_mismatch',
            httpStatus: 400,
            signatureValid: true,
            amountPaise: cleanAmount,
            currency,
            rawPayloadSha256: rawHash,
            rawPayloadRedacted: redactedPayload,
            headersRedacted,
            sourceIp: clientIp,
            errorReason: `Expected ${order.total_paise} ${order.currency}, got ${amountPaise} ${currency}`
          });
          pushSecurityEvent({
            severity: 'critical',
            alert_type: 'PAYMENT_WEBHOOK_AMOUNT_MISMATCH',
            attack_category: 'PAYMENT_TAMPER',
            description: `Webhook amount/currency mismatch on order ${order.receipt_no}: got ${amountPaise} ${currency}, expected ${order.total_paise} ${order.currency}`,
            ip_address: clientIp,
            endpoint: req.originalUrl,
            _soarHandled: true
          });
          return res.status(400).json({ error: 'Order amount/currency mismatch.' });
        }
      } else {
        const s2s = await fetchGatewayPaymentStatus({
          gateway: gw,
          gatewayOrderId: order.gateway_order_id,
          gatewayPaymentId: gatewayPaymentId || null,
          expectedAmountPaise: order.total_paise,
          expectedCurrency: order.currency,
          expectedStudentId: order.student_id,
          expectedReceiptNo: order.receipt_no
        });
        if (!s2s.ok || !s2s.verified) {
          await persistWebhookDelivery({
            startedAtMs,
            ledgerEventId: ledgerRow?.id || null,
            orderId: order.id,
            receiptNo: order.receipt_no,
            gateway: gw,
            gatewayEventId,
            eventType: eventType || 'unknown',
            deliveryOutcome: 'amount_mismatch',
            httpStatus: 400,
            signatureValid: true,
            amountPaise: cleanAmount,
            currency,
            rawPayloadSha256: rawHash,
            rawPayloadRedacted: redactedPayload,
            headersRedacted,
            sourceIp: clientIp,
            errorReason: s2s.error || 'S2S fallback did not confirm capture'
          });
          return res.status(400).json({ error: s2s.error || 'Webhook lacked verified amount/currency and S2S check did not confirm capture.' });
        }
        gatewayPaymentId = s2s.gatewayPaymentId || gatewayPaymentId;
      }

      const finalized = await finalizeVerifiedPaymentOrder({
        order,
        gatewayPaymentId,
        verificationMethod: `webhook_${gw}`,
        accessSource: 'payment',
        actorIp: clientIp,
        userAgent: req.headers['user-agent'] || 'Webhook'
      });
      if (!finalized?.ok) {
        await persistWebhookDelivery({
          startedAtMs,
          ledgerEventId: ledgerRow?.id || null,
          orderId: order.id,
          receiptNo: order.receipt_no,
          gateway: gw,
          gatewayEventId,
          eventType: eventType || 'unknown',
          deliveryOutcome: 'error',
          httpStatus: 503,
          signatureValid: true,
          amountPaise: cleanAmount,
          currency,
          rawPayloadSha256: rawHash,
          rawPayloadRedacted: redactedPayload,
          headersRedacted,
          sourceIp: clientIp,
          errorReason: finalized.error || 'Verified payment finalization failed'
        });
        return res.status(503).json({ error: 'Payment was verified but access activation failed; retry webhook.' });
      }
      await persistWebhookDelivery({
        startedAtMs,
        ledgerEventId: ledgerRow?.id || null,
        orderId: order.id,
        receiptNo: order.receipt_no,
        gateway: gw,
        gatewayEventId,
        eventType: eventType || 'unknown',
        deliveryOutcome: 'verified',
        httpStatus: 200,
        signatureValid: true,
        amountPaise: cleanAmount ?? order.total_paise,
        currency: currency || order.currency,
        rawPayloadSha256: rawHash,
        rawPayloadRedacted: redactedPayload,
        headersRedacted,
        sourceIp: clientIp
      });
      return res.status(200).json({ received: true, action: 'verified' });
    }

    await persistWebhookDelivery({
      startedAtMs,
      ledgerEventId: ledgerRow?.id || null,
      orderId: order.id,
      receiptNo: order.receipt_no,
      gateway: gw,
      gatewayEventId,
      eventType: eventType || 'unknown',
      deliveryOutcome: 'processed',
      httpStatus: 200,
      signatureValid: true,
      amountPaise: cleanAmount,
      currency,
      rawPayloadSha256: rawHash,
      rawPayloadRedacted: redactedPayload,
      headersRedacted,
      sourceIp: clientIp
    });
    return res.status(200).json({ received: true, action: 'logged' });
    };

    try {
      return await withDistributedLock(`payment:order:${order.id}`, processLockedOrderWebhook, {
        ttlSeconds: 20,
        waitTimeoutMs: 5000,
        failOpenOnRedisError: process.env.NODE_ENV !== 'production'
      });
    } catch (lockErr) {
      if (lockErr?.status === 503 || lockErr?.status === 409) {
        return res.status(503).json({ error: 'Concurrent order processing in progress; retry webhook.' });
      }
      throw lockErr;
    }
  });

  // 2. Super-Admin Voucher Governance APIs
  router.get('/admin/vouchers', verifyAdminJWT, requireSuperAdmin, async (req, res) => {
    try {
      let { data, error } = await supabaseAdmin
        .from('batch_vouchers')
        .select('id, code_preview, description, batch_id, discount_type, discount_value, max_uses, used_count, per_student_limit, min_order_paise, expires_at, is_active, created_at')
        .order('created_at', { ascending: false })
        .limit(200);

      if (error && isMissingPaymentSchemaError(error)) {
        const fallback = await supabaseAdmin
          .from('batch_vouchers')
          .select('id, code_preview, description, batch_id, discount_type, discount_value, max_uses, used_count, min_order_paise, expires_at, is_active, created_at')
          .order('created_at', { ascending: false })
          .limit(200);
        data = fallback.data;
        error = fallback.error;
      }

      if (error) {
        if (isMissingPaymentSchemaError(error)) {
          return res.status(200).json({ success: true, vouchers: [], migrationRequired: true });
        }
        throw error;
      }
      return res.status(200).json({ success: true, vouchers: data || [] });
    } catch (err) {
      console.error('[List Vouchers Error]:', err.message);
      return res.status(500).json({ error: 'Failed to list vouchers.' });
    }
  });

  router.post('/admin/vouchers', verifyAdminJWT, requireSuperAdmin, stepUp2FaMiddleware, auditReasonMiddleware, async (req, res) => {
    try {
      const {
        code,
        description,
        batch_id,
        discount_type,
        discount_value,
        max_uses,
        per_student_limit,
        min_order_paise,
        expires_at
      } = req.body || {};

      const normalizedCode = normalizeVoucherCode(code);
      const codeHash = hashVoucherCode(normalizedCode);
      if (!codeHash) {
        return res.status(400).json({ error: 'Voucher code must be 4–48 alphanumeric characters.' });
      }

      const dtype = String(discount_type || '').toLowerCase();
      if (!['percent', 'flat_paise', 'full_waiver'].includes(dtype)) {
        return res.status(400).json({ error: 'discount_type must be percent, flat_paise, or full_waiver.' });
      }

      const rawDiscountVal = Number(discount_value ?? 0);
      if (!Number.isFinite(rawDiscountVal)) {
        return res.status(400).json({ error: 'discount_value must be a finite number.' });
      }
      let dval = Math.max(0, Math.round(rawDiscountVal));
      if (dtype === 'percent' && (dval < 1 || dval > 100)) {
        return res.status(400).json({ error: 'Percentage discount must be between 1 and 100.' });
      }
      if (dtype === 'flat_paise' && dval < 100) {
        return res.status(400).json({ error: 'Flat discount must be at least 100 minor units (e.g. ₹1).' });
      }
      if (dtype === 'full_waiver') dval = 100;

      const rawMaxUses = max_uses !== undefined && max_uses !== null && max_uses !== '' ? Number(max_uses) : 1;
      const rawPerStudentLimit = per_student_limit !== undefined && per_student_limit !== null && per_student_limit !== '' ? Number(per_student_limit) : 1;
      const rawMinOrder = min_order_paise !== undefined && min_order_paise !== null && min_order_paise !== '' ? Number(min_order_paise) : 0;
      if (!Number.isFinite(rawMaxUses) || !Number.isFinite(rawPerStudentLimit) || !Number.isFinite(rawMinOrder)) {
        return res.status(400).json({ error: 'Voucher numeric limits must be finite numbers.' });
      }
      const cleanMaxUses = Math.max(1, Math.min(100000, Math.round(rawMaxUses)));
      const cleanPerStudentLimit = Math.max(1, Math.min(100, Math.round(rawPerStudentLimit)));
      const cleanMinOrder = Math.max(0, Math.round(rawMinOrder));

      let parsedExpiresIso = null;
      if (expires_at) {
        const parsedDate = new Date(expires_at);
        if (Number.isNaN(parsedDate.getTime())) {
          return res.status(400).json({ error: 'Invalid expires_at timestamp format.' });
        }
        parsedExpiresIso = parsedDate.toISOString();
      }

      const cleanVoucherBatchId = (batch_id !== undefined && batch_id !== null) ? String(batch_id).trim() : '';
      if (cleanVoucherBatchId && !UUID_RE.test(cleanVoucherBatchId)) {
        return res.status(400).json({ error: 'Invalid batch_id UUID format.' });
      }

      const basePayload = {
        code_hash: codeHash,
        code_preview: buildVoucherPreview(normalizedCode),
        description: description ? String(description).slice(0, 200) : null,
        batch_id: cleanVoucherBatchId || null,
        discount_type: dtype,
        discount_value: dval,
        max_uses: cleanMaxUses,
        per_student_limit: cleanPerStudentLimit,
        min_order_paise: cleanMinOrder,
        expires_at: parsedExpiresIso,
        is_active: true,
        created_by: req.user?.id && UUID_RE.test(String(req.user.id)) ? req.user.id : null
      };

      let { data, error } = await supabaseAdmin
        .from('batch_vouchers')
        .insert([basePayload])
        .select('id, code_preview, description, batch_id, discount_type, discount_value, max_uses, used_count, per_student_limit, min_order_paise, expires_at, is_active, created_at')
        .single();

      if (error && isMissingPaymentSchemaError(error)) {
        const { per_student_limit: _ignored, ...legacyPayload } = basePayload;
        const legacyRes = await supabaseAdmin
          .from('batch_vouchers')
          .insert([legacyPayload])
          .select('id, code_preview, description, batch_id, discount_type, discount_value, max_uses, used_count, min_order_paise, expires_at, is_active, created_at')
          .single();
        data = legacyRes.data;
        error = legacyRes.error;
      }

      if (error) {
        if (String(error.code) === '23505') {
          return res.status(409).json({ error: 'A voucher with this code already exists.' });
        }
        throw error;
      }

      auditLogQueue.enqueue({
        eventType: 'VOUCHER_CREATED',
        description: `Admin created voucher ${data.code_preview} (${dtype}=${dval}, maxUses=${cleanMaxUses}, perStudent=${cleanPerStudentLimit})`,
        userId: req.user?.id || null,
        ip: getClientIp(req),
        userAgent: req.headers['user-agent'] || 'Admin'
      }, supabaseAdmin);

      return res.status(201).json({ success: true, voucher: data });
    } catch (err) {
      console.error('[Create Voucher Error]:', err.message);
      return res.status(500).json({ error: 'Failed to create voucher.' });
    }
  });

  router.patch('/admin/vouchers/:id/toggle', verifyAdminJWT, requireSuperAdmin, stepUp2FaMiddleware, auditReasonMiddleware, async (req, res) => {
    try {
      const { id } = req.params;
      if (!UUID_RE.test(String(id || ''))) {
        return res.status(400).json({ error: 'Invalid voucher ID format.' });
      }
      const { data: existing } = await supabaseAdmin
        .from('batch_vouchers')
        .select('id, is_active, code_preview')
        .eq('id', id)
        .maybeSingle();

      if (!existing) return res.status(404).json({ error: 'Voucher not found.' });

      const nextActive = typeof req.body?.is_active === 'boolean' ? req.body.is_active : !existing.is_active;
      const { data, error } = await supabaseAdmin
        .from('batch_vouchers')
        .update({ is_active: nextActive, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select('id, code_preview, is_active')
        .single();

      if (error) throw error;

      auditLogQueue.enqueue({
        eventType: 'VOUCHER_TOGGLED',
        description: `Admin set voucher ${existing.code_preview} active=${nextActive}`,
        userId: req.user?.id || null,
        ip: getClientIp(req),
        userAgent: req.headers['user-agent'] || 'Admin'
      }, supabaseAdmin);

      return res.status(200).json({ success: true, voucher: data });
    } catch (err) {
      console.error('[Toggle Voucher Error]:', err.message);
      return res.status(500).json({ error: 'Failed to toggle voucher.' });
    }
  });

  // 3. Super-Admin Payment Ledger & Manual Revocation APIs
  router.get('/admin/payments/orders', verifyAdminJWT, requireSuperAdmin, async (req, res) => {
    try {
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      const { data, error } = await supabaseAdmin
        .from('batch_payment_orders')
        .select('id, student_id, batch_id, gateway, gateway_order_id, gateway_payment_id, subtotal_paise, discount_paise, tax_paise, total_paise, currency, receipt_no, status, verification_method, failure_reason, student_snapshot, batch_snapshot, verified_at, refunded_at, created_at')
        .order('created_at', { ascending: false })
        .limit(limit);

      if (error) {
        if (isMissingPaymentSchemaError(error)) {
          return res.status(200).json({ success: true, orders: [], migrationRequired: true });
        }
        throw error;
      }

      return res.status(200).json({ success: true, orders: data || [] });
    } catch (err) {
      console.error('[Admin Payment Orders Error]:', err.message);
      return res.status(500).json({ error: 'Failed to fetch payment orders.' });
    }
  });

  router.post('/admin/payments/orders/:orderId/revoke', verifyAdminJWT, requireSuperAdmin, stepUp2FaMiddleware, auditReasonMiddleware, async (req, res) => {
    try {
      const { orderId } = req.params;
      if (!UUID_RE.test(String(orderId || ''))) {
        return res.status(400).json({ error: 'Invalid order ID format.' });
      }
      const reason = String(req.body?.reason || 'Manual administrator revocation / refund').slice(0, 240);
      return await withDistributedLock(`payment:order:${String(orderId).trim()}`, async () => {
        const { data: order, error } = await supabaseAdmin
          .from('batch_payment_orders')
          .select('*')
          .eq('id', orderId)
          .maybeSingle();

        if (error || !order) return res.status(404).json({ error: 'Order not found.' });

        const revoked = await revokeEnrollmentForOrder({
          order,
          newOrderStatus: 'refunded',
          reason,
          actorId: req.user?.id || null,
          actorIp: getClientIp(req),
          userAgent: req.headers['user-agent'] || 'Admin'
        });
        if (!revoked?.ok) {
          return res.status(500).json({ error: revoked?.error || 'Failed to revoke payment access.' });
        }

        return res.status(200).json({ success: true, message: 'Order marked refunded and batch enrollment suspended.' });
      }, { ttlSeconds: 20, waitTimeoutMs: 5000, failOpenOnRedisError: process.env.NODE_ENV !== 'production' });
    } catch (err) {
      if (err?.status === 503 || err?.status === 409) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      console.error('[Admin Revoke Order Error]:', err.message);
      return res.status(500).json({ error: 'Failed to revoke order access.' });
    }
  });

  return router;
}

export default createPaymentWebhookAdminRoutes;
