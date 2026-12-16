import React, { useMemo, useState } from 'react';
import { Ticket, Search, Plus } from 'lucide-react';
import { formatMinorCurrency, formatRelativeTimestamp } from '@/lib/paymentAnalyticsLogic';

const STATUS_CLASS = {
  active: 'text-emerald-400',
  paused: 'text-slate-400',
  expired: 'text-amber-400',
  exhausted: 'text-rose-400'
};

export default function VoucherAnalyticsPanel({ data, loading, onGoToBatches }) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const summary = data?.summary || {};
  const byCurrency = Array.isArray(data?.byCurrency) ? data.byCurrency : [];
  const byDiscountType = Array.isArray(data?.byDiscountType) ? data.byDiscountType : [];
  const vouchers = useMemo(() => (Array.isArray(data?.vouchers) ? data.vouchers : []), [data]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vouchers.filter((v) => {
      if (statusFilter !== 'all' && v.status !== statusFilter) return false;
      if (!q) return true;
      return [v.code_preview, v.description, v.batch_title, v.discount_type]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [vouchers, search, statusFilter]);

  return (
    <div className="space-y-5">
      {data?.truncated && (
        <div className="px-4 py-2 rounded-xl bg-[#0B0F17] border border-cyan-500/30 text-xs text-cyan-200">
          Analytics reached the query window cap (500 vouchers / 2,000 linked records); totals reflect the newest window only.
        </div>
      )}
      {/* Real DB-Derived Voucher KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="p-4 rounded-xl bg-[#0B0F17] border border-white/[0.08]">
          <p className="text-[11px] font-medium text-slate-400">Vouchers Issued</p>
          <p className="text-2xl font-bold text-white mt-1 font-mono tabular-nums">
            {summary.totalIssued ?? 0}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {summary.activeCount ?? 0} active · {summary.pausedCount ?? 0} paused
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#0B0F17] border border-white/[0.08]">
          <p className="text-[11px] font-medium text-slate-400">Redemptions / Capacity</p>
          <p className="text-2xl font-bold text-cyan-400 mt-1 font-mono tabular-nums">
            {summary.totalUsedCount ?? 0} / {summary.totalCapacity ?? 0}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {summary.utilizationPercent ?? 0}% utilization
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#0B0F17] border border-white/[0.08]">
          <p className="text-[11px] font-medium text-slate-400">Order Conversion</p>
          <p className="text-2xl font-bold text-emerald-400 mt-1 font-mono tabular-nums">
            {summary.conversionRatePercent ?? 0}%
          </p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {summary.verifiedOrdersCount ?? 0} settled of {summary.linkedOrdersCount ?? 0} orders
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#0B0F17] border border-white/[0.08]">
          <p className="text-[11px] font-medium text-slate-400">Slot Lifecycle</p>
          <p className="text-2xl font-bold text-white mt-1 font-mono tabular-nums">
            {summary.redeemedCount ?? 0}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {summary.reservedCount ?? 0} reserved · {summary.releasedCount ?? 0} released
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#0B0F17] border border-white/[0.08] col-span-2 lg:col-span-1">
          <p className="text-[11px] font-medium text-slate-400">Expired / Exhausted</p>
          <p className="text-2xl font-bold text-amber-400 mt-1 font-mono tabular-nums">
            {(summary.expiredCount ?? 0) + (summary.exhaustedCount ?? 0)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {summary.expiredCount ?? 0} expired · {summary.exhaustedCount ?? 0} exhausted
          </p>
        </div>
      </div>

      {/* Multi-Currency Financial Breakdown + Discount Type Split */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl bg-[#0B0F17] border border-white/[0.08] overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Settled Voucher Financials (By Currency)</h3>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">{byCurrency.length} currencies</span>
          </div>
          {byCurrency.length === 0 ? (
            <div className="p-6 text-xs text-slate-500 text-center">
              No verified voucher-assisted orders recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[11px] text-slate-400 bg-black/30">
                    <th className="py-2 px-3">Currency</th>
                    <th className="py-2 px-3 text-right">Orders</th>
                    <th className="py-2 px-3 text-right">Gross Subtotal</th>
                    <th className="py-2 px-3 text-right">Discount Granted</th>
                    <th className="py-2 px-3 text-right">Net Collected</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {byCurrency.map((row) => (
                    <tr key={row.currency} className="h-10">
                      <td className="py-2 px-3 font-mono font-semibold text-white">{row.currency}</td>
                      <td className="py-2 px-3 font-mono text-right text-slate-300 tabular-nums">{row.settledOrders}</td>
                      <td className="py-2 px-3 font-mono text-right text-slate-300 tabular-nums">
                        {formatMinorCurrency(row.grossSubtotalPaise, row.currency)}
                      </td>
                      <td className="py-2 px-3 font-mono text-right text-amber-300 tabular-nums">
                        −{formatMinorCurrency(row.discountGrantedPaise, row.currency)}
                      </td>
                      <td className="py-2 px-3 font-mono text-right text-emerald-400 font-semibold tabular-nums">
                        {formatMinorCurrency(row.netCollectedPaise, row.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="rounded-xl bg-[#0B0F17] border border-white/[0.08] overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.06]">
            <h3 className="text-sm font-semibold text-white">Distribution by Discount Mechanism</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] text-slate-400 bg-black/30">
                  <th className="py-2 px-3">Type</th>
                  <th className="py-2 px-3 text-right">Codes</th>
                  <th className="py-2 px-3 text-right">Used / Max</th>
                  <th className="py-2 px-3 text-right">Settled Orders</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {byDiscountType.map((dt) => (
                  <tr key={dt.type} className="h-10">
                    <td className="py-2 px-3 font-mono text-slate-200">
                      {dt.type === 'percent' ? 'Percentage (%)' : dt.type === 'flat_paise' ? 'Flat Amount' : '100% Fee Waiver'}
                    </td>
                    <td className="py-2 px-3 font-mono text-right text-white tabular-nums">{dt.count}</td>
                    <td className="py-2 px-3 font-mono text-right text-cyan-300 tabular-nums">
                      {dt.usedCount} / {dt.maxUses}
                    </td>
                    <td className="py-2 px-3 font-mono text-right text-emerald-400 tabular-nums">{dt.verifiedOrders}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Per-Voucher Performance Ledger */}
      <div className="rounded-xl bg-[#0B0F17] border border-white/[0.08] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">Per-Voucher Performance &amp; Quota Utilization</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Hashed one-way codes shown strictly by preview prefix; zero secret digests exposed.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search code preview or batch..."
                aria-label="Filter vouchers"
                className="w-56 sm:w-64 bg-black/50 border border-white/[0.1] rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500/60"
              />
            </div>
            <select
              aria-label="Filter vouchers by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-black/50 border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs text-slate-200 cursor-pointer"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="paused">Paused</option>
              <option value="expired">Expired</option>
              <option value="exhausted">Exhausted</option>
            </select>
          </div>
        </div>

        {loading && !data ? (
          <div className="p-4 space-y-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-10 rounded bg-white/[0.03] animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <Ticket className="w-7 h-7 text-slate-600 mx-auto" />
            <p className="text-sm font-medium text-slate-300">
              {vouchers.length === 0 ? 'No vouchers created yet' : 'No vouchers match current filters'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {vouchers.length === 0
                ? 'Issue hashed discount or 100% fee-waiver vouchers from Batches & Cohorts to track real conversion and discount impact.'
                : 'Try clearing your search or status filter.'}
            </p>
            {vouchers.length === 0 && typeof onGoToBatches === 'function' && (
              <button
                type="button"
                onClick={onGoToBatches}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/35 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Go to Voucher Creator
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] font-medium text-slate-400 bg-black/30">
                  <th className="py-2.5 px-3">Code Preview</th>
                  <th className="py-2.5 px-3">Rule</th>
                  <th className="py-2.5 px-3">Scope Batch</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Usage / Cap</th>
                  <th className="py-2.5 px-3 text-right">Per Student</th>
                  <th className="py-2.5 px-3 text-right">Discount Granted</th>
                  <th className="py-2.5 px-3 text-right">Net Revenue</th>
                  <th className="py-2.5 px-3 text-right">Last Used</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {filtered.map((v) => (
                  <tr key={v.id} className="h-11 hover:bg-white/[0.03]">
                    <td className="py-2 px-3 font-mono font-semibold text-cyan-300 whitespace-nowrap">
                      {v.code_preview}
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-200 whitespace-nowrap">
                      {v.discount_type === 'full_waiver'
                        ? '100% Waiver'
                        : v.discount_type === 'flat_paise'
                          ? `${formatMinorCurrency(v.discount_value, v.currency || 'INR')} flat`
                          : `${v.discount_value}% off`}
                    </td>
                    <td className="py-2 px-3 text-slate-300 max-w-[180px] truncate">{v.batch_title}</td>
                    <td className={`py-2 px-3 font-mono uppercase text-[11px] whitespace-nowrap ${STATUS_CLASS[v.status] || 'text-slate-300'}`}>
                      {v.status}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <div className="w-20 h-1.5 bg-slate-800 rounded overflow-hidden">
                          <div
                            className="h-full bg-cyan-400"
                            style={{ width: `${Math.min(100, v.utilization_percent || 0)}%` }}
                          />
                        </div>
                        <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                          {v.used_count}/{v.max_uses}
                        </span>
                      </div>
                    </td>
                    <td className="py-2 px-3 font-mono text-right text-slate-300 tabular-nums">
                      {v.per_student_limit}
                    </td>
                    <td className="py-2 px-3 font-mono text-right text-amber-300 tabular-nums whitespace-nowrap">
                      {v.settled_orders_count > 0
                        ? formatMinorCurrency(v.discount_granted_paise, v.currency || 'INR')
                        : '—'}
                    </td>
                    <td className="py-2 px-3 font-mono text-right text-emerald-400 tabular-nums whitespace-nowrap">
                      {v.settled_orders_count > 0
                        ? formatMinorCurrency(v.net_collected_paise, v.currency || 'INR')
                        : '—'}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] text-slate-400 text-right whitespace-nowrap tabular-nums">
                      {formatRelativeTimestamp(v.last_used_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
