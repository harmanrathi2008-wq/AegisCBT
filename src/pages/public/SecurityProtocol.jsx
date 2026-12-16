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
    <div className="min-h-screen bg-[#080A0F] text-white font-sans flex flex-col relative overflow-x-hidden landing-scroll">
      <div className="aegis-ambient-glow" />
      <Navbar />

      <div className="relative pt-20 pb-12 border-b border-white/10 z-10 overflow-hidden">
        <div className="absolute inset-0 pointer-events-none opacity-35">
          <AegisHairlineGrid className="w-full h-full" />
        </div>
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-4 relative z-10">
          <div className="inline-flex items-center space-x-2 px-4 py-1.5 rounded-full bg-white/[0.05] border border-cyan-400/25 text-cyan-200 text-xs font-mono font-semibold uppercase tracking-[0.2em] backdrop-blur-md">
            <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
            <span>Trust &amp; Assessment Integrity</span>
          </div>

          <h1 className="text-3xl sm:text-5xl font-black text-white tracking-tight uppercase font-sans">
            Platform Trust &amp; Fairness
          </h1>

          <p className="text-xs sm:text-sm text-neutral-400 max-w-2xl mx-auto font-normal leading-relaxed">
            Built to uphold equitable assessment delivery, protect candidate privacy, and guarantee verifiable official results.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-3">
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
      </div>

      <main className="flex-grow max-w-4xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-12 z-10 space-y-8">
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
