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
    <div className="min-h-screen bg-[#080A0F] text-white font-sans selection:bg-cyan-300 selection:text-black flex flex-col relative overflow-x-hidden landing-scroll">
      <div className="aegis-ambient-glow" />
      <Navbar />

      {/* Header */}
      <div className="relative pt-16 pb-14 border-b border-white/5 z-10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-4">
          <div className="inline-flex items-center space-x-2 px-4 py-1.5 rounded-full bg-white/5 border border-white/10 text-neutral-300 text-xs font-mono font-medium tracking-[0.2em] uppercase backdrop-blur-md">
            <Sparkles className="w-3.5 h-3.5 text-blue-400" />
            <span>HRTA AEGIS</span>
          </div>
          
          <h1 className="text-3xl sm:text-5xl font-black text-white tracking-tight uppercase font-sans">
            Pioneering Fair &amp; Secure Assessments
          </h1>

          <p className="text-xs sm:text-sm text-neutral-400 max-w-2xl mx-auto font-normal leading-relaxed">
            HRTA is an advanced examination and learning platform engineered to deliver dependable institutional testing, fair academic oversight, and intelligent educational evaluation.
          </p>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-grow max-w-5xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-16 z-10 space-y-12">
        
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
