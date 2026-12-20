import React from 'react';
import { useDynamicTabFavicon } from '../lib/faviconManager';

/**
 * Lightweight route and startup loading state. It deliberately communicates a
 * loading phase without inventing a percentage or implying infrastructure health.
 */
const UniversalPreloader = ({ label = 'Preparing your secure workspace' }) => {
  useDynamicTabFavicon(true);

  return (
    <main
      id="hrta-universal-preloader"
      className="aegis-preloader"
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      <div className="aegis-preloader__topline" aria-hidden="true">
        <span>HRTA / AEGIS</span>
        <span>SECURE ASSESSMENT PLATFORM</span>
      </div>

      <div className="aegis-preloader__stage">
        <div className="aegis-preloader__emblem" aria-hidden="true">
          <span className="aegis-preloader__orbit aegis-preloader__orbit--one" />
          <span className="aegis-preloader__orbit aegis-preloader__orbit--two" />
          <img src="/assets/brand/aegis-orbit-logo.png" alt="" />
        </div>
        <div className="aegis-preloader__copy">
          <p className="aegis-preloader__eyebrow">SIGNAL / 01</p>
          <h1>Preparing<br /><span>your workspace.</span></h1>
          <p className="aegis-preloader__label">{label}</p>
          <div className="aegis-preloader__track" aria-hidden="true"><span /></div>
        </div>
      </div>

      <p className="aegis-preloader__foot" aria-hidden="true">
        <span>Identity protected</span>
        <span>Content loading securely</span>
      </p>

      <style>{`
        .aegis-preloader {
          --preload-ink: #f4f8ff;
          position: fixed; inset: 0; z-index: 99999; display: grid;
          grid-template-rows: auto 1fr auto; gap: 2rem; overflow: hidden;
          padding: clamp(1.25rem, 4vw, 3.5rem);
          color: var(--preload-ink); background: #05070b;
          font-family: "Plus Jakarta Sans", Inter, system-ui, sans-serif;
        }
        .aegis-preloader::before {
          content: ""; position: absolute; inset: 0; pointer-events: none;
          background: radial-gradient(ellipse at 74% 50%, rgba(0,207,255,.11), transparent 35%),
            radial-gradient(ellipse at 80% 52%, rgba(0,214,160,.06), transparent 56%);
        }
        .aegis-preloader__topline, .aegis-preloader__foot {
          position: relative; display: flex; justify-content: space-between; gap: 1rem;
          margin: 0; color: #93a3b8; font: 600 .65rem/1.4 ui-monospace, SFMono-Regular, Menlo, monospace;
          letter-spacing: .14em; text-transform: uppercase;
        }
        .aegis-preloader__stage {
          position: relative; width: min(100%, 76rem); margin: auto; display: grid;
          grid-template-columns: minmax(12rem, .85fr) minmax(18rem, 1.15fr); align-items: center;
          gap: clamp(2rem, 8vw, 9rem);
        }
        .aegis-preloader__emblem {
          position: relative; display: grid; place-items: center; width: min(100%, 28rem);
          aspect-ratio: 1; justify-self: center;
        }
        .aegis-preloader__emblem::before {
          content: ""; position: absolute; inset: 13%; border: 1px solid rgba(0,207,255,.18);
          clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%);
        }
        .aegis-preloader__emblem img { width: 43%; height: 43%; object-fit: contain; position: relative; z-index: 1; filter: drop-shadow(0 0 25px rgba(0,207,255,.28)); }
        .aegis-preloader__orbit { position: absolute; width: 82%; height: 26%; border: 1px solid rgba(0,207,255,.44); border-radius: 50%; transform: rotate(-25deg); }
        .aegis-preloader__orbit--two { width: 95%; height: 31%; transform: rotate(24deg); border-color: rgba(0,214,160,.35); }
        .aegis-preloader__copy { max-width: 36rem; }
        .aegis-preloader__eyebrow { margin: 0 0 1.15rem; color: #00cfff; font: 700 .72rem/1.2 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .2em; }
        .aegis-preloader__copy h1 { margin: 0; font-size: clamp(2.5rem, 7vw, 6rem); font-weight: 680; line-height: .94; letter-spacing: -.075em; }
        .aegis-preloader__copy h1 span { color: #a9b7ca; }
        .aegis-preloader__label { margin: 1.6rem 0 1rem; color: #93a3b8; font-size: .84rem; }
        .aegis-preloader__track { height: 1px; width: min(100%, 24rem); overflow: hidden; background: #1b2737; }
        .aegis-preloader__track span { display: block; width: 36%; height: 100%; background: linear-gradient(90deg, #174bff, #00cfff, #00d6a0); transform: translateX(-110%); animation: aegis-preloader-scan 1.7s cubic-bezier(.2,.8,.2,1) infinite; }
        .aegis-preloader__foot { color: #68778b; }
        @keyframes aegis-preloader-scan { to { transform: translateX(310%); } }
        @media (max-width: 650px) {
          .aegis-preloader__stage { grid-template-columns: 1fr; gap: .5rem; }
          .aegis-preloader__emblem { width: min(58vw, 15rem); }
          .aegis-preloader__copy { justify-self: center; width: min(100%, 30rem); }
          .aegis-preloader__copy h1 { font-size: clamp(2.4rem, 12vw, 4.2rem); }
        }
        @media (prefers-reduced-motion: reduce) {
          .aegis-preloader__track span { animation: none; width: 100%; transform: none; opacity: .55; }
        }
      `}</style>
    </main>
  );
};

export default UniversalPreloader;
