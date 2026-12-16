import React from 'react';
import { useDynamicTabFavicon } from '../lib/faviconManager';

/**
 * UniversalPreloader
 * Official HRTA Ultra-High-Performance Loading Sequence
 * - Pure Jet-Black Background (#000000)
 * - Official HRTA Circular Logo (Centered, stationary, crisp)
 * - 360° Hardware-Accelerated Aurora Halo Ring (Electric Blue -> Emerald Green -> Pure White)
 * - Apple-Grade Minimalist Typography
 * - Real-Time Dynamic Tab Favicon Animation
 */
const UniversalPreloader = ({ label = 'INITIALIZING SECURE INFRASTRUCTURE' }) => {
  useDynamicTabFavicon(true);
  return (
    <div 
      id="hrta-universal-preloader"
      className="fixed inset-0 z-[99999] bg-[#080A0F] flex flex-col items-center justify-center select-none overflow-hidden"
      style={{ backgroundColor: '#080A0F' }}
    >
      {/* Central Halo & Stationary Logo Stage */}
      <div className="relative flex items-center justify-center w-36 h-36">
        
        {/* Soft Ambient Aurora Back-Glow */}
        <div className="absolute inset-0 rounded-full bg-gradient-to-tr from-blue-600/25 via-cyan-400/25 to-emerald-400/20 blur-2xl animate-pulse pointer-events-none" />

        {/* 360-Degree Continuous Spinning Prism Halo Ring */}
        <div 
          className="absolute inset-0 rounded-full p-[2.5px] pointer-events-none"
          style={{
            background: 'conic-gradient(from 0deg, #2563eb 0%, #06b6d4 35%, #10b981 68%, #ffffff 85%, #2563eb 100%)',
            mask: 'radial-gradient(farthest-side, transparent calc(100% - 3px), #fff calc(100% - 2.5px))',
            WebkitMask: 'radial-gradient(farthest-side, transparent calc(100% - 3px), #fff calc(100% - 2.5px))',
            animation: 'spinHaloRing 1.15s linear infinite',
            filter: 'drop-shadow(0 0 14px rgba(6, 182, 212, 0.7)) drop-shadow(0 0 18px rgba(16, 185, 129, 0.5))'
          }}
        />

        {/* Outer Counter-Spinning Fine Dashed Telemetry Ring */}
        <div
          className="absolute -inset-2 rounded-full border border-dashed border-cyan-400/25 pointer-events-none"
          style={{ animation: 'spinHaloRing 7s linear infinite reverse' }}
        />

        {/* Inner Dark Cavity Container with 3D Specular Rim */}
        <div className="relative w-28 h-28 rounded-full bg-black border border-cyan-400/35 flex items-center justify-center shadow-[0_12px_36px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(255,255,255,0.2)] backdrop-blur-md overflow-hidden">
          <img
            src="/assets/brand/aegis-emblem.png"
            alt="HRTA Aegis"
            className="w-full h-full object-cover select-none pointer-events-none"
          />
        </div>
      </div>

      {/* Apple-Grade Minimalist Status Typography */}
      <div className="mt-8 flex flex-col items-center space-y-3">
        <span className="text-[11px] sm:text-xs font-semibold tracking-[0.25em] text-neutral-400 uppercase">
          {label}
        </span>
        
        {/* Sleek Hairline Pulse Bar */}
        <div className="w-32 h-[1.5px] bg-neutral-900 rounded-full overflow-hidden relative">
          <div 
            className="absolute inset-y-0 w-1/2 bg-gradient-to-r from-blue-500 via-cyan-400 to-emerald-400 rounded-full"
            style={{
              animation: 'hairlinePulse 1.8s ease-in-out infinite alternate'
            }}
          />
        </div>
      </div>

      {/* Scoped CSS Keyframes for Guaranteed Smooth Spin without layout shifts */}
      <style>{`
        @keyframes spinHaloRing {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
        @keyframes hairlinePulse {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(200%); }
        }
      `}</style>
    </div>
  );
};

export default UniversalPreloader;
