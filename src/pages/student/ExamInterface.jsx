import React, { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import QRCode from "qrcode";
import { supabase } from "../../lib/supabase";
import { getAuthToken, getInMemoryExamSessionToken, generateDynamicCsrf, clearInMemoryAuthTokens, getCsrfSeed, rehydrateExamSession } from "../../lib/authToken";
import { apiClient, API_BASE_URL } from "../../lib/api";
import { toast } from "sonner";
import { confirmDialog } from "../../components/ui/ConfirmDialog";
import {
  generateECDHKeyPair,
  exportPublicKey,
  importPeerPublicKey,
  deriveSharedKey,
  encryptPayload,
  decryptPayload
} from "../../lib/webrtcCrypto";
import { ProctoringEngine } from "../../proctoring/engine/proctoringEngine";
import { resolveExamProctoringFlags } from "../../lib/proctoringPolicy";
import { Room, RoomEvent, Track } from "livekit-client";
import { optimizeSubjectiveImage, validateSourceFile } from "../../lib/subjectiveImageOptimizer";
import { SUBJECTIVE_CONFIG } from "../../config/subjectiveConfig";
import { sendRealtimeBroadcast } from "../../lib/realtimeBroadcast";
import { sendSequencedProctoringEvent, startTelemetryHeartbeat } from "../../lib/proctoringTelemetryClient";
import { enqueueOfflineDraft, getQueuedOfflineDraft, flushOfflineDraft, clearQueuedOfflineDraft, preserveQueuedOfflineDraftAsReceipt } from "../../lib/offlineDraftQueue";
import { runSystemCheckGate } from "../../components/proctoring/SystemCheckGate";
import { 
  Camera, 
  QrCode, 
  UploadCloud, 
  Trash2, 
  ZoomIn, 
  RotateCw, 
  X, 
  Eye, 
  FileText, 
  Smartphone,
  CheckCircle2,
  CheckCircle,
  RefreshCw,
  AlertCircle
} from "lucide-react";

function purgeLegacyPlaintextExamCaches() {
  const storages = [];
  try { storages.push(globalThis.localStorage); } catch (_) {}
  try { storages.push(globalThis.sessionStorage); } catch (_) {}
  for (const storage of storages) {
    try {
      if (!storage) continue;
      const keys = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key && (key.startsWith('exam_responses_') || key.startsWith('exam_status_'))) keys.push(key);
      }
      for (const key of keys) storage.removeItem(key);
    } catch (_) {}
  }
}

const parseOption = (opt) => {
  if (opt === null || opt === undefined) return { text: '', image_url: '', image_public_id: '' };
  if (typeof opt !== 'string') {
    if (typeof opt === 'object' && !Array.isArray(opt)) {
      return {
        text: opt.text !== undefined && opt.text !== null ? String(opt.text) : '',
        image_url: opt.image_url || '',
        image_public_id: opt.image_public_id || ''
      };
    }
    return { text: String(opt), image_url: '', image_public_id: '' };
  }
  const trimmed = opt.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed);
      return {
        text: parsed.text !== undefined && parsed.text !== null ? String(parsed.text) : '',
        image_url: parsed.image_url || '',
        image_public_id: parsed.image_public_id || ''
      };
    } catch (e) {}
  }
  return { text: opt, image_url: '', image_public_id: '' };
};

const normalizeOptionForComparison = (opt) => {
  const parsed = parseOption(opt);
  const val = parsed.text.trim() || parsed.image_url.trim();
  return val.toLowerCase();
};

const areOptionsEqual = (optA, optB) => {
  if (optA === optB) return true;
  return normalizeOptionForComparison(optA) === normalizeOptionForComparison(optB);
};

export default function ExamInterface() {
  const { examId } = useParams();
  const navigate = useNavigate();

  // Proctoring Refs
  const localStreamRef = React.useRef(null);
  const peerConnectionRef = React.useRef(null);
  const livekitRoomRef = React.useRef(null);
  const livekitReconnectInFlightRef = React.useRef(false);
  const livekitNextRetryAtRef = React.useRef(0);
  const studentPubkeyRegisteredRef = React.useRef(false);
  const proctorChannelRef = React.useRef(null);
  const studentIceQueueRef = React.useRef([]);
  const maxWarningsRef = React.useRef(5);
  const isConnectingRef = React.useRef(false);
  const offerIntervalRef = React.useRef(null);
  const lockChannelRef = React.useRef(null);
  const isSubmittedRef = React.useRef(false);
  const isSubmittingRef = React.useRef(false);
  const ownKeyPairRef = React.useRef(null);
  const sharedKeyRef = React.useRef(null);
  const pollIntervalRef = React.useRef(null);
  const [cameraAccessLost, setCameraAccessLost] = useState(false);
  const [cameraRetryLoading, setCameraRetryLoading] = useState(false);
  const activeStreamCheckIntervalRef = React.useRef(null);
  const activeStreamTimeoutRef = React.useRef(null);
  const handleAutoSubmitRef = React.useRef(null);
  const cameraAccessLostRef = React.useRef(false);
  const [screenAccessLost, setScreenAccessLost] = useState(false);
  const screenAccessLostRef = React.useRef(false);
  const screenStreamRef = React.useRef(null);
  const tabSwitchCountRef = React.useRef(0);

  const sessionTokenRef = React.useRef(
    getInMemoryExamSessionToken() || ''
  );
  const csrfTokenRef = React.useRef('');

  const updateCsrfToken = async (tokenVal) => {
    if (!tokenVal) return;
    try {
      csrfTokenRef.current = await generateDynamicCsrf(tokenVal);
      console.log("[HRTA] CSRF token pre-computed successfully.");
    } catch (e) {
      console.error("[HRTA] Failed to compute CSRF token:", e);
    }
  };

  const republishMediaTracksToLiveKit = async (newStream) => {
    const room = livekitRoomRef.current;
    if (!room || room.state !== 'connected' || !newStream) return;
    try {
      const existingCamPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
      if (existingCamPub?.track) {
        await room.localParticipant.unpublishTrack(existingCamPub.track, false).catch(() => {});
      }
      const existingMicPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
      if (existingMicPub?.track) {
        await room.localParticipant.unpublishTrack(existingMicPub.track, false).catch(() => {});
      }

      const newVideoTrack = newStream.getVideoTracks().find(t => t.readyState === 'live') || newStream.getVideoTracks()[0];
      if (newVideoTrack) {
        await room.localParticipant.publishTrack(newVideoTrack, {
          name: 'camera',
          source: Track.Source.Camera,
          simulcast: true
        }).catch(err => console.warn("[HRTA LiveKit] Failed to republish camera track:", err));
      }

      const newAudioTrack = newStream.getAudioTracks().find(t => t.readyState === 'live') || newStream.getAudioTracks()[0];
      if (newAudioTrack) {
        await room.localParticipant.publishTrack(newAudioTrack, {
          name: 'microphone',
          source: Track.Source.Microphone
        }).catch(err => console.warn("[HRTA LiveKit] Failed to republish microphone track:", err));
      }
      console.log("[HRTA LiveKit] Republished recovered camera & microphone tracks.");
    } catch (err) {
      console.warn("[HRTA LiveKit] Error during track republish:", err);
    }
  };

  React.useEffect(() => {
    const localToken = getInMemoryExamSessionToken() || sessionTokenRef.current || '';
    if (localToken) {
      sessionTokenRef.current = localToken;
      updateCsrfToken(localToken);
    } else {
      getAuthToken().then((token) => {
        if (token) {
          sessionTokenRef.current = token;
          updateCsrfToken(token);
        }
      });
    }
  }, []);

  // App & Exam States
  const [student, setStudent] = useState(null);
  const studentRef = React.useRef(null);
  useEffect(() => {
    studentRef.current = student;
  }, [student]);
  const [exam, setExam] = useState(null);
  const examProctorFlags = resolveExamProctoringFlags(exam);
  const [questions, setQuestions] = useState([]);
  const [timeSpent, setTimeSpent] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [responses, setResponses] = useState({});
  const [committedResponses, setCommittedResponses] = useState({});
  const [status, setStatus] = useState({});
  const [timeLeft, setTimeLeft] = useState(0);
  const [isSidebarOpen, setIsSidebarOpen] = useState(window.innerWidth >= 768);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [zoomedImage, setZoomedImage] = useState(null);
  const [zoomScale, setZoomScale] = useState(1);
  const [zoomLastDist, setZoomLastDist] = useState(null);
  const [attemptNumber, setAttemptNumber] = useState(1);
  const lastAdminPubkeyRef = React.useRef(null);
  const livekitReconnectAttemptsRef = React.useRef(0);
  const livePreviewVideoRef = React.useRef(null);
  const deadlineMsRef = React.useRef(null);
  const clockOffsetMsRef = React.useRef(0);
  const clockOffsetKnownRef = React.useRef(false);
  const aiLoopIntervalRef = React.useRef(null);
  const [localStream, setLocalStream] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(true);
  const [ufmStrikeCount, setUfmStrikeCount] = useState(0);
  const [proctorStatus, setProctorStatus] = useState('secure'); // 'secure' | 'warning' | 'alert'
  const [proctorStatusText, setProctorStatusText] = useState('AI Proctoring Active • Secure');
  const [isProctorLocked, setIsProctorLocked] = useState(false);
  const [lockReason, setLockReason] = useState('');
  const [unlockRequestSent, setUnlockRequestSent] = useState(false);
  const [isRejected, setIsRejected] = useState(false);
  const isProctorLockedRef = React.useRef(false);
  const isRejectedRef = React.useRef(false);
  const lockRequestedRef = React.useRef(false);
  const violationCountsRef = React.useRef(new Map());
  const draftRevisionRef = React.useRef(0);

  useEffect(() => {
    isProctorLockedRef.current = isProctorLocked;
  }, [isProctorLocked]);

  useEffect(() => {
    isRejectedRef.current = isRejected;
  }, [isRejected]);

  useEffect(() => {
    // Fallback: if the requestAnimationFrame in startCameraAndProctoring fired before the
    // video element was in the DOM, this effect retries after React has committed the render.
    const attach = () => {
      if (livePreviewVideoRef.current && localStreamRef.current &&
          livePreviewVideoRef.current.srcObject !== localStreamRef.current) {
        livePreviewVideoRef.current.srcObject = localStreamRef.current;
        livePreviewVideoRef.current.play().catch(() => {});
      }
    };
    attach();
    // Retry once after 200ms to cover race between async stream + React render
    const t = setTimeout(attach, 200);
    return () => clearTimeout(t);
  }, [localStream]);

  // Strict Fullscreen & Anti-Cheat Environment Listeners (enforced strictly per exam strict_mode flag)
  useEffect(() => {
    if (!exam) return undefined;
    if (!examProctorFlags.strictModeEnabled) {
      setIsFullscreen(true);
      return undefined;
    }

    const detectFullscreenState = () => {
      const hasFsElement = !!(
        document.fullscreenElement ||
        document.webkitFullscreenElement ||
        document.mozFullScreenElement ||
        document.msFullscreenElement
      );
      const isMobileDevice = /android|iphone|ipad|ipod/i.test(navigator.userAgent || '');
      const isDimensionFs = (
        (window.innerWidth >= (window.screen.availWidth - 25) && window.innerHeight >= (window.screen.availHeight - (isMobileDevice ? 100 : 35))) ||
        (window.innerWidth >= (window.screen.width - 35) && window.innerHeight >= (window.screen.height - (isMobileDevice ? 120 : 45)))
      );
      return hasFsElement || isDimensionFs || (isMobileDevice && document.visibilityState === 'visible');
    };

    let wasFullscreen = detectFullscreenState();

    const checkFullscreen = () => {
      const isFs = detectFullscreenState();
      setIsFullscreen(isFs);

      // Edge-triggered: fire once per true -> false transition instead of repeating every 1000ms
      if (wasFullscreen && !isFs && !isSubmittedRef.current) {
        setUfmStrikeCount(prev => {
          const next = prev + 1;
          logViolation('FULLSCREEN_EXITED_UFM', { strike: next, reason: 'Exited full screen security mode' });
          setWarningModalReason(`STRICT SECURITY ALERT (UFM Strike #${next}): Fullscreen mode was exited! Re-enter fullscreen immediately.`);
          setShowWarningModal(true);
          return next;
        });
      }
      wasFullscreen = isFs;
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden' && !isSubmittedRef.current) {
        setUfmStrikeCount(prev => {
          const next = prev + 1;
          logViolation('TAB_SWITCH_UFM', { strike: next, reason: 'Tab switched or backgrounded' });
          setWarningModalReason(`UFM VIOLATION (Strike #${next}): Tab switching or backgrounding detected! Return to exam window.`);
          setShowWarningModal(true);
          return next;
        });
      }
    };

    const handleBlur = () => {
      if (!isSubmittedRef.current) {
        setHasFocus(false);
        logViolation('WINDOW_BLUR_UFM', { reason: 'Exam window lost active focus' });
      }
    };

    const handleFocus = () => {
      setHasFocus(true);
    };

    const handleKeyBlock = (e) => {
      const k = (e.key || '').toLowerCase();
      const isDevToolsShortcut = 
        e.key === 'F12' ||
        (e.ctrlKey && e.shiftKey && ['i', 'j', 'c'].includes(k)) ||
        (e.metaKey && e.altKey && ['i', 'j', 'c'].includes(k)) ||
        (e.ctrlKey && ['u', 'p', 's', 'c', 'v'].includes(k));

      if (
        isDevToolsShortcut ||
        e.key === 'PrintScreen' ||
        e.metaKey ||
        (e.altKey && e.key === 'Tab')
      ) {
        e.preventDefault();
        e.stopPropagation();
        logViolation('KEYBOARD_SHORTCUT_BLOCKED_UFM', { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey });
        setWarningModalReason("Security Warning: Developer inspection shortcuts and hotkeys are prohibited. Incident logged.");
        setShowWarningModal(true);
        toast.warning("Developer tools shortcut blocked. Prohibited during examination.", { duration: 4000 });
      }
    };

    document.addEventListener('fullscreenchange', checkFullscreen);
    document.addEventListener('webkitfullscreenchange', checkFullscreen);
    document.addEventListener('mozfullscreenchange', checkFullscreen);
    document.addEventListener('MSFullscreenChange', checkFullscreen);
    window.addEventListener('resize', checkFullscreen);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('keydown', handleKeyBlock, { capture: true });

    // Periodic check every 1s so no resize/escape goes undetected
    const fsCheckInterval = setInterval(checkFullscreen, 1000);

    return () => {
      clearInterval(fsCheckInterval);
      document.removeEventListener('fullscreenchange', checkFullscreen);
      document.removeEventListener('webkitfullscreenchange', checkFullscreen);
      document.removeEventListener('mozfullscreenchange', checkFullscreen);
      document.removeEventListener('MSFullscreenChange', checkFullscreen);
      window.removeEventListener('resize', checkFullscreen);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('keydown', handleKeyBlock, { capture: true });
    };
  }, [exam, examProctorFlags.strictModeEnabled]);

  // Connection & Auto-save states
  const [draftId, setDraftId] = useState(null);
  const draftIdRef = React.useRef(null);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState(false);
  const [offlineQueuedCount, setOfflineQueuedCount] = useState(0);
  const [activeBroadcasts, setActiveBroadcasts] = useState([]);
  const [dismissedBroadcastIds, setDismissedBroadcastIds] = useState(() => new Set());

  // Subjective Upload & QR Portal States
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrModalQuestionId, setQrModalQuestionId] = useState(null);
  const [qrToken, setQrToken] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [qrExpiresAt, setQrExpiresAt] = useState(null);
  const [qrJti, setQrJti] = useState('');
  const [qrLoading, setQrLoading] = useState(false);

  // Direct Device Upload States
  const [directUploading, setDirectUploading] = useState(false);
  const [directUploadProgress, setDirectUploadProgress] = useState(0);
  const [directStatusMsg, setDirectStatusMsg] = useState('');
  const directFileInputRef = React.useRef(null);

  // High-Resolution Lightbox Viewer States
  const [lightboxImage, setLightboxImage] = useState(null);
  const [lightboxRotation, setLightboxRotation] = useState(0);
  const [lightboxZoom, setLightboxZoom] = useState(1);

  // Real-time Adaptive Proctoring Engine States
  const proctoringEngineRef = React.useRef(null);
  const alertDismissTimeoutRef = React.useRef(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const [currentAlertNotice, setCurrentAlertNotice] = useState(null);
  const [telemetryStats, setTelemetryStats] = useState({
    measuredFps: null,
    inferenceDurationMs: null,
    captureLatencyMs: null
  });

  // Section Tracking States
  const [sections, setSections] = useState([]);
  const [activeSection, setActiveSection] = useState("");

  // Security Locking States
  const [hasFocus, setHasFocus] = useState(true);

  const [imageError, setImageError] = useState(false);

  const current = (questions && questions.length > 0) ? (questions[currentIdx] || questions[0] || {}) : {};

  function getHeaders() {
    const token = getInMemoryExamSessionToken() || sessionTokenRef.current || '';
    const loginLogId = sessionStorage.getItem('loginLogId') || '';
    return {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}`, 'x-exam-session-token': token, 'x-session-token': token, 'x-student-session-token': token } : {}),
      'X-Session-ID': loginLogId,
      'X-HRTA-CSRF': '1',
      'X-CSRF-Token': csrfTokenRef.current
    };
  }

  const violationQueueRef = React.useRef([]);
  const [showWarningModal, setShowWarningModal] = useState(false);
  const [warningModalReason, setWarningModalReason] = useState("");

  // Synchronized state refs (decouples high-frequency timer ticks from useEffect cascades)
  const timeLeftRef = React.useRef(timeLeft);
  const timeSpentRef = React.useRef(timeSpent);
  const responsesRef = React.useRef(responses);
  const committedResponsesRef = React.useRef(committedResponses);
  const currentIdxRef = React.useRef(currentIdx);

  React.useEffect(() => { timeLeftRef.current = timeLeft; }, [timeLeft]);
  React.useEffect(() => { timeSpentRef.current = timeSpent; }, [timeSpent]);
  React.useEffect(() => { responsesRef.current = responses; }, [responses]);
  React.useEffect(() => { committedResponsesRef.current = committedResponses; }, [committedResponses]);
  React.useEffect(() => { currentIdxRef.current = currentIdx; }, [currentIdx]);

  // Dead-man's-switch liveness heartbeat: ensures server detects if browser telemetry is silently blocked
  React.useEffect(() => {
    if (!examId) return undefined;
    const sid = student?.id || sessionStorage.getItem("examStudentId") || sessionStorage.getItem("userId") || "";
    if (!sid) return undefined;
    const stop = startTelemetryHeartbeat({
      examId,
      studentId: sid,
      getTrackState: () => ({
        cameraTrackActive: Boolean(localStreamRef.current?.getVideoTracks?.().some((t) => t.readyState === "live" && t.enabled)),
        audioTrackActive: Boolean(localStreamRef.current?.getAudioTracks?.().some((t) => t.readyState === "live" && t.enabled))
      })
    });
    return () => {
      if (typeof stop === "function") stop();
    };
  }, [examId, student?.id]);

  const MAX_VIOLATION_QUEUE = 50;

  async function logViolation(action, details = {}) {
    const userId = sessionStorage.getItem("userId");
    const timestamp = new Date().toISOString();
    
    // 1. Add to client-side buffer queue for audit logs (capped to 50 items)
    violationQueueRef.current.push({
      user_id: userId || 'Unknown',
      user_role: 'student',
      display_name: studentRef.current?.full_name || 'Student',
      action,
      details: {
        exam_id: examId,
        exam_title: exam?.title,
        timestamp,
        ...details
      }
    });

    while (violationQueueRef.current.length > MAX_VIOLATION_QUEUE) {
      violationQueueRef.current.shift();
    }

    // 2. Directly send proctoring incident via unified replay-protected nonce + ephemeral HMAC client
    try {
      sendSequencedProctoringEvent({
        examId,
        studentId: userId || '',
        eventType: action,
        confidence: details.confidence || 0.88,
        metadata: {
          ...details,
          exam_title: exam?.title,
          timestamp
        },
        duration: details.duration || 0,
        technical_or_behavioral: details.technical_or_behavioral || (action.includes('DEVICE') || action.includes('NETWORK') || action.includes('SIGNALING') ? 'technical' : 'behavioral')
      }).catch(err => console.warn('[Proctoring Event Post Warning]', err?.message || err));
    } catch (e) {
      console.warn('[Proctoring Post Exception]', e.message);
    }
  }

  async function flushViolationQueue() {
    if (violationQueueRef.current.length === 0) return;
    const batch = [...violationQueueRef.current];
    violationQueueRef.current = []; // Clear local queue buffer

    try {
      const token = sessionTokenRef.current || '';
      const csrfSeed = token || await getCsrfSeed();
      const dynamicCsrf = await generateDynamicCsrf(csrfSeed);
      const res = await fetch(`${API_BASE_URL}/api/audit-log/batch`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
          'X-HRTA-CSRF': '1',
          'X-CSRF-Token': dynamicCsrf
        },
        body: JSON.stringify({ events: batch })
      });
      if (!res.ok) throw new Error("Batch insert response not OK");
    } catch (e) {
      console.warn("Failed to flush violation queue, restoring events to queue:", e);
      // Restore queued events to buffer for retry
      violationQueueRef.current = [...batch, ...violationQueueRef.current];
    }
  }

  async function triggerExamLock(reason) {
    setWarningModalReason(reason);
    setShowWarningModal(true);
    logViolation('PROCTORING_REVIEW_SIGNAL', { reason });

    try {
      const userId = sessionStorage.getItem("userId");
      if (userId) {
        const token = sessionTokenRef.current || '';
        const csrfSeed = token || await getCsrfSeed();
        const dynamicCsrf = await generateDynamicCsrf(csrfSeed);
        const response = await fetch(`${API_BASE_URL}/api/student/exams/${examId}/lock`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
            'X-HRTA-CSRF': '1',
            'X-CSRF-Token': dynamicCsrf
          },
          body: JSON.stringify({
            draftId: draftId || null,
            reason: reason
          })
        });
        if (!response.ok) {
          throw new Error(`Review flag request failed with status ${response.status}`);
        }
        const data = await response.json().catch(() => ({}));
        // Only lock the exam UI if an authenticated human proctor/admin explicitly locked the attempt;
        // client-reported signals never auto-disqualify or block honest candidates.
        if (data?.status === 'locked') {
          setIsProctorLocked(true);
          isProctorLockedRef.current = true;
        }
      }
    } catch (dbErr) {
      lockRequestedRef.current = false;
      console.warn("Failed to record proctor review flag to DB:", dbErr);
    }
  }

  async function executeSubmission(isAuto = false) {
    if (isSubmittingRef.current || isSubmittedRef.current) return;

    const targetDraftId = draftId || draftIdRef.current;
    if (!targetDraftId) {
      console.warn("[executeSubmission] Cannot submit without draftId, aborting submission attempt");
      if (!isAuto) {
        toast.error("Exam session initializing. Please wait a few seconds and try again.");
      }
      return;
    }

    isSubmittingRef.current = true;
    setSubmitting(true);
    try {
      const userId = sessionStorage.getItem("userId");
      if (!userId) throw new Error("No student session found.");
      const timerKey = `exam_start_time_${examId}`;

      // Automatically commit the current question's active selection if it exists in responses but not yet committed
      const finalCommittedResponses = { ...committedResponses };
      const currentQ = questions[currentIdx];
      if (currentQ && currentQ.id && responses[currentQ.id] !== undefined && responses[currentQ.id] !== null && responses[currentQ.id] !== "") {
        finalCommittedResponses[currentQ.id] = responses[currentQ.id];
      }

      // Call secure server-side scoring API
      const bodyPayload = JSON.stringify({
        draftId: targetDraftId,
        examId: examId,
        answers: finalCommittedResponses,
        timeSpent: timeSpent
      });

      const response = await apiClient('/api/submit-exam', {
        method: 'POST',
        body: bodyPayload,
      });

      const resData = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409 || resData.alreadySubmitted) {
          console.log('[ExamSubmission] Attempt already recorded as submitted.');
        } else {
          throw new Error(resData.error || 'Failed to submit exam.');
        }
      }

      // Mark as submitted to prevent UNEXPECTED_TAB_CLOSE logging
      isSubmittedRef.current = true;
      await clearQueuedOfflineDraft(examId, targetDraftId);

      // Complete active personal assignment if it exists
      try {
        await apiClient(`/api/student/exams/${examId}/complete-assignment`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
      } catch (e) {
        console.error("Error completing personal assignment:", e);
      }

      // Clear local auto-save cache, timers, biometric captures, and ephemeral exam tokens
      clearInMemoryAuthTokens({ keepMainSession: true });
      sessionTokenRef.current = '';
      const dlKey = `exam_deadline_${userId}_${examId}`;
      sessionStorage.removeItem(dlKey);
      localStorage.removeItem(dlKey);
      sessionStorage.removeItem(timerKey);
      localStorage.removeItem(timerKey);
      localStorage.removeItem(`exam_responses_${examId}_${userId}`);
      localStorage.removeItem(`exam_status_${examId}_${userId}`);
      sessionStorage.removeItem(`exam_responses_${examId}_${userId}`);
      sessionStorage.removeItem(`exam_status_${examId}_${userId}`);
      sessionStorage.removeItem('capturedFaceUrl');
      try {
        localStorage.removeItem('capturedFaceUrl');
        localStorage.removeItem('studentAppId');
      } catch (_) {}

      // Stop proctoring vision engine and warning banners immediately
      if (proctoringEngineRef.current) {
        proctoringEngineRef.current.stop();
        proctoringEngineRef.current = null;
      }
      setCurrentAlertNotice(null);
      setShowWarningModal(false);
      if (alertDismissTimeoutRef.current) {
        clearTimeout(alertDismissTimeoutRef.current);
        alertDismissTimeoutRef.current = null;
      }

      // Stop camera and microphone media tracks completely
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach(track => {
          track.stop();
          track.enabled = false;
        });
        localStreamRef.current = null;
      }

      // Stop screen sharing tracks completely
      if (screenStreamRef && screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach(track => {
          track.stop();
          track.enabled = false;
        });
        screenStreamRef.current = null;
      }

      if (peerConnectionRef.current) {
        peerConnectionRef.current.close();
        peerConnectionRef.current = null;
      }
      if (livekitRoomRef.current) {
        try { livekitRoomRef.current.disconnect(); } catch (_) {}
        livekitRoomRef.current = null;
      }
      if (proctorChannelRef.current) {
        supabase.removeChannel(proctorChannelRef.current);
        proctorChannelRef.current = null;
      }
      sessionStorage.removeItem("cameraGranted");

      if (!isAuto) toast.success("Examination responses saved and submitted successfully!");
      
      // Attempt exiting fullscreen when done
      try {
        if (document.exitFullscreen) document.exitFullscreen();
      } catch (e) {}

      navigate("/student/dashboard");
    } catch (err) {
      console.error("Submission failed:", err);
      isSubmittingRef.current = false;
      toast.error("Submission in progress. Please click Final Submit to confirm.");
    } finally {
      setSubmitting(false);
      setSubmitModalOpen(false);
    }
  }

  function handleAutoSubmit() {
    executeSubmission(true);
  }
  handleAutoSubmitRef.current = handleAutoSubmit;

  // Preload upcoming question images in the background to ensure instantaneous display
  useEffect(() => {
    if (!questions || questions.length === 0) return;
    
    // Preload next 3 questions
    const preloadRange = 3;
    for (let i = 1; i <= preloadRange; i++) {
      const nextIdx = currentIdx + i;
      if (nextIdx < questions.length) {
        const nextQ = questions[nextIdx];
        if (nextQ && nextQ.image_url && nextQ.image_url.trim() !== "" && nextQ.image_url !== "null") {
          const img = new Image();
          img.src = nextQ.image_url;
        }
        
        // Also preload option images if they exist in options
        if (nextQ && nextQ.options) {
          let parsedOptions = [];
          try {
            parsedOptions = typeof nextQ.options === 'string' ? JSON.parse(nextQ.options) : nextQ.options;
          } catch (e) {}
          
          if (Array.isArray(parsedOptions)) {
            parsedOptions.forEach(opt => {
              if (opt && typeof opt === 'object') {
                if (opt.image_url && opt.image_url.trim() !== "") {
                  const img = new Image();
                  img.src = opt.image_url;
                }
              } else if (typeof opt === 'string' && opt.trim() !== "") {
                try {
                  const parsed = JSON.parse(opt);
                  if (parsed.image_url && parsed.image_url.trim() !== "") {
                    const img = new Image();
                    img.src = parsed.image_url;
                  }
                } catch (e) {}
              }
            });
          }
        }
      }
    }
  }, [currentIdx, questions]);


  // Fetch Data: Student, Exam, Questions
  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      let userId = null;
      let role = null;
      let token = '';
      let studentRes = null;
      let examRes = null;
      let questionsRes = [];

      try {
        purgeLegacyPlaintextExamCaches();
        userId = sessionStorage.getItem("userId");
        role = sessionStorage.getItem("role");

        if (!userId || role !== "student") {
          navigate("/");
          return;
        }

        const facePending = sessionStorage.getItem('face_verification_pending') === 'true';
        const examToken = sessionStorage.getItem('examSessionToken') || '';
        if (facePending || examToken.startsWith('PARTIAL.')) {
          console.warn('[Security] Biometric face verification required before entering exam terminal.');
          navigate(`/student/exam/${examId}/verify-face`, { replace: true });
          return;
        }

        // Rehydrate HttpOnly cookie session -> scoped IndexedDB offline key material & CSRF seed
        const rehydrated = await rehydrateExamSession(examId, API_BASE_URL);
        if (rehydrated?.hasPartialExamToken && !rehydrated?.hasActiveExamToken && !getInMemoryExamSessionToken()) {
          navigate(`/student/exam/${examId}/verify-face`, { replace: true });
          return;
        }

        // Multi-strategy token resolution using in-memory vault + HttpOnly cookies
        token = getInMemoryExamSessionToken() || sessionTokenRef.current || '';
        if (!token) {
          try {
            token = await getAuthToken();
          } catch (e) {
            console.warn("[HRTA] Token resolution fallback failed:", e.message);
          }
        }
        sessionTokenRef.current = token;
        const seedForCsrf = token || rehydrated?.csrfSeed || await getCsrfSeed();
        await updateCsrfToken(seedForCsrf);

        // Helper: make an authenticated fetch with backoff for transient errors and fail-fast on terminal 4xx responses
        const resilientFetch = async (url, options = {}, retries = 4) => {
          let attempt = 1;
          for (; attempt <= retries; attempt++) {
            try {
              const currentToken = sessionTokenRef.current || token;
              const examSessionToken = getInMemoryExamSessionToken();
              const freshCsrf = await generateDynamicCsrf(currentToken || (await getCsrfSeed()));
              const headers = { 
                ...options.headers, 
                ...(currentToken ? { 'Authorization': `Bearer ${currentToken}` } : {}),
                'x-student-id': userId,
                'X-HRTA-CSRF': '1',
                'X-CSRF-Token': freshCsrf,
                ...(examSessionToken ? { 'x-exam-session-token': examSessionToken } : {})
              };
              if (options.body) headers['Content-Type'] = headers['Content-Type'] || 'application/json';

              const requestStartedAt = Date.now();
              const res = await fetch(url, { ...options, credentials: 'include', headers });
              const serverTimeMs = Number(res.headers.get('X-Server-Time-Ms'));
              if (Number.isFinite(serverTimeMs) && serverTimeMs > 0) {
                clockOffsetMsRef.current = serverTimeMs - ((requestStartedAt + Date.now()) / 2);
                clockOffsetKnownRef.current = true;
              }
              if (res.ok) return res.json();

              // On 401, attempt one Supabase token refresh before failing if still rejected
              if (res.status === 401 && attempt < retries) {
                console.warn(`[HRTA] 401 on attempt ${attempt} for ${url}, trying token refresh...`);
                try {
                  const freshToken = await getAuthToken();
                  if (freshToken && freshToken !== currentToken) {
                    token = freshToken;
                    sessionTokenRef.current = token;
                    await updateCsrfToken(token);
                    continue;
                  }
                } catch (refreshErr) {
                  console.warn("[HRTA] Token refresh failed:", refreshErr.message);
                }
              }

              // Parse error body for detailed message
              let errorBody = {};
              try { errorBody = await res.json(); } catch (e) {}
              const errMsg = errorBody.message || errorBody.error || `Server returned ${res.status}`;
              const err = new Error(errMsg);
              err.status = res.status;
              err.code = errorBody.code || null;
              err.nonRetryable = [400, 401, 403, 404, 409, 410, 422].includes(res.status);
              throw err;
            } catch (err) {
              if (err.nonRetryable || attempt === retries) throw err;
              console.warn('[HRTA] Fetch attempt failed:', attempt, String(url), err.message);
              const exponentialDelay = Math.min(8000, 1000 * (2 ** Math.max(0, attempt - 1)));
              await new Promise(r => setTimeout(r, exponentialDelay + Math.random() * 5000));
            }
          }
        };

        // Initialize/resume server-authoritative draft attempt FIRST so exam access & attemptNumber are verified before fetching questions
        const preflightData = await Promise.all([
          resilientFetch(`${API_BASE_URL}/api/student/profile?studentId=${userId}`),
          resilientFetch(`${API_BASE_URL}/api/student/exams/${examId}`)
        ]);

        studentRes = preflightData[0]?.student || preflightData[0]?.profile || preflightData[0] || {};
        examRes = preflightData[1]?.exam || preflightData[1] || {};
        const examProctorFlags = resolveExamProctoringFlags(examRes);
        const proctoringSettings = examRes?.proctoring_settings && typeof examRes.proctoring_settings === 'object'
          ? examRes.proctoring_settings
          : {};
        const webcamExempt = Boolean(proctoringSettings.webcamExempt || studentRes?.webcam_exempt || studentRes?.webcamExempt);
        const systemCheck = await runSystemCheckGate({
          apiBaseUrl: API_BASE_URL,
          requireCamera: examProctorFlags.proctoringEnabled && proctoringSettings.camera !== false && !webcamExempt,
          requireMicrophone: examProctorFlags.proctoringEnabled && proctoringSettings.microphone !== false
        });
        if (!systemCheck.ready) {
          throw new Error(`System check required before exam start: ${systemCheck.failures.join(' ')}`);
        }
        clockOffsetMsRef.current = systemCheck.clockOffsetMs;
        clockOffsetKnownRef.current = true;

        const draftData = await resilientFetch(`${API_BASE_URL}/api/student/exams/${examId}/draft`, {
          method: 'POST',
          body: JSON.stringify({
            startTime: sessionStorage.getItem(`exam_start_time_${examId}`) || Date.now().toString()
          })
        });
        const currentDraft = draftData.draft || null;
        if (!currentDraft?.id) {
          throw new Error(draftData.error || 'Unable to start or resume server exam draft.');
        }

        const durationMins = draftData.durationMinutes || examRes?.duration_minutes || 180;
        const attemptNum = draftData.attemptNumber || currentDraft.attempt_number || 1;

        const qPayload = await resilientFetch(
          `${API_BASE_URL}/api/student/exams/${examId}/questions?attemptNumber=${encodeURIComponent(attemptNum)}`
        );
        const qList = Array.isArray(qPayload)
          ? qPayload
          : (qPayload?.questions || qPayload?.data || []);
        questionsRes = qList;

        setStudent(studentRes);
        setExam(examRes);
        setQuestions(qList);

        // Group questions into sections based on 'topic' or fallback to 'subject'
        const secs = [];
        qList.forEach((q) => {
          const secName = (q.topic || examRes.subject || "Section A").toUpperCase().trim();
          if (!secs.includes(secName)) {
            secs.push(secName);
          }
        });
        setSections(secs);
        if (secs.length > 0) {
          setActiveSection(secs[0]);
        }

        setDraftId(currentDraft.id);
        draftIdRef.current = currentDraft.id;
        setAttemptNumber(attemptNum);

        // Authoritative persistent timer calculation against server draft deadline (never extend an expired draft forward)
        const deadlineKey = `exam_deadline_${userId}_${examId}`;
        const serverDeadlineMs = draftData.expiresAt
          ? new Date(draftData.expiresAt).getTime()
          : (currentDraft.started_at ? new Date(currentDraft.started_at).getTime() + durationMins * 60 * 1000 : NaN);
        const deadlineMs = (!isNaN(serverDeadlineMs) && serverDeadlineMs > 0)
          ? serverDeadlineMs
          : (Date.now() + durationMins * 60 * 1000);

        const serverNowMs = draftData.serverNow ? Date.parse(draftData.serverNow) : NaN;
        if (!clockOffsetKnownRef.current && Number.isFinite(serverNowMs)) {
          clockOffsetMsRef.current = serverNowMs - Date.now();
          clockOffsetKnownRef.current = true;
        }

        sessionStorage.setItem(deadlineKey, deadlineMs.toString());
        deadlineMsRef.current = deadlineMs;
        const initialRemaining = Math.max(0, Math.floor((deadlineMs - (Date.now() + clockOffsetMsRef.current)) / 1000));
        setTimeLeft(initialRemaining);

        // Log audit event: Start Exam
        try {
          await fetch(`${API_BASE_URL}/api/audit-log`, {
            method: 'POST',
            headers: getHeaders(),
            body: JSON.stringify({
              userId: userId,
              userRole: 'student',
              displayName: studentRes.full_name || 'Student',
              action: 'START_EXAM',
              details: {
                exam_id: examId,
                exam_title: examRes.title,
                draft_id: currentDraft?.id
              }
            })
          });
        } catch (auditErr) {
          console.error("Failed to write audit log for start exam:", auditErr);
        }

        // Only use the server draft plus the authenticated AES-GCM offline queue.
        // Legacy localStorage/sessionStorage answer caches are ignored and purged.
        const queuedOfflineDraft = currentDraft?.id ? await getQueuedOfflineDraft(examId, currentDraft.id) : null;
        const loadedResponses = {
          ...(currentDraft?.answers || {}),
          ...(queuedOfflineDraft?.answers || {})
        };

        if (currentDraft && currentDraft.question_statuses) {
          setTimeSpent(prev => ({ ...currentDraft.question_statuses, ...prev }));
        }

        setResponses(loadedResponses);
        setCommittedResponses(loadedResponses);
        const loadedStatus = {};
        questionsRes.forEach((q) => {
          const hasAns = loadedResponses[q.id] !== undefined && loadedResponses[q.id] !== null && loadedResponses[q.id] !== "";
          loadedStatus[q.id] = hasAns ? "answered" : "notVisited";
        });
        if (questionsRes.length > 0 && loadedStatus[questionsRes[0].id] === "notVisited") {
          loadedStatus[questionsRes[0].id] = "notAnswered";
        }

        setStatus(loadedStatus);

      } catch (err) {
        console.error("Error loading exam data:", err);
        setLoadError(err.message || "Failed to load exam data. Please check your connection and try again.");
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [examId, navigate]);

  // Real-time Subjective Image Upload & Sync Listener
  useEffect(() => {
    if (!draftId) return;

    const draftChannelName = `exam_draft_${draftId}`;
    const draftChannel = supabase.channel(draftChannelName)
      .on('broadcast', { event: 'SUBJECTIVE_IMAGE_UPLOADED' }, (payload) => {
        const { questionId, image } = payload.payload || {};
        if (questionId && image) {
          setResponses(prev => {
            const curr = (prev && prev[questionId] && typeof prev[questionId] === 'object')
              ? prev[questionId]
              : { type: 'subjective', text: typeof prev?.[questionId] === 'string' ? prev[questionId] : '', images: [] };
            const existingImgs = Array.isArray(curr.images) ? curr.images : [];
            if (existingImgs.some(img => img.id === image.id || (img.idempotency_key && img.idempotency_key === image.idempotency_key))) {
              return prev;
            }
            const updatedImgs = [...existingImgs, image];
            const updatedSubj = {
              ...curr,
              type: 'subjective',
              images: updatedImgs,
              updated_at: new Date().toISOString()
            };
            const nextResp = { ...prev, [questionId]: updatedSubj };
            setCommittedResponses(nextResp);
            return nextResp;
          });
          toast.success(`📄 Page ${image.page_number} uploaded successfully via Mobile QR!`);
        }
      })
      .on('broadcast', { event: 'SUBJECTIVE_IMAGE_DELETED' }, (payload) => {
        const { questionId, imageId } = payload.payload || {};
        if (questionId && imageId) {
          setResponses(prev => {
            const curr = prev?.[questionId] || { type: 'subjective', text: '', images: [] };
            const existingImgs = Array.isArray(curr.images) ? curr.images : [];
            const remaining = existingImgs
              .filter(img => img.id !== imageId)
              .map((img, idx) => ({ ...img, page_number: idx + 1 }));
            const updatedSubj = {
              ...curr,
              type: 'subjective',
              images: remaining,
              updated_at: new Date().toISOString()
            };
            const nextResp = { ...prev, [questionId]: updatedSubj };
            setCommittedResponses(nextResp);
            return nextResp;
          });
        }
      })
      .subscribe();

    return () => {
      supabase.removeChannel(draftChannel);
    };
  }, [draftId, examId]);

  // Camera & Microphone Capture & Live WebRTC Proctoring Signaling System
  useEffect(() => {
    const userId = sessionStorage.getItem("userId");
    if (!userId || !exam) return;

    const { proctoringEnabled: isProctoringActive, aiProctoringEnabled: isAiProctoringActive } = resolveExamProctoringFlags(exam);

    if (!isProctoringActive) {
      console.log("[HRTA Proctor] Proctoring disabled for this exam; skipping camera initialization.");
      return;
    }

    let stream = null;
    let pollingInterval = null;
    const channelName = `exam_proctor_${userId}`;
    console.log(`[HRTA Proctor] Student joining signaling channel: "${channelName}"`);
    const channel = supabase.channel(channelName, {
      config: {
        broadcast: { self: false, ack: false },
        presence: { key: '' }
      }
    });
    proctorChannelRef.current = channel;

    function getActiveStream() {
      return new Promise((resolve) => {
        if (localStreamRef.current) {
          resolve(localStreamRef.current);
          return;
        }
        if (activeStreamCheckIntervalRef.current) clearInterval(activeStreamCheckIntervalRef.current);
        if (activeStreamTimeoutRef.current) clearTimeout(activeStreamTimeoutRef.current);
        activeStreamCheckIntervalRef.current = setInterval(() => {
          if (localStreamRef.current) {
            clearInterval(activeStreamCheckIntervalRef.current);
            activeStreamCheckIntervalRef.current = null;
            if (activeStreamTimeoutRef.current) {
              clearTimeout(activeStreamTimeoutRef.current);
              activeStreamTimeoutRef.current = null;
            }
            resolve(localStreamRef.current);
          }
        }, 200);
        activeStreamTimeoutRef.current = setTimeout(() => {
          if (activeStreamCheckIntervalRef.current) {
            clearInterval(activeStreamCheckIntervalRef.current);
            activeStreamCheckIntervalRef.current = null;
          }
          activeStreamTimeoutRef.current = null;
          resolve(null);
        }, 10000);
      });
    }

    function setupTrackListeners(activeStream) {
      if (!activeStream) return;
      activeStream.getTracks().forEach((track) => {
        track.onended = () => {
          if (!isSubmittedRef.current) {
            setCameraAccessLost(true);
            cameraAccessLostRef.current = true;
            logViolation('DEVICE_LOST', { track_label: track.label, kind: track.kind });
          }
        };
        track.onmute = () => {
          if (!isSubmittedRef.current) {
            setCameraAccessLost(true);
            cameraAccessLostRef.current = true;
            logViolation('DEVICE_MUTED', { track_label: track.label, kind: track.kind });
          }
        };
        track.onunmute = () => {
          const allHealthy = activeStream.getTracks().every(t => t.readyState === 'live' && t.enabled && !t.muted);
          if (allHealthy) {
            setCameraAccessLost(false);
            cameraAccessLostRef.current = false;
          }
        };
      });
    }

    async function setupLiveKitPublisher(activeStream, currentScreen) {
      if (livekitRoomRef.current && (livekitRoomRef.current.state === 'connected' || livekitRoomRef.current.state === 'connecting')) {
        return true;
      }
      if (livekitReconnectInFlightRef.current) {
        return false;
      }
      livekitReconnectInFlightRef.current = true;
      const scheduleLivekitRetry = () => {
        livekitReconnectAttemptsRef.current += 1;
        const exponentialDelay = Math.min(8000, 1000 * (2 ** Math.min(3, livekitReconnectAttemptsRef.current - 1)));
        livekitNextRetryAtRef.current = Date.now() + exponentialDelay + Math.random() * 5000;
      };
      try {
        const token = (
          sessionTokenRef.current ||
          sessionStorage.getItem('examSessionToken') ||
          sessionStorage.getItem('studentSessionToken') ||
          sessionStorage.getItem('sessionToken') ||
          ''
        );
        const headers = getHeaders();
        if (token && !headers['Authorization']) {
          headers['Authorization'] = `Bearer ${token}`;
        }
        const resp = await fetch(`${API_BASE_URL}/api/webrtc/livekit-token`, {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({ examId, token })
        });
        if (!resp.ok) {
          const errData = await resp.json().catch(() => ({}));
          console.warn("[HRTA LiveKit] Token request returned status:", resp.status, errData);
          scheduleLivekitRetry();
          return false;
        }
        const data = await resp.json();
        if (!data.token || !data.url) {
          scheduleLivekitRetry();
          return false;
        }

        console.log("[HRTA LiveKit] Connecting to room:", data.room);
        const room = new Room({
          adaptiveStream: true,
          dynacast: true,
          videoCaptureDefaults: {
            resolution: { width: 640, height: 480, frameRate: 15 }
          }
        });

        await room.connect(data.url, data.token);
        livekitRoomRef.current = room;
        livekitNextRetryAtRef.current = 0;
        livekitReconnectAttemptsRef.current = 0;
        console.log("[HRTA LiveKit] Connected to LiveKit room:", data.room);

        // If a P2P fallback connection was active while SFU was recovering, tear it down to avoid double encoding
        if (peerConnectionRef.current) {
          try { peerConnectionRef.current.close(); } catch (_) {}
          peerConnectionRef.current = null;
          isConnectingRef.current = false;
        }

        // Publish candidate camera video (simulcast enabled for grid LOW / spotlight HIGH) & microphone audio
        if (activeStream) {
          const videoTrack = activeStream.getVideoTracks().find(t => t.readyState === 'live') || activeStream.getVideoTracks()[0];
          if (videoTrack) {
            try {
              await room.localParticipant.publishTrack(videoTrack, {
                name: 'camera',
                source: Track.Source.Camera,
                simulcast: true
              });
              console.log("[HRTA LiveKit] Camera video track published (simulcast enabled).");
            } catch (e) {
              console.warn("[HRTA LiveKit] Failed to publish camera video track:", e);
            }
          }
          const audioTrack = activeStream.getAudioTracks().find(t => t.readyState === 'live') || activeStream.getAudioTracks()[0];
          if (audioTrack) {
            try {
              await room.localParticipant.publishTrack(audioTrack, {
                name: 'microphone',
                source: Track.Source.Microphone
              });
              console.log("[HRTA LiveKit] Microphone audio track published.");
            } catch (e) {
              console.warn("[HRTA LiveKit] Failed to publish audio track:", e);
            }
          }
        }

        // Publish candidate screen share if active
        const screenStreamToUse = currentScreen || screenStreamRef.current;
        if (screenStreamToUse) {
          const screenTrack = screenStreamToUse.getVideoTracks().find(t => t.readyState === 'live') || screenStreamToUse.getVideoTracks()[0];
          if (screenTrack) {
            try {
              await room.localParticipant.publishTrack(screenTrack, {
                name: 'screen',
                source: Track.Source.ScreenShare,
                simulcast: false
              });
              console.log("[HRTA LiveKit] Screen share track published.");
            } catch (e) {
              console.warn("[HRTA LiveKit] Failed to publish screen share track:", e);
            }
          }
        }

        room.on(RoomEvent.Disconnected, () => {
          console.warn("[HRTA LiveKit] Candidate disconnected from LiveKit room.");
          if (livekitRoomRef.current === room) {
            livekitRoomRef.current = null;
          }
          scheduleLivekitRetry();
        });

        return true;
      } catch (err) {
        console.warn("[HRTA LiveKit] Setup failed, will use P2P fallback:", err.message);
        scheduleLivekitRetry();
        return false;
      } finally {
        livekitReconnectInFlightRef.current = false;
      }
    }

    async function setupPeerConnection() {
      if (peerConnectionRef.current) return;
      const activeStream = await getActiveStream();
      const currentScreen = screenStreamRef.current;

      // Independent Multi-Stream Pipe: proceed if ANY media track (camera, audio, or screen) exists
      if (!activeStream && !currentScreen) {
        console.warn("[HRTA Proctor] No media tracks (camera/mic/screen) available yet. Waiting for stream initialization.");
        isConnectingRef.current = false;
        return;
      }

      let iceServers = [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" },
        { urls: "stun:stun2.l.google.com:19302" }
      ];

      try {
        const configResp = await fetch(`${API_BASE_URL}/api/webrtc-config`, {
          headers: getHeaders()
        });
        if (configResp.ok) {
          const configData = await configResp.json();
          if (configData && configData.iceServers && configData.iceServers.length > 0) {
            iceServers = configData.iceServers;
          }
        }
      } catch (configErr) {
        console.warn("[HRTA Proctor] Failed to fetch WebRTC config, using STUN fallback:", configErr);
      }

      const pc = new RTCPeerConnection({ iceServers });
      peerConnectionRef.current = pc;
      console.log("[HRTA Proctor] RTCPeerConnection created with WebRTC config.");

      pc.onconnectionstatechange = () => {
        console.log("[HRTA Proctor] WebRTC Connection State Changed:", pc.connectionState);
        if (pc.connectionState === "connected") {
          fetch(`${API_BASE_URL}/api/audit-log`, {
            method: 'POST',
            headers: getHeaders(),
            body: JSON.stringify({
              userId: userId || 'Unknown',
              userRole: 'student',
              displayName: studentRef.current?.full_name || 'Student',
              action: 'SIGNALING_ESTABLISHED',
              details: { exam_id: examId, connection_state: pc.connectionState }
            })
          }).catch(err => console.warn("Failed to audit SIGNALING_ESTABLISHED:", err));
        } else if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
          if (!isSubmittedRef.current) {
            fetch(`${API_BASE_URL}/api/audit-log`, {
              method: 'POST',
              headers: getHeaders(),
              body: JSON.stringify({
                userId: userId || 'Unknown',
                userRole: 'student',
                displayName: studentRef.current?.full_name || 'Student',
                action: 'STREAM_DISCONNECTED',
                details: { exam_id: examId, connection_state: pc.connectionState }
              })
            }).catch(err => console.warn("Failed to audit STREAM_DISCONNECTED:", err));
          }
        }
      };

      // 1. Add Camera & Microphone tracks independently
      if (activeStream) {
        activeStream.getTracks().forEach((track) => {
          try { pc.addTrack(track, activeStream); } catch (_) {}
        });
      }

      // 2. Add Entire Screen Share tracks independently
      if (currentScreen) {
        currentScreen.getTracks().forEach((track) => {
          try { pc.addTrack(track, currentScreen); } catch (_) {}
        });
      }

      pc.onicecandidate = async (event) => {
        if (event.candidate && sharedKeyRef.current) {
          const encryptedCand = await encryptPayload(event.candidate, sharedKeyRef.current);
          fetch(`${API_BASE_URL}/api/webrtc-signal/student-ice`, {
            method: 'POST',
            headers: getHeaders(),
            body: JSON.stringify({ candidate: encryptedCand })
          }).catch(e => console.warn("Failed to send student ICE candidate:", e));
        }
      };

      console.log("[HRTA Proctor] Creating SDP offer...");
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      // Encrypt offer E2E
      const encryptedOffer = await encryptPayload(offer, sharedKeyRef.current);
      await fetch(`${API_BASE_URL}/api/webrtc-signal/offer`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({ offer: encryptedOffer })
      });
      console.log("[HRTA Proctor] Encrypted SDP offer sent to backend.");
      isConnectingRef.current = false;
    }

    // Offscreen elements for pixel brightness analysis
    const offscreenVideo = document.createElement('video');
    offscreenVideo.muted = true;
    offscreenVideo.playsInline = true;

    const offscreenCanvas = document.createElement('canvas');
    offscreenCanvas.width = 64;
    offscreenCanvas.height = 48;
    const canvasCtx = offscreenCanvas.getContext('2d');

    async function startCameraAndProctoring() {
      try {
        // Robust acquisition with retry loop in case device was recently released by instructions page
        let acquired = false;
        let attempts = 0;
        
        while (!acquired && attempts < 3) {
          attempts++;
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: { width: 640, height: 480, frameRate: 15 },
              audio: { echoCancellation: true, noiseSuppression: true }
            });
            acquired = true;
          } catch (err) {
            console.warn(`[startCameraAndProctoring] Attempt ${attempts} failed:`, err.message);
            // Fallback attempt: video only without audio constraints
            try {
              stream = await navigator.mediaDevices.getUserMedia({
                video: { width: 640, height: 480, frameRate: 15 }
              });
              acquired = true;
            } catch (_) {}
            
            if (!acquired && attempts < 3) {
              await new Promise(r => setTimeout(r, 300));
            }
          }
        }

        // Fallback: If camera video failed, attempt audio-only so SuperAdmin gets audio feed
        if (!stream) {
          try {
            console.warn("[startCameraAndProctoring] Failing back to audio-only capture...");
            stream = await navigator.mediaDevices.getUserMedia({
              audio: { echoCancellation: true, noiseSuppression: true }
            });
            logViolation('CAMERA_FALLBACK_AUDIO_ONLY', { reason: 'Camera device busy or denied' });
          } catch (audioErr) {
            console.warn("[startCameraAndProctoring] Audio-only capture failed:", audioErr.message);
          }
        }

        if (stream) {
          localStreamRef.current = stream;
          setLocalStream(stream);

          // Attach to live preview video element immediately
          requestAnimationFrame(() => {
            if (livePreviewVideoRef.current) {
              livePreviewVideoRef.current.srcObject = stream;
              livePreviewVideoRef.current.play().catch(() => {});
            }
          });

          // Bind stream to offscreen video element for frame analysis if video track exists
          if (stream.getVideoTracks().length > 0) {
            offscreenVideo.srcObject = stream;
            offscreenVideo.play().catch(e => console.warn("Offscreen video play failed:", e));
          }

          setupTrackListeners(stream);
          setupLiveKitPublisher(stream, screenStreamRef.current).catch(() => {});
        } else {
          logViolation('MEDIA_DEVICE_UNAVAILABLE', { reason: 'No media streams could be acquired' });
        }

        // Require live Entire Screen sharing on desktop proctored exams unless explicitly disabled in policy
        const isDesktopScreenCapable =
          typeof navigator !== 'undefined' &&
          !!navigator.mediaDevices?.getDisplayMedia &&
          !/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || '');
        if (isDesktopScreenCapable && !screenStreamRef.current && !isSubmittedRef.current) {
          let screenRequired = exam?.proctoring_settings?.screenRequired !== false;
          try {
            const polResp = await fetch(`${API_BASE_URL}/api/proctoring/policy/${examId}`, { headers: getHeaders() });
            if (polResp.ok) {
              const polData = await polResp.json();
              if (polData?.policy?.screenRequired === false) screenRequired = false;
            }
          } catch (_) {}
          if (screenRequired && !screenStreamRef.current && !isSubmittedRef.current) {
            screenAccessLostRef.current = true;
            setScreenAccessLost(true);
          }
        }

        // Start AI Vision & Acoustic Engine only when AI proctoring is enabled on this exam
        if (proctoringEngineRef.current) {
          proctoringEngineRef.current.stop();
          proctoringEngineRef.current = null;
        }

        if (isAiProctoringActive) {
          setProctorStatusText('AI Proctoring Active • Secure');
          const engine = new ProctoringEngine({
            examId,
            studentId: userId,
            targetFps: 4, // Configurable adaptive scheduler (empirically tested, responsive & stable)
            onStudentAlert: (event) => {
              setCurrentAlertNotice(event);
              setProctorStatus('alert');
              const msg = event.message || `Proctoring Notice: ${event.eventType.replace(/_/g, ' ')}`;
              
              // Play gentle subtle notification audio cue via Web Audio API
              try {
                if (typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext)) {
                  const AudioCtx = window.AudioContext || window.webkitAudioContext;
                  const audioCtx = new AudioCtx();
                  const osc = audioCtx.createOscillator();
                  const gain = audioCtx.createGain();
                  osc.type = 'sine';
                  osc.frequency.setValueAtTime(587.33, audioCtx.currentTime); // D5
                  osc.frequency.exponentialRampToValueAtTime(880, audioCtx.currentTime + 0.12); // A5
                  gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
                  gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.25);
                  osc.connect(gain);
                  gain.connect(audioCtx.destination);
                  osc.start();
                  osc.stop(audioCtx.currentTime + 0.25);
                }
              } catch (_) {}

              // Auto-dismiss warning automatically after 4.5 seconds
              if (alertDismissTimeoutRef.current) clearTimeout(alertDismissTimeoutRef.current);
              alertDismissTimeoutRef.current = setTimeout(() => {
                setCurrentAlertNotice(null);
                setProctorStatus('secure');
              }, 4500);

              const eventType = String(event.eventType || '').toUpperCase();
              const eventCount = (violationCountsRef.current.get(eventType) || 0) + 1;
              violationCountsRef.current.set(eventType, eventCount);
              
              // Only verified CRITICAL security breaches (confirmed multiple persons, confirmed phone) display a blocking modal.
              if (event.severity === 'CRITICAL' && (eventType.includes('PHONE') || eventType.includes('MULTIPLE'))) {
                setWarningModalReason(`Proctoring Alert: ${msg} (Event logged for invigilators)`);
                setShowWarningModal(true);
              }
            },
            onSuperAdminBroadcast: (event) => {
              if (proctorChannelRef.current) {
                sendRealtimeBroadcast(proctorChannelRef.current, 'signal', {
                    type: 'PROCTORING_VIOLATION',
                    sender: 'student',
                    data: {
                      studentName: studentRef.current?.full_name || 'Candidate',
                      reason: event.eventType,
                      eventType: event.eventType,
                      confidence: event.confidence,
                      duration: event.duration,
                      metadata: event.metadata
                    }
                  }).catch(err => console.warn("Failed to send PROCTORING_VIOLATION signal:", err));
              }
              logViolation(event.eventType, {
                confidence: event.confidence,
                duration: event.duration,
                technical_or_behavioral: event.technical_or_behavioral,
                ...event.metadata
              });
            },
            onAudioLevel: (lvl) => {
              setAudioLevel(lvl);
            },
            onTelemetryUpdate: (stats) => {
              setTelemetryStats(stats);
            }
          });

          proctoringEngineRef.current = engine;
          engine.start({
            videoElement: () => (livePreviewVideoRef.current && livePreviewVideoRef.current.videoWidth > 0) ? livePreviewVideoRef.current : offscreenVideo,
            mediaStream: stream
          });
        } else {
          setProctorStatusText('Live Proctoring Active • Secure');
        }

        // Security & Health Background Scheduler (Runs every 2 seconds)
        let prevFramesSent = null;
        let consecutiveFrozenChecks = 0;
        let ticks = 0;
        let cameraRetryLoading = false;

        pollingInterval = setInterval(async () => {
          if (isSubmittedRef.current) {
            return;
          }

          ticks++;

          // 1. Flush client-side violation queue
          if (violationQueueRef.current.length > 0) {
            await flushViolationQueue();
          }

          // 2. Heartbeat check & ping to backend every 5 seconds (every ~2-3 ticks)
          if (ticks % 2 === 0) {
            try {
              const token = sessionTokenRef.current || sessionStorage.getItem('studentSessionToken') || '';
              await fetch(`${API_BASE_URL}/api/exam-heartbeat`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ examId, status: navigator.onLine ? 'online' : 'offline' })
              });
            } catch (heartbeatErr) {
              console.warn("[Scheduler] Heartbeat ping failed:", heartbeatErr.message);
            }
          }

          const activeStream = localStreamRef.current || stream;

          // 3. Connection Health checking for tracks
          let streamHealthy = true;
          if (activeStream) {
            const tracks = activeStream.getTracks();
            if (tracks.length === 0) {
              streamHealthy = false;
            } else {
              for (const track of tracks) {
                if (track.readyState !== 'live' || !track.enabled || track.muted) {
                  streamHealthy = false;
                  break;
                }
              }
            }
          } else {
            streamHealthy = false;
          }

          // Flag access lost if tracks are unhealthy
          if (!streamHealthy && !cameraAccessLostRef.current) {
            setCameraAccessLost(true);
            cameraAccessLostRef.current = true;
            logViolation('DEVICE_LOST', { reason: 'Media tracks failed connection health check', technical_or_behavioral: 'technical' });
          }

          // Self-Healing background reconnect if media tracks are lost
          if (cameraAccessLostRef.current && !cameraRetryLoading) {
            cameraRetryLoading = true;
            console.log("[Connection Health] Media tracks unhealthy. Triggering automatic background reconnect...");
            navigator.mediaDevices.getUserMedia({
              video: { width: 640, height: 480, frameRate: 15 },
              audio: { echoCancellation: true, noiseSuppression: true }
            }).then(async (newStream) => {
              localStreamRef.current = newStream;
              offscreenVideo.srcObject = newStream;
              offscreenVideo.play().catch(e => console.warn("Offscreen video play failed:", e));
              // Re-attach preview feed after reconnect
              if (livePreviewVideoRef.current) {
                livePreviewVideoRef.current.srcObject = newStream;
                livePreviewVideoRef.current.play().catch(() => {});
              }
              // Republish recovered tracks to LiveKit SFU & P2P fallback
              await republishMediaTracksToLiveKit(newStream);
              if (peerConnectionRef.current) {
                peerConnectionRef.current.getSenders().forEach((sender) => {
                  if (!sender.track) return;
                  if (sender.track.kind === 'video') {
                    const v = newStream.getVideoTracks()[0];
                    if (v) sender.replaceTrack(v).catch(() => {});
                  } else if (sender.track.kind === 'audio') {
                    const a = newStream.getAudioTracks()[0];
                    if (a) sender.replaceTrack(a).catch(() => {});
                  }
                });
              }
              setCameraAccessLost(false);
              cameraAccessLostRef.current = false;
              logViolation('DEVICE_RESTORED', { reason: 'Automatic background track reconnect succeeded', technical_or_behavioral: 'technical' });
            }).catch(err => {
              console.warn("[Connection Health] Background camera reconnect attempt failed:", err.message);
            }).finally(() => {
              cameraRetryLoading = false;
            });
          }

          // Skip sensor checking if camera access is currently lost or proctor locked
          if (cameraAccessLostRef.current || isProctorLockedRef.current || isRejectedRef.current || !activeStream) {
            return;
          }

          // 4. Property checks (Hardware/OS mute sliders, console hacks)
          const tracks = activeStream.getTracks();
          for (const track of tracks) {
            if (track.readyState !== 'live' || !track.enabled || track.muted) {
              setCameraAccessLost(true);
              cameraAccessLostRef.current = true;
              logViolation('DEVICE_LOST', { 
                reason: `Track ${track.kind} inactive during periodic check`, 
                readyState: track.readyState, 
                enabled: track.enabled, 
                muted: track.muted,
                technical_or_behavioral: 'technical'
              });
              return;
            }
          }

          // 5. Frozen Frame analysis (Anti-Still Photo / Virtual Camera Bypass loops)
          if (peerConnectionRef.current && peerConnectionRef.current.connectionState === "connected") {
            try {
              const statsReport = await peerConnectionRef.current.getStats();
              let foundVideoStats = false;
              statsReport.forEach((report) => {
                if (report.type === "outbound-rtp" && report.kind === "video") {
                  foundVideoStats = true;
                  const currentFramesSent = report.framesSent || 0;
                  if (prevFramesSent !== null && currentFramesSent === prevFramesSent) {
                    consecutiveFrozenChecks++;
                    if (consecutiveFrozenChecks >= 4) {
                      logViolation('FROZEN_VIDEO_FEED', { note: 'Outbound video framesSent frozen for 12s+', technical_or_behavioral: 'behavioral' });
                      consecutiveFrozenChecks = 0;
                    }
                  } else {
                    consecutiveFrozenChecks = 0;
                  }
                  prevFramesSent = currentFramesSent;
                }
              });
              if (!foundVideoStats) {
                prevFramesSent = null;
              }
            } catch (statsErr) {
              console.warn("Error reading WebRTC stats:", statsErr);
            }
          } else {
            prevFramesSent = null;
            consecutiveFrozenChecks = 0;
          }
        }, 2000 + Math.floor(Math.random() * 1000));

        // Lazily initialize ECDH signaling keys ONLY when LiveKit SFU is unavailable and P2P fallback is needed
        async function ensureP2PSignalingReady() {
          if (!ownKeyPairRef.current) {
            ownKeyPairRef.current = await generateECDHKeyPair();
          }
          if (!studentPubkeyRegisteredRef.current) {
            try {
              const jwkPub = await exportPublicKey(ownKeyPairRef.current.publicKey);
              const regResp = await fetch(`${API_BASE_URL}/api/webrtc-signal/student-pubkey`, {
                method: 'POST',
                headers: getHeaders(),
                body: JSON.stringify({ pubkey: jwkPub })
              });
              if (regResp.ok) {
                studentPubkeyRegisteredRef.current = true;
                const regData = await regResp.json();
                if (regData.adminPubkey) {
                  console.log("[HRTA Proctor] E2E shared key derived for P2P fallback.");
                  const pubStr = typeof regData.adminPubkey === 'string' ? regData.adminPubkey : JSON.stringify(regData.adminPubkey);
                  const peerKey = await importPeerPublicKey(regData.adminPubkey);
                  sharedKeyRef.current = await deriveSharedKey(ownKeyPairRef.current.privateKey, peerKey);
                  lastAdminPubkeyRef.current = pubStr;
                }
              }
            } catch (regErr) {
              console.warn("[HRTA Proctor] Failed to register P2P public key. Will retry if SFU remains unavailable.", regErr);
            }
          }
        }

        // SFU-first self-healing & P2P fallback polling loop
        pollIntervalRef.current = setInterval(async () => {
          try {
            if (isSubmittedRef.current || isRejectedRef.current) return;

            // 1. Primary path: LiveKit SFU. If SFU is connected, skip all P2P HTTP polling completely.
            if (livekitRoomRef.current && livekitRoomRef.current.state === 'connected') {
              return;
            }

            // Attempt self-healing LiveKit SFU reconnect (with backoff) before falling back to P2P
            if (
              !livekitRoomRef.current &&
              !livekitReconnectInFlightRef.current &&
              Date.now() >= livekitNextRetryAtRef.current &&
              (localStreamRef.current || screenStreamRef.current) &&
              !isSubmittingRef.current
            ) {
              const sfuConnected = await setupLiveKitPublisher(localStreamRef.current, screenStreamRef.current).catch(() => false);
              if (sfuConnected) {
                return;
              }
            }

            // 2. P2P Fallback Path (only executes when LiveKit SFU is unavailable/disconnected)
            await ensureP2PSignalingReady();
            if (!ownKeyPairRef.current) return;

            // Resolve shared key if not done
            if (!sharedKeyRef.current) {
              const pResp = await fetch(`${API_BASE_URL}/api/webrtc-signal/admin-pubkey`, {
                headers: getHeaders()
              });
              if (!pResp.ok) return;
              const pData = await pResp.json();
              if (pData.adminPubkey) {
                console.log("[HRTA Proctor] E2E shared key derived from poll.");
                const pubStr = typeof pData.adminPubkey === 'string' ? pData.adminPubkey : JSON.stringify(pData.adminPubkey);
                const peerKey = await importPeerPublicKey(pData.adminPubkey);
                sharedKeyRef.current = await deriveSharedKey(ownKeyPairRef.current.privateKey, peerKey);
                lastAdminPubkeyRef.current = pubStr;
              } else {
                return; // wait for admin public key
              }
            }

            // Poll student signal queue (SDP Answer, admin ICE candidates, adminConnected flag)
            const pollResp = await fetch(`${API_BASE_URL}/api/webrtc-signal/poll-student`, {
              headers: getHeaders()
            });
            if (!pollResp.ok) return;
            const pollData = await pollResp.json();

            // Self-healing: Check if admin public key changed (admin refreshed or new admin session)
            const currentAdminPubStr = pollData.adminPubkey ? (typeof pollData.adminPubkey === 'string' ? pollData.adminPubkey : JSON.stringify(pollData.adminPubkey)) : null;
            if (currentAdminPubStr && currentAdminPubStr !== lastAdminPubkeyRef.current) {
              console.log("[HRTA Proctor] Admin public key changed on reconnect; resetting P2P WebRTC.");
              lastAdminPubkeyRef.current = currentAdminPubStr;

              if (peerConnectionRef.current) {
                try { peerConnectionRef.current.close(); } catch (e) {}
                peerConnectionRef.current = null;
                isConnectingRef.current = false;
              }

              try {
                const peerKey = await importPeerPublicKey(pollData.adminPubkey);
                sharedKeyRef.current = await deriveSharedKey(ownKeyPairRef.current.privateKey, peerKey);
              } catch (e) {
                console.error("[HRTA Proctor] Failed to derive new shared key:", e);
                sharedKeyRef.current = null;
              }
            }

            // Self-healing: if P2P connection failed or disconnected, clear it to trigger a new offer
            if (peerConnectionRef.current && (peerConnectionRef.current.connectionState === "failed" || peerConnectionRef.current.connectionState === "disconnected")) {
              console.log("[HRTA Proctor] WebRTC P2P disconnected; clearing peer connection to retry.");
              try { peerConnectionRef.current.close(); } catch (e) {}
              peerConnectionRef.current = null;
              isConnectingRef.current = false;
            }

            // Admin requested connection — only use P2P fallback if LiveKit is NOT active
            if (pollData.adminConnected && !peerConnectionRef.current && !isConnectingRef.current && !livekitRoomRef.current) {
              isConnectingRef.current = true;
              console.log("[HRTA Proctor] Admin connected signal received. Starting WebRTC P2P fallback connection...");
              await setupPeerConnection();
            }

            // Process SDP Answer
            if (pollData.answer && peerConnectionRef.current && sharedKeyRef.current) {
              if (peerConnectionRef.current.signalingState !== "stable") {
                const decryptedAns = await decryptPayload(pollData.answer, sharedKeyRef.current);
                console.log("[HRTA Proctor] Decrypted SDP_ANSWER received from admin.");
                await peerConnectionRef.current.setRemoteDescription(new RTCSessionDescription(decryptedAns));

                // Flush queued student candidates
                while (studentIceQueueRef.current.length > 0) {
                  const cand = studentIceQueueRef.current.shift();
                  if (cand && peerConnectionRef.current.remoteDescription) {
                    await peerConnectionRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(e =>
                      console.warn("Error processing queued candidate:", e)
                    );
                  }
                }
              }
            }

            // Process admin ICE candidates
            if (pollData.adminCandidates && Array.isArray(pollData.adminCandidates) && peerConnectionRef.current && sharedKeyRef.current) {
              for (const candItem of pollData.adminCandidates) {
                const decryptedCand = await decryptPayload(candItem, sharedKeyRef.current);
                if (peerConnectionRef.current.remoteDescription) {
                  await peerConnectionRef.current.addIceCandidate(new RTCIceCandidate(decryptedCand));
                } else {
                  studentIceQueueRef.current.push(decryptedCand);
                }
              }
            }
          } catch (err) {
            console.warn("[HRTA Proctor] Error in poll signaling loop:", err);
          }
        }, 2500);

        // Database-backed real-time watch on proctor_locks
        try {
          const lockChannelTopic = `proctor_lock_watch_${userId}`;
          const existingCh = (supabase.getChannels() || []).find(c => c.topic === `realtime:${lockChannelTopic}`);
          if (existingCh) {
            supabase.removeChannel(existingCh);
          }

          const lockChannel = supabase
            .channel(lockChannelTopic)
            .on(
              'postgres_changes',
              {
                event: '*',
                schema: 'public',
                table: 'proctor_locks',
                filter: `student_id=eq.${userId}`
              },
              (payload) => {
                console.log("Proctor lock DB event received:", payload);
                const newLockData = payload.new;
                if (newLockData && newLockData.exam_id === examId) {
                  if (newLockData.status === 'locked') {
                    setIsProctorLocked(true);
                    isProctorLockedRef.current = true;
                    setLockReason(newLockData.reason || 'Proctoring violation requires administrator review.');
                  } else if (newLockData.status === 'approved') {
                    console.log("DB Lock approved. Restoring exam state...");
                    setIsProctorLocked(false);
                    isProctorLockedRef.current = false;
                    lockRequestedRef.current = false;
                    setLockReason("");
                    setUnlockRequestSent(false);
                    tabSwitchCountRef.current = 0;
                    maxWarningsRef.current = 3;
                    violationCountsRef.current.clear();
                    logViolation('PROCTORING_UNLOCK_GRANTED', { note: 'Lock cleared via DB approval' });
                    // SEC-HIGH-002: Historical lock record is preserved in database for audit integrity.
                    console.log("DB Lock approved. Preserving lock audit history.");
                  } else if (newLockData.status === 'rejected') {
                    console.log("DB Lock rejected. Flagging candidate...");
                    setIsRejected(true);
                    isRejectedRef.current = true;
                    setIsProctorLocked(false);
                    logViolation('PROCTORING_REJECTED_ALERT', { note: 'Attempt flagged as rejected by admin' });
                  }
                }
              }
            );

          lockChannel.subscribe();
          lockChannelRef.current = lockChannel;
        } catch (subErr) {
          console.warn("[HRTA Proctor] Lock channel subscription notice:", subErr);
        }

      } catch (err) {
        console.error("Proctoring Media stream Initialization failed:", err);
        setCameraAccessLost(true);
        cameraAccessLostRef.current = true;
        
        try {
          apiClient('/api/audit-log', {
            method: 'POST',
            body: JSON.stringify({
              userId: userId || 'Unknown',
              userRole: 'student',
              displayName: studentRef.current?.full_name || sessionStorage.getItem('userEmail') || 'Student',
              action: 'PERMISSION_REVOKED',
              details: { exam_id: examId, reason: 'initialization_failed', error: err.message }
            })
          }).catch(e => console.warn("Failed to audit initial camera failure:", e));
        } catch (logErr) {}
      }
    }

    startCameraAndProctoring();

    // Clean up on component unmount
    return () => {
      if (activeStreamCheckIntervalRef.current) {
        clearInterval(activeStreamCheckIntervalRef.current);
        activeStreamCheckIntervalRef.current = null;
      }
      if (activeStreamTimeoutRef.current) {
        clearTimeout(activeStreamTimeoutRef.current);
        activeStreamTimeoutRef.current = null;
      }
      if (pollingInterval) clearInterval(pollingInterval);
      if (aiLoopIntervalRef.current) {
        clearInterval(aiLoopIntervalRef.current);
        aiLoopIntervalRef.current = null;
      }
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
      if (peerConnectionRef.current) {
        peerConnectionRef.current.close();
      }
      if (livekitRoomRef.current) {
        try { livekitRoomRef.current.disconnect(); } catch (_) {}
        livekitRoomRef.current = null;
      }
      const activeStream = localStreamRef.current || stream;
      if (activeStream) {
        activeStream.getTracks().forEach((track) => track.stop());
      }
      if (offerIntervalRef.current) {
        clearInterval(offerIntervalRef.current);
        offerIntervalRef.current = null;
      }
      if (lockChannelRef.current) {
        supabase.removeChannel(lockChannelRef.current);
      }
      sessionStorage.removeItem("cameraGranted");
    };
  }, [examId, exam?.id, examProctorFlags.proctoringEnabled, examProctorFlags.aiProctoringEnabled]);



  // Listen to browser lifecycle termination (Unexpected Tab Close)
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (!isSubmittedRef.current) {
        const userId = sessionStorage.getItem("userId");
        
        const payload = JSON.stringify({
          userId: userId || 'Unknown',
          userRole: 'student',
          displayName: student?.full_name || 'Student',
          action: 'UNEXPECTED_TAB_CLOSE',
          details: {
            exam_id: examId,
            exam_title: exam?.title,
            current_time_left: timeLeftRef.current
          }
        });

        const blob = new Blob([payload], { type: 'application/json' });
        const sessionToken = sessionTokenRef.current;
        const headers = {
          'Content-Type': 'application/json',
          'X-HRTA-CSRF': '1'
        };
        if (sessionToken) {
          headers['Authorization'] = `Bearer ${sessionToken}`;
        }
        try {
          fetch(`${API_BASE_URL}/api/audit-log`, {
            method: 'POST',
            keepalive: true,
            credentials: 'include',
            headers,
            body: payload
          }).catch(() => {
            navigator.sendBeacon(`${API_BASE_URL}/api/audit-log`, blob);
          });
        } catch (_) {
          navigator.sendBeacon(`${API_BASE_URL}/api/audit-log`, blob);
        }
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [student, exam, examId]);

  const restoreCameraAccess = async () => {
    setCameraRetryLoading(true);
    try {
      const userId = sessionStorage.getItem("userId");
      
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480, frameRate: 15 },
        audio: { echoCancellation: true, noiseSuppression: true }
      });
      localStreamRef.current = stream;
      setLocalStream(stream);

      // Log CAMERA_GRANTED recovery event
      try {
        await fetch(`${API_BASE_URL}/api/audit-log`, {
          method: 'POST',
          headers: getHeaders(),
          body: JSON.stringify({
            userId: userId || 'Unknown',
            userRole: 'student',
            displayName: student?.full_name || 'Student',
            action: 'CAMERA_GRANTED',
            details: { exam_id: examId, note: 'Camera and microphone recovered mid-exam' }
          })
        });
      } catch (logErr) {
        console.warn("Failed to audit CAMERA_GRANTED recovery:", logErr);
      }

      // Attach track ended and mute listeners to the new tracks
      stream.getTracks().forEach((track) => {
        track.onended = () => {
          if (!isSubmittedRef.current) {
            setCameraAccessLost(true);
            cameraAccessLostRef.current = true;
            logViolation('DEVICE_LOST', { track_label: track.label, kind: track.kind });
          }
        };
        track.onmute = () => {
          if (!isSubmittedRef.current) {
            setCameraAccessLost(true);
            cameraAccessLostRef.current = true;
            logViolation('DEVICE_MUTED', { track_label: track.label, kind: track.kind });
          }
        };
        track.onunmute = () => {
          const allHealthy = stream.getTracks().every(t => t.readyState === 'live' && t.enabled && !t.muted);
          if (allHealthy) {
            setCameraAccessLost(false);
            cameraAccessLostRef.current = false;
          }
        };
      });

      // Republish recovered camera & microphone tracks to LiveKit SFU
      await republishMediaTracksToLiveKit(stream);

      // If WebRTC P2P fallback peer connection was active, renegotiate by replacing track
      if (peerConnectionRef.current) {
        const senders = peerConnectionRef.current.getSenders();
        senders.forEach((sender) => {
          if (sender.track) {
            if (sender.track.kind === "video") {
              const newVideoTrack = stream.getVideoTracks()[0];
              if (newVideoTrack) sender.replaceTrack(newVideoTrack).catch(e => console.warn("Error replacing WebRTC video track:", e));
            } else if (sender.track.kind === "audio") {
              const newAudioTrack = stream.getAudioTracks()[0];
              if (newAudioTrack) sender.replaceTrack(newAudioTrack).catch(e => console.warn("Error replacing WebRTC audio track:", e));
            }
          }
        });
      }

      setCameraAccessLost(false);
      cameraAccessLostRef.current = false;

      // Notify admin that camera is restored so they can re-initialize the proctor feed
      if (proctorChannelRef.current) {
        sendRealtimeBroadcast(
          proctorChannelRef.current,
          "signal",
          { type: "STUDENT_CAMERA_RECOVERED", sender: "student" }
        ).catch(err => console.warn("Failed to send STUDENT_CAMERA_RECOVERED:", err));
      }
    } catch (err) {
      console.warn("Failed to restore camera/microphone access:", err);
      toast.error("Camera or microphone access denied. Please grant both permissions in browser site settings to resume your exam.");
    } finally {
      setCameraRetryLoading(false);
    }
  };

  const restoreScreenAccess = async () => {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        // Mobile browsers (iOS Safari, older Android WebViews) do not support getDisplayMedia
        toast.info("Screen capture is automatically managed via mobile device sandbox.");
        return;
      }

      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: 'monitor' },
        audio: false
      });

      const videoTrack = displayStream.getVideoTracks()[0];
      const settings = videoTrack?.getSettings ? videoTrack.getSettings() : {};

      // On desktop, if candidate selects only a tab or single window instead of the entire screen
      if (settings.displaySurface && settings.displaySurface !== 'monitor') {
        videoTrack.stop();
        toast.error("Entire Screen sharing is required. Single window or tab sharing is strictly prohibited.");
        logViolation('SCREEN_SHARE_INVALID_SOURCE', { displaySurface: settings.displaySurface });
        return;
      }

      screenStreamRef.current = displayStream;
      screenAccessLostRef.current = false;
      setScreenAccessLost(false);

      // Dynamically attach screen track to active WebRTC connection
      if (peerConnectionRef.current) {
        try {
          const senders = peerConnectionRef.current.getSenders();
          const screenSender = senders.find(s => s.track && (s.track.label.toLowerCase().includes('screen') || s.track.label.toLowerCase().includes('display') || s.track.label.toLowerCase().includes('window')));
          if (screenSender) {
            screenSender.replaceTrack(videoTrack).catch(e => console.warn("Error replacing screen track:", e));
          } else {
            peerConnectionRef.current.addTrack(videoTrack, displayStream);
            // Create renegotiation offer
            (async () => {
              try {
                const offer = await peerConnectionRef.current.createOffer();
                await peerConnectionRef.current.setLocalDescription(offer);
                if (sharedKeyRef.current) {
                  const encryptedOffer = await encryptPayload(offer, sharedKeyRef.current);
                  fetch(`${API_BASE_URL}/api/webrtc-signal/offer`, {
                    method: 'POST',
                    headers: getHeaders(),
                    body: JSON.stringify({ offer: encryptedOffer })
                  }).catch(() => {});
                }
              } catch (_) {}
            })();
          }
        } catch (peerErr) {
          console.warn("[restoreScreenAccess] Peer track update warning:", peerErr);
        }
      }

      // Dynamically attach screen track to active LiveKit Room (unpublishing stale screen track first)
      if (livekitRoomRef.current && livekitRoomRef.current.state === 'connected' && videoTrack) {
        (async () => {
          try {
            const existingScreenPub = livekitRoomRef.current.localParticipant.getTrackPublication(Track.Source.ScreenShare);
            if (existingScreenPub?.track) {
              await livekitRoomRef.current.localParticipant.unpublishTrack(existingScreenPub.track, false).catch(() => {});
            }
            await livekitRoomRef.current.localParticipant.publishTrack(videoTrack, {
              name: 'screen',
              source: Track.Source.ScreenShare,
              simulcast: false
            });
            console.log("[HRTA LiveKit] Screen share track dynamically published to room.");
          } catch (lkErr) {
            console.warn("[HRTA LiveKit] Failed to dynamically publish screen track:", lkErr);
          }
        })();
      }

      videoTrack.onended = () => {
        if (!isSubmittedRef.current) {
          screenAccessLostRef.current = true;
          setScreenAccessLost(true);
          logViolation('SCREEN_SHARE_STOPPED', { reason: 'Track ended' });
        }
      };

      toast.success("Entire screen sharing restored successfully.");
    } catch (err) {
      console.warn("[ExamInterface] Failed to restore screen access:", err);
      toast.error("Screen sharing permission denied. Please select Entire Screen.");
    }
  };

  // Timer Initialization & Countdown Hook (Authoritative against server deadline)
  useEffect(() => {
    if (!exam) return;

    const durationMins = exam.duration_minutes || 180;
    const userId = sessionStorage.getItem("userId") || student?.id;
    const deadlineKey = `exam_deadline_${userId}_${examId}`;
    
    // Always trust an already-loaded deadlineMsRef (including an expired server draft deadline)
    if (!deadlineMsRef.current || isNaN(deadlineMsRef.current)) {
      const savedDeadline = sessionStorage.getItem(deadlineKey);
      const parsed = savedDeadline ? parseInt(savedDeadline, 10) : null;
      if (parsed && !isNaN(parsed)) {
        deadlineMsRef.current = parsed;
      } else {
        deadlineMsRef.current = Date.now() + durationMins * 60 * 1000;
        sessionStorage.setItem(deadlineKey, deadlineMsRef.current.toString());
      }
    }

    const updateTimer = () => {
      const deadline = deadlineMsRef.current;
      const remaining = Math.max(0, Math.floor((deadline - (Date.now() + clockOffsetMsRef.current)) / 1000));
      setTimeLeft(remaining);

      // Only auto-submit once exam loading has settled and draftId exists
      if (remaining <= 0 && !loading && Boolean(draftIdRef.current || draftId)) {
        clearInterval(timerInterval);
        handleAutoSubmitRef.current?.();
      }
    };

    updateTimer();
    const timerInterval = setInterval(updateTimer, 1000);

    return () => {
      clearInterval(timerInterval);
    };
  }, [exam, examId, draftId, loading]);

  // Listen to network status change
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  // Emergency beforeunload sync listener: Guarantees responses & timeSpent are saved to DB on refresh/exit
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (examId && draftId && studentRef.current?.id) {
        const token = sessionTokenRef.current || sessionStorage.getItem('studentSessionToken') || '';
        const mergedAnswers = { ...(committedResponsesRef.current || {}), ...(responsesRef.current || {}) };
        draftRevisionRef.current += 1;
        const payload = JSON.stringify({
          draftId: draftId,
          answers: mergedAnswers,
          question_statuses: timeSpentRef.current,
          currentIndex: currentIdxRef.current,
          timeLeft: timeLeftRef.current,
          revision: draftRevisionRef.current,
          clientTimestamp: Date.now()
        });
        
        try {
          fetch(`${API_BASE_URL}/api/student/exams/${examId}/save-draft`, {
            method: 'POST',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
              'X-HRTA-CSRF': '1',
              ...(getInMemoryExamSessionToken()
                ? { 'x-exam-session-token': getInMemoryExamSessionToken() }
                : {})
            },
            body: payload,
            keepalive: true
          }).catch(() => {});
        } catch (_) {}
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [examId, draftId]);

  // Sync state to Supabase draft with IndexedDB offline queue fallback
  useEffect(() => {
    if (!draftId) return;

    const syncDraft = async () => {
      const mergedAnswers = { ...committedResponses, ...responses };
      draftRevisionRef.current += 1;
      const draftPayload = {
        draftId: draftId,
        answers: mergedAnswers,
        question_statuses: timeSpentRef.current,
        currentIndex: currentIdx,
        timeLeft: timeLeftRef.current,
        revision: draftRevisionRef.current,
        clientTimestamp: Date.now()
      };

      if (!isOnline) {
        const queued = await enqueueOfflineDraft({ examId, draftId, ...draftPayload });
        setOfflineQueuedCount((c) => c + (queued ? 1 : 0));
        setSyncError(!queued);
        if (!queued) toast.error('Secure offline storage is unavailable. Keep this exam tab open and contact the invigilator before closing it.');
        return;
      }

      setSyncing(true);
      try {
        const token = sessionTokenRef.current || '';
        const examSessTok = getInMemoryExamSessionToken();
        const res = await fetch(`${API_BASE_URL}/api/student/exams/${examId}/save-draft`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
            'X-HRTA-CSRF': '1',
            ...(examSessTok
              ? { 'x-exam-session-token': examSessTok }
              : {})
          },
          body: JSON.stringify(draftPayload)
        });

        if (res.status === 409) {
          const queued = await enqueueOfflineDraft({ examId, draftId, ...draftPayload });
          const receiptCode = queued ? await preserveQueuedOfflineDraftAsReceipt(examId, draftId) : null;
          setOfflineQueuedCount(0);
          toast.error(receiptCode
            ? `Exam window closed. An encrypted copy is retained in this browser. Keep it open and share reference ${receiptCode} with the invigilator.`
            : 'Exam window closed. The encrypted local copy could not be saved; contact the invigilator now.');
          return;
        }
        if (!res.ok) throw new Error("Draft save response not OK");
        await clearQueuedOfflineDraft(examId, draftId);
        setOfflineQueuedCount(0);
        setSyncError(false);
      } catch (err) {
        console.warn("Background draft sync failed (queued locally):", err.message);
        const queued = await enqueueOfflineDraft({ examId, draftId, ...draftPayload });
        setOfflineQueuedCount((c) => c + (queued ? 1 : 0));
        setSyncError(true);
        if (!queued) toast.error('Secure offline storage is unavailable. Keep this exam tab open and contact the invigilator before closing it.');
      } finally {
        setSyncing(false);
      }
    };

    const delayDebounceFn = setTimeout(() => {
      syncDraft();
    }, 1000); // 1-second debounce on answer modification

    return () => clearTimeout(delayDebounceFn);
  }, [responses, committedResponses, draftId, isOnline, currentIdx, examId]);

  // Auto-flush queued offline drafts as soon as connectivity returns
  useEffect(() => {
    if (!draftId || !isOnline) return;
    let cancelled = false;
    const token = sessionTokenRef.current || '';
    const reconnectTimer = setTimeout(() => flushOfflineDraft({
      examId,
      draftId,
      sendFn: async (queuedPayload) => {
        const examSessTok = getInMemoryExamSessionToken();
        const res = await fetch(`${API_BASE_URL}/api/student/exams/${examId}/save-draft`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
            'X-HRTA-CSRF': '1',
            ...(examSessTok
              ? { 'x-exam-session-token': examSessTok }
              : {})
          },
          body: JSON.stringify(queuedPayload)
        });
        const serverTimeMs = Number(res.headers.get('X-Server-Time-Ms'));
        if (Number.isFinite(serverTimeMs) && serverTimeMs > 0) {
          clockOffsetMsRef.current = serverTimeMs - Date.now();
          clockOffsetKnownRef.current = true;
        }
        return { ok: res.ok, status: res.status };
      }
    }).then((result) => {
      if (!cancelled && result?.flushed) {
        setOfflineQueuedCount(0);
        setSyncError(false);
        toast.success('Offline answers synced cleanly to exam server.');
      }
      if (!cancelled && result?.expiredOrClosed) {
        setOfflineQueuedCount(0);
        setSyncError(true);
        toast.error(result.receiptCode
          ? `Exam window closed. An encrypted copy is retained in this browser. Keep it open and share reference ${result.receiptCode} with the invigilator.`
          : 'Exam window closed. The encrypted local copy could not be saved; contact the invigilator now.');
      }
    }).catch(() => {}), 1000 + Math.random() * 5000);
    return () => { cancelled = true; clearTimeout(reconnectTimer); };
  }, [isOnline, draftId, examId]);

  // Poll live invigilator exam-hall broadcasts (sanitized plain text, jittered for 100k concurrency)
  useEffect(() => {
    if (!examId || !draftId || !isOnline) return;
    let active = true;
    let timeoutId = null;

    const scheduleNext = (delayMs) => {
      if (!active || isSubmittedRef.current) return;
      timeoutId = setTimeout(tick, delayMs);
    };

    const tick = async () => {
      if (!active || isSubmittedRef.current) return;
      try {
        const token = sessionTokenRef.current || '';
        const res = await fetch(`${API_BASE_URL}/api/student/exams/${encodeURIComponent(examId)}/broadcasts`, {
          credentials: 'include',
          headers: token ? { 'Authorization': `Bearer ${token}` } : {}
        });
        const data = await res.json().catch(() => ({}));
        if (active && res.ok && data.success && Array.isArray(data.broadcasts)) {
          setActiveBroadcasts(data.broadcasts);
        }
      } catch (_) {}
      scheduleNext(23000 + Math.floor(Math.random() * 6000));
    };

    scheduleNext(500 + Math.floor(Math.random() * 4000));
    return () => {
      active = false;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [examId, draftId, isOnline]);

  // Periodic jittered ~15-second background sync for timeSpent/timeLeft progress (prevents thundering herds)
  useEffect(() => {
    if (!draftId || !isOnline) return;
    let active = true;
    let syncTimeoutId = null;

    const scheduleSync = (delayMs) => {
      if (!active || isSubmittedRef.current) return;
      syncTimeoutId = setTimeout(runSync, delayMs);
    };

    const runSync = async () => {
      if (!active || isSubmittedRef.current) return;
      try {
        const token = sessionTokenRef.current || '';
        const mergedAnswers = { ...(committedResponsesRef.current || {}), ...(responsesRef.current || {}) };
        draftRevisionRef.current += 1;
        const examSessTok = getInMemoryExamSessionToken();
        await fetch(`${API_BASE_URL}/api/student/exams/${examId}/save-draft`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
            'X-HRTA-CSRF': '1',
            ...(examSessTok
              ? { 'x-exam-session-token': examSessTok }
              : {})
          },
          body: JSON.stringify({
            draftId: draftId,
            answers: mergedAnswers,
            question_statuses: timeSpentRef.current,
            currentIndex: currentIdxRef.current,
            timeLeft: timeLeftRef.current,
            revision: draftRevisionRef.current,
            clientTimestamp: Date.now()
          })
        });
      } catch (_) {}
      scheduleSync(13000 + Math.floor(Math.random() * 5000));
    };

    scheduleSync(13000 + Math.floor(Math.random() * 5000));
    return () => {
      active = false;
      if (syncTimeoutId) clearTimeout(syncTimeoutId);
    };
  }, [draftId, isOnline, examId]);

  // Active Question Time Tracker
  useEffect(() => {
    const currentQ = questions[currentIdx];
    if (!loading && currentQ && currentQ.id) {
      const interval = setInterval(() => {
        setTimeSpent((prev) => ({
          ...prev,
          [currentQ.id]: (prev[currentQ.id] || 0) + 1,
        }));
      }, 1000);
      return () => clearInterval(interval);
    }
  }, [currentIdx, loading, questions]);

  // Security Clipboard Violations Hook (copy, cut, paste, contextmenu)
  useEffect(() => {
    const handleCopy = (e) => {
      const targetTag = String(e.target?.tagName || '').toUpperCase();
      if (targetTag === 'TEXTAREA' || targetTag === 'INPUT') return;
      e.preventDefault();
      logViolation('COPY_ATTEMPT', { text: window.getSelection()?.toString() || 'Selected Text' });
    };

    const handleCut = (e) => {
      const targetTag = String(e.target?.tagName || '').toUpperCase();
      if (targetTag === 'TEXTAREA' || targetTag === 'INPUT') return;
      e.preventDefault();
      logViolation('CUT_ATTEMPT', { text: window.getSelection()?.toString() || 'Selected Text' });
    };

    const handlePaste = (e) => {
      e.preventDefault();
      logViolation('PASTE_ATTEMPT', {});
    };

    const handleContextMenu = (e) => {
      e.preventDefault();
      logViolation('RIGHT_CLICK_ATTEMPT', {});
    };

    document.addEventListener("copy", handleCopy);
    document.addEventListener("cut", handleCut);
    document.addEventListener("paste", handlePaste);
    document.addEventListener("contextmenu", handleContextMenu);

    return () => {
      document.removeEventListener("copy", handleCopy);
      document.removeEventListener("cut", handleCut);
      document.removeEventListener("paste", handlePaste);
      document.removeEventListener("contextmenu", handleContextMenu);
    };
  }, []);

  // Sync active section when question index changes
  useEffect(() => {
    if (current && exam) {
      const qSec = (current.topic || exam.subject || "Section A").toUpperCase().trim();
      if (qSec !== activeSection) {
        setActiveSection(qSec);
      }
      setImageError(false); // Reset image load error state for the new question
    }
  }, [currentIdx, questions, exam]);

  // Formats seconds into HH:MM:SS
  const formatTime = (totalSeconds) => {
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    return `${hrs.toString().padStart(2, "0")}:${mins
      .toString()
      .padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  // Reverts unsaved answers to the last committed response
  const revertUnsavedChanges = (qId) => {
    setCommittedResponses((prev) => ({ ...prev, ...responses }));
  };

  // Navigates to a specific question safely
  const handleQuestionSelect = (idx) => {
    if (idx < 0 || idx >= questions.length) return;
    setCurrentIdx(idx);
    const targetQId = questions[idx].id;
    if (status[targetQId] === "notVisited") {
      setStatus((prev) => ({ ...prev, [targetQId]: "notAnswered" }));
    }
  };

  // Internal section selector used for auto-advancing (does not revert answers)
  const advanceSectionSelect = (secName) => {
    setActiveSection(secName);
    const firstQIdx = questions.findIndex(
      (q) => (q.topic || exam.subject || "Section A").toUpperCase().trim() === secName
    );
    if (firstQIdx !== -1) {
      handleQuestionSelect(firstQIdx);
    }
  };

  // Handles clicking a Section Tab manually (reverts unsaved answers first)
  const handleSectionSelect = (secName) => {
    revertUnsavedChanges(current.id);
    advanceSectionSelect(secName);
  };

  // Actions
  const handleSaveNext = () => {
    const ans = responses[current.id];
    const isAnswered =
      ans !== undefined &&
      ans !== null &&
      ans !== "" &&
      (!Array.isArray(ans) || ans.length > 0);

    setStatus((prev) => ({
      ...prev,
      [current.id]: isAnswered ? "answered" : "notAnswered",
    }));

    setCommittedResponses((prev) => {
      if (isAnswered) {
        return { ...prev, [current.id]: ans };
      } else {
        const { [current.id]: _, ...rest } = prev;
        return rest;
      }
    });

    advanceNext();
  };

  const advanceNext = () => {
    const currentQSec = (current.topic || exam.subject || "Section A").toUpperCase().trim();
    const currentSecQs = questions.filter(
      (q) => (q.topic || exam.subject || "Section A").toUpperCase().trim() === currentQSec
    );
    const isLastInSec = currentSecQs[currentSecQs.length - 1].id === current.id;

    if (isLastInSec) {
      // Last question in this section - check if there is a next section
      const curSecIdx = sections.indexOf(currentQSec);
      if (curSecIdx !== -1 && curSecIdx < sections.length - 1) {
        const nextSec = sections[curSecIdx + 1];
        toast.info(`Completed [${currentQSec}]. Moving to next section: [${nextSec}]`);
        advanceSectionSelect(nextSec);
      }
    } else {
      // Standard next question in same section
      const curIdxInSec = currentSecQs.findIndex((q) => q.id === current.id);
      const nextQInSec = currentSecQs[curIdxInSec + 1];
      const nextGlobalIdx = questions.findIndex((q) => q.id === nextQInSec.id);
      handleQuestionSelect(nextGlobalIdx);
    }
  };

  const handleClear = () => {
    setResponses((prev) => ({ ...prev, [current.id]: null }));
    setCommittedResponses((prev) => {
      const { [current.id]: _, ...rest } = prev;
      return rest;
    });
    setStatus((prev) => ({ ...prev, [current.id]: "notAnswered" }));
  };

  const handleSaveMarkReview = () => {
    const ans = responses[current.id];
    const isAnswered =
      ans !== undefined &&
      ans !== null &&
      ans !== "" &&
      (!Array.isArray(ans) || ans.length > 0);

    setStatus((prev) => ({
      ...prev,
      [current.id]: isAnswered ? "answeredAndMarkedForReview" : "markedForReview",
    }));

    setCommittedResponses((prev) => {
      if (isAnswered) {
        return { ...prev, [current.id]: ans };
      } else {
        const { [current.id]: _, ...rest } = prev;
        return rest;
      }
    });

    advanceNext();
  };

  const handleMarkReviewNext = () => {
    const ans = responses[current.id];
    const isAnswered =
      ans !== undefined &&
      ans !== null &&
      ans !== "" &&
      (!Array.isArray(ans) || ans.length > 0);

    setStatus((prev) => ({
      ...prev,
      [current.id]: isAnswered ? "answeredAndMarkedForReview" : "markedForReview",
    }));

    setCommittedResponses((prev) => {
      if (isAnswered) {
        return { ...prev, [current.id]: ans };
      } else {
        const { [current.id]: _, ...rest } = prev;
        return rest;
      }
    });

    advanceNext();
  };

  const handleBack = () => {
    if (currentIdx > 0) {
      revertUnsavedChanges(current.id);
      handleQuestionSelect(currentIdx - 1);
    }
  };

  const handleNext = () => {
    if (currentIdx < questions.length - 1) {
      revertUnsavedChanges(current.id);
      handleQuestionSelect(currentIdx + 1);
    }
  };

  // Evaluation & Final Submission
  const getSubmissionStats = () => {
    const counts = {
      notVisited: 0,
      notAnswered: 0,
      answered: 0,
      markedForReview: 0,
      answeredAndMarkedForReview: 0,
    };
    questions.forEach((q) => {
      const s = status[q.id] || "notVisited";
      counts[s] = (counts[s] || 0) + 1;
    });
    return counts;
  };

  const counts = getSubmissionStats();

  const parseNumericalRange = (answerStr) => {
    if (!answerStr) return null;
    const clean = String(answerStr).trim();

    if (/\s+to\s+/i.test(clean)) {
      const parts = clean.split(/\s+to\s+/i);
      const min = parseFloat(parts[0]);
      const max = parseFloat(parts[1]);
      if (!isNaN(min) && !isNaN(max)) {
        return { min: Math.min(min, max), max: Math.max(min, max), isRange: true };
      }
    }

    const rangeMatch = clean.match(/^(-?\d+(?:\.\d+)?)\s*[-–—]\s*(-?\d+(?:\.\d+)?)$/);
    if (rangeMatch) {
      const min = parseFloat(rangeMatch[1]);
      const max = parseFloat(rangeMatch[2]);
      if (!isNaN(min) && !isNaN(max)) {
        return { min: Math.min(min, max), max: Math.max(min, max), isRange: true };
      }
    }

    const val = parseFloat(clean);
    if (!isNaN(val)) {
      return { min: val, max: val, isRange: false };
    }

    return null;
  };

  const handleAnswerSelection = (qId, val, forceStatus = null) => {
    try {
      const newResponses = { ...(responses || {}), [qId]: val };
      setResponses(newResponses);
      setCommittedResponses(newResponses);

      let hasValue = false;
      if (val && typeof val === 'object' && val.type === 'subjective') {
        hasValue = Boolean(val.text && val.text.trim().length > 0) || (Array.isArray(val.images) && val.images.length > 0);
      } else {
        hasValue = val !== undefined && val !== null && val !== "" && (!Array.isArray(val) || val.length > 0);
      }

      const currentStatus = status?.[qId];
      let newStatus = forceStatus;
      if (!newStatus) {
        if (currentStatus === "markedForReview" || currentStatus === "answeredAndMarkedForReview") {
          newStatus = hasValue ? "answeredAndMarkedForReview" : "markedForReview";
        } else {
          newStatus = hasValue ? "answered" : "notAnswered";
        }
      }
      
      setStatus((prev) => {
        const updatedStatus = { ...(prev || {}), [qId]: newStatus };
        return updatedStatus;
      });
    } catch (err) {
      console.warn("Error in handleAnswerSelection:", err);
    }
  };

  const handleSubjectiveTextChange = (qId, newText) => {
    const currentSubj = (responses && responses[qId] && typeof responses[qId] === 'object')
      ? responses[qId]
      : { type: 'subjective', text: typeof responses?.[qId] === 'string' ? responses[qId] : '', images: [], revision: 0 };
    const currentImages = Array.isArray(currentSubj.images) ? currentSubj.images : [];
    const nextRevision = (typeof currentSubj.revision === 'number' ? currentSubj.revision : 0) + 1;
    
    const updatedSubj = {
      type: 'subjective',
      text: newText,
      images: currentImages,
      revision: nextRevision,
      updated_at: new Date().toISOString()
    };
    
    handleAnswerSelection(qId, updatedSubj);
  };

  const openSubjectiveQrModal = async (questionId) => {
    if (!draftId && !draftIdRef.current) {
      toast.error("Exam attempt initializing. Please wait a moment.");
      return;
    }
    const activeDraftId = draftId || draftIdRef.current;
    const targetQId = questionId || qrModalQuestionId;
    setQrModalQuestionId(targetQId);
    setQrModalOpen(true);
    setQrLoading(true);
    setQrToken('');
    setQrDataUrl('');
    setQrJti('');

    try {
      const tokenHeader = await getAuthToken() || sessionTokenRef.current || '';
      const examSessTok = getInMemoryExamSessionToken();
      const res = await fetch(`${API_BASE_URL}/api/student/exams/${examId}/subjective-token?t=${Date.now()}`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${tokenHeader}`,
          'X-HRTA-CSRF': '1',
          ...(csrfTokenRef.current ? { 'X-CSRF-Token': csrfTokenRef.current } : {}),
          ...(examSessTok ? { 'x-exam-session-token': examSessTok } : {})
        },
        body: JSON.stringify({ questionId: targetQId, draftId: activeDraftId })
      });
      const data = await res.json();
      if (!res.ok || !data.token) {
        throw new Error(data.error || "Failed to generate QR authorization token");
      }
      setQrToken(data.token);
      setQrExpiresAt(data.expiresAt);
      setQrJti(data.jti);

      // Render fresh QR code URL with timestamp
      const fullUrl = `${window.location.origin}${data.uploadUrl}`;
      const dataUrl = await QRCode.toDataURL(fullUrl, {
        width: 256,
        margin: 2,
        color: { dark: '#03254c', light: '#ffffff' }
      });
      setQrDataUrl(dataUrl);
    } catch (err) {
      console.error("QR Generation Error:", err);
      toast.error(err.message || "Failed to generate QR code.");
    } finally {
      setQrLoading(false);
    }
  };

  const cancelSubjectiveQrModal = async () => {
    if (qrToken) {
      try {
        const tokenHeader = sessionTokenRef.current || await getAuthToken() || '';
        const examSessTok = getInMemoryExamSessionToken();
        await fetch(`${API_BASE_URL}/api/student/exams/subjective-revoke-token`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${tokenHeader}`,
            'X-HRTA-CSRF': '1',
            ...(csrfTokenRef.current ? { 'X-CSRF-Token': csrfTokenRef.current } : {}),
            ...(examSessTok ? { 'x-exam-session-token': examSessTok } : {})
          },
          body: JSON.stringify({ token: qrToken, jti: qrJti, draftId: draftId || draftIdRef.current, examId })
        });
      } catch (_) {}
    }
    setQrModalOpen(false);
    setQrToken('');
    setQrDataUrl('');
    setQrJti('');
  };

  const handleDirectDeviceUpload = async (e, questionId, maxImages) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (directFileInputRef.current) directFileInputRef.current.value = '';

    const validation = validateSourceFile(file);
    if (!validation.valid) {
      toast.error(validation.error);
      return;
    }

    const currentSubj = (responses && responses[questionId] && typeof responses[questionId] === 'object')
      ? responses[questionId]
      : { type: 'subjective', text: typeof responses?.[questionId] === 'string' ? responses[questionId] : '', images: [] };
    const existingImages = Array.isArray(currentSubj.images) ? currentSubj.images : [];
    if (existingImages.length >= maxImages) {
      toast.error(`Maximum allowed image limit of ${maxImages} reached for this question.`);
      return;
    }

    setDirectUploading(true);
    setDirectUploadProgress(0);
    setDirectStatusMsg('Optimizing image...');

    try {
      // 1. Get temporary single-purpose token for upload
      const tokenHeader = sessionTokenRef.current || await getAuthToken() || '';
      const examSessTok = getInMemoryExamSessionToken();
      const tokenRes = await fetch(`${API_BASE_URL}/api/student/exams/${examId}/subjective-token`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${tokenHeader}`,
          'X-HRTA-CSRF': '1',
          ...(csrfTokenRef.current ? { 'X-CSRF-Token': csrfTokenRef.current } : {}),
          ...(examSessTok ? { 'x-exam-session-token': examSessTok } : {})
        },
        body: JSON.stringify({ questionId, draftId: draftId || draftIdRef.current })
      });
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok || !tokenData.token) {
        throw new Error(tokenData.error || "Failed to authenticate upload session.");
      }

      // 2. Intelligent Client-Side Optimization (up to 100 MB)
      const optResult = await optimizeSubjectiveImage(
        file,
        {
          maxWidth: SUBJECTIVE_CONFIG.MAX_IMAGE_WIDTH,
          maxHeight: SUBJECTIVE_CONFIG.MAX_IMAGE_HEIGHT,
          targetMB: SUBJECTIVE_CONFIG.TARGET_IMAGE_MB
        },
        (prog) => setDirectStatusMsg(prog.message)
      );

      setDirectStatusMsg('Uploading to secure server...');

      // 3. Upload with progress
      const idempotencyKey = crypto.randomUUID ? crypto.randomUUID() : `idemp_${Date.now()}`;
      const uploadPayload = {
        token: tokenData.token,
        image: optResult.dataUrl,
        idempotencyKey,
        originalSizeBytes: optResult.originalSizeBytes,
        optimizedSizeBytes: optResult.optimizedSizeBytes,
        width: optResult.width,
        height: optResult.height
      };

      const uploadRes = await fetch(`${API_BASE_URL}/api/student/exams/subjective-upload`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-HRTA-CSRF': '1',
          'X-Subjective-Token': tokenData.token
        },
        body: JSON.stringify(uploadPayload)
      });
      const uploadData = await uploadRes.json();
      if (!uploadRes.ok || !uploadData.image) {
        throw new Error(uploadData.error || "Upload failed.");
      }

      // 4. Update local responses
      const updatedImages = [...existingImages, uploadData.image];
      const updatedSubj = {
        ...currentSubj,
        type: 'subjective',
        images: updatedImages,
        revision: (currentSubj.revision || 0) + 1,
        updated_at: new Date().toISOString()
      };
      handleAnswerSelection(questionId, updatedSubj);
      toast.success(`Page ${uploadData.image.page_number} uploaded successfully!`);
    } catch (err) {
      console.error("Direct upload error:", err);
      toast.error(err.message || "Failed to upload image.");
    } finally {
      setDirectUploading(false);
      setDirectStatusMsg('');
    }
  };

  const handleDeleteSubjectiveImage = async (questionId, imageId) => {
    const confirmed = await confirmDialog({
      title: "Remove Uploaded Page",
      message: "Are you sure you want to remove this uploaded answer sheet page?",
      confirmLabel: "Remove Page",
      destructive: true,
    });
    if (!confirmed) return;

    try {
      const tokenHeader = sessionTokenRef.current || await getAuthToken() || '';
      const examSessTok = getInMemoryExamSessionToken();
      const res = await fetch(`${API_BASE_URL}/api/student/exams/${examId}/subjective-image`, {
        method: 'DELETE',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${tokenHeader}`,
          'X-HRTA-CSRF': '1',
          ...(csrfTokenRef.current ? { 'X-CSRF-Token': csrfTokenRef.current } : {}),
          ...(examSessTok ? { 'x-exam-session-token': examSessTok } : {})
        },
        body: JSON.stringify({
          draftId: draftId || draftIdRef.current,
          questionId,
          imageId
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to delete image.");

      const currentSubj = (responses && responses[questionId] && typeof responses[questionId] === 'object')
        ? responses[questionId]
        : { type: 'subjective', text: typeof responses?.[questionId] === 'string' ? responses[questionId] : '', images: [] };
      const remainingImages = (currentSubj.images || [])
        .filter(img => img.id !== imageId)
        .map((img, idx) => ({ ...img, page_number: idx + 1 }));

      const updatedSubj = {
        ...currentSubj,
        type: 'subjective',
        images: remainingImages,
        revision: (currentSubj.revision || 0) + 1,
        updated_at: new Date().toISOString()
      };
      handleAnswerSelection(questionId, updatedSubj);
      toast.success("Page removed successfully.");
    } catch (err) {
      toast.error(err.message || "Failed to delete page.");
    }
  };

  const renderOptions = () => {
    const qType = current.question_type || current.type;

    if (qType === "subjective") {
      const currentSubj = (responses && responses[current.id] && typeof responses[current.id] === 'object')
        ? responses[current.id]
        : { type: 'subjective', text: typeof responses?.[current.id] === 'string' ? responses[current.id] : '', images: [] };
      const typedText = currentSubj.text || '';
      const uploadedImages = Array.isArray(currentSubj.images) ? currentSubj.images : [];
      const rawMax = parseInt(current.max_images, 10);
      const maxImages = !isNaN(rawMax) && rawMax > 0 ? rawMax : 5;

      return (
        <div className="mt-4 space-y-6">
          {/* 1. Typed Text Section */}
          <div className="bg-[#121829] p-4 rounded-xl border border-white/10 space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-blue-400" />
                <span>Typed Explanation / Calculations</span>
              </label>
              <span className="text-[11px] text-slate-400 font-mono">
                {typedText.trim() ? `${typedText.trim().split(/\s+/).length} words` : '0 words'} | {typedText.length} chars
              </span>
            </div>
            <textarea
              rows="5"
              value={typedText}
              onChange={(e) => handleSubjectiveTextChange(current.id, e.target.value)}
              placeholder="Type your explanation, steps, or answers here..."
              className="w-full border border-white/20 p-3.5 text-sm font-medium text-white bg-black/50 placeholder-slate-500 rounded-lg shadow-inner focus:outline-none focus:border-blue-500 transition"
            />
          </div>

          {/* 2. Handwritten Work & Images */}
          <div className="bg-[#121829] p-4 rounded-xl border border-white/10 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div>
                <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                  <Camera className="w-4 h-4 text-emerald-400" />
                  <span>Handwritten Work & Diagrams (QR Mobile Upload)</span>
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Upload mathematical calculations, derivations, graphs, or chemistry structures via authenticated mobile QR scan (up to 100 MB photos).
                </p>
              </div>
              <span className={`text-xs font-bold px-3 py-1 rounded-full self-start sm:self-auto ${
                uploadedImages.length >= maxImages 
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' 
                  : 'bg-blue-500/20 text-blue-300 border border-blue-500/40'
              }`}>
                Pages: {uploadedImages.length} / {maxImages}
              </span>
            </div>

            {/* Exclusive QR Upload Button / Completed State */}
            {uploadedImages.length >= maxImages ? (
              <div className="flex items-center gap-2.5 p-3.5 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-emerald-300 text-xs font-bold shadow-sm">
                <CheckCircle className="w-5 h-5 text-emerald-400 shrink-0" />
                <div>
                  <span>All {maxImages} handwritten pages uploaded successfully.</span>
                  <p className="text-[11px] font-normal text-emerald-400/80 mt-0.5">To replace or upload a new page, delete an existing page below.</p>
                </div>
              </div>
            ) : (
              <div>
                <button
                  type="button"
                  onClick={() => openSubjectiveQrModal(current.id)}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs py-2.5 px-4 rounded-xl flex items-center gap-2 shadow-md transition cursor-pointer"
                >
                  <QrCode className="w-4 h-4" />
                  <span>Scan QR from Mobile to Upload Pages</span>
                </button>
              </div>
            )}

            {/* Uploaded Page Thumbnails Grid */}
            {uploadedImages.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                {uploadedImages.map((img, idx) => (
                  <div key={img.id || idx} className="group relative bg-black/40 border border-white/10 rounded-xl p-2 flex flex-col items-center shadow-sm hover:border-white/30 transition">
                    <div 
                      role="button"
                      tabIndex={0}
                      aria-label={`Inspect Page ${img.page_number}`}
                      onClick={() => { setLightboxImage(img.secure_url); setLightboxRotation(0); setLightboxZoom(1); }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setLightboxImage(img.secure_url);
                          setLightboxRotation(0);
                          setLightboxZoom(1);
                        }
                      }}
                      className="relative w-full h-28 bg-black rounded-lg overflow-hidden cursor-pointer flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-emerald-400"
                    >
                      <img src={img.secure_url} alt={`Page ${img.page_number}`} className="max-h-full max-w-full object-contain" />
                      <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                        <ZoomIn className="w-5 h-5 text-white" />
                      </div>
                    </div>
                    <div className="w-full flex items-center justify-between mt-2 text-xs">
                      <span className="font-bold text-slate-200">Page {img.page_number} ✓</span>
                      <button
                        type="button"
                        onClick={() => handleDeleteSubjectiveImage(current.id, img.id)}
                        className="text-red-400 hover:text-red-300 p-1 rounded hover:bg-red-500/10 transition cursor-pointer"
                        title="Delete page"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {img.optimized_size_bytes && (
                      <span className="text-[10px] text-slate-400 font-mono self-start mt-0.5">
                        Stored: {(img.optimized_size_bytes / (1024 * 1024)).toFixed(1)} MB
                      </span>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center py-4 bg-black/30 rounded-xl border border-dashed border-white/15 text-xs text-slate-400">
                No handwritten pages uploaded yet for this question.
              </div>
            )}
          </div>
        </div>
      );
    }

    if (qType === "numerical_integer" || qType === "numerical_decimal") {
      const currentVal = responses[current.id] !== undefined && responses[current.id] !== null ? String(responses[current.id]) : "";
      return (
        <div className="mt-5 p-5 bg-black border border-white/[0.08] rounded-2xl max-w-lg">
          <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2.5">
            Enter Your Answer ({qType === "numerical_decimal" ? "Decimal value" : "Integer value"}):
          </label>
          <div className="relative">
            <input
              type="text"
              inputMode={qType === "numerical_decimal" ? "decimal" : "numeric"}
              className="border border-white/20 bg-[#090D16] text-white font-mono font-bold text-2xl p-4 w-full min-h-[52px] rounded-xl focus:outline-none focus:border-emerald-400/70 transition placeholder:text-slate-500"
              placeholder={qType === "numerical_decimal" ? "e.g. 4.25" : "e.g. 24"}
              value={currentVal}
              onChange={(e) => handleAnswerSelection(current.id, e.target.value)}
            />
          </div>
          {currentVal !== "" && (
            <div className="mt-3.5 flex items-center gap-2 p-2.5 bg-emerald-500/15 border border-emerald-500/30 rounded-xl text-xs font-semibold text-emerald-300">
              <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                Your Recorded Answer: <strong className="font-mono text-base text-white underline decoration-emerald-400 decoration-2 ml-1">{currentVal}</strong>
              </span>
            </div>
          )}
        </div>
      );
    }

    if (!current.options || !Array.isArray(current.options)) return null;

    if (qType === "single" || qType === "mcq_single" || qType === "true_false") {
      return current.options.map((opt, i) => {
        const parsed = parseOption(opt);
        const isSelected = areOptionsEqual(responses[current.id], opt);
        return (
          <label
            key={i}
            className={`flex flex-col gap-2 my-2.5 p-3.5 min-h-[52px] justify-center rounded-2xl border transition-all cursor-pointer ${
              isSelected
                ? "bg-white/[0.08] border-white/40 text-white"
                : "bg-black hover:bg-white/[0.04] border-white/[0.08] text-slate-200"
            }`}
          >
            <div className="flex items-center gap-3 text-xs md:text-sm font-medium">
              <input
                type="radio"
                name={`q-${current.id}`}
                checked={isSelected}
                onChange={() => handleAnswerSelection(current.id, opt)}
                className="w-4 h-4 accent-emerald-400 cursor-pointer shrink-0"
              />
              <span className="leading-relaxed select-text text-slate-100">{parsed.text}</span>
            </div>
            {parsed.image_url && (
              <div className="pl-7 mt-1">
                <div 
                  className="relative inline-block cursor-zoom-in group border border-white/15 rounded-xl bg-black p-1.5 overflow-hidden"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setZoomedImage(parsed.image_url);
                    setZoomScale(1);
                  }}
                  title="Click to zoom option image"
                >
                  <img src={parsed.image_url} alt={`Option ${i+1} Visual`} className="max-w-full md:max-w-2xl h-auto rounded block object-contain bg-white p-1" style={{ imageRendering: 'auto' }} />
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-all duration-200 rounded flex items-center justify-center">
                    <span className="bg-black/80 text-white text-[10px] font-bold px-2.5 py-1 rounded-full flex items-center gap-1">
                      <ZoomIn className="w-3.5 h-3.5" />
                      Click to Zoom
                    </span>
                  </div>
                </div>
              </div>
            )}
          </label>
        );
      });
    }

    if (qType === "multiple" || qType === "mcq_multiple") {
      return current.options.map((opt, i) => {
        const parsed = parseOption(opt);
        const isSelected = Array.isArray(responses[current.id]) ? responses[current.id].some(a => areOptionsEqual(a, opt)) : areOptionsEqual(responses[current.id], opt);
        return (
          <label
            key={i}
            className={`flex flex-col gap-2 my-2.5 p-3.5 min-h-[52px] justify-center rounded-2xl border transition-all cursor-pointer ${
              isSelected
                ? "bg-white/[0.08] border-white/40 text-white"
                : "bg-black hover:bg-white/[0.04] border-white/[0.08] text-slate-200"
            }`}
          >
            <div className="flex items-center gap-3 text-xs md:text-sm font-medium">
              <input
                type="checkbox"
                checked={isSelected}
                onChange={() => {
                  let arr = responses[current.id] || [];
                  if (!Array.isArray(arr)) {
                    arr = arr ? [arr] : [];
                  }
                  const alreadySelected = arr.some(a => areOptionsEqual(a, opt));
                  arr = alreadySelected ? arr.filter((o) => !areOptionsEqual(o, opt)) : [...arr, opt];
                  handleAnswerSelection(current.id, arr);
                }}
                className="w-4 h-4 accent-blue-500 cursor-pointer rounded"
              />
              <span className="leading-relaxed select-text text-slate-100">{parsed.text}</span>
            </div>
            {parsed.image_url && (
              <div style={{ paddingLeft: '28px' }} className="mt-1">
                <div 
                  className="relative inline-block cursor-zoom-in group border border-white/15 rounded-lg bg-black/40 p-1.5 shadow-sm overflow-hidden"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setZoomedImage(parsed.image_url);
                    setZoomScale(1);
                  }}
                  title="Click to zoom option image"
                >
                  <img src={parsed.image_url} alt={`Option ${i+1} Visual`} className="max-w-full md:max-w-2xl h-auto rounded block object-contain" style={{ imageRendering: 'auto' }} />
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-all duration-200 rounded flex items-center justify-center">
                    <span className="bg-black/80 text-white text-[10px] font-bold px-2 py-1 rounded shadow flex items-center gap-1">
                      <ZoomIn className="w-3.5 h-3.5" />
                      Click to Zoom
                    </span>
                  </div>
                </div>
              </div>
            )}
          </label>
        );
      });
    }

    return (
      <div className="space-y-3 p-4 bg-black border border-white/[0.08] rounded-2xl max-w-lg">
        <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
          Enter Your Numerical / Integer Answer:
        </label>
        <input
          type="text"
          inputMode="decimal"
          className="border border-white/20 bg-[#090D16] text-white p-3.5 w-full min-h-[48px] text-base font-mono font-bold rounded-xl focus:border-emerald-400/70 outline-none placeholder:text-slate-500 tracking-wide"
          placeholder="Type integer or decimal answer (e.g. 25, 3.14, -10)"
          value={responses[current.id] || ""}
          onChange={(e) => handleAnswerSelection(current.id, e.target.value)}
        />
        {responses[current.id] !== undefined && responses[current.id] !== "" && (
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-3 py-2 rounded-xl">
            <span>✓ Current Recorded Answer:</span>
            <span className="font-mono text-sm bg-black px-2.5 py-0.5 rounded-lg border border-emerald-500/30 text-white">
              {responses[current.id]}
            </span>
          </div>
        )}
      </div>
    );
  };

  const getButtonClass = (qId, idx) => {
    const s = status[qId] || "notVisited";
    let base = "w-full min-h-[44px] flex items-center justify-center text-xs font-bold font-mono border transition-all cursor-pointer ";

    if (currentIdx === idx) {
      base += "ring-2 ring-white ring-offset-2 ring-offset-black ";
    }

    if (s === "notVisited") {
      return base + "bg-white/[0.05] border-white/10 text-slate-300 hover:bg-white/[0.12] rounded-xl";
    }
    if (s === "notAnswered") {
      return base + "bg-rose-500/20 border-rose-500/45 text-rose-200 rounded-xl hover:bg-rose-500/30";
    }
    if (s === "answered") {
      return base + "bg-emerald-500/20 border-emerald-500/45 text-emerald-200 rounded-xl hover:bg-emerald-500/30";
    }
    if (s === "markedForReview") {
      return base + "bg-purple-500/25 border-purple-500/50 text-purple-200 rounded-full hover:bg-purple-500/35";
    }
    if (s === "answeredAndMarkedForReview") {
      return base + "bg-purple-500/25 border-purple-500/50 text-purple-200 rounded-full relative hover:bg-purple-500/35";
    }
    return base;
  };

  // ── RENDER GUARDS (loading FIRST so blockers never fire during data fetch) ──

  if (loading) {
    return (
      <div data-aegis-screen="" className="min-h-screen flex flex-col items-center justify-center bg-black text-white px-4 text-center">
        <div className="w-11 h-11 mb-4 rounded-full border-2 border-white/15 border-t-emerald-400 animate-spin" />
        <span className="text-xs font-bold tracking-widest uppercase text-white">
          Loading HRTA AEGIS Examination Terminal...
        </span>
      </div>
    );
  }

  // Error screen — shown if data failed to load (network issue, RLS error, etc.)
  if (loadError) {
    return (
      <div data-aegis-screen="" className="min-h-screen flex flex-col items-center justify-center bg-black text-white p-6 text-center">
        <div className="w-full max-w-md bg-[#090D16] border border-white/[0.08] rounded-3xl p-8 flex flex-col items-center">
          <svg className="w-12 h-12 text-red-400 mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path>
          </svg>
          <h2 className="text-lg font-bold text-white mb-2">Unable to Load Examination</h2>
          <p className="text-sm text-slate-400 mb-6 leading-relaxed">{loadError}</p>
          <div className="flex flex-wrap justify-center gap-3 w-full">
            <button
              onClick={() => { setLoadError(null); setLoading(true); window.location.reload(); }}
              className="min-h-[44px] bg-white hover:bg-neutral-200 text-black px-7 py-2.5 rounded-full font-semibold text-xs transition-colors cursor-pointer"
            >
              Retry
            </button>
            <button
              onClick={() => navigate("/student/dashboard")}
              className="min-h-[44px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-white px-7 py-2.5 rounded-full font-semibold text-xs transition-colors cursor-pointer"
            >
              Back to Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (questions.length === 0) {
    return (
      <div data-aegis-screen="" className="min-h-screen flex flex-col items-center justify-center bg-black text-white p-6 text-center">
        <div className="w-full max-w-md bg-[#090D16] border border-white/[0.08] rounded-3xl p-8 flex flex-col items-center">
          <p className="text-base font-semibold text-white mb-2">No Questions Configured</p>
          <p className="text-sm text-slate-400 mb-6">No questions have been configured for this examination yet.</p>
          <button
            onClick={() => navigate("/student/dashboard")}
            className="min-h-[44px] bg-white hover:bg-neutral-200 text-black px-7 py-2.5 rounded-full font-semibold text-xs transition-colors cursor-pointer"
          >
            Return to Dashboard
          </button>
        </div>
      </div>
    );
  }

  const activeSectionQs = questions.filter(
    (q) => (q.topic || exam.subject || "Section A").toUpperCase().trim() === activeSection
  );

  const {
    proctoringEnabled: isProctoringActive,
    aiProctoringEnabled: isAiProctoringActive,
    strictModeEnabled: isStrictModeActive
  } = examProctorFlags;

  return (
    <div data-aegis-screen="" className="aegis-exam-session h-screen flex flex-col bg-black text-slate-100 font-sans select-none overflow-hidden antialiased">
      
      {!isOnline && (
        <div className="aegis-exam-connectivity bg-rose-600 text-white font-bold px-4 py-2 text-center text-xs tracking-wider animate-pulse flex items-center justify-center gap-2 z-50 shrink-0 border-b border-rose-700">
          <span className="h-2.5 w-2.5 rounded-full bg-white animate-ping"></span>
          CONNECTION LOST. {offlineQueuedCount > 0 ? `${offlineQueuedCount} ANSWER UPDATE(S) QUEUED SAFELY IN BROWSER STORAGE.` : 'YOUR RESPONSES ARE SAVED LOCALLY.'} AUTO-SYNCING ON RECONNECT...
        </div>
      )}

      {isOnline && syncError && (
        <div className="aegis-exam-connectivity bg-amber-600 text-white font-bold px-4 py-1.5 text-center text-[10px] tracking-wider flex items-center justify-center gap-2 z-50 shrink-0">
          BACKGROUND SYNC DELAYED. QUEUED LOCALLY &amp; RETRYING AUTOMATICALLY...
        </div>
      )}

      {activeBroadcasts
        .filter((b) => !dismissedBroadcastIds.has(b.id))
        .slice(0, 1)
        .map((broadcast) => (
          <div
            key={broadcast.id}
            role="status"
            className={`aegis-exam-broadcast px-4 py-2 text-xs flex items-center justify-between gap-3 z-50 shrink-0 border-b ${
              broadcast.severity === 'urgent'
                ? 'bg-rose-900/95 text-rose-100 border-rose-500/40'
                : broadcast.severity === 'warning'
                ? 'bg-amber-900/95 text-amber-100 border-amber-500/40'
                : 'bg-cyan-950/95 text-cyan-100 border-cyan-500/40'
            }`}
          >
            <div className="min-w-0">
              <span className="font-bold uppercase tracking-wider mr-2">
                Invigilator Announcement ({broadcast.senderName || 'Proctor'}):
              </span>
              <span>{broadcast.message}</span>
            </div>
            <button
              type="button"
              onClick={() =>
                setDismissedBroadcastIds((prev) => {
                  const next = new Set(prev);
                  next.add(broadcast.id);
                  return next;
                })
              }
              className="px-2 py-0.5 rounded bg-white/15 hover:bg-white/25 text-white text-[10px] font-bold shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        ))}
      
      {/* 1. TOP NAV BAR */}
      <div className="aegis-exam-topbar bg-[#090D16] text-white py-1.5 px-3 md:px-6 flex justify-between items-center gap-2 text-[11px] font-semibold border-b border-white/[0.08] shrink-0 z-30">
        <div className="flex items-center gap-2 min-w-0">
          <span className="relative flex h-2 w-2 shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
          </span>
          <span className="tracking-wide uppercase font-mono text-[10px] md:text-[11px] text-slate-200 truncate">
            HRTA AEGIS &bull; CBT EXAMINATION TERMINAL
          </span>
        </div>
        <button
          onClick={async () => {
            const confirmed = await confirmDialog({
              title: "Exit to Dashboard?",
              message: "Return to student dashboard? Auto-saved draft responses remain preserved on your in-progress attempt until submitted or time expires.",
              confirmLabel: "Exit Exam",
              destructive: true,
            });
            if (confirmed) {
              sessionStorage.removeItem(`exam_start_time_${examId}`);
              try {
                if (document.exitFullscreen) document.exitFullscreen();
              } catch (e) {}
              navigate("/student/dashboard");
            }
          }}
          className="min-h-[38px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 px-3.5 py-1.5 text-slate-200 hover:text-white font-semibold flex items-center gap-1.5 rounded-full transition-colors text-[10px] uppercase cursor-pointer shrink-0"
        >
          <svg className="w-3.5 h-3.5 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6"></path>
          </svg>
          <span className="hidden sm:inline">Exit to Dashboard</span>
          <span className="sm:hidden">Exit</span>
        </button>
      </div>

      {/* 2. MAIN LOGO HEADER BANNER */}
      <div className="aegis-exam-brand bg-black/70 backdrop-blur-xl px-4 md:px-6 py-2.5 flex items-center justify-between border-b border-white/10 shrink-0">
        <div className="flex items-center gap-3.5">
          <div className="relative group">
            <div className="absolute -inset-0.5 bg-gradient-to-r from-blue-600 via-cyan-400 to-emerald-500 rounded-full blur-xs opacity-75"></div>
            <img
              src="/assets/brand/aegis-orbit-logo.png"
              alt="HRTA Aegis"
              className="relative h-10 md:h-11 w-10 md:w-11 object-cover rounded-full bg-black border border-cyan-400/30 shadow-md shrink-0"
            />
          </div>
          <div className="flex flex-col items-start leading-none justify-center">
            <span className="text-[9px] text-emerald-400 font-mono font-bold tracking-widest uppercase mb-1">
              ENTERPRISE CBT TERMINAL
            </span>
            <span className="text-white text-base md:text-lg font-black tracking-tight">
              HRTA AEGIS
            </span>
          </div>
        </div>

        <div className="text-right hidden sm:block">
          <span className="text-[9px] font-mono text-slate-400 uppercase tracking-wider">Examination Mode</span>
          <div className="text-xs font-mono font-bold text-cyan-300">
            {isProctoringActive
              ? (isAiProctoringActive ? 'AI PROCTORED ACTIVE' : 'LIVE PROCTORING ACTIVE')
              : (isStrictModeActive ? 'STRICT CBT MODE' : 'STANDARD CBT')}
          </div>
        </div>
      </div>

      {/* PERMANENT HRTA PROCTORING STATUS BAR */}
      <div className="aegis-exam-integrity bg-black/90 border-b border-white/10 text-white px-4 md:px-6 py-1.5 flex flex-wrap justify-between items-center text-xs font-mono shrink-0 shadow-inner select-none">
        <div className="flex items-center gap-3">
          <span className={`flex items-center gap-1.5 font-bold tracking-wider uppercase text-[11px] sm:text-xs ${
            isProctoringActive ? 'text-red-400' : 'text-emerald-400'
          }`}>
            <span className="relative flex h-2 w-2">
              <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                isProctoringActive ? 'bg-red-400' : 'bg-emerald-400'
              }`}></span>
              <span className={`relative inline-flex rounded-full h-2 w-2 ${
                isProctoringActive ? 'bg-red-500' : 'bg-emerald-500'
              }`}></span>
            </span>
            {isProctoringActive ? 'HRTA PROCTORING ACTIVE' : 'INTEGRITY MONITORING ACTIVE'}
          </span>
          <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase tracking-wider ${
            attemptNumber > 1 
              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' 
              : 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
          }`}>
            Attempt #{attemptNumber} {attemptNumber > 1 ? '(Retake)' : ''}
          </span>
          <span className="hidden sm:inline text-slate-700">|</span>
          <div className="hidden sm:flex items-center gap-2 text-[10px] text-slate-400">
            {isProctoringActive ? (
              <>
                <span className="text-emerald-400 font-bold flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
                  CAMERA ACTIVE
                </span>
                <span>•</span>
                <span className="text-cyan-400 font-bold flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-cyan-400 animate-pulse"></span>
                  MIC ACTIVE
                  <span className="inline-block w-8 h-1.5 bg-slate-800 rounded-full overflow-hidden border border-slate-700">
                    <span
                      className="block h-full bg-cyan-400 transition-all duration-75"
                      style={{ width: `${Math.min(100, audioLevel * 1.5)}%` }}
                    ></span>
                  </span>
                </span>
                <span>•</span>
                <span className={`font-bold flex items-center gap-1 ${screenAccessLost ? 'text-rose-400' : 'text-purple-400'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${screenAccessLost ? 'bg-rose-400 animate-pulse' : 'bg-purple-400'}`}></span>
                  {screenAccessLost ? 'SCREEN REQUIRED' : 'SCREEN SHARING'}
                </span>
                <span>•</span>
              </>
            ) : null}
            <span className={`font-bold flex items-center gap-1 ${isStrictModeActive ? 'text-amber-400' : 'text-emerald-400'}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${isStrictModeActive ? 'bg-amber-400' : 'bg-emerald-400'}`}></span>
              {isStrictModeActive ? 'FULLSCREEN LOCKED' : 'FLEXIBLE SESSION'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3 text-[10px] text-slate-400">
          <span className="text-slate-300 font-bold">
            FPS: <span className="text-cyan-400">{telemetryStats.measuredFps != null ? `${telemetryStats.measuredFps} FPS` : '—'}</span>
          </span>
          <span className="hidden md:inline text-slate-500">
            LATENCY: <span className="text-emerald-400">{telemetryStats.inferenceDurationMs != null ? `${telemetryStats.inferenceDurationMs}ms` : '—'}</span>
          </span>
        </div>
      </div>

      {/* INSTANT TOP-ONLY PROCTORING ALERT NOTICE */}
      {currentAlertNotice && (() => {
        const evType = String(currentAlertNotice.eventType || '').toUpperCase();
        const isCritical = currentAlertNotice.severity === 'CRITICAL' || evType.includes('PHONE') || evType.includes('MULTIPLE');
        
        let icon = '⚠️';
        if (evType.includes('PHONE') || evType.includes('MOBILE')) icon = '📱';
        else if (evType.includes('NO_FACE') || evType.includes('MISSING')) icon = '👤❌';
        else if (evType.includes('MULTIPLE')) icon = '👥⚠️';
        else if (evType.includes('VOICE') || evType.includes('AUDIO') || evType.includes('SPEECH')) icon = '🎙️⚠️';
        else if (evType.includes('GAZE') || evType.includes('EYE') || evType.includes('LOOKING')) icon = '👀';
        else if (evType.includes('MOVEMENT') || evType.includes('RAPID')) icon = '⚡';
        else if (evType.includes('CAMERA') || evType.includes('BLACK') || evType.includes('BLOCKED')) icon = '📷❌';
        else if (evType.includes('TAB') || evType.includes('FULLSCREEN')) icon = '🔒';

        return (
          <div className="aegis-exam-alert fixed top-3 left-1/2 -translate-x-1/2 z-[100000] w-[95%] max-w-xl animate-in slide-in-from-top-2 duration-200">
            <div className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl shadow-2xl backdrop-blur-md border ${
              isCritical 
                ? 'bg-rose-950/95 border-rose-500 text-white shadow-rose-500/30' 
                : 'bg-slate-900/95 border-amber-500/90 text-white shadow-amber-500/25'
            }`}>
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex-shrink-0 text-xl animate-bounce">{icon}</span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <span className={`text-[10px] font-black uppercase tracking-wider ${isCritical ? 'text-rose-400' : 'text-amber-400'}`}>
                      {isCritical ? 'Security Violation' : 'Proctoring Warning'}
                    </span>
                    <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded font-bold uppercase ${
                      isCritical ? 'bg-rose-500/30 text-rose-200' : 'bg-amber-500/20 text-amber-300'
                    }`}>
                      {currentAlertNotice.eventType}
                    </span>
                  </div>
                  <p className="text-xs text-white font-medium sm:whitespace-normal leading-snug">
                    {currentAlertNotice.message || `Proctoring alert observed (${currentAlertNotice.eventType.replace(/_/g, ' ')}). Please strictly adhere to examination integrity rules.`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCurrentAlertNotice(null)}
                className="flex-shrink-0 text-slate-300 hover:text-white bg-white/10 hover:bg-white/20 text-xs font-bold w-6 h-6 rounded-full flex items-center justify-center cursor-pointer transition-colors"
                aria-label="Dismiss warning"
              >
                ✕
              </button>
            </div>
          </div>
        );
      })()}

      {/* 3. CANDIDATE PROFILE & EXAM SPEC DETAILS BAR */}
      <div className="aegis-exam-context bg-[#090D16] border border-white/[0.08] m-2 p-3 rounded-2xl flex flex-col sm:flex-row justify-between gap-3 items-center shrink-0 text-slate-200">
        {/* Profile photo, captured snapshot, live preview, and specs */}
        <div className="flex items-center gap-4 w-full sm:w-auto flex-1">
          {/* Captured Verification Photo & Live Preview Container */}
          <div className="flex items-center gap-2.5 shrink-0">
            {/* Captured Verification Photo Thumbnail */}
            <div className="flex flex-col items-center">
              <span className="text-[8px] font-mono text-slate-400 uppercase mb-0.5 tracking-wider">Verified Face</span>
              <div className="w-14 h-14 bg-black border border-white/20 p-0.5 rounded-xl shadow-md overflow-hidden flex items-center justify-center relative">
                {sessionStorage.getItem('capturedFaceUrl') || student?.snapshot_url || student?.photo_url ? (
                  <img
                    src={sessionStorage.getItem('capturedFaceUrl') || student?.snapshot_url || student?.photo_url}
                    alt="Verified Face"
                    crossOrigin="anonymous"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover rounded-lg"
                  />
                ) : (
                  <svg className="w-8 h-8 text-slate-500" fill="currentColor" viewBox="0 0 24 24">
                    <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
                  </svg>
                )}
              </div>
            </div>

            {/* Live Camera Preview Feed */}
            {isProctoringActive && (
              <div className="flex flex-col items-center">
                <div className="flex items-center gap-1 mb-0.5">
                  <span className={`h-1.5 w-1.5 rounded-full ${proctorStatus === 'secure' ? 'bg-emerald-400' : 'bg-rose-400'} animate-ping`}></span>
                  <span className={`text-[8px] font-mono font-bold ${proctorStatus === 'secure' ? 'text-emerald-400' : 'text-rose-400'} uppercase`}>
                    {proctorStatus === 'secure' ? 'Live • Secure' : 'Live • Alert'}
                  </span>
                </div>
                <div className={`w-20 h-14 bg-black border ${proctorStatus === 'secure' ? 'border-emerald-500/60' : 'border-rose-500'} rounded-xl shadow-md overflow-hidden relative group`}>
                  <video
                    ref={(el) => {
                      livePreviewVideoRef.current = el;
                      if (el) {
                        const active = localStreamRef.current || localStream;
                        if (active && el.srcObject !== active) {
                          el.srcObject = active;
                          el.play().catch(() => {});
                        }
                      }
                    }}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover transform -scale-x-100"
                  />
                  <div className="absolute bottom-0 inset-x-0 bg-black/80 text-[7px] text-emerald-400 font-mono text-center py-0.5 leading-none">
                    AI PROCTOR LIVE
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-[11px] sm:text-xs font-medium text-slate-300 flex-1">
            <div>
              <span className="text-slate-400 font-mono text-[10px] uppercase">Candidate :</span>{" "}
              <span className="text-white font-bold uppercase tracking-tight">
                {(student?.full_name && student.full_name !== student?.application_id && student.full_name !== student?.id) 
                  ? student.full_name 
                  : (sessionStorage.getItem('userName') && sessionStorage.getItem('userName') !== student?.application_id ? sessionStorage.getItem('userName') : "CANDIDATE")}
              </span>
            </div>
            <div>
              <span className="text-slate-400 font-mono text-[10px] uppercase">Assessment :</span>{" "}
              <span className="text-white font-bold">{exam?.title || "Assessment Examination"}</span>
            </div>
            <div>
              <span className="text-slate-400 font-mono text-[10px] uppercase">Subject Area :</span>{" "}
              <span className="text-slate-200 font-semibold">{exam?.subject || "Universal Examination"}</span>
            </div>
            <div>
              <span className="text-slate-400 font-mono text-[10px] uppercase">Session :</span>{" "}
              <span className={`font-mono font-bold px-2 py-0.5 rounded text-[10px] uppercase tracking-wider ${
                attemptNumber > 1 
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' 
                  : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
              }`}>
                Attempt #{attemptNumber} {attemptNumber > 1 ? '(Retake)' : '(Initial)'}
              </span>
            </div>
            <div className="flex items-center gap-2 mt-1 sm:mt-0">
              <span className="text-slate-400 font-mono text-[10px] uppercase">Remaining Time :</span>{" "}
              <span className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-mono font-black px-3 py-1 rounded-xl text-xs sm:text-sm tracking-widest shadow-md border border-blue-400/30">
                {formatTime(timeLeft)}
              </span>
            </div>
          </div>
        </div>

        {/* Proctoring Badge & Language select dropdown */}
        <div className="flex items-center gap-3 text-xs font-bold text-slate-300 border-t sm:border-t-0 sm:border-l border-white/10 pt-2.5 sm:pt-0 pl-0 sm:pl-4 w-full sm:w-auto shrink-0">
          <div className={`hidden lg:flex items-center gap-1.5 ${proctorStatus === 'secure' ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' : 'bg-rose-500/10 text-rose-300 border-rose-500/30'} border px-3 py-1 rounded-full text-[10px] uppercase font-bold tracking-wide shadow-sm`}>
            <span className={`h-2 w-2 rounded-full ${proctorStatus === 'secure' ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400 animate-ping'}`}></span>
            {proctorStatusText}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-400 text-[11px]">View In:</span>
            <select 
              className="border border-white/20 rounded-lg px-2.5 py-1 bg-black/60 text-white text-xs font-bold outline-none focus:border-blue-500 shadow-sm cursor-pointer"
            >
              <option value="english" className="bg-[#0b0f19] text-white">English</option>
            </select>
          </div>
        </div>
      </div>

      {/* 4. SPLIT GRID INTERFACE — Distraction-Free #000000 / #090D16 Reading Surface */}
      <div className="aegis-exam-workspace flex flex-1 overflow-hidden px-2 pb-2 gap-2 relative bg-black">
        
        {/* Left Column: Question Area (ZERO ambient glow behind questions) */}
        <div className={`aegis-exam-question-panel bg-[#090D16] border border-white/[0.08] flex flex-col rounded-2xl overflow-hidden transition-all duration-300 w-full ${
          isSidebarOpen ? "md:w-2/3 lg:w-3/4" : ""
        }`}>
          
          {/* Section Selector Pill Tabs */}
          {sections.length > 1 && (
            <div className="flex items-center gap-1.5 bg-black border-b border-white/[0.08] px-3 py-2 text-xs font-semibold shrink-0 overflow-x-auto">
              {sections.map((sec) => (
                <button
                  key={sec}
                  onClick={() => {
                    handleSectionSelect(sec);
                  }}
                  className={`min-h-[38px] px-4 py-1.5 rounded-full transition-colors uppercase tracking-wide cursor-pointer whitespace-nowrap ${
                    activeSection === sec
                      ? "bg-white text-black"
                      : "bg-white/[0.05] hover:bg-white/[0.1] text-slate-300 border border-white/10"
                  }`}
                >
                  {sec}
                </button>
              ))}
            </div>
          )}

          <div className="aegis-exam-question-meta bg-black text-white px-4 py-2.5 font-semibold text-xs uppercase flex justify-between items-center gap-2 shrink-0 border-b border-white/[0.08]">
            <span className="truncate">Section: <span className="text-emerald-400">{activeSection}</span></span>
            <div className="flex items-center gap-2 shrink-0">
              <span className="bg-white/[0.06] border border-white/10 text-slate-200 text-[11px] px-3 py-1 rounded-full font-mono font-semibold">
                Q. {currentIdx + 1} / {questions.length}
              </span>
              <button
                type="button"
                onClick={() => setIsSidebarOpen(!isSidebarOpen)}
                className="flex md:hidden items-center gap-1 min-h-[44px] bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 px-3.5 py-1.5 rounded-full text-[11px] font-semibold uppercase tracking-wider transition-colors cursor-pointer"
              >
                {isSidebarOpen ? "Hide Palette" : "Palette"}
              </button>
            </div>
          </div>

          {/* Question Text Area — Pure High-Contrast Surface */}
          <div className="aegis-exam-question-content flex-1 p-4 md:p-6 overflow-y-auto bg-[#090D16]">
            <h3 className="font-bold text-base text-white border-b border-white/[0.08] pb-3 mb-4 flex items-center justify-between">
              <span>Question {currentIdx + 1}</span>
              <span className="text-[11px] font-mono font-normal text-slate-400">ID: {current.id?.slice(0, 8)}</span>
            </h3>
            
            <div className="text-sm md:text-base font-normal text-slate-100 mb-6 whitespace-pre-wrap leading-relaxed select-text font-sans">
              {current.question_text}
            </div>

            {/* Attached Graphic Image - Full original quality, no compression */}
            {current.image_url && current.image_url !== "null" && current.image_url.trim() !== "" && (
              imageError ? (
                <div className="my-6 text-center border p-4 bg-red-500/10 border-red-500/30 mx-auto rounded-2xl max-w-md">
                  <p className="text-red-300 font-semibold text-sm mb-3">Failed to load question graphic (connection issue)</p>
                  <button 
                    type="button"
                    onClick={() => { setImageError(false); }} 
                    className="min-h-[44px] bg-white hover:bg-neutral-200 text-black text-xs font-semibold px-5 py-2 rounded-full cursor-pointer"
                  >
                    Retry Loading Image
                  </button>
                </div>
              ) : (
                <div className="my-6 text-center border border-white/[0.08] p-3 bg-black mx-auto rounded-2xl overflow-auto">
                  <div
                    className="relative inline-block cursor-zoom-in group"
                    onClick={() => { setZoomedImage(current.image_url); setZoomScale(1); }}
                    title="Click to zoom"
                  >
                    <img
                      src={current.image_url}
                      alt="Question Graphic"
                      className="max-w-full h-auto mx-auto rounded-lg block bg-white p-1"
                      style={{ display: 'block', imageRendering: 'auto' }}
                      onError={() => setImageError(true)}
                    />
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 transition-all duration-200 rounded-lg flex items-center justify-center">
                      <span className="opacity-0 group-hover:opacity-100 transition-opacity duration-200 bg-black/85 border border-white/15 text-white text-xs font-semibold px-3.5 py-1.5 rounded-full flex items-center gap-1.5">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0zM10 7v3m0 0v3m0-3h3m-3 0H7" />
                        </svg>
                        Click to Zoom
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-2">Click image to zoom • Pinch or scroll in lightbox</p>
                </div>
              )
            )}

            {/* Image Zoom Lightbox Modal - supports pinch zoom + mouse wheel zoom */}
            {zoomedImage && (
              <div
                className="fixed inset-0 z-[9999] bg-black bg-opacity-95 flex items-center justify-center"
                onClick={() => { setZoomedImage(null); setZoomScale(1); }}
                onWheel={(e) => {
                  e.preventDefault();
                  setZoomScale(prev => Math.min(Math.max(prev - e.deltaY * 0.002, 0.5), 5));
                }}
              >
                {/* Zoom controls */}
                <div className="absolute top-4 left-1/2 -translate-x-1/2 flex items-center gap-2 z-20" onClick={e => e.stopPropagation()}>
                  <button onClick={() => setZoomScale(p => Math.max(p - 0.25, 0.5))} className="bg-white bg-opacity-20 hover:bg-opacity-40 text-white font-black w-9 h-9 rounded-full text-xl flex items-center justify-center cursor-pointer transition-colors shadow-lg">−</button>
                  <span className="text-white text-xs font-bold bg-black bg-opacity-50 px-3 py-1 rounded-full">{Math.round(zoomScale * 100)}%</span>
                  <button onClick={() => setZoomScale(p => Math.min(p + 0.25, 5))} className="bg-white bg-opacity-20 hover:bg-opacity-40 text-white font-black w-9 h-9 rounded-full text-xl flex items-center justify-center cursor-pointer transition-colors shadow-lg">+</button>
                  <button onClick={() => setZoomScale(1)} className="bg-white bg-opacity-20 hover:bg-opacity-40 text-white text-xs font-bold px-3 py-1.5 rounded-full cursor-pointer transition-colors shadow-lg">Reset</button>
                </div>

                {/* Close button */}
                <button
                  onClick={() => { setZoomedImage(null); setZoomScale(1); }}
                  className="absolute top-4 right-4 text-white bg-red-600 hover:bg-red-700 rounded-full w-10 h-10 flex items-center justify-center font-black text-xl shadow-lg z-20 cursor-pointer transition-colors"
                  title="Close"
                >
                  ✕
                </button>

                {/* Scrollable image container for pinch/zoom */}
                <div
                  className="overflow-auto w-full h-full flex items-center justify-center"
                  style={{ touchAction: 'pinch-zoom' }}
                  onClick={e => e.stopPropagation()}
                  onTouchStart={e => {
                    if (e.touches.length === 2) {
                      const dist = Math.hypot(
                        e.touches[0].clientX - e.touches[1].clientX,
                        e.touches[0].clientY - e.touches[1].clientY
                      );
                      setZoomLastDist(dist);
                    }
                  }}
                  onTouchMove={e => {
                    if (e.touches.length === 2 && zoomLastDist !== null) {
                      const dist = Math.hypot(
                        e.touches[0].clientX - e.touches[1].clientX,
                        e.touches[0].clientY - e.touches[1].clientY
                      );
                      const delta = dist - zoomLastDist;
                      setZoomScale(prev => Math.min(Math.max(prev + delta * 0.005, 0.5), 5));
                      setZoomLastDist(dist);
                    }
                  }}
                  onTouchEnd={() => setZoomLastDist(null)}
                >
                  <img
                    src={zoomedImage}
                    alt="Zoomed Question Graphic"
                    style={{
                      transform: `scale(${zoomScale})`,
                      transformOrigin: 'center center',
                      transition: 'transform 0.1s ease',
                      imageRendering: 'auto',
                      maxWidth: 'none',
                      display: 'block',
                      margin: 'auto',
                    }}
                    draggable={false}
                  />
                </div>

                <p className="absolute bottom-4 left-1/2 -translate-x-1/2 text-white text-xs font-semibold opacity-50 pointer-events-none">
                  Pinch / Scroll to zoom • Use +/− buttons • Click outside to close
                </p>
              </div>
            )}

            {/* Answer Options Inputs */}
            <div className="border-t border-white/[0.08] pt-4 mt-6">
              {renderOptions()}
            </div>

            {/* Last Question Warning Notice */}
            {currentIdx === questions.length - 1 && (
              <div className="mt-6 bg-amber-500/10 border border-amber-500/30 p-3.5 text-amber-200 text-xs font-medium rounded-2xl">
                You are on the last question of this exam. Review your answers and click "Save &amp; Submit Exam" below to complete.
              </div>
            )}
          </div>

          {/* Bottom Action Button Matrix (>=44px touch targets) */}
          <div className="aegis-exam-actions bg-black p-3 md:p-4 border-t border-white/[0.08] flex flex-col gap-2.5 shrink-0">
            {/* Row 1: Save & Mark Options */}
            <div className="flex flex-wrap gap-2">
              {currentIdx === questions.length - 1 ? (
                <button
                  onClick={() => {
                    const ans = responses[current.id];
                    const isAnswered = ans !== undefined && ans !== null && ans !== "" && (!Array.isArray(ans) || ans.length > 0);
                    setStatus((prev) => ({ ...prev, [current.id]: isAnswered ? "answered" : "notAnswered" }));
                    setCommittedResponses((prev) => {
                      if (isAnswered) {
                        return { ...prev, [current.id]: ans };
                      } else {
                        const { [current.id]: _, ...rest } = prev;
                        return rest;
                      }
                    });
                    setSubmitModalOpen(true);
                  }}
                  className="min-h-[44px] bg-white hover:bg-neutral-200 text-black px-5 md:px-7 py-2.5 text-xs font-bold rounded-full transition-colors cursor-pointer flex-1 sm:flex-none text-center"
                >
                  <span className="hidden sm:inline">Save &amp; Submit Exam</span>
                  <span className="inline sm:hidden">Save &amp; Submit</span>
                </button>
              ) : (
                <button
                  onClick={handleSaveNext}
                  className="min-h-[44px] bg-white hover:bg-neutral-200 text-black px-5 md:px-6 py-2.5 text-xs font-bold rounded-full transition-colors cursor-pointer flex-1 sm:flex-none text-center disabled:opacity-40"
                >
                  Save &amp; Next
                </button>
              )}
              <button
                onClick={handleClear}
                className="min-h-[44px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-slate-200 hover:text-white px-4 md:px-5 py-2.5 text-xs font-semibold rounded-full transition-colors cursor-pointer flex-1 sm:flex-none text-center disabled:opacity-40"
              >
                Clear
              </button>
              <button
                onClick={handleSaveMarkReview}
                className="min-h-[44px] bg-purple-500/20 hover:bg-purple-500/30 border border-purple-500/40 text-purple-200 px-4 md:px-5 py-2.5 text-xs font-semibold rounded-full transition-colors cursor-pointer flex-1 sm:flex-none text-center disabled:opacity-40"
              >
                <span className="hidden sm:inline">Save &amp; Mark For Review</span>
                <span className="inline sm:hidden">Save &amp; Review</span>
              </button>
              <button
                onClick={handleMarkReviewNext}
                className="min-h-[44px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-slate-200 px-4 md:px-5 py-2.5 text-xs font-semibold rounded-full transition-colors cursor-pointer flex-1 sm:flex-none text-center disabled:opacity-40"
              >
                <span className="hidden sm:inline">Mark For Review &amp; Next</span>
                <span className="inline sm:hidden">Review &amp; Next</span>
              </button>
            </div>

            {/* Row 2: Standard Navigation + Submit */}
            <div className="flex justify-between items-center gap-2 border-t border-white/[0.08] pt-2.5">
              <div className="flex gap-2 flex-1 sm:flex-none">
                <button
                  onClick={handleBack}
                  disabled={currentIdx === 0}
                  className="min-h-[44px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-slate-200 hover:text-white px-4 md:px-5 py-2 text-xs font-semibold rounded-full transition-colors disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer flex-1 sm:flex-none text-center"
                >
                  &lt;&lt; Back
                </button>
                <button
                  onClick={handleNext}
                  disabled={currentIdx === questions.length - 1}
                  className="min-h-[44px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-slate-200 hover:text-white px-4 md:px-5 py-2 text-xs font-semibold rounded-full transition-colors disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer flex-1 sm:flex-none text-center"
                >
                  Next &gt;&gt;
                </button>
              </div>
              
              <button
                onClick={() => setSubmitModalOpen(true)}
                className="min-h-[44px] bg-emerald-500 hover:bg-emerald-400 text-black px-5 md:px-8 py-2 text-xs font-bold rounded-full transition-colors cursor-pointer disabled:opacity-50"
              >
                <span className="hidden sm:inline">Submit Exam</span>
                <span className="inline sm:hidden">Submit</span>
              </button>
            </div>
          </div>
        </div>

        {/* Mobile Bottom-Sheet Backdrop Overlay */}
        {isSidebarOpen && (
          <div 
            className="block md:hidden fixed inset-0 bg-black/75 z-30 transition-opacity backdrop-blur-xs"
            onClick={() => setIsSidebarOpen(false)}
          />
        )}

        {/* Collapsible Sidebar Toggle handle (Desktop only) */}
        <div className="hidden md:flex items-center justify-center shrink-0 z-10">
          <button
            onClick={() => setIsSidebarOpen(!isSidebarOpen)}
            className="bg-[#090D16] hover:bg-white/[0.08] border border-white/[0.12] text-white w-6 h-16 rounded-full flex items-center justify-center cursor-pointer transition-colors"
            title={isSidebarOpen ? "Collapse Palette" : "Expand Palette"}
          >
            {isSidebarOpen ? (
              <svg className="w-4 h-4 text-slate-400" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd"></path>
              </svg>
            ) : (
              <svg className="w-4 h-4 text-slate-400" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M12.707 5.293a1 1 0 010 1.414L9.414 10l3.293 3.293a1 1 0 01-1 1.414l-4-4a1 1 0 010-1.414l4-4a1 1 0 011.414 0z" clipRule="evenodd"></path>
              </svg>
            )}
          </button>
        </div>

        {/* Right Column (Desktop) / Collapsible Bottom-Sheet (Mobile): Legend & Question Palette */}
        <div className={`aegis-exam-palette bg-[#090D16] border border-white/[0.08] p-4 flex flex-col shrink-0 transition-transform duration-300 fixed md:relative inset-x-0 bottom-0 md:inset-auto z-40 md:z-auto rounded-t-3xl md:rounded-2xl max-h-[82vh] md:max-h-none md:h-auto text-white ${
          isSidebarOpen 
            ? "translate-y-0 md:w-80 opacity-100" 
            : "translate-y-full md:translate-y-0 md:hidden pointer-events-none md:pointer-events-auto"
        }`}>
          {/* Mobile bottom-sheet handle */}
          <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-3 md:hidden" />

          <div className="flex justify-between items-center border-b border-white/[0.08] pb-2.5 mb-3">
            <h4 className="font-bold text-xs uppercase text-white tracking-wider">
              Question Palette
            </h4>
            <button 
              onClick={() => setIsSidebarOpen(false)}
              className="flex md:hidden items-center justify-center min-w-[44px] min-h-[44px] -mr-2 text-slate-400 hover:text-white rounded-full cursor-pointer"
              title="Close Panel"
              aria-label="Close question palette"
            >
              ✕
            </button>
          </div>

          {/* Standard Status Legend Grid */}
          <div className="border border-white/[0.08] rounded-xl p-3 mb-3 bg-black">
            <div className="text-[10px] font-mono font-semibold text-slate-400 uppercase tracking-wider mb-2 pb-1 border-b border-white/[0.08]">
              Status Legend
            </div>
            <div className="grid grid-cols-2 gap-x-2.5 gap-y-2 text-[11px] font-medium text-slate-300">
              <div className="flex items-center space-x-2">
                <div className="w-6 h-6 bg-white/[0.06] border border-white/15 rounded-lg flex items-center justify-center font-bold text-slate-300 shrink-0 font-mono text-[10px]">
                  {counts.notVisited}
                </div>
                <span className="leading-tight text-slate-400">Not Visited</span>
              </div>
              <div className="flex items-center space-x-2">
                <div className="w-6 h-6 bg-rose-500/20 border border-rose-500/45 text-rose-200 rounded-lg flex items-center justify-center font-bold shrink-0 font-mono text-[10px]">
                  {counts.notAnswered}
                </div>
                <span className="leading-tight text-slate-400">Not Answered</span>
              </div>
              <div className="flex items-center space-x-2">
                <div className="w-6 h-6 bg-emerald-500/20 border border-emerald-500/45 text-emerald-200 rounded-lg flex items-center justify-center font-bold shrink-0 font-mono text-[10px]">
                  {counts.answered}
                </div>
                <span className="leading-tight text-slate-400">Answered</span>
              </div>
              <div className="flex items-center space-x-2">
                <div className="w-6 h-6 bg-purple-500/25 border border-purple-500/50 text-purple-200 rounded-full flex items-center justify-center font-bold shrink-0 font-mono text-[10px]">
                  {counts.markedForReview}
                </div>
                <span className="leading-tight text-slate-400">Marked Review</span>
              </div>
              <div className="flex items-center space-x-2 col-span-2 border-t pt-2 mt-1 border-white/[0.08]">
                <div className="relative w-6 h-6 bg-purple-500/25 border border-purple-500/50 text-purple-200 rounded-full flex items-center justify-center font-bold shrink-0 font-mono text-[10px]">
                  {counts.answeredAndMarkedForReview}
                  <span className="absolute -bottom-0.5 -right-0.5 w-2 h-2 bg-emerald-400 rounded-full border border-black"></span>
                </div>
                <span className="leading-tight text-[10px] text-emerald-300">
                  <strong>Answered &amp; Marked</strong> (Evaluated)
                </span>
              </div>
            </div>
          </div>

          <h5 className="font-semibold text-[11px] uppercase text-slate-400 mb-2 tracking-wider flex justify-between font-mono">
            <span>Grid ({activeSection})</span>
            <span className="text-white font-bold">{activeSectionQs.length} Qs</span>
          </h5>

          {/* Question Grid Buttons Palette */}
          <div className="flex-1 overflow-y-auto border border-white/[0.08] p-2.5 bg-black rounded-xl">
            <div className="grid grid-cols-5 gap-2">
              {questions.map((q, i) => {
                const qSec = (q.topic || exam.subject || "Section A").toUpperCase().trim();
                if (qSec !== activeSection) return null;

                return (
                  <button
                    key={q.id}
                    onClick={() => {
                      revertUnsavedChanges(current.id);
                      handleQuestionSelect(i);
                      if (window.innerWidth < 768) setIsSidebarOpen(false);
                    }}
                    className={`${getButtonClass(q.id, i)} cursor-pointer`}
                  >
                    {String(i + 1).padStart(2, "0")}
                    {status[q.id] === "answeredAndMarkedForReview" && (
                      <span className="absolute -bottom-0.5 -right-0.5 w-2 h-2 bg-emerald-400 rounded-full border border-black"></span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* 5. BACKDROP CONFIRMATION MODAL ON SUBMIT */}
      {submitModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="aegis-exam-submit-modal bg-[#0b0f19] border border-white/20 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden text-white">
            <div className="bg-black/60 px-5 py-3.5 font-bold text-sm uppercase flex justify-between items-center border-b border-white/10">
              <span className="tracking-wide">Final Examination Submission</span>
              <button
                onClick={() => setSubmitModalOpen(false)}
                className="text-slate-400 hover:text-white text-lg font-bold outline-none cursor-pointer"
              >
                &times;
              </button>
            </div>
            
            <div className="p-6 text-xs text-slate-300 leading-relaxed font-sans space-y-4">
              <p className="font-semibold text-slate-200 text-sm">
                Here is your attempt summary across all examination sections:
              </p>
              
              <table className="w-full border-collapse border border-white/10 text-left rounded-xl overflow-hidden">
                <tbody>
                  <tr className="border-b border-white/10 bg-white/[0.02]">
                    <td className="p-2.5 border-r border-white/10 text-slate-400 font-mono">Total Questions:</td>
                    <td className="p-2.5 text-white font-bold">{questions.length}</td>
                  </tr>
                  <tr className="border-b border-white/10 bg-emerald-500/10">
                    <td className="p-2.5 border-r border-white/10 text-emerald-400 font-semibold">Answered:</td>
                    <td className="p-2.5 text-emerald-300 font-bold">{counts.answered}</td>
                  </tr>
                  <tr className="border-b border-white/10 bg-rose-500/10">
                    <td className="p-2.5 border-r border-white/10 text-rose-400 font-semibold">Not Answered:</td>
                    <td className="p-2.5 text-rose-300 font-bold">{counts.notAnswered}</td>
                  </tr>
                  <tr className="border-b border-white/10 bg-purple-500/10">
                    <td className="p-2.5 border-r border-white/10 text-purple-400 font-semibold">Marked for Review:</td>
                    <td className="p-2.5 text-purple-300 font-bold">{counts.markedForReview}</td>
                  </tr>
                  <tr className="border-b border-white/10 bg-indigo-500/10">
                    <td className="p-2.5 border-r border-white/10 text-indigo-400 font-semibold">Answered &amp; Marked:</td>
                    <td className="p-2.5 text-indigo-300 font-bold">{counts.answeredAndMarkedForReview}</td>
                  </tr>
                  <tr className="bg-white/[0.02]">
                    <td className="p-2.5 border-r border-white/10 text-slate-500 font-mono">Not Visited:</td>
                    <td className="p-2.5 text-slate-400 font-bold">{counts.notVisited}</td>
                  </tr>
                </tbody>
              </table>
              
              <div className="pt-2 text-center">
                <p className="font-bold text-amber-400 text-sm">
                  Are you ready to submit your final responses?
                </p>
                <p className="text-slate-400 text-[11px] mt-1">
                  Once confirmed, responses will be encrypted and submitted. This action is irreversible.
                </p>
              </div>
            </div>
            
            <div className="bg-black/60 px-6 py-3.5 border-t border-white/10 flex justify-end gap-3">
              <button
                onClick={() => setSubmitModalOpen(false)}
                className="px-4 py-2 bg-white/10 hover:bg-white/15 border border-white/15 text-slate-300 rounded-xl font-semibold text-xs transition cursor-pointer"
              >
                Return to Exam
              </button>
              <button
                onClick={() => executeSubmission(false)}
                disabled={submitting}
                className="px-6 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:brightness-110 text-white rounded-xl font-bold shadow-lg shadow-emerald-600/30 text-xs uppercase disabled:opacity-50 cursor-pointer"
              >
                {submitting ? "Submitting..." : "Yes, Submit Exam"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. NON-INTRUSIVE PROCTORING WARNING MODAL */}
      {showWarningModal && (
        <div className="fixed top-4 right-4 z-[9999] max-w-md w-[calc(100%-2rem)] bg-[#090D16] border border-amber-500/40 rounded-2xl shadow-2xl p-4 text-white">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex-shrink-0 w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center text-lg font-bold">
                ⚠️
              </div>
              <div>
                <h4 className="text-sm font-bold text-white uppercase tracking-tight">Proctoring Warning</h4>
                <p className="text-xs text-slate-300 mt-0.5 leading-relaxed">
                  {warningModalReason || "Security anomaly detected. This event has been logged for invigilators."}
                </p>
              </div>
            </div>
            <button
              onClick={() => setShowWarningModal(false)}
              className="text-slate-400 hover:text-white text-sm font-bold p-1 cursor-pointer"
            >
              ✕
            </button>
          </div>
          <div className="mt-3 flex justify-end">
            <button
              onClick={() => setShowWarningModal(false)}
              className="min-h-[40px] px-4 py-1.5 bg-white hover:bg-neutral-200 text-black font-semibold text-xs rounded-full cursor-pointer"
            >
              Acknowledge &amp; Continue
            </button>
          </div>
        </div>
      )}

      {/* 7. STRICT FULLSCREEN LOCKOUT SHIELD */}
      {isStrictModeActive && !isFullscreen && (
        <div className="fixed inset-0 z-[100000] bg-gray-950/95 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center text-white select-none">
          <div className="w-20 h-20 rounded-full bg-red-600/20 border-2 border-red-500 flex items-center justify-center mb-6 animate-bounce shadow-2xl">
            <svg className="w-10 h-10 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          </div>
          <div className="bg-red-500/10 border border-red-500/30 text-red-400 text-xs font-black uppercase tracking-widest px-4 py-1.5 rounded-full mb-3 shadow-inner">
            SECURITY PROTOCOL ACTIVE • UFM STRIKE #{ufmStrikeCount}
          </div>
          <h2 className="text-2xl sm:text-3xl font-black text-white uppercase tracking-tight mb-3">
            Strict Fullscreen Terminal Required
          </h2>
          <p className="text-sm text-gray-300 max-w-lg mb-8 leading-relaxed">
            You have exited fullscreen security mode. Under HRTA AEGIS Examination Regulations, escaping fullscreen is strictly prohibited. All violations are timestamped and logged for invigilator scrutiny.
          </p>
          <button
            onClick={() => {
              try {
                if (document.documentElement.requestFullscreen) {
                  document.documentElement.requestFullscreen().catch(() => {});
                } else if (document.documentElement.webkitRequestFullscreen) {
                  document.documentElement.webkitRequestFullscreen().catch(() => {});
                }
              } catch (_) {}
              setIsFullscreen(true);
            }}
            className="bg-red-600 hover:bg-red-700 text-white font-black text-sm uppercase px-8 py-3.5 rounded-lg shadow-xl hover:shadow-red-600/50 transition-all flex items-center gap-2 cursor-pointer active:scale-95"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M4 8V4m0 0h4M4 4l5 5m11-5h-4m4 0v4m0-4l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" />
            </svg>
            Return to Strict Fullscreen Mode
          </button>
        </div>
      )}

      {/* 8. MANDATORY ENTIRE SCREEN SHARE RECOVERY MODAL */}
      {isProctoringActive && screenAccessLost && (
        <div className="fixed inset-0 z-[100001] bg-slate-950/95 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center text-white select-none">
          <div className="w-20 h-20 rounded-full bg-cyan-600/20 border-2 border-cyan-500 flex items-center justify-center mb-6 animate-pulse shadow-2xl">
            <svg className="w-10 h-10 text-cyan-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
            </svg>
          </div>
          <div className="bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 text-xs font-black uppercase tracking-widest px-4 py-1.5 rounded-full mb-3 shadow-inner">
            MANDATORY TELEMETRY STREAM REQUIRED
          </div>
          <h2 className="text-2xl sm:text-3xl font-black text-white uppercase tracking-tight mb-3">
            Entire Screen Sharing Required
          </h2>
          <p className="text-sm text-slate-300 max-w-lg mb-8 leading-relaxed">
            Entire computer screen sharing must stay active throughout this proctored examination. Please select your &quot;Entire Screen&quot; (not a single window or browser tab) to stream live proctoring telemetry.
          </p>
          <button
            onClick={restoreScreenAccess}
            className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black text-sm uppercase px-8 py-3.5 rounded-xl shadow-xl hover:shadow-cyan-500/50 transition-all flex items-center gap-2 cursor-pointer active:scale-95"
          >
            Enable Entire Screen Sharing Now →
          </button>
        </div>
      )}

      {/* 9. CONTROLLED NON-BLOCKING WEBCAM RECOVERY BANNER (Controlled Degraded State) */}
      {isProctoringActive && cameraAccessLost && (
        <div className="fixed top-0 left-0 right-0 z-[100000] bg-red-600 text-white px-4 py-2 flex items-center justify-between shadow-xl text-xs font-bold tracking-wide animate-pulse">
          <div className="flex items-center gap-2">
            <svg className="w-5 h-5 text-white shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
            </svg>
            <span>⚠️ WEBCAM DISCONNECTED (PROCTORING DEGRADED) — Automatic reconnection running in background. Your exam answers continue to save safely.</span>
          </div>
          <button
            onClick={restoreCameraAccess}
            className="bg-white text-red-700 hover:bg-red-50 text-[11px] font-black uppercase px-3.5 py-1 rounded shadow cursor-pointer transition active:scale-95"
          >
            Reconnect Camera Now
          </button>
        </div>
      )}

      {/* 10. SUBJECTIVE QR CODE UPLOAD MODAL */}
      {qrModalOpen && (
        <div className="fixed inset-0 z-[100005] bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-[#090D16] rounded-3xl max-w-sm w-full p-6 text-center shadow-2xl space-y-4 border border-white/[0.1] text-white">
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
              <div className="flex items-center gap-2">
                <QrCode className="w-5 h-5 text-emerald-400" />
                <h3 className="font-bold text-sm text-white">Scan to Upload Handwritten Work</h3>
              </div>
              <button 
                onClick={cancelSubjectiveQrModal}
                className="text-slate-400 hover:text-white p-1.5 rounded-full hover:bg-white/10 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {qrLoading ? (
              <div className="py-12 flex flex-col items-center justify-center space-y-3">
                <div className="w-8 h-8 border-2 border-white/20 border-t-emerald-400 rounded-full animate-spin"></div>
                <p className="text-xs text-slate-400">Generating single-use QR authorization token...</p>
              </div>
            ) : qrDataUrl ? (
              <div className="space-y-4">
                {/* Crisp white quiet-zone specifically for QR scanner contrast */}
                <div className="bg-white p-3 rounded-2xl inline-block">
                  <img src={qrDataUrl} alt="QR Code" className="w-48 h-48 mx-auto" />
                </div>
                <div className="text-xs text-slate-400 space-y-1">
                  <p className="font-semibold text-white">Scan using smartphone camera or mobile browser</p>
                  <p className="text-[11px] text-slate-400">
                    Takes photos directly and optimizes high-resolution uploads up to 100 MB.
                  </p>
                </div>
                <div className="pt-2 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => openSubjectiveQrModal(qrModalQuestionId)}
                    className="w-full min-h-[44px] bg-white hover:bg-neutral-200 text-black font-semibold text-xs py-2.5 rounded-full flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Generate New / Refresh QR</span>
                  </button>
                  <button
                    type="button"
                    onClick={cancelSubjectiveQrModal}
                    className="w-full min-h-[44px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-white font-semibold text-xs py-2.5 rounded-full transition cursor-pointer"
                  >
                    Done / Close Modal
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* 11. HIGH-RESOLUTION LIGHTBOX VIEWER */}
      {lightboxImage && (
        <div className="fixed inset-0 z-[100010] bg-black/95 backdrop-blur-md flex flex-col items-center justify-center p-4 select-none">
          {/* Controls Bar */}
          <div className="absolute top-4 right-4 flex items-center gap-3 z-10">
            <button
              onClick={() => setLightboxRotation(prev => (prev + 90) % 360)}
              className="bg-white/10 hover:bg-white/20 text-white p-2.5 rounded-full backdrop-blur-sm transition"
              title="Rotate 90°"
            >
              <RotateCw className="w-5 h-5" />
            </button>
            <button
              onClick={() => setLightboxZoom(prev => Math.min(3, prev + 0.25))}
              className="bg-white/10 hover:bg-white/20 text-white p-2.5 rounded-full backdrop-blur-sm transition"
              title="Zoom In"
            >
              <ZoomIn className="w-5 h-5" />
            </button>
            <button
              onClick={() => { setLightboxImage(null); setLightboxRotation(0); setLightboxZoom(1); }}
              className="bg-white/10 hover:bg-white/20 text-white p-2.5 rounded-full backdrop-blur-sm transition"
              title="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="max-w-4xl max-h-[85vh] overflow-auto flex items-center justify-center p-2">
            <img 
              src={lightboxImage} 
              alt="High Resolution Preview" 
              style={{
                transform: `rotate(${lightboxRotation}deg) scale(${lightboxZoom})`,
                transition: 'transform 0.2s ease-out'
              }}
              className="max-h-[80vh] max-w-[90vw] object-contain rounded shadow-2xl"
            />
          </div>
        </div>
      )}

      {/* AUTHORITATIVE PROCTOR LOCK OVERLAY */}
      {isProctorLocked && (
        <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-slate-900 border border-amber-500/40 rounded-2xl p-6 text-center shadow-2xl shadow-amber-950/50">
            <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <AlertCircle className="w-8 h-8 animate-pulse" />
            </div>
            <h2 className="text-xl font-bold text-white mb-2">Examination Interface Paused</h2>
            <p className="text-sm text-slate-300 mb-4">
              {lockReason || 'A proctoring security event has occurred. Your session has been temporarily paused for administrator review.'}
            </p>
            <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 text-xs text-slate-400 mb-6 text-left space-y-1">
              <div>• Audio/video stream remains recorded and active.</div>
              <div>• Do not close this browser tab or disconnect network.</div>
              <div>• Once reviewed by the proctor, examination will resume automatically.</div>
            </div>
            {unlockRequestSent ? (
              <div className="inline-flex items-center gap-2 text-sm text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-4 py-2 rounded-xl">
                <CheckCircle2 className="w-4 h-4" />
                Unlock request submitted to proctoring desk.
              </div>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  setUnlockRequestSent(true);
                  toast.success("Unlock request transmitted to proctor.");
                  try {
                    if (proctorChannelRef.current) {
                      sendRealtimeBroadcast(proctorChannelRef.current, 'signal', {
                        type: 'unlock_request',
                        studentId: userId,
                        examId,
                        timestamp: Date.now()
                      });
                    }
                  } catch (_) {}
                }}
                className="w-full py-2.5 px-4 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-sm transition shadow-lg shadow-amber-500/20"
              >
                Request Proctor Unlock
              </button>
            )}
          </div>
        </div>
      )}

      {/* PROCTOR REJECTION / DISQUALIFICATION OVERLAY */}
      {isRejected && (
        <div className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-md flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-slate-900 border border-rose-500/40 rounded-2xl p-6 text-center shadow-2xl shadow-rose-950/50">
            <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-400">
              <AlertCircle className="w-8 h-8" />
            </div>
            <h2 className="text-xl font-bold text-white mb-2">Examination Session Flagged</h2>
            <p className="text-sm text-slate-300 mb-4">
              Your examination attempt has been flagged by proctoring administration due to multiple confirmed security violations.
            </p>
            <button
              type="button"
              onClick={() => navigate('/student/dashboard')}
              className="w-full py-2.5 px-4 bg-slate-800 hover:bg-slate-700 text-white font-semibold rounded-xl text-sm transition border border-slate-700"
            >
              Return to Portal Dashboard
            </button>
          </div>
        </div>
      )}

    </div>
  );
}
