import React from 'react';
import { GeminiStarMark } from './ChatHeader';

export default function TypingIndicator() {
  return (
    <div className="w-full mb-8 flex items-start gap-3.5 sm:gap-4" aria-live="polite" aria-label="HRTA AI is thinking">
      <div className="mt-0.5 shrink-0">
        <GeminiStarMark className="w-6 h-6" spinning />
      </div>

      <div className="flex-1 max-w-xl space-y-2.5 pt-1">
        <span className="text-xs font-medium text-[#9AA0A6] block">
          Solving your doubt...
        </span>
        <div className="space-y-2">
          <div className="h-3 rounded-full bg-gradient-to-r from-[#282A2C] via-[#3C4043] to-[#282A2C] w-[85%] animate-pulse" />
          <div className="h-3 rounded-full bg-gradient-to-r from-[#282A2C] via-[#3C4043] to-[#282A2C] w-[62%] animate-pulse [animation-delay:150ms]" />
        </div>
      </div>
    </div>
  );
}
