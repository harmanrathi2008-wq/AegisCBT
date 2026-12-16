import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Sparkles, CheckCircle2 } from 'lucide-react';

const PreFooterCTA = () => {
  const navigate = useNavigate();

  return (
    <section className="py-20 relative overflow-hidden">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
        
        {/* Smoked Glass Container with Permanent Aurora Rim */}
        <div className="aurora-border-card-active relative rounded-3xl p-8 sm:p-14 lg:p-16 text-center overflow-hidden">
          
          {/* Subtle Internal Sapphire Ambient Glow */}
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[560px] h-[300px] bg-gradient-to-r from-blue-600/20 via-indigo-500/15 to-transparent rounded-full blur-[110px] pointer-events-none" />

          {/* Badge */}
          <div className="inline-flex items-center space-x-2 px-4 py-1.5 rounded-full bg-white/5 border border-white/10 text-neutral-300 text-xs font-mono font-medium tracking-[0.2em] uppercase mb-6">
            <Sparkles className="w-3.5 h-3.5 text-blue-400" />
            <span>Enterprise Testing Infrastructure • 2026–27</span>
          </div>

          {/* Heading */}
          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black text-white tracking-tight uppercase max-w-3xl mx-auto leading-tight mb-6 font-sans">
            Ready to Experience The Next Evolution in Examinations?
          </h2>

          {/* Description */}
          <p className="text-sm sm:text-base text-neutral-400 max-w-2xl mx-auto mb-10 leading-relaxed font-normal">
            Whether you are an institution conducting structured assessments or a candidate preparing for competitive and professional examinations—HRTA delivers dependable delivery, continuous auto-save, and verifiable scorecards.
          </p>

          {/* Action Buttons Row */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4 max-w-xl mx-auto mb-10">
            <button
              onClick={() => navigate('/login')}
              className="apple-pill-btn w-full sm:w-auto px-8 py-3.5 text-sm cursor-pointer"
            >
              <span>Enter Examination Portal</span>
              <ArrowRight className="w-4 h-4 ml-1" />
            </button>

            <button
              onClick={() => navigate('/pricing')}
              className="apple-pill-btn-outline w-full sm:w-auto px-6 py-3.5 text-sm cursor-pointer hover:bg-white hover:text-black"
            >
              <span>View Batch Pricing</span>
            </button>
          </div>

          {/* Quick Institutional Assurance Badges */}
          <div className="pt-6 border-t border-white/5 flex flex-wrap items-center justify-center gap-6 sm:gap-8 text-xs text-neutral-400 font-medium">
            <div className="flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Free Candidate Study Timer</span>
            </div>
            <div className="flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 text-blue-400 shrink-0" />
              <span>Public Scorecard Verification</span>
            </div>
            <div className="flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 text-white shrink-0" />
              <span>Resilient Auto-Save Sync</span>
            </div>
          </div>

        </div>

      </div>
    </section>
  );
};

export default PreFooterCTA;
