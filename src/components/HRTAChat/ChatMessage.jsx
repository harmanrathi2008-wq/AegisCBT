import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import 'katex/dist/katex.min.css';
const MermaidDiagram = lazy(() => import('./MermaidDiagram'));
import PhysicsDiagramRenderer from './PhysicsDiagramRenderer';
import { Copy, Check } from 'lucide-react';
import { PrismStarMark } from './ChatHeader';
import { safeMarkdownUrlTransform } from '../../lib/urlSafety';

/**
 * Normalizes LaTeX brackets and escapes so KaTeX renders cleanly
 */
function normalizeEducationalContent(text) {
  if (!text) return '';
  let cleaned = String(text);
  cleaned = cleaned.replace(/\\\[([\s\S]*?)\\\]/g, (match, p1) => `\n$$\n${p1}\n$$\n`);
  cleaned = cleaned.replace(/\\\(([\s\S]*?)\\\)/g, (match, p1) => `$${p1}$`);
  cleaned = cleaned.replace(/\\([_#&])/g, '$1');
  return cleaned;
}

function CodeBlock({ lang, codeString }) {
  const [codeCopied, setCodeCopied] = useState(false);

  const handleCopyCode = () => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(codeString).catch(() => {});
    }
    setCodeCopied(true);
    setTimeout(() => setCodeCopied(false), 1800);
  };

  return (
    <div className="aegis-ai-chat-code relative my-4 overflow-hidden border border-white/[0.08] bg-[#181A1F]">
      <div className="flex items-center justify-between px-4 py-2 bg-[#1E1F20] border-b border-white/[0.06] text-xs text-[#9AA0A6]">
        <span className="font-mono">{lang}</span>
        <button
          type="button"
          onClick={handleCopyCode}
          className="flex items-center gap-1.5 text-xs text-[#C4C7C5] hover:text-white transition-colors cursor-pointer"
        >
          {codeCopied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-400" />
              <span className="text-emerald-400">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>Copy code</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-4 text-[13px] font-mono overflow-x-auto text-[#E3E3E3] leading-relaxed m-0">
        <code>{codeString}</code>
      </pre>
    </div>
  );
}

/* Borderless Markdown + KaTeX Renderer */
function MarkdownKatexRenderer({ content, isTypingActive }) {
  const normalized = normalizeEducationalContent(content);

  return (
    <div className="prose prose-invert max-w-none text-[15.5px] leading-[1.72] text-[#E3E3E3]">
      <ReactMarkdown
        remarkPlugins={[remarkMath, remarkGfm]}
        rehypePlugins={[[rehypeKatex, { trust: false, strict: false, maxExpand: 1000, maxSize: 500 }]]}
        urlTransform={safeMarkdownUrlTransform}
        components={{
          a: ({ href, children }) => {
            const safeHref = safeMarkdownUrlTransform(href);
            if (!safeHref) return <span>{children}</span>;
            return (
              <a
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#8AB4F8] underline hover:text-white transition-colors"
              >
                {children}
              </a>
            );
          },
          h1: ({ children }) => (
            <h1 className="text-xl font-semibold text-white mt-5 mb-2.5 tracking-tight">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="text-lg font-semibold text-white mt-5 mb-2 tracking-tight">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="text-base font-semibold text-[#8AB4F8] mt-4 mb-1.5">
              {children}
            </h3>
          ),
          p: ({ children }) => (
            <p className="mb-3.5 leading-[1.72] text-[#E3E3E3]">{children}</p>
          ),
          ul: ({ children }) => (
            <ul className="list-disc pl-5 mb-3.5 space-y-1.5 text-[#E3E3E3]">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="list-decimal pl-5 mb-3.5 space-y-1.5 text-[#E3E3E3]">{children}</ol>
          ),
          li: ({ children }) => <li className="leading-[1.7]">{children}</li>,
          strong: ({ children }) => (
            <strong className="font-semibold text-white">{children}</strong>
          ),
          blockquote: ({ children }) => (
          <blockquote className="aegis-ai-chat-quote my-3.5 px-4 py-3 bg-[#1E1F20] border border-white/[0.08] text-[#C4C7C5] not-italic">
              {children}
            </blockquote>
          ),
          table: ({ children }) => (
            <div className="aegis-ai-chat-table my-4 overflow-x-auto border border-white/[0.08]">
              <table className="w-full text-sm border-collapse text-left">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="bg-[#1E1F20] px-3.5 py-2 text-xs font-semibold text-white border-b border-white/[0.08]">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="px-3.5 py-2 text-sm text-[#E3E3E3] border-b border-white/[0.06]">
              {children}
            </td>
          ),
          code: ({ inline, className, children, ...props }) => {
            const match = /language-(\w+)/.exec(className || '');
            const lang = match ? match[1] : '';
            const codeString = String(children).replace(/\n$/, '');

            if (lang === 'mermaid') {
              return (
                <Suspense fallback={<div className="text-xs text-slate-400 p-3 font-mono">Rendering diagram…</div>}>
                  <MermaidDiagram chart={codeString} />
                </Suspense>
              );
            }

            if (lang === 'physics-diagram') {
              try {
                const config = JSON.parse(codeString);
                return <PhysicsDiagramRenderer diagramConfig={config} />;
              } catch (_) {}
            }

            if (!inline && lang) {
              return <CodeBlock lang={lang} codeString={codeString} />;
            }

            return (
              <code
                className="bg-[#282A2C] text-[#A8C7FA] px-1.5 py-0.5 rounded-md text-[13.5px] font-mono"
                {...props}
              >
                {children}
              </code>
            );
          }
        }}
      >
        {normalized}
      </ReactMarkdown>
      {isTypingActive && (
        <span className="inline-block w-1.5 h-4 ml-1 bg-[#8AB4F8] rounded-sm align-middle opacity-80" />
      )}
    </div>
  );
}

export default function ChatMessage({ message }) {
  const isUser = message.role === 'user';
  const [copied, setCopied] = useState(false);
  const [displayedText, setDisplayedText] = useState(message.content || '');
  const [isTyping, setIsTyping] = useState(false);
  const typingTimerRef = useRef(null);

  useEffect(() => {
    if (!isUser && message.isStreaming) {
      const fullText = message.content || '';
      let currentIdx = 0;
      setDisplayedText('');
      setIsTyping(true);

      const chunkSize = Math.max(2, Math.floor(fullText.length / 36));
      typingTimerRef.current = setInterval(() => {
        currentIdx += chunkSize;
        if (currentIdx >= fullText.length) {
          setDisplayedText(fullText);
          setIsTyping(false);
          clearInterval(typingTimerRef.current);
        } else {
          setDisplayedText(fullText.slice(0, currentIdx));
        }
      }, 22);

      return () => {
        if (typingTimerRef.current) clearInterval(typingTimerRef.current);
      };
    } else {
      setDisplayedText(message.content || '');
      setIsTyping(false);
    }
  }, [message.content, message.isStreaming, isUser]);

  const handleCopy = () => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(message.content || '').catch(() => {});
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  if (isUser) {
    return (
      <div className="flex w-full mb-7 justify-end">
        <div className="max-w-[85%] sm:max-w-[76%] space-y-2">
          {message.images && message.images.length > 0 && (
            <div className="flex flex-wrap gap-2 justify-end mb-2">
              {message.images.map((imgSrc, i) => (
                <img
                  key={i}
                  src={imgSrc}
                  alt={`Attached doubt problem ${i + 1}`}
                  referrerPolicy="no-referrer"
                  className="h-32 max-w-[240px] object-cover rounded-2xl border border-white/[0.1]"
                />
              ))}
            </div>
          )}
          <div className="aegis-ai-chat-user-message bg-[#282A2C] text-[#E3E3E3] px-5 py-3 text-[15px] leading-relaxed break-words">
            {message.content}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="aegis-ai-chat-response w-full mb-9 flex items-start gap-3.5 sm:gap-4">
      <div className="mt-1 shrink-0">
        <PrismStarMark className="w-6 h-6" spinning={isTyping} />
      </div>

      <div className="flex-1 min-w-0">
        <MarkdownKatexRenderer content={displayedText} isTypingActive={isTyping} />

        {/* Real Action Bar Only: Copy + Optional Real Model Attribution */}
        {!isTyping && displayedText && (
          <div className="flex items-center justify-between gap-3 pt-2.5 text-[#9AA0A6]">
            <button
              type="button"
              onClick={handleCopy}
              aria-label="Copy response"
              className="h-8 px-2.5 -ml-2.5 rounded-full hover:bg-white/[0.07] text-[#9AA0A6] hover:text-[#E3E3E3] transition-colors cursor-pointer flex items-center gap-1.5 text-xs"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-400 font-medium">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>

            {message.modelUsed && (
              <span className="text-[11px] text-[#747775] font-mono">
                {message.modelUsed}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
