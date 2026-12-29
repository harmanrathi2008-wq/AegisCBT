/**
 * AegisCBT — Modular Batch Payment & Voucher Flow Service
 * Encapsulates database-level student resolution, anti-enumeration voucher
 * lookup, atomic per-student/global voucher reservation & release (Migration 43
 * with Migration 41 fallback), payment finalization, and revocation.
 */

import {
  UNIFORM_VOUCHER_ERROR,
  normalizeVoucherCode,
  hashVoucherCode
} from '../../../services/paymentService.js';

export function isMissingPaymentSchemaError(err) {
  const msg = String(err?.message || '').toLowerCase();
  const code = String(err?.code || '').toUpperCase();
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST205' ||
    code === 'PGRST204' ||
    code === '42883' ||
    msg.includes('schema cache') ||
    msg.includes('does not exist')
  );
}

export function createPaymentFlowService(deps) {
  const {
    supabaseAdmin,
    decryptStudent,
    stripSqlLikeWildcards,
    invalidateAccessPolicyCache,
    invalidateExamAccessCaches,
    paymentSecurityTelemetry,
    pushSecurityEvent,
    auditLogQueue,
    outboundWebhookManager,
    uuidRegex
  } = deps;

  const UUID_RE = uuidRegex || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  async function resolveStudentRecordForCheckout(studentId, userEmail = null) {
    let st = null;
    if (studentId && UUID_RE.test(String(studentId))) {
      const { data } = await supabaseAdmin
        .from('students')
        .select('id, application_id, full_name, email, phone, status')
        .eq('id', studentId)
        .maybeSingle();
      st = data || null;
    }
    if (!st && studentId) {
      const safeId = stripSqlLikeWildcards(String(studentId)).replace(/[,()]/g, '').trim();
      if (safeId) {
        const { data } = await supabaseAdmin
          .from('students')
          .select('id, application_id, full_name, email, phone, status')
          .or(`application_id.eq.${safeId},roll_no.eq.${safeId}`)
          .limit(1)
          .maybeSingle();
        st = data || null;
      }
    }
    if (!st && userEmail) {
      const safeMail = stripSqlLikeWildcards(String(userEmail).toLowerCase());
      if (safeMail) {
        const { data } = await supabaseAdmin
          .from('students')
          .select('id, application_id, full_name, email, phone, status')
          .ilike('email', safeMail)
          .limit(1)
          .maybeSingle();
        st = data || null;
      }
    }
    if (!st) return null;
    const dec = decryptStudent(st);
    return {
      ...st,
      full_name: dec.full_name || st.full_name || 'Candidate',
      email: dec.email || userEmail || '',
      phone: dec.phone || ''
    };
  }

  async function lookupActiveVoucherByCode(rawCode) {
    const normalized = normalizeVoucherCode(rawCode);
    if (!normalized) {
      return { ok: false, code: 'VOUCHER_EMPTY', error: UNIFORM_VOUCHER_ERROR };
    }
    const codeHash = hashVoucherCode(normalized);
    if (!codeHash) {
      return { ok: false, code: 'VOUCHER_BAD_FORMAT', error: UNIFORM_VOUCHER_ERROR };
    }

    const { data, error } = await supabaseAdmin
      .from('batch_vouchers')
      .select('*')
      .eq('code_hash', codeHash)
      .maybeSingle();

    if (error) {
      if (isMissingPaymentSchemaError(error)) {
        return {
          ok: false,
          schemaMissing: true,
          code: 'SCHEMA_MISSING',
          error: 'Payment voucher tables are not provisioned yet (run Migration 41/43).'
        };
      }
      return { ok: false, code: 'VOUCHER_LOOKUP_FAILED', error: UNIFORM_VOUCHER_ERROR };
    }
    if (!data) {
      return { ok: false, code: 'VOUCHER_NOT_FOUND', error: UNIFORM_VOUCHER_ERROR };
    }
    return { ok: true, voucher: data };
  }

  /**
   * Counts prior non-released redemptions for a student + voucher using Migration 43 ledger,
   * falling back to batch_payment_orders if Migration 43 hasn't been applied yet.
   */
  async function getStudentVoucherUsageCount(voucherId, studentIdOrIds) {
    if (!voucherId || !studentIdOrIds) return 0;
    const candidateIds = Array.from(new Set(
      (Array.isArray(studentIdOrIds) ? studentIdOrIds : [studentIdOrIds])
        .map((id) => String(id || '').trim())
        .filter((id) => UUID_RE.test(id))
    ));
    if (candidateIds.length === 0) return 0;

    const { count, error } = await supabaseAdmin
      .from('batch_voucher_redemptions')
      .select('id', { count: 'exact', head: true })
      .eq('voucher_id', voucherId)
      .in('student_id', candidateIds)
      .in('status', ['reserved', 'redeemed']);

    if (!error) {
      return Number(count || 0);
    }

    if (isMissingPaymentSchemaError(error)) {
      const { count: orderCount, error: ordErr } = await supabaseAdmin
        .from('batch_payment_orders')
        .select('id', { count: 'exact', head: true })
        .eq('voucher_id', voucherId)
        .in('student_id', candidateIds)
        .in('status', ['created', 'pending', 'verified']);
      if (ordErr) {
        throw new Error(`Voucher usage fallback check failed: ${ordErr.message}`);
      }
      return Number(orderCount || 0);
    }

    throw new Error(`Voucher usage check failed: ${error.message || 'database_error'}`);
  }

  /**
   * Atomically reserves a voucher slot enforcing BOTH global max_uses and per_student_limit.
   */
  async function reserveVoucherForStudent({ voucher, studentId }) {
    const { data: rpcRows, error: rpcErr } = await supabaseAdmin.rpc('redeem_batch_voucher_for_student_atomic', {
      p_voucher_id: voucher.id,
      p_student_id: studentId,
      p_order_id: null
    });

    if (!rpcErr) {
      const row = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
      if (!row) {
        return { ok: false, error: UNIFORM_VOUCHER_ERROR };
      }
      return { ok: true, redemptionId: row.redemption_id || null, mode: 'm43' };
    }

    if (!isMissingPaymentSchemaError(rpcErr)) {
      return { ok: false, error: UNIFORM_VOUCHER_ERROR };
    }

    if (process.env.NODE_ENV === 'production') {
      console.error('[Payment Flow] Atomic voucher RPC redeem_batch_voucher_for_student_atomic is missing in production; rejecting non-atomic fallback.');
      return { ok: false, error: UNIFORM_VOUCHER_ERROR };
    }

    // Graceful fallback only in non-production environments when Migration 43 RPC is not yet installed
    let usedByStudent = 0;
    try {
      usedByStudent = await getStudentVoucherUsageCount(voucher.id, studentId);
    } catch (_) {
      return { ok: false, error: UNIFORM_VOUCHER_ERROR };
    }
    const perStudentLimit = Math.max(1, Math.round(Number(voucher.per_student_limit || 1)));
    if (usedByStudent >= perStudentLimit) {
      return { ok: false, error: UNIFORM_VOUCHER_ERROR };
    }

    const { data: legacyRows, error: legacyErr } = await supabaseAdmin.rpc('redeem_batch_voucher_atomic', {
      p_voucher_id: voucher.id
    });
    const legacyRow = Array.isArray(legacyRows) ? legacyRows[0] : legacyRows;
    if (legacyErr || !legacyRow) {
      return { ok: false, error: UNIFORM_VOUCHER_ERROR };
    }
    return { ok: true, redemptionId: null, mode: 'm41' };
  }

  async function releaseVoucherSlot({ voucherId, orderId = null, redemptionId = null }) {
    if (!voucherId) return { ok: true, skipped: true };
    try {
      const { error } = await supabaseAdmin.rpc('release_batch_voucher_for_order_atomic', {
        p_voucher_id: voucherId,
        p_order_id: orderId,
        p_redemption_id: redemptionId
      });
      if (!error) return { ok: true };
      if (isMissingPaymentSchemaError(error)) {
        if (process.env.NODE_ENV === 'production') {
          console.error('[Payment Flow] Atomic voucher release RPC release_batch_voucher_for_order_atomic is missing in production.');
          return { ok: false, error: 'Atomic voucher release RPC unavailable in production.' };
        }
        const fallback = await supabaseAdmin.rpc('release_batch_voucher_atomic', { p_voucher_id: voucherId });
        if (!fallback?.error) return { ok: true, compatibilityFallback: true };
        return { ok: false, error: fallback.error.message || 'Voucher reservation release failed.' };
      }
      return { ok: false, error: error.message || 'Voucher reservation release failed.' };
    } catch (err) {
      return { ok: false, error: err?.message || 'Voucher reservation release failed.' };
    }
  }

  async function linkVoucherRedemptionOrder(redemptionId, orderId) {
    if (!redemptionId || !orderId) return;
    try {
      await supabaseAdmin
        .from('batch_voucher_redemptions')
        .update({ order_id: orderId, updated_at: new Date().toISOString() })
        .eq('id', redemptionId);
    } catch (_) {}
  }

  async function markVoucherRedeemedForOrder(orderId) {
    if (!orderId) return;
    try {
      await supabaseAdmin.rpc('mark_batch_voucher_redeemed_atomic', { p_order_id: orderId });
    } catch (_) {}
  }

  async function computeBatchExpiresAt(batchId) {
    const { data: batchInfo } = await supabaseAdmin
      .from('batches')
      .select('id, title, access_duration_days')
      .eq('id', batchId)
      .maybeSingle();
    return batchInfo?.access_duration_days
      ? new Date(Date.now() + Number(batchInfo.access_duration_days) * 24 * 60 * 60 * 1000).toISOString()
      : null;
  }

  /**
   * Idempotently activates enrollment for a verified payment/waiver order and fails loudly
   * if neither upsert nor fallback insert/read confirms an active enrollment row.
   */
  async function ensureActiveBatchEnrollment({
    studentId,
    batchId,
    accessSource = 'payment',
    orderId = null,
    expiresAt = undefined,
    nowIso = new Date().toISOString()
  }) {
    let resolvedExpiresAt = expiresAt;
    const { data: priorEnrollment } = await supabaseAdmin
      .from('student_batch_enrollments')
      .select('id, status, expires_at, payment_order_id, enrolled_at')
      .eq('student_id', studentId)
      .eq('batch_id', batchId)
      .maybeSingle();

    const priorActiveValid = Boolean(
      priorEnrollment &&
      String(priorEnrollment.status || '').toLowerCase() === 'active' &&
      (!priorEnrollment.expires_at || Date.parse(priorEnrollment.expires_at) > Date.now())
    );

    if (priorActiveValid && (expiresAt === undefined || String(priorEnrollment.payment_order_id || '') === String(orderId || ''))) {
      invalidateAccessPolicyCache?.(studentId);
      invalidateExamAccessCaches?.(null, batchId);
      return { ok: true, expiresAt: priorEnrollment.expires_at || null, alreadyActive: true };
    }

    if (resolvedExpiresAt === undefined) {
      if (priorEnrollment && String(priorEnrollment.status || '').toLowerCase() === 'active' && priorEnrollment.expires_at) {
        resolvedExpiresAt = priorEnrollment.expires_at;
      } else {
        resolvedExpiresAt = await computeBatchExpiresAt(batchId);
      }
    }

    const { error: enrErr } = await supabaseAdmin
      .from('student_batch_enrollments')
      .upsert([{
        student_id: studentId,
        batch_id: batchId,
        status: 'active',
        access_source: accessSource,
        payment_order_id: orderId,
        expires_at: resolvedExpiresAt,
        enrolled_at: nowIso
      }], { onConflict: 'student_id,batch_id' });

    if (enrErr) {
      const { error: insErr } = await supabaseAdmin
        .from('student_batch_enrollments')
        .insert([{
          student_id: studentId,
          batch_id: batchId,
          status: 'active',
          access_source: accessSource,
          payment_order_id: orderId,
          expires_at: resolvedExpiresAt,
          enrolled_at: nowIso
        }]);

      if (insErr) {
        const { data: existingEnr } = await supabaseAdmin
          .from('student_batch_enrollments')
          .select('id, status')
          .eq('student_id', studentId)
          .eq('batch_id', batchId)
          .maybeSingle();

        if (!existingEnr || String(existingEnr.status || '').toLowerCase() !== 'active') {
          const errMsg = insErr?.message || enrErr?.message || 'Database error activating enrollment.';
          console.error('[Payment Flow] Enrollment activation failed for verified order:', errMsg);
          return { ok: false, error: 'Payment verified, but batch enrollment failed to activate. Please retry verification.' };
        }
      }
    }

    invalidateAccessPolicyCache?.(studentId);
    invalidateExamAccessCaches?.(null, batchId);
    return { ok: true, expiresAt: resolvedExpiresAt };
  }

  async function finalizeVerifiedPaymentOrder({
    order,
    gatewayPaymentId = null,
    verificationMethod = 'server_api',
    accessSource = 'payment',
    actorIp = '127.0.0.1',
    userAgent = 'System'
  }) {
    if (!order || !order.id) return { ok: false, error: 'Invalid order.' };
    const nowIso = new Date().toISOString();

    const { data: updatedOrder, error: updErr } = await supabaseAdmin
      .from('batch_payment_orders')
      .update({
        status: 'verified',
        gateway_payment_id: gatewayPaymentId || order.gateway_payment_id || null,
        verification_method: verificationMethod,
        verified_at: nowIso,
        updated_at: nowIso
      })
      .eq('id', order.id)
      .in('status', ['created', 'pending'])
      .select()
      .maybeSingle();

    if (updErr) {
      return { ok: false, error: updErr.message || 'Failed to finalize order status.' };
    }

    let effectiveOrder = updatedOrder;
    if (!effectiveOrder) {
      const { data: currentOrder } = await supabaseAdmin
        .from('batch_payment_orders')
        .select('*')
        .eq('id', order.id)
        .maybeSingle();
      if (currentOrder?.status === 'verified') {
        const healed = await ensureActiveBatchEnrollment({
          studentId: currentOrder.student_id,
          batchId: currentOrder.batch_id,
          accessSource: currentOrder.gateway === 'voucher_waiver' ? 'voucher' : accessSource,
          orderId: currentOrder.id,
          expiresAt: undefined,
          nowIso
        });
        if (!healed.ok) {
          return { ok: false, error: healed.error };
        }
        return { ok: true, order: currentOrder, alreadyFinalized: true, expiresAt: healed.expiresAt };
      } else {
        return { ok: false, error: `Order cannot be finalized from state "${currentOrder?.status || 'unknown'}".` };
      }
    }

    await markVoucherRedeemedForOrder(effectiveOrder.id);

    const expiresAt = await computeBatchExpiresAt(effectiveOrder.batch_id);
    const enrResult = await ensureActiveBatchEnrollment({
      studentId: effectiveOrder.student_id,
      batchId: effectiveOrder.batch_id,
      accessSource,
      orderId: effectiveOrder.id,
      expiresAt,
      nowIso
    });
    if (!enrResult.ok) {
      return { ok: false, error: enrResult.error };
    }
    paymentSecurityTelemetry.ordersVerified += 1;

    auditLogQueue.enqueue({
      eventType: 'BATCH_PAYMENT_VERIFIED',
      description: `Verified ${effectiveOrder.gateway} payment ${effectiveOrder.receipt_no} (${effectiveOrder.total_paise} ${effectiveOrder.currency}) for student ${effectiveOrder.student_id} -> batch ${effectiveOrder.batch_id}`,
      userId: effectiveOrder.student_id,
      ip: actorIp,
      userAgent
    }, supabaseAdmin);

    outboundWebhookManager.emit('payment.captured', {
      receiptNo: effectiveOrder.receipt_no,
      gateway: effectiveOrder.gateway,
      studentId: effectiveOrder.student_id,
      batchId: effectiveOrder.batch_id,
      totalPaise: effectiveOrder.total_paise,
      currency: effectiveOrder.currency,
      verifiedAt: effectiveOrder.verified_at || nowIso
    }).catch(() => {});

    return { ok: true, order: effectiveOrder, expiresAt };
  }

  async function revokeEnrollmentForOrder({
    order,
    newOrderStatus = 'refunded',
    reason = 'Payment refunded or disputed',
    actorId = null,
    actorIp = '127.0.0.1',
    userAgent = 'System'
  }) {
    if (!order || !order.id) return { ok: false };
    if (!['failed', 'refunded', 'disputed'].includes(String(newOrderStatus || '').toLowerCase())) {
      return { ok: false, error: 'Unsupported payment order transition.' };
    }
    newOrderStatus = String(newOrderStatus).toLowerCase();
    const nowIso = new Date().toISOString();

    const allowedPriorStatuses = newOrderStatus === 'failed'
      ? ['created', 'pending']
      : ['created', 'pending', 'verified'];
    const { data: transitionedOrder, error: transitionError } = await supabaseAdmin
      .from('batch_payment_orders')
      .update({
        status: newOrderStatus,
        failure_reason: reason,
        refunded_at: nowIso,
        updated_at: nowIso
      })
      .eq('id', order.id)
      .in('status', allowedPriorStatuses)
      .select('id, status')
      .maybeSingle();

    if (transitionError) {
      return { ok: false, error: transitionError.message || 'Failed to update payment order status.' };
    }

    let transitionWasApplied = Boolean(transitionedOrder);
    if (!transitionWasApplied) {
      const { data: currentOrder, error: readError } = await supabaseAdmin
        .from('batch_payment_orders')
        .select('id, status')
        .eq('id', order.id)
        .maybeSingle();
      if (readError) {
        return { ok: false, error: readError.message || 'Failed to verify payment order status.' };
      }
      // A retry after the order transition may finish suspending enrollment if the
      // previous request failed between the two database writes.
      transitionWasApplied = currentOrder?.status === newOrderStatus;
      if (!transitionWasApplied) {
        return { ok: false, error: `Order cannot transition to "${newOrderStatus}" from "${currentOrder?.status || 'unknown'}".` };
      }
    }

    const { error: enrollmentError } = await supabaseAdmin
      .from('student_batch_enrollments')
      .update({ status: 'suspended' })
      .eq('student_id', order.student_id)
      .eq('batch_id', order.batch_id);

    if (enrollmentError) {
      return { ok: false, error: enrollmentError.message || 'Payment order changed, but enrollment suspension failed.' };
    }

    invalidateAccessPolicyCache?.(order.student_id);
    invalidateExamAccessCaches?.(null, order.batch_id);
    paymentSecurityTelemetry.autoRevocations += 1;

    pushSecurityEvent({
      severity: 'high',
      alert_type: 'PAYMENT_ACCESS_REVOKED',
      attack_category: 'PAYMENT_GOVERNANCE',
      description: `Suspended student ${order.student_id} access to batch ${order.batch_id} (${newOrderStatus}: ${reason})`,
      ip_address: actorIp,
      endpoint: 'payment_revocation',
      metadata: { orderId: order.id, receiptNo: order.receipt_no, gateway: order.gateway, actorId },
      _soarHandled: true
    });

    auditLogQueue.enqueue({
      eventType: 'BATCH_PAYMENT_REVOKED',
      description: `Revoked batch ${order.batch_id} access for student ${order.student_id} (order ${order.receipt_no}, reason: ${reason})`,
      userId: actorId || order.student_id,
      ip: actorIp,
      userAgent
    }, supabaseAdmin);

    outboundWebhookManager.emit('payment.refunded', {
      receiptNo: order.receipt_no,
      gateway: order.gateway,
      studentId: order.student_id,
      batchId: order.batch_id,
      reason,
      revokedAt: nowIso
    }).catch(() => {});

    return { ok: true };
  }

  return {
    UUID_RE,
    resolveStudentRecordForCheckout,
    lookupActiveVoucherByCode,
    getStudentVoucherUsageCount,
    reserveVoucherForStudent,
    releaseVoucherSlot,
    linkVoucherRedemptionOrder,
    markVoucherRedeemedForOrder,
    ensureActiveBatchEnrollment,
    finalizeVerifiedPaymentOrder,
    revokeEnrollmentForOrder
  };
}

export default createPaymentFlowService;
