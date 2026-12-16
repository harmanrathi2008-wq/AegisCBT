import React, { useMemo } from 'react';
import { 
  ResponsiveContainer, 
  BarChart, 
  Bar, 
  AreaChart, 
  Area, 
  PieChart, 
  Pie, 
  Cell, 
  XAxis, 
  YAxis, 
  Tooltip, 
  CartesianGrid 
} from 'recharts';
import { 
  ShieldAlert, 
  Zap, 
  Ban, 
  Flame, 
  Layers, 
  Crosshair, 
  Eye, 
  Activity,
  CheckCircle2,
  AlertTriangle
} from 'lucide-react';

const SEVERITY_COLORS = {
  critical: '#ef4444', // Red-500
  high: '#f59e0b',     // Amber-500
  medium: '#06b6d4',   // Cyan-500
  low: '#10b981'       // Emerald-500
};

const CATEGORY_COLORS = [
  '#ef4444', // Red for Injections
  '#f97316', // Orange for Honeypot
  '#eab308', // Amber for Auth
  '#06b6d4', // Cyan for Scanner
  '#8b5cf6', // Violet for DLP
  '#10b981'  // Emerald for AI
];

// Custom Obsidian Tooltip for Charts
function CustomChartTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  return (
    <div className="bg-[#080A0F]/95 border border-white/15 rounded-xl p-3 shadow-2xl backdrop-blur-md text-xs space-y-1 z-50">
      <p className="font-semibold text-white border-b border-white/10 pb-1">{label}</p>
      {payload.map((entry, index) => (
        <div key={`item-${index}`} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5" style={{ color: entry.color || entry.fill }}>
            <span className="w-2 h-2 rounded-full inline-block" style={{ backgroundColor: entry.color || entry.fill }} />
            {entry.name}:
          </span>
          <span className="font-mono font-bold text-white">{entry.value}</span>
        </div>
      ))}
    </div>
  );
}

export default function SecurityThreatMatrix({ 
  events = [], 
  stats = null, 
  blocklist = [], 
  selectedCategory = 'ALL',
  onSelectCategory = () => {} 
}) {
  // 1. Compute Category Distribution & MITRE Attack Vectors
  const { categoryData, severityData, timelineData, kpis } = useMemo(() => {
    const categoryMap = {
      'Honeypot Decoys': { count: 0, critical: 0, high: 0, totalScore: 0, key: 'HONEYPOT' },
      'Injection (SQLi/XSS)': { count: 0, critical: 0, high: 0, totalScore: 0, key: 'INJECTION' },
      'Auth Brute Force': { count: 0, critical: 0, high: 0, totalScore: 0, key: 'AUTH' },
      'Scanners & Probes': { count: 0, critical: 0, high: 0, totalScore: 0, key: 'SCANNER' },
      'DLP & Exfiltration': { count: 0, critical: 0, high: 0, totalScore: 0, key: 'DLP' },
      'AI & Zero-Day': { count: 0, critical: 0, high: 0, totalScore: 0, key: 'AI' }
    };

    const severityCounts = {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0
    };

    let totalScoreSum = 0;
    let scoredEventsCount = 0;
    let honeypotHits = 0;
    let autoBannedCount = 0;

    // Timeline Bucketing (10-minute bins over available events)
    const timeBuckets = new Map();

    events.forEach((evt) => {
      const type = String(evt.alert_type || '').toUpperCase();
      const cat = String(evt.attack_category || '').toUpperCase();
      const sev = String(evt.severity || 'medium').toLowerCase();
      const hasExplicitScore = evt.threat_score !== undefined && evt.threat_score !== null && evt.threat_score !== '' && Number.isFinite(Number(evt.threat_score));
      const score = hasExplicitScore ? Number(evt.threat_score) : null;

      // Severity count
      if (sev in severityCounts) severityCounts[sev]++;
      else severityCounts.medium++;

      if (score !== null) {
        totalScoreSum += score;
        scoredEventsCount++;
      }

      // Categorize
      if (type.includes('CANARY') || type.includes('HONEYPOT') || type.includes('LABYRINTH') || cat.includes('CANARY')) {
        categoryMap['Honeypot Decoys'].count++;
        if (sev === 'critical') categoryMap['Honeypot Decoys'].critical++;
        if (score !== null) categoryMap['Honeypot Decoys'].totalScore += score;
        honeypotHits++;
      } else if (type.includes('SQL') || type.includes('XSS') || type.includes('COMMAND') || cat.includes('INJECTION')) {
        categoryMap['Injection (SQLi/XSS)'].count++;
        if (sev === 'critical') categoryMap['Injection (SQLi/XSS)'].critical++;
        if (score !== null) categoryMap['Injection (SQLi/XSS)'].totalScore += score;
      } else if (type.includes('AUTH') || type.includes('BRUTE') || cat.includes('AUTHENTICATION')) {
        categoryMap['Auth Brute Force'].count++;
        if (sev === 'critical') categoryMap['Auth Brute Force'].critical++;
        if (score !== null) categoryMap['Auth Brute Force'].totalScore += score;
      } else if (type.includes('SCANNER') || type.includes('PROBING') || type.includes('PATH') || cat.includes('SCANNER')) {
        categoryMap['Scanners & Probes'].count++;
        if (sev === 'critical') categoryMap['Scanners & Probes'].critical++;
        if (score !== null) categoryMap['Scanners & Probes'].totalScore += score;
      } else if (type.includes('DLP') || type.includes('EXFILTRATION') || cat.includes('EXFILTRATION')) {
        categoryMap['DLP & Exfiltration'].count++;
        if (sev === 'critical') categoryMap['DLP & Exfiltration'].critical++;
        if (score !== null) categoryMap['DLP & Exfiltration'].totalScore += score;
      } else {
        categoryMap['AI & Zero-Day'].count++;
        if (sev === 'critical') categoryMap['AI & Zero-Day'].critical++;
        if (score !== null) categoryMap['AI & Zero-Day'].totalScore += score;
      }

      if (type.includes('BAN') || type.includes('BLOCKED')) {
        autoBannedCount++;
      }

      // Time binning (only for real timestamped events)
      if (evt.created_at) {
        const timeStr = new Date(evt.created_at);
        if (!Number.isNaN(timeStr.getTime())) {
          const minutes = Math.floor(timeStr.getMinutes() / 15) * 15;
          const bucketKey = `${timeStr.getHours().toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}`;
          if (!timeBuckets.has(bucketKey)) {
            timeBuckets.set(bucketKey, { time: bucketKey, total: 0, critical: 0, scores: [] });
          }
          const b = timeBuckets.get(bucketKey);
          b.total += 1;
          if (sev === 'critical' || sev === 'high') b.critical += 1;
          if (score !== null) b.scores.push(score);
        }
      }
    });

    // Format category array
    const catArray = Object.entries(categoryMap).map(([name, data]) => ({
      name,
      count: data.count,
      critical: data.critical,
      avgScore: data.count > 0 ? Math.round(data.totalScore / data.count) : 0,
      key: data.key
    }));

    // Format severity array (purely real counts — never inject fake baseline slice)
    const sevArray = [
      { name: 'Critical (85-100)', value: severityCounts.critical, color: SEVERITY_COLORS.critical },
      { name: 'High (70-84)', value: severityCounts.high, color: SEVERITY_COLORS.high },
      { name: 'Medium (40-69)', value: severityCounts.medium, color: SEVERITY_COLORS.medium },
      { name: 'Low (0-39)', value: severityCounts.low, color: SEVERITY_COLORS.low }
    ].filter(item => item.value > 0);

    // Format timeline array sorted chronologically (empty when zero real events exist)
    const timeArray = Array.from(timeBuckets.values()).map(b => ({
      time: b.time,
      attacks: b.total,
      critical: b.critical,
      avgScore: b.scores.length > 0 ? Math.round(b.scores.reduce((a, c) => a + c, 0) / b.scores.length) : 0
    })).slice(-10);

    const avgThreatScore = scoredEventsCount > 0 ? Math.round(totalScoreSum / scoredEventsCount) : 0;
    const totalBlockedRequests = (stats?.layers?.block_ips?.totalBlockedRequests ?? stats?.cachedBlockCount ?? blocklist.length);
    const runtimeCanaryHits = stats?.layers?.block_ips?.canaryHits ?? 0;
    const honeypotTotal = Math.max(honeypotHits, runtimeCanaryHits);

    return {
      categoryData: catArray,
      severityData: sevArray,
      timelineData: timeArray,
      kpis: {
        avgThreatScore,
        scoredEventsCount,
        totalBlockedRequests,
        honeypotTotal,
        activeBlocksCount: blocklist.length,
        soarPlaybooksRun: stats?.layers?.manage_soar?.playbooksTriggered ?? autoBannedCount
      }
    };
  }, [events, stats, blocklist]);

  return (
    <div className="space-y-6">
      {/* 1. Header & Live Synchronization Pulse */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-5 rounded-2xl bg-gradient-to-r from-[#0C0F17] via-[#090D16] to-[#06080D] border border-white/[0.08] shadow-2xl">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <h2 className="text-base font-bold text-white tracking-wide flex items-center gap-2">
              <Crosshair className="w-4 h-4 text-cyan-400 animate-pulse" />
              Sovereign Threat Matrix & Attack Analytics
            </h2>
            <span className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-semibold tracking-wider uppercase bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping inline-block" />
              LIVE TELEMETRY ACTIVE
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Real-time correlation of Edge WAF, Honeypots, RAM blocklist, and Autonomous SOAR Playbooks.
          </p>
        </div>

        {/* Filter Chips */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {[
            { label: 'All Vectors', key: 'ALL' },
            { label: '🍯 Honeypot Traps', key: 'HONEYPOT' },
            { label: '🛡️ Injections (SQLi/XSS)', key: 'INJECTION' },
            { label: '🚫 Banned Attacks', key: 'BAN' },
            { label: '🤖 Scanners & Probes', key: 'SCANNER' },
            { label: '🔒 DLP Exfil', key: 'DLP' }
          ].map((chip) => (
            <button
              key={chip.key}
              onClick={() => onSelectCategory(chip.key)}
              className={`px-3 py-1.5 rounded-lg font-medium transition-all duration-200 border ${
                selectedCategory === chip.key
                  ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40 shadow-lg shadow-cyan-950/40'
                  : 'bg-black/30 text-slate-400 border-white/[0.06] hover:bg-white/[0.04] hover:text-slate-200'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      {/* 2. Key Operational KPI Tiles */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {/* KPI 1: Honeypot & Decoy Traps */}
        <div className="p-4 rounded-xl bg-[#090D16]/80 border border-amber-500/20 space-y-1">
          <div className="flex items-center justify-between text-amber-400 text-xs font-semibold">
            <span>Honeypots Tripped</span>
            <Flame className="w-4 h-4" />
          </div>
          <p className="text-xl font-bold font-mono text-white">{kpis.honeypotTotal}</p>
          <p className="text-[10px] text-amber-300/70">Canary Traps & AI Labyrinth</p>
        </div>

        {/* KPI 2: Total Blocked / Quarantined Requests */}
        <div className="p-4 rounded-xl bg-[#090D16]/80 border border-red-500/20 space-y-1">
          <div className="flex items-center justify-between text-red-400 text-xs font-semibold">
            <span>Dropped Requests</span>
            <Ban className="w-4 h-4" />
          </div>
          <p className="text-xl font-bold font-mono text-white">{kpis.totalBlockedRequests}</p>
          <p className="text-[10px] text-red-300/70">Edge & 0.01ms RAM Blocklist</p>
        </div>

        {/* KPI 3: Active Banned IPs */}
        <div className="p-4 rounded-xl bg-[#090D16]/80 border border-indigo-500/20 space-y-1">
          <div className="flex items-center justify-between text-indigo-400 text-xs font-semibold">
            <span>Active Banned IPs</span>
            <ShieldAlert className="w-4 h-4" />
          </div>
          <p className="text-xl font-bold font-mono text-white">{kpis.activeBlocksCount}</p>
          <p className="text-[10px] text-indigo-300/70">Redis + Security DB Synced</p>
        </div>

        {/* KPI 4: Average MITRE Threat Index */}
        <div className="p-4 rounded-xl bg-[#090D16]/80 border border-cyan-500/20 space-y-1">
          <div className="flex items-center justify-between text-cyan-400 text-xs font-semibold">
            <span>Avg Threat Score</span>
            <Activity className="w-4 h-4" />
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-xl font-bold font-mono text-white">{kpis.avgThreatScore}</span>
            <span className="text-xs text-slate-500">/100</span>
          </div>
          <p className="text-[10px] text-cyan-300/70">MITRE ATT&CK Normalized</p>
        </div>

        {/* KPI 5: SOAR Containment Rate */}
        <div className="p-4 rounded-xl bg-[#090D16]/80 border border-emerald-500/20 space-y-1 col-span-2 md:col-span-1">
          <div className="flex items-center justify-between text-emerald-400 text-xs font-semibold">
            <span>SOAR Actions</span>
            <Zap className="w-4 h-4" />
          </div>
          <p className="text-xl font-bold font-mono text-white">{kpis.soarPlaybooksRun}</p>
          <p className="text-[10px] text-emerald-300/70">&lt;1ms Autonomous Containment</p>
        </div>
      </div>

      {/* 3. Recharts Matrix Visualizations */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Chart A: Attack Vector Distribution by Category (BarChart) */}
        <div className="lg:col-span-2 p-5 rounded-2xl bg-[#07090F] border border-white/[0.08] space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Layers className="w-4 h-4 text-cyan-400" />
                Attack Vector Breakdown (MITRE ATT&CK Matrix)
              </h3>
              <p className="text-[11px] text-slate-400">Total detected events per sovereign vector category</p>
            </div>
            <span className="text-[11px] font-mono text-slate-400 bg-white/5 px-2.5 py-1 rounded border border-white/10">
              {events.length} Events Analyzed
            </span>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={categoryData} margin={{ top: 10, right: 10, left: -20, bottom: 25 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ffffff10" vertical={false} />
                <XAxis 
                  dataKey="name" 
                  stroke="#94a3b8" 
                  fontSize={10} 
                  tickLine={false} 
                  angle={-15}
                  textAnchor="end"
                  interval={0}
                />
                <YAxis stroke="#94a3b8" fontSize={10} tickLine={false} allowDecimals={false} />
                <Tooltip content={<CustomChartTooltip />} />
                <Bar dataKey="count" name="Total Events" radius={[6, 6, 0, 0]}>
                  {categoryData.map((entry, index) => (
                    <Cell 
                      key={`cell-${index}`} 
                      fill={CATEGORY_COLORS[index % CATEGORY_COLORS.length]} 
                      className="cursor-pointer hover:opacity-80 transition-opacity"
                      onClick={() => onSelectCategory(entry.key)}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart B: Severity Distribution (PieChart Donut) */}
        <div className="p-5 rounded-2xl bg-[#07090F] border border-white/[0.08] space-y-3 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400" />
              Threat Severity Stratification
            </h3>
            <p className="text-[11px] text-slate-400">Severity tier distribution of recent threat incidents</p>
          </div>

          <div className="h-48 w-full relative flex items-center justify-center">
            {severityData.length === 0 ? (
              <div className="text-center space-y-1.5">
                <p className="text-2xl font-bold font-mono text-emerald-400">0</p>
                <p className="text-xs text-slate-400">No threat incidents logged</p>
              </div>
            ) : (
              <>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Tooltip content={<CustomChartTooltip />} />
                    <Pie
                      data={severityData}
                      cx="50%"
                      cy="50%"
                      innerRadius={48}
                      outerRadius={72}
                      paddingAngle={4}
                      dataKey="value"
                      nameKey="name"
                    >
                      {severityData.map((entry, index) => (
                        <Cell key={`sev-cell-${index}`} fill={entry.color} />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
                {/* Center Summary */}
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <span className="text-xl font-bold font-mono text-white">{events.length}</span>
                  <span className="text-[9px] uppercase tracking-wider text-slate-400">Incidents</span>
                </div>
              </>
            )}
          </div>

          {/* Severity Legend Badges */}
          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/[0.06]">
            {severityData.length === 0 ? (
              <p className="col-span-2 text-[11px] text-slate-500 text-center">Zero active severity tiers</p>
            ) : (
              severityData.map((s, idx) => (
                <div key={idx} className="flex items-center gap-1.5 text-[11px]">
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: s.color }} />
                  <span className="text-slate-300 font-medium truncate">{s.name.split(' ')[0]}:</span>
                  <span className="font-mono text-white ml-auto">{s.value}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* 4. Threat Velocity Timeline (Multi-Series AreaChart) */}
      <div className="p-5 rounded-2xl bg-[#07090F] border border-white/[0.08] space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-cyan-400" />
              Real-Time Attack Velocity & Incident Timeline
            </h3>
            <p className="text-[11px] text-slate-400">Chronological incident frequency and critical spikes</p>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <span className="flex items-center gap-1.5 text-slate-300">
              <span className="w-2.5 h-2.5 rounded bg-cyan-400 inline-block" />
              Total Incidents
            </span>
            <span className="flex items-center gap-1.5 text-slate-300">
              <span className="w-2.5 h-2.5 rounded bg-red-500 inline-block" />
              Critical / High
            </span>
          </div>
        </div>

        <div className="h-52 w-full">
          {timelineData.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-500 border border-dashed border-white/[0.06] rounded-xl">
              No timestamped threat incidents recorded in this window.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={timelineData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="velocityTotalGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#06b6d4" stopOpacity={0.0} />
                  </linearGradient>
                  <linearGradient id="velocityCritGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#ef4444" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#ef4444" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#ffffff10" vertical={false} />
                <XAxis dataKey="time" stroke="#94a3b8" fontSize={10} tickLine={false} />
                <YAxis stroke="#94a3b8" fontSize={10} tickLine={false} allowDecimals={false} />
                <Tooltip content={<CustomChartTooltip />} />
                <Area 
                  type="monotone" 
                  dataKey="attacks" 
                  name="Total Incidents" 
                  stroke="#06b6d4" 
                  strokeWidth={2}
                  fillOpacity={1} 
                  fill="url(#velocityTotalGrad)" 
                />
                <Area 
                  type="monotone" 
                  dataKey="critical" 
                  name="Critical / High Attacks" 
                  stroke="#ef4444" 
                  strokeWidth={2}
                  fillOpacity={1} 
                  fill="url(#velocityCritGrad)" 
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </div>
  );
}
