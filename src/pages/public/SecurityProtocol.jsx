import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import Navbar from '../LandingPage/components/Navbar';
import InstitutionalFooter from '../LandingPage/components/InstitutionalFooter';
import { ShieldCheck, ArrowRight, Activity } from 'lucide-react';
import { AegisHairlineGrid } from '../../components/ui/Tactile3D';
import '../../styles/landing.css';

export default function SecurityProtocol() {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const sections = [
    {
      id: 'server-control',
      title: '1. Server-Controlled Timing & Evaluation',
      content: [
        'Assessment schedules, countdown timers, paper distribution, and official scoring are controlled exclusively on the server rather than trusting browser clocks or local device state.',
        '• Answer Keys Protected: Solution keys remain strictly server-side and are never transmitted to candidate browsers during active sessions.'
      ]
    },
    {
      id: 'human-review',
      title: '2. Fair Invigilation & Human Oversight',
      content: [
        'Automated session signals are treated strictly as review indicators for authorized invigilators—never as automatic disqualification.',
        '• Accessibility & Environment Awareness: Poor lighting, shared rooms, or low-end hardware never trigger automatic penalties without human review.'
      ]
    },
    {
      id: 'data-protection',
      title: '3. Transport Protection & Access Controls',
      content: [
        'All portal communications run over encrypted transport with strict role-based access separation between candidates, instructors, and system administrators.',
        '• Minimal Exposure: Candidate personal records are isolated by enrollment permissions and never exposed on public endpoints.'
      ]
    },
    {
      id: 'verifiable-records',
      title: '4. Tamper-Evident Scorecards & Auditability',
      content: [
        'Published scorecards and payment receipts are backed by verifiable digital records so institutions and employers can confirm authenticity online in seconds.'
      ]
    }
  ];

  return (
    <div data-aegis-screen="" className="min-h-screen bg-[#080A0F] text-white font-sans flex flex-col relative overflow-x-hidden landing-scroll">
      <div className="aegis-ambient-glow" />
      <Navbar />

      <div className="relative pt-20 pb-12 border-b border-white/10 z-10 overflow-hidden">
        <div className="absolute inset-0 pointer-events-none opacity-35">
          <AegisHairlineGrid className="w-full h-full" />
        </div>
        <div className="aegis-editorial max-w-6xl mx-auto grid gap-8 px-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_15rem] lg:items-center lg:gap-14 relative z-10">
          <div className="space-y-4 text-left">
            <div className="aegis-kicker">
              <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
              <span>Trust &amp; Assessment Integrity</span>
            </div>

            <h1 data-aegis-title="" className="aegis-display text-3xl sm:text-5xl font-black text-white tracking-tight uppercase font-sans">
              Platform Trust &amp; Fairness
            </h1>

            <p className="text-xs sm:text-sm text-neutral-400 max-w-2xl font-normal leading-relaxed">
              Built to uphold equitable assessment delivery, protect candidate privacy, and guarantee verifiable official results.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-3">
              <Link to="/verify-scorecard" className="apple-pill-btn text-xs">
                <ShieldCheck className="w-4 h-4" />
                <span>Verify Scorecard</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
              <Link to="/system-status" className="apple-pill-btn-outline text-xs">
                <Activity className="w-4 h-4 text-emerald-400" />
                <span>Live System Status</span>
              </Link>
            </div>
          </div>

          <svg aria-hidden="true" viewBox="0 0 180 190" className="hidden w-full max-w-[11rem] justify-self-center lg:block">
            <defs>
              <linearGradient id="security-shield-spectrum" x1="0" y1="0" x2="1" y2="1">
                <stop stopColor="#247bff" />
                <stop offset=".52" stopColor="#00cfff" />
                <stop offset="1" stopColor="#00d6a0" />
              </linearGradient>
            </defs>
            <path d="M90 9 151 31v51c0 39-26 72-61 91C55 154 29 121 29 82V31L90 9Z" fill="rgba(9,18,29,.62)" stroke="url(#security-shield-spectrum)" strokeWidth="1.5" />
            <path d="M90 26 137 43v38c0 29-18 54-47 72-29-18-47-43-47-72V43l47-17Z" fill="none" stroke="#a6c7dc" strokeOpacity=".32" />
            <path d="M63 91h54M70 76h40M76 106h28" stroke="url(#security-shield-spectrum)" strokeLinecap="square" strokeWidth="2" />
            <path d="m90 64 12 19-12 19-12-19 12-19Z" fill="#08131d" stroke="#8bfff0" strokeWidth="1.3" />
            <circle cx="90" cy="83" r="3" fill="#8bfff0" />
          </svg>
        </div>
      </div>

      <main data-aegis-content="" className="aegis-editorial flex-grow max-w-4xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-12 z-10 space-y-8">
        <div className="space-y-6">
          {sections.map((sec) => (
            <div key={sec.id} className="aurora-border-card group p-7 sm:p-8 space-y-4">
              <div className="flex items-center justify-between text-white font-bold text-base sm:text-lg border-b border-white/10 pb-3.5 gap-3">
                <h2>{sec.title}</h2>
                <span className="h-[2px] w-10 rounded-full bg-gradient-to-r from-blue-500 via-cyan-400 to-emerald-400 opacity-75 shrink-0" />
              </div>
              <div className="space-y-3 text-xs sm:text-sm text-neutral-300 leading-relaxed font-normal">
                {sec.content.map((paragraph, pIdx) => (
                  <p key={pIdx} className="leading-relaxed">
                    {paragraph}
                  </p>
                ))}
              </div>
            </div>
          ))}
        </div>
      </main>

      <InstitutionalFooter />
    </div>
  );
}
