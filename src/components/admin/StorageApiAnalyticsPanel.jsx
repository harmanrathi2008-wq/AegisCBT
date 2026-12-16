import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid
} from 'recharts';
import { Cloud, Database, Activity, Cpu, Search } from 'lucide-react';
import { formatBytes } from '@/lib/paymentAnalyticsLogic';

export default function StorageApiAnalyticsPanel({ data, loading }) {
  const [routeSearch, setRouteSearch] = useState('');

  const api = data?.apiAnalytics || {};
  const storage = data?.storage || {};
  const runtime = data?.runtime || {};
  const cloudinary = storage.cloudinary || {};
  const turso = storage.turso || {};

  const timeline = Array.isArray(api.timeline) ? api.timeline : [];
  const topRoutes = useMemo(() => {
    const raw = Array.isArray(api.topRoutes) ? api.topRoutes : [];
    const q = routeSearch.trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((r) => `${r.method} ${r.path} ${r.category}`.toLowerCase().includes(q));
  }, [api.topRoutes, routeSearch]);

  const tables = Array.isArray(storage.databaseTables) ? storage.databaseTables : [];
  const buckets = Array.isArray(storage.supabaseBuckets) ? storage.supabaseBuckets : [];

  return (
    <div className="space-y-5">
      {/* Live API & Runtime KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="p-4 rounded-xl bg-[#0B0F17] border border-white/[0.08]">
          <p className="text-[11px] font-medium text-slate-400">API Requests Observed</p>
          <p className="text-2xl font-bold text-white mt-1 font-mono tabular-nums">
            {(api.totalRequests ?? 0).toLocaleString()}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {api.requestsLastMinute ?? 0} in current min
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#0B0F17] border border-white/[0.08]">
          <p className="text-[11px] font-medium text-slate-400">Latency (Avg / P95)</p>
          <p className="text-xl sm:text-2xl font-bold text-cyan-400 mt-1 font-mono tabular-nums whitespace-nowrap">
            {api.avgLatencyMs ?? 0} / {api.p95LatencyMs ?? 0} ms
          </p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            P99 {api.p99LatencyMs ?? 0} ms
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#0B0F17] border border-white/[0.08]">
          <p className="text-[11px] font-medium text-slate-400">HTTP Status Split</p>
          <p className={`text-xl sm:text-2xl font-bold mt-1 font-mono tabular-nums whitespace-nowrap ${
            (api.status5xx ?? 0) > 0 || (api.errorRatePercent ?? 0) >= 5
              ? 'text-rose-400'
              : (api.errorRatePercent ?? 0) > 0
                ? 'text-amber-400'
                : 'text-emerald-400'
          }`}>
            {api.errorRatePercent ?? 0}% err
          </p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {api.status2xx ?? 0} ok · {api.status4xx ?? 0} 4xx · {api.status5xx ?? 0} 5xx
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#0B0F17] border border-white/[0.08]">
          <p className="text-[11px] font-medium text-slate-400">PostgreSQL Tracked Rows</p>
          <p className="text-2xl font-bold text-white mt-1 font-mono tabular-nums">
            {storage.supabaseConfigured ? (storage.totalTrackedRows ?? 0).toLocaleString() : '—'}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {buckets.length} bucket(s) · {formatBytes(storage.totalBucketBytes || 0)}
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#0B0F17] border border-white/[0.08] col-span-2 lg:col-span-1">
          <p className="text-[11px] font-medium text-slate-400">Cloudinary Storage</p>
          <p className="text-2xl font-bold text-white mt-1 font-mono tabular-nums">
            {cloudinary.configured && !cloudinary.error
              ? formatBytes(cloudinary.storageBytes)
              : cloudinary.configured
                ? 'Err'
                : 'Unset'}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {cloudinary.configured && !cloudinary.error
              ? `${cloudinary.objects ?? 0} objects · ${cloudinary.requests ?? 0} req`
              : cloudinary.error || 'No Cloudinary env keys'}
          </p>
        </div>
      </div>

      {/* Real 15-Minute Traffic Chart + Storage Providers */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 rounded-xl bg-[#0B0F17] border border-white/[0.08] p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Activity className="w-4 h-4 text-cyan-400" />
                Live Server API Calls (Last 15 Minutes)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Measured since server boot ({api.collectingSince ? new Date(api.collectingSince).toLocaleTimeString() : '—'}). Zero simulated history.
              </p>
            </div>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
              {api.requestsPerMinuteAvg ?? 0} req/min avg
            </span>
          </div>

          <div className="h-52 w-full">
            {loading && !data ? (
              <div className="h-full rounded bg-white/[0.03] animate-pulse" />
            ) : timeline.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                No API telemetry buckets captured yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={timeline} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#64748b', fontSize: 10 }}
                    axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: '#64748b', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#090D16',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: '8px',
                      fontSize: '11px',
                      color: '#f8fafc'
                    }}
                  />
                  <Bar dataKey="total" name="Requests" fill="#22d3ee" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="errors4xx" name="4xx" fill="#f59e0b" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="errors5xx" name="5xx" fill="#f43f5e" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Storage & Runtime Quota Cards */}
        <div className="lg:col-span-5 rounded-xl bg-[#0B0F17] border border-white/[0.08] p-4 space-y-4">
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <Cloud className="w-4 h-4 text-cyan-400" />
            Storage Quotas &amp; Runtime Memory
          </h3>

          {/* Cloudinary Usage Detail */}
          <div className="p-3 rounded-lg bg-black/40 border border-white/[0.06] space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-medium text-white">Cloudinary Media CDN</span>
              <span className="font-mono text-[11px] text-slate-400">
                {cloudinary.configured ? (cloudinary.plan || 'Configured') : 'Not Configured'}
              </span>
            </div>
            {cloudinary.configured && !cloudinary.error ? (
              <div className="grid grid-cols-2 gap-2 pt-1 font-mono text-[11px] text-slate-300 tabular-nums">
                <div>Storage: {formatBytes(cloudinary.storageBytes)} {cloudinary.storageLimitBytes ? `/ ${formatBytes(cloudinary.storageLimitBytes)}` : ''}</div>
                <div>Bandwidth: {formatBytes(cloudinary.bandwidthBytes)}</div>
                <div>Objects: {cloudinary.objects ?? '—'}</div>
                <div>Credits: {cloudinary.creditsUsed ?? '—'} {cloudinary.creditsLimit ? `/ ${cloudinary.creditsLimit}` : ''}</div>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                {cloudinary.error || 'Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET for live quota usage.'}
              </p>
            )}
          </div>

          {/* Supabase Buckets + Turso */}
          <div className="p-3 rounded-lg bg-black/40 border border-white/[0.06] space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-medium text-white">Supabase Storage &amp; Turso Edge</span>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {buckets.length} bucket(s)
              </span>
            </div>
            {storage.supabaseBucketsError ? (
              <p className="text-[11px] text-amber-400">{storage.supabaseBucketsError}</p>
            ) : buckets.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                {storage.supabaseConfigured ? 'No Supabase Storage buckets present.' : 'Supabase not configured.'}
              </p>
            ) : (
              <div className="space-y-1 font-mono text-[11px] text-slate-300 tabular-nums">
                {buckets.map((b) => (
                  <div key={b.id} className="flex items-center justify-between gap-2">
                    <span className="truncate">{b.name} ({b.isPublic ? 'public' : 'private'})</span>
                    {b.error ? (
                      <span className="text-amber-400 truncate max-w-[180px]" title={b.error}>{b.error}</span>
                    ) : (
                      <span>{b.fileCount ?? 0} files · {formatBytes(b.totalBytes || 0)}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
            <div className="pt-1.5 border-t border-white/[0.05] font-mono text-[11px] text-slate-400 flex items-center justify-between">
              <span>Turso AI Store:</span>
              <span>
                {turso.configured
                  ? (turso.error ? turso.error : `${turso.conversationsCount ?? 0} chats · ${turso.attachmentsCount ?? 0} assets`)
                  : 'Not configured'}
              </span>
            </div>
          </div>

          {/* Node Process & Cache Runtime */}
          <div className="p-3 rounded-lg bg-black/40 border border-white/[0.06] space-y-1 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-medium text-white flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-cyan-400" /> Node Runtime &amp; Cache
              </span>
              <span className="font-mono text-[11px] text-slate-400">{runtime.nodeVersion || '—'}</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 pt-1 font-mono text-[11px] text-slate-300 tabular-nums">
              <div>RSS Memory: {formatBytes(runtime.rssBytes)}</div>
              <div>Heap Used: {formatBytes(runtime.heapUsedBytes)} / {formatBytes(runtime.heapTotalBytes)}</div>
              <div>Host Free RAM: {formatBytes(runtime.systemFreeBytes)}</div>
              <div>Redis Cluster: {runtime.redisConfigured ? 'Connected' : 'Local Memory'}</div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Split: Live Endpoint Call Breakdown + PostgreSQL Table Row Counts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 rounded-xl bg-[#0B0F17] border border-white/[0.08] overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">Live API Calls by Endpoint</h3>
              <p className="text-xs text-slate-400 mt-0.5">Actual calls, error counts, and latency percentiles observed on this server.</p>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={routeSearch}
                onChange={(e) => setRouteSearch(e.target.value)}
                placeholder="Filter endpoint..."
                aria-label="Filter API endpoints"
                className="bg-black/50 border border-white/[0.1] rounded-lg pl-8 pr-3 py-1 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500/60"
              />
            </div>
          </div>

          <div className="overflow-x-auto max-h-80 custom-scrollbar">
            {topRoutes.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">No API endpoint traffic matching filter.</div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[11px] font-medium text-slate-400 bg-black/30">
                    <th className="py-2 px-3">Method &amp; Route Group</th>
                    <th className="py-2 px-3">Category</th>
                    <th className="py-2 px-3 text-right">Calls</th>
                    <th className="py-2 px-3 text-right">4xx / 5xx</th>
                    <th className="py-2 px-3 text-right">Avg / P95 ms</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {topRoutes.map((r) => (
                    <tr key={`${r.method}-${r.path}`} className="h-9 hover:bg-white/[0.03]">
                      <td className="py-1.5 px-3 font-mono text-[11px] text-slate-200 max-w-[260px] truncate">
                        <span className="text-cyan-400 mr-1.5">{r.method}</span>
                        {r.path}
                      </td>
                      <td className="py-1.5 px-3 font-mono text-[11px] text-slate-400">{r.category}</td>
                      <td className="py-1.5 px-3 font-mono text-right text-white tabular-nums">{r.count}</td>
                      <td className="py-1.5 px-3 font-mono text-right text-amber-300 tabular-nums">
                        {r.errors4xx} / {r.errors5xx}
                      </td>
                      <td className="py-1.5 px-3 font-mono text-right text-slate-300 tabular-nums whitespace-nowrap">
                        {r.avgLatencyMs} / {r.p95LatencyMs} ms
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl bg-[#0B0F17] border border-white/[0.08] overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-cyan-400" />
              PostgreSQL Table Inventory
            </h3>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">{tables.length} tables</span>
          </div>
          <div className="overflow-x-auto max-h-80 custom-scrollbar">
            {tables.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Supabase client is not configured or unreachable.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[11px] font-medium text-slate-400 bg-black/30">
                    <th className="py-2 px-3">Table</th>
                    <th className="py-2 px-3 text-right">Rows</th>
                    <th className="py-2 px-3 text-right">State</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {tables.map((t) => (
                    <tr key={t.table} className="h-9 hover:bg-white/[0.03]">
                      <td className="py-1.5 px-3 font-mono text-[11px] text-slate-200">{t.table}</td>
                      <td className="py-1.5 px-3 font-mono text-right text-white tabular-nums">
                        {t.rowCount != null ? t.rowCount.toLocaleString() : '—'}
                      </td>
                      <td className={`py-1.5 px-3 font-mono text-[11px] text-right ${t.exists ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {t.exists ? 'Ready' : (t.error || 'Missing')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
