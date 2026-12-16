import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Webhook,
  Ticket,
  HardDrive,
  RefreshCw,
  Clock,
  ShieldAlert
} from 'lucide-react';
import { api } from '@/lib/api';
import WebhookIdempotencyPanel from './WebhookIdempotencyPanel';
import VoucherAnalyticsPanel from './VoucherAnalyticsPanel';
import StorageApiAnalyticsPanel from './StorageApiAnalyticsPanel';

const SECTION_TABS = [
  { id: 'webhooks', label: 'Webhooks & Idempotency', Icon: Webhook },
  { id: 'vouchers', label: 'Voucher Analytics', Icon: Ticket },
  { id: 'storage-api', label: 'Storage & API Telemetry', Icon: HardDrive }
];

export default function AdminTelemetryAnalyticsConsole({ onGoToBatches, initialSection = 'webhooks' }) {
  const [section, setSection] = useState(initialSection);
  const [autoRefreshSec, setAutoRefreshSec] = useState(15);
  const [countdown, setCountdown] = useState(15);
  const [loading, setLoading] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [lastSyncedAt, setLastSyncedAt] = useState(null);

  // Webhook log filters
  const [gatewayFilter, setGatewayFilter] = useState('all');
  const [outcomeFilter, setOutcomeFilter] = useState('all');
  const [duplicatesOnly, setDuplicatesOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Datasets (strictly live server responses)
  const [webhookData, setWebhookData] = useState(null);
  const [voucherData, setVoucherData] = useState(null);
  const [storageApiData, setStorageApiData] = useState(null);

  const mountedRef = useRef(true);

  const fetchAllTelemetry = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const qs = new URLSearchParams();
      if (gatewayFilter !== 'all') qs.set('gateway', gatewayFilter);
      if (outcomeFilter !== 'all') qs.set('outcome', outcomeFilter);
      if (duplicatesOnly) qs.set('duplicatesOnly', 'true');
      if (searchQuery.trim()) qs.set('search', searchQuery.trim());
      qs.set('limit', '120');

      const [whRes, vRes, saRes] = await Promise.all([
        api.superadmin.getWebhookLogs(qs.toString()),
        api.superadmin.getVoucherAnalytics(),
        api.superadmin.getStorageApiAnalytics()
      ]);

      if (!mountedRef.current) return;

      if (whRes.status === 403 || vRes.status === 403 || saRes.status === 403) {
        setForbidden(true);
        return;
      }
      setForbidden(false);

      const [whJson, vJson, saJson] = await Promise.all([
        whRes.ok ? whRes.json().catch(() => null) : null,
        vRes.ok ? vRes.json().catch(() => null) : null,
        saRes.ok ? saRes.json().catch(() => null) : null
      ]);

      if (!mountedRef.current) return;

      if (whJson?.success) setWebhookData(whJson);
      if (vJson?.success) setVoucherData(vJson);
      if (saJson?.success) setStorageApiData(saJson);

      if (!whRes.ok && !vRes.ok && !saRes.ok) {
        setErrorMsg('Unable to reach telemetry endpoints. Confirm server connectivity and session permissions.');
      } else {
        setLastSyncedAt(new Date().toISOString());
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMsg(err?.message || 'Failed to fetch live telemetry.');
    } finally {
      if (mountedRef.current) {
        setLoading(false);
        setCountdown(autoRefreshSec);
      }
    }
  }, [gatewayFilter, outcomeFilter, duplicatesOnly, searchQuery, autoRefreshSec]);

  useEffect(() => {
    mountedRef.current = true;
    fetchAllTelemetry();
    return () => {
      mountedRef.current = false;
    };
  }, [fetchAllTelemetry]);

  useEffect(() => {
    if (!autoRefreshSec || autoRefreshSec <= 0) {
      setCountdown(0);
      return;
    }
    setCountdown(autoRefreshSec);
    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          fetchAllTelemetry();
          return autoRefreshSec;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [autoRefreshSec, fetchAllTelemetry]);

  if (forbidden) {
    return (
      <div className="p-8 rounded-xl bg-[#0B0F17] border border-rose-500/30 text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-rose-400 mx-auto" />
        <h3 className="text-base font-semibold text-white">Super-Admin Clearance Required</h3>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          Raw payment webhook logs, idempotency replay ledgers, voucher analytics, and server storage telemetry require <code className="font-mono text-rose-300">super_admin</code> authorization.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Header & Live Refresh Controls */}
      <div className="p-4 rounded-xl bg-[#0B0F17] border border-white/[0.08] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {SECTION_TABS.map(({ id, label, Icon }) => {
            const active = section === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSection(id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/35'
                    : 'text-slate-400 hover:text-white hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                {label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            Synced: {lastSyncedAt ? new Date(lastSyncedAt).toLocaleTimeString() : '—'}
          </span>

          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-black/50 border border-white/[0.1] text-xs text-slate-300">
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            <select
              aria-label="Live refresh cadence"
              value={autoRefreshSec}
              onChange={(e) => setAutoRefreshSec(Number(e.target.value))}
              className="bg-transparent text-slate-200 focus:outline-none cursor-pointer"
            >
              <option value={0} className="bg-slate-900">Auto: Off</option>
              <option value={10} className="bg-slate-900">Auto: 10s</option>
              <option value={15} className="bg-slate-900">Auto: 15s</option>
              <option value={30} className="bg-slate-900">Auto: 30s</option>
              <option value={60} className="bg-slate-900">Auto: 60s</option>
            </select>
            {autoRefreshSec > 0 && (
              <span className="font-mono text-[11px] text-cyan-400 tabular-nums">{countdown}s</span>
            )}
          </label>

          <button
            type="button"
            onClick={fetchAllTelemetry}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/35 disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Refreshing...' : 'Refresh Live'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {section === 'webhooks' && (
        <WebhookIdempotencyPanel
          data={webhookData}
          loading={loading}
          gatewayFilter={gatewayFilter}
          setGatewayFilter={setGatewayFilter}
          outcomeFilter={outcomeFilter}
          setOutcomeFilter={setOutcomeFilter}
          duplicatesOnly={duplicatesOnly}
          setDuplicatesOnly={setDuplicatesOnly}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
        />
      )}

      {section === 'vouchers' && (
        <VoucherAnalyticsPanel
          data={voucherData}
          loading={loading}
          onGoToBatches={onGoToBatches}
        />
      )}

      {section === 'storage-api' && (
        <StorageApiAnalyticsPanel
          data={storageApiData}
          loading={loading}
        />
      )}
    </div>
  );
}
