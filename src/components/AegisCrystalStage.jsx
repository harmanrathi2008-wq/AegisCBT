import React, { useRef } from 'react';

// The artwork is the supplied brand image. The surrounding instrument lines are
// decorative and remain useful as a still composition when motion is reduced.
export default function AegisCrystalStage({ compact = false }) {
  const stageRef = useRef(null);
  const moveLight = (event) => {
    if (event.pointerType !== 'mouse' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    stageRef.current?.style.setProperty('--stage-x', `${((event.clientX - rect.left) / rect.width - 0.5) * 12}px`);
    stageRef.current?.style.setProperty('--stage-y', `${((event.clientY - rect.top) / rect.height - 0.5) * 12}px`);
  };
  const resetLight = () => {
    stageRef.current?.style.setProperty('--stage-x', '0px');
    stageRef.current?.style.setProperty('--stage-y', '0px');
  };

  return (
    <figure className={`aegis-crystal-scene${compact ? ' aegis-crystal-scene-compact' : ''}`} ref={stageRef} onPointerMove={compact ? undefined : moveLight} onPointerLeave={compact ? undefined : resetLight}>
      <div className="aegis-scene-light" aria-hidden="true" />
      <svg className="aegis-scene-instrument" viewBox="0 0 600 560" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="scene-spectrum" x1="35" y1="140" x2="560" y2="425" gradientUnits="userSpaceOnUse">
            <stop stopColor="#2058ff" stopOpacity=".1" />
            <stop offset=".42" stopColor="#00cfff" stopOpacity=".7" />
            <stop offset=".78" stopColor="#00d6a0" stopOpacity=".5" />
            <stop offset="1" stopColor="#00d6a0" stopOpacity=".08" />
          </linearGradient>
          <pattern id="scene-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M24 0H0V24" stroke="#79bde5" strokeOpacity=".13" strokeWidth=".7" />
          </pattern>
          <radialGradient id="scene-mask-gradient">
            <stop stopColor="white" stopOpacity=".8" /><stop offset="1" stopColor="white" stopOpacity="0" />
          </radialGradient>
          <mask id="scene-grid-mask"><ellipse cx="300" cy="280" rx="290" ry="250" fill="url(#scene-mask-gradient)" /></mask>
        </defs>
        <path d="M0 0H600V560H0z" fill="url(#scene-grid)" mask="url(#scene-grid-mask)" />
        <g stroke="url(#scene-spectrum)" strokeWidth="1">
          <ellipse cx="300" cy="280" rx="267" ry="101" transform="rotate(-24 300 280)" />
          <ellipse cx="300" cy="280" rx="260" ry="93" transform="rotate(28 300 280)" />
          <circle cx="300" cy="280" r="206" strokeDasharray="2 7" />
          <path d="M62 106h36m-18-18v36M502 444h36m-18-18v36M300 47v20m0 426v20" />
        </g>
        <g fill="#8bfff0"><circle cx="75" cy="356" r="2.5" /><circle cx="521" cy="177" r="2.5" /></g>
      </svg>
      <img className="aegis-scene-emblem" src="/assets/brand/aegis-orbit-logo.png" alt="HRTA AEGIS crystal emblem" fetchPriority="high" />
      {!compact && <figcaption className="aegis-scene-caption"><span>HRTA AEGIS</span><span>Institutional platform</span></figcaption>}
    </figure>
  );
}
