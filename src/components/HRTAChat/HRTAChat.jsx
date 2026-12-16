import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Lock, ShieldAlert, Clock, BookOpen, FlaskConical, Sigma } from 'lucide-react';
import ChatHeader from './ChatHeader';
import ChatMessage from './ChatMessage';
import ChatInput from './ChatInput';
import TypingIndicator from './TypingIndicator';
import AISidebar from './AISidebar';
import { getAuthHeaders } from '../../lib/authToken';
import { API_BASE_URL } from '../../lib/api';
import {
  STARTER_PROMPTS,
  resolveStudentIdentity,
  formatCountdownHMS,
  classifyChatErrorResponse,
  extractSuccessQuotaUpdate
} from './chatStateUtils';

/**
 * Gemini Midnight Radial Canvas (matching reference screenshot)
 * Deep pitch-charcoal #0C0D10 canvas with a soft centered midnight-sapphire halo
 */
const GeminiMidnightCanvas = React.memo(() => (
  <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden bg-[#080A0F]">
    {/* Centered Crystal Emblem Prism Radial Bloom behind hero & composer */}
    <div
      className="absolute top-[46%] left-1/2 -translate-x-1/2 -translate-y-1/2 w-[980px] h-[660px] rounded-full pointer-events-none"
      style={{
        background:
          'radial-gradient(ellipse 62% 56% at 44% 50%, rgba(37, 99, 235, 0.30) 0%, rgba(6, 182, 212, 0.22) 42%, rgba(16, 185, 129, 0.14) 68%, transparent 86%)',
        filter: 'blur(46px)'
      }}
    />
  </div>
));

function StarterIcon({ name }) {
  if (name === 'flask') return <FlaskConical className="w-4 h-4 text-[#9AA4B2] shrink-0" />;
  if (name === 'sigma') return <Sigma className="w-4 h-4 text-[#9AA4B2] shrink-0" />;
  return <BookOpen className="w-4 h-4 text-[#9AA4B2] shrink-0" />;
}

export default function HRTAChat({ batchId: propBatchId, batchName: propBatchName, onExit }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryBatchId =
    propBatchId || searchParams.get('batchId') || localStorage.getItem('hrta_active_batch_id') || null;
  const [activeBatchId] = useState(queryBatchId);
  const activeBatchName = propBatchName || null;

  const [student, setStudent] = useState(() => {
    try {
      const cached = sessionStorage.getItem('student');
      return cached ? JSON.parse(cached) : null;
    } catch (_) {
      return null;
    }
  });

  const [aiQuotaStats, setAiQuotaStats] = useState(null);
  const [loading, setLoading] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : false
  );
  const [conversations, setConversations] = useState([]);
  const [historyError, setHistoryError] = useState('');
  const [activeConversationId, setActiveConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [selectedSubject, setSelectedSubject] = useState('General');
  const [draftPrompt, setDraftPrompt] = useState('');

  // Genuine Daily Quota Lockout State (verified by server; synced across tabs via localStorage + sessionStorage)
  const [aiLockout, setAiLockout] = useState(() => {
    try {
      const saved =
        localStorage.getItem('hrta_ai_lockout') || sessionStorage.getItem('hrta_ai_lockout');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.lockUntil && new Date(parsed.lockUntil).getTime() > Date.now()) {
          return parsed;
        }
        localStorage.removeItem('hrta_ai_lockout');
        sessionStorage.removeItem('hrta_ai_lockout');
      }
    } catch (_) {}
    return null;
  });
  const [countdownDisplay, setCountdownDisplay] = useState('');

  // Short Per-Minute Burst Cooldown State (separate from 5-hour lockout!)
  const [burstCooldownSec, setBurstCooldownSec] = useState(0);
  const [burstMessage, setBurstMessage] = useState('');

  const messagesEndRef = useRef(null);
  const chatScrollRef = useRef(null);
  const apiBaseUrl = API_BASE_URL;

  const syncQuotaStatus = useCallback(async () => {
    try {
      const headers = await getAuthHeaders();
      const batchParam = activeBatchId ? `?batchId=${encodeURIComponent(activeBatchId)}` : '';
      const res = await fetch(`${apiBaseUrl}/api/ai/student/quota-status${batchParam}`, {
        headers: {
          ...headers,
          ...(activeBatchId ? { 'x-batch-id': activeBatchId } : {})
        },
        credentials: 'include'
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          setAiQuotaStats({
            accessGranted: data.accessGranted !== false,
            disabled: !!data.disabled,
            error: data.error,
            limit: data.limit || 0,
            used: data.used || 0,
            remaining: data.remaining || 0,
            isLocked: !!data.isLocked,
            lockUntil: data.lockUntil || null
          });
          if (data.isLocked && data.lockUntil) {
            const lockData = {
              lockUntil: data.lockUntil,
              remainingCooldownSeconds: data.remainingCooldownSeconds,
              limit: data.limit,
              used: data.used,
              error: data.error
            };
            setAiLockout(lockData);
            try {
              const serialized = JSON.stringify(lockData);
              sessionStorage.setItem('hrta_ai_lockout', serialized);
              localStorage.setItem('hrta_ai_lockout', serialized);
            } catch (_) {}
          } else {
            setAiLockout(null);
            try {
              sessionStorage.removeItem('hrta_ai_lockout');
              localStorage.removeItem('hrta_ai_lockout');
            } catch (_) {}
          }
        }
      }
    } catch (_) {}
  }, [apiBaseUrl, activeBatchId]);

  useEffect(() => {
    if (!student) {
      const loadProfile = async () => {
        try {
          const headers = await getAuthHeaders();
          const res = await fetch(`${apiBaseUrl}/api/student/profile`, {
            headers,
            credentials: 'include'
          });
          if (res.ok) {
            const data = await res.json();
            const s = data.student || data.profile || data;
            if (s && (s.full_name || s.name || s.email)) {
              setStudent(s);
              try {
                sessionStorage.setItem('student', JSON.stringify(s));
              } catch (_) {}
            }
          }
        } catch (_) {}
      };
      loadProfile();
    }
  }, [apiBaseUrl, student]);

  useEffect(() => {
    if (!aiLockout?.lockUntil) {
      setCountdownDisplay('');
      return;
    }

    const updateCountdown = () => {
      const remainingMs = new Date(aiLockout.lockUntil).getTime() - Date.now();
      if (remainingMs <= 0) {
        setAiLockout(null);
        setCountdownDisplay('');
        try {
          sessionStorage.removeItem('hrta_ai_lockout');
          localStorage.removeItem('hrta_ai_lockout');
        } catch (_) {}
        syncQuotaStatus();
        return;
      }
      setCountdownDisplay(formatCountdownHMS(remainingMs));
    };

    updateCountdown();
    const interval = setInterval(updateCountdown, 1000);
    return () => clearInterval(interval);
  }, [aiLockout, syncQuotaStatus]);

  useEffect(() => {
    if (burstCooldownSec <= 0) {
      if (burstMessage) setBurstMessage('');
      return;
    }
    const timer = setInterval(() => {
      setBurstCooldownSec((prev) => {
        if (prev <= 1) {
          setBurstMessage('');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [burstCooldownSec, burstMessage]);

  useEffect(() => {
    syncQuotaStatus();
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        syncQuotaStatus();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [syncQuotaStatus]);

  const loadConversations = useCallback(async () => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${apiBaseUrl}/api/ai/conversations`, {
        headers,
        credentials: 'include'
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.conversations)) {
        setConversations(data.conversations);
        setHistoryError('');
      } else if (!res.ok) {
        setHistoryError(data.error || 'Conversation history temporarily unavailable.');
      }
    } catch (_) {
      setHistoryError('Conversation history could not be reached.');
    }
  }, [apiBaseUrl]);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const handleSelectConversation = async (conversationId) => {
    if (!conversationId || conversationId === activeConversationId) return;
    setActiveConversationId(conversationId);
    setLoading(true);

    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${apiBaseUrl}/api/ai/conversations/${conversationId}`, {
        headers,
        credentials: 'include'
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.messages) && data.messages.length > 0) {
        setMessages(data.messages);
      } else {
        setMessages([]);
      }
    } catch (_) {
      setMessages([]);
    } finally {
      setLoading(false);
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setSidebarOpen(false);
      }
    }
  };

  const handleNewChat = () => {
    setActiveConversationId(null);
    setMessages([]);
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setSidebarOpen(false);
    }
  };

  const handleRenameConversation = async (conversationId, newTitle) => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${apiBaseUrl}/api/ai/conversations/${conversationId}`, {
        method: 'PATCH',
        headers,
        credentials: 'include',
        body: JSON.stringify({ title: newTitle })
      });
      const data = await res.json();
      if (data.success) {
        setConversations((prev) =>
          prev.map((c) => (c.id === conversationId ? { ...c, title: newTitle } : c))
        );
      }
    } catch (_) {}
  };

  const handleDeleteConversation = async (conversationId) => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${apiBaseUrl}/api/ai/conversations/${conversationId}`, {
        method: 'DELETE',
        headers,
        credentials: 'include'
      });
      const data = await res.json();
      if (data.success) {
        setConversations((prev) => prev.filter((c) => c.id !== conversationId));
        if (activeConversationId === conversationId) {
          handleNewChat();
        }
      }
    } catch (_) {}
  };

  const handleSendMessage = async (userPrompt, images = [], overrideSubject = null) => {
    if ((!userPrompt.trim() && images.length === 0) || loading || burstCooldownSec > 0 || aiLockout) return;

    const effectiveSubject = overrideSubject || selectedSubject || 'General';
    const reqHeaders = await getAuthHeaders();

    const uploadedAttachments = [];
    if (images && images.length > 0) {
      for (const imgBase64 of images) {
        try {
          const upRes = await fetch(`${apiBaseUrl}/api/ai/upload-image`, {
            method: 'POST',
            headers: reqHeaders,
            credentials: 'include',
            body: JSON.stringify({ base64Image: imgBase64 })
          });
          const upData = await upRes.json();
          if (upData.success && upData.publicId) {
            uploadedAttachments.push({
              publicId: upData.publicId,
              signedUrl: upData.signedUrl,
              mimeType: 'image/jpeg'
            });
          }
        } catch (_) {}
      }
    }

    const userMessage = {
      role: 'user',
      content: userPrompt.trim(),
      images,
      timestamp: new Date().toISOString()
    };

    const updatedMessages = [...messages, userMessage];
    setMessages(updatedMessages);
    setLoading(true);

    try {
      const res = await fetch(`${apiBaseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: reqHeaders,
        credentials: 'include',
        body: JSON.stringify({
          batchId: activeBatchId,
          conversationId: activeConversationId,
          messages: updatedMessages.map((m) => ({
            role: m.role,
            content: m.content,
            images: m.images || []
          })),
          subject: effectiveSubject,
          images,
          attachments: uploadedAttachments
        })
      });

      const data = await res.json().catch(() => ({}));

      if (res.ok && data.success && data.message) {
        if (data.quota) {
          const { quota: nextQuota, lockout: nextLockout } = extractSuccessQuotaUpdate(
            data.quota,
            aiQuotaStats
          );
          setAiQuotaStats(nextQuota);
          if (nextLockout) {
            setAiLockout(nextLockout);
            try {
              const serialized = JSON.stringify(nextLockout);
              sessionStorage.setItem('hrta_ai_lockout', serialized);
              localStorage.setItem('hrta_ai_lockout', serialized);
            } catch (_) {}
          }
        }
        if (data.conversationId && !activeConversationId) {
          setActiveConversationId(data.conversationId);
        }

        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: data.message,
            modelUsed: data.modelUsed || null,
            timestamp: data.timestamp || new Date().toISOString(),
            isStreaming: true
          }
        ]);

        loadConversations();
      } else {
        const classified = classifyChatErrorResponse(res.status, data, aiQuotaStats);

        if (classified.quotaPatch) {
          setAiQuotaStats(classified.quotaPatch);
        }

        if (classified.type === 'quota_lockout' && classified.lockout) {
          setAiLockout(classified.lockout);
          try {
            const serialized = JSON.stringify(classified.lockout);
            sessionStorage.setItem('hrta_ai_lockout', serialized);
            localStorage.setItem('hrta_ai_lockout', serialized);
          } catch (_) {}
        } else if (classified.type === 'burst_cooldown') {
          setBurstCooldownSec(classified.retryAfterSeconds || 30);
          setBurstMessage(classified.error);
        }

        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: classified.error,
            timestamp: new Date().toISOString()
          }
        ]);
      }
    } catch (_) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: 'HRTA AI could not be reached. Please check your internet connection and try again.',
          timestamp: new Date().toISOString()
        }
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleStarterPromptClick = (starter) => {
    setSelectedSubject(starter.subject);
    setDraftPrompt(starter.prompt);
  };

  const { firstName } = resolveStudentIdentity(student);
  const hasMessages = messages.length > 0;
  const isAccessDenied = Boolean(
    aiQuotaStats && (aiQuotaStats.accessGranted === false || aiQuotaStats.disabled)
  );

  const renderComposerOrGuard = () => {
    if (isAccessDenied) {
      return (
        <div className="w-full max-w-[680px] mx-auto bg-[#1B1D22]/95 border border-rose-500/25 rounded-[24px] p-5">
          <div className="flex items-start gap-3.5">
            <div className="p-2.5 rounded-2xl bg-rose-500/10 text-rose-400 shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-rose-200">
                AI Doubt Solving Restricted
              </div>
              <p className="text-xs text-[#C4CBD6] mt-1 leading-relaxed">
                {aiQuotaStats?.error ||
                  'Your administrator has not enabled AI Doubt Solving for this account or batch.'}
              </p>
            </div>
          </div>
        </div>
      );
    }

    if (aiLockout) {
      return (
        <div className="w-full max-w-[680px] mx-auto bg-[#1B1D22]/95 border border-amber-500/25 rounded-[24px] p-5">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 rounded-2xl bg-amber-500/10 text-amber-400 shrink-0">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-semibold text-amber-200">
                  Daily Quota Cooldown Active
                </div>
                <p className="text-xs text-[#C4CBD6] mt-1 max-w-md leading-relaxed">
                  {aiLockout.error ||
                    'Daily question limit reached. Access resets automatically at 12:00 AM IST, or immediately if unlocked by your administrator.'}
                </p>
              </div>
            </div>
            <div className="bg-[#0C0D10] border border-white/[0.08] rounded-2xl px-4 py-2.5 shrink-0 text-left sm:text-right">
              <span className="text-[11px] text-[#8D96A5] block">Resets in</span>
              <span className="font-mono text-xl font-semibold text-[#7CA8FF] tabular-nums tracking-wider">
                {countdownDisplay || '--:--:--'}
              </span>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="w-full space-y-2.5">
        {burstCooldownSec > 0 && (
          <div
            role="status"
            aria-live="polite"
            className="w-full max-w-[680px] mx-auto bg-[#1B1D22]/95 border border-amber-500/30 rounded-2xl px-4 py-2.5 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 text-xs text-amber-200 min-w-0">
              <Clock className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="truncate">
                {burstMessage || 'Please wait a moment before sending another doubt.'}
              </span>
            </div>
            <span className="font-mono text-xs font-semibold text-amber-300 tabular-nums shrink-0">
              {burstCooldownSec >= 60
                ? formatCountdownHMS(burstCooldownSec * 1000)
                : `00:${String(burstCooldownSec).padStart(2, '0')}`}
            </span>
          </div>
        )}

        <ChatInput
          onSendMessage={handleSendMessage}
          loading={loading}
          disabled={burstCooldownSec > 0}
          subject={selectedSubject}
          onSubjectChange={setSelectedSubject}
          draftPrompt={draftPrompt}
          onDraftApplied={() => setDraftPrompt('')}
        />
      </div>
    );
  };

  return (
    <div className="relative h-full min-h-screen w-full text-[#ECEEF2] flex flex-col font-sans selection:bg-[#7CA8FF]/30 selection:text-white overflow-hidden bg-[#0C0D10]">
      <GeminiMidnightCanvas />

      {/* Sleek Left Sidebar */}
      <AISidebar
        isOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
        conversations={conversations}
        historyError={historyError}
        activeConversationId={activeConversationId}
        onSelectConversation={handleSelectConversation}
        onNewChat={handleNewChat}
        onRenameConversation={handleRenameConversation}
        onDeleteConversation={handleDeleteConversation}
        loading={loading}
        student={student}
      />

      {/* Main Workspace Container */}
      <div
        className={`relative z-10 flex flex-col h-full w-full overflow-hidden transition-[padding] duration-200 ease-out ${
          sidebarOpen ? 'lg:pl-[264px]' : 'lg:pl-0'
        }`}
      >
        <ChatHeader
          onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
          sidebarOpen={sidebarOpen}
          quota={aiQuotaStats}
          batchName={activeBatchName}
          onNewChat={handleNewChat}
          hasMessages={hasMessages}
          onExit={
            onExit ||
            (() => {
              if (activeBatchId) navigate(`/student/batch/${activeBatchId}`);
              else navigate('/student/dashboard');
            })
          }
        />

        {!hasMessages ? (
          /* CENTERED HERO LAYOUT — Exact Gemini Reference Composition */
          <main className="flex-1 w-full overflow-y-auto flex flex-col items-center justify-center px-4 sm:px-6 pb-14 pt-4">
            <div className="w-full max-w-[680px] mx-auto flex flex-col items-center">
              <h1 className="text-[28px] sm:text-[34px] font-normal tracking-tight text-[#ECEEF2] text-center mb-7 text-balance">
                Where should we start{firstName && firstName !== 'Student' ? `, ${firstName}` : ''}?
              </h1>

              {/* Centered Floating Composer Pill */}
              {renderComposerOrGuard()}

              {/* Clean Borderless Starter Suggestions (matching reference screenshot) */}
              {!isAccessDenied && !aiLockout && (
                <div className="w-full max-w-[540px] mt-8 space-y-1">
                  {STARTER_PROMPTS.map((starter) => (
                    <button
                      key={starter.id}
                      type="button"
                      disabled={loading || burstCooldownSec > 0}
                      onClick={() => handleStarterPromptClick(starter)}
                      className="w-full text-left px-3.5 py-2.5 rounded-xl hover:bg-white/[0.05] transition-colors cursor-pointer flex items-center gap-3 text-[13.5px] text-[#D2D7E0] hover:text-white disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8AB4F8]"
                    >
                      <StarterIcon name={starter.icon} />
                      <span className="truncate">{starter.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </main>
        ) : (
          /* ACTIVE CONVERSATION STREAM + BOTTOM-DOCKED COMPOSER */
          <>
            <main
              ref={chatScrollRef}
              className="flex-1 w-full overflow-y-auto flex flex-col min-h-0 custom-scrollbar"
            >
              <div className="w-full max-w-[740px] mx-auto px-4 sm:px-6 pt-6 pb-6 flex-1 flex flex-col">
                {messages.map((msg, idx) => (
                  <ChatMessage key={idx} message={msg} />
                ))}
                {loading && <TypingIndicator />}
                <div ref={messagesEndRef} />
              </div>
            </main>

            <footer className="shrink-0 z-20 w-full px-3 sm:px-6 pb-4 sm:pb-5 pt-2 bg-gradient-to-t from-[#0C0D10] via-[#0C0D10]/95 to-transparent">
              {renderComposerOrGuard()}
              <p className="max-w-[680px] mx-auto text-center text-[11px] text-[#68707E] mt-2">
                HRTA AI can make mistakes. Verify key formulas and derivations with your course notes.
              </p>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
