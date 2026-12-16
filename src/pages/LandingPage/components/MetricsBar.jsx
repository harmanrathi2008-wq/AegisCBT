import React from 'react';

const MetricsBar = () => {
  const pillars = [
    {
      id: 'delivery',
      code: '01',
      title: 'Standardized Delivery',
      detail: 'Consistent exam layouts across desktop & campus labs',
    },
    {
      id: 'sync',
      code: '02',
      title: 'Continuous Sync',
      detail: 'Automatic progress preservation across every question',
    },
    {
      id: 'audit',
      code: '03',
      title: 'Verified Records',
      detail: 'Integrity-protected session & response archives',
    },
    {
      id: 'scorecards',
      code: '04',
      title: 'Verified Scorecards',
      detail: 'Instant QR & credential result validation',
    },
    {
      id: 'workspace',
      code: '05',
      title: 'Focused Workspace',
      detail: 'Distraction-free assessment interface & timers',
    }
  ];

  return (
    <div className="py-8 relative z-10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="aurora-border-card rounded-3xl p-6 sm:p-8 shadow-[0_20px_50px_rgba(0,0,0,0.65)] relative overflow-hidden">
          <div className="flex items-center justify-between mb-6 pb-4 border-b border-white/[0.08]">
            <div className="flex items-center gap-2">
              <span className="h-1.5 w-6 rounded-full bg-gradient-to-r from-blue-500 via-cyan-400 to-emerald-400" />
              <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-cyan-300">
                PLATFORM ARCHITECTURE CAPABILITIES
              </span>
            </div>

            <span className="text-[10px] font-mono font-semibold text-slate-400 uppercase tracking-widest hidden sm:inline">
              INSTITUTIONAL EXAMINATION STANDARDS
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 sm:gap-5">
            {pillars.map((item) => (
              <div
                key={item.id}
                className="group relative flex flex-col justify-between space-y-2.5 p-4 rounded-2xl bg-gradient-to-b from-[#0f1522]/90 to-[#060910]/95 border border-white/[0.1] hover:border-cyan-400/45 shadow-[0_8px_20px_-10px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.12)] hover:-translate-y-1 transition-all duration-200"
              >
                <div className="flex items-center justify-between">
                  <span className="px-2 py-0.5 rounded-md bg-cyan-500/10 border border-cyan-400/25 text-[10px] font-mono font-bold tracking-widest text-cyan-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.15)]">
                    {item.code}
                  </span>
                  <span className="h-[2px] w-6 rounded-full bg-gradient-to-r from-blue-500 via-cyan-400 to-emerald-400 opacity-75 group-hover:w-10 group-hover:opacity-100 transition-all duration-300" />
                </div>
                <div>
                  <div className="text-sm font-bold text-white tracking-tight">
                    {item.title}
                  </div>
                  <div className="text-[11px] text-slate-400 leading-relaxed mt-1">
                    {item.detail}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default MetricsBar;
