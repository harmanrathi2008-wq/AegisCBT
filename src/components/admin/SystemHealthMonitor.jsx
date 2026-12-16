import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Activity,
  Database,
  Video,
  ShieldCheck,
  Server,
  Cloud,
  HardDrive,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Clock,
  ChevronDown,
  ChevronUp,
  Wifi,
  Zap
} from 'lucide-react';
import { API_BASE_URL } from '@/lib/api';
import { getAuthToken } from '@/lib/authToken';
import {
  CORE_SERVICE_IDS,
  DEFAULT_CORE_SERVICES,
  classifyLatency,
  computeOverallHealth,
  appendHealthHistory,
  formatUptime,
  normalizeHealthPayload,
  getServiceRemediationHint
} from '@/lib/systemHealthLogic';

const SERVICE_ICONS = {
  supabase: Database,
  livekit: Video,
  turnstile: ShieldCheck,
  redis: Zap,
  turso: HardDrive,
  cloudinary: Cloud
};

const STATUS_STYLES = {
  operational: {
    label: 'Operational',
    text: 'text-emerald-400',
    border: 'border-emerald-500/30',
    bg: 'bg-emerald-500/10',
    dot: 'bg-emerald-400',
    bar: 'bg-emerald-400/80',
    Icon: CheckCircle2
  },
  degraded: {
    label: 'Degraded',
    text: 'text-amber-400',
    border: 'border-amber-500/30',
    bg: 'bg-amber-500/10',
    dot: 'bg-amber-400',
    bar: 'bg-amber-400/80',
    Icon: AlertTriangle
  },
  outage: {
    label: 'Outage',
    text: 'text-rose-400',
    border: 'border-rose-500/30',
    bg: 'bg-rose-500/10',
    dot: 'bg-rose-400',
    bar: 'bg-rose-400/80',
    Icon: XCircle
  },
  unconfigured: {
    label: 'Not Configured',
    text: 'text-slate-300',
    border: 'border-slate-500/30',
    bg: 'bg-slate-500/10',
    dot: 'bg-slate-400',
    bar: 'bg-slate-400/70',
    Icon: AlertTriangle
  },
  checking: {
    label: 'Probing...',
    text: 'text-cyan-400',
    border: 'border-cyan-500/30',
    bg: 'bg-cyan-500/10',
    dot: 'bg-cyan-400',
    bar: 'bg-cyan-400/70',
    Icon: Activity
  }
};

/**
 * Browser-side fallback probe when backend API is unreachable (e.g., standalone local Vite preview).
 * Measures real client-side connectivity to configured Supabase URL and Cloudflare Turnstile edge.
 */
async function runClientFallbackProbes() {
  const startedAt = performance.now();

  const probeEdgeUrl = async (url) => {
    const t0 = performance.now();
    try {
      await fetch(url, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(4000) });
      return { ok: true, latencyMs: Math.max(1, Math.round(performance.now() - t0)) };
    } catch (_) {
      return { ok: false, latencyMs: Math.max(1, Math.round(performance.now() - t0)) };
    }
  };

  const supabaseUrl = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
  const turnstileSiteKey = String(import.meta.env.VITE_TURNSTILE_SITE_KEY || '').trim();

  const [supaRes, turnstileRes] = await Promise.all([
    supabaseUrl ? probeEdgeUrl(`${supabaseUrl.replace(/\/+$/, '')}/auth/v1/health`) : Promise.resolve(null),
    probeEdgeUrl('https://challenges.cloudflare.com/turnstile/v0/api.js')
  ]);

  const supabaseSvc = !supabaseUrl
    ? {
        id: 'supabase',
        name: 'Supabase Database & Auth',
        category: 'Core Database',
        status: 'unconfigured',
        configured: false,
        latencyMs: null,
        message: 'Backend API unreachable and VITE_SUPABASE_URL is not configured locally.'
      }
    : {
        id: 'supabase',
        name: 'Supabase Database & Auth',
        category: 'Core Database',
        status: !supaRes.ok ? 'outage' : (supaRes.latencyMs > 1200 ? 'degraded' : 'operational'),
        configured: true,
        latencyMs: supaRes.latencyMs,
        message: supaRes.ok
          ? 'Browser edge probe reached Supabase Auth gateway (backend API offline)'
          : 'Unable to reach Supabase gateway from browser'
      };

  const livekitSvc = {
    id: 'livekit',
    name: 'LiveKit WebRTC SFU',
    category: 'Live Proctoring',
    status: 'unconfigured',
    configured: false,
    latencyMs: null,
    message: 'Requires backend API server (/api/admin/system-health) to probe private LiveKit SFU credentials.'
  };

  const turnstileSvc = {
    id: 'turnstile',
    name: 'Cloudflare Turnstile',
    category: 'Bot Protection',
    status: !turnstileRes.ok
      ? 'outage'
      : (!turnstileSiteKey ? 'unconfigured' : (turnstileRes.latencyMs > 1200 ? 'degraded' : 'operational')),
    configured: Boolean(turnstileSiteKey),
    siteKeyConfigured: Boolean(turnstileSiteKey),
    latencyMs: turnstileRes.latencyMs,
    message: !turnstileRes.ok
      ? 'Cloudflare Turnstile edge script unreachable from browser'
      : (!turnstileSiteKey
          ? 'Cloudflare edge reachable; VITE_TURNSTILE_SITE_KEY not set in this build'
          : 'Cloudflare Turnstile edge reachable from browser')
  };

  return {
    checkedAt: new Date().toISOString(),
    probeDurationMs: Math.max(1, Math.round(performance.now() - startedAt)),
    apiGateway: { status: 'outage', uptimeSeconds: null },
    services: [supabaseSvc, livekitSvc, turnstileSvc]
  };
}

export default function SystemHealthMonitor({ mode = 'admin', compact = false }) {
  const [services, setServices] = useState(DEFAULT_CORE_SERVICES);
  const [history, setHistory] = useState({});
  const [apiGateway, setApiGateway] = useState(null);
  const [checkedAt, setCheckedAt] = useState(null);
  const [probeDurationMs, setProbeDurationMs] = useState(null);
  const [probeSource, setProbeSource] = useState('backend');
  const [isProbing, setIsProbing] = useState(false);
  const [autoRefreshSec, setAutoRefreshSec] = useState(30);
  const [countdown, setCountdown] = useState(30);
  const [filterScope, setFilterScope] = useState('all'); // 'all' | 'core'
  const [expandedId, setExpandedId] = useState('supabase');
  const [probeCount, setProbeCount] = useState(0);

  const isMountedRef = useRef(true);

  const runDiagnostics = useCallback(async () => {
    setIsProbing(true);
    let normalized = null;
    let source = 'backend';

    try {
      const isLocalWithoutExplicitApi =
        typeof window !== 'undefined' &&
        (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
        !String(import.meta.env.VITE_API_URL || '').trim();

      const adminHeaders = { 'X-HRTA-CSRF': '1' };
      if (mode === 'admin') {
        const token = await getAuthToken().catch(() => '');
        if (token) adminHeaders['Authorization'] = `Bearer ${token}`;
      }

      const targets = [];
      if (!isLocalWithoutExplicitApi && API_BASE_URL) {
        if (mode === 'admin') {
          targets.push({ url: `${API_BASE_URL}/api/admin/system-health`, isAdmin: true });
        }
        targets.push({ url: `${API_BASE_URL}/api/system-status`, isAdmin: false });
      }

      // Same-origin fallback (reverse proxy / local Express+Vite server)
      if (typeof window !== 'undefined' && (isLocalWithoutExplicitApi || API_BASE_URL !== window.location.origin)) {
        if (mode === 'admin') {
          targets.push({ url: '/api/admin/system-health', isAdmin: true });
        }
        targets.push({ url: '/api/system-status', isAdmin: false });
      }

      for (const target of targets) {
        try {
          const fetchOpts = target.isAdmin
            ? {
                method: 'GET',
                credentials: 'include',
                headers: adminHeaders,
                cache: 'no-store',
                signal: AbortSignal.timeout(5500)
              }
            : {
                method: 'GET',
                credentials: 'omit',
                cache: 'no-store',
                signal: AbortSignal.timeout(5500)
              };

          const resp = await fetch(target.url, fetchOpts);
          if (resp.ok) {
            const contentType = resp.headers.get('content-type') || '';
            if (contentType.includes('application/json')) {
              const json = await resp.json();
              if (json && Array.isArray(json.services)) {
                normalized = normalizeHealthPayload(json);
                source = target.isAdmin ? 'admin-backend' : 'public-backend';
                break;
              }
            }
          }
        } catch (_) {
          // Try next endpoint in fallback chain
        }
      }

      if (!normalized) {
        const fallbackRaw = await runClientFallbackProbes();
        normalized = normalizeHealthPayload(fallbackRaw);
        source = 'client-edge-fallback';
      }
    } catch (_) {
      const fallbackRaw = await runClientFallbackProbes();
      normalized = normalizeHealthPayload(fallbackRaw);
      source = 'client-edge-fallback';
    }

    if (!isMountedRef.current) return;

    setServices(normalized.services);
    setApiGateway(normalized.apiGateway);
    setCheckedAt(normalized.checkedAt);
    setProbeDurationMs(normalized.probeDurationMs);
    setProbeSource(source);
    setHistory((prev) => appendHealthHistory(prev, normalized.services, 16, Date.now()));
    setProbeCount((c) => c + 1);
    setIsProbing(false);
    setCountdown(autoRefreshSec);
  }, [mode, autoRefreshSec]);

  useEffect(() => {
    isMountedRef.current = true;
    runDiagnostics();
    return () => {
      isMountedRef.current = false;
    };
  }, [runDiagnostics]);

  useEffect(() => {
    if (!autoRefreshSec || autoRefreshSec <= 0) {
      setCountdown(0);
      return;
    }
    setCountdown(autoRefreshSec);
    const tick = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          runDiagnostics();
          return autoRefreshSec;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(tick);
  }, [autoRefreshSec, runDiagnostics]);

  const overall = computeOverallHealth(services);
  const overallStyle = STATUS_STYLES[overall.status] || STATUS_STYLES.checking;
  const OverallIcon = overallStyle.Icon;

  const visibleServices = filterScope === 'core'
    ? services.filter((s) => CORE_SERVICE_IDS.includes(s.id))
    : services;

  const hasExtendedInfra = services.length > CORE_SERVICE_IDS.length;

  return (
    <section
      aria-label="Real-Time System Status and API Health Monitor"
      className="rounded-2xl border border-white/[0.08] bg-[#090D16]/80 backdrop-blur-md p-5 sm:p-6 space-y-5 text-slate-100"
    >
      {/* Header & Interactive Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <Wifi className="w-5 h-5 text-cyan-400 shrink-0" />
            <h2 className="text-lg font-semibold text-white tracking-tight">
              System Status &amp; API Health Monitor
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-xs font-medium rounded-md border ${overallStyle.bg} ${overallStyle.border} ${overallStyle.text}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${overallStyle.dot}`} />
              {overallStyle.label}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-400">
            Real-time connectivity diagnostics for Supabase, LiveKit WebRTC SFU, and Cloudflare Turnstile
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {hasExtendedInfra && !compact && (
            <div className="inline-flex rounded-lg border border-white/[0.08] bg-black/40 p-0.5">
              <button
                type="button"
                onClick={() => setFilterScope('all')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  filterScope === 'all'
                    ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                All ({services.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterScope('core')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  filterScope === 'core'
                    ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Core Trio (3)
              </button>
            </div>
          )}

          <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-white/[0.08] bg-black/40 text-xs text-slate-300">
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            <span className="sr-only">Auto-refresh interval</span>
            <select
              aria-label="Auto-refresh interval"
              value={autoRefreshSec}
              onChange={(e) => setAutoRefreshSec(Number(e.target.value))}
              className="bg-transparent text-slate-200 focus:outline-none cursor-pointer"
            >
              <option value={0} className="bg-slate-900">Auto: Off</option>
              <option value={15} className="bg-slate-900">Auto: 15s</option>
              <option value={30} className="bg-slate-900">Auto: 30s</option>
              <option value={60} className="bg-slate-900">Auto: 60s</option>
            </select>
            {autoRefreshSec > 0 && (
              <span className="font-mono text-[11px] text-cyan-400 tabular-nums">
                {countdown}s
              </span>
            )}
          </label>

          <button
            type="button"
            onClick={runDiagnostics}
            disabled={isProbing}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/35 transition-colors disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isProbing ? 'animate-spin' : ''}`} />
            {isProbing ? 'Probing...' : 'Run Live Diagnostics'}
          </button>
        </div>
      </div>

      {/* Summary Banner */}
      <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl border ${overallStyle.bg} ${overallStyle.border}`}>
        <div className="flex items-start sm:items-center gap-2.5">
          <OverallIcon className={`w-4 h-4 mt-0.5 sm:mt-0 shrink-0 ${overallStyle.text}`} />
          <p className="text-xs sm:text-sm text-slate-100 font-medium">{overall.summaryText}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-300 shrink-0">
          <span>
            {overall.operationalCount}/{overall.totalCount} Healthy
          </span>
          {apiGateway?.uptimeSeconds != null && (
            <span className="inline-flex items-center gap-1 text-slate-300">
              <Server className="w-3 h-3 text-slate-400" />
              Uptime {formatUptime(apiGateway.uptimeSeconds)}
            </span>
          )}
          {probeDurationMs != null && (
            <span className="text-slate-400">Sweep {probeDurationMs}ms</span>
          )}
        </div>
      </div>

      {/* Service Health Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 items-start gap-4">
        {visibleServices.map((svc) => {
          const style = STATUS_STYLES[svc.status] || STATUS_STYLES.checking;
          const ServiceIcon = SERVICE_ICONS[svc.id] || Server;
          const latencyInfo = classifyLatency(svc.latencyMs);
          const series = history[svc.id] || [];
          const maxLatency = Math.max(250, ...series.map((p) => p.latencyMs || 0));
          const isExpanded = expandedId === svc.id;

          return (
            <div
              key={svc.id}
              className={`rounded-xl border transition-colors bg-black/40 ${
                isExpanded ? 'border-cyan-500/40' : 'border-white/[0.08] hover:border-white/[0.16]'
              }`}
            >
              <button
                type="button"
                onClick={() => setExpandedId(isExpanded ? null : svc.id)}
                aria-expanded={isExpanded}
                className="w-full text-left p-4 space-y-3 focus:outline-none cursor-pointer"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className={`p-1.5 rounded-lg border ${style.bg} ${style.border} shrink-0`}>
                        <ServiceIcon className={`w-4 h-4 ${style.text}`} />
                      </div>
                      <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400 truncate">
                        {svc.category}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border whitespace-nowrap ${style.bg} ${style.border} ${style.text}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${style.dot}`} />
                        {style.label}
                      </span>
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-400" />
                      )}
                    </div>
                  </div>
                  <h3 className="text-[15px] font-semibold text-white leading-snug">
                    {svc.name}
                  </h3>
                </div>

                {/* Latency Metric + Rolling Sparkline */}
                <div className="flex items-end justify-between gap-3 pt-1">
                  <div>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-xl font-bold font-mono text-white tabular-nums">
                        {svc.latencyMs != null ? `${svc.latencyMs} ms` : '—'}
                      </span>
                      <span className="text-[11px] font-medium text-slate-400">
                        {latencyInfo.label}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-1 line-clamp-2">{svc.message}</p>
                  </div>

                  {/* Mini 16-sample latency history sparkline */}
                  <div
                    className="flex items-end gap-1 h-9 shrink-0"
                    aria-label={`${svc.name} latency history`}
                  >
                    {Array.from({ length: 10 }).map((_, idx) => {
                      const offset = Math.max(0, series.length - 10);
                      const pt = series[offset + idx];
                      if (!pt) {
                        return (
                          <span
                            key={idx}
                            className="w-1.5 h-1.5 rounded-sm bg-slate-800"
                          />
                        );
                      }
                      const ptStyle = STATUS_STYLES[pt.status] || STATUS_STYLES.checking;
                      const heightPct = pt.latencyMs != null
                        ? Math.max(20, Math.min(100, Math.round((pt.latencyMs / maxLatency) * 100)))
                        : 25;
                      return (
                        <span
                          key={pt.ts + '-' + idx}
                          title={pt.latencyMs != null ? `${pt.latencyMs}ms (${ptStyle.label})` : ptStyle.label}
                          style={{ height: `${heightPct}%` }}
                          className={`w-1.5 rounded-sm ${ptStyle.bar}`}
                        />
                      );
                    })}
                  </div>
                </div>
              </button>

              {/* Expandable Diagnostic Drawer */}
              {isExpanded && (
                <div className="px-4 pb-4 pt-3 border-t border-white/[0.06] space-y-2.5 text-xs">
                  <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                    <div className="p-2 rounded-lg bg-slate-950/70 border border-white/[0.05]">
                      <span className="text-slate-500 block">Configuration</span>
                      <span className={svc.configured ? 'text-emerald-400' : 'text-amber-400'}>
                        {svc.configured ? 'Configured' : 'Missing / Local'}
                      </span>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-950/70 border border-white/[0.05]">
                      <span className="text-slate-500 block">Samples Recorded</span>
                      <span className="text-slate-200">{series.length} / 16</span>
                    </div>
                  </div>

                  {svc.target && (
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 px-1">
                      <span>Target Host</span>
                      <span className="text-slate-200 truncate max-w-[65%]">{svc.target}</span>
                    </div>
                  )}

                  {svc.httpStatus != null && (
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 px-1">
                      <span>HTTP Probe Code</span>
                      <span className="text-slate-200">{svc.httpStatus}</span>
                    </div>
                  )}

                  <div className="p-2.5 rounded-lg bg-slate-950/70 border border-white/[0.05] text-slate-300 leading-relaxed">
                    <span className="text-[10px] uppercase tracking-wider font-mono text-cyan-400 block mb-1">
                      Diagnostic Guidance
                    </span>
                    {getServiceRemediationHint(svc)}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Footer Metadata Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-[11px] font-mono text-slate-400">
        <div className="flex flex-wrap items-center gap-3">
          <span>
            Last Checked: {checkedAt ? new Date(checkedAt).toLocaleTimeString() : '—'}
          </span>
          <span>Checks Run: {probeCount}</span>
        </div>
        <span className="text-slate-500">
          Probe Source: {probeSource === 'admin-backend'
            ? 'Authenticated Backend API'
            : probeSource === 'public-backend'
              ? 'Backend Status API'
              : 'Direct Browser Edge Fallback'}
        </span>
      </div>
    </section>
  );
}
