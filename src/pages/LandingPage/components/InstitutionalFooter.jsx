import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { 
  ShieldCheck, 
  Clock, 
  CheckCircle2, 
  ExternalLink, 
  ChevronRight, 
  Headphones, 
  Lock, 
  FileText, 
  Sparkles,
  Award
} from 'lucide-react';

const InstitutionalFooter = () => {
  const navigate = useNavigate();
  const location = useLocation();

  // Live updating Indian Standard Time (IST) Clock
  const [istTime, setIstTime] = useState('');

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const options = {
        timeZone: 'Asia/Kolkata',
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      };
      setIstTime(new Intl.DateTimeFormat('en-GB', options).format(now) + ' IST');
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  return (
    <footer className="bg-[#0B0C0F]/95 border-t border-white/[0.08] relative z-10 text-neutral-400">
      
      {/* Top Hairline Prism Glow Accent */}
      <div className="h-[1.5px] w-full bg-gradient-to-r from-blue-500/60 via-cyan-400/70 to-emerald-400/60" />

      {/* Main Footer Container */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-16 pb-12">
        
        {/* Top Header Bar: Identity & System Telemetry Status */}
        <div className="pb-10 mb-10 border-b border-white/5 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          
          {/* Identity & Official Emblem */}
          <div className="flex items-center space-x-3.5 cursor-pointer" onClick={() => navigate('/')}>
            <div className="relative">
              <div className="absolute -inset-1 bg-gradient-to-tr from-blue-500/25 via-cyan-400/25 to-emerald-400/20 rounded-full blur-sm" />
              <img 
                src="/assets/brand/aegis-emblem.png" 
                alt="HRTA Aegis" 
                className="relative h-11 w-11 rounded-full bg-black border border-cyan-400/30 object-cover shadow-lg"
              />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span className="text-xl font-extrabold tracking-tight text-white font-sans">HRTA</span>
                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-cyan-500/10 border border-cyan-400/25 text-cyan-300">
                  ASSESSMENT PLATFORM
                </span>
              </div>
              <p className="text-[10px] font-semibold text-neutral-500 tracking-[0.2em] uppercase font-mono">
                HRTA AEGIS
              </p>
            </div>
          </div>

          {/* Clock & Institutional Support */}
          <div className="flex flex-wrap items-center gap-3">
            {/* Live IST Clock */}
            <div className="min-h-[44px] px-4 py-2 rounded-full bg-[#141518] border border-white/[0.08] text-xs font-mono font-medium text-slate-300 flex items-center space-x-2">
              <Clock className="w-3.5 h-3.5 text-blue-400" />
              <span className="tabular-nums">{istTime || 'IST Clock Syncing'}</span>
            </div>

            {/* Support Desk */}
            <button
              onClick={() => navigate('/contact')}
              className="min-h-[44px] px-4 py-2 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-xs font-mono font-medium text-white transition-colors flex items-center space-x-1.5 cursor-pointer"
            >
              <Headphones className="w-3.5 h-3.5 text-emerald-400" />
              <span>SUPPORT DESK</span>
            </button>
          </div>

        </div>

        {/* 4 Structured Multi-Columns */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 lg:gap-10 pb-12 border-b border-white/5 text-xs">
          
          {/* COLUMN 1: Examination Solutions */}
          <div className="space-y-4">
            <h4 className="text-xs font-mono font-bold uppercase tracking-widest text-white flex items-center space-x-2">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
              <span>Examination Platform</span>
            </h4>
            <ul className="space-y-2.5">
              {[
                { label: 'Platform Overview', path: '/features' },
                { label: 'Examination Workflow', path: '/how-it-works' },
                { label: 'Trust & Security', path: '/security' },
                { label: 'Live System Status', path: '/system-status' }
              ].map((item, idx) => (
                <li key={idx}>
                  <button
                    onClick={() => navigate(item.path)}
                    className="hover:text-white transition-colors flex items-center space-x-1.5 group cursor-pointer text-left text-neutral-400"
                  >
                    <ChevronRight className="w-3 h-3 text-neutral-600 group-hover:text-white group-hover:translate-x-0.5 transition-all" />
                    <span>{item.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          {/* COLUMN 2: Candidate Focus Tools */}
          <div className="space-y-4">
            <h4 className="text-xs font-mono font-bold uppercase tracking-widest text-white flex items-center space-x-2">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              <span>Candidate Focus Tools</span>
            </h4>
            <ul className="space-y-2.5">
              {[
                { label: 'Precision Study Timer & Stopwatch', path: '/timer', badge: 'FREE' },
                { label: 'Scorecard Verification Portal', path: '/verify-scorecard', badge: 'AUTHENTIC' },
                { label: 'Candidate Admissions Form', path: '/apply' },
                { label: 'Candidate Unified Portal Login', path: '/login' },
                { label: 'Platform Features & Architecture', path: '/features' }
              ].map((item, idx) => (
                <li key={idx}>
                  <button
                    onClick={() => navigate(item.path)}
                    className="hover:text-white transition-colors flex items-center space-x-1.5 group cursor-pointer text-left text-neutral-400"
                  >
                    <ChevronRight className="w-3 h-3 text-neutral-600 group-hover:text-white group-hover:translate-x-0.5 transition-all" />
                    <span>{item.label}</span>
                    {item.badge && (
                      <span className="ml-1 text-[8px] font-mono font-bold px-1.5 py-0.2 rounded-full bg-white/10 border border-white/15 text-white">
                        {item.badge}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          {/* COLUMN 3: Institutional Governance & Pricing */}
          <div className="space-y-4">
            <h4 className="text-xs font-mono font-bold uppercase tracking-widest text-white flex items-center space-x-2">
              <span className="w-1.5 h-1.5 rounded-full bg-white" />
              <span>Institutions & Governance</span>
            </h4>
            <ul className="space-y-2.5">
              {[
                { label: 'About HRTA AEGIS', path: '/about' },
                { label: 'Batch Pricing & Grants', path: '/pricing' },
                { label: 'Support & Helpdesk', path: '/contact' }
              ].map((item, idx) => (
                <li key={idx}>
                  <button
                    onClick={() => navigate(item.path)}
                    className="hover:text-white transition-colors flex items-center space-x-1.5 group cursor-pointer text-left text-neutral-400"
                  >
                    <ChevronRight className="w-3 h-3 text-neutral-600 group-hover:text-white group-hover:translate-x-0.5 transition-all" />
                    <span>{item.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          {/* COLUMN 4: Legal & Statutory Framework */}
          <div className="space-y-4">
            <h4 className="text-xs font-mono font-bold uppercase tracking-widest text-white flex items-center space-x-2">
              <span className="w-1.5 h-1.5 rounded-full bg-neutral-400" />
              <span>Legal & Statutory</span>
            </h4>
            <ul className="space-y-2.5">
              {[
                { label: 'Privacy Policy', path: '/privacy' },
                { label: 'Terms of Use & Conduct Rules', path: '/terms' }
              ].map((item, idx) => (
                <li key={idx}>
                  <button
                    onClick={() => navigate(item.path)}
                    className="hover:text-white transition-colors flex items-center space-x-1.5 group cursor-pointer text-left text-neutral-400"
                  >
                    <ChevronRight className="w-3 h-3 text-neutral-600 group-hover:text-white group-hover:translate-x-0.5 transition-all" />
                    <span>{item.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

        </div>

        {/* BOTTOM BRAND AUTHORITY TICKER (EXACT MATCH TO DESIGN) */}
        <div className="py-8 flex flex-col items-center justify-center text-center space-y-3">
          <div className="flex items-center space-x-3 text-[11px] sm:text-xs font-mono tracking-[0.3em] text-neutral-500 uppercase">
            <span className="w-8 h-[1px] bg-neutral-800" />
            <span className="text-neutral-300 font-semibold">FAIR</span>
            <span>•</span>
            <span className="text-neutral-300 font-semibold">SECURE</span>
            <span>•</span>
            <span className="text-neutral-300 font-semibold">TRANSPARENT</span>
            <span>•</span>
            <span className="text-neutral-300 font-semibold">FUTURE READY</span>
            <span className="w-8 h-[1px] bg-neutral-800" />
          </div>
        </div>

        {/* Bottom Copyright & Protected Stream Bar */}
        <div className="pt-4 border-t border-white/5 flex flex-col md:flex-row items-center justify-between gap-4 text-[11px] text-neutral-500">
          <div className="flex flex-wrap items-center justify-center md:justify-start gap-2 text-center md:text-left">
            <span>&copy; {new Date().getFullYear()} Developed by Harman Rathi (HRTA AEGIS).</span>
            <span>Licensed under AGPL-3.0-or-later (Open Source) · Closed-Source Approval:</span>
            <a href="mailto:support@hrtacbt.in" className="text-cyan-300 hover:text-white underline underline-offset-2">
              support@hrtacbt.in
            </a>
            <span>· Use strictly at your own risk.</span>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-4 text-[10px] font-mono text-neutral-400">
            <span className="flex items-center space-x-1">
              <Lock className="w-3 h-3 text-emerald-400" />
              <span>INSTITUTIONAL STANDARD</span>
            </span>
            <span>•</span>
            <span className="flex items-center space-x-1">
              <ShieldCheck className="w-3 h-3 text-blue-400" />
              <span>VERIFIED RECORDS</span>
            </span>
            <span>•</span>
            <span className="flex items-center space-x-1">
              <Award className="w-3 h-3 text-white" />
              <span>OPEN ARCHITECTURE</span>
            </span>
          </div>
        </div>

      </div>
    </footer>
  );
};

export default InstitutionalFooter;
