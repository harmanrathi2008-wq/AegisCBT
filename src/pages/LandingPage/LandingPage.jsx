import React, { useEffect, useRef } from 'react';
import Navbar from './components/Navbar';
import HeroSection from './components/HeroSection';
import FeaturesGrid from './components/FeaturesGrid';
import MetricsBar from './components/MetricsBar';
import ExamLifecycle from './components/ExamLifecycle';
import CandidateToolsSpotlight from './components/CandidateToolsSpotlight';
import InstitutionalTrust from './components/InstitutionalTrust';
import PreFooterCTA from './components/PreFooterCTA';
import InstitutionalFooter from './components/InstitutionalFooter';
import '../../styles/landing.css';

const LandingPage = () => {
  const progressBarRef = useRef(null);
  const mainRef = useRef(null);

  useEffect(() => {
    let rafId = 0;
    const updateProgress = () => {
      rafId = 0;
      const bar = progressBarRef.current;
      if (!bar) return;
      const doc = document.documentElement;
      const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
      const ratio = Math.min(1, Math.max(0, window.scrollY / maxScroll));
      bar.style.transform = `scaleX(${ratio.toFixed(4)})`;
    };

    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(updateProgress);
    };

    updateProgress();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  useEffect(() => {
    const root = mainRef.current;
    if (!root || typeof window === 'undefined' || !('IntersectionObserver' in window)) return undefined;
    const targets = Array.from(root.querySelectorAll('.aegis-reveal'));
    if (targets.length === 0) return undefined;

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('aegis-reveal-visible');
            io.unobserve(entry.target);
          }
        }
      },
      { rootMargin: '0px 0px -60px 0px', threshold: 0.05 }
    );

    targets.forEach((el) => {
      el.classList.add('aegis-reveal-ready');
      io.observe(el);
    });
    return () => io.disconnect();
  }, []);

  return (
    <div className="min-h-screen bg-[#080A0F] text-white font-sans selection:bg-cyan-300 selection:text-[#080A0F] flex flex-col relative overflow-x-hidden landing-scroll">
      {/* Razor-thin Crystal Scroll Progress Hairline */}
      <div
        aria-hidden="true"
        className="fixed top-0 left-0 right-0 h-[2px] z-[60] pointer-events-none bg-white/[0.04]"
      >
        <div
          ref={progressBarRef}
          className="h-full w-full origin-left bg-gradient-to-r from-blue-500 via-cyan-400 to-emerald-400"
          style={{ transform: 'scaleX(0)' }}
        />
      </div>

      {/* Holographic Crystal Emblem Prism Atmospheric Glow */}
      <div className="aegis-ambient-glow" />
      <div
        aria-hidden="true"
        className="fixed inset-0 pointer-events-none z-0 overflow-hidden"
      >
        <div
          className="absolute top-[10%] left-1/2 -translate-x-1/2 w-[min(760px,82vw)] h-[clamp(220px,30vh,360px)] rounded-full blur-[70px] opacity-55"
          style={{
            background:
              'radial-gradient(ellipse at 35% 45%, rgba(37, 99, 235, 0.2) 0%, rgba(6, 182, 212, 0.15) 45%, rgba(16, 185, 129, 0.09) 72%, transparent 88%)',
          }}
        />
      </div>

      {/* Top Floating Header Navigation */}
      <Navbar />

      {/* Main Content Sections */}
      <main ref={mainRef} className="flex-grow z-10 relative">
        {/* 1. Hero statement and crystal brand artwork */}
        <HeroSection />
        
        {/* 2. Core Features Showcase Cards */}
        <div className="aegis-reveal">
          <FeaturesGrid />
        </div>

        {/* 3. Real-time System Capabilities Bar */}
        <div className="aegis-reveal">
          <MetricsBar />
        </div>

        {/* 4. Examination Workflow Lifecycle */}
        <div className="aegis-reveal">
          <ExamLifecycle />
        </div>

        {/* 5. Candidate Focus Suite Spotlight (Free Study Timer & Scorecard Verification) */}
        <div className="aegis-reveal">
          <CandidateToolsSpotlight />
        </div>

        {/* 6. Institutional Trust & Security Architecture */}
        <div className="aegis-reveal">
          <InstitutionalTrust />
        </div>

        {/* 7. High-Impact Pre-Footer Call to Action Banner */}
        <div className="aegis-reveal">
          <PreFooterCTA />
        </div>
      </main>

      {/* 8. Rich Multi-Column Institutional Footer */}
      <InstitutionalFooter />
      
    </div>
  );
};

export default LandingPage;
