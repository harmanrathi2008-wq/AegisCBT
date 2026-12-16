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
    <div className="min-h-screen bg-[#080A0F] text-white font-sans flex flex-col relative overflow-x-hidden landing-scroll">
      <div className="aegis-ambient-glow" />
      <Navbar />

      {/* Header */}
      <div className="relative pt-16 pb-12 border-b border-white/5 z-10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-4">
          <div className="inline-flex items-center space-x-2 px-4 py-1.5 rounded-full bg-white/5 border border-white/10 text-neutral-300 text-xs font-mono font-medium tracking-[0.2em] uppercase backdrop-blur-md">
            <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
            <span>OPERATIONAL OVERVIEW &bull; HRTA AEGIS</span>
          </div>
          
          <h1 className="text-3xl sm:text-5xl font-black text-white tracking-tight uppercase font-sans">
            How The Examination Workflow Operates
          </h1>

          <p className="text-xs sm:text-sm text-neutral-400 max-w-2xl mx-auto font-normal leading-relaxed">
            A structured overview of the institutional assessment lifecycle—from enrollment readiness to verified scorecard publication.
          </p>
        </div>
      </div>

      {/* Main Content Area */}
      <main className="flex-grow max-w-4xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-12 z-10 space-y-8">
        
        {/* Step-by-Step Flow List with Aurora Cards */}
        <div className="space-y-6">
          {steps.map((st, idx) => (
            <div
              key={idx}
              className="aurora-border-card p-6 sm:p-8 flex flex-col sm:flex-row items-start sm:items-center gap-6"
            >
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-lg font-mono font-bold text-cyan-300 tracking-wider px-3 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.08]">
                  {st.step}
                </span>
              </div>

              <div className="flex-1 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base sm:text-lg font-bold text-white uppercase tracking-tight">
                    {st.title}
                  </h2>
                  <span className="text-[9px] font-mono font-bold text-neutral-300 bg-white/5 border border-white/10 px-2.5 py-1 rounded-full uppercase tracking-wider">
                    {st.badge}
                  </span>
                </div>

                <p className="text-xs sm:text-sm text-neutral-300 leading-relaxed font-normal">
                  {st.description}
                </p>
              </div>
            </div>
          ))}
        </div>

        {/* CTA Bar with Aurora Active Rim */}
        <div className="aurora-border-card-active p-8 rounded-3xl text-center space-y-4">
          <h3 className="text-lg sm:text-xl font-bold text-white uppercase tracking-wide">
            Ready to Begin Your Examination Preparation?
          </h3>
          <p className="text-xs text-neutral-400 max-w-xl mx-auto">
            Experience standardized institutional assessments with a responsive interface, structured question navigation, and verifiable scorecards.
          </p>
          <div className="pt-2 flex flex-wrap justify-center gap-3">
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
        </div>

      </main>

      <InstitutionalFooter />
    </div>
  );
}
