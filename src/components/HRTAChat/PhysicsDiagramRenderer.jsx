import React, { useState, useRef, useMemo } from 'react';

/**
 * HRTA Native High-Precision 3D Mathematical & Physics Vector Engine
 * Computes authentic trigonometric, kinematic, dynamic, and optical equations:
 * 1. Inclined Plane: Exact wedge trigonometry, normal force N = mg cosθ, parallel gravity mg sinθ,
 *    static/kinetic friction f = μN, and net acceleration a = g(sinθ - μ cosθ) with 3D extruded prism geometry.
 * 2. Projectile Motion: True Newtonian parabolic trajectory points, range R = u²sin(2θ)/g,
 *    max height H_max = u_y²/(2g), time of flight T = 2u_y/g, and instantaneous tangent velocity vectors.
 * 3. Uniform Circular Motion: Exact centripetal acceleration a_c = v²/r = ω²r,
 *    centripetal force F_c = mv²/r, angular velocity ω, period T, and 3D orbital depth cues.
 * 4. Gaussian Thin Lens Optics: Cartesian ray-tracing via 1/v - 1/u = 1/f, magnification m = v/u,
 *    image height h_i = m*h_o, real/virtual & inverted/erect classification, and 3D biconvex lens volume.
 */

function parseNum(val, defaultVal) {
  if (val === undefined || val === null) return defaultVal;
  if (typeof val === 'number') return isNaN(val) ? defaultVal : val;
  const match = String(val).match(/[-+]?[0-9]*\.?[0-9]+/);
  if (!match) return defaultVal;
  const n = parseFloat(match[0]);
  return isNaN(n) ? defaultVal : n;
}

export default function PhysicsDiagramRenderer({ data, diagramConfig, rawText }) {
  const [showSource, setShowSource] = useState(false);
  const [showTuner, setShowTuner] = useState(false);
  const [tuneOverrides, setTuneOverrides] = useState({});
  const [zoom, setZoom] = useState(1);
  const [isFull, setIsFull] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, px: 50, py: 35 });
  const svgRef = useRef(null);

  let rawConfig = data ?? diagramConfig;
  if (typeof rawConfig === 'string') {
    try {
      rawConfig = JSON.parse(rawConfig);
    } catch {
      rawConfig = null;
    }
  }

  if (!rawConfig || typeof rawConfig !== 'object') {
    return (
      <div className="my-3 p-3 bg-[#080B12]/90 rounded-2xl border border-cyan-400/30 text-xs font-mono text-cyan-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
        <code>{rawText || String(data)}</code>
      </div>
    );
  }

  const config = { ...rawConfig, ...tuneOverrides };
  const diagramType = (config.type || config.diagram || 'inclined_plane').toLowerCase();

  const handleDownloadSVG = () => {
    if (!svgRef.current) return;
    const svgData = new XMLSerializer().serializeToString(svgRef.current);
    const blob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `HRTA_3D_Physics_${diagramType}_${Date.now()}.svg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setDownloaded(true);
    setTimeout(() => setDownloaded(false), 2000);
  };

  const handleStageMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const nx = (e.clientX - r.left) / r.width;
    const ny = (e.clientY - r.top) / r.height;
    setTilt({
      rx: Number(((0.5 - ny) * 3.5).toFixed(2)),
      ry: Number(((nx - 0.5) * 4.5).toFixed(2)),
      px: Math.round(nx * 100),
      py: Math.round(ny * 100),
    });
  };

  const btn3d =
    'px-2.5 py-1 rounded-lg bg-gradient-to-b from-slate-800 to-slate-900 hover:from-cyan-500/20 hover:to-blue-600/20 text-cyan-200 border border-cyan-400/30 shadow-[0_2px_0_#020617,inset_0_1px_0_rgba(255,255,255,0.16)] active:translate-y-[1.5px] active:shadow-none cursor-pointer transition-all text-[10px] font-mono font-semibold';

  const sliderControls = useMemo(() => {
    if (diagramType.includes('inclined') || diagramType.includes('free_body')) {
      return [
        { key: 'angle', label: 'Angle θ (°)', min: 10, max: 65, step: 1, val: Math.min(65, Math.max(10, parseNum(config.angle ?? config.theta, 30))) },
        { key: 'mass', label: 'Mass m (kg)', min: 1, max: 25, step: 0.5, val: Math.max(0.1, parseNum(config.mass ?? config.m, 5)) },
        { key: 'friction', label: 'Friction μ', min: 0, max: 1, step: 0.05, val: Math.max(0, Math.min(1, parseNum(config.friction ?? config.mu ?? config.coefficient_of_friction, 0.2))) },
      ];
    }
    if (diagramType.includes('projectile')) {
      return [
        { key: 'velocity', label: 'Speed u (m/s)', min: 8, max: 60, step: 1, val: Math.max(5, parseNum(config.velocity ?? config.u ?? config.speed, 25)) },
        { key: 'angle', label: 'Launch θ (°)', min: 15, max: 85, step: 1, val: Math.min(85, Math.max(10, parseNum(config.angle ?? config.theta, 45))) },
      ];
    }
    if (diagramType.includes('circular')) {
      return [
        { key: 'radius', label: 'Radius r (m)', min: 0.5, max: 10, step: 0.5, val: Math.max(0.2, parseNum(config.radius ?? config.r, 2.5)) },
        { key: 'velocity', label: 'Velocity v (m/s)', min: 1, max: 20, step: 0.5, val: Math.max(0.5, parseNum(config.velocity ?? config.v ?? config.speed, 6.0)) },
        { key: 'angle', label: 'Phase θ (°)', min: 0, max: 360, step: 5, val: parseNum(config.angle ?? config.theta, 35) },
      ];
    }
    if (diagramType.includes('optics') || diagramType.includes('lens')) {
      return [
        { key: 'focalLength', label: 'Focal f (mm)', min: 25, max: 110, step: 5, val: parseNum(config.focalLength ?? config.f, 65) },
        { key: 'objectDistance', label: 'Object u (mm)', min: 20, max: 180, step: 5, val: Math.abs(parseNum(config.objectDistance ?? config.u, 110)) },
      ];
    }
    return [];
  }, [diagramType, config]);

  return (
    <div
      className={`my-4 rounded-2xl border border-cyan-400/35 bg-[#060911]/95 backdrop-blur-2xl overflow-hidden shadow-[0_24px_60px_-16px_rgba(0,0,0,0.9),0_0_32px_-12px_rgba(6,182,212,0.28),inset_0_1px_0_rgba(255,255,255,0.16)] transition-all ${
        isFull ? 'fixed inset-4 z-50 flex flex-col m-0 max-w-none shadow-2xl' : ''
      }`}
    >
      {/* Machined 3D Header Toolbar */}
      <div className="bg-gradient-to-b from-[#111827]/95 to-[#0b101b]/95 border-b border-cyan-400/25 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200">
        <div className="flex items-center gap-2 font-mono font-bold text-cyan-300">
          <span className="w-2 h-2 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
          <span className="uppercase tracking-wider text-[11px]">HRTA 3D Physics Engine</span>
          <span className="bg-cyan-500/15 text-cyan-200 border border-cyan-400/35 text-[9px] px-2 py-0.5 rounded-full font-black uppercase shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]">
            {diagramType.replace('_', ' ')}
          </span>
        </div>

        {/* 3D Action Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          {sliderControls.length > 0 && (
            <button
              type="button"
              onClick={() => setShowTuner(!showTuner)}
              className={`px-2.5 py-1 rounded-lg border font-mono text-[10px] font-bold cursor-pointer transition-all shadow-[0_2px_0_#020617,inset_0_1px_0_rgba(255,255,255,0.2)] active:translate-y-[1.5px] ${
                showTuner
                  ? 'bg-gradient-to-b from-cyan-500/35 to-blue-600/35 border-cyan-300/60 text-white'
                  : 'bg-gradient-to-b from-slate-800 to-slate-900 border-cyan-400/30 text-cyan-200 hover:border-cyan-300/50'
              }`}
            >
              {showTuner ? 'Hide Sliders' : 'Tune Params'}
            </button>
          )}
          <button type="button" onClick={() => setZoom((z) => Math.max(0.6, z - 0.2))} title="Zoom Out" className={btn3d}>
            −
          </button>
          <span className="text-[10px] text-slate-400 w-9 text-center font-mono font-bold">{Math.round(zoom * 100)}%</span>
          <button type="button" onClick={() => setZoom((z) => Math.min(2.0, z + 0.2))} title="Zoom In" className={btn3d}>
            +
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setTuneOverrides({});
            }}
            title="Reset View & Parameters"
            className={btn3d}
          >
            Reset
          </button>

          <span className="h-3.5 w-px bg-slate-700/80 mx-0.5" />

          <button type="button" onClick={handleDownloadSVG} title="Download SVG Diagram" className={btn3d}>
            {downloaded ? 'Saved SVG' : 'Export SVG'}
          </button>
          <button type="button" onClick={() => setIsFull(!isFull)} title={isFull ? 'Exit Fullscreen' : 'Fullscreen View'} className={btn3d}>
            {isFull ? 'Exit Full' : 'Expand 3D'}
          </button>
          <button
            type="button"
            onClick={() => setShowSource(!showSource)}
            title="Toggle Semantic Data"
            className="px-2.5 py-1 rounded-lg bg-gradient-to-b from-slate-800 to-slate-900 hover:from-blue-500/20 hover:to-indigo-600/20 text-blue-200 border border-blue-400/30 shadow-[0_2px_0_#020617,inset_0_1px_0_rgba(255,255,255,0.16)] active:translate-y-[1.5px] cursor-pointer transition-all text-[10px] font-mono font-semibold"
          >
            {showSource ? 'Hide JSON' : 'Model Data'}
          </button>
        </div>
      </div>

      {/* Interactive Live Parameter Scrubber Bar */}
      {showTuner && sliderControls.length > 0 && (
        <div className="bg-[#090F1B]/95 border-b border-cyan-400/20 px-4 py-2.5 grid grid-cols-1 sm:grid-cols-3 gap-3 text-[11px] font-mono">
          {sliderControls.map((ctrl) => (
            <label key={ctrl.key} className="flex flex-col gap-1 text-slate-300">
              <div className="flex justify-between text-[10px]">
                <span className="text-cyan-300 font-semibold">{ctrl.label}</span>
                <span className="text-white font-bold">{ctrl.val}</span>
              </div>
              <input
                type="range"
                min={ctrl.min}
                max={ctrl.max}
                step={ctrl.step}
                value={ctrl.val}
                onChange={(e) => setTuneOverrides((prev) => ({ ...prev, [ctrl.key]: parseFloat(e.target.value) }))}
                className="w-full accent-cyan-400 cursor-pointer"
              />
            </label>
          ))}
        </div>
      )}

      {/* 3D Perspective Stage */}
      <div
        onPointerMove={handleStageMove}
        onPointerLeave={() => setTilt({ rx: 0, ry: 0, px: 50, py: 35 })}
        className={`relative p-4 overflow-auto flex justify-center items-center ${isFull ? 'flex-1 bg-[#05080F]' : 'min-h-[320px]'}`}
        style={{ perspective: '1200px' }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background: `radial-gradient(360px circle at ${tilt.px}% ${tilt.py}%, rgba(34,211,238,0.12), rgba(37,99,235,0.05) 45%, transparent 75%)`,
          }}
        />
        <div
          className="relative z-10"
          style={{
            transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) scale(${zoom})`,
            transformOrigin: 'center center',
            transition: 'transform 160ms ease-out',
          }}
        >
          <svg
            ref={svgRef}
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 520 340"
            className="max-w-full h-auto drop-shadow-[0_18px_36px_rgba(0,0,0,0.85)] rounded-xl"
            width="520"
            height="340"
          >
            <defs>
              <marker id="arrow-blue" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#38bdf8" />
              </marker>
              <marker id="arrow-red" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#f43f5e" />
              </marker>
              <marker id="arrow-green" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#34d399" />
              </marker>
              <marker id="arrow-amber" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#fbbf24" />
              </marker>
              <marker id="arrow-purple" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#a855f7" />
              </marker>

              {/* 3D Shaded Gradients aligned with HRTA Prism Palette */}
              <radialGradient id="stageBgGrad" cx="50%" cy="22%" r="75%">
                <stop offset="0%" stopColor="#0f1b2e" />
                <stop offset="55%" stopColor="#060a14" />
                <stop offset="100%" stopColor="#03050a" />
              </radialGradient>
              <linearGradient id="planeGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="rgba(34, 211, 238, 0.34)" />
                <stop offset="55%" stopColor="rgba(37, 99, 235, 0.22)" />
                <stop offset="100%" stopColor="rgba(15, 23, 42, 0.92)" />
              </linearGradient>
              <linearGradient id="wedgeSideGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#1e3a5f" />
                <stop offset="100%" stopColor="#091324" />
              </linearGradient>
              <linearGradient id="blockFaceGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#2563eb" stopOpacity="0.88" />
                <stop offset="100%" stopColor="#0f172a" stopOpacity="0.96" />
              </linearGradient>
              <linearGradient id="lensGlassGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#67e8f9" stopOpacity="0.48" />
                <stop offset="45%" stopColor="#22d3ee" stopOpacity="0.18" />
                <stop offset="100%" stopColor="#2563eb" stopOpacity="0.38" />
              </linearGradient>
              <radialGradient id="sphereOrbGrad" cx="32%" cy="28%" r="70%">
                <stop offset="0%" stopColor="#e0f2fe" />
                <stop offset="38%" stopColor="#22d3ee" />
                <stop offset="100%" stopColor="#1e3a8a" />
              </radialGradient>
              <filter id="neonGlow" x="-25%" y="-25%" width="150%" height="150%">
                <feGaussianBlur stdDeviation="2.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* 3D Illuminated Obsidian Stage & Perspective Floor Grid */}
            <rect width="520" height="340" fill="url(#stageBgGrad)" rx="12" />
            <ellipse cx="260" cy="315" rx="220" ry="26" fill="rgba(34, 211, 238, 0.06)" />
            <path d="M 0 40 L 520 40 M 0 80 L 520 80 M 0 120 L 520 120 M 0 160 L 520 160 M 0 200 L 520 200 M 0 240 L 520 240 M 0 280 L 520 280" stroke="#1e293b" strokeOpacity="0.65" strokeWidth="0.6" strokeDasharray="4 4" />
            <path d="M 60 0 L 60 340 M 120 0 L 120 340 M 180 0 L 180 340 M 240 0 L 240 340 M 300 0 L 300 340 M 360 0 L 360 340 M 420 0 L 420 340 M 480 0 L 480 340" stroke="#1e293b" strokeOpacity="0.65" strokeWidth="0.6" strokeDasharray="4 4" />

            {/* Render Selected Dynamic 3D Physics Concept Diagram */}
            {diagramType.includes('inclined') || diagramType.includes('free_body') ? (
              <RenderInclinedPlaneDiagram config={config} />
            ) : diagramType.includes('projectile') ? (
              <RenderProjectileDiagram config={config} />
            ) : diagramType.includes('circular') ? (
              <RenderCircularMotionDiagram config={config} />
            ) : diagramType.includes('optics') || diagramType.includes('lens') ? (
              <RenderOpticsDiagram config={config} />
            ) : (
              <g>
                <text x="260" y="158" textAnchor="middle" fill="#fbbf24" fontSize="13" fontWeight="bold">
                  Unsupported physics diagram type: &quot;{diagramType}&quot;
                </text>
                <text x="260" y="182" textAnchor="middle" fill="#94a3b8" fontSize="11">
                  Supported renderers: inclined_plane, projectile, circular, optics
                </text>
              </g>
            )}
          </svg>
        </div>
      </div>

      {showSource && (
        <div className="bg-[#090D16] border-t border-cyan-400/25 p-3 text-xs font-mono text-cyan-300 overflow-x-auto">
          <div className="text-[10px] text-slate-400 uppercase tracking-widest font-black mb-1">Semantic Physics Model:</div>
          <pre>{JSON.stringify(config, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}

/**
 * 1. 3D EXTRUDED INCLINED PLANE & VECTOR FORCE DECOMPOSITION
 */
function RenderInclinedPlaneDiagram({ config }) {
  const thetaDeg = Math.min(65, Math.max(10, parseNum(config.angle ?? config.theta, 30)));
  const mass = Math.max(0.1, parseNum(config.mass ?? config.m, 5));
  const mu = Math.max(0, Math.min(1.0, parseNum(config.friction ?? config.mu ?? config.coefficient_of_friction, 0.2)));
  const g = parseNum(config.g ?? config.gravity, 9.8);

  const thetaRad = (thetaDeg * Math.PI) / 180;
  const sinT = Math.sin(thetaRad);
  const cosT = Math.cos(thetaRad);

  const W = mass * g;
  const W_perp = W * cosT;
  const W_parallel = W * sinT;
  const N_force = W_perp;
  const f_friction = Math.min(mu * N_force, W_parallel);
  const F_net = Math.max(0, W_parallel - mu * N_force);
  const accel = F_net / mass;

  const groundY = 272;
  const startX = 50;
  const hypotenuseLength = 340;
  const baseWidth = hypotenuseLength * cosT;
  const wedgeHeight = hypotenuseLength * sinT;
  const apexX = startX + baseWidth;
  const apexY = groundY - wedgeHeight;
  const dx3d = 18;
  const dy3d = -14;

  const blockT = 0.52;
  const blockCenterX = startX + blockT * baseWidth;
  const blockCenterY = groundY - blockT * wedgeHeight;

  const normalVecLen = Math.min(85, Math.max(35, 20 + N_force * 0.9));
  const frictionVecLen = Math.min(85, Math.max(25, 15 + f_friction * 1.1));
  const parallelVecLen = Math.min(85, Math.max(25, 15 + W_parallel * 1.1));
  const perpVecLen = Math.min(85, Math.max(25, 15 + W_perp * 0.9));
  const weightVecLen = Math.min(95, Math.max(40, 20 + W * 0.9));

  const arcR = 48;
  const arcEndX = startX + arcR * Math.cos(thetaRad);
  const arcEndY = groundY - arcR * Math.sin(thetaRad);

  return (
    <g>
      {/* Isometric Shadow Floor */}
      <ellipse cx={(startX + apexX) / 2 + 6} cy={groundY + 5} rx={baseWidth * 0.52} ry="7" fill="rgba(0,0,0,0.65)" />
      <line x1="30" y1={groundY} x2="495" y2={groundY} stroke="#475569" strokeWidth="3" strokeLinecap="round" />

      {/* 3D Extruded Back Sloped Facet & Right Depth Facet */}
      <polygon
        points={`${startX},${groundY} ${apexX},${apexY} ${apexX + dx3d},${apexY + dy3d} ${startX + dx3d},${groundY + dy3d}`}
        fill="rgba(34, 211, 238, 0.14)"
        stroke="#22d3ee"
        strokeOpacity="0.45"
        strokeWidth="1.2"
      />
      <polygon
        points={`${apexX},${groundY} ${apexX},${apexY} ${apexX + dx3d},${apexY + dy3d} ${apexX + dx3d},${groundY + dy3d}`}
        fill="url(#wedgeSideGrad)"
        stroke="#2563eb"
        strokeOpacity="0.6"
        strokeWidth="1.4"
      />

      {/* Front Wedge Prism Face */}
      <polygon
        points={`${startX},${groundY} ${apexX},${groundY} ${apexX},${apexY}`}
        fill="url(#planeGrad)"
        stroke="#38bdf8"
        strokeWidth="2.5"
        filter="url(#neonGlow)"
      />

      {/* Angle θ Arc */}
      <path d={`M ${startX + arcR} ${groundY} A ${arcR} ${arcR} 0 0 0 ${arcEndX} ${arcEndY}`} fill="none" stroke="#fbbf24" strokeWidth="2.2" />
      <text x={startX + arcR + 8} y={groundY - 10} fill="#fbbf24" fontSize="13" fontWeight="bold">
        θ = {thetaDeg}°
      </text>

      {/* 3D Mass Block on Incline */}
      <g transform={`translate(${blockCenterX}, ${blockCenterY}) rotate(${-thetaDeg})`}>
        {/* 3D Top & Right Depth Faces of Block */}
        <polygon points="-32,-44 -20,-54 44,-54 32,-44" fill="rgba(103, 232, 249, 0.3)" stroke="#38bdf8" strokeWidth="1.2" />
        <polygon points="32,-44 44,-54 44,-10 32,0" fill="rgba(30, 58, 138, 0.85)" stroke="#3b82f6" strokeWidth="1.2" />
        <rect x="-32" y="-44" width="64" height="44" rx="4" fill="url(#blockFaceGrad)" stroke="#60a5fa" strokeWidth="2" />
        <text x="0" y="-18" fill="#ffffff" fontSize="12" fontWeight="black" textAnchor="middle">
          {mass} kg
        </text>

        <line x1="0" y1="-22" x2="0" y2={-22 - normalVecLen} stroke="#38bdf8" strokeWidth="2.6" markerEnd="url(#arrow-blue)" filter="url(#neonGlow)" />
        <text x="6" y={-26 - normalVecLen} fill="#38bdf8" fontSize="11" fontWeight="bold">
          N = {N_force.toFixed(1)} N
        </text>

        <line x1="0" y1="-22" x2={-frictionVecLen} y2="-22" stroke="#34d399" strokeWidth="2.6" markerEnd="url(#arrow-green)" filter="url(#neonGlow)" />
        <text x={-frictionVecLen - 12} y="-30" fill="#34d399" fontSize="10" fontWeight="bold">
          f = {f_friction.toFixed(1)} N
        </text>

        <line x1="0" y1="-22" x2={parallelVecLen} y2="-22" stroke="#94a3b8" strokeWidth="1.8" strokeDasharray="3 3" markerEnd="url(#arrow-blue)" />
        <text x={parallelVecLen + 4} y="-26" fill="#cbd5e1" fontSize="10">
          mg sinθ = {W_parallel.toFixed(1)} N
        </text>

        <line x1="0" y1="-22" x2="0" y2={-22 + perpVecLen} stroke="#94a3b8" strokeWidth="1.8" strokeDasharray="3 3" markerEnd="url(#arrow-blue)" />
        <text x="6" y={-22 + perpVecLen} fill="#cbd5e1" fontSize="10">
          mg cosθ = {W_perp.toFixed(1)} N
        </text>
      </g>

      {/* Weight Vector W = mg */}
      <line
        x1={blockCenterX}
        y1={blockCenterY - 22 * cosT}
        x2={blockCenterX}
        y2={blockCenterY - 22 * cosT + weightVecLen}
        stroke="#f43f5e"
        strokeWidth="3"
        markerEnd="url(#arrow-red)"
        filter="url(#neonGlow)"
      />
      <text x={blockCenterX + 8} y={blockCenterY - 22 * cosT + weightVecLen - 4} fill="#f43f5e" fontSize="12" fontWeight="bold">
        W = mg = {W.toFixed(1)} N
      </text>

      {/* 3D Glass HUD */}
      <g transform="translate(22, 18)">
        <rect width="186" height="98" rx="10" fill="rgba(8, 13, 25, 0.9)" stroke="#22d3ee" strokeOpacity="0.45" strokeWidth="1.2" />
        <line x1="8" y1="1" x2="178" y2="1" stroke="#67e8f9" strokeOpacity="0.45" strokeWidth="1" />
        <text x="12" y="18" fill="#38bdf8" fontSize="10" fontWeight="bold" fontFamily="monospace">3D MECHANICS TELEMETRY</text>
        <text x="12" y="36" fill="#cbd5e1" fontSize="10" fontFamily="monospace">Weight (W): {W.toFixed(2)} N</text>
        <text x="12" y="52" fill="#cbd5e1" fontSize="10" fontFamily="monospace">Normal (N): {N_force.toFixed(2)} N</text>
        <text x="12" y="68" fill="#cbd5e1" fontSize="10" fontFamily="monospace">Friction (f): {f_friction.toFixed(2)} N (μ={mu})</text>
        <text x="12" y="85" fill={accel > 0 ? '#34d399' : '#fbbf24'} fontSize="10" fontWeight="bold" fontFamily="monospace">
          {accel > 0 ? `a = ${accel.toFixed(2)} m/s² (Sliding)` : 'Static Equilibrium (a=0)'}
        </text>
      </g>
    </g>
  );
}

/**
 * 2. 3D PROJECTILE MOTION TRAJECTORY & VECTOR TANGENTS
 */
function RenderProjectileDiagram({ config }) {
  const u = Math.max(5, parseNum(config.velocity ?? config.u ?? config.speed, 25));
  const thetaDeg = Math.min(85, Math.max(10, parseNum(config.angle ?? config.theta, 45)));
  const g = parseNum(config.g ?? config.gravity, 9.8);

  const thetaRad = (thetaDeg * Math.PI) / 180;
  const sinT = Math.sin(thetaRad);
  const cosT = Math.cos(thetaRad);
  const sin2T = Math.sin(2 * thetaRad);

  const u_x = u * cosT;
  const u_y = u * sinT;
  const timeOfFlight = (2 * u_y) / g;
  const maxH = (u_y * u_y) / (2 * g);
  const range = (u * u * sin2T) / g;

  const groundY = 270;
  const startX = 60;
  const scaleX = 400 / Math.max(range, 0.001);
  const scaleY = 190 / Math.max(maxH * 1.25, 0.001);

  const trajectoryPoints = useMemo(() => {
    const points = [];
    const steps = 40;
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * timeOfFlight;
      const x = u_x * t;
      const y = u_y * t - 0.5 * g * t * t;
      points.push({ x: startX + x * scaleX, y: groundY - y * scaleY, t, vx: u_x, vy: u_y - g * t });
    }
    return points;
  }, [u_x, u_y, g, timeOfFlight, scaleX, scaleY]);

  const pathD = trajectoryPoints.reduce((acc, pt, idx) => (idx === 0 ? `M ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}` : `${acc} L ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`), '');
  const apexPt = trajectoryPoints[Math.floor(trajectoryPoints.length / 2)] || { x: startX + 200, y: groundY - 100 };
  const landingX = startX + range * scaleX;
  const areaD = `${pathD} L ${landingX.toFixed(1)} ${groundY} L ${startX} ${groundY} Z`;

  const samplePt = trajectoryPoints[Math.floor(trajectoryPoints.length * 0.25)] || trajectoryPoints[5];
  const vSampleMag = Math.sqrt(samplePt.vx * samplePt.vx + samplePt.vy * samplePt.vy);
  const vecScale = 28 / Math.max(u, 1);
  const tangentEndX = samplePt.x + samplePt.vx * vecScale;
  const tangentEndY = samplePt.y - samplePt.vy * vecScale;

  const uVecLen = 50;
  const uEndX = startX + uVecLen * cosT;
  const uEndY = groundY - uVecLen * sinT;

  return (
    <g>
      <ellipse cx={(startX + landingX) / 2} cy={groundY + 6} rx={Math.max(40, (landingX - startX) * 0.52)} ry="8" fill="rgba(34, 211, 238, 0.08)" />
      <line x1="30" y1={groundY} x2="490" y2={groundY} stroke="#64748b" strokeWidth="3" strokeLinecap="round" />

      {/* Translucent Parabolic Curtain */}
      <path d={areaD} fill="rgba(34, 211, 238, 0.07)" />
      <path d={pathD} fill="none" stroke="#38bdf8" strokeWidth="3.2" filter="url(#neonGlow)" />

      {/* Launch & Landing Spheres */}
      <circle cx={startX} cy={groundY} r="5.5" fill="#f43f5e" />
      <circle cx={landingX} cy={groundY} r="5.5" fill="#34d399" />

      {/* Initial Velocity Vector u */}
      <line x1={startX} y1={groundY} x2={uEndX} y2={uEndY} stroke="#f43f5e" strokeWidth="3" markerEnd="url(#arrow-red)" filter="url(#neonGlow)" />
      <text x={uEndX + 4} y={uEndY - 4} fill="#f43f5e" fontSize="12" fontWeight="bold">
        u = {u.toFixed(1)} m/s
      </text>

      <line x1={startX} y1={groundY} x2={uEndX} y2={groundY} stroke="#fbbf24" strokeWidth="2" strokeDasharray="3 3" markerEnd="url(#arrow-amber)" />
      <text x={startX + 14} y={groundY + 16} fill="#fbbf24" fontSize="10">u_x = {u_x.toFixed(1)}</text>

      <line x1={startX} y1={groundY} x2={startX} y2={uEndY} stroke="#fbbf24" strokeWidth="2" strokeDasharray="3 3" markerEnd="url(#arrow-amber)" />
      <text x={startX - 42} y={(groundY + uEndY) / 2} fill="#fbbf24" fontSize="10">u_y = {u_y.toFixed(1)}</text>

      {/* 3D Shaded Apex Projectile Sphere */}
      <line x1={apexPt.x} y1={apexPt.y} x2={apexPt.x} y2={groundY} stroke="#94a3b8" strokeWidth="1.5" strokeDasharray="4 4" />
      <circle cx={apexPt.x} cy={apexPt.y} r="7" fill="url(#sphereOrbGrad)" filter="url(#neonGlow)" />
      <text x={apexPt.x + 10} y={(apexPt.y + groundY) / 2} fill="#38bdf8" fontSize="11" fontWeight="bold">
        H_max = {maxH.toFixed(2)} m
      </text>

      {/* Tangent Velocity Vector at t = 0.25 T */}
      <circle cx={samplePt.x} cy={samplePt.y} r="4.5" fill="url(#sphereOrbGrad)" />
      <line x1={samplePt.x} y1={samplePt.y} x2={tangentEndX} y2={tangentEndY} stroke="#a855f7" strokeWidth="2.4" markerEnd="url(#arrow-purple)" />
      <text x={tangentEndX + 4} y={tangentEndY - 2} fill="#c084fc" fontSize="10" fontWeight="bold">
        v(t) = {vSampleMag.toFixed(1)} m/s
      </text>

      <line x1={apexPt.x + 42} y1={apexPt.y} x2={apexPt.x + 42} y2={apexPt.y + 40} stroke="#f43f5e" strokeWidth="2" markerEnd="url(#arrow-red)" />
      <text x={apexPt.x + 48} y={apexPt.y + 24} fill="#f43f5e" fontSize="11" fontWeight="bold">
        g = {g} m/s²
      </text>

      <line x1={startX} y1={groundY + 30} x2={landingX} y2={groundY + 30} stroke="#64748b" strokeWidth="1.5" />
      <line x1={startX} y1={groundY + 24} x2={startX} y2={groundY + 36} stroke="#64748b" strokeWidth="1.5" />
      <line x1={landingX} y1={groundY + 24} x2={landingX} y2={groundY + 36} stroke="#64748b" strokeWidth="1.5" />
      <text x={(startX + landingX) / 2} y={groundY + 44} fill="#94a3b8" fontSize="11" textAnchor="middle">
        Range R = {range.toFixed(2)} m
      </text>

      <g transform="translate(22, 18)">
        <rect width="194" height="98" rx="10" fill="rgba(8, 13, 25, 0.9)" stroke="#22d3ee" strokeOpacity="0.45" strokeWidth="1.2" />
        <line x1="8" y1="1" x2="186" y2="1" stroke="#67e8f9" strokeOpacity="0.45" strokeWidth="1" />
        <text x="12" y="18" fill="#38bdf8" fontSize="10" fontWeight="bold" fontFamily="monospace">PROJECTILE DYNAMICS</text>
        <text x="12" y="36" fill="#cbd5e1" fontSize="10" fontFamily="monospace">Time of Flight: {timeOfFlight.toFixed(2)} s</text>
        <text x="12" y="52" fill="#cbd5e1" fontSize="10" fontFamily="monospace">Max Height (H): {maxH.toFixed(2)} m</text>
        <text x="12" y="68" fill="#cbd5e1" fontSize="10" fontFamily="monospace">Range (R): {range.toFixed(2)} m</text>
        <text x="12" y="85" fill="#38bdf8" fontSize="10" fontWeight="bold" fontFamily="monospace">Angle: {thetaDeg}° (u={u}m/s)</text>
      </g>
    </g>
  );
}

/**
 * 3. 3D CIRCULAR MOTION DYNAMICS & CENTRIPETAL ACCELERATION
 */
function RenderCircularMotionDiagram({ config }) {
  const r = Math.max(0.2, parseNum(config.radius ?? config.r, 2.5));
  const v = Math.max(0.5, parseNum(config.velocity ?? config.v ?? config.speed, 6.0));
  const m = Math.max(0.1, parseNum(config.mass ?? config.m, 1.5));
  const posAngleDeg = parseNum(config.angle ?? config.theta, 35);

  const omega = v / r;
  const a_c = (v * v) / r;
  const F_c = m * a_c;
  const period = (2 * Math.PI * r) / v;
  const freq = 1 / period;

  const cx = 265;
  const cy = 170;
  const visualR = 92;

  const posRad = (posAngleDeg * Math.PI) / 180;
  const cosP = Math.cos(posRad);
  const sinP = Math.sin(posRad);

  const particleX = cx + visualR * cosP;
  const particleY = cy - visualR * sinP;

  const fcLen = 48;
  const fcEndX = particleX - fcLen * cosP;
  const fcEndY = particleY + fcLen * sinP;

  const vLen = 52;
  const vEndX = particleX - vLen * sinP;
  const vEndY = particleY - vLen * cosP;

  return (
    <g>
      {/* 3D Orbital Halo Shadow & Torus Rings */}
      <ellipse cx={cx} cy={cy + visualR + 18} rx={visualR * 0.92} ry="12" fill="rgba(34, 211, 238, 0.08)" />
      <circle cx={cx} cy={cy} r={visualR + 7} fill="none" stroke="#2563eb" strokeOpacity="0.25" strokeWidth="1" />
      <circle cx={cx} cy={cy} r={visualR} fill="none" stroke="#38bdf8" strokeWidth="2.8" strokeDasharray="6 3" filter="url(#neonGlow)" />

      {/* Center Core */}
      <circle cx={cx} cy={cy} r="7" fill="url(#sphereOrbGrad)" />
      <text x={cx - 22} y={cy + 20} fill="#93c5fd" fontSize="11" fontWeight="bold">O (Center)</text>

      {/* Radius Vector */}
      <line x1={cx} y1={cy} x2={particleX} y2={particleY} stroke="#94a3b8" strokeWidth="2" strokeDasharray="3 3" />
      <text x={(cx + particleX) / 2 - 12} y={(cy + particleY) / 2 + 14} fill="#cbd5e1" fontSize="10">r = {r} m</text>

      {/* Centripetal Force F_c */}
      <line x1={particleX} y1={particleY} x2={fcEndX} y2={fcEndY} stroke="#f43f5e" strokeWidth="3" markerEnd="url(#arrow-red)" filter="url(#neonGlow)" />
      <text x={fcEndX - 10} y={fcEndY + 14} fill="#f43f5e" fontSize="11" fontWeight="bold">F_c = {F_c.toFixed(1)} N</text>

      {/* Tangential Velocity v */}
      <line x1={particleX} y1={particleY} x2={vEndX} y2={vEndY} stroke="#34d399" strokeWidth="3" markerEnd="url(#arrow-green)" filter="url(#neonGlow)" />
      <text x={vEndX + 6} y={vEndY} fill="#34d399" fontSize="11" fontWeight="bold">v = {v.toFixed(1)} m/s</text>

      {/* 3D Shaded Mass Sphere */}
      <circle cx={particleX} cy={particleY} r="15" fill="url(#sphereOrbGrad)" stroke="#67e8f9" strokeWidth="1.5" filter="url(#neonGlow)" />
      <text x={particleX} y={particleY + 4} fill="#ffffff" fontSize="9.5" fontWeight="black" textAnchor="middle">{m}kg</text>

      <g transform="translate(20, 18)">
        <rect width="190" height="108" rx="10" fill="rgba(8, 13, 25, 0.9)" stroke="#22d3ee" strokeOpacity="0.45" strokeWidth="1.2" />
        <line x1="8" y1="1" x2="182" y2="1" stroke="#67e8f9" strokeOpacity="0.45" strokeWidth="1" />
        <text x="12" y="18" fill="#38bdf8" fontSize="10" fontWeight="bold" fontFamily="monospace">CIRCULAR KINEMATICS</text>
        <text x="12" y="36" fill="#cbd5e1" fontSize="10" fontFamily="monospace">Angular ω: {omega.toFixed(2)} rad/s</text>
        <text x="12" y="52" fill="#cbd5e1" fontSize="10" fontFamily="monospace">Accel a_c: {a_c.toFixed(2)} m/s²</text>
        <text x="12" y="68" fill="#cbd5e1" fontSize="10" fontFamily="monospace">Force F_c: {F_c.toFixed(2)} N</text>
        <text x="12" y="84" fill="#cbd5e1" fontSize="10" fontFamily="monospace">Period (T): {period.toFixed(2)} s</text>
        <text x="12" y="100" fill="#34d399" fontSize="10" fontWeight="bold" fontFamily="monospace">Frequency: {freq.toFixed(2)} Hz</text>
      </g>
    </g>
  );
}

/**
 * 4. 3D CRYSTAL BICONVEX GAUSSIAN OPTICS & RAY TRACING
 */
function RenderOpticsDiagram({ config }) {
  const f = parseNum(config.focalLength ?? config.f, 65);
  const u_raw = parseNum(config.objectDistance ?? config.u, 110);
  const h_o = parseNum(config.objectHeight ?? config.h, 45);

  const u_cartesian = -Math.abs(u_raw);
  const f_lens = Math.abs(f);

  const denominator = u_cartesian + f_lens;
  const isInfinite = Math.abs(denominator) < 0.001;
  const v_cartesian = isInfinite ? 9999 : (u_cartesian * f_lens) / denominator;
  const magnification = isInfinite ? 9999 : v_cartesian / u_cartesian;
  const h_i = magnification * h_o;

  const isReal = v_cartesian > 0;
  const isInverted = magnification < 0;

  const cx = 260;
  const cy = 170;

  const objX = cx + u_cartesian;
  const objTopY = cy - h_o;
  const f1X = cx - f_lens;
  const f2X = cx + f_lens;

  const imgX = isInfinite ? cx + 220 : cx + Math.min(220, Math.max(-220, v_cartesian));
  const imgTopY = isInfinite ? cy : cy - Math.min(100, Math.max(-100, h_i));

  return (
    <g>
      {/* Principal Axis & Pedestal Reflection */}
      <ellipse cx={cx} cy="296" rx="34" ry="7" fill="rgba(34, 211, 238, 0.16)" />
      <line x1="20" y1={cy} x2="500" y2={cy} stroke="#64748b" strokeWidth="2" strokeDasharray="4 4" />
      <text x="430" y={cy - 8} fill="#64748b" fontSize="10">Principal Axis</text>

      {/* 3D Biconvex Optical Glass Lens with Inner Caustic Highlight */}
      <path
        d={`M ${cx} 56 Q ${cx + 22} ${cy} ${cx} 284 Q ${cx - 22} ${cy} ${cx} 56 Z`}
        fill="url(#lensGlassGrad)"
        stroke="#38bdf8"
        strokeWidth="2.5"
        filter="url(#neonGlow)"
      />
      <path
        d={`M ${cx - 3} 74 Q ${cx - 11} ${cy} ${cx - 3} 264`}
        fill="none"
        stroke="#e0f2fe"
        strokeOpacity="0.45"
        strokeWidth="1.4"
      />
      <circle cx={cx} cy={cy} r="3.5" fill="#67e8f9" />
      <text x={cx - 30} y="44" fill="#38bdf8" fontSize="11" fontWeight="bold">Convex Lens</text>

      {/* Focal Points F1 & F2 */}
      <circle cx={f1X} cy={cy} r="4.5" fill="#fbbf24" filter="url(#neonGlow)" />
      <text x={f1X - 10} y={cy + 16} fill="#fbbf24" fontSize="11" fontWeight="bold">F₁ ({f_lens}mm)</text>

      <circle cx={f2X} cy={cy} r="4.5" fill="#fbbf24" filter="url(#neonGlow)" />
      <text x={f2X - 10} y={cy + 16} fill="#fbbf24" fontSize="11" fontWeight="bold">F₂ ({f_lens}mm)</text>

      {/* Object Arrow */}
      <line x1={objX} y1={cy} x2={objX} y2={objTopY} stroke="#34d399" strokeWidth="3.2" markerEnd="url(#arrow-green)" filter="url(#neonGlow)" />
      <text x={objX - 24} y={objTopY - 8} fill="#34d399" fontSize="11" fontWeight="bold">
        Object (h={h_o}mm)
      </text>

      {/* Ray 1: Parallel to Axis -> Refracts rightwards through F2 (dashed virtual back-extension if !isReal) */}
      <line x1={objX} y1={objTopY} x2={cx} y2={objTopY} stroke="#f43f5e" strokeWidth="2.2" />
      {isReal && !isInfinite ? (
        <line x1={cx} y1={objTopY} x2={imgX} y2={imgTopY} stroke="#f43f5e" strokeWidth="2.2" markerEnd="url(#arrow-red)" />
      ) : (
        <>
          <line
            x1={cx}
            y1={objTopY}
            x2={490}
            y2={objTopY + ((cy - objTopY) / Math.max(1, f2X - cx)) * (490 - cx)}
            stroke="#f43f5e"
            strokeWidth="2.2"
            markerEnd="url(#arrow-red)"
          />
          {!isInfinite && (
            <line x1={cx} y1={objTopY} x2={imgX} y2={imgTopY} stroke="#f43f5e" strokeWidth="1.5" strokeDasharray="4 4" opacity="0.75" />
          )}
        </>
      )}

      {/* Ray 2: Optical Center */}
      {isReal && !isInfinite ? (
        <line x1={objX} y1={objTopY} x2={imgX} y2={imgTopY} stroke="#fbbf24" strokeWidth="2" strokeDasharray="3 3" />
      ) : (
        <>
          <line
            x1={objX}
            y1={objTopY}
            x2={490}
            y2={objTopY + ((cy - objTopY) / Math.max(1, cx - objX)) * (490 - objX)}
            stroke="#fbbf24"
            strokeWidth="2"
          />
          {!isInfinite && (
            <line x1={objX} y1={objTopY} x2={imgX} y2={imgTopY} stroke="#fbbf24" strokeWidth="1.5" strokeDasharray="4 4" opacity="0.75" />
          )}
        </>
      )}

      {/* Ray 3: Front Focus F1 -> Emerges Parallel */}
      {Math.abs(objX - f1X) > 8 && !isInfinite && (
        isReal ? (
          <>
            <line x1={objX} y1={objTopY} x2={cx} y2={imgTopY} stroke="#a855f7" strokeWidth="1.8" strokeDasharray="4 2" />
            <line x1={cx} y1={imgTopY} x2={imgX} y2={imgTopY} stroke="#a855f7" strokeWidth="1.8" markerEnd="url(#arrow-purple)" />
          </>
        ) : (
          <>
            <line x1={f1X} y1={cy} x2={objX} y2={objTopY} stroke="#a855f7" strokeWidth="1.3" strokeDasharray="3 3" opacity="0.65" />
            <line x1={objX} y1={objTopY} x2={cx} y2={imgTopY} stroke="#a855f7" strokeWidth="1.8" />
            <line x1={cx} y1={imgTopY} x2={490} y2={imgTopY} stroke="#a855f7" strokeWidth="1.8" markerEnd="url(#arrow-purple)" />
            <line x1={cx} y1={imgTopY} x2={imgX} y2={imgTopY} stroke="#a855f7" strokeWidth="1.5" strokeDasharray="4 4" opacity="0.75" />
          </>
        )
      )}

      {/* Image Arrow */}
      {!isInfinite && (
        <>
          <line
            x1={imgX}
            y1={cy}
            x2={imgX}
            y2={imgTopY}
            stroke="#818cf8"
            strokeWidth="3.2"
            strokeDasharray={isReal ? undefined : '5 3'}
            markerEnd="url(#arrow-blue)"
            filter="url(#neonGlow)"
          />
          <text x={imgX + (isReal ? 6 : -62)} y={imgTopY + (isInverted ? 16 : -6)} fill="#a5b4fc" fontSize="11" fontWeight="bold">
            Image ({isReal ? 'Real' : 'Virtual'}, {isInverted ? 'Inverted' : 'Erect'})
          </text>
        </>
      )}

      {/* 3D Optics HUD */}
      <g transform="translate(20, 18)">
        <rect width="188" height="108" rx="10" fill="rgba(8, 13, 25, 0.9)" stroke="#22d3ee" strokeOpacity="0.45" strokeWidth="1.2" />
        <line x1="8" y1="1" x2="180" y2="1" stroke="#67e8f9" strokeOpacity="0.45" strokeWidth="1" />
        <text x="12" y="18" fill="#38bdf8" fontSize="10" fontWeight="bold" fontFamily="monospace">GAUSSIAN LENS MATRIX</text>
        <text x="12" y="36" fill="#cbd5e1" fontSize="10" fontFamily="monospace">Object (u): -{Math.abs(u_raw)} mm</text>
        <text x="12" y="52" fill="#cbd5e1" fontSize="10" fontFamily="monospace">Focal (f): +{f_lens} mm</text>
        <text x="12" y="68" fill="#cbd5e1" fontSize="10" fontFamily="monospace">Image (v): {isInfinite ? '∞' : `${v_cartesian.toFixed(1)} mm`}</text>
        <text x="12" y="84" fill="#cbd5e1" fontSize="10" fontFamily="monospace">Mag (m): {isInfinite ? '∞' : magnification.toFixed(2)}x</text>
        <text x="12" y="100" fill="#34d399" fontSize="10" fontWeight="bold" fontFamily="monospace">
          {isReal ? 'Real & Inverted' : 'Virtual & Erect'}
        </text>
      </g>
    </g>
  );
}
