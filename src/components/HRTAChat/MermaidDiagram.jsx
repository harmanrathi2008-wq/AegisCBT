import React, { useEffect, useRef, useState } from 'react';
import mermaid from 'mermaid';
import { sanitizeSvgContent } from '../../lib/svgSanitizer.js';

// Initialize Mermaid with strict XSS security and dark theme for HRTA chat
mermaid.initialize({
  startOnLoad: false,
  theme: 'dark',
  securityLevel: 'strict', // Strict XSS sanitization (blocks inline scripts/clicks)
  fontFamily: 'Inter, system-ui, sans-serif',
  themeVariables: {
    darkMode: true,
    background: '#030712',
    primaryColor: '#0284c7',
    secondaryColor: '#0d9488',
    tertiaryColor: '#4f46e5',
    primaryTextColor: '#f8fafc',
    secondaryTextColor: '#e2e8f0',
    lineColor: '#38bdf8'
  }
});

/**
 * Normalizes common AI formatting anomalies in Mermaid strings
 */
function sanitizeMermaidSyntax(rawText) {
  if (!rawText) return '';
  let str = String(rawText).trim();

  // Strip leading wrapper titles like "Diagram (Rendering Code)" or "Diagram:"
  str = str.replace(/^(diagram|rendering code|mermaid diagram)[:\s]*/i, '');

  // Strip code block fences if passed inside string
  str = str.replace(/^```(?:mermaid)?\n?/i, '').replace(/\n?```$/i, '');

  return str.trim();
}

export default function MermaidDiagram({ chart, code }) {
  const containerRef = useRef(null);
  const [svgContent, setSvgContent] = useState('');
  const [hasError, setHasError] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [isFull, setIsFull] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  const cleanedChart = sanitizeMermaidSyntax(chart ?? code);

  useEffect(() => {
    let isMounted = true;
    const uniqueId = `mermaid-${Math.random().toString(36).substring(2, 9)}`;

    async function renderDiagram() {
      if (!cleanedChart) return;

      try {
        const { svg } = await mermaid.render(uniqueId, cleanedChart);

        if (isMounted) {
          const sanitized = sanitizeSvgContent(svg);
          setSvgContent(sanitized);
          setHasError(false);
        }
      } catch (err) {
        console.warn('Mermaid render notice (handling incomplete or syntax error):', err?.message || err);
        if (isMounted) {
          setHasError(true);
        }
      } finally {
        const orphanElem = document.getElementById(uniqueId);
        if (orphanElem) orphanElem.remove();
        const orphanWrapper = document.getElementById(`d${uniqueId}`);
        if (orphanWrapper) orphanWrapper.remove();
      }
    }

    renderDiagram();

    return () => {
      isMounted = false;
      const orphanElem = document.getElementById(uniqueId);
      if (orphanElem) orphanElem.remove();
    };
  }, [cleanedChart, retryCount]);

  const handleDownloadSVG = () => {
    if (!svgContent) return;
    const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `HRTA_Concept_Diagram_${Date.now()}.svg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setDownloaded(true);
    setTimeout(() => setDownloaded(false), 2000);
  };

  // Fallback view when Mermaid rendering fails or syntax is invalid
  if (hasError) {
    return (
      <div className="my-3 rounded-2xl border border-amber-500/40 bg-slate-950/80 p-3.5 backdrop-blur-md text-xs text-amber-200">
        <div className="flex items-center justify-between font-mono font-bold mb-2">
          <span className="flex items-center gap-1.5 text-amber-300">
            <span>⚠️</span> Visual Diagram Unavailable
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setRetryCount(r => r + 1)}
              className="px-2 py-0.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/40 rounded text-[10px] font-mono cursor-pointer transition-colors"
            >
              ⟳ Retry
            </button>
            <button
              type="button"
              onClick={() => setShowSource(!showSource)}
              className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-600 rounded text-[10px] font-mono cursor-pointer transition-colors"
            >
              {showSource ? 'Hide Code' : '👁️ View Source'}
            </button>
          </div>
        </div>
        <p className="text-[11px] text-slate-300 leading-relaxed font-sans mb-1">
          The visual diagram syntax could not be compiled. The full step-by-step educational text is provided below.
        </p>

        {showSource && (
          <pre className="mt-2 p-2.5 bg-slate-950 rounded-xl border border-amber-500/20 text-cyan-300 font-mono text-[11px] overflow-x-auto whitespace-pre">
            <code>{cleanedChart}</code>
          </pre>
        )}
      </div>
    );
  }

  return (
    <div className={`my-4 rounded-2xl border border-cyan-400/35 bg-[#060911]/95 backdrop-blur-2xl overflow-hidden shadow-[0_24px_60px_-16px_rgba(0,0,0,0.9),0_0_28px_-10px_rgba(6,182,212,0.24),inset_0_1px_0_rgba(255,255,255,0.16)] transition-all ${isFull ? 'fixed inset-4 z-50 flex flex-col m-0 max-w-none shadow-2xl' : ''}`}>
      {/* Machined 3D Header Toolbar */}
      <div className="bg-gradient-to-b from-[#111827]/95 to-[#0b101b]/95 border-b border-cyan-400/25 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200">
        <div className="flex items-center gap-2 font-mono font-bold text-cyan-300">
          <span className="w-2 h-2 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
          <span className="uppercase tracking-wider text-[11px]">HRTA 3D Architecture &amp; Concept Diagram</span>
        </div>

        {/* 3D Action Controls */}
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
          <button
            type="button"
            onClick={() => setZoom(z => Math.max(0.6, z - 0.2))}
            title="Zoom Out"
            className="px-2.5 py-1 rounded-lg bg-gradient-to-b from-slate-800 to-slate-900 hover:from-cyan-500/20 hover:to-blue-600/20 text-cyan-200 border border-cyan-400/30 shadow-[0_2px_0_#020617,inset_0_1px_0_rgba(255,255,255,0.16)] cursor-pointer transition-all font-semibold"
          >
            −
          </button>
          <span className="text-[10px] text-slate-400 w-9 text-center font-bold">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            onClick={() => setZoom(z => Math.min(2.0, z + 0.2))}
            title="Zoom In"
            className="px-2.5 py-1 rounded-lg bg-gradient-to-b from-slate-800 to-slate-900 hover:from-cyan-500/20 hover:to-blue-600/20 text-cyan-200 border border-cyan-400/30 shadow-[0_2px_0_#020617,inset_0_1px_0_rgba(255,255,255,0.16)] cursor-pointer transition-all font-semibold"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            title="Reset Zoom"
            className="px-2.5 py-1 rounded-lg bg-gradient-to-b from-slate-800 to-slate-900 hover:from-cyan-500/20 hover:to-blue-600/20 text-cyan-200 border border-cyan-400/30 shadow-[0_2px_0_#020617,inset_0_1px_0_rgba(255,255,255,0.16)] cursor-pointer transition-all font-semibold"
          >
            Reset
          </button>

          <span className="h-3.5 w-px bg-slate-700/80 mx-0.5" />

          <button
            type="button"
            onClick={handleDownloadSVG}
            title="Download SVG Diagram"
            className="px-2.5 py-1 rounded-lg bg-gradient-to-b from-slate-800 to-slate-900 hover:from-cyan-500/20 hover:to-blue-600/20 text-cyan-200 border border-cyan-400/30 shadow-[0_2px_0_#020617,inset_0_1px_0_rgba(255,255,255,0.16)] cursor-pointer transition-all flex items-center gap-1 font-semibold"
          >
            {downloaded ? 'Saved SVG' : 'Export SVG'}
          </button>

          <button
            type="button"
            onClick={() => setIsFull(!isFull)}
            title={isFull ? 'Exit Fullscreen' : 'Fullscreen View'}
            className="px-2.5 py-1 rounded-lg bg-gradient-to-b from-slate-800 to-slate-900 hover:from-cyan-500/20 hover:to-blue-600/20 text-cyan-200 border border-cyan-400/30 shadow-[0_2px_0_#020617,inset_0_1px_0_rgba(255,255,255,0.16)] cursor-pointer transition-all font-semibold"
          >
            {isFull ? 'Exit Full' : 'Expand 3D'}
          </button>

          <button
            type="button"
            onClick={() => setShowSource(!showSource)}
            title="Toggle Source Code"
            className="px-2.5 py-1 rounded-lg bg-gradient-to-b from-slate-800 to-slate-900 hover:from-blue-500/20 hover:to-indigo-600/20 text-blue-200 border border-blue-400/30 shadow-[0_2px_0_#020617,inset_0_1px_0_rgba(255,255,255,0.16)] cursor-pointer transition-all font-semibold"
          >
            {showSource ? 'Hide Code' : 'Source'}
          </button>
        </div>
      </div>

      {/* SVG Canvas Workspace */}
      <div className={`p-4 overflow-auto flex justify-center items-center bg-[radial-gradient(ellipse_70%_50%_at_50%_20%,rgba(34,211,238,0.06),transparent_75%)] ${isFull ? 'flex-1 bg-[#05080F]' : 'min-h-[160px]'}`}>
        <div
          ref={containerRef}
          style={{ transform: `scale(${zoom})`, transformOrigin: 'center center', transition: 'transform 0.2s ease-out' }}
          className="text-center [&>svg]:max-w-full [&>svg]:h-auto drop-shadow-[0_14px_28px_rgba(0,0,0,0.8)]"
          dangerouslySetInnerHTML={{ __html: svgContent }}
        />
      </div>

      {/* Debug Source View Modal/Collapsible */}
      {showSource && (
        <div className="bg-[#090D16] border-t border-cyan-400/25 p-3 text-xs font-mono text-cyan-300 overflow-x-auto">
          <div className="text-[10px] text-slate-400 uppercase tracking-widest font-black mb-1">Mermaid Source Code:</div>
          <pre>{cleanedChart}</pre>
        </div>
      )}
    </div>
  );
}
