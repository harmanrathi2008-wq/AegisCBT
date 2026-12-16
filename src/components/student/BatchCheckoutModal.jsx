import React, { useState, useEffect } from 'react';
import {
  X, Lock, Unlock, Key, RefreshCw, AlertCircle, CheckCircle2,
  CreditCard, Ticket, ShieldCheck, Printer, ExternalLink, Sparkles
} from 'lucide-react';
import { toast } from 'sonner';
import { apiClient } from '../../lib/api';
import { formatMinorCurrency, printPaymentReceipt } from '../../lib/printableDocument';

const scriptLoadCache = new Map();

function loadExternalGatewayScript(src) {
  if (typeof document === 'undefined') return Promise.reject(new Error('No DOM environment'));
  if (scriptLoadCache.has(src)) return scriptLoadCache.get(src);

  const promise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      resolve(true);
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => {
      scriptLoadCache.delete(src);
      reject(new Error(`Unable to load payment SDK: ${src}`));
    };
    document.head.appendChild(script);
  });

  scriptLoadCache.set(src, promise);
  return promise;
}

export default function BatchCheckoutModal({
  batch,
  student,
  onClose,
  onEnrolled
}) {
  const [passcodeInput, setPasscodeInput] = useState('');
  const [voucherCode, setVoucherCode] = useState('');
  const [appliedVoucher, setAppliedVoucher] = useState('');
  const [paymentConfig, setPaymentConfig] = useState({ paymentsEnabled: false, gateways: [] });
  const [selectedGateway, setSelectedGateway] = useState('');
  const [quote, setQuote] = useState(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [cancellingOrder, setCancellingOrder] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [pendingOrder, setPendingOrder] = useState(null);
  const [completedOrder, setCompletedOrder] = useState(null);

  const policy = String(
    batch?.access_policy ||
    ((Number(batch?.price_paise || 0) > 0) ? 'paid' : (batch?.is_free ? 'free' : 'passcode'))
  ).toLowerCase();
  const isPaidBatch = policy === 'paid' || Number(batch?.price_paise || 0) > 0;
  const isFreeBatch = policy === 'free' && !isPaidBatch;
  const isInviteOnly = policy === 'invite_only' && !isPaidBatch;

  useEffect(() => {
    if (!batch?.id) return;
    setErrorMsg('');
    setCompletedOrder(null);
    setPendingOrder(null);
    setVoucherCode('');
    setAppliedVoucher('');

    if (isPaidBatch) {
      fetchPaymentConfigAndQuote('');
    }
  }, [batch?.id]);

  const fetchPaymentConfigAndQuote = async (codeToApply = '') => {
    try {
      setQuoteLoading(true);
      setErrorMsg('');
      const [cfgRes, quoteRes] = await Promise.all([
        apiClient('/api/payments/config').then((r) => r.ok ? r.json() : null),
        apiClient('/api/payments/quote', {
          method: 'POST',
          body: JSON.stringify({
            batchId: batch.id,
            voucherCode: codeToApply || undefined
          })
        }).then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => ({})) }))
      ]);

      if (cfgRes?.success) {
        setPaymentConfig({
          paymentsEnabled: Boolean(cfgRes.paymentsEnabled),
          gateways: Array.isArray(cfgRes.gateways) ? cfgRes.gateways : []
        });
        if (!selectedGateway && Array.isArray(cfgRes.gateways) && cfgRes.gateways.length > 0) {
          setSelectedGateway(cfgRes.gateways[0].id);
        }
      }

      if (quoteRes?.ok && quoteRes.data?.quote) {
        setQuote(quoteRes.data.quote);
        setAppliedVoucher(codeToApply ? codeToApply.trim().toUpperCase() : '');
        if (codeToApply) {
          toast.success(`Voucher "${codeToApply.trim().toUpperCase()}" applied server-side.`);
        }
      } else if (quoteRes?.data?.error) {
        setErrorMsg(quoteRes.data.error);
        if (codeToApply) {
          setAppliedVoucher('');
        }
      }
    } catch (err) {
      setErrorMsg(err.message || 'Failed to load server pricing quote.');
    } finally {
      setQuoteLoading(false);
    }
  };

  const handleApplyVoucher = async (e) => {
    if (e?.preventDefault) e.preventDefault();
    const cleaned = voucherCode.trim().toUpperCase();
    if (!cleaned) {
      await fetchPaymentConfigAndQuote('');
      return;
    }
    await fetchPaymentConfigAndQuote(cleaned);
  };

  const handleClearVoucher = async () => {
    setVoucherCode('');
    setAppliedVoucher('');
    await fetchPaymentConfigAndQuote('');
  };

  const handleEnrollFreeOrPasscode = async (e) => {
    if (e?.preventDefault) e.preventDefault();
    try {
      setSubmitting(true);
      setErrorMsg('');
      const res = await apiClient(`/api/batches/${batch.id}/enroll`, {
        method: 'POST',
        body: JSON.stringify({
          join_code: isFreeBatch ? undefined : passcodeInput.trim()
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        toast.success(`Enrolled in ${batch.title}!`);
        if (onEnrolled) await onEnrolled(batch.id);
        onClose();
      } else {
        setErrorMsg(data.error || 'Could not enroll in batch.');
      }
    } catch (err) {
      setErrorMsg(err.message || 'Enrollment request failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReconcileOrder = async (targetOrderId) => {
    const id = targetOrderId || pendingOrder?.id;
    if (!id) return;
    try {
      setReconciling(true);
      setErrorMsg('');
      const res = await apiClient(`/api/payments/orders/${id}/reconcile`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.reconciledStatus === 'verified' && data.order) {
        setCompletedOrder(data.order);
        setPendingOrder(null);
        toast.success('Payment verified and batch unlocked!');
        if (onEnrolled) await onEnrolled(batch.id);
      } else {
        setErrorMsg(data.message || data.error || 'Payment is still awaiting gateway confirmation.');
      }
    } catch (err) {
      setErrorMsg(err.message || 'Reconciliation check failed.');
    } finally {
      setReconciling(false);
    }
  };

  const handleCancelPendingOrder = async () => {
    if (!pendingOrder?.id) return;
    try {
      setCancellingOrder(true);
      setErrorMsg('');
      const res = await apiClient(`/api/payments/orders/${pendingOrder.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setPendingOrder(null);
        toast.info('Pending order cancelled and any voucher reservation released.');
      } else {
        setErrorMsg(data.error || 'Could not cancel pending order.');
      }
    } catch (err) {
      setErrorMsg(err.message || 'Failed to cancel pending order.');
    } finally {
      setCancellingOrder(false);
    }
  };

  const handleCheckout = async () => {
    try {
      setSubmitting(true);
      setErrorMsg('');

      const orderRes = await apiClient('/api/payments/create-order', {
        method: 'POST',
        body: JSON.stringify({
          batchId: batch.id,
          gateway: selectedGateway || undefined,
          voucherCode: appliedVoucher || undefined,
          returnUrl: `${window.location.origin}/student/dashboard`
        })
      });
      const orderJson = await orderRes.json().catch(() => ({}));

      if (!orderRes.ok || !orderJson.success) {
        setErrorMsg(orderJson.error || 'Failed to initialize secure checkout order.');
        return;
      }

      // Case 1: 100% Superadmin Fee Waiver (total = 0)
      if (orderJson.instantEnrolled && orderJson.order) {
        setCompletedOrder(orderJson.order);
        toast.success('100% fee waiver applied! Batch unlocked with official receipt.');
        if (onEnrolled) await onEnrolled(batch.id);
        return;
      }

      const createdOrder = orderJson.order;
      const checkout = orderJson.checkout || {};
      setPendingOrder(createdOrder);

      // Case 2: Razorpay Official SDK (GPay, Paytm, PhonePe, UPI, Cards, NetBanking)
      if (checkout.gateway === 'razorpay') {
        await loadExternalGatewayScript('https://checkout.razorpay.com/v1/checkout.js');
        if (!window.Razorpay) {
          throw new Error('Razorpay checkout SDK did not initialize.');
        }

        const rzp = new window.Razorpay({
          key: checkout.keyId,
          amount: checkout.amountPaise,
          currency: checkout.currency,
          name: 'AegisCBT Institutional Portal',
          description: batch.title,
          order_id: checkout.orderId,
          prefill: checkout.prefill || {
            name: student?.full_name || '',
            email: student?.email || '',
            contact: student?.phone || ''
          },
          notes: {
            receipt_no: createdOrder.receipt_no,
            batch_id: batch.id
          },
          theme: { color: '#06b6d4' },
          handler: async (response) => {
            try {
              setSubmitting(true);
              const verifyRes = await apiClient('/api/payments/verify', {
                method: 'POST',
                body: JSON.stringify({
                  orderId: createdOrder.id,
                  razorpay_order_id: response.razorpay_order_id,
                  razorpay_payment_id: response.razorpay_payment_id,
                  razorpay_signature: response.razorpay_signature
                })
              });
              const verifyJson = await verifyRes.json().catch(() => ({}));
              if (verifyRes.ok && verifyJson.success) {
                setCompletedOrder(verifyJson.order);
                setPendingOrder(null);
                toast.success('Payment verified cryptographically! Batch access unlocked.');
                if (onEnrolled) await onEnrolled(batch.id);
              } else {
                setErrorMsg(verifyJson.error || 'Server payment verification failed. Use Reconcile below if debited.');
              }
            } catch (vErr) {
              setErrorMsg(vErr.message || 'Verification request failed.');
            } finally {
              setSubmitting(false);
            }
          },
          modal: {
            ondismiss: () => {
              setSubmitting(false);
              toast.info('Checkout closed. If UPI payment completed, click Verify Pending Order.');
            }
          }
        });
        rzp.on('payment.failed', (resp) => {
          setSubmitting(false);
          setErrorMsg(resp?.error?.description || 'Payment failed or cancelled at gateway.');
        });
        rzp.open();
        return;
      }

      // Case 3: Cashfree Drop-in SDK v3
      if (checkout.gateway === 'cashfree') {
        await loadExternalGatewayScript('https://sdk.cashfree.com/js/v3/cashfree.js');
        if (!window.Cashfree) {
          throw new Error('Cashfree SDK did not initialize.');
        }
        const cfMode = (checkout.mode === 'production' || checkout.mode === 'live') ? 'production' : 'sandbox';
        const cf = window.Cashfree({ mode: cfMode });
        const cfResult = await cf.checkout({
          paymentSessionId: checkout.paymentSessionId,
          redirectTarget: '_modal'
        });
        if (cfResult?.error) {
          throw new Error(cfResult.error.message || 'Cashfree checkout did not complete.');
        }
        await handleReconcileOrder(createdOrder.id);
        return;
      }

      // Case 4: Stripe Hosted Checkout Session (same-tab redirect with strict host & protocol validation)
      if (checkout.gateway === 'stripe' && checkout.checkoutUrl) {
        let parsedCheckout = null;
        try {
          parsedCheckout = new URL(String(checkout.checkoutUrl).trim());
        } catch (_) {}
        const host = parsedCheckout?.hostname?.toLowerCase() || '';
        const isSafeStripeHost =
          parsedCheckout?.protocol === 'https:' &&
          (host === 'checkout.stripe.com' || (host.endsWith('.stripe.com') && host.length > '.stripe.com'.length));
        if (!isSafeStripeHost) {
          throw new Error('Blocked unsafe checkout redirect URL returned from gateway.');
        }
        window.location.assign(parsedCheckout.toString());
        return;
      }

      setErrorMsg('Unsupported gateway response returned from server.');
    } catch (err) {
      setErrorMsg(err.message || 'Checkout initialization failed.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!batch) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#10131A] border border-white/[0.12] rounded-2xl max-w-lg w-full p-6 shadow-2xl relative max-h-[92vh] overflow-y-auto">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close enrollment dialog"
          className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Success Receipt View */}
        {completedOrder ? (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-white">Batch Access Activated</h3>
                <p className="text-xs text-slate-400">{batch.title}</p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[#0B0E14] border border-emerald-500/25 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-400">Receipt No</span>
                <span className="font-mono font-semibold text-emerald-300">{completedOrder.receipt_no}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Gateway / Mode</span>
                <span className="font-mono text-white uppercase">{completedOrder.gateway}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Amount Verified</span>
                <span className="font-mono font-bold text-white">
                  {formatMinorCurrency(completedOrder.total_paise, completedOrder.currency)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Status</span>
                <span className="font-mono text-emerald-400 uppercase">{completedOrder.status}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => printPaymentReceipt({ order: completedOrder })}
                className="aegis-btn-secondary"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print QR Receipt</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="aegis-btn-primary"
              >
                <span>Open Batch Workspace</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Header */}
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400 shrink-0">
                {isPaidBatch ? <CreditCard className="w-4 h-4" /> : isFreeBatch ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
              </div>
              <div className="min-w-0 pr-6">
                <h3 className="text-base font-semibold text-white truncate">
                  {isPaidBatch ? 'Enroll & Checkout' : isFreeBatch ? 'Activate Open Batch' : 'Unlock Academic Batch'}
                </h3>
                <p className="text-xs text-slate-400 truncate">
                  {batch.title} {batch.class_name ? `· ${batch.class_name}` : ''}
                </p>
              </div>
            </div>

            {/* MODE 1: Free Open Batch */}
            {isFreeBatch && (
              <div className="space-y-4">
                <p className="text-xs text-slate-300 leading-relaxed">
                  This cohort is configured as Open Access. Activating enrollment immediately unlocks live classes, practice drills, study notes, and scheduled tests.
                </p>
                {errorMsg && (
                  <p className="text-rose-400 text-xs flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{errorMsg}</span>
                  </p>
                )}
                <div className="flex justify-end gap-2.5 pt-2">
                  <button type="button" onClick={onClose} className="aegis-btn-secondary">Cancel</button>
                  <button
                    type="button"
                    onClick={handleEnrollFreeOrPasscode}
                    disabled={submitting}
                    className="aegis-btn-primary"
                  >
                    {submitting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Unlock className="w-3.5 h-3.5" />}
                    <span>{submitting ? 'Activating…' : 'Activate Open Access'}</span>
                  </button>
                </div>
              </div>
            )}

            {/* MODE 2: Invite Only */}
            {isInviteOnly && (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-[#0B0E14] border border-white/[0.08] text-xs text-slate-300 leading-relaxed">
                  Self-enrollment is disabled for this cohort (<span className="font-mono text-amber-300">invite_only</span>). Contact your institution administrator to be added manually to the roster.
                </div>
                <div className="flex justify-end">
                  <button type="button" onClick={onClose} className="aegis-btn-secondary">Close</button>
                </div>
              </div>
            )}

            {/* MODE 3: Passcode Batch */}
            {!isPaidBatch && !isFreeBatch && !isInviteOnly && (
              <form onSubmit={handleEnrollFreeOrPasscode} className="space-y-4">
                <p className="text-xs text-slate-400 leading-relaxed">
                  Enter the official batch join passcode provided in your admission record to verify and activate enrollment.
                </p>
                <div className="relative">
                  <Key className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={passcodeInput}
                    onChange={(e) => setPasscodeInput(e.target.value)}
                    placeholder="Enter Join Passcode"
                    className="aegis-input pl-10 font-mono"
                    autoFocus
                  />
                </div>
                {errorMsg && (
                  <p className="text-rose-400 text-xs flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{errorMsg}</span>
                  </p>
                )}
                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <button type="button" onClick={onClose} className="aegis-btn-secondary">Cancel</button>
                  <button
                    type="submit"
                    disabled={submitting || !passcodeInput.trim()}
                    className="aegis-btn-primary"
                  >
                    {submitting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Unlock className="w-3.5 h-3.5" />}
                    <span>{submitting ? 'Verifying…' : 'Unlock Batch'}</span>
                  </button>
                </div>
              </form>
            )}

            {/* MODE 4: Paid Batch + Server Quote + Voucher + Multi-Gateway Checkout */}
            {isPaidBatch && (
              <div className="space-y-4">
                {/* Authoritative Server Pricing Card */}
                <div className="p-4 rounded-xl bg-[#0B0E14] border border-white/[0.08] space-y-2 text-xs">
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 uppercase tracking-wider pb-1.5 border-b border-white/[0.06]">
                    <span className="flex items-center gap-1.5 text-cyan-300">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Server-Verified Pricing
                    </span>
                    {batch.access_duration_days ? <span>{batch.access_duration_days}d Access</span> : <span>Cohort Validity</span>}
                  </div>

                  {quoteLoading && !quote ? (
                    <p className="text-slate-400 py-2">Calculating verified fee breakdown...</p>
                  ) : (
                    <>
                      <div className="flex justify-between text-slate-300 pt-1">
                        <span>Base Batch Fee</span>
                        <span className="font-mono">
                          {formatMinorCurrency(quote?.subtotalPaise ?? batch.price_paise, quote?.currency || batch.currency)}
                        </span>
                      </div>
                      {(quote?.discountPaise || 0) > 0 && (
                        <div className="flex justify-between text-emerald-400">
                          <span>Voucher Discount {appliedVoucher ? `(${appliedVoucher})` : ''}</span>
                          <span className="font-mono">-{formatMinorCurrency(quote.discountPaise, quote.currency)}</span>
                        </div>
                      )}
                      {(quote?.taxPaise || 0) > 0 && (
                        <div className="flex justify-between text-slate-400">
                          <span>Tax / GST ({quote?.taxPercent || batch.tax_percent || 0}%)</span>
                          <span className="font-mono">{formatMinorCurrency(quote.taxPaise, quote.currency)}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-sm font-bold text-white pt-2 border-t border-white/[0.08]">
                        <span>Total Payable</span>
                        <span className="font-mono text-cyan-300">
                          {formatMinorCurrency(quote?.totalPaise ?? batch.price_paise, quote?.currency || batch.currency)}
                        </span>
                      </div>
                    </>
                  )}
                </div>

                {/* Superadmin Voucher Code Box */}
                <form onSubmit={handleApplyVoucher} className="space-y-2">
                  <label className="block text-[11px] font-medium text-slate-400">
                    Institutional Discount / Fee-Waiver Voucher (Optional)
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Ticket className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={voucherCode}
                        onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
                        placeholder="Enter voucher code"
                        className="aegis-input pl-9 font-mono text-xs uppercase"
                      />
                    </div>
                    {appliedVoucher ? (
                      <button type="button" onClick={handleClearVoucher} className="aegis-btn-secondary text-xs">
                        Clear
                      </button>
                    ) : (
                      <button
                        type="submit"
                        disabled={quoteLoading || !voucherCode.trim()}
                        className="aegis-btn-secondary text-xs"
                      >
                        {quoteLoading ? 'Checking...' : 'Apply'}
                      </button>
                    )}
                  </div>
                </form>

                {/* Payment Method / Optionality Banner */}
                {quote?.isZeroPayableWaiver ? (
                  <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200 flex items-start gap-2.5">
                    <Sparkles className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-white">100% Fee Waiver Verified</p>
                      <p className="text-emerald-200/80 mt-0.5">No gateway charge is required. Activate instant batch enrollment and generate your receipt.</p>
                    </div>
                  </div>
                ) : paymentConfig.paymentsEnabled ? (
                  <div className="space-y-2">
                    <label className="block text-[11px] font-medium text-slate-400">Select Payment Channel</label>
                    <div className="space-y-2">
                      {paymentConfig.gateways.map((gw) => (
                        <button
                          key={gw.id}
                          type="button"
                          onClick={() => setSelectedGateway(gw.id)}
                          className={`w-full p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between ${
                            selectedGateway === gw.id
                              ? 'bg-cyan-500/10 border-cyan-400/50 text-white'
                              : 'bg-[#0B0E14] border-white/[0.08] text-slate-300 hover:border-white/20'
                          }`}
                        >
                          <div>
                            <p className="text-xs font-semibold">{gw.label}</p>
                            <p className="text-[11px] text-slate-400 mt-0.5">
                              {(gw.supportedMethods || []).join(' · ')}
                            </p>
                          </div>
                          <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-white/[0.06] text-slate-300">
                            {gw.mode}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200 leading-relaxed">
                    Online payment gateways are not configured on this server. Contact your institution administrator for manual enrollment, or apply a Super-Admin 100% waiver voucher code above.
                  </div>
                )}

                {errorMsg && (
                  <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {/* Pending UPI / Gateway Fallback Reconcile Action */}
                {pendingOrder && (
                  <div className="p-3 rounded-xl bg-[#0B0E14] border border-cyan-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <p className="font-medium text-white">Order Created: <span className="font-mono text-cyan-300">{pendingOrder.receipt_no}</span></p>
                      <p className="text-slate-400 text-[11px]">Already paid via UPI / bank app? Reconcile status directly with gateway, or cancel to switch method.</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleReconcileOrder(pendingOrder.id)}
                        disabled={reconciling || cancellingOrder}
                        className="aegis-btn-secondary text-xs"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${reconciling ? 'animate-spin' : ''}`} />
                        <span>{reconciling ? 'Checking...' : 'Verify Status'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleCancelPendingOrder}
                        disabled={reconciling || cancellingOrder}
                        className="aegis-btn-secondary text-xs text-rose-300 border-rose-500/30 hover:bg-rose-500/10"
                      >
                        <span>{cancellingOrder ? 'Cancelling...' : 'Cancel Order'}</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <button type="button" onClick={onClose} className="aegis-btn-secondary">Cancel</button>
                  {(quote?.isZeroPayableWaiver || paymentConfig.paymentsEnabled) && (
                    <button
                      type="button"
                      onClick={handleCheckout}
                      disabled={submitting || quoteLoading}
                      className="aegis-btn-primary"
                    >
                      {submitting ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : quote?.isZeroPayableWaiver ? (
                        <Unlock className="w-3.5 h-3.5" />
                      ) : selectedGateway === 'stripe' ? (
                        <ExternalLink className="w-3.5 h-3.5" />
                      ) : (
                        <CreditCard className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {submitting
                          ? 'Processing…'
                          : quote?.isZeroPayableWaiver
                            ? 'Activate 100% Waiver'
                            : `Pay ${formatMinorCurrency(quote?.totalPaise ?? batch.price_paise, quote?.currency || batch.currency)}`}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
