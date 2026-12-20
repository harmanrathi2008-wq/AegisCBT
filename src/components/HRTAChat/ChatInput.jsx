import React, { useState, useRef, useEffect } from 'react';
import { Plus, ArrowUp, X, AlertCircle, ChevronDown } from 'lucide-react';
import { ACADEMIC_SUBJECTS } from './chatStateUtils';

const MAX_PROMPT_LENGTH = 2500;

/**
 * HTML5 Canvas Client-Side Image Auto-Compressor
 * Resizes images to max 1024px and compresses to JPEG ~0.75 quality for fast uploads.
 */
function compressImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const MAX_WIDTH = 1024;
        const MAX_HEIGHT = 1024;
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > MAX_WIDTH) {
            height *= MAX_WIDTH / width;
            width = MAX_WIDTH;
          }
        } else {
          if (height > MAX_HEIGHT) {
            width *= MAX_HEIGHT / height;
            height = MAX_HEIGHT;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);

        const dataUrl = canvas.toDataURL('image/jpeg', 0.75);
        resolve(dataUrl);
      };
      img.onerror = (err) => reject(err);
      img.src = e.target.result;
    };
    reader.onerror = (err) => reject(err);
    reader.readAsDataURL(file);
  });
}

export default function ChatInput({
  onSendMessage,
  loading,
  disabled = false,
  subject = 'General',
  onSubjectChange,
  draftPrompt = '',
  onDraftApplied
}) {
  const [inputPrompt, setInputPrompt] = useState('');
  const [images, setImages] = useState([]);
  const [compressing, setCompressing] = useState(false);
  const [inputNotice, setInputNotice] = useState('');
  const [isMultiline, setIsMultiline] = useState(false);
  const fileInputRef = useRef(null);
  const textareaRef = useRef(null);

  useEffect(() => {
    if (draftPrompt) {
      setInputPrompt(draftPrompt);
      setInputNotice('');
      if (textareaRef.current) {
        textareaRef.current.focus();
        requestAnimationFrame(() => {
          if (!textareaRef.current) return;
          textareaRef.current.style.height = 'auto';
          const nextHeight = Math.min(textareaRef.current.scrollHeight, 168);
          textareaRef.current.style.height = `${nextHeight}px`;
          setIsMultiline(nextHeight > 40);
        });
      }
      if (onDraftApplied) onDraftApplied();
    }
  }, [draftPrompt, onDraftApplied]);

  const handleFileSelect = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setInputNotice('');

    if (images.length + files.length > 2) {
      setInputNotice('You can attach up to 2 question images per doubt.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setCompressing(true);
    try {
      const compressedList = await Promise.all(files.map(compressImage));
      setImages((prev) => [...prev, ...compressedList].slice(0, 2));
    } catch (_) {
      setInputNotice('Could not read that image. Please choose a PNG, JPG, or WebP file.');
    } finally {
      setCompressing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemoveImage = (index) => {
    setImages((prev) => prev.filter((_, i) => i !== index));
    setInputNotice('');
  };

  const handleSubmit = (e) => {
    if (e) e.preventDefault();
    if (disabled || loading || compressing) return;
    if (!inputPrompt.trim() && images.length === 0) return;

    if (inputPrompt.trim().length > MAX_PROMPT_LENGTH) {
      setInputNotice(`Message exceeds the ${MAX_PROMPT_LENGTH}-character limit. Please shorten your question.`);
      return;
    }

    setInputNotice('');
    const finalPrompt =
      inputPrompt.trim() ||
      (images.length > 0
        ? 'Please solve the doubt shown in the attached image(s) step-by-step.'
        : '');

    onSendMessage(finalPrompt, images);
    setInputPrompt('');
    setImages([]);
    setIsMultiline(false);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleTextChange = (e) => {
    const nextVal = e.target.value;
    setInputPrompt(nextVal);
    if (inputNotice && nextVal.length <= MAX_PROMPT_LENGTH) {
      setInputNotice('');
    }
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      const nextHeight = Math.min(textareaRef.current.scrollHeight, 168);
      textareaRef.current.style.height = `${nextHeight}px`;
      setIsMultiline(nextHeight > 40 || nextVal.includes('\n'));
    }
  };

  const charCount = inputPrompt.length;
  const isOverLimit = charCount > MAX_PROMPT_LENGTH;
  const hasContent = inputPrompt.trim().length > 0 || images.length > 0;
  const canSend = hasContent && !loading && !compressing && !disabled && !isOverLimit;
  const expandedShape = isMultiline || images.length > 0;

  return (
    <div className="w-full max-w-[680px] mx-auto">
      {/* Inline Validation Notice */}
      {inputNotice && (
        <div
          role="alert"
          className="mb-2.5 px-4 py-2 rounded-2xl bg-rose-950/60 border border-rose-500/30 text-rose-200 text-xs flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span className="truncate">{inputNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setInputNotice('')}
            aria-label="Dismiss notice"
            className="text-rose-300 hover:text-white p-1 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Sleek 3D Tactile Floating Prism Pill Composer */}
      <form
        onSubmit={handleSubmit}
        className={`aegis-ai-chat-composer relative bg-gradient-to-b from-[#1a202c]/95 to-[#10141d]/98 backdrop-blur-2xl border border-white/[0.12] focus-within:border-cyan-400/55 shadow-[0_18px_48px_rgba(0,0,0,0.72),0_0_26px_-10px_rgba(34,211,238,0.22),inset_0_1px_0_rgba(255,255,255,0.18)] transition-all ${
          expandedShape ? 'rounded-[28px] px-4 py-3' : 'rounded-full px-3 py-2'
        }`}
      >
        {/* Attached Image Thumbnails */}
        {images.length > 0 && (
          <div className="flex items-center gap-2.5 mb-2.5 px-1 flex-wrap">
            {images.map((imgData, idx) => (
              <div
                key={idx}
                className="relative rounded-xl overflow-hidden border border-white/[0.12] bg-[#0C0D10]"
              >
                <img
                  src={imgData}
                  alt={`Attached doubt image ${idx + 1}`}
                  referrerPolicy="no-referrer"
                  className="h-14 w-14 object-cover block"
                />
                <button
                  type="button"
                  onClick={() => handleRemoveImage(idx)}
                  aria-label={`Remove attached image ${idx + 1}`}
                  className="absolute top-1 right-1 bg-black/80 hover:bg-rose-600 text-white rounded-full w-5 h-5 flex items-center justify-center cursor-pointer transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
            <span className="text-xs text-[#8D96A5] tabular-nums">
              {images.length}/2 attached
            </span>
          </div>
        )}

        {/* Hidden File Input */}
        <input
          type="file"
          ref={fileInputRef}
          accept="image/png, image/jpeg, image/webp"
          multiple
          onChange={handleFileSelect}
          className="hidden"
        />

        {/* Single Horizontal Bar matching Reference: [ + ] [ Ask HRTA AI ] [ Subject ▾ ] [ ↑ ] */}
        <div className="flex items-center gap-2">
          {/* Plus / Attach Image Button */}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={loading || compressing || disabled || images.length >= 2}
            aria-label="Attach question image"
            title="Attach question image (max 2)"
            className="h-10 w-10 rounded-full text-[#C4CBD6] hover:text-white hover:bg-white/[0.08] flex items-center justify-center transition-colors cursor-pointer shrink-0 self-end disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8AB4F8]"
          >
            {compressing ? (
              <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <Plus className="w-5 h-5 stroke-[1.9]" />
            )}
          </button>

          {/* Growing Textarea */}
          <textarea
            ref={textareaRef}
            rows={1}
            value={inputPrompt}
            onChange={handleTextChange}
            onKeyDown={handleKeyDown}
            placeholder="Ask HRTA AI"
            aria-label="Ask HRTA AI a doubt"
            disabled={loading || disabled}
            className="flex-1 bg-transparent text-[#ECEEF2] text-[15px] placeholder-[#8D96A5] focus:outline-none resize-none leading-6 py-2 max-h-[168px] min-h-[40px]"
          />

          {/* Right Action Cluster: Real Subject Selector (styled cleanly like "Auto ▾") + Send */}
          <div className="flex items-center gap-1.5 shrink-0 self-end">
            {charCount > 1800 && (
              <span
                className={`text-[11px] font-mono tabular-nums mr-1 ${
                  isOverLimit ? 'text-rose-400 font-semibold' : 'text-[#8D96A5]'
                }`}
              >
                {charCount}/{MAX_PROMPT_LENGTH}
              </span>
            )}

            {onSubjectChange && (
              <label className="relative flex items-center h-9 px-2.5 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.1] hover:border-cyan-400/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] text-[13px] text-[#C4CBD6] hover:text-white transition-all cursor-pointer">
                <span className="sr-only">Select subject</span>
                <select
                  value={subject}
                  onChange={(e) => onSubjectChange(e.target.value)}
                  disabled={loading || disabled}
                  aria-label="Doubt subject"
                  className="appearance-none bg-transparent text-[13px] font-medium text-inherit focus:outline-none cursor-pointer pr-5 pl-0.5"
                >
                  {ACADEMIC_SUBJECTS.map((subj) => (
                    <option key={subj} value={subj} className="bg-[#1B1D22] text-[#ECEEF2]">
                      {subj}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-cyan-300/80 pointer-events-none absolute right-2" />
              </label>
            )}

            <button
              type="submit"
              disabled={!canSend}
              aria-label="Send doubt"
              className={`h-10 w-10 rounded-full flex items-center justify-center transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8AB4F8] ${
                canSend
                  ? 'bg-gradient-to-b from-white to-slate-200 text-[#080A0F] hover:to-white border border-white/90 shadow-[0_3px_0_#94a3b8,0_0_20px_rgba(34,211,238,0.35),inset_0_1px_0_#ffffff] hover:-translate-y-0.5 active:translate-y-0.5 cursor-pointer'
                  : 'bg-white/[0.06] text-[#68707E] border border-white/[0.06] cursor-not-allowed'
              }`}
            >
              {loading ? (
                <span className="w-4 h-4 border-2 border-[#8D96A5] border-t-white rounded-full animate-spin" />
              ) : (
                <ArrowUp className="w-4 h-4 stroke-[2.4]" />
              )}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
