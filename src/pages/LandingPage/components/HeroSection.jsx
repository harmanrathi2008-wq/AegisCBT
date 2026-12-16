import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Sparkles } from 'lucide-react';
import { AegisPrismCore3D, AegisHairlineGrid } from '../../../components/ui/Tactile3D';

const HeroSection = () => {
  const navigate = useNavigate();

  return (
    <section id="hero" className="relative pt-12 pb-20 lg:pt-20 lg:pb-28 overflow-hidden">
      
      {/* Background Soft Fluid Sapphire Ribbon Light */}
      <div className="absolute inset-0 pointer-events-none flex items-center justify-center -z-10">
        <svg 
          className="w-full h-full max-w-6xl opacity-35 filter blur-[48px] pointer-events-none"
          viewBox="0 0 1200 400" 
          fill="none" 
          xmlns="http://www.w3.org/2000/svg"
        >
          <path 
            d="M-100 280C200 120 450 360 800 160C1050 20 1250 240 1350 180" 
            stroke="url(#aurora-gradient)" 
            strokeWidth="60" 
            strokeLinecap="round"
          />
          <defs>
            <linearGradient id="aurora-gradient" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#2563eb" stopOpacity="0.9" />
              <stop offset="45%" stopColor="#06b6d4" stopOpacity="0.85" />
              <stop offset="80%" stopColor="#10b981" stopOpacity="0.85" />
              <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.8" />
            </linearGradient>
          </defs>
        </svg>
      </div>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-8 relative">
        <div className="absolute -inset-x-6 -top-8 h-64 pointer-events-none opacity-45 -z-10">
          <AegisHairlineGrid className="w-full h-full rounded-3xl" />
        </div>
        
        {/* Apple-Style Subtitle Tag / Identity Pill */}
        <div className="inline-flex items-center space-x-2 px-4 py-1.5 rounded-full bg-white/[0.06] border border-cyan-400/20 backdrop-blur-xl text-neutral-200 text-xs font-mono font-medium tracking-[0.25em] uppercase">
          <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
          <span>HRTA • HRTA AEGIS</span>
        </div>

        {/* Apple-Grade Headline */}
        <div className="space-y-4 max-w-4xl mx-auto">
          <h1 className="text-4xl sm:text-6xl lg:text-7xl font-extrabold tracking-tight text-white font-sans leading-[1.08]">
            Institutional Examination{' '}
            <span className="bg-gradient-to-r from-white via-cyan-200 to-emerald-300 bg-clip-text text-transparent">
              Infrastructure
            </span>
          </h1>
          <p className="text-neutral-300/90 text-base sm:text-xl font-normal max-w-2xl mx-auto leading-relaxed">
            Next-generation institutional assessments with verified scorecards and unified academic workspaces.
          </p>
        </div>

        {/* Apple-Grade CTA Buttons */}
        <div className="pt-2 flex flex-wrap justify-center items-center gap-4">
          <button
            type="button"
            onClick={() => {
              const el = document.getElementById('core-bento-cards');
              if (el) el.scrollIntoView({ behavior: 'smooth' });
            }}
            className="apple-pill-btn-outline cursor-pointer group px-6 py-3 min-h-[44px] text-sm font-semibold text-white bg-[#141518]/80 hover:bg-white/10 border border-white/15 rounded-full backdrop-blur-xl transition-all duration-300 flex items-center space-x-2 shadow-[0_0_25px_rgba(37,99,235,0.12)]"
          >
            <span>Explore Platform</span>
            <ArrowRight className="w-4 h-4 text-neutral-300 group-hover:translate-x-1 transition-transform" />
          </button>

          <button
            type="button"
            onClick={() => navigate('/login')}
            className="apple-pill-btn cursor-pointer px-6 py-3 min-h-[44px] text-sm font-bold text-[#0C0D10] bg-white hover:bg-neutral-200 rounded-full transition-all duration-300 shadow-[0_0_25px_rgba(255,255,255,0.18)] active:scale-95"
          >
            <span>Enter Portal</span>
          </button>
        </div>

        {/* Interactive 3D Isometric Crystal Architecture Diagram */}
        <div className="pt-8">
          <AegisPrismCore3D />
        </div>

        {/* 3 Core Bento Cards with Roaming Crystal Particles & Minimal Vector Micro-Visuals */}
        <div id="core-bento-cards" className="pt-12 grid grid-cols-1 md:grid-cols-3 gap-6 text-left">
          
          {/* Card 1: Fair Assessment Delivery */}
          <div 
            onClick={() => navigate('/security')}
            className="aurora-border-card p-7 sm:p-8 cursor-pointer group flex flex-col justify-between min-h-[250px]"
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono font-semibold tracking-[0.18em] text-cyan-300 uppercase tabular-nums">
                  01 // Integrity
                </span>
                {/* Subtle optical focus-ring micro-visual */}
                <svg aria-hidden="true" viewBox="0 0 40 24" className="w-10 h-6 opacity-80 group-hover:opacity-100 transition-opacity">
                  <circle cx="20" cy="12" r="9" fill="none" stroke="#2563EB" strokeOpacity="0.45" strokeWidth="1.2" />
                  <circle cx="20" cy="12" r="5" fill="none" stroke="#22D3EE" strokeWidth="1.4" className="origin-center group-hover:scale-110 transition-transform duration-300" />
                  <circle cx="20" cy="12" r="1.8" fill="#10B981" />
                </svg>
              </div>
              <h3 className="text-xl font-bold text-white tracking-tight">
                Fair Assessment Delivery
              </h3>
              <p className="text-xs sm:text-sm text-neutral-300/90 leading-relaxed font-normal">
                Standardized institutional testing crafted to uphold equitable examination conditions and candidate confidence.
              </p>
            </div>
            <div className="pt-6 flex items-center space-x-2 text-xs font-semibold text-neutral-300 group-hover:text-white transition-colors">
              <span>Learn More</span>
              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform text-cyan-400" />
            </div>
          </div>

          {/* Card 2: Tamper-Proof Scorecards */}
          <div 
            onClick={() => navigate('/verify-scorecard')}
            className="aurora-border-card p-7 sm:p-8 cursor-pointer group flex flex-col justify-between min-h-[250px]"
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono font-semibold tracking-[0.18em] text-emerald-300 uppercase tabular-nums">
                  02 // Verification
                </span>
                {/* Subtle holographic diamond seal micro-visual */}
                <svg aria-hidden="true" viewBox="0 0 32 24" className="w-8 h-6 opacity-80 group-hover:opacity-100 transition-opacity">
                  <polygon points="16,2 25,12 16,22 7,12" fill="none" stroke="url(#sealGrad)" strokeWidth="1.4" />
                  <path d="M12.5 12.2 L15 14.8 L20 9.5" fill="none" stroke="#10B981" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  <defs>
                    <linearGradient id="sealGrad" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0%" stopColor="#22D3EE" />
                      <stop offset="100%" stopColor="#10B981" />
                    </linearGradient>
                  </defs>
                </svg>
              </div>
              <h3 className="text-xl font-bold text-white tracking-tight">
                Tamper-Evident Scorecards
              </h3>
              <p className="text-xs sm:text-sm text-neutral-300/90 leading-relaxed font-normal">
                Cryptographically signed institutional results backed by append-only hash-chained audit logs and public verification.
              </p>
            </div>
            <div className="pt-6 flex items-center space-x-2 text-xs font-semibold text-neutral-300 group-hover:text-white transition-colors">
              <span>Verify Results</span>
              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform text-emerald-400" />
            </div>
          </div>

          {/* Card 3: Actionable Analytics */}
          <div 
            onClick={() => navigate('/features')}
            className="aurora-border-card p-7 sm:p-8 cursor-pointer group flex flex-col justify-between min-h-[250px]"
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono font-semibold tracking-[0.18em] text-blue-300 uppercase tabular-nums">
                  03 // Analytics
                </span>
                {/* Subtle animated pulse line micro-visual */}
                <svg aria-hidden="true" viewBox="0 0 48 24" className="w-12 h-6 opacity-80 group-hover:opacity-100 transition-opacity">
                  <path
                    d="M2 14 H12 L16 6 L22 19 L28 9 L33 14 H46"
                    fill="none"
                    stroke="url(#waveLineGrad)"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="aegis-wave-stroke"
                  />
                  <defs>
                    <linearGradient id="waveLineGrad" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stopColor="#6366F1" />
                      <stop offset="50%" stopColor="#22D3EE" />
                      <stop offset="100%" stopColor="#10B981" />
                    </linearGradient>
                  </defs>
                </svg>
              </div>
              <h3 className="text-xl font-bold text-white tracking-tight">
                Actionable Insights
              </h3>
              <p className="text-xs sm:text-sm text-neutral-300/90 leading-relaxed font-normal">
                Structured performance analytics, subject-wise diagnostics, and dependable institutional reporting across every testing cycle.
              </p>
            </div>
            <div className="pt-6 flex items-center space-x-2 text-xs font-semibold text-neutral-300 group-hover:text-white transition-colors">
              <span>Explore Capabilities</span>
              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform text-cyan-300" />
            </div>
          </div>

        </div>

      </div>
    </section>
  );
};

export default HeroSection;
