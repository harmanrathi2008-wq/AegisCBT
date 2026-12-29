/**
 * AegisCBT — Modular Batch Payment & Student Checkout Router
 * Public config/receipt verification & authenticated student checkout/verify
 * endpoints. Webhooks & Super-Admin voucher/ledger management live in
 * `paymentWebhookAdminRoutes.js`.
 */

import express from 'express';
import { createModularRouterLimiter } from '../../../middleware/rateLimiters.js';
import { withDistributedLock } from '../../../services/distributedStore.js';
import {
  UNIFORM_VOUCHER_ERROR,
  sha256Hex,
  generateServerReceiptNumber,
  sanitizePaymentReturnUrl,
  getAvailableGateways,
  calculateServerOrderPricing,
  verifyRazorpayPaymentSignature,
  createGatewayOrder,
  fetchGatewayPaymentStatus,
  isEnrollmentCurrentlyActive,
  isTerminalOrderStatus,
  canCancelPendingOrder
} from '../../../services/paymentService.js';
import { isMissingPaymentSchemaError } from '../services/paymentFlowService.js';

export function createPaymentRoutes(deps) {
  const {
    supabaseAdmin,
    verifyUserJWT,
    checkDualRateLimit,
    extractRealClientIp,
    pushSecurityEvent,
    auditLogQueue,
    isAdminRole,
    isStudentAccountBlocked,
    paymentSecurityTelemetry,
    telemetryStore,
    canonicalFrontendOrigin,
    paymentFlow
  } = deps;

  const {
    UUID_RE,
    resolveStudentRecordForCheckout,
    lookupActiveVoucherByCode,
    getStudentVoucherUsageCount,
    reserveVoucherForStudent,
    releaseVoucherSlot,
    linkVoucherRedemptionOrder,
    ensureActiveBatchEnrollment,
    finalizeVerifiedPaymentOrder,
    revokeEnrollmentForOrder
  } = paymentFlow;

  const router = express.Router();
  router.use(createModularRouterLimiter('payment_router'));

  function collectCandidateStudentUuids(authId, student) {
    return Array.from(new Set(
      [authId, student?.id, student?.user_id]
        .map((v) => String(v || '').trim())
        .filter((v) => v && UUID_RE.test(v))
    ));
  }

  async function isOrderOwnedByCaller(order, callerId, callerEmail) {
    if (!order) return false;
    if (String(order.student_id) === String(callerId)) return true;
    const student = await resolveStudentRecordForCheckout(callerId, callerEmail);
    const candidateIds = collectCandidateStudentUuids(callerId, student);
    return candidateIds.includes(String(order.student_id || '').trim());
  }

  async function serializeCheckoutOp(key, fn) {
    return withDistributedLock(`checkout:${String(key)}`, fn, {
      ttlSeconds: 20,
      waitTimeoutMs: 5000,
      failOpenOnRedisError: process.env.NODE_ENV !== 'production'
    });
  }

  async function serializeOrderLock(orderId, fn) {
    return withDistributedLock(`payment:order:${String(orderId).trim()}`, fn, {
      ttlSeconds: 20,
      waitTimeoutMs: 5000,
      failOpenOnRedisError: process.env.NODE_ENV !== 'production'
    });
  }

  function getClientIp(req) {
    return (req?.realIp || extractRealClientIp(req) || '127.0.0.1').trim();
  }

  // 1. GET /api/payments/config — Public sanitized gateway availability
  router.get('/payments/config', (req, res) => {
    const available = getAvailableGateways();
    return res.status(200).json({
      success: true,
      paymentsEnabled: available.paymentsEnabled,
      gateways: available.gateways.map((g) => ({
        id: g.id,
        label: g.label,
        publicKey: g.publicKey,
        mode: g.mode,
        supportedMethods: g.supportedMethods
      }))
    });
  });

  function maskReceiptName(name) {
    const clean = String(name || '').trim();
    if (!clean) return 'Candidate';
    return clean
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => (part.length <= 1 ? '*' : `${part[0]}${'*'.repeat(Math.min(5, Math.max(2, part.length - 1)))}`))
      .join(' ');
  }

  function maskReceiptAppId(appId) {
    const clean = String(appId || '').trim();
    if (!clean || clean === 'N/A') return 'N/A';
    if (clean.length <= 3) return '***';
    const dashIdx = clean.indexOf('-');
    if (dashIdx > 0 && clean.length - dashIdx > 3) {
      return `${clean.slice(0, dashIdx + 1)}***${clean.slice(-3)}`;
    }
    return `***${clean.slice(-3)}`;
  }

  // 2. GET /api/public/verify-receipt/:receiptNo — Public QR Receipt Verification Endpoint (rate-limited & PII-masked)
  router.get('/public/verify-receipt/:receiptNo', async (req, res) => {
    try {
      const cleanReceipt = String(req.params.receiptNo || '').trim().toUpperCase();
      if (!/^AEGIS-REC-[0-9]{8}-(?:[A-F0-9]{8}|[A-F0-9]{16})$/.test(cleanReceipt)) {
        return res.status(400).json({ valid: false, error: 'Malformed receipt number format.' });
      }

      if (typeof checkDualRateLimit === 'function') {
        const receiptRate = await checkDualRateLimit({
          ip: getClientIp(req),
          targetId: cleanReceipt,
          ipPrefix: 'pay_receipt_verify:ip',
          targetPrefix: 'pay_receipt_verify:rec',
          ipMax: 20,
          targetMax: 12,
          windowSeconds: 300
        });
        if (!receiptRate?.allowed) {
          return res.status(429).json({ valid: false, error: 'Too many receipt verification attempts. Please wait a few minutes.' });
        }
      }

      const { data: order, error } = await supabaseAdmin
        .from('batch_payment_orders')
        .select('receipt_no, gateway, subtotal_paise, discount_paise, tax_paise, total_paise, currency, status, verified_at, refunded_at, created_at, student_snapshot, batch_snapshot')
        .eq('receipt_no', cleanReceipt)
        .maybeSingle();

      if (error) {
        if (isMissingPaymentSchemaError(error)) {
          return res.status(404).json({ valid: false, error: 'Receipt registry is not initialized yet.' });
        }
        throw error;
      }
      if (!order) {
        return res.status(404).json({ valid: false, error: 'Fee receipt not found.' });
      }

      return res.status(200).json({
        valid: order.status === 'verified',
        receipt: {
          receiptNo: order.receipt_no,
          status: order.status,
          gateway: order.gateway,
          candidateName: maskReceiptName(order.student_snapshot?.name),
          applicationId: maskReceiptAppId(order.student_snapshot?.applicationId),
          batchTitle: order.batch_snapshot?.title || 'Authorized Batch',
          totalPaise: order.total_paise,
          currency: order.currency,
          verifiedAt: order.verified_at,
          refundedAt: order.refunded_at,
          createdAt: order.created_at
        }
      });
    } catch (err) {
      console.error('[Verify Receipt Error]:', err.message);
      return res.status(500).json({ valid: false, error: 'Failed to verify receipt.' });
    }
  });

  // 3. POST /api/payments/quote — Anti-enumeration rate-limited pricing & voucher preview
  router.post('/payments/quote', verifyUserJWT, async (req, res) => {
    try {
      const sId = req.user?.id;
      const clientIp = getClientIp(req);
      const { batchId, voucherCode } = req.body || {};
      const cleanBatchId = String(batchId || '').trim();
      if (!cleanBatchId || !UUID_RE.test(cleanBatchId)) {
        return res.status(400).json({ error: 'Valid batchId UUID is required.' });
      }

      if (voucherCode && String(voucherCode).trim()) {
        const quoteRate = await checkDualRateLimit({
          ip: clientIp,
          targetId: String(sId || clientIp),
          ipPrefix: 'pay_voucher_probe:ip',
          targetPrefix: 'pay_voucher_probe:student',
          ipMax: 30,
          targetMax: 12,
          windowSeconds: 60,
          supabaseAdmin
        });
        if (!quoteRate.allowed) {
          res.setHeader('Retry-After', quoteRate.retryAfter);
          return res.status(429).json({
            error: 'Too many voucher checks. Please wait before trying another code.',
            code: 'VOUCHER_RATE_LIMITED'
          });
        }
      }

      const { data: batch, error: bErr } = await supabaseAdmin
        .from('batches')
        .select('id, title, price_paise, currency, tax_percent, access_policy, access_duration_days, status')
        .eq('id', cleanBatchId)
        .maybeSingle();

      if (bErr || !batch) {
        return res.status(404).json({ error: 'Batch not found.' });
      }
      if (batch.status && String(batch.status).trim().toLowerCase() !== 'active') {
        return res.status(403).json({ error: 'This batch is archived or inactive.', code: 'BATCH_INACTIVE' });
      }
      if (String(batch.access_policy || '').trim().toLowerCase() === 'invite_only') {
        return res.status(403).json({ error: 'This batch is invite-only and requires administrator enrollment.', code: 'BATCH_INVITE_ONLY' });
      }

      let voucher = null;
      let studentUsageCount = null;
      if (voucherCode && String(voucherCode).trim()) {
        const vLookup = await lookupActiveVoucherByCode(voucherCode);
        if (!vLookup.ok) {
          if (vLookup.schemaMissing) {
            return res.status(503).json({ error: vLookup.error });
          }
          return res.status(400).json({ error: UNIFORM_VOUCHER_ERROR, code: 'VOUCHER_NOT_ELIGIBLE' });
        }
        voucher = vLookup.voucher;
        const resolvedStudent = sId ? await resolveStudentRecordForCheckout(sId, req.user?.email) : null;
        const candidateIds = collectCandidateStudentUuids(sId, resolvedStudent);
        if (candidateIds.length > 0) {
          studentUsageCount = await getStudentVoucherUsageCount(voucher.id, candidateIds);
        }
      }

      const quote = calculateServerOrderPricing({ batch, voucher, studentUsageCount });
      if (!quote.ok) {
        const isVoucherRejection = String(quote.code || '').startsWith('VOUCHER_') || quote.code === 'AMOUNT_BELOW_GATEWAY_MINIMUM';
        return res.status(400).json({
          error: isVoucherRejection ? UNIFORM_VOUCHER_ERROR : quote.error,
          code: isVoucherRejection ? 'VOUCHER_NOT_ELIGIBLE' : quote.code
        });
      }

      return res.status(200).json({
        success: true,
        batchTitle: batch.title,
        accessDurationDays: batch.access_duration_days || null,
        quote
      });
    } catch (err) {
      console.error('[Payment Quote Error]:', err.message);
      return res.status(500).json({ error: 'Failed to calculate pricing quote.' });
    }
  });

  // 4. POST /api/payments/create-order — Concurrency-locked order & atomic voucher reservation
  router.post('/payments/create-order', verifyUserJWT, async (req, res) => {
    try {
      const sId = req.user?.id;
      if (!sId || sId === 'anonymous_student') {
        return res.status(401).json({ error: 'Student authentication required.' });
      }

      const clientIp = getClientIp(req);
      const orderRate = await checkDualRateLimit({
        ip: clientIp,
        targetId: String(sId),
        ipPrefix: 'pay_order:ip',
        targetPrefix: 'pay_order:student',
        ipMax: 20,
        targetMax: 8,
        windowSeconds: 300,
        supabaseAdmin
      });
      if (!orderRate.allowed) {
        res.setHeader('Retry-After', orderRate.retryAfter);
        return res.status(429).json({ error: 'Too many checkout attempts. Please wait a moment.' });
      }

      const { batchId, gateway, voucherCode, returnUrl } = req.body || {};
      const cleanBatchId = String(batchId || '').trim();
      if (!cleanBatchId || !UUID_RE.test(cleanBatchId)) {
        return res.status(400).json({ error: 'Valid batchId UUID is required.' });
      }

      const [batchRes, student] = await Promise.all([
        supabaseAdmin
          .from('batches')
          .select('id, title, class_name, price_paise, currency, tax_percent, access_policy, access_duration_days, status')
          .eq('id', cleanBatchId)
          .maybeSingle(),
        resolveStudentRecordForCheckout(sId, req.user?.email)
      ]);

      const batch = batchRes.data;
      if (!batch) return res.status(404).json({ error: 'Batch not found.' });
      if (batch.status && String(batch.status).trim().toLowerCase() !== 'active') {
        return res.status(403).json({ error: 'This batch is archived or inactive.', code: 'BATCH_INACTIVE' });
      }
      if (String(batch.access_policy || '').trim().toLowerCase() === 'invite_only') {
        return res.status(403).json({ error: 'This batch is invite-only and requires administrator enrollment.', code: 'BATCH_INVITE_ONLY' });
      }
      if (!student) return res.status(404).json({ error: 'Student profile not found.' });
      if (isStudentAccountBlocked(student)) {
        return res.status(403).json({ error: 'Student account is suspended.' });
      }

      const candidateStudentIds = collectCandidateStudentUuids(sId, student);
      const lockBase = candidateStudentIds.length > 1 ? [...candidateStudentIds].sort().join('|') : sId;

      return await serializeCheckoutOp(`${lockBase}:${cleanBatchId}`, async () => {
        const { data: enrollmentRows } = await supabaseAdmin
          .from('student_batch_enrollments')
          .select('id, status, expires_at')
          .in('student_id', candidateStudentIds)
          .eq('batch_id', cleanBatchId)
          .limit(10);

        const enrollments = Array.isArray(enrollmentRows) ? enrollmentRows : [];
        if (enrollments.some((enr) => isEnrollmentCurrentlyActive(enr))) {
          return res.status(409).json({ error: 'You already have active access to this batch.', code: 'ALREADY_ENROLLED' });
        }
        if (enrollments.some((enr) => ['suspended', 'revoked', 'banned'].includes(String(enr.status || '').toLowerCase()))) {
          return res.status(403).json({ error: 'Your enrollment for this batch is suspended. Contact your administrator.', code: 'ENROLLMENT_SUSPENDED' });
        }

        // Expire stale (>30m) unpaid orders and release reserved vouchers
        const staleCutoff = new Date(Date.now() - 30 * 60 * 1000).toISOString();
        try {
          const { data: staleOrders } = await supabaseAdmin
            .from('batch_payment_orders')
            .select('id, voucher_id')
            .in('student_id', candidateStudentIds)
            .eq('batch_id', cleanBatchId)
            .in('status', ['created', 'pending'])
            .lt('created_at', staleCutoff)
            .limit(10);
          for (const stale of staleOrders || []) {
            const { data: cancelledRow } = await supabaseAdmin
              .from('batch_payment_orders')
              .update({
                status: 'cancelled',
                failure_reason: 'Auto-expired stale pending order before new checkout',
                updated_at: new Date().toISOString()
              })
              .eq('id', stale.id)
              .in('status', ['created', 'pending'])
              .select('id')
              .maybeSingle();
            if (cancelledRow && stale.voucher_id) {
              await releaseVoucherSlot({ voucherId: stale.voucher_id, orderId: stale.id });
            }
          }
        } catch (_) {}

        // Prevent duplicate concurrent in-flight checkout orders for the same student + batch
        const { data: existingPendingOrder } = await supabaseAdmin
          .from('batch_payment_orders')
          .select('id, receipt_no, gateway, total_paise, currency, status, created_at')
          .in('student_id', candidateStudentIds)
          .eq('batch_id', cleanBatchId)
          .in('status', ['created', 'pending'])
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (existingPendingOrder) {
          return res.status(409).json({
            error: `You already have an active pending checkout (${existingPendingOrder.receipt_no}). Verify/reconcile or cancel it before starting a new payment.`,
            code: 'ACTIVE_PENDING_ORDER_EXISTS',
            pendingOrder: existingPendingOrder
          });
        }

        const voucherStudentId = (student.id && UUID_RE.test(String(student.id))) ? student.id : sId;
        let voucher = null;
        let studentUsageCount = null;
        if (voucherCode && String(voucherCode).trim()) {
          const vLookup = await lookupActiveVoucherByCode(voucherCode);
          if (!vLookup.ok) {
            return res.status(vLookup.schemaMissing ? 503 : 400).json({
              error: vLookup.schemaMissing ? vLookup.error : UNIFORM_VOUCHER_ERROR,
              code: vLookup.schemaMissing ? 'SCHEMA_MISSING' : 'VOUCHER_NOT_ELIGIBLE'
            });
          }
          voucher = vLookup.voucher;
          studentUsageCount = await getStudentVoucherUsageCount(voucher.id, candidateStudentIds);
        }

        const pricing = calculateServerOrderPricing({ batch, voucher, studentUsageCount });
        if (!pricing.ok) {
          const isVoucherRejection = String(pricing.code || '').startsWith('VOUCHER_') || pricing.code === 'AMOUNT_BELOW_GATEWAY_MINIMUM';
          return res.status(400).json({
            error: isVoucherRejection ? UNIFORM_VOUCHER_ERROR : pricing.error,
            code: isVoucherRejection ? 'VOUCHER_NOT_ELIGIBLE' : pricing.code
          });
        }

        let redeemedVoucherId = null;
        let redemptionId = null;
        if (voucher) {
          const reservation = await reserveVoucherForStudent({ voucher, studentId: voucherStudentId });
          if (!reservation.ok) {
            return res.status(409).json({ error: UNIFORM_VOUCHER_ERROR, code: 'VOUCHER_NOT_ELIGIBLE' });
          }
          redeemedVoucherId = voucher.id;
          redemptionId = reservation.redemptionId;
        }

        const releaseVoucherIfReserved = async (orderId = null) => {
          if (redeemedVoucherId) {
            await releaseVoucherSlot({ voucherId: redeemedVoucherId, orderId, redemptionId });
          }
        };

        const receiptNo = generateServerReceiptNumber();
        const studentSnapshot = {
          name: student.full_name,
          applicationId: student.application_id || student.id
        };
        const batchSnapshot = {
          title: batch.title,
          className: batch.class_name || ''
        };

        // Case A: 100% Fee Waiver via Superadmin Voucher (totalPaise === 0)
        if (pricing.isZeroPayableWaiver) {
          const { data: orderRow, error: insErr } = await supabaseAdmin
            .from('batch_payment_orders')
            .insert([{
              student_id: sId,
              batch_id: batch.id,
              gateway: 'voucher_waiver',
              gateway_order_id: receiptNo,
              subtotal_paise: pricing.subtotalPaise,
              discount_paise: pricing.discountPaise,
              tax_paise: 0,
              total_paise: 0,
              currency: pricing.currency,
              voucher_id: redeemedVoucherId,
              receipt_no: receiptNo,
              status: 'created',
              student_snapshot: studentSnapshot,
              batch_snapshot: batchSnapshot
            }])
            .select()
            .single();

          if (insErr || !orderRow) {
            await releaseVoucherIfReserved(null);
            if (String(insErr?.code) === '23505') {
              return res.status(409).json({
                error: 'An active checkout is already in progress for this batch.',
                code: 'ACTIVE_PENDING_ORDER_EXISTS'
              });
            }
            return res.status(500).json({ error: 'Failed to record waiver order.' });
          }

          await linkVoucherRedemptionOrder(redemptionId, orderRow.id);

          const finalized = await finalizeVerifiedPaymentOrder({
            order: orderRow,
            gatewayPaymentId: `WAIVER-${receiptNo}`,
            verificationMethod: 'voucher_full_waiver',
            accessSource: 'voucher',
            actorIp: clientIp,
            userAgent: req.headers['user-agent'] || 'Unknown'
          });

          if (!finalized.ok) {
            await releaseVoucherIfReserved(orderRow.id);
            try {
              await supabaseAdmin
                .from('batch_payment_orders')
                .update({
                  status: 'failed',
                  failure_reason: finalized.error || 'Waiver finalization failed',
                  updated_at: new Date().toISOString()
                })
                .eq('id', orderRow.id);
            } catch (_) {}
            return res.status(500).json({ error: finalized.error });
          }

          return res.status(200).json({
            success: true,
            instantEnrolled: true,
            order: finalized.order,
            pricing
          });
        }

        // Case B: Gateway Checkout (Razorpay / Cashfree / Stripe)
        const available = getAvailableGateways();
        if (!available.paymentsEnabled) {
          await releaseVoucherIfReserved(null);
          return res.status(503).json({
            error: 'Online payment gateways are not configured for this institution. Contact administrator for manual batch enrollment.',
            code: 'PAYMENTS_NOT_CONFIGURED'
          });
        }

        const chosenGw = String(gateway || available.gateways[0]?.id || '').toLowerCase();
        const gwConfig = available.gateways.find((g) => g.id === chosenGw);
        if (!gwConfig) {
          await releaseVoucherIfReserved(null);
          return res.status(400).json({ error: `Gateway "${chosenGw}" is not enabled on this server.` });
        }

        const safeReturnUrl = sanitizePaymentReturnUrl(returnUrl, canonicalFrontendOrigin, '/student/dashboard');

        let gwRes;
        try {
          gwRes = await createGatewayOrder({
            gateway: chosenGw,
            amountPaise: pricing.totalPaise,
            currency: pricing.currency,
            receiptNo,
            batch,
            student: { ...student, id: sId },
            returnUrl: safeReturnUrl
          });
        } catch (gwErr) {
          await releaseVoucherIfReserved(null);
          return res.status(502).json({ error: gwErr?.message || 'Payment gateway order creation failed.' });
        }

        if (!gwRes?.ok) {
          await releaseVoucherIfReserved(null);
          return res.status(502).json({ error: gwRes?.error || 'Payment gateway order creation failed.' });
        }

        const { data: orderRow, error: insErr } = await supabaseAdmin
          .from('batch_payment_orders')
          .insert([{
            student_id: sId,
            batch_id: batch.id,
            gateway: chosenGw,
            gateway_order_id: gwRes.gatewayOrderId,
            subtotal_paise: pricing.subtotalPaise,
            discount_paise: pricing.discountPaise,
            tax_paise: pricing.taxPaise,
            total_paise: pricing.totalPaise,
            currency: pricing.currency,
            voucher_id: redeemedVoucherId,
            receipt_no: receiptNo,
            status: 'pending',
            student_snapshot: studentSnapshot,
            batch_snapshot: batchSnapshot
          }])
          .select()
          .single();

        if (insErr || !orderRow) {
          await releaseVoucherIfReserved(null);
          if (String(insErr?.code) === '23505') {
            if (telemetryStore) {
              telemetryStore.recordIdempotencyReplay({
                scope: 'order_lock',
                gateway: chosenGw,
                idempotencyKey: `pending:${sId}:${batch.id}`,
                studentId: sId,
                sourceIp: clientIp,
                reason: 'Prevented concurrent duplicate checkout via partial unique active order index'
              });
            }
            return res.status(409).json({
              error: 'An active checkout order already exists for this batch. Refresh your receipts or cancel the existing pending order.',
              code: 'ACTIVE_PENDING_ORDER_EXISTS'
            });
          }
          return res.status(500).json({ error: 'Failed to persist payment order.' });
        }

        await linkVoucherRedemptionOrder(redemptionId, orderRow.id);

        auditLogQueue.enqueue({
          eventType: 'BATCH_PAYMENT_ORDER_CREATED',
          description: `Created ${chosenGw} order ${receiptNo} (${pricing.totalPaise} ${pricing.currency}) for student ${sId} -> batch ${batch.id}`,
          userId: sId,
          ip: clientIp,
          userAgent: req.headers['user-agent'] || 'Unknown'
        }, supabaseAdmin);

        return res.status(201).json({
          success: true,
          instantEnrolled: false,
          order: orderRow,
          pricing,
          checkout: gwRes.clientPayload
        });
      });
    } catch (err) {
      console.error('[Create Payment Order Error]:', err.message);
      return res.status(500).json({ error: 'Failed to initialize payment order.' });
    }
  });

  // 5. POST /api/payments/verify — Cryptographic + Server-to-Server Gateway Verification
  router.post('/payments/verify', verifyUserJWT, async (req, res) => {
    try {
      const sId = req.user?.id;
      if (!sId || sId === 'anonymous_student') {
        return res.status(401).json({ error: 'Student authentication required.' });
      }

      const clientIp = getClientIp(req);
      const {
        orderId,
        gatewayOrderId,
        gatewayPaymentId,
        razorpay_order_id,
        razorpay_payment_id,
        razorpay_signature
      } = req.body || {};

      const targetGwOrderId = String(gatewayOrderId || razorpay_order_id || '').trim();
      const targetGwPaymentId = String(gatewayPaymentId || razorpay_payment_id || '').trim();

      const cleanOrderId = orderId !== undefined && orderId !== null ? String(orderId).trim() : '';
      if (!cleanOrderId && !targetGwOrderId) {
        return res.status(400).json({ error: 'orderId or gatewayOrderId is required.' });
      }
      if (cleanOrderId && !UUID_RE.test(cleanOrderId)) {
        return res.status(400).json({ error: 'Invalid orderId format.' });
      }

      let canonicalOrderId = cleanOrderId;
      if (!canonicalOrderId) {
        const { data: lookupOrder, error: lookupErr } = await supabaseAdmin
          .from('batch_payment_orders')
          .select('id')
          .eq('gateway_order_id', targetGwOrderId)
          .maybeSingle();
        if (lookupErr || !lookupOrder?.id) {
          return res.status(404).json({ error: 'Payment order not found.' });
        }
        canonicalOrderId = String(lookupOrder.id);
      }

      return await serializeCheckoutOp(`verify:${cleanOrderId || targetGwOrderId}`, async () => {
        return await serializeOrderLock(canonicalOrderId, async () => {
        const { data: order, error: oErr } = await supabaseAdmin
          .from('batch_payment_orders')
          .select('*')
          .eq('id', canonicalOrderId)
          .maybeSingle();

        if (oErr || !order) {
          return res.status(404).json({ error: 'Payment order not found.' });
        }

        if (!isAdminRole(req.role) && !(await isOrderOwnedByCaller(order, sId, req.user?.email))) {
          paymentSecurityTelemetry.clientTamperBlocked += 1;
          pushSecurityEvent({
            severity: 'high',
            alert_type: 'PAYMENT_IDOR_HIJACK_BLOCKED',
            attack_category: 'PAYMENT_BYPASS',
            description: `Student ${sId} attempted to verify payment order ${order.id} owned by ${order.student_id}`,
            ip_address: clientIp,
            endpoint: '/api/payments/verify',
            _soarHandled: true
          });
          return res.status(403).json({ error: 'Forbidden: Order does not belong to authenticated student.' });
        }

        if (order.status === 'verified') {
          if (typeof ensureActiveBatchEnrollment === 'function') {
            const healed = await ensureActiveBatchEnrollment({
              studentId: order.student_id,
              batchId: order.batch_id,
              accessSource: order.gateway === 'voucher_waiver' ? 'voucher' : 'payment',
              orderId: order.id
            });
            if (!healed.ok) {
              return res.status(500).json({ error: healed.error });
            }
          }
          if (telemetryStore) {
            telemetryStore.recordIdempotencyReplay({
              scope: 'verify_payment',
              gateway: order.gateway,
              idempotencyKey: order.gateway_order_id || order.id,
              orderId: order.id,
              receiptNo: order.receipt_no,
              studentId: sId,
              sourceIp: clientIp,
              reason: 'Idempotent verify-payment call on already-verified order'
            });
          }
          return res.status(200).json({ success: true, alreadyVerified: true, order });
        }
        if (isTerminalOrderStatus(order.status)) {
          return res.status(409).json({ error: `Order is in terminal state "${order.status}".` });
        }

        if (order.gateway === 'razorpay') {
          const rzpSig = String(razorpay_signature || '').trim();
          const sigOk = verifyRazorpayPaymentSignature({
            orderId: order.gateway_order_id,
            paymentId: targetGwPaymentId,
            signature: rzpSig,
            keySecret: process.env.RAZORPAY_KEY_SECRET
          });
          if (!sigOk) {
            paymentSecurityTelemetry.clientTamperBlocked += 1;
            pushSecurityEvent({
              severity: 'high',
              alert_type: 'RAZORPAY_SIGNATURE_MISMATCH',
              attack_category: 'PAYMENT_TAMPER',
              description: `Invalid Razorpay payment signature supplied for order ${order.receipt_no}`,
              ip_address: clientIp,
              endpoint: '/api/payments/verify',
              metadata: { orderId: order.id, studentId: sId },
              _soarHandled: true
            });
            return res.status(400).json({ error: 'Invalid payment signature. Verification rejected.' });
          }
        }

        const gwVerify = await fetchGatewayPaymentStatus({
          gateway: order.gateway,
          gatewayOrderId: order.gateway_order_id,
          gatewayPaymentId: targetGwPaymentId || null,
          expectedAmountPaise: order.total_paise,
          expectedCurrency: order.currency,
          expectedStudentId: order.student_id,
          expectedReceiptNo: order.receipt_no
        });

        if (gwVerify.tamperDetected) {
          paymentSecurityTelemetry.clientTamperBlocked += 1;
          pushSecurityEvent({
            severity: 'critical',
            alert_type: 'PAYMENT_AMOUNT_TAMPER_BLOCKED',
            attack_category: 'PAYMENT_TAMPER',
            description: `Amount/currency/ownership mismatch on gateway verification for ${order.receipt_no}: ${gwVerify.error}`,
            ip_address: clientIp,
            endpoint: '/api/payments/verify',
            metadata: { orderId: order.id, studentId: sId },
            _soarHandled: true
          });
          return res.status(400).json({ error: gwVerify.error || 'Payment verification mismatch.' });
        }

        if (!gwVerify.ok || !gwVerify.verified) {
          return res.status(402).json({
            success: false,
            pending: gwVerify.status === 'pending',
            error: gwVerify.error || 'Gateway has not confirmed captured payment yet.'
          });
        }

        try {
          await supabaseAdmin.from('payment_ledger_events').insert([{
            order_id: order.id,
            gateway: order.gateway,
            gateway_event_id: `verify:${gwVerify.gatewayPaymentId || order.gateway_order_id}`,
            event_type: 'payment.verified_s2s',
            amount_paise: gwVerify.amountPaise ?? order.total_paise,
            currency: gwVerify.currency || order.currency,
            signature_valid: true,
            raw_payload_sha256: sha256Hex(JSON.stringify({ orderId: order.id, gwPaymentId: gwVerify.gatewayPaymentId }))
          }]);
        } catch (_) {}

        const finalized = await finalizeVerifiedPaymentOrder({
          order,
          gatewayPaymentId: gwVerify.gatewayPaymentId || targetGwPaymentId,
          verificationMethod: 'server_api_verify',
          accessSource: 'payment',
          actorIp: clientIp,
          userAgent: req.headers['user-agent'] || 'Unknown'
        });

        if (!finalized.ok) {
          return res.status(500).json({ error: finalized.error });
        }

        return res.status(200).json({
          success: true,
          order: finalized.order,
          expiresAt: finalized.expiresAt
        });
        });
      });
    } catch (err) {
      if (err?.status === 503 || err?.status === 409) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      console.error('[Verify Payment Error]:', err.message);
      return res.status(500).json({ error: 'Payment verification failed.' });
    }
  });

  // 6. POST /api/payments/orders/:orderId/reconcile — Reconcile pending orders directly with Gateway
  router.post('/payments/orders/:orderId/reconcile', verifyUserJWT, async (req, res) => {
    try {
      const callerId = req.user?.id;
      const isAdmin = isAdminRole(req.role);
      const { orderId } = req.params;
      if (!UUID_RE.test(String(orderId || '').trim())) {
        return res.status(400).json({ error: 'Invalid orderId format.' });
      }

      return await serializeCheckoutOp(`verify:${String(orderId).trim()}`, async () => {
        return await serializeOrderLock(orderId, async () => {
        const { data: order, error } = await supabaseAdmin
          .from('batch_payment_orders')
          .select('*')
          .eq('id', orderId)
          .maybeSingle();

        if (error || !order) return res.status(404).json({ error: 'Order not found.' });
        if (!isAdmin && !(await isOrderOwnedByCaller(order, callerId, req.user?.email))) {
          return res.status(403).json({ error: 'Forbidden.' });
        }
        if (order.status === 'verified') {
          if (typeof ensureActiveBatchEnrollment === 'function') {
            const healed = await ensureActiveBatchEnrollment({
              studentId: order.student_id,
              batchId: order.batch_id,
              accessSource: order.gateway === 'voucher_waiver' ? 'voucher' : 'payment',
              orderId: order.id
            });
            if (!healed.ok) {
              return res.status(500).json({ error: healed.error });
            }
          }
          return res.status(200).json({ success: true, reconciledStatus: 'verified', order, message: 'Order already verified.' });
        }
        if (isTerminalOrderStatus(order.status)) {
          return res.status(409).json({ error: `Order is in terminal state "${order.status}" and cannot be reconciled.` });
        }
        if (order.gateway === 'voucher_waiver') {
          return res.status(400).json({ error: 'Waiver orders do not require gateway reconciliation.' });
        }

        const gwStatus = await fetchGatewayPaymentStatus({
          gateway: order.gateway,
          gatewayOrderId: order.gateway_order_id,
          gatewayPaymentId: order.gateway_payment_id,
          expectedAmountPaise: order.total_paise,
          expectedCurrency: order.currency,
          expectedStudentId: order.student_id,
          expectedReceiptNo: order.receipt_no
        });

        if (gwStatus.status === 'refunded') {
          const revoked = await revokeEnrollmentForOrder({
            order,
            newOrderStatus: 'refunded',
            reason: 'Gateway reports payment refunded during reconciliation',
            actorId: callerId,
            actorIp: getClientIp(req),
            userAgent: req.headers['user-agent'] || 'Unknown'
          });
          if (!revoked?.ok) {
            return res.status(500).json({ error: revoked?.error || 'Failed to revoke refunded payment access.' });
          }
          return res.status(200).json({ success: true, reconciledStatus: 'refunded' });
        }

        if (gwStatus.ok && gwStatus.verified) {
          const finalized = await finalizeVerifiedPaymentOrder({
            order,
            gatewayPaymentId: gwStatus.gatewayPaymentId,
            verificationMethod: 'reconcile_s2s',
            accessSource: 'payment',
            actorIp: getClientIp(req),
            userAgent: req.headers['user-agent'] || 'Unknown'
          });
          if (!finalized?.ok) {
            return res.status(500).json({ error: finalized?.error || 'Failed to finalize reconciled payment order.' });
          }
          return res.status(200).json({ success: true, reconciledStatus: 'verified', order: finalized.order });
        }

        if (gwStatus.ok && gwStatus.status === 'failed') {
          const { data: failedRow } = await supabaseAdmin
            .from('batch_payment_orders')
            .update({
              status: 'failed',
              failure_reason: gwStatus.error || 'Gateway reported expired or failed session during reconciliation',
              updated_at: new Date().toISOString()
            })
            .eq('id', order.id)
            .in('status', ['created', 'pending'])
            .select()
            .maybeSingle();
          if (failedRow && order.voucher_id) {
            await releaseVoucherSlot({ voucherId: order.voucher_id, orderId: order.id });
          }
          return res.status(200).json({
            success: true,
            reconciledStatus: 'failed',
            order: failedRow || order,
            message: gwStatus.error || 'Payment failed or expired at gateway.'
          });
        }

        return res.status(200).json({
          success: true,
          reconciledStatus: gwStatus.status || order.status,
          message: gwStatus.error || 'No captured payment confirmed by gateway yet.'
        });
        });
      });
    } catch (err) {
      if (err?.status === 503 || err?.status === 409) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      console.error('[Order Reconcile Error]:', err.message);
      return res.status(500).json({ error: 'Failed to reconcile payment order.' });
    }
  });

  // 7. POST /api/payments/orders/:orderId/cancel — Cancel unpaid pending order and release reserved voucher
  router.post('/payments/orders/:orderId/cancel', verifyUserJWT, async (req, res) => {
    try {
      const callerId = req.user?.id;
      const isAdmin = isAdminRole(req.role);
      const { orderId } = req.params;
      if (!UUID_RE.test(String(orderId || '').trim())) {
        return res.status(400).json({ error: 'Invalid orderId format.' });
      }

      return await serializeCheckoutOp(String(orderId).trim(), async () => {
        return await serializeOrderLock(orderId, async () => {
        const { data: order, error } = await supabaseAdmin
          .from('batch_payment_orders')
          .select('*')
          .eq('id', orderId)
          .maybeSingle();

        if (error || !order) return res.status(404).json({ error: 'Order not found.' });
        if (!isAdmin && !(await isOrderOwnedByCaller(order, callerId, req.user?.email))) {
          return res.status(403).json({ error: 'Forbidden.' });
        }
        if (!canCancelPendingOrder(order.status)) {
          return res.status(409).json({ error: `Cannot cancel order in status "${order.status}".` });
        }

        if (order.voucher_id) {
          const released = await releaseVoucherSlot({ voucherId: order.voucher_id, orderId: order.id });
          if (released?.ok === false) {
            return res.status(503).json({ error: 'Voucher release failed; retry cancellation.' });
          }
        }

        const { data: cancelled, error: updErr } = await supabaseAdmin
          .from('batch_payment_orders')
          .update({
            status: 'cancelled',
            failure_reason: isAdmin ? 'Cancelled by administrator' : 'Cancelled by student before capture',
            updated_at: new Date().toISOString()
          })
          .eq('id', order.id)
          .in('status', ['created', 'pending'])
          .select()
          .maybeSingle();

        if (updErr) throw updErr;
        if (!cancelled) {
          return res.status(409).json({ error: 'Order state changed concurrently; refresh receipts.' });
        }

        auditLogQueue.enqueue({
          eventType: 'BATCH_PAYMENT_ORDER_CANCELLED',
          description: `Cancelled unpaid order ${order.receipt_no} and released any reserved voucher`,
          userId: callerId,
          ip: getClientIp(req),
          userAgent: req.headers['user-agent'] || 'Unknown'
        }, supabaseAdmin);

        return res.status(200).json({ success: true, order: cancelled });
        });
      });
    } catch (err) {
      if (err?.code === 'DISTRIBUTED_LOCK_TIMEOUT') {
        return res.status(409).json({ error: 'Payment operation already in progress. Please retry in a moment.' });
      }
      if (err?.code === 'DISTRIBUTED_LOCK_UNAVAILABLE') {
        return res.status(503).json({ error: 'Payment coordination service unavailable. Please retry shortly.' });
      }
      console.error('[Order Cancel Error]:', err.message);
      return res.status(500).json({ error: 'Failed to cancel pending order.' });
    }
  });

  // 8. GET /api/payments/my-orders — Authenticated Student Order & Receipt History
  router.get('/payments/my-orders', verifyUserJWT, async (req, res) => {
    try {
      const sId = req.user?.id;
      if (!sId) return res.status(401).json({ error: 'Unauthorized.' });

      const student = await resolveStudentRecordForCheckout(sId, req.user?.email);
      const candidateIds = collectCandidateStudentUuids(sId, student);

      const { data, error } = await supabaseAdmin
        .from('batch_payment_orders')
        .select('id, batch_id, gateway, subtotal_paise, discount_paise, tax_paise, total_paise, currency, receipt_no, status, verification_method, student_snapshot, batch_snapshot, verified_at, refunded_at, created_at')
        .in('student_id', candidateIds.length > 0 ? candidateIds : [sId])
        .order('created_at', { ascending: false })
        .limit(50);

      if (error) {
        if (isMissingPaymentSchemaError(error)) {
          return res.status(200).json({ success: true, orders: [], migrationRequired: true });
        }
        throw error;
      }

      return res.status(200).json({ success: true, orders: data || [] });
    } catch (err) {
      console.error('[My Payment Orders Error]:', err.message);
      return res.status(500).json({ error: 'Failed to load payment receipts.' });
    }
  });

  return router;
}

export default createPaymentRoutes;
