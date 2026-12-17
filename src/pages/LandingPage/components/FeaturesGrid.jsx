import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles, ArrowRight, CheckCircle2 } from 'lucide-react';
import { AegisSnapshotTrail3D } from '../../../components/ui/Tactile3D';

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

  return (
    <section id="features" className="py-20 relative overflow-hidden border-t border-white/[0.06]">
      
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10 space-y-14">
        
        {/* Section Header */}
        <div className="text-center space-y-4 max-w-3xl mx-auto">
          <div className="inline-flex items-center gap-2 bg-white/5 border border-white/10 backdrop-blur-xl px-4 py-1.5 rounded-full text-neutral-300 text-xs font-mono font-medium tracking-[0.2em] uppercase">
            <Sparkles className="w-3.5 h-3.5 text-blue-400" />
            <span>Next-Gen Examination Architecture</span>
          </div>

          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-white uppercase font-sans">
            Powering The Future of Examinations
          </h2>
          
          <p className="text-sm sm:text-base text-neutral-400 leading-relaxed font-normal">
            Architected for institutional excellence with structured exam delivery, intelligent evaluation tools, and verifiable result integrity.
          </p>
        </div>

        {/* Interactive Cursor Photo / Snapshot Trail Studio */}
        <AegisSnapshotTrail3D onExploreRoute={(route) => navigate(route)} />

        {/* 4 Feature Cards Grid with Aurora Hover Engine */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {features.map((feat) => {
            return (
              <button
                key={feat.id}
                type="button"
                onClick={() => navigate(feat.route)}
                className="aurora-border-card w-full p-7 text-left cursor-pointer group flex flex-col justify-between"
                aria-label={`Explore ${feat.subtitle}`}
              >
                <div>
                  {/* Clean Header Kicker & Prism Accent */}
                  <div className="flex items-center justify-between mb-5">
                    <span className="text-[11px] font-mono font-bold tracking-[0.18em] uppercase text-cyan-300">
                      {feat.badge}
                    </span>
                    <span className="h-[2px] w-8 rounded-full bg-gradient-to-r from-blue-500 via-cyan-400 to-emerald-400 opacity-80 group-hover:w-12 transition-all duration-300" />
                  </div>

                  {/* Title & Subtitle */}
                  <div className="mb-3">
                    <h3 className="text-lg font-bold tracking-tight text-white uppercase group-hover:text-white transition-colors">
                      {feat.title}
                    </h3>
                    <div className="text-[11px] font-mono font-medium text-neutral-300/80 uppercase tracking-wider mt-0.5">
                      {feat.subtitle}
                    </div>
                  </div>

                  {/* Description */}
                  <p className="text-xs sm:text-[13px] text-neutral-300/90 leading-relaxed font-normal mb-5">
                    {feat.description}
                  </p>

                  {/* Feature Pills */}
                  <div className="space-y-1.5 mb-6">
                    {feat.pills.map((pill, idx) => (
                      <div key={idx} className="flex items-center space-x-2 text-[11px] text-neutral-300 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5 text-blue-400/80 shrink-0" />
                        <span>{pill}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Bottom Interactive Explore Button */}
                <div className="pt-4 border-t border-white/5">
                  <div className="flex items-center justify-between text-xs font-semibold text-neutral-300 group-hover:text-white transition-colors">
                    <span className="uppercase tracking-wider font-mono text-[11px]">Explore Specs</span>
                    <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1.5 transition-transform text-blue-400" />
                  </div>
                </div>

              </button>
            );
          })}
        </div>

      </div>
    </section>
  );
};

export default FeaturesGrid;
