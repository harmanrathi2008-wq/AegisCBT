import React, { useEffect } from 'react';
import Navbar from '../LandingPage/components/Navbar';
import InstitutionalFooter from '../LandingPage/components/InstitutionalFooter';
import { Sparkles, CheckCircle2 } from 'lucide-react';
import '../../styles/landing.css';

export default function FeaturesOverview() {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const sections = [
    {
      id: 'nta-engine',
      title: '1. Standardized Multi-Pattern Assessment Engine',
      content: [
        'HRTA AEGIS provides a universal digital examination platform designed for competitive entrance, university finals, professional certifications, and institutional assessments.',
        '• Standardized 4-Color Question Palette: Displays question status in real time—Answered (Green), Not Answered (Red), Marked for Review (Purple), and Visited (Silver).',
        '• Bilingual Question Switching: Seamless instant toggle between Hindi and English languages without page reloads or loss of selected inputs.',
        '• Fractional & Complex Marking Schemes: Native support for partial marking, multiple-correct matrices, numerical integer values with tolerances, and negative marking safeguards.'
      ]
    },
    {
      id: 'delta-sync',
      title: '2. Continuous Synchronization & Interruption Recovery',
      content: [
        'Built for reliable execution across varied network environments, HRTA’s response saving engine protects candidate progress:',
        '• Continuous Background Saving: Candidate selections are safely preserved and synchronized seamlessly throughout the session.',
        '• Network Interruption Tolerance: Brief connectivity drops are handled gracefully without freezing the exam interface or discarding recorded answers.'
      ]
    },
    {
      id: 'diagnostics-gate',
      title: '3. Pre-Assessment Readiness & Enrollment Clearance',
      content: [
        'Before accessing scheduled examination papers, candidates complete a guided pre-assessment readiness step:',
        '• Enrollment Confirmation: Verifies that the candidate is assigned to the active examination schedule.',
        '• Connectivity Readiness: Confirms stable internet quality prior to launching the assessment session.',
        '• Focused Workspace: Presents a clean, distraction-free interface throughout the scheduled duration.'
      ]
    },
    {
      id: 'ai-doubt-solver',
      title: '4. Guided Academic Doubt Resolution Workspace',
      content: [
        'Designed to reinforce deep conceptual understanding rather than passive answer retrieval, the doubt-resolution workspace uses guided reasoning:',
        '• Step-by-Step Hints: Delivers progressive conceptual hints and prompts that guide students toward independent mastery.',
        '• STEM Subject Coverage: Supports problem-solving across Physics, Chemistry, Mathematics, and Biology.',
        '• Formula Rendering: Clean visual rendering of equations, chemical structures, and mathematical notation.'
      ]
    },
    {
      id: 'precision-timer',
      title: '5. Precision Study Stopwatch & Exam Shift Timer',
      content: [
        'Available free to aspirants, the HRTA Precision Timer helps candidates practice realistic examination pacing:',
        '• Reliable Background Timing: Keeps accurate shift timing even when switching between study reference windows.',
        '• Pre-configured Exam Blocks: Presets for 180-minute, 120-minute, 60-minute, and custom study sessions.',
        '• High-Contrast Dark Mode: Distraction-free display optimized for sustained focus.'
      ]
    },
    {
      id: 'scorecard-verification',
      title: '6. Online Scorecard Verification Portal',
      content: [
        'Guarantees examination sanctity for admissions committees, institutions, and verifying authorities:',
        '• Verified Institutional Lookup: Scorecards are queried directly against official published records.',
        '• Tamper-Evident Digital Seal: Validates that the score document was issued directly by HRTA with zero post-generation alteration.',
        '• QR Direct Lookups: Physical printouts include verifiable QR codes mapping directly to authenticated institutional records.'
      ]
    }
  ];

  return (
    <div data-aegis-screen="" className="min-h-screen bg-[#080A0F] text-white font-sans flex flex-col relative overflow-x-hidden landing-scroll">
      <div className="aegis-ambient-glow" />
      <Navbar />

      {/* Institutional Document Header */}
      <div className="relative pt-16 pb-12 border-b border-white/5 z-10">
        <div className="aegis-editorial max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-left space-y-4">
          <div className="aegis-kicker">
            <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
            <span>PLATFORM CAPABILITIES</span>
          </div>
          
          <h1 data-aegis-title="" className="aegis-display text-3xl sm:text-5xl font-black text-white tracking-tight uppercase font-sans">
            Platform Features &amp; Assessment Capabilities
          </h1>

          <p className="text-xs sm:text-sm text-neutral-400 max-w-2xl font-normal leading-relaxed">
            Overview of HRTA&apos;s institutional examination engine, standardized question palette, continuous response sync, and candidate productivity suite.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-4 text-[11px] font-mono text-neutral-500 pt-2">
            <span>Standardized Assessment Engine</span>
            <span>&bull;</span>
            <span>Multi-Pattern Aligned</span>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      <main data-aegis-content="" className="aegis-editorial flex-grow max-w-4xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-12 z-10 space-y-8">
        
        {/* Important Notice Box */}
        <div className="border-y border-white/10 py-5 text-xs leading-relaxed text-neutral-300 font-normal flex items-start gap-3">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <p>
            <strong className="text-white">Standardized Assessment Protocol:</strong> All HRTA examination interfaces replicate the exact UI layout, color-coded question palette, and keyboard navigation standards established by national competitive examination authorities across India.
          </p>
        </div>

        <nav aria-label="Feature sections" className="border-y border-white/10 py-4">
          <div className="mb-3 text-[9px] font-mono font-bold uppercase tracking-[0.2em] text-cyan-300">Capability index</div>
          <ol className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {sections.map((sec, index) => (
              <li key={sec.id}>
                <a
                  href={`#${sec.id}`}
                  className="group inline-flex min-h-9 items-center gap-3 text-xs text-slate-400 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200"
                >
                  <span className="font-mono text-cyan-400">{String(index + 1).padStart(2, '0')}</span>
                  <span>{sec.title.replace(/^\d+\.\s*/, '')}</span>
                </a>
              </li>
            ))}
          </ol>
        </nav>

        {/* Detailed capability sections */}
        <div className="space-y-6">
          {sections.map((sec) => {
            return (
              <div
                key={sec.id}
                id={sec.id}
                className="aurora-border-card group p-7 sm:p-8 space-y-4"
              >
                <div className="flex items-center justify-between text-white font-bold text-base sm:text-lg border-b border-white/5 pb-3.5">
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
            );
          })}
        </div>

      </main>

      <InstitutionalFooter />
    </div>
  );
}
