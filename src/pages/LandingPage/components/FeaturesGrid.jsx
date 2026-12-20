import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles, ArrowRight, CheckCircle2 } from 'lucide-react';

const FeaturesGrid = () => {
  const navigate = useNavigate();

  const features = [
    {
      id: 'ai-engine',
      title: 'AI ENGINE',
      subtitle: 'Intelligent Evaluation',
      description: 'Structured exam authoring, automated scoring, and guided concept support across core subjects.',
      route: '/security',
      badge: 'CORE ENGINE',
      pills: ['Dynamic Evaluation', 'Guided Concept Hints']
    },
    {
      id: 'secure-fair',
      title: 'FAIR & RELIABLE',
      subtitle: 'Focused Workspace',
      description: 'Standardized exam delivery, institutional governance, and equitable human oversight.',
      route: '/security',
      badge: 'ASSESSMENT INTEGRITY',
      pills: ['Focused Test Environment', 'Authorized Invigilation']
    },
    {
      id: 'real-time',
      title: 'REAL-TIME',
      subtitle: 'Continuous Reliability',
      description: 'Continuous answer preservation, resilient session recovery, and reliable institutional delivery.',
      route: '/how-it-works',
      badge: 'CONTINUOUS SYNC',
      pills: ['Continuous Response Sync', 'Resilient Session Recovery']
    },
    {
      id: 'analytics',
      title: 'ANALYTICS',
      subtitle: 'Deep Diagnostics',
      description: 'Detailed performance insights, percentile derivations, and instant verified scorecard reports.',
      route: '/verify-scorecard',
      badge: 'DEEP DIAGNOSTICS',
      pills: ['Percentile Analytics', 'Public Scorecard Verification']
    }
  ];

  const capabilities = [
    [
      { tag: '01 // WORKSPACE', title: 'Standardized 4-Color CBT Runner', subtitle: 'Answered · Marked · Unvisited Palette', route: '/features' },
      { tag: '02 // COMPUTATION', title: 'Real-Time 3D Vector Physics', subtitle: 'Inclined Plane · Projectile · Gaussian Optics', route: '/features' },
    ],
    [
      { tag: '04 // PROCTORING', title: 'Human-Reviewed Signal Telemetry', subtitle: 'RMS dBFS · Replay Nonce · Zero Auto-Ban', route: '/security' },
    ],
    [
      { tag: '05 // HYBRID EXAMS', title: 'Mobile Subjective Paper Sync', subtitle: 'QR-Linked Handwritten Script Capture', route: '/how-it-works' },
    ],
    [
      { tag: '03 // VERIFICATION', title: 'Cryptographic QR Scorecard', subtitle: 'Instant Public Authenticity Lookup', route: '/verify-scorecard' },
      { tag: '06 // CAMPUS SCALE', title: 'Exam-Hall NAT Rate Shield', subtitle: 'Built for 500+ Concurrent Lab Logins', route: '/pricing' },
    ],
  ];

  return (
    <section id="features" className="py-20 relative overflow-hidden border-t border-white/[0.06]">
      
      <div className="aegis-editorial relative z-10 space-y-14">
        
        {/* Section Header */}
        <div className="text-left space-y-4 max-w-4xl">
          <div className="aegis-kicker">
            <Sparkles className="w-3.5 h-3.5 text-blue-400" />
            <span>Next-Gen Examination Architecture</span>
          </div>

          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-white uppercase font-sans max-w-3xl">
            Powering The Future of Examinations
          </h2>
          
          <p className="text-sm sm:text-base text-neutral-400 leading-relaxed font-normal">
            Architected for institutional excellence with structured exam delivery, intelligent evaluation tools, and verifiable result integrity.
          </p>
        </div>

        {/* Open capability sequence: each pillar and specific capability remains actionable. */}
        <div className="border-t border-white/12">
          {features.map((feat, index) => (
            <article
              key={feat.id}
              className="grid grid-cols-1 gap-5 border-b border-white/12 py-7 sm:py-8 lg:grid-cols-[4.5rem_minmax(0,1.1fr)_minmax(18rem,0.9fr)] lg:gap-8"
            >
              <div className="aegis-kicker pt-1">0{index + 1}</div>

              <div>
                <div className="mb-2 text-[10px] font-mono font-bold uppercase tracking-[0.18em] text-cyan-300">
                  {feat.badge}
                </div>
                <button
                  type="button"
                  onClick={() => navigate(feat.route)}
                  className="group inline-flex min-h-10 items-center gap-3 text-left text-xl font-bold tracking-tight text-white transition-colors hover:text-cyan-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-200 sm:text-2xl"
                  aria-label={`Explore ${feat.subtitle}`}
                >
                  {feat.title}
                  <ArrowRight className="h-4 w-4 shrink-0 text-cyan-300 transition-transform group-hover:translate-x-1" />
                </button>
                <div className="mt-1 text-[11px] font-mono uppercase tracking-wider text-neutral-400">
                  {feat.subtitle}
                </div>
                <p className="mt-4 max-w-2xl text-sm leading-relaxed text-neutral-300/90">
                  {feat.description}
                </p>
                <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2">
                  {feat.pills.map((pill) => (
                    <span key={pill} className="inline-flex items-center gap-2 text-xs text-neutral-300">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                      {pill}
                    </span>
                  ))}
                </div>
              </div>

              <div className="border-l border-white/10 pl-4 sm:pl-5">
                <div className="mb-2 text-[9px] font-mono font-bold uppercase tracking-[0.2em] text-slate-500">
                  Explore capability
                </div>
                {capabilities[index].map((item) => (
                  <button
                    key={item.title}
                    type="button"
                    onClick={() => navigate(item.route)}
                    className="group flex min-h-[52px] w-full items-center justify-between gap-4 border-b border-white/[0.07] py-2.5 text-left transition-colors hover:border-cyan-300/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200"
                  >
                    <span className="min-w-0">
                      <span className="block text-[9px] font-mono uppercase tracking-[0.16em] text-cyan-400/80">{item.tag}</span>
                      <span className="mt-0.5 block text-xs font-semibold text-slate-200 group-hover:text-white">{item.title}</span>
                      <span className="mt-0.5 block text-[10px] leading-relaxed text-slate-500">{item.subtitle}</span>
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-cyan-400 transition-transform group-hover:translate-x-1" />
                  </button>
                ))}
              </div>
            </article>
          ))}
        </div>

      </div>
    </section>
  );
};

export default FeaturesGrid;
