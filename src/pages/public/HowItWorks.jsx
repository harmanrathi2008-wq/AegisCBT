import React, { useEffect } from 'react';
import Navbar from '../LandingPage/components/Navbar';
import InstitutionalFooter from '../LandingPage/components/InstitutionalFooter';
import { Sparkles, ArrowRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import '../../styles/landing.css';

export default function HowItWorks() {
  const navigate = useNavigate();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const steps = [
    {
      step: '01',
      title: 'Authorized Candidate Enrollment',
      badge: 'CANDIDATE ACCESS',
      description: 'Enrolled candidates access their assigned examination schedule and academic batch workspace through their issued institutional portal account.'
    },
    {
      step: '02',
      title: 'Pre-Assessment Readiness',
      badge: 'SYSTEM READINESS',
      description: 'Prior to entering an examination, the portal confirms that the candidate environment and connection are ready for uninterrupted test delivery.'
    },
    {
      step: '03',
      title: 'Candidate Verification',
      badge: 'IDENTITY CHECK',
      description: 'Institutional candidate verification confirms that each registered aspirant matches their official enrollment record prior to starting an assessment.'
    },
    {
      step: '04',
      title: 'Official Examination Workspace',
      badge: 'CONTINUOUS SAVE',
      description: 'Candidates complete their examination inside a structured assessment interface featuring a synchronized timer, section navigation, and question overview palette.'
    },
    {
      step: '05',
      title: 'Subjective Answer Sheet Submission',
      badge: 'HYBRID EVALUATION',
      description: 'For examination papers containing subjective derivations or handwritten solutions, candidates can submit clear digital copies of their answer scripts directly into the evaluation workflow.'
    },
    {
      step: '06',
      title: 'Active Invigilation & Fairness Oversight',
      badge: 'INVIGILATION',
      description: 'Authorized institutional invigilators oversee live assessment cycles to uphold academic fairness and support candidates throughout the test window.'
    },
    {
      step: '07',
      title: 'Evaluation & Verifiable Scorecard Issuance',
      badge: 'VERIFIED SEAL',
      description: 'Following schedule completion, submitted responses are evaluated against official academic standards and verifiable scorecards are published to candidate records.'
    }
  ];

  return (
    <div data-aegis-screen="" className="min-h-screen bg-[#080A0F] text-white font-sans flex flex-col relative overflow-x-hidden landing-scroll">
      <div className="aegis-ambient-glow" />
      <Navbar />

      {/* Header */}
      <div className="relative pt-16 pb-12 border-b border-white/5 z-10">
        <div className="aegis-editorial max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-left space-y-4">
          <div className="aegis-kicker">
            <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
            <span>OPERATIONAL OVERVIEW &bull; HRTA AEGIS</span>
          </div>
          
          <h1 data-aegis-title="" className="aegis-display text-3xl sm:text-5xl font-black text-white tracking-tight uppercase font-sans">
            How The Examination Workflow Operates
          </h1>

          <p className="text-xs sm:text-sm text-neutral-400 max-w-2xl font-normal leading-relaxed">
            A structured overview of the institutional assessment lifecycle—from enrollment readiness to verified scorecard publication.
          </p>
        </div>
      </div>

      {/* Main Content Area */}
      <main data-aegis-content="" className="aegis-editorial flex-grow max-w-4xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-12 z-10 space-y-8">
        
        {/* Numbered lifecycle: ordered markup keeps the sequence understandable without the diagram. */}
        <ol aria-label="Examination lifecycle" className="relative space-y-0 border-l border-cyan-300/20 pl-5 sm:pl-8">
          {steps.map((st, idx) => (
            <li
              key={idx}
              className="relative border-b border-white/10 py-7 first:pt-0 last:border-0 sm:py-9"
            >
              <span aria-hidden="true" className="absolute -left-[2.1rem] top-8 flex h-8 w-8 items-center justify-center border border-cyan-300/45 bg-[#080d15] font-mono text-[10px] font-bold text-cyan-200 sm:-left-[2.6rem] sm:top-10">{st.step}</span>

              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base sm:text-lg font-bold text-white uppercase tracking-tight">
                    {st.title}
                  </h2>
                  <span className="text-[9px] font-mono font-bold text-cyan-200 uppercase tracking-wider">
                    {st.badge}
                  </span>
                </div>

                <p className="text-xs sm:text-sm text-neutral-300 leading-relaxed font-normal">
                  {st.description}
                </p>
              </div>
            </li>
          ))}
        </ol>

        {/* CTA Bar with Aurora Active Rim */}
        <section aria-labelledby="workflow-next-step" className="aurora-border-card-active p-6 sm:p-8 space-y-4">
          <h3 id="workflow-next-step" className="text-lg sm:text-xl font-bold text-white uppercase tracking-wide">
            Ready to Begin Your Examination Preparation?
          </h3>
          <p className="text-xs text-neutral-400 max-w-xl mx-auto">
            Experience standardized institutional assessments with a responsive interface, structured question navigation, and verifiable scorecards.
          </p>
          <div className="pt-2 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => navigate('/apply')}
              className="apple-pill-btn cursor-pointer"
            >
              <span>Apply for Examination</span>
              <ArrowRight className="w-4 h-4 ml-1" />
            </button>
            <button
              type="button"
              onClick={() => navigate('/timer')}
              className="apple-pill-btn-outline cursor-pointer hover:bg-white hover:text-black"
            >
              <span>Open Study Timer</span>
            </button>
          </div>
        </section>

      </main>

      <InstitutionalFooter />
    </div>
  );
}
