import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowRight, BadgeCheck, BookOpenCheck, Orbit } from 'lucide-react';

const HeroSection = () => {
  const navigate = useNavigate();

  return (
    <section id="hero" className="aegis-hero relative overflow-hidden">
      <div className="aegis-hero-grid" aria-hidden="true" />
      <div className="aegis-hero-content relative mx-auto grid w-full max-w-7xl items-center gap-10 px-5 sm:px-8 lg:grid-cols-[1.04fr_.96fr] lg:gap-6 lg:px-12">
        <div className="relative z-10 max-w-2xl py-16 sm:py-20 lg:py-28">
          <div className="aegis-eyebrow mb-7 inline-flex items-center gap-2.5">
            <span className="aegis-status-dot" aria-hidden="true" />
            <span>ASSESSMENT · LEARNING · TRUST</span>
          </div>

          <h1 className="aegis-hero-title text-balance">
            A clearer way to
            <span className="aegis-display-spectrum"> prove what you know.</span>
          </h1>
          <p className="mt-6 max-w-xl text-base leading-7 text-slate-300 sm:text-lg sm:leading-8">
            A focused examination and learning platform for institutions, educators, and candidates—from a confident start to a verifiable result.
          </p>

          <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
            <button type="button" onClick={() => navigate('/login')} className="aegis-hero-primary">
              Enter the portal <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                document.getElementById('features')?.scrollIntoView({
                  behavior: reduceMotion ? 'auto' : 'smooth',
                  block: 'start',
                });
              }}
              className="aegis-hero-secondary"
            >
              Explore the platform <ArrowDown aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-12 flex flex-wrap gap-x-6 gap-y-3 border-t border-white/10 pt-5 text-xs text-slate-400 sm:text-sm">
            <span className="inline-flex items-center gap-2"><BookOpenCheck className="h-4 w-4 text-cyan-300" /> Structured assessments</span>
            <span className="inline-flex items-center gap-2"><BadgeCheck className="h-4 w-4 text-emerald-300" /> Verifiable results</span>
          </div>
        </div>

        <div className="aegis-crystal-stage relative mx-auto flex aspect-square w-full max-w-[560px] items-center justify-center lg:my-8" aria-label="Aegis holographic crystal emblem">
          <div className="aegis-stage-halo" aria-hidden="true" />
          <div className="aegis-orbit aegis-orbit-one" aria-hidden="true"><span /></div>
          <div className="aegis-orbit aegis-orbit-two" aria-hidden="true"><span /></div>
          <div className="aegis-orbit aegis-orbit-three" aria-hidden="true"><span /></div>
          <div className="aegis-crystal-frame">
            <img src="/assets/brand/aegis-emblem.png" alt="" className="aegis-crystal-image" fetchPriority="high" />
          </div>
          <div className="aegis-orbit-caption aegis-caption-top"><Orbit className="h-3.5 w-3.5" /> EXAM · LEARN · GROW</div>
          <div className="aegis-orbit-caption aegis-caption-bottom">HRTA AEGIS <span> / </span> INSTITUTIONAL PORTAL</div>
          <span className="aegis-stage-crosshair aegis-crosshair-left" aria-hidden="true" />
          <span className="aegis-stage-crosshair aegis-crosshair-right" aria-hidden="true" />
        </div>
      </div>

      <div className="aegis-hero-bottom mx-auto flex w-full max-w-7xl items-center justify-between px-5 pb-6 sm:px-8 lg:px-12">
        <span>MADE FOR FOCUSED ASSESSMENT</span>
        <span className="hidden sm:inline">SCROLL TO EXPLORE <span aria-hidden="true">↓</span></span>
      </div>
    </section>
  );
};

export default HeroSection;
