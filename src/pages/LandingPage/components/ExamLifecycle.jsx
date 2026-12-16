import React from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  ArrowRight, 
  Sparkles, 
  CheckCircle2,
  ChevronRight
} from 'lucide-react';

const ExamLifecycle = () => {
  const navigate = useNavigate();

  const stages = [
    {
      number: '01',
      title: 'Readiness Gate',
      subtitle: 'Enrollment & Portal Clearance',
      description: 'Streamlined pre-assessment readiness verifying candidate enrollment status and connection reliability before entering the test workspace.',
      badge: 'READINESS GATE',
      highlights: ['Enrollment Verification', 'Connection Readiness', 'Structured Onboarding']
    },
    {
      number: '02',
      title: 'Standardized Testing',
      subtitle: 'Multi-Pattern Exam Workspace',
      description: 'Official 4-color question palette, bilingual question rendering, mathematical formula support, and clear sectional time management.',
      badge: 'EXAM WORKSPACE',
      highlights: ['Universal Exam Patterns', 'Bilingual Support', 'Adaptive Question Palette']
    },
    {
      number: '03',
      title: 'Continuous Auto-Save',
      subtitle: 'Seamless Response Preservation',
      description: 'Automatic background answer saving with resilient session recovery protecting candidate progress during brief network interruptions.',
      badge: 'AUTO-SAVE',
      highlights: ['Continuous Answer Sync', 'Interruption Recovery', 'Responsive Interface']
    },
    {
      number: '04',
      title: 'Verifiable Scorecard',
      subtitle: 'Authentic Result Validation',
      description: 'Instant percentile derivations, detailed subject-wise breakdown, and public online scorecard verification.',
      badge: 'INSTANT VERIFICATION',
      highlights: ['Public QR Verification', 'Percentile Ranking', 'Institutional Seal']
    }
  ];

  return (
    <section id="exam-lifecycle" className="py-20 relative overflow-hidden border-t border-white/[0.06]">
      
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10 space-y-14">
        
        {/* Section Header */}
        <div className="text-center space-y-4 max-w-3xl mx-auto">
          <div className="inline-flex items-center gap-2 bg-white/5 border border-white/10 backdrop-blur-md px-4 py-1.5 rounded-full text-neutral-300 text-xs font-mono font-medium tracking-[0.2em] uppercase">
            <Sparkles className="w-3.5 h-3.5 text-blue-400" />
            <span>End-to-End Examination Lifecycle</span>
          </div>

          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-white uppercase font-sans">
            How The Assessment Workflow Operates
          </h2>

          <p className="text-sm sm:text-base text-neutral-400 leading-relaxed font-normal">
            A frictionless, high-stakes examination pathway engineered for institutional reliability—from candidate onboarding to verifiable scorecards.
          </p>
        </div>

        {/* 4 Connected Stages Cards Grid with 3D Data-Bus Pipeline Spine */}
        <div className="relative">
          <div
            aria-hidden="true"
            className="hidden lg:block absolute top-11 left-[8%] right-[8%] h-[2px] bg-gradient-to-r from-blue-500/40 via-cyan-400/70 to-emerald-400/40 pointer-events-none shadow-[0_0_14px_rgba(34,211,238,0.4)]"
          />
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 relative">
          {stages.map((stage) => {
            return (
              <div
                key={stage.number}
                className="aurora-border-card group p-6 sm:p-7 flex flex-col justify-between overflow-hidden cursor-default"
              >
                <div>
                  {/* Clean Header Kicker & Prism Accent */}
                  <div className="flex items-center justify-between mb-5 relative z-10">
                    <span className="text-[11px] font-mono font-bold tracking-[0.18em] text-cyan-300 uppercase">
                      {stage.badge}
                    </span>
                    <span className="h-[2px] w-8 rounded-full bg-gradient-to-r from-blue-500 via-cyan-400 to-emerald-400 opacity-80 group-hover:w-12 transition-all duration-300" />
                  </div>

                  {/* Title & Subtitle */}
                  <div className="mb-3 relative z-10">
                    <div className="text-xs font-mono font-bold text-blue-400 tracking-wider mb-1">
                      STAGE {stage.number}
                    </div>
                    <h3 className="text-lg font-bold tracking-tight text-white">
                      {stage.title}
                    </h3>
                    <div className="text-[11px] font-medium text-neutral-300/80 mt-0.5">
                      {stage.subtitle}
                    </div>
                  </div>

                  {/* Description */}
                  <p className="text-xs sm:text-[13px] text-neutral-300/90 leading-relaxed font-normal mb-5 relative z-10">
                    {stage.description}
                  </p>

                  {/* Highlights Bullet List */}
                  <div className="space-y-1.5 mb-6 relative z-10">
                    {stage.highlights.map((hl, idx) => (
                      <div key={idx} className="flex items-center space-x-2 text-[11px] text-neutral-300 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span>{hl}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Bottom Status */}
                <div className="pt-4 border-t border-white/5 relative z-10 flex items-center justify-between text-xs font-semibold text-neutral-400">
                  <span className="font-mono text-[10px] tracking-wider uppercase">Verified Stage</span>
                  <ChevronRight className="w-4 h-4 text-neutral-500" />
                </div>

              </div>
            );
          })}
          </div>
        </div>

        {/* Bottom CTA Banner inside Section */}
        <div className="text-center pt-4">
          <button
            onClick={() => navigate('/how-it-works')}
            className="apple-pill-btn-outline cursor-pointer px-6 py-3 text-xs font-semibold"
          >
            <span>Explore Examination Overview</span>
            <ArrowRight className="w-3.5 h-3.5 ml-1" />
          </button>
        </div>

      </div>
    </section>
  );
};

export default ExamLifecycle;
