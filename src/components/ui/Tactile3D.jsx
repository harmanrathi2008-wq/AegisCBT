import React, { useState, useRef, useEffect } from 'react';

/**
 * HRTA AEGIS Tactile 3D UI Primitives & Cursor-Reactive Specular Components
 * Strictly preserves HRTA obsidian (#080A0F) & holographic prism palette (#2563EB · #22D3EE · #10B981).
 */

/**
 * 1. Physical 3D Mechanical Capsule Toggle Switch with Prism LED Core
 */
export function AegisSwitch3D({
  checked = false,
  onChange,
  disabled = false,
  accent = 'emerald',
  label,
  size = 'md',
  className = '',
}) {
  const isCompact = size === 'sm';
  const trackSize = isCompact ? 'w-11 h-6' : 'w-14 h-7';
  const thumbSize = isCompact ? 'w-4 h-4' : 'w-5 h-5';
  const thumbTravel = checked
    ? isCompact
      ? 'translate-x-5'
      : 'translate-x-7'
    : 'translate-x-0.5';

  const activeGradient =
    accent === 'cyan'
      ? 'from-blue-600 via-cyan-500 to-cyan-400 border-cyan-300/60 shadow-[inset_0_2px_6px_rgba(0,0,0,0.45),0_0_20px_rgba(34,211,238,0.45)]'
      : 'from-cyan-500 via-emerald-500 to-emerald-400 border-emerald-300/60 shadow-[inset_0_2px_6px_rgba(0,0,0,0.45),0_0_20px_rgba(16,185,129,0.45)]';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={label || 'Toggle switch'}
      disabled={disabled}
      onClick={() => !disabled && onChange?.(!checked)}
      className={`group relative inline-flex items-center rounded-full border p-0.5 cursor-pointer select-none transition-all duration-200 focus-visible:outline-none ${trackSize} ${
        checked
          ? `bg-gradient-to-r ${activeGradient}`
          : 'bg-[#090D16] border-white/15 shadow-[inset_0_3px_6px_rgba(0,0,0,0.85),0_1px_0_rgba(255,255,255,0.08)]'
      } ${disabled ? 'opacity-45 cursor-not-allowed' : 'active:scale-95'} ${className}`}
    >
      {/* Track Specular Rim */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-1 top-0.5 h-[1px] rounded-full bg-white/25"
      />
      {/* Beveled 3D Tactile Thumb */}
      <span
        className={`relative rounded-full bg-gradient-to-b from-white via-slate-100 to-slate-300 transition-transform duration-200 ease-out flex items-center justify-center aegis-toggle-thumb-3d ${thumbSize} ${thumbTravel}`}
      >
        <span
          className={`w-1.5 h-1.5 rounded-full transition-colors duration-200 ${
            checked
              ? accent === 'cyan'
                ? 'bg-cyan-500 shadow-[0_0_6px_#22d3ee]'
                : 'bg-emerald-500 shadow-[0_0_6px_#10b981]'
              : 'bg-slate-400/60'
          }`}
        />
      </span>
    </button>
  );
}

/**
 * 2. Machined 3D Segmented Control Dock (Tabs / View Modes)
 */
export function AegisSegmented3D({
  options = [],
  value,
  onChange,
  className = '',
}) {
  return (
    <div
      role="tablist"
      className={`inline-flex items-center gap-1 p-1.5 rounded-full bg-[#070A11]/95 border border-white/10 shadow-[inset_0_3px_8px_rgba(0,0,0,0.85),0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl ${className}`}
    >
      {options.map((opt) => {
        const optValue = typeof opt === 'string' ? opt : opt.value;
        const optLabel = typeof opt === 'string' ? opt : opt.label;
        const Icon = typeof opt === 'object' ? opt.icon : null;
        const active = value === optValue;
        return (
          <button
            key={optValue}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange?.(optValue)}
            className={`relative inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap cursor-pointer transition-all duration-200 ${
              active
                ? 'bg-gradient-to-b from-cyan-400/25 via-blue-600/25 to-slate-900/90 text-white border border-cyan-400/45 shadow-[0_3px_0_rgba(8,51,68,0.8),0_0_18px_rgba(34,211,238,0.22),inset_0_1px_0_rgba(255,255,255,0.3)] -translate-y-[0.5px]'
                : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
            }`}
          >
            {Icon && <Icon className={`w-3.5 h-3.5 ${active ? 'text-cyan-300' : 'text-slate-500'}`} />}
            <span>{optLabel}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * 3. Hairline Cursor-Reactive Precision Circuit Grid Overlay
 */
export function AegisHairlineGrid({ className = '' }) {
  const [cursor, setCursor] = useState({ x: 50, y: 50, active: false });

  return (
    <div
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        if (!r.width || !r.height) return;
        setCursor({
          x: Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)),
          y: Math.max(0, Math.min(100, ((e.clientY - r.top) / r.height) * 100)),
          active: true,
        });
      }}
      onPointerLeave={() => setCursor((c) => ({ ...c, active: false }))}
      className={`pointer-events-auto relative overflow-hidden ${className}`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 600 260"
        className="w-full h-full pointer-events-none select-none"
        preserveAspectRatio="xMidYMid slice"
      >
        <defs>
          <radialGradient
            id="hairline-cursor-glow"
            cx={`${cursor.x}%`}
            cy={`${cursor.y}%`}
            r={cursor.active ? '34%' : '22%'}
          >
            <stop offset="0%" stopColor="#22d3ee" stopOpacity={cursor.active ? '0.65' : '0.28'} />
            <stop offset="50%" stopColor="#2563eb" stopOpacity={cursor.active ? '0.25' : '0.1'} />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g stroke="url(#hairline-cursor-glow)" strokeWidth="1" fill="none">
          {[40, 80, 120, 160, 200].map((y) => (
            <path key={`h-${y}`} d={`M 0 ${y} L 600 ${y}`} />
          ))}
          {[75, 150, 225, 300, 375, 450, 525].map((x) => (
            <path key={`v-${x}`} d={`M ${x} 0 L ${x} 260`} />
          ))}
          <circle cx={cursor.x * 6} cy={cursor.y * 2.6} r={cursor.active ? 22 : 10} strokeOpacity="0.6" />
        </g>
      </svg>
    </div>
  );
}

/**
 * 4. Interactive 3D Holographic Prism Vault & Real-Time Architecture Telemetry Core
 * Preserves HRTA Sapphire (#2563EB) · Cyan (#22D3EE) · Emerald (#10B981) palette.
 */
export function AegisPrismCore3D({ className = '' }) {
  const stageRef = useRef(null);
  const [tilt, setTilt] = useState({ rx: 14, ry: -18, px: 50, py: 40 });
  const [activeLayer, setActiveLayer] = useState('engine');

  const layerSpecs = {
    engine: {
      tag: 'CORE // EXAM ENGINE',
      title: 'Deterministic CBT Evaluator',
      metric: 'Server-Authoritative Math',
      accent: 'text-cyan-300',
    },
    shield: {
      tag: 'SHIELD // AI PROCTOR',
      title: 'Telemetry Liveness & WebRTC',
      metric: 'Replay-Nonce + RMS Audio',
      accent: 'text-blue-300',
    },
    ledger: {
      tag: 'LEDGER // CRYPTO SEAL',
      title: 'Hash-Chained Audit Vault',
      metric: 'Ed25519 / SHA-256 Proof',
      accent: 'text-emerald-300',
    },
  };

  const activeSpec = layerSpecs[activeLayer];

  const handleMove = (e) => {
    const el = stageRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const nx = (e.clientX - r.left) / r.width;
    const ny = (e.clientY - r.top) / r.height;
    setTilt({
      rx: 18 - ny * 20,
      ry: -20 + nx * 36,
      px: nx * 100,
      py: ny * 100,
    });
  };

  const handleLeave = () => {
    setTilt({ rx: 14, ry: -18, px: 50, py: 40 });
  };

  return (
    <div
      ref={stageRef}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      className={`relative rounded-3xl border border-cyan-400/25 bg-[#080B12]/90 backdrop-blur-2xl p-5 sm:p-6 overflow-hidden shadow-[0_30px_70px_-20px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.16)] ${className}`}
    >
      {/* Dynamic Cursor-Reactive Specular Field */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-300"
        style={{
          background: `radial-gradient(360px circle at ${tilt.px}% ${tilt.py}%, rgba(34,211,238,0.18), rgba(37,99,235,0.08) 42%, rgba(16,185,129,0.04) 68%, transparent 82%)`,
        }}
      />

      {/* Interactive Mode Switcher Dock */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_10px_#10b981] animate-pulse" />
          <span className="text-[10px] font-mono font-bold tracking-[0.22em] text-cyan-300 uppercase">
            3D Holographic Architecture Matrix
          </span>
        </div>

        <AegisSegmented3D
          value={activeLayer}
          onChange={setActiveLayer}
          options={[
            { value: 'engine', label: 'CBT Engine' },
            { value: 'shield', label: 'Proctor Shield' },
            { value: 'ledger', label: 'Audit Vault' },
          ]}
        />
      </div>

      <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
        {/* True CSS Preserve-3D Isometric Multi-Layer Cube Stage */}
        <div className="lg:col-span-6 flex items-center justify-center py-6 min-h-[230px]" style={{ perspective: '950px' }}>
          <div
            className="relative w-44 h-44 transition-transform duration-200 ease-out"
            style={{
              transformStyle: 'preserve-3d',
              transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
            }}
          >
            {/* Orbital Halo Ring 1 (Cyan) */}
            <div
              aria-hidden="true"
              className="absolute -inset-6 rounded-full border border-cyan-400/35 pointer-events-none"
              style={{ transform: 'rotateX(72deg) translateZ(-26px)', boxShadow: '0 0 28px rgba(34,211,238,0.22)' }}
            />
            {/* Orbital Halo Ring 2 (Emerald) */}
            <div
              aria-hidden="true"
              className="absolute -inset-3 rounded-full border border-dashed border-emerald-400/40 pointer-events-none"
              style={{ transform: 'rotateX(72deg) rotateZ(24deg) translateZ(18px)' }}
            />

            {/* Layer Base: Audit Vault (Sapphire Bottom Plate) */}
            <button
              type="button"
              onClick={() => setActiveLayer('ledger')}
              className={`absolute inset-2 rounded-2xl border backdrop-blur-md transition-all duration-300 cursor-pointer flex items-end justify-between p-3 text-left ${
                activeLayer === 'ledger'
                  ? 'border-emerald-400/80 bg-emerald-500/20 shadow-[0_0_32px_rgba(16,185,129,0.4)]'
                  : 'border-blue-500/35 bg-blue-950/45 hover:border-emerald-400/50'
              }`}
              style={{ transform: 'translateZ(-28px)' }}
            >
              <span className="text-[9px] font-mono font-bold text-emerald-300 tracking-widest">L3 // CRYPTO LEDGER</span>
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
            </button>

            {/* Layer Mid: Proctor Telemetry Plane */}
            <button
              type="button"
              onClick={() => setActiveLayer('shield')}
              className={`absolute inset-2 rounded-2xl border backdrop-blur-md transition-all duration-300 cursor-pointer flex items-end justify-between p-3 text-left ${
                activeLayer === 'shield'
                  ? 'border-blue-400/85 bg-blue-500/25 shadow-[0_0_34px_rgba(37,99,235,0.45)]'
                  : 'border-cyan-400/30 bg-[#0d1629]/75 hover:border-blue-400/60'
              }`}
              style={{ transform: 'translateZ(10px)' }}
            >
              <span className="text-[9px] font-mono font-bold text-blue-300 tracking-widest">L2 // PROCTOR SHIELD</span>
              <span className="w-2 h-2 rounded-full bg-blue-400" />
            </button>

            {/* Layer Top: Exam Engine Crystal Cap */}
            <button
              type="button"
              onClick={() => setActiveLayer('engine')}
              className={`absolute inset-2 rounded-2xl border backdrop-blur-xl transition-all duration-300 cursor-pointer flex flex-col justify-between p-3.5 text-left ${
                activeLayer === 'engine'
                  ? 'border-cyan-300/90 bg-gradient-to-br from-cyan-400/25 via-blue-600/20 to-emerald-500/15 shadow-[0_0_38px_rgba(34,211,238,0.42),inset_0_1px_0_rgba(255,255,255,0.4)]'
                  : 'border-white/20 bg-slate-900/80 hover:border-cyan-400/60'
              }`}
              style={{ transform: 'translateZ(48px)' }}
            >
              <div className="flex items-center justify-between w-full">
                <span className="text-[9px] font-mono font-bold text-cyan-300 tracking-widest">L1 // CBT CORE</span>
                <span className="w-2 h-2 rounded-full bg-cyan-300 shadow-[0_0_8px_#22d3ee]" />
              </div>
              <svg viewBox="0 0 80 34" className="w-full h-8 opacity-90" aria-hidden="true">
                <path d="M4 26 L22 14 L38 20 L58 6 L76 12" fill="none" stroke="#22d3ee" strokeWidth="1.8" strokeLinecap="round" />
                <circle cx="22" cy="14" r="2.2" fill="#2563eb" />
                <circle cx="58" cy="6" r="2.5" fill="#10b981" />
              </svg>
            </button>
          </div>
        </div>

        {/* Interactive Layer Readout & Telemetry Signal Diagram */}
        <div className="lg:col-span-6 space-y-4 text-left">
          <div className="text-[11px] font-mono font-bold tracking-[0.2em] uppercase text-neutral-400">
            {activeSpec.tag}
          </div>
          <h3 className="text-2xl font-extrabold text-white tracking-tight">
            {activeSpec.title}
          </h3>
          <p className="text-xs sm:text-sm text-neutral-300 leading-relaxed">
            Move your cursor across the 3D prism core or click any crystal plane to inspect each verifiable execution layer inside HRTA AEGIS.
          </p>

          <div className="grid grid-cols-3 gap-2.5 pt-1">
            {[
              { id: 'engine', label: 'Scoring', val: 'Exact Range' },
              { id: 'shield', label: 'Acoustic', val: 'RMS dBFS' },
              { id: 'ledger', label: 'Audit', val: 'SHA-256' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveLayer(item.id)}
                className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all ${
                  activeLayer === item.id
                    ? 'bg-cyan-500/15 border-cyan-400/50 shadow-[0_3px_0_rgba(8,51,68,0.7),0_0_16px_rgba(34,211,238,0.18)]'
                    : 'bg-white/[0.03] border-white/10 hover:border-white/25 shadow-[0_2px_0_rgba(0,0,0,0.8)]'
                }`}
              >
                <div className="text-[9px] font-mono uppercase tracking-wider text-neutral-400">{item.label}</div>
                <div className={`text-xs font-bold mt-0.5 ${activeLayer === item.id ? 'text-cyan-300' : 'text-white'}`}>
                  {item.val}
                </div>
              </button>
            ))}
          </div>

          <div className="pt-2 flex items-center justify-between text-[11px] font-mono border-t border-white/10">
            <span className="text-neutral-400">Active Spec</span>
            <span className={`font-bold ${activeSpec.accent}`}>{activeSpec.metric}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * 5. Cursor-Reactive 3D Photo / Product-Snapshot Trail Studio
 * Spawns tilted frosted-prism preview cards along pointer motion with clean fade/scale physics,
 * plus an accessible interactive 3D Card Deck fallback on touch / reduced-motion devices.
 */
export function AegisSnapshotTrail3D({ onExploreRoute, className = '' }) {
  const stageRef = useRef(null);
  const lastSpawnRef = useRef({ x: -999, y: -999, time: 0 });
  const cardIndexRef = useRef(0);
  const nextIdRef = useRef(1);
  const [viewMode, setViewMode] = useState('trail');
  const [trailCards, setTrailCards] = useState([]);
  const [activeCardIndex, setActiveCardIndex] = useState(0);

  const snapshots = [
    {
      id: 'cbt-palette',
      tag: '01 // WORKSPACE',
      title: 'Standardized 4-Color CBT Runner',
      subtitle: 'Answered · Marked · Unvisited Palette',
      route: '/features',
      accent: 'from-blue-600/35 via-cyan-500/20 to-emerald-500/15',
      visual: 'palette',
    },
    {
      id: 'physics-lab',
      tag: '02 // COMPUTATION',
      title: 'Real-Time 3D Vector Physics',
      subtitle: 'Inclined Plane · Projectile · Gaussian Optics',
      route: '/features',
      accent: 'from-cyan-500/35 via-blue-600/20 to-slate-900/60',
      visual: 'optics',
    },
    {
      id: 'qr-scorecard',
      tag: '03 // VERIFICATION',
      title: 'Cryptographic QR Scorecard',
      subtitle: 'Instant Public Authenticity Lookup',
      route: '/verify-scorecard',
      accent: 'from-emerald-500/35 via-cyan-500/20 to-blue-600/15',
      visual: 'qr',
    },
    {
      id: 'acoustic-proctor',
      tag: '04 // PROCTORING',
      title: 'Human-Reviewed Signal Telemetry',
      subtitle: 'RMS dBFS · Replay Nonce · Zero Auto-Ban',
      route: '/security',
      accent: 'from-blue-500/35 via-indigo-500/20 to-cyan-500/15',
      visual: 'wave',
    },
    {
      id: 'mobile-sync',
      tag: '05 // HYBRID EXAMS',
      title: 'Mobile Subjective Paper Sync',
      subtitle: 'QR-Linked Handwritten Script Capture',
      route: '/how-it-works',
      accent: 'from-cyan-400/30 via-emerald-500/25 to-slate-900/70',
      visual: 'sync',
    },
    {
      id: 'nat-shield',
      tag: '06 // CAMPUS SCALE',
      title: 'Exam-Hall NAT Rate Shield',
      subtitle: 'Built for 500+ Concurrent Lab Logins',
      route: '/pricing',
      accent: 'from-emerald-400/30 via-blue-600/25 to-cyan-500/20',
      visual: 'bars',
    },
  ];

  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setViewMode('deck');
    }
  }, []);

  useEffect(() => {
    if (trailCards.length === 0) return undefined;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setTrailCards((prev) => prev.filter((item) => now - item.createdAt < 1150));
    }, 120);
    return () => window.clearInterval(timer);
  }, [trailCards.length]);

  const spawnAtPoint = (clientX, clientY) => {
    if (viewMode !== 'trail') return;
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const now = performance.now();
    const dx = x - lastSpawnRef.current.x;
    const dy = y - lastSpawnRef.current.y;
    const dist = Math.hypot(dx, dy);

    if (dist < 62 && now - lastSpawnRef.current.time < 170) return;

    const clampAngle = Math.max(-14, Math.min(14, dx * 0.14));
    const idx = cardIndexRef.current % snapshots.length;
    cardIndexRef.current += 1;
    lastSpawnRef.current = { x, y, time: now };

    const cardObj = {
      uid: nextIdRef.current++,
      x: Math.max(92, Math.min(rect.width - 92, x)),
      y: Math.max(66, Math.min(rect.height - 66, y)),
      rotate: Number(clampAngle.toFixed(1)),
      spec: snapshots[idx],
      createdAt: Date.now(),
    };

    setActiveCardIndex(idx);
    setTrailCards((prev) => [...prev.slice(-7), cardObj]);
  };

  const renderMiniVisual = (kind) => {
    if (kind === 'palette') {
      const colors = ['bg-emerald-400', 'bg-emerald-400', 'bg-rose-400', 'bg-purple-400', 'bg-cyan-400', 'bg-emerald-400', 'bg-white/20', 'bg-purple-400'];
      return (
        <div className="grid grid-cols-4 gap-1.5 w-full pt-1">
          {colors.map((c, idx) => (
            <div key={idx} className={`h-4 rounded ${c} opacity-85 shadow-inner`} />
          ))}
        </div>
      );
    }
    if (kind === 'optics') {
      return (
        <svg viewBox="0 0 120 40" className="w-full h-10" aria-hidden="true">
          <line x1="6" y1="20" x2="114" y2="20" stroke="#475569" strokeWidth="1" strokeDasharray="3 3" />
          <path d="M60 4 Q68 20 60 36 Q52 20 60 4 Z" fill="rgba(34,211,238,0.28)" stroke="#22d3ee" strokeWidth="1.2" />
          <path d="M18 10 L60 10 L98 30" fill="none" stroke="#f43f5e" strokeWidth="1.4" />
          <path d="M18 10 L102 28" fill="none" stroke="#fbbf24" strokeWidth="1.1" strokeDasharray="2 2" />
        </svg>
      );
    }
    if (kind === 'qr') {
      return (
        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="grid grid-cols-3 gap-1 p-1.5 rounded-lg bg-white/90">
            {[1, 1, 0, 1, 0, 1, 0, 1, 1].map((on, i) => (
              <span key={i} className={`w-2 h-2 rounded-[1px] ${on ? 'bg-slate-950' : 'bg-transparent'}`} />
            ))}
          </div>
          <div className="flex-1 space-y-1">
            <div className="h-2 rounded-full bg-emerald-400/80 w-full" />
            <div className="h-2 rounded-full bg-cyan-400/50 w-3/4" />
            <div className="text-[9px] font-mono text-emerald-300 font-bold">VERIFIED SEAL</div>
          </div>
        </div>
      );
    }
    if (kind === 'wave') {
      return (
        <svg viewBox="0 0 120 36" className="w-full h-9" aria-hidden="true">
          <path d="M2 18 H18 L24 7 L32 30 L40 12 L48 25 L56 18 H72 L78 5 L86 29 L94 14 L102 18 H118" fill="none" stroke="#22d3ee" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    }
    if (kind === 'sync') {
      return (
        <div className="flex items-center gap-2 pt-1">
          <span className="h-8 w-6 rounded border border-cyan-400/60 bg-cyan-500/15 flex items-center justify-center text-[8px] font-mono text-cyan-200">QR</span>
          <span className="flex-1 h-[2px] bg-gradient-to-r from-cyan-400 via-blue-400 to-emerald-400" />
          <span className="h-8 w-12 rounded border border-emerald-400/50 bg-emerald-500/15 flex items-center justify-center text-[8px] font-mono text-emerald-200">SYNCED</span>
        </div>
      );
    }
    return (
      <div className="flex items-end gap-1.5 h-10 pt-1">
        {[42, 68, 54, 92, 76, 100, 84].map((h, i) => (
          <div
            key={i}
            style={{ height: `${h}%` }}
            className="flex-1 rounded-t bg-gradient-to-t from-blue-600/80 via-cyan-400/80 to-emerald-300/90"
          />
        ))}
      </div>
    );
  };

  const activeFeature = snapshots[activeCardIndex] || snapshots[0];

  return (
    <div className={`rounded-3xl border border-cyan-400/25 bg-[#070A11]/90 backdrop-blur-2xl overflow-hidden shadow-[0_24px_60px_-18px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.14)] ${className}`}>
      {/* Header Dock */}
      <div className="px-5 py-3.5 border-b border-white/[0.08] bg-gradient-to-b from-white/[0.04] to-transparent flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-left">
          <img
            src="/assets/brand/aegis-orbit-logo.png"
            alt="HRTA Aegis"
            className="w-6 h-6 rounded-full border border-cyan-400/40 object-cover"
          />
          <div>
            <div className="text-[11px] font-mono font-bold tracking-[0.18em] text-cyan-300 uppercase">
              Interactive Visual Trail
            </div>
            <div className="text-[11px] text-slate-400">
              {viewMode === 'trail'
                ? 'Sweep your cursor across the canvas to spawn live 3D platform cards'
                : 'Click any 3D platform snapshot card below to inspect'}
            </div>
          </div>
        </div>

        <AegisSegmented3D
          value={viewMode}
          onChange={(m) => {
            setViewMode(m);
            if (m !== 'trail') setTrailCards([]);
          }}
          options={[
            { value: 'trail', label: 'Cursor Trail' },
            { value: 'deck', label: '3D Deck View' },
          ]}
        />
      </div>

      {viewMode === 'trail' ? (
        <div
          ref={stageRef}
          onPointerMove={(e) => spawnAtPoint(e.clientX, e.clientY)}
          onPointerDown={(e) => spawnAtPoint(e.clientX, e.clientY)}
          onPointerLeave={() => setTrailCards([])}
          className="relative h-72 sm:h-80 w-full overflow-hidden select-none cursor-crosshair bg-[radial-gradient(ellipse_65%_55%_at_50%_45%,rgba(37,99,235,0.16),rgba(6,182,212,0.08)_48%,transparent_80%)]"
        >
          {/* Ambient Hint Layer (fades behind active trail cards) */}
          <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center pointer-events-none">
            <span className="text-[10px] font-mono font-bold uppercase tracking-[0.26em] text-cyan-300/80 mb-2">
              {activeFeature.tag}
            </span>
            <h3 className="text-xl sm:text-3xl font-extrabold text-white/90 tracking-tight max-w-xl">
              {activeFeature.title}
            </h3>
            <p className="text-xs sm:text-sm text-slate-400 mt-1.5">
              {activeFeature.subtitle}
            </p>
          </div>

          {/* Spawned 3D Photo/Snapshot Trail Cards */}
          {trailCards.map((card, i) => {
            const isNewest = i === trailCards.length - 1;
            return (
              <div
                key={card.uid}
                className={`aegis-trail-card pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-52 rounded-2xl border border-cyan-300/45 bg-gradient-to-br ${card.spec.accent} backdrop-blur-xl p-3.5 shadow-[0_22px_45px_rgba(0,0,0,0.85),0_0_24px_rgba(34,211,238,0.24),inset_0_1px_0_rgba(255,255,255,0.28)]`}
                style={{
                  left: `${card.x}px`,
                  top: `${card.y}px`,
                  transform: `translate3d(-50%, -50%, 0) rotate(${card.rotate}deg) scale(${isNewest ? 1 : 0.94})`,
                  opacity: isNewest ? 0.98 : 0.72,
                  zIndex: 10 + i,
                }}
              >
                <div className="text-[9px] font-mono font-bold text-cyan-200 tracking-widest uppercase">
                  {card.spec.tag}
                </div>
                <div className="text-xs font-bold text-white mt-0.5 truncate">
                  {card.spec.title}
                </div>
                <div className="mt-2 p-2 rounded-xl bg-[#070A12]/80 border border-white/10">
                  {renderMiniVisual(card.spec.visual)}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="p-5 sm:p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {snapshots.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveCardIndex(idx);
                onExploreRoute?.(item.route);
              }}
              className={`aurora-border-card p-4 text-left cursor-pointer group transition-all hover:-translate-y-1 bg-gradient-to-br ${item.accent}`}
            >
              <div className="text-[9px] font-mono font-bold text-cyan-300 tracking-widest uppercase">
                {item.tag}
              </div>
              <div className="text-sm font-bold text-white mt-1">
                {item.title}
              </div>
              <div className="text-[11px] text-slate-300/90 mt-0.5 mb-3">
                {item.subtitle}
              </div>
              <div className="p-2.5 rounded-xl bg-[#070A12]/85 border border-white/10">
                {renderMiniVisual(item.visual)}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
