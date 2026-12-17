import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { SUPPORT_EMAIL } from '../lib/api';
import '../styles/landing.css';

/**
 * HRTA Enterprise Security & Error Gate Component
 * 100% Coded Pixel-Matched Design System (Google/AWS-style minimal security gate)
 */
export default function HRTAErrorPage({
  status = 403,
  title,
  subtitle,
  message,
  requestId
}) {
  const navigate = useNavigate();

  // Generate a non-sensitive, random request tracking ID if not provided
  const generatedRequestId = useMemo(() => {
    if (requestId) return requestId;
    const randomHex = Math.random().toString(16).substring(2, 10).toUpperCase();
    return `HRTA-${randomHex}`;
  }, [requestId]);

  // Status configuration mapping
  const config = useMemo(() => {
    switch (status) {
      case 404:
        return {
          code: '404',
          headline: title || 'Page not found.',
          para1: message || 'The requested page could not be found or has been moved.',
          para2: "That's all we know."
        };
      case 405:
        return {
          code: '405',
          headline: title || 'Method not allowed.',
          para1: message || 'The HTTP method specified in the request is not permitted for this resource.',
          para2: "That's all we know."
        };
      case 429:
        return {
          code: '429',
          headline: title || 'Too many requests.',
          para1: message || 'You have made too many requests in a short time. Please wait a moment before trying again.',
          para2: "That's all we know."
        };
      case 500:
        return {
          code: '500',
          headline: title || 'Something went wrong.',
          para1: message || 'An internal server error occurred while processing your request.',
          para2: "That's all we know."
        };
      case 502:
      case 503:
        return {
          code: String(status),
          headline: title || 'Service unavailable.',
          para1: message || 'The HRTA server is temporarily undergoing maintenance or is overloaded.',
          para2: "That's all we know."
        };
      case 403:
      default:
        return {
          code: '403',
          headline: title || "That's an error.",
          para1: message || 'The requested resource is not available with your current permissions.',
          para2: subtitle || "That's all we know."
        };
    }
  }, [status, title, subtitle, message]);

  return (
    <div className="aegis-error-page min-h-screen w-full bg-[#080A0F] text-white font-sans flex flex-col justify-between relative overflow-hidden selection:bg-cyan-300 selection:text-[#080A0F]">
      
      {/* Prism Radial Atmospheric Glow */}
      <div className="aegis-ambient-glow" />
      <div className="absolute inset-0 pointer-events-none opacity-20 bg-[radial-gradient(#ffffff20_1px,transparent_1px)] [background-size:24px_24px]" />

      {/* TOP HEADER */}
      <header className="w-full max-w-7xl mx-auto px-6 sm:px-12 py-6 flex items-center justify-between relative z-10">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="flex items-center gap-3.5 cursor-pointer group transition-transform duration-200 hover:scale-[1.01] text-left"
          aria-label="Return to HRTA Aegis home"
        >
          <img
            src="/assets/brand/aegis-emblem.png"
            alt="HRTA Aegis"
            className="h-12 w-12 rounded-full object-contain p-0.5 bg-black border border-cyan-400/25 shadow-[0_0_20px_rgba(6,182,212,0.22)]"
          />
          <div className="flex flex-col">
            <span className="text-2xl font-black text-white tracking-tight leading-none group-hover:text-zinc-300 transition-colors">
              HRTA
            </span>
            <span className="text-[10px] font-bold text-zinc-400 tracking-wider uppercase mt-0.5">
              HRTA AEGIS
            </span>
          </div>
        </button>
      </header>

      {/* MAIN CONTENT CONTAINER */}
      <main className="w-full max-w-7xl mx-auto px-6 sm:px-12 py-8 flex-1 flex flex-col justify-center relative z-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-8 items-center">
          
          {/* LEFT SIDE: Status Code, Headlines, Copy, Action Button */}
          <div className="lg:col-span-6 space-y-6 text-left">
            <div>
              <h1 className="text-7xl sm:text-8xl font-black bg-gradient-to-r from-white via-zinc-200 to-zinc-400 bg-clip-text text-transparent tracking-tight leading-none">
                {config.code}
              </h1>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-white mt-2 tracking-tight">
                {config.headline}
              </h2>
              <div className="h-1 w-20 bg-gradient-to-r from-sky-400 via-emerald-400 to-white rounded-full my-4" />
            </div>

            <div className="space-y-3 text-zinc-300 font-medium text-sm sm:text-base leading-relaxed max-w-lg">
              <p>{config.para1}</p>
              <p className="text-zinc-500 font-semibold">{config.para2}</p>
            </div>

            <div className="pt-2 space-y-4">
              {/* Request ID Display */}
              <div className="text-xs font-mono text-zinc-500 font-semibold tracking-wide">
                Request ID: <span className="text-zinc-300 select-all">{generatedRequestId}</span>
              </div>

              {/* Action Button */}
              <div>
                <button
                  onClick={() => navigate('/')}
                  className="apple-pill-btn inline-flex items-center gap-2.5 px-6 py-3 font-bold text-sm cursor-pointer"
                >
                  <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                    <path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z" />
                  </svg>
                  <span>Go to Homepage</span>
                </button>
              </div>
            </div>
          </div>

          {/* RIGHT SIDE: Pure SVG 3D White & Blue Security Shield Vector */}
          <div className="lg:col-span-6 flex items-center justify-center relative">
            <div className="relative w-full max-w-md aspect-square flex items-center justify-center">
              
              {/* Subtle Emerald/Cyan Radial Glow */}
              <div className="absolute inset-0 bg-gradient-to-tr from-emerald-500/15 via-cyan-500/10 to-transparent rounded-full blur-3xl -z-10" />

              {/* Pure SVG Artwork matching mockup 100% */}
              <svg
                viewBox="0 0 500 500"
                className="w-full h-full drop-shadow-xl"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <defs>
                  {/* Subtle Background Circuit Ring */}
                  <linearGradient id="ringGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.3" />
                    <stop offset="100%" stopColor="#1e40af" stopOpacity="0.1" />
                  </linearGradient>

                  {/* Shield 3D Front Gradients */}
                  <linearGradient id="shieldBody" x1="120" y1="80" x2="380" y2="400">
                    <stop offset="0%" stopColor="#ffffff" />
                    <stop offset="70%" stopColor="#eff6ff" />
                    <stop offset="100%" stopColor="#dbeafe" />
                  </linearGradient>

                  <linearGradient id="shieldRim" x1="100" y1="60" x2="400" y2="420">
                    <stop offset="0%" stopColor="#93c5fd" />
                    <stop offset="50%" stopColor="#3b82f6" />
                    <stop offset="100%" stopColor="#1d4ed8" />
                  </linearGradient>

                  <linearGradient id="lockGradient" x1="210" y1="210" x2="290" y2="330">
                    <stop offset="0%" stopColor="#38bdf8" />
                    <stop offset="100%" stopColor="#1d4ed8" />
                  </linearGradient>

                  <filter id="shadow3D" x="-10%" y="-10%" width="130%" height="130%">
                    <feDropShadow dx="0" dy="18" stdDeviation="16" floodColor="#1e3a8a" floodOpacity="0.15" />
                  </filter>
                </defs>

                {/* Background Tech Circuit Orbits & Dots */}
                <circle cx="250" cy="250" r="190" stroke="url(#ringGrad)" strokeWidth="1.5" strokeDasharray="6 6" />
                <circle cx="250" cy="250" r="150" stroke="url(#ringGrad)" strokeWidth="1" strokeDasharray="3 9" />

                {/* Circuit Nodes */}
                <circle cx="90" cy="250" r="3" fill="#60a5fa" />
                <circle cx="410" cy="250" r="3" fill="#60a5fa" />
                <circle cx="250" cy="60" r="3" fill="#60a5fa" />
                <circle cx="250" cy="440" r="3" fill="#60a5fa" />

                {/* Tech Dots Grid */}
                <g fill="#93c5fd" opacity="0.6">
                  <circle cx="410" cy="260" r="2" />
                  <circle cx="420" cy="260" r="2" />
                  <circle cx="430" cy="260" r="2" />
                  <circle cx="410" cy="270" r="2" />
                  <circle cx="420" cy="270" r="2" />
                  <circle cx="430" cy="270" r="2" />

                  <circle cx="80" cy="310" r="2" />
                  <circle cx="90" cy="310" r="2" />
                  <circle cx="80" cy="320" r="2" />
                  <circle cx="90" cy="320" r="2" />
                </g>

                {/* Floating Geometric Elements (matching mockup +, x, △) */}
                <text x="420" y="160" fill="#93c5fd" fontSize="16" fontFamily="sans-serif">×</text>
                <text x="80" y="180" fill="#93c5fd" fontSize="14" fontFamily="sans-serif">+</text>
                <polygon points="425,305 432,315 418,315" fill="none" stroke="#93c5fd" strokeWidth="1.5" />

                {/* 3D SECURITY SHIELD BODY */}
                <g filter="url(#shadow3D)">
                  {/* Outer Rim 3D Layer */}
                  <path
                    d="M250 80 C320 80 370 100 370 100 C370 240 330 350 250 410 C170 350 130 240 130 100 C130 100 180 80 250 80 Z"
                    fill="url(#shieldRim)"
                  />
                  {/* Inner White Body Layer */}
                  <path
                    d="M250 96 C308 96 350 113 350 113 C350 232 315 330 250 385 C185 330 150 232 150 113 C150 113 192 96 250 96 Z"
                    fill="url(#shieldBody)"
                  />

                  {/* Shield Bevel Highlight Line */}
                  <path
                    d="M250 96 L250 385"
                    stroke="#ffffff"
                    strokeWidth="2"
                    opacity="0.6"
                  />
                </g>

                {/* CENTER LOCK ICON */}
                <g filter="url(#shadow3D)">
                  {/* Shackle */}
                  <path
                    d="M222 230 V205 C222 190 234 178 250 178 C266 178 278 190 278 205 V230"
                    stroke="url(#lockGradient)"
                    strokeWidth="11"
                    strokeLinecap="round"
                    fill="none"
                  />

                  {/* Body */}
                  <rect
                    x="208"
                    y="225"
                    width="84"
                    height="75"
                    rx="14"
                    fill="url(#lockGradient)"
                  />

                  {/* Keyhole */}
                  <circle cx="250" cy="255" r="7" fill="#ffffff" />
                  <polygon points="246,258 254,258 252,275 248,275" fill="#ffffff" />
                </g>
              </svg>

            </div>
          </div>

        </div>
      </main>

      {/* FOOTER BAR */}
      <footer className="w-full border-t border-white/10 bg-black/90 backdrop-blur-md py-6 relative z-10 text-zinc-400">
        <div className="max-w-7xl mx-auto px-6 sm:px-12 flex flex-col md:flex-row items-center justify-between gap-6">
          
          {/* Left: Brand Logo & Name */}
          <div className="flex items-center gap-3">
            <img
              src="/assets/brand/aegis-emblem.png"
              alt="HRTA Aegis"
              className="h-8 w-8 rounded-full object-contain p-0.5 bg-black border border-cyan-400/25"
            />
            <div className="flex flex-col text-left">
              <span className="font-extrabold text-white text-sm leading-none">HRTA</span>
              <span className="text-[9px] font-bold text-zinc-400 uppercase tracking-wider">HRTA AEGIS</span>
            </div>
          </div>

          {/* Center & Right Features Info */}
          <div className="flex flex-wrap items-center justify-center gap-8 text-xs font-semibold text-zinc-400">
            {/* Feature 1 */}
            <div className="flex items-center gap-2.5">
              <div className="p-1.5 rounded-lg bg-white/5 text-sky-400 border border-white/10">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                </svg>
              </div>
              <div className="text-left">
                <div className="font-bold text-white">Secure Examination Platform</div>
                <div className="text-[11px] text-zinc-400 font-normal">Zero-Trust Assessment Infrastructure</div>
              </div>
            </div>

            {/* Feature 2: Support Email */}
            <div className="flex items-center gap-2.5">
              <div className="p-1.5 rounded-lg bg-white/5 text-emerald-400 border border-white/10">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
                </svg>
              </div>
              <div className="text-left">
                <div className="font-bold text-white">Need help?</div>
                {SUPPORT_EMAIL ? (
                  <a href={`mailto:${SUPPORT_EMAIL}`} className="text-[11px] text-sky-400 hover:underline font-mono">
                    {SUPPORT_EMAIL}
                  </a>
                ) : (
                  <a href="/contact" className="text-[11px] text-sky-400 hover:underline font-mono">
                    Official Support Desk
                  </a>
                )}
              </div>
            </div>
          </div>

        </div>

        {/* Bottom Copyright Line */}
        <div className="max-w-7xl mx-auto px-6 sm:px-12 mt-4 pt-4 border-t border-white/10 text-center text-[11px] text-zinc-500 font-medium">
          © {new Date().getFullYear()} HRTA AEGIS. All rights reserved.
        </div>
      </footer>

    </div>
  );
}
