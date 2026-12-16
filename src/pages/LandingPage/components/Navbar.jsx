import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  ArrowRight,
  Menu,
  X,
  ChevronDown,
  Clock,
  CheckCircle2,
  Building2,
  GraduationCap,
  Headphones
} from 'lucide-react';
import { PWAInstallButton } from '../../../components/PWAInstallButton';
import { useBranding } from '../../../lib/branding';

const Navbar = () => {
  const branding = useBranding();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [moreDropdownOpen, setMoreDropdownOpen] = useState(false);
  const dropdownRef = useRef(null);

  const currentPath = location.pathname;

  // Primary curated desktop navigation links (clean 5-item bar to prevent crowding)
  const primaryLinks = [
    { label: 'Features', path: '/features' },
    { label: 'How It Works', path: '/how-it-works' },
    { label: 'Security', path: '/security' },
    { label: 'Pricing', path: '/pricing' },
    {
      label: 'Scorecard',
      path: '/verify-scorecard',
      icon: CheckCircle2
    }
  ];

  // Secondary institutional & candidate tool links in the "More" dropdown
  const institutionalLinks = [
    {
      title: 'Study Timer',
      desc: 'Free Pomodoro & exam sprint focus timer',
      path: '/timer',
      icon: Clock
    },
    {
      title: 'Candidate Admissions',
      desc: 'Apply for examination registration & enrollment',
      path: '/apply',
      icon: GraduationCap
    },
    {
      title: 'About HRTA',
      desc: 'Institutional governance, standards & mission',
      path: '/about',
      icon: Building2
    },
    {
      title: 'Contact Support',
      desc: '24/7 technical helpline and examination queries',
      path: '/contact',
      icon: Headphones
    }
  ];

  const isInstitutionalActive = institutionalLinks.some(item => currentPath === item.path);

  // Close dropdown when clicking outside or pressing Escape
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setMoreDropdownOpen(false);
      }
    };
    const handleEscape = (e) => {
      if (e.key === 'Escape') {
        setMoreDropdownOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  const handleNavClick = (path) => {
    setMobileMenuOpen(false);
    setMoreDropdownOpen(false);
    navigate(path);
  };

  return (
    <header className="sticky top-3 sm:top-5 z-50 w-full px-3 sm:px-6 flex justify-center pointer-events-none">
      <nav 
        aria-label="Primary Navigation"
        className={`pointer-events-auto w-full max-w-6xl ${mobileMenuOpen ? 'rounded-3xl' : 'rounded-full'} bg-[#141518]/95 backdrop-blur-2xl border border-white/[0.1] shadow-[0_20px_50px_rgba(0,0,0,0.75)] px-3 sm:px-5 py-2.5 transition-all duration-300`}
        style={{
          boxShadow: '0 20px 50px rgba(0, 0, 0, 0.75), 0 0 0 1px rgba(255, 255, 255, 0.06)'
        }}
      >
        <div className="flex items-center justify-between gap-2 sm:gap-4">
          
          {/* ================================================================= */}
          {/* 1. OFFICIAL BRAND IDENTITY (HRTA CIRCULAR LOGO)                   */}
          {/* ================================================================= */}
          <button
            type="button"
            onClick={() => navigate('/')}
            aria-label={`${branding.name} Home`}
            className="flex items-center space-x-2.5 sm:space-x-3 cursor-pointer group shrink-0 pl-1 text-left"
          >
            <div className="relative flex items-center justify-center">
              <div className="absolute inset-0 rounded-full bg-gradient-to-tr from-blue-500/30 via-cyan-400/25 to-emerald-400/25 blur-md group-hover:opacity-100 transition-all duration-300" />
              <img
                src={branding.logoUrl || '/assets/brand/aegis-emblem.png'}
                alt={`${branding.name} Logo`}
                className="relative h-9 w-9 sm:h-10 sm:w-10 object-cover bg-black rounded-full border border-cyan-400/30 shadow-[0_0_16px_rgba(6,182,212,0.25)] group-hover:scale-105 transition-transform duration-300"
              />
            </div>
            <div>
              <div className="flex items-center space-x-1.5">
                <span className="font-extrabold text-lg sm:text-xl tracking-tight text-white font-sans">
                  {branding.shortName || 'HRTA'}
                </span>
              </div>
              <p className="hidden md:block text-[8px] text-neutral-400 font-semibold tracking-[0.2em] uppercase">
                {branding.name || 'HRTA AEGIS'}
              </p>
            </div>
          </button>

          {/* ================================================================= */}
          {/* 2. CENTER NAVIGATION PILL DOCK (Tactile 3D Recessed Track)      */}
          {/* ================================================================= */}
          <div className="hidden lg:flex items-center gap-1 xl:gap-1.5 p-1.5 rounded-full bg-[#070A11]/90 border border-white/[0.09] shadow-[inset_0_2px_6px_rgba(0,0,0,0.85),0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl min-w-0">
            {primaryLinks.map((item) => {
              const isActive = currentPath === item.path;
              const Icon = item.icon;
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => handleNavClick(item.path)}
                  className={`relative flex items-center gap-1.5 px-3.5 xl:px-4 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-all duration-200 cursor-pointer ${
                    isActive
                      ? 'bg-gradient-to-b from-white/20 to-white/10 text-white font-semibold border border-cyan-300/35 shadow-[0_2px_0_rgba(8,51,68,0.8),0_0_16px_rgba(34,211,238,0.2),inset_0_1px_0_rgba(255,255,255,0.3)] -translate-y-[0.5px]'
                      : 'text-neutral-300 hover:text-white hover:bg-white/[0.06]'
                  }`}
                >
                  {Icon && <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-cyan-300' : 'text-neutral-400'}`} />}
                  <span>{item.label}</span>
                </button>
              );
            })}

            {/* Institutional / More Dropdown */}
            <div className="relative" ref={dropdownRef}>
              <button
                type="button"
                aria-expanded={moreDropdownOpen}
                aria-haspopup="menu"
                onClick={() => setMoreDropdownOpen(!moreDropdownOpen)}
                className={`flex items-center gap-1 px-3.5 xl:px-4 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-all duration-200 cursor-pointer ${
                  isInstitutionalActive
                    ? 'bg-white/15 text-white font-semibold border border-white/20'
                    : 'text-neutral-300 hover:text-white hover:bg-white/5'
                }`}
              >
                <span>More</span>
                <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${moreDropdownOpen ? 'rotate-180 text-white' : 'text-neutral-400'}`} />
              </button>

              {/* Dropdown Menu Modal */}
              {moreDropdownOpen && (
                <div role="menu" className="absolute top-full right-0 mt-3 w-72 rounded-2xl bg-[#141518]/95 border border-white/10 shadow-[0_20px_50px_rgba(0,0,0,0.85)] backdrop-blur-2xl p-2 z-50 animate-in fade-in zoom-in-95 duration-150">
                  <div className="px-3 py-1.5 text-[9px] font-bold text-neutral-500 uppercase tracking-widest border-b border-white/5 mb-1">
                    Resources &amp; Directorate
                  </div>
                  {institutionalLinks.map((subItem) => {
                    const isSubActive = currentPath === subItem.path;
                    const SubIcon = subItem.icon;
                    return (
                      <button
                        key={subItem.path}
                        type="button"
                        onClick={() => handleNavClick(subItem.path)}
                        className={`w-full flex items-start gap-3 p-2.5 rounded-xl text-left transition-colors cursor-pointer ${
                          isSubActive
                            ? 'bg-white/10 text-white border border-white/15'
                            : 'hover:bg-white/5 text-neutral-300 hover:text-white'
                        }`}
                      >
                        <div className={`p-2 rounded-lg shrink-0 mt-0.5 ${
                          isSubActive ? 'bg-white/20 text-white' : 'bg-neutral-900 text-neutral-400'
                        }`}>
                          <SubIcon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold leading-tight">{subItem.title}</div>
                          <div className="text-[10px] text-neutral-500 leading-tight mt-0.5 truncate">{subItem.desc}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* ================================================================= */}
          {/* 3. RIGHT CALL-TO-ACTION (APPLE CRISP WHITE PILL + PWA INSTALL)    */}
          {/* ================================================================= */}
          <div className="flex items-center space-x-2 sm:space-x-2.5 shrink-0">
            <div className="hidden sm:inline-flex">
              <PWAInstallButton />
            </div>

            <button
              type="button"
              onClick={() => navigate('/apply')}
              className="hidden xl:inline-flex px-3.5 py-2 rounded-full text-xs font-semibold text-neutral-300 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 transition cursor-pointer"
            >
              Apply
            </button>

            {/* Tactile 3D Crisp White 'Enter Portal' Pill */}
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="px-4 sm:px-5 py-2 sm:py-2.5 rounded-full text-xs font-bold text-black bg-gradient-to-b from-white to-slate-200 hover:to-slate-100 border border-white/90 transition-all flex items-center space-x-1.5 group cursor-pointer shadow-[0_3px_0_#94a3b8,0_10px_24px_rgba(34,211,238,0.22),inset_0_1px_0_#ffffff] hover:-translate-y-0.5 active:translate-y-0.5 active:shadow-[0_1px_0_#94a3b8] whitespace-nowrap"
            >
              <span>Enter Portal</span>
              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
            </button>

            {/* Mobile Hamburger Button */}
            <div className="lg:hidden flex items-center">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                className="p-2 rounded-full bg-white/5 border border-white/10 text-neutral-300 hover:text-white transition"
                aria-label="Toggle Navigation Menu"
              >
                {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>
            </div>
          </div>
        </div>

        {/* =================================================================== */}
        {/* 4. MOBILE DRAWER NAVIGATION MENU                                    */}
        {/* =================================================================== */}
        {mobileMenuOpen && (
          <div className="lg:hidden mt-3 pt-3 border-t border-white/10 space-y-4 text-sm animate-in fade-in duration-200">
            
            <div className="space-y-1">
              <div className="text-[9px] font-bold text-neutral-500 uppercase tracking-widest px-3 py-1">
                Examination Platform
              </div>
              {primaryLinks.map((item) => {
                const isActive = currentPath === item.path;
                const Icon = item.icon;
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => handleNavClick(item.path)}
                    className={`flex items-center justify-between w-full px-3 py-2 rounded-xl text-left font-medium transition-all ${
                      isActive ? 'bg-white/10 text-white border border-white/15' : 'text-neutral-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      {Icon && <Icon className="w-4 h-4 text-white" />}
                      <span>{item.label}</span>
                    </div>
                    {item.badge && (
                      <span className="text-[8px] font-mono font-bold px-1.5 py-0.2 rounded-full bg-emerald-500/20 text-emerald-400">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="space-y-1 pt-2 border-t border-white/5">
              <div className="text-[9px] font-bold text-neutral-500 uppercase tracking-widest px-3 py-1">
                Institution & Support
              </div>
              {institutionalLinks.map((item) => {
                const isActive = currentPath === item.path;
                const Icon = item.icon;
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => handleNavClick(item.path)}
                    className={`flex items-center gap-2.5 w-full px-3 py-2 rounded-xl text-left font-medium transition-all ${
                      isActive ? 'bg-white/10 text-white border border-white/15' : 'text-neutral-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <Icon className="w-4 h-4 text-neutral-400" />
                    <span>{item.title}</span>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-white/10 space-y-2.5">
              <PWAInstallButton fullWidth />
              <button
                type="button"
                onClick={() => { setMobileMenuOpen(false); navigate('/login'); }}
                className="w-full py-2.5 rounded-full text-center text-xs font-bold text-black bg-white hover:bg-neutral-200 flex items-center justify-center space-x-2"
              >
                <span>Enter Portal</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </nav>
    </header>
  );
};

export default Navbar;
