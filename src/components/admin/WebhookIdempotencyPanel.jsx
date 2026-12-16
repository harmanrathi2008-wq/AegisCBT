import React, { useMemo, useState } from 'react';
import {
  Search,
  Download,
  Copy,
  Check,
  X,
  Eye,
  ShieldCheck,
  ShieldAlert,
  RotateCcw,
  Webhook
} from 'lucide-react';
import {
  formatRelativeTimestamp,
  formatMinorCurrency,
  buildWebhookLogsCsv,
  describeWebhookOutcome
} from '@/lib/paymentAnalyticsLogic';

const OUTCOME_TEXT_CLASS = {
  emerald: 'text-emerald-400',
  cyan: 'text-cyan-400',
  amber: 'text-amber-400',
  rose: 'text-rose-400',
  slate: 'text-slate-300'
};

export default function WebhookIdempotencyPanel({
  data,
  loading,
  gatewayFilter,
  setGatewayFilter,
  outcomeFilter,
  setOutcomeFilter,
  duplicatesOnly,
  setDuplicatesOnly,
  searchQuery,
  setSearchQuery
}) {
  const [selectedLog, setSelectedLog] = useState(null);
  const [copiedField, setCopiedField] = useState(null);

  const summary = data?.summary || {};
  const logs = useMemo(() => (Array.isArray(data?.logs) ? data.logs : []), [data]);
  const idempotencyRecords = useMemo(
    () => (Array.isArray(data?.idempotencyRecords) ? data.idempotencyRecords : []),
    [data]
  );

  const handleCopy = async (label, value) => {
    try {
      await navigator.clipboard.writeText(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
      setCopiedField(label);
      setTimeout(() => setCopiedField(null), 1600);
    } catch (_) {}
  };

  const handleExportCsv = () => {
    if (!logs.length) return;
    const csv = buildWebhookLogsCsv(logs);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `webhook-logs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* KPI Grid (Single-Elevation, Tabular Numerals) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="p-4 rounded-xl bg-[#0B0F17] border border-white/[0.08]">
          <p className="text-[11px] font-medium text-slate-400">Deliveries Logged</p>
          <p className="text-2xl font-bold text-white mt-1 font-mono tabular-nums">
            {summary.totalDeliveriesObserved ?? 0}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {summary.ledgerEventsPersisted ?? 0} in ledger
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#0B0F17] border border-white/[0.08]">
          <p className="text-[11px] font-medium text-slate-400">Verified &amp; Settled</p>
          <p className="text-2xl font-bold text-emerald-400 mt-1 font-mono tabular-nums">
            {summary.verifiedCount ?? 0}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">Valid raw-bytes HMAC</p>
        </div>

        <div className="p-4 rounded-xl bg-[#0B0F17] border border-white/[0.08]">
          <p className="text-[11px] font-medium text-slate-400">Idempotency Replays</p>
          <p className="text-2xl font-bold text-cyan-400 mt-1 font-mono tabular-nums">
            {summary.duplicateReplaysBlocked ?? 0}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {summary.orderIdempotencyConflicts ?? 0} order lock hits
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#0B0F17] border border-white/[0.08]">
          <p className="text-[11px] font-medium text-slate-400">Signature Rejections</p>
          <p className="text-2xl font-bold text-rose-400 mt-1 font-mono tabular-nums">
            {summary.signatureFailuresBlocked ?? 0}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">HTTP 401 fail-closed</p>
        </div>

        <div className="p-4 rounded-xl bg-[#0B0F17] border border-white/[0.08] col-span-2 lg:col-span-1">
          <p className="text-[11px] font-medium text-slate-400">Tamper / Unmatched</p>
          <p className="text-2xl font-bold text-amber-400 mt-1 font-mono tabular-nums">
            {(summary.amountOrTamperBlocked ?? 0) + (summary.unmatchedCount ?? 0)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {summary.amountOrTamperBlocked ?? 0} mismatch · {summary.unmatchedCount ?? 0} unmatched
          </p>
        </div>
      </div>

      {/* Schema Notice when Migration 44 is optional */}
      {data && !data.schemaExtended && (
        <div className="px-4 py-2.5 rounded-xl bg-[#0B0F17] border border-amber-500/30 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <span>
            Running on Migration 41 ledger + live runtime buffer. Apply <code className="font-mono text-amber-300">supabase/migrations/44_webhook_delivery_logs_and_telemetry.sql</code> to persist failed/replay raw headers across server restarts.
          </span>
        </div>
      )}

      {data?.truncated && (
        <div className="px-4 py-2 rounded-xl bg-[#0B0F17] border border-cyan-500/30 text-xs text-cyan-200">
          Showing the latest 200 persisted records from the database; older deliveries exist beyond this inspection window.
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="p-3.5 rounded-xl bg-[#0B0F17] border border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search event ID, receipt, IP, SHA-256..."
              aria-label="Filter webhook logs"
              className="w-full bg-black/50 border border-white/[0.1] rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500/60"
            />
          </div>

          <select
            aria-label="Filter by gateway"
            value={gatewayFilter}
            onChange={(e) => setGatewayFilter(e.target.value)}
            className="bg-black/50 border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500/60 cursor-pointer"
          >
            <option value="all">All Gateways</option>
            <option value="razorpay">Razorpay</option>
            <option value="cashfree">Cashfree</option>
            <option value="stripe">Stripe</option>
          </select>

          <select
            aria-label="Filter by delivery outcome"
            value={outcomeFilter}
            onChange={(e) => setOutcomeFilter(e.target.value)}
            className="bg-black/50 border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500/60 cursor-pointer"
          >
            <option value="all">All Outcomes</option>
            <option value="verified">Verified</option>
            <option value="verified_s2s">S2S Verified</option>
            <option value="duplicate_replay">Duplicate Replay</option>
            <option value="signature_failed">Signature Failed</option>
            <option value="amount_mismatch">Amount Mismatch</option>
            <option value="unmatched_order">Unmatched Order</option>
            <option value="revoked">Revoked / Refunded</option>
            <option value="malformed_json">Malformed JSON</option>
          </select>

          <button
            type="button"
            onClick={() => setDuplicatesOnly(!duplicatesOnly)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
              duplicatesOnly
                ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                : 'bg-black/40 text-slate-400 border-white/[0.08] hover:text-slate-200'
            }`}
          >
            Replays Only
          </button>
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          disabled={!logs.length}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 border border-white/[0.1] disabled:opacity-40 cursor-pointer whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          Export CSV
        </button>
      </div>

      {/* Raw Webhook Deliveries Table */}
      <div className="rounded-xl bg-[#0B0F17] border border-white/[0.08] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">Raw Server-Side Webhook Deliveries</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Select any delivery row to inspect the redacted raw payload JSON, headers, and SHA-256 digest.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-400 tabular-nums">{logs.length} rows</span>
        </div>

        {loading && !data ? (
          <div className="p-4 space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-10 rounded bg-white/[0.03] animate-pulse" />
            ))}
          </div>
        ) : logs.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Webhook className="w-7 h-7 text-slate-600 mx-auto" />
            <p className="text-sm font-medium text-slate-300">No webhook deliveries recorded</p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Live Razorpay, Cashfree, or Stripe webhook requests and blocked replay attempts will appear here automatically as they hit <code className="font-mono text-slate-400">/api/payments/webhooks/:gateway</code>.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] font-medium text-slate-400 bg-black/30">
                  <th className="py-2.5 px-3">Timestamp</th>
                  <th className="py-2.5 px-3">Gateway</th>
                  <th className="py-2.5 px-3">Event &amp; ID</th>
                  <th className="py-2.5 px-3">Outcome</th>
                  <th className="py-2.5 px-3">HMAC</th>
                  <th className="py-2.5 px-3">Order / Receipt</th>
                  <th className="py-2.5 px-3 text-right">Amount</th>
                  <th className="py-2.5 px-3 text-right">HTTP / ms</th>
                  <th className="py-2.5 px-3 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {logs.map((row) => {
                  const outcomeInfo = describeWebhookOutcome(row.outcome);
                  const toneCls = OUTCOME_TEXT_CLASS[outcomeInfo.tone] || OUTCOME_TEXT_CLASS.slate;
                  const isSelected = selectedLog?.id === row.id;
                  return (
                    <tr
                      key={row.id}
                      onClick={() => setSelectedLog(row)}
                      className={`h-10 transition-colors cursor-pointer ${
                        isSelected ? 'bg-cyan-500/10' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-300 whitespace-nowrap tabular-nums">
                        {formatRelativeTimestamp(row.created_at)}
                      </td>
                      <td className="py-2 px-3 font-mono uppercase text-[11px] text-white whitespace-nowrap">
                        {row.gateway}
                      </td>
                      <td className="py-2 px-3 max-w-[230px]">
                        <div className="font-mono text-[11px] text-slate-200 truncate">{row.event_type || 'unknown'}</div>
                        <div className="font-mono text-[10px] text-slate-500 truncate">
                          {row.gateway_event_id || row.raw_payload_sha256?.slice(0, 16) || '—'}
                        </div>
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span className={`font-medium ${toneCls}`}>{outcomeInfo.label}</span>
                        {Number(row.replay_count || 0) > 0 && (
                          <span className="ml-1.5 text-[10px] font-mono text-cyan-400 tabular-nums">
                            ×{row.replay_count + 1}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        {row.signature_valid ? (
                          <span className="inline-flex items-center gap-1 text-emerald-400 font-mono text-[11px]">
                            <ShieldCheck className="w-3.5 h-3.5" /> Valid
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-rose-400 font-mono text-[11px]">
                            <ShieldAlert className="w-3.5 h-3.5" /> Failed
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-300 whitespace-nowrap">
                        {row.receipt_no || (row.order_id ? row.order_id.slice(0, 8) : '—')}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-white text-right whitespace-nowrap tabular-nums">
                        {row.amount_paise != null ? formatMinorCurrency(row.amount_paise, row.currency || 'INR') : '—'}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-400 text-right whitespace-nowrap tabular-nums">
                        {row.http_status}
                        {row.processing_ms != null ? ` · ${row.processing_ms}ms` : ''}
                      </td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedLog(row);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-cyan-300 hover:bg-cyan-500/15 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Raw
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Dedicated Idempotency Replay Records Table */}
      <div className="rounded-xl bg-[#0B0F17] border border-white/[0.08] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <RotateCcw className="w-4 h-4 text-cyan-400" />
              Idempotency Replay &amp; Conflict Ledger
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Duplicate webhook deliveries, order-lock conflicts (23505), and idempotent verify-payment hits intercepted without double credit.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-400 tabular-nums">{idempotencyRecords.length} records</span>
        </div>

        {idempotencyRecords.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No idempotency replays or duplicate checkout lock conflicts observed yet.
          </div>
        ) : (
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] font-medium text-slate-400 bg-black/30">
                  <th className="py-2.5 px-3">Timestamp</th>
                  <th className="py-2.5 px-3">Scope</th>
                  <th className="py-2.5 px-3">Gateway</th>
                  <th className="py-2.5 px-3">Idempotency Key</th>
                  <th className="py-2.5 px-3">Receipt</th>
                  <th className="py-2.5 px-3 text-right">Replays</th>
                  <th className="py-2.5 px-3">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {idempotencyRecords.map((rec) => (
                  <tr key={rec.id} className="h-10 hover:bg-white/[0.03]">
                    <td className="py-2 px-3 font-mono text-[11px] text-slate-300 whitespace-nowrap tabular-nums">
                      {formatRelativeTimestamp(rec.created_at)}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] text-cyan-300 whitespace-nowrap">
                      {rec.scope}
                    </td>
                    <td className="py-2 px-3 font-mono uppercase text-[11px] text-white whitespace-nowrap">
                      {rec.gateway}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] text-slate-300 max-w-[220px] truncate">
                      {rec.idempotency_key}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] text-slate-300 whitespace-nowrap">
                      {rec.receipt_no || '—'}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] text-amber-300 text-right whitespace-nowrap tabular-nums">
                      {rec.replay_sequence}
                    </td>
                    <td className="py-2 px-3 text-slate-400 max-w-sm truncate">
                      {rec.reason}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Raw Payload & Headers Slide-Over Inspector */}
      {selectedLog && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex justify-end"
          onClick={() => setSelectedLog(null)}
        >
          <div
            role="dialog"
            aria-label="Raw webhook delivery inspector"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl h-full bg-[#090D16] border-l border-white/[0.1] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-mono uppercase text-cyan-400">
                  {selectedLog.gateway} · {selectedLog.source}
                </p>
                <h4 className="text-sm font-semibold text-white truncate mt-0.5">
                  {selectedLog.event_type || 'Webhook Delivery'} ({selectedLog.gateway_event_id || selectedLog.id})
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                aria-label="Close inspector"
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar p-5 space-y-5 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 font-mono">
                <div className="p-3 rounded-lg bg-black/50 border border-white/[0.06]">
                  <span className="text-[10px] text-slate-500 block">Outcome / HTTP</span>
                  <span className="text-white mt-0.5 block">
                    {describeWebhookOutcome(selectedLog.outcome).label} ({selectedLog.http_status})
                  </span>
                </div>
                <div className="p-3 rounded-lg bg-black/50 border border-white/[0.06]">
                  <span className="text-[10px] text-slate-500 block">Source IP</span>
                  <span className="text-slate-200 mt-0.5 block truncate">{selectedLog.source_ip || '—'}</span>
                </div>
                <div className="p-3 rounded-lg bg-black/50 border border-white/[0.06]">
                  <span className="text-[10px] text-slate-500 block">Receipt / Order</span>
                  <span className="text-slate-200 mt-0.5 block truncate">
                    {selectedLog.receipt_no || selectedLog.order_id || 'Unmatched'}
                  </span>
                </div>
              </div>

              {selectedLog.error_reason && (
                <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-200">
                  <span className="text-[10px] font-mono uppercase text-rose-400 block mb-0.5">Handler Note</span>
                  {selectedLog.error_reason}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-medium text-slate-400">Raw Body SHA-256 Digest</span>
                  <button
                    type="button"
                    onClick={() => handleCopy('sha', selectedLog.raw_payload_sha256 || '')}
                    className="inline-flex items-center gap-1 text-[11px] text-cyan-300 hover:underline cursor-pointer"
                  >
                    {copiedField === 'sha' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedField === 'sha' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-black/60 border border-white/[0.06] font-mono text-[11px] text-emerald-300 break-all whitespace-pre-wrap">
                  {selectedLog.raw_payload_sha256 || '—'}
                </pre>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-medium text-slate-400">Redacted Request Headers</span>
                  <button
                    type="button"
                    onClick={() => handleCopy('headers', selectedLog.headers_redacted || {})}
                    className="inline-flex items-center gap-1 text-[11px] text-cyan-300 hover:underline cursor-pointer"
                  >
                    {copiedField === 'headers' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedField === 'headers' ? 'Copied' : 'Copy JSON'}
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-black/60 border border-white/[0.06] font-mono text-[11px] text-slate-300 overflow-x-auto">
                  {JSON.stringify(selectedLog.headers_redacted || {}, null, 2)}
                </pre>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-medium text-slate-400">Raw Server-Received Payload (Secrets Redacted)</span>
                  <button
                    type="button"
                    onClick={() => handleCopy('payload', selectedLog.raw_payload_redacted || {})}
                    className="inline-flex items-center gap-1 text-[11px] text-cyan-300 hover:underline cursor-pointer"
                  >
                    {copiedField === 'payload' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedField === 'payload' ? 'Copied' : 'Copy JSON'}
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-black/60 border border-white/[0.06] font-mono text-[11px] text-cyan-100 overflow-x-auto max-h-80 custom-scrollbar">
                  {selectedLog.raw_payload_redacted
                    ? JSON.stringify(selectedLog.raw_payload_redacted, null, 2)
                    : '// No raw JSON snapshot stored for this historical ledger entry'}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
