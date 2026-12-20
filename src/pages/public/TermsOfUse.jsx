import React, { useEffect } from 'react';
import Navbar from '../LandingPage/components/Navbar';
import InstitutionalFooter from '../LandingPage/components/InstitutionalFooter';
import { AlertTriangle, Scale } from 'lucide-react';
import { AegisHairlineGrid } from '../../components/ui/Tactile3D';
import '../../styles/landing.css';

export default function TermsOfUse() {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const sections = [
    {
      id: 'acceptance',
      title: '1. Acceptance of Terms',
      content: [
        'By accessing HRTA AEGIS, enrolling in a batch, participating in an assessment, or verifying an official record, you agree to comply with these Terms of Use and examination conduct guidelines.'
      ]
    },
    {
      id: 'eligibility',
      title: '2. Account & Credential Responsibility',
      content: [
        '• Single Identity: Each candidate must use one authorized enrollment profile. Duplicate or falsified profiles are prohibited.',
        '• Credential Security: Login credentials and access codes are strictly personal and non-transferable. Impersonation or proxy participation is grounds for disqualification.'
      ]
    },
    {
      id: 'exam-conduct',
      title: '3. Examination Conduct & Fairness',
      content: [
        '• Independent Effort: All submitted responses must represent the candidate’s own independent work without unauthorized materials, devices, or external assistance.',
        '• Human Review: Irregular session signals are reviewed by authorized institutional personnel before any formal disciplinary action is taken.'
      ]
    },
    {
      id: 'fees-grants',
      title: '4. Enrollment Fees & Fee Waivers',
      content: [
        '• Published Tiers: Standard published batch options and institutional estimates are listed on the Pricing page.',
        '• Fee Waiver Requests: Eligible candidates or partner institutions may request a 100% fee waiver grant during enrollment at /apply, subject to administrative approval.'
      ]
    },
    {
      id: 'scorecards-ip',
      title: '5. Content Confidentiality & Scorecard Integrity',
      content: [
        '• Assessment Materials: Copying, capturing, or redistributing examination questions, solutions, or media is prohibited.',
        '• Authentic Records: Official scorecards must not be altered. Any tampered document fails verification.'
      ]
    },
    {
      id: 'availability',
      title: '6. Connectivity & Service Continuity',
      content: [
        'Candidates are responsible for maintaining stable device power and internet access during scheduled windows. Responses saved prior to brief interruptions remain preserved within authorized session limits.'
      ]
    }
  ];

  return (
    <div data-aegis-screen="" className="min-h-screen bg-[#080A0F] text-white font-sans flex flex-col relative overflow-x-hidden landing-scroll">
      <div className="aegis-ambient-glow" />
      <Navbar />

      <div className="aegis-document-hero relative pt-20 pb-12 border-b border-white/10 z-10 overflow-hidden">
        <div className="absolute inset-0 pointer-events-none opacity-35">
          <AegisHairlineGrid className="w-full h-full" />
        </div>
        <div className="aegis-editorial max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-left space-y-4 relative z-10">
          <div className="aegis-kicker">
            <Scale className="w-4 h-4 text-cyan-400" />
            <span>Terms of Use</span>
          </div>

          <h1 data-aegis-title="" className="text-3xl sm:text-5xl font-black text-white tracking-tight uppercase">
            Terms &amp; Assessment Conduct
          </h1>

          <p className="text-xs sm:text-sm text-zinc-400 max-w-2xl font-medium leading-relaxed">
            Rules governing candidate access, fair examination conduct, enrollment grants, and official record integrity.
          </p>
        </div>
      </div>

      <main data-aegis-content="" className="aegis-document-layout aegis-editorial flex-grow max-w-4xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-12 z-10">
        <div className="aurora-border-card rounded-2xl p-6 text-xs leading-relaxed text-zinc-300 font-medium flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <p>
            <strong className="text-white">Conduct Notice:</strong> Entering an assessment constitutes certification that all submitted work is your own independent effort.
          </p>
        </div>

        <nav aria-label="Terms of use contents" className="border-y border-white/10 py-4">
          <div className="mb-3 text-[9px] font-mono font-bold uppercase tracking-[0.2em] text-cyan-300">On this page</div>
          <ol className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
            {sections.map((sec, index) => (
              <li key={sec.id}>
                <a href={`#${sec.id}`} className="inline-flex min-h-9 items-center gap-3 text-xs text-slate-400 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200">
                  <span className="font-mono text-cyan-400">{String(index + 1).padStart(2, '0')}</span>
                  <span>{sec.title.replace(/^\d+\.\s*/, '')}</span>
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="space-y-6">
          {sections.map((sec) => (
            <div
              key={sec.id}
              id={sec.id}
              className="aegis-document-section aurora-border-card group rounded-3xl p-7 sm:p-8 space-y-4"
            >
              <div className="flex items-center justify-between text-white font-bold text-base sm:text-lg border-b border-white/10 pb-3.5 gap-3">
                <h2>{sec.title}</h2>
                <span className="h-[2px] w-10 rounded-full bg-gradient-to-r from-blue-500 via-cyan-400 to-emerald-400 opacity-75 shrink-0" />
              </div>

              <div className="space-y-3 text-xs sm:text-sm text-zinc-300 leading-relaxed font-normal">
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
