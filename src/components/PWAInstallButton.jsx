import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton = ({ fullWidth = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        aria-label="Install HRTA AEGIS App"
        className={`${fullWidth ? 'w-full justify-center' : ''} inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold text-cyan-200 bg-gradient-to-b from-cyan-500/20 to-blue-600/15 hover:from-cyan-400/30 hover:to-blue-500/25 border border-cyan-400/35 shadow-[0_2px_0_rgba(8,51,68,0.85),inset_0_1px_0_rgba(255,255,255,0.2)] active:translate-y-[1.5px] transition cursor-pointer whitespace-nowrap`}
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="Install HRTA AEGIS on iOS"
          className={`${fullWidth ? 'w-full justify-center' : ''} inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold text-cyan-200 bg-gradient-to-b from-cyan-500/20 to-blue-600/15 hover:from-cyan-400/30 hover:to-blue-500/25 border border-cyan-400/35 shadow-[0_2px_0_rgba(8,51,68,0.85),inset_0_1px_0_rgba(255,255,255,0.2)] active:translate-y-[1.5px] transition cursor-pointer whitespace-nowrap`}
        >
          <Smartphone className="w-3.5 h-3.5 shrink-0" />
          <span>Install App</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
            <div className="w-full max-w-sm rounded-2xl bg-[#11141B] border border-white/15 p-6 shadow-2xl text-left">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-bold text-white">Install on iPhone / iPad</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close Install Guide"
                  className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                1. Tap the <strong className="text-white">Share</strong> icon in the Safari toolbar.<br />
                2. Scroll down and select <strong className="text-cyan-300">Add to Home Screen</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full min-h-[40px] rounded-full bg-white text-black text-xs font-bold hover:bg-neutral-200 transition cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export default PWAInstallButton;
