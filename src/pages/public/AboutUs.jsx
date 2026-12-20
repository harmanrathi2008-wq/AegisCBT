import React, { useEffect } from 'react';
import Navbar from '../LandingPage/components/Navbar';
import InstitutionalFooter from '../LandingPage/components/InstitutionalFooter';
import { Sparkles } from 'lucide-react';
import '../../styles/landing.css';

const AboutUs = () => {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  return (
    <div data-aegis-screen="" className="min-h-screen bg-[#080A0F] text-white font-sans selection:bg-cyan-300 selection:text-black flex flex-col relative overflow-x-hidden landing-scroll">
      <div className="aegis-ambient-glow" />
      <Navbar />

      {/* Header */}
      <div className="relative pt-16 pb-14 border-b border-white/5 z-10">
        <div className="aegis-editorial max-w-6xl mx-auto grid gap-8 px-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_17rem] lg:items-center lg:gap-14">
          <div className="space-y-4 text-left">
            <div className="aegis-kicker">
              <Sparkles className="w-3.5 h-3.5 text-blue-400" />
              <span>HRTA AEGIS</span>
            </div>

            <h1 data-aegis-title="" className="aegis-display text-3xl sm:text-5xl font-black text-white tracking-tight uppercase font-sans">
              Pioneering Fair &amp; Secure Assessments
            </h1>

            <p className="text-xs sm:text-sm text-neutral-400 max-w-2xl font-normal leading-relaxed">
              HRTA is an advanced examination and learning platform engineered to deliver dependable institutional testing, fair academic oversight, and intelligent educational evaluation.
            </p>
          </div>

          <svg aria-hidden="true" viewBox="0 0 280 220" className="hidden w-full max-w-[17rem] justify-self-end overflow-visible lg:block">
            <defs>
              <linearGradient id="about-triad-spectrum" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#247bff" />
                <stop offset="0.52" stopColor="#00cfff" />
                <stop offset="1" stopColor="#00d6a0" />
              </linearGradient>
              <radialGradient id="about-triad-core">
                <stop stopColor="#8bfff0" stopOpacity="0.8" />
                <stop offset="1" stopColor="#00cfff" stopOpacity="0" />
              </radialGradient>
            </defs>
            <path d="M140 22 246 184H34L140 22Z" fill="none" stroke="url(#about-triad-spectrum)" strokeOpacity=".72" strokeWidth="1.2" />
            <path d="M140 22v162M34 184l106-65 106 65" fill="none" stroke="#9ab3c9" strokeOpacity=".24" />
            <circle cx="140" cy="119" r="44" fill="url(#about-triad-core)" />
            <path d="m140 93 18 26-18 27-18-27 18-26Z" fill="#07101a" stroke="url(#about-triad-spectrum)" strokeWidth="1.4" />
            <circle cx="140" cy="22" r="3.5" fill="#8bfff0" />
            <circle cx="34" cy="184" r="3.5" fill="#247bff" />
            <circle cx="246" cy="184" r="3.5" fill="#00d6a0" />
            <text x="140" y="211" fill="#8290a5" fontFamily="monospace" fontSize="8" letterSpacing="2" textAnchor="middle">FAIRNESS · TRUST · DELIVERY</text>
          </svg>
        </div>
      </div>

      {/* Main Content */}
      <main data-aegis-content="" className="aegis-editorial flex-grow max-w-5xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-16 z-10 space-y-12">
        
        {/* Mission Card with Smooth Prism Matrix Surface */}
        <div className="aurora-border-card p-8 sm:p-10 space-y-6">
          <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-white/5 border border-white/10 text-neutral-300 text-[10px] font-mono font-bold uppercase tracking-wider">
            <span>OUR MISSION &amp; VISION</span>
          </div>

          <h2 className="text-2xl font-bold text-white uppercase tracking-tight">
            Transforming Institutional Assessment Infrastructure
          </h2>

          <p className="text-xs sm:text-sm text-neutral-300 leading-relaxed font-normal">
            HRTA AEGIS was established to uphold fairness, reliability, and institutional trust in high-stakes academic testing. By uniting dependable examination delivery, responsible invigilation, and structured analytics, HRTA provides a calm, equitable environment for candidates and institutions alike.
          </p>

          {/* 3 Architecture Pillar Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-white/[0.08] text-left">
            <div className="aurora-border-card group p-5 rounded-2xl flex flex-col justify-between space-y-3">
              <span className="h-[2px] w-8 rounded-full bg-gradient-to-r from-blue-500 to-cyan-400" />
              <div>
                <div className="font-mono font-bold text-lg text-white">Fair Oversight</div>
                <div className="text-[10px] font-medium text-slate-400 uppercase tracking-wider mt-1">Institutional Invigilation</div>
              </div>
            </div>

            <div className="aurora-border-card group p-5 rounded-2xl flex flex-col justify-between space-y-3">
              <span className="h-[2px] w-8 rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400" />
              <div>
                <div className="font-mono font-bold text-lg text-white">Verified Records</div>
                <div className="text-[10px] font-medium text-slate-400 uppercase tracking-wider mt-1">Authentic Scorecards</div>
              </div>
            </div>

            <div className="aurora-border-card group p-5 rounded-2xl flex flex-col justify-between space-y-3">
              <span className="h-[2px] w-8 rounded-full bg-gradient-to-r from-indigo-400 via-blue-500 to-emerald-400" />
              <div>
                <div className="font-mono font-bold text-lg text-white">Reliable Delivery</div>
                <div className="text-[10px] font-medium text-slate-400 uppercase tracking-wider mt-1">Resilient Exam Platform</div>
              </div>
            </div>
          </div>
        </div>

      </main>

      <InstitutionalFooter />
    </div>
  );
};

export default AboutUs;
