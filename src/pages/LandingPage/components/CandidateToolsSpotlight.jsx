import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  Clock, 
  Play, 
  Pause, 
  RotateCcw, 
  CheckCircle2, 
  ShieldCheck, 
  Search, 
  Sparkles, 
  ArrowRight
} from 'lucide-react';

const CandidateToolsSpotlight = () => {
  const navigate = useNavigate();

  // Mini Interactive Live Preview Timer for Candidate Card
  const [seconds, setSeconds] = useState(9918); // Default ~ 02:45:18
  const [isRunning, setIsRunning] = useState(true);

  useEffect(() => {
    let interval = null;
    if (isRunning) {
      interval = setInterval(() => {
        setSeconds((prev) => prev + 1);
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [isRunning]);

  const formatHours = String(Math.floor(seconds / 3600)).padStart(2, '0');
  const formatMins = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0');
  const formatSecs = String(seconds % 60).padStart(2, '0');

  return (
    <section id="candidate-tools" className="py-20 relative overflow-hidden border-t border-white/[0.06]">
      
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10 space-y-14">
        
        {/* Section Header */}
        <div className="text-center space-y-4 max-w-3xl mx-auto">
          <div className="inline-flex items-center gap-2 bg-white/5 border border-white/10 backdrop-blur-md px-4 py-1.5 rounded-full text-neutral-300 text-xs font-mono font-medium tracking-[0.2em] uppercase">
            <Clock className="w-3.5 h-3.5 text-blue-400" />
            <span>Candidate Productivity & Verification Suite</span>
          </div>

          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-white uppercase font-sans">
            Powerful Tools For Aspirants & Institutions
          </h2>

          <p className="text-sm sm:text-base text-neutral-400 leading-relaxed font-normal">
            Equipping candidates with distraction-free focus utilities and providing institutions with instant, tamper-proof credential verification.
          </p>
        </div>

        {/* 3 Prominent Tool Spotlight Cards with Aurora Borders */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          
          {/* CARD 1: HRTA PRECISION CBT STUDY TIMER */}
          <div className="aurora-border-card p-7 sm:p-8 flex flex-col justify-between group">
            <div>
              {/* Header Badges */}
              <div className="flex items-center justify-between mb-5">
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-white/10 border border-white/15 text-white">
                  100% FREE PUBLIC ACCESS
                </span>
                <span className="text-[10px] font-mono font-medium text-blue-300 bg-blue-500/10 border border-blue-500/20 px-2.5 py-0.5 rounded-full flex items-center space-x-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
                  <span>TAB-PERSISTENT</span>
                </span>
              </div>

              {/* Title */}
              <h3 className="text-xl font-bold text-white mb-2">
                Precision Study Timer
              </h3>
              <p className="text-xs text-neutral-400 leading-relaxed mb-6 font-normal">
                Standardized exam shift timer for competitive entrance, university finals, professional certifications, and institutional assessments.
              </p>

              {/* Interactive Mini-Timer Display Widget */}
              <div className="p-4 rounded-2xl bg-[#0C0D10]/80 border border-white/10 mb-6 shadow-inner relative overflow-hidden">
                <div className="text-[9px] font-mono text-neutral-400 font-bold uppercase tracking-wider mb-2 flex items-center justify-between">
                  <span>LIVE PREVIEW</span>
                  <span className="text-neutral-500">EXAM SHIFT MODE</span>
                </div>

                <div className="text-center py-2">
                  <div className="text-3xl sm:text-4xl font-extrabold font-mono tracking-wider text-white drop-shadow-[0_0_15px_rgba(255,255,255,0.3)]">
                    {formatHours}:{formatMins}:{formatSecs}
                  </div>
                </div>

                {/* Tactile 3D Controls */}
                <div className="flex items-center justify-center gap-3 pt-2">
                  <button
                    onClick={() => setIsRunning(!isRunning)}
                    className="px-3.5 py-1.5 rounded-full bg-gradient-to-b from-cyan-500/20 to-blue-600/20 hover:from-cyan-400/30 hover:to-blue-500/30 text-white text-xs font-semibold transition-all flex items-center space-x-1.5 border border-cyan-400/40 shadow-[0_3px_0_rgba(8,51,68,0.8),inset_0_1px_0_rgba(255,255,255,0.22)] active:translate-y-[1.5px] active:shadow-none cursor-pointer"
                  >
                    {isRunning ? <Pause className="w-3.5 h-3.5 text-cyan-300" /> : <Play className="w-3.5 h-3.5 text-emerald-300" />}
                    <span>{isRunning ? 'Pause' : 'Resume'}</span>
                  </button>
                  <button
                    onClick={() => setSeconds(0)}
                    className="px-3.5 py-1.5 rounded-full bg-gradient-to-b from-white/10 to-white/[0.03] hover:from-white/15 hover:to-white/5 text-neutral-300 text-xs font-semibold transition-all flex items-center space-x-1.5 border border-white/15 shadow-[0_3px_0_rgba(2,6,23,0.85),inset_0_1px_0_rgba(255,255,255,0.16)] active:translate-y-[1.5px] active:shadow-none cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset</span>
                  </button>
                </div>
              </div>

              {/* Feature Bullets */}
              <div className="space-y-2 mb-6">
                {[
                  '1h, 2h & 3h Official Exam Shift Blocks',
                  'Persistent across background tab switches',
                  'Distraction-free OLED dark focus mode'
                ].map((feat, idx) => (
                  <div key={idx} className="flex items-center space-x-2 text-[11px] text-neutral-300 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                    <span>{feat}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Launch Button */}
            <button
              onClick={() => navigate('/timer')}
              className="apple-pill-btn w-full cursor-pointer py-3"
            >
              <span>Open Study Timer</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {/* CARD 2: DUAL-CREDENTIAL SCORECARD VERIFICATION */}
          <div className="aurora-border-card p-7 sm:p-8 flex flex-col justify-between group">
            <div>
              {/* Header Badges */}
              <div className="flex items-center justify-between mb-5">
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-white/10 border border-white/15 text-white">
                  VERIFICATION ENGINE
                </span>
                <span className="text-[10px] font-mono font-medium text-blue-400 bg-blue-500/10 border border-blue-500/20 px-2.5 py-0.5 rounded-full flex items-center space-x-1">
                  <ShieldCheck className="w-3 h-3" />
                  <span>ANTI-TAMPER</span>
                </span>
              </div>

              {/* Title */}
              <h3 className="text-xl font-bold text-white mb-2">
                Scorecard Verification Portal
              </h3>
              <p className="text-xs text-neutral-400 leading-relaxed mb-6 font-normal">
                Independent public verification tool allowing universities, employers, and candidates to validate authentic scorecards with zero fraud risk.
              </p>

              {/* Scorecard Lookup Simulation Box */}
              <div className="p-4 rounded-2xl bg-black/60 border border-white/10 mb-6 shadow-inner space-y-3">
                <div className="text-[9px] font-mono text-neutral-400 font-bold uppercase tracking-wider flex items-center justify-between">
                  <span>DUAL-CREDENTIAL LOOKUP</span>
                  <span className="text-emerald-400">INSTANT AUTH</span>
                </div>

                <div className="space-y-2">
                  <div className="p-2.5 rounded-xl bg-neutral-900 border border-white/5 flex items-center space-x-2 text-xs font-mono text-neutral-400">
                    <span className="text-neutral-500">ROLL:</span>
                    <span className="text-white">HRTA-2026-EXAM-84920</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-neutral-900 border border-white/5 flex items-center space-x-2 text-xs font-mono text-neutral-400">
                    <span className="text-neutral-500">REG:</span>
                    <span className="text-white">REG-9812-IN-NORTH</span>
                  </div>
                </div>

                <div className="text-[10px] text-center text-neutral-500 font-medium">
                  Validates digital verification seals against institutional records.
                </div>
              </div>

              {/* Feature Bullets */}
              <div className="space-y-2 mb-6">
                {[
                  'Instant verification by Roll No & Registration ID',
                  'Direct QR code scan verification support',
                  'Tamper-evident institutional digital seal'
                ].map((feat, idx) => (
                  <div key={idx} className="flex items-center space-x-2 text-[11px] text-neutral-300 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>{feat}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Launch Button */}
            <button
              onClick={() => navigate('/verify-scorecard')}
              className="apple-pill-btn-outline w-full cursor-pointer py-3 hover:bg-white hover:text-black"
            >
              <span>Verify Candidate Scorecard</span>
              <Search className="w-4 h-4 ml-1" />
            </button>
          </div>

          {/* CARD 3: INSTITUTIONAL ENROLLMENT GATEWAY */}
          <div className="aurora-border-card p-7 sm:p-8 flex flex-col justify-between group">
            <div>
              {/* Header Badges */}
              <div className="flex items-center justify-between mb-5">
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-white/10 border border-white/15 text-white">
                  ADMISSIONS DESK
                </span>
                <span className="text-[10px] font-mono font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-0.5 rounded-full flex items-center space-x-1">
                  <Sparkles className="w-3 h-3" />
                  <span>SESSION 2026-27</span>
                </span>
              </div>

              {/* Title */}
              <h3 className="text-xl font-bold text-white mb-2">
                Candidate Admissions Gate
              </h3>
              <p className="text-xs text-neutral-400 leading-relaxed mb-6 font-normal">
                Direct enrollment and registration portal for students and institutions participating in scheduled institutional assessments.
              </p>

              {/* Registration Workflow Preview Box */}
              <div className="p-4 rounded-2xl bg-black/60 border border-white/10 mb-6 shadow-inner space-y-2.5">
                <div className="text-[9px] font-mono text-neutral-400 font-bold uppercase tracking-wider flex items-center justify-between">
                  <span>ENROLLMENT PIPELINE</span>
                  <span className="text-blue-400">STATUS: OPEN</span>
                </div>

                <div className="p-2.5 rounded-xl bg-neutral-900 border border-white/5 text-[11px] text-neutral-300">
                  <span className="font-bold text-white">Step 1:</span> Identity verification & roll generation
                </div>

                <div className="p-2.5 rounded-xl bg-neutral-900 border border-white/5 text-[11px] text-neutral-300">
                  <span className="font-bold text-emerald-400">Step 2:</span> Automated slot & test center assignment
                </div>
              </div>

              {/* Feature Bullets */}
              <div className="space-y-2 mb-6">
                {[
                  'Instant digital admit card generation',
                  'Automated slot selection & mock practice access',
                  'Encrypted credential delivery via SMS/Email'
                ].map((feat, idx) => (
                  <div key={idx} className="flex items-center space-x-2 text-[11px] text-neutral-300 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                    <span>{feat}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Launch Button */}
            <button
              onClick={() => navigate('/apply')}
              className="apple-pill-btn-outline w-full cursor-pointer py-3 hover:bg-white hover:text-black"
            >
              <span>Apply For Registration</span>
              <ArrowRight className="w-4 h-4 ml-1" />
            </button>
          </div>

        </div>

      </div>
    </section>
  );
};

export default CandidateToolsSpotlight;
