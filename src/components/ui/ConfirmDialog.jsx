import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, HelpCircle, X } from 'lucide-react';

let openConfirmHandler = null;

/**
 * Imperative themed confirmation dialog (replaces blocking window.confirm()).
 * Safe inside proctored exams because it never triggers a browser window blur event.
 */
export function confirmDialog(options) {
  const normalized =
    typeof options === 'string'
      ? { message: options }
      : (options || {});

  return new Promise((resolve) => {
    if (typeof openConfirmHandler === 'function') {
      openConfirmHandler({
        mode: 'confirm',
        title: normalized.title || 'Confirm Action',
        message: normalized.message || 'Are you sure you want to proceed?',
        confirmLabel: normalized.confirmLabel || 'Confirm',
        cancelLabel: normalized.cancelLabel || 'Cancel',
        tone: normalized.tone || 'primary', // 'primary' | 'danger'
        resolve
      });
    } else {
      // Fail closed if host is not yet mounted
      resolve(false);
    }
  });
}

/**
 * Imperative themed prompt dialog (replaces blocking window.prompt()).
 * Resolves to the entered string (trimmed or raw) or null when cancelled.
 */
export function promptDialog(options) {
  const normalized =
    typeof options === 'string'
      ? { message: options }
      : (options || {});

  return new Promise((resolve) => {
    if (typeof openConfirmHandler === 'function') {
      openConfirmHandler({
        mode: 'prompt',
        title: normalized.title || 'Enter Details',
        message: normalized.message || '',
        defaultValue: normalized.defaultValue ?? '',
        placeholder: normalized.placeholder || '',
        confirmLabel: normalized.confirmLabel || 'Submit',
        cancelLabel: normalized.cancelLabel || 'Cancel',
        tone: normalized.tone || 'primary',
        resolve
      });
    } else {
      resolve(null);
    }
  });
}

export function ConfirmDialogHost() {
  const [dialog, setDialog] = useState(null);
  const [inputValue, setInputValue] = useState('');
  const panelRef = useRef(null);

  useEffect(() => {
    openConfirmHandler = (nextDialog) => {
      setInputValue(nextDialog?.defaultValue ?? '');
      setDialog(nextDialog);
    };
    return () => {
      openConfirmHandler = null;
    };
  }, []);

  useEffect(() => {
    if (!dialog) return undefined;
    const previousFocus = document.activeElement;
    const panel = panelRef.current;
    const promptInput = panel?.querySelector('input:not([disabled])');
    const safeCancel = panel?.querySelector('button[type="button"]:not([disabled])');
    const confirm = panel?.querySelector('button[type="submit"]:not([disabled])');
    (dialog.mode === 'prompt' ? promptInput : dialog.tone === 'danger' ? safeCancel : confirm || safeCancel)?.focus();

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        const resolver = dialog.resolve;
        const cancelResult = dialog.mode === 'prompt' ? null : false;
        setDialog(null);
        resolver(cancelResult);
        return;
      }

      if (e.key === 'Tab') {
        const activePanel = panelRef.current;
        if (!activePanel) return;
        const focusable = Array.from(activePanel.querySelectorAll(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )).filter((node) => node.getClientRects().length > 0);
        if (focusable.length === 0) {
          e.preventDefault();
          activePanel.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && (document.activeElement === first || !activePanel.contains(document.activeElement))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || !activePanel.contains(document.activeElement))) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [dialog]);

  if (!dialog) return null;

  const isDanger = dialog.tone === 'danger';
  const isPrompt = dialog.mode === 'prompt';

  const handleClose = (accepted) => {
    const resolver = dialog.resolve;
    const result = isPrompt ? (accepted ? inputValue : null) : accepted;
    setDialog(null);
    resolver(result);
  };

  return (
    <div
      className="aegis-dialog-backdrop fixed inset-0 z-[10000] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="hrta-confirm-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose(false);
      }}
    >
      <form
        ref={panelRef}
        tabIndex={-1}
        onSubmit={(e) => {
          e.preventDefault();
          handleClose(true);
        }}
        className="aegis-dialog-panel w-full max-w-md bg-[#111319] border border-white/15 shadow-2xl overflow-hidden text-slate-100"
      >
        <div className="flex items-start justify-between gap-3 px-6 pt-5 pb-3 border-b border-white/10">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                isDanger
                  ? 'bg-red-500/15 border-red-500/30 text-red-400'
                  : 'bg-cyan-500/15 border-cyan-500/30 text-cyan-400'
              }`}
            >
              {isDanger ? <AlertTriangle className="w-5 h-5" /> : <HelpCircle className="w-5 h-5" />}
            </div>
            <h3 id="hrta-confirm-dialog-title" className="text-base font-bold text-white leading-snug">
              {dialog.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => handleClose(false)}
            aria-label="Close dialog"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-4 space-y-3 text-sm text-slate-300 whitespace-pre-line leading-relaxed">
          {dialog.message && <p>{dialog.message}</p>}
          {isPrompt && (
            <input
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder={dialog.placeholder}
              aria-label={dialog.title}
              className="w-full rounded-xl bg-black/50 border border-white/15 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
            />
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 px-6 py-4 bg-black/30 border-t border-white/10">
          <button
            type="button"
            onClick={() => handleClose(false)}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-slate-200 text-xs font-semibold transition cursor-pointer"
          >
            {dialog.cancelLabel}
          </button>
          <button
            type="submit"
            className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              isDanger
                ? 'bg-red-600 hover:bg-red-500 text-white'
                : 'bg-white hover:bg-neutral-200 text-black'
            }`}
          >
            {dialog.confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
}

export default ConfirmDialogHost;
