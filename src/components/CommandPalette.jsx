import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Command, Search, X } from 'lucide-react';

/**
 * Role-scoped accessible Command Palette (Ctrl+K / Cmd+K).
 * Only renders items passed explicitly by the authenticated view.
 */
export default function CommandPalette({
  open,
  onOpenChange,
  items = [],
  placeholder = 'Jump to section or action...',
  subtitle = 'QUICK JUMP',
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const hay = `${item.label} ${item.group || ''} ${item.keywords || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [items, query]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      } else if (open && e.key === 'Escape') {
        e.preventDefault();
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      const t = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 20);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const handleSelect = (item) => {
    if (!item) return;
    onOpenChange(false);
    if (typeof item.onSelect === 'function') {
      item.onSelect();
    }
  };

  const handleInputKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault();
      handleSelect(filtered[activeIndex]);
    }
  };

  return (
    <div
      className="aegis-command-backdrop fixed inset-0 z-[100] flex items-start justify-center pt-[12vh] px-4 bg-black/70 backdrop-blur-sm"
      onClick={() => onOpenChange(false)}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick navigation command palette"
        onClick={(e) => e.stopPropagation()}
        className="aegis-command-panel w-full max-w-xl bg-gradient-to-b from-[#131926] to-[#0B0E16] border border-cyan-400/25 shadow-[0_32px_80px_-16px_rgba(0,0,0,0.95),0_0_40px_-12px_rgba(34,211,238,0.22),inset_0_1px_0_rgba(255,255,255,0.18)] overflow-hidden"
      >
        {/* Search Input Row */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/[0.08]">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder={placeholder}
            aria-label="Search navigation actions"
            className="flex-1 bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="Close command palette"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Subtitle Bar */}
        <div className="px-4 py-2 bg-[#0C0F15] border-b border-white/[0.06] flex items-center justify-between text-[11px] font-medium text-slate-400">
          <span className="font-mono text-[10px] uppercase tracking-wider text-slate-300">{subtitle}</span>
          <span className="font-mono text-[10px] text-slate-500">↑↓ Move · ↵ Open · Esc Close</span>
        </div>

        {/* Filtered Results */}
        <div className="max-h-80 overflow-y-auto p-1.5 space-y-0.5 custom-scrollbar">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              No matching command found.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.Icon || Command;
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-active={isSelected ? 'true' : undefined}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => handleSelect(item)}
                  className={`aegis-command-item w-full min-h-[42px] px-3 py-2 flex items-center justify-between gap-3 text-left transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-gradient-to-r from-cyan-500/20 via-blue-500/15 to-emerald-500/10 text-white border border-cyan-400/35 shadow-[0_2px_0_rgba(8,51,68,0.7),inset_0_1px_0_rgba(255,255,255,0.16)]'
                      : 'text-slate-300 border border-transparent hover:bg-white/[0.04] hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon className={`w-4 h-4 shrink-0 ${isSelected ? 'text-blue-400' : 'text-slate-500'}`} />
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium truncate">{item.label}</div>
                      {item.group && (
                        <div className="text-[11px] text-slate-500 truncate">
                          {item.group}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    {item.badge && (
                      <span className="text-[11px] font-mono font-medium text-blue-300 tabular-nums">
                        {item.badge}
                      </span>
                    )}
                    <ArrowRight className={`w-3.5 h-3.5 ${isSelected ? 'text-blue-400' : 'text-slate-600'}`} />
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
