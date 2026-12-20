import React, { useEffect } from 'react';
import Navbar from '../LandingPage/components/Navbar';
import InstitutionalFooter from '../LandingPage/components/InstitutionalFooter';
import { AlertCircle, ShieldCheck } from 'lucide-react';
import { SUPPORT_EMAIL } from '../../lib/api';
import { AegisHairlineGrid } from '../../components/ui/Tactile3D';
import '../../styles/landing.css';

export default function PrivacyPolicy() {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const sections = [
    {
      id: 'scope',
      title: '1. Information We Collect',
      content: [
        'We collect only the information needed to administer enrollment, deliver scheduled assessments, and issue official academic records:',
        '• Account & Enrollment Details: Name, date of birth, contact email or phone number, and assigned enrollment identifiers.',
        '• Assessment Activity: Submitted responses, session timestamps, and uploaded answer sheets where applicable.',
        '• Technical & Security Diagnostics: Essential session metadata required to maintain service reliability and prevent unauthorized access.'
      ]
    },
    {
      id: 'purpose',
      title: '2. How We Use Information',
      content: [
        'Information is processed solely to operate and protect the assessment platform:',
        '• Confirming candidate eligibility and providing access to assigned batches and assessments.',
        '• Evaluating submitted responses and generating official results and scorecards.',
        '• Supporting authorized invigilators during fairness reviews and resolving technical disruptions.',
        '• Responding to support inquiries submitted through the platform.'
      ]
    },
    {
      id: 'sharing',
      title: '3. Information Sharing & Confidentiality',
      content: [
        'We do not sell, rent, or trade candidate personal information for advertising or third-party marketing.',
        'Access to candidate records is restricted to authorized institutional administrators, invigilators, and essential infrastructure providers acting under confidentiality obligations.'
      ]
    },
    {
      id: 'verification',
      title: '4. Public Scorecard Verification',
      content: [
        'When a published scorecard or receipt is checked through the verification portal, only the minimal confirmation details needed to validate authenticity (such as candidate name, verified score summary, and validation status) are shown. Private contact details are never exposed publicly.'
      ]
    },
    {
      id: 'retention',
      title: '5. Data Retention & Your Rights',
      content: [
        'Academic records and published scorecards are retained as needed for institutional verification and regulatory compliance. Temporary session and review media are retained only for the active review window.',
        'Candidates may request correction of profile inaccuracies or submit privacy inquiries through the Support Desk (/contact).'
      ]
    },
    {
      id: 'contact',
      title: '6. Privacy Contact',
      content: [
        'For privacy questions or data requests, contact our support team:',
        SUPPORT_EMAIL ? `• Email: ${SUPPORT_EMAIL}` : '• Support Portal: /contact'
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
            <ShieldCheck className="w-4 h-4 text-cyan-400" />
            <span>Privacy Policy</span>
          </div>

          <h1 data-aegis-title="" className="text-3xl sm:text-5xl font-black text-white tracking-tight uppercase">
            Privacy &amp; Data Protection
          </h1>

          <p className="text-xs sm:text-sm text-zinc-400 max-w-2xl font-medium leading-relaxed">
            Clear standards explaining what information is collected, how it is used, and how candidate privacy is protected.
          </p>
        </div>
      </div>

      <main data-aegis-content="" className="aegis-document-layout aegis-editorial flex-grow max-w-4xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-12 z-10">
        <div className="aurora-border-card rounded-2xl p-6 text-xs leading-relaxed text-zinc-300 font-medium flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
          <p>
            <strong className="text-white">Data Minimization Commitment:</strong> Only information strictly required to deliver assessments, verify results, and support candidates is collected and processed.
          </p>
        </div>

        <nav aria-label="Privacy policy contents" className="border-y border-white/10 py-4">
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
