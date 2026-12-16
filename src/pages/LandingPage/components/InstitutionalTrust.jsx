import React from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  ShieldCheck, 
  ArrowRight,
  CheckCircle2
} from 'lucide-react';

const InstitutionalTrust = () => {
  const navigate = useNavigate();

  const pillars = [
    {
      id: 'lockdown',
      title: 'Distraction-Free Assessment Workspace',
      tagline: 'Focused Testing Environment',
      description: 'Delivers a calm, standardized assessment workspace engineered to help every candidate focus completely on their examination.',
      badge: 'FOCUSED ENVIRONMENT',
      bullets: [
        'Distraction-free testing interface',
        'Consistent institutional standards',
        'Smooth, responsive exam delivery'
      ]
    },
    {
      id: 'proctoring',
      title: 'Equitable Integrity & Human Oversight',
      tagline: 'Fairness First, Responsible Review',
      description: 'Authorized institutional invigilators oversee active examination cycles to safeguard fairness and uphold equitable academic standards.',
      badge: 'FAIRNESS ASSURANCE',
      bullets: [
        'Authorized invigilation oversight',
        'Fair institutional review standards',
        'Candidate-first academic integrity'
      ]
    },
    {
      id: 'vault',
      title: 'Confidential Assessment Delivery',
      tagline: 'Scheduled Institutional Access',
      description: 'Examination papers are managed under strict institutional governance and released exclusively during authorized testing schedules.',
      badge: 'PROTECTED DELIVERY',
      bullets: [
        'Scheduled exam window release',
        'Confidential evaluation workflows',
        'Publicly verifiable digital scorecards'
      ]
    }
  ];

  return (
    <section id="institutional-trust" className="py-20 relative overflow-hidden border-t border-white/[0.06]">
      
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10 space-y-14">
        
        {/* Section Header */}
        <div className="text-center space-y-4 max-w-3xl mx-auto">
          <div className="inline-flex items-center gap-2 bg-white/5 border border-white/10 backdrop-blur-md px-4 py-1.5 rounded-full text-neutral-300 text-xs font-mono font-medium tracking-[0.2em] uppercase">
            <ShieldCheck className="w-3.5 h-3.5 text-blue-400" />
            <span>National Integrity Architecture</span>
          </div>

          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-white uppercase font-sans">
            Trusted For High-Stakes Examinations
          </h2>

          <p className="text-sm sm:text-base text-neutral-400 leading-relaxed font-normal">
            Designed to preserve examination fairness while offering students an intuitive, stress-free testing experience.
          </p>
        </div>

        {/* 3 Pillars Grid with Aurora Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          {pillars.map((pillar) => {
            return (
              <div
                key={pillar.id}
                className="aurora-border-card group p-7 sm:p-8 flex flex-col justify-between"
              >
                <div>
                  {/* Clean Header Kicker & Prism Hairline */}
                  <div className="flex items-center justify-between mb-6">
                    <span className="text-[11px] font-bold text-cyan-300 uppercase tracking-[0.18em] font-mono">
                      {pillar.badge}
                    </span>
                    <span className="h-[2px] w-10 rounded-full bg-gradient-to-r from-blue-500 via-cyan-400 to-emerald-400 opacity-80 group-hover:w-14 transition-all duration-300" />
                  </div>

                  {/* Title & Tagline */}
                  <h3 className="text-xl font-bold text-white mb-1">
                    {pillar.title}
                  </h3>
                  <div className="text-xs font-medium text-neutral-300/80 mb-3 font-mono">
                    {pillar.tagline}
                  </div>

                  {/* Description */}
                  <p className="text-xs sm:text-[13px] text-neutral-300/90 leading-relaxed font-normal mb-6">
                    {pillar.description}
                  </p>

                  {/* Bullets */}
                  <div className="space-y-2.5 pt-4 border-t border-white/5">
                    {pillar.bullets.map((bullet, idx) => (
                      <div key={idx} className="flex items-start space-x-2 text-xs text-neutral-300 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5 text-blue-400 shrink-0 mt-0.5" />
                        <span>{bullet}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Bottom Interactive Link */}
                <div className="pt-6 mt-6 border-t border-white/5">
                  <button
                    onClick={() => navigate('/security')}
                    className="text-xs font-semibold text-neutral-300 hover:text-white transition-colors flex items-center space-x-1.5 cursor-pointer group/btn"
                  >
                    <span>Read Integrity Standards</span>
                    <ArrowRight className="w-3.5 h-3.5 group-hover/btn:translate-x-1 transition-transform text-blue-400" />
                  </button>
                </div>

              </div>
            );
          })}
        </div>

      </div>
    </section>
  );
};

export default InstitutionalTrust;
