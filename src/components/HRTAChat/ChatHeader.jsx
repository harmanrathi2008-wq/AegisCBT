import React from 'react';
import { PanelLeft, ArrowLeft, Lock, ShieldAlert, Zap, Edit } from 'lucide-react';

export function PrismStarMark({ className = 'w-5 h-5', spinning = false }) {
  return (
    <svg
      className={`${className} ${spinning ? 'animate-spin' : ''}`}
      style={spinning ? { animationDuration: '4s' } : undefined}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="hrta-prism-star" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#4285F4" />
          <stop offset="45%" stopColor="#60A5FA" />
          <stop offset="75%" stopColor="#34D399" />
          <stop offset="100%" stopColor="#22D3EE" />
        </linearGradient>
      </defs>
      <path
        d="M12 2C12.35 7.1 16.9 11.65 22 12C16.9 12.35 12.35 16.9 12 22C11.65 16.9 7.1 12.35 2 12C7.1 11.65 11.65 7.1 12 2Z"
        fill="url(#hrta-prism-star)"
      />
    </svg>
  );
}

export default function ChatHeader({
  onToggleSidebar,
  sidebarOpen,
  quota,
  batchName,
  onExit,
  onNewChat,
  hasMessages
}) {
  const isDenied = Boolean(quota && (quota.accessGranted === false || quota.disabled));
  const isLocked = Boolean(quota && !isDenied && quota.isLocked);
  const remainingCount = quota
    ? Math.max(0, quota.remaining ?? Math.max(0, (quota.limit || 0) - (quota.used || 0)))
    : null;

  return (
    <header
      className={`aegis-ai-chat-header w-full sticky top-0 z-30 px-3 sm:px-6 h-14 flex items-center justify-between gap-4 shrink-0 transition-colors ${
        hasMessages
          ? 'bg-[#0C0D10]/80 backdrop-blur-xl border-b border-white/[0.05]'
          : 'bg-transparent border-b border-transparent'
      }`}
    >
      {/* Left Zone: Sidebar toggle + Brand (hidden on desktop when sidebar is open) */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label={sidebarOpen ? 'Close chat history sidebar' : 'Open chat history sidebar'}
          aria-expanded={sidebarOpen}
          className={`h-10 w-10 rounded-full text-[#C4C7C5] hover:text-white hover:bg-white/[0.07] transition-colors cursor-pointer flex items-center justify-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8AB4F8] ${
            sidebarOpen ? 'lg:hidden' : ''
          }`}
        >
          <PanelLeft className="w-[18px] h-[18px]" />
        </button>

        <div className="flex items-center gap-2 min-w-0">
          <div className={`flex items-center gap-2 shrink-0 ${sidebarOpen ? 'lg:hidden' : ''}`}>
            <PrismStarMark className="w-5 h-5 shrink-0" />
            <span className="font-medium text-[#ECEEF2] text-[15px] tracking-tight whitespace-nowrap shrink-0">
              HRTA AI
            </span>
          </div>
          {batchName && (
            <>
              <span
                className={`hidden sm:inline text-[#5E6368] text-sm select-none ${sidebarOpen ? 'lg:hidden' : ''}`}
                aria-hidden="true"
              >
                ·
              </span>
              <span className="hidden sm:inline text-xs text-[#9AA0A6] truncate max-w-[240px]">
                {batchName}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Right Zone: Minimal Quota + Floating Workspace Pill + New Chat Icon */}
      <div className="flex items-center gap-2.5 shrink-0">
        {quota && (
          <div
            className={`flex items-center gap-1.5 text-xs tabular-nums whitespace-nowrap px-2 ${
              isDenied
                ? 'text-rose-300'
                : isLocked
                  ? 'text-amber-300'
                  : 'text-[#A8B0BC]'
            }`}
            aria-live="polite"
          >
            {isDenied ? (
              <>
                <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span className="font-medium">Access restricted</span>
              </>
            ) : isLocked ? (
              <>
                <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="font-medium">Quota locked</span>
              </>
            ) : (
              <>
                <Zap className="w-3.5 h-3.5 text-[#7CA8FF] shrink-0" />
                <span className="font-mono font-medium text-[#E3E7EE]">
                  {remainingCount}/{quota.limit || 0}
                </span>
                <span className="hidden md:inline text-[#8D96A5]">left</span>
              </>
            )}
          </div>
        )}

        {onExit && (
          <button
            type="button"
            onClick={onExit}
            aria-label="Return to batch workspace"
            className="h-9 px-3.5 rounded-full bg-gradient-to-b from-[#202633]/95 to-[#12161F]/95 hover:from-cyan-500/20 hover:to-blue-600/15 text-[#E3E7EE] hover:text-white border border-white/[0.14] hover:border-cyan-400/40 shadow-[0_2px_0_rgba(2,6,23,0.9),inset_0_1px_0_rgba(255,255,255,0.16)] text-xs font-medium transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8AB4F8]"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-cyan-300" />
            <span className="hidden sm:inline">Workspace</span>
          </button>
        )}

        {onNewChat && (
          <button
            type="button"
            onClick={onNewChat}
            aria-label="Start new chat"
            title="New chat"
            className="h-9 w-9 rounded-full text-[#A8B0BC] hover:text-white hover:bg-white/[0.08] transition-colors flex items-center justify-center cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8AB4F8]"
          >
            <Edit className="w-4 h-4" />
          </button>
        )}
      </div>
    </header>
  );
}
