import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Room, RoomEvent, Track, VideoQuality } from 'livekit-client';
import { getAuthToken } from '../../lib/authToken';
import {
  Volume2, VolumeX, Maximize2, Lock,
  Camera, Monitor, Users, Radio, RefreshCw, AlertTriangle,
  ChevronLeft, ChevronRight, Clock, Send
} from 'lucide-react';
import { toast } from 'sonner';

const API_BASE_URL = (() => {
  return (
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL) ||
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL) ||
    (typeof process !== 'undefined' && process.env?.VITE_API_URL) ||
    (typeof window !== 'undefined' ? window.location.origin : '')
  );
})();

const GRID_PAGE_SIZE = 16;

function isScreenPublication(pub) {
  if (!pub) return false;
  const tName = String(pub.trackName || '').toLowerCase();
  return tName.includes('screen') || pub.source === Track.Source.ScreenShare;
}

/**
 * Individual Candidate Video & Audio Tile in Google Meet Style Grid
 */
function StudentProctorTile({
  participant,
  sessionInfo,
  isMuted,
  onToggleMute,
  onScreenViewChange,
  onSendWarning,
  onLockCandidate,
  onExtendTime,
  onFocusCandidate,
  isFocused,
  trackTick = 0
}) {
  const [currentView, setCurrentView] = useState('camera'); // 'camera' | 'screen'
  const [cameraTrack, setCameraTrack] = useState(null);
  const [screenTrack, setScreenTrack] = useState(null);
  const [hasScreenPublished, setHasScreenPublished] = useState(false);
  const [audioTrack, setAudioTrack] = useState(null);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const videoRef = useRef(null);
  const audioRef = useRef(null);

  // Extract student ID from identity: 'student:<studentId>:session:<sessionId>'
  const identity = participant?.identity || '';
  const parsedStudentId = identity.startsWith('student:') ? identity.split(':')[1] : identity;

  // Resolve metadata & name
  let candidateName = participant?.name || 'Candidate';
  let applicationId = '';
  if (sessionInfo) {
    candidateName = sessionInfo.students?.full_name || candidateName;
    applicationId = sessionInfo.students?.application_id || '';
  }

  // Inspect publications to discover tracks
  const updateTracks = useCallback(() => {
    if (!participant) return;

    let cam = null;
    let scr = null;
    let scrPublished = false;
    let aud = null;

    const pubs = participant.trackPublications
      ? Array.from(participant.trackPublications.values())
      : [];

    pubs.forEach((pub) => {
      if (pub.kind === Track.Kind.Video || pub.track?.kind === Track.Kind.Video) {
        if (isScreenPublication(pub)) {
          scrPublished = true;
          if (pub.track) scr = pub.track;
        } else if (pub.track) {
          cam = pub.track;
        }
      } else if (pub.kind === Track.Kind.Audio || pub.track?.kind === Track.Kind.Audio) {
        if (pub.track) aud = pub.track;
      }
    });

    setCameraTrack(cam);
    setScreenTrack(scr);
    setHasScreenPublished(scrPublished);
    setAudioTrack(aud);
  }, [participant]);

  useEffect(() => {
    updateTracks();

    const handleTrackUpdate = () => updateTracks();
    const handleSpeakingChanged = (speaking) => setIsSpeaking(speaking);

    participant.on(RoomEvent.TrackSubscribed, handleTrackUpdate);
    participant.on(RoomEvent.TrackUnsubscribed, handleTrackUpdate);
    participant.on(RoomEvent.TrackPublished, handleTrackUpdate);
    participant.on(RoomEvent.TrackUnpublished, handleTrackUpdate);
    participant.on(RoomEvent.IsSpeakingChanged, handleSpeakingChanged);

    let pollCount = 0;
    const pollTimer = setInterval(() => {
      updateTracks();
      pollCount++;
      if (pollCount > 4) clearInterval(pollTimer);
    }, 1000);

    return () => {
      clearInterval(pollTimer);
      participant.off(RoomEvent.TrackSubscribed, handleTrackUpdate);
      participant.off(RoomEvent.TrackUnsubscribed, handleTrackUpdate);
      participant.off(RoomEvent.TrackPublished, handleTrackUpdate);
      participant.off(RoomEvent.TrackUnpublished, handleTrackUpdate);
      participant.off(RoomEvent.IsSpeakingChanged, handleSpeakingChanged);
    };
  }, [participant, updateTracks, trackTick]);

  // Notify parent when admin switches this tile to Screen view so SFU subscribes on demand
  useEffect(() => {
    onScreenViewChange?.(identity, currentView === 'screen');
    return () => {
      onScreenViewChange?.(identity, false);
    };
  }, [identity, currentView, onScreenViewChange]);

  // Attach video track to video element
  useEffect(() => {
    const activeTrack = currentView === 'screen' && screenTrack ? screenTrack : cameraTrack;
    const el = videoRef.current;
    if (activeTrack && el) {
      try {
        el.muted = true;
        el.defaultMuted = true;
        el.playsInline = true;
        activeTrack.attach(el);
        const playPromise = el.play();
        if (playPromise !== undefined) {
          playPromise.catch((e) => {
            if (e.name !== 'AbortError') {
              console.warn('[LiveKit Tile Video Play]', e.message);
            }
          });
        }
      } catch (err) {
        console.warn('[LiveKit Tile Video Attach]', err);
      }
    }
    return () => {
      if (activeTrack && el) {
        try { activeTrack.detach(el); } catch (_) {}
      }
    };
  }, [currentView, cameraTrack, screenTrack]);

  // Attach audio track ONLY when audioTrack changes (never detach/reattach on mute toggle)
  useEffect(() => {
    const el = audioRef.current;
    if (audioTrack && el) {
      try {
        el.playsInline = true;
        audioTrack.attach(el);
      } catch (err) {
        console.warn('[LiveKit Tile Audio Attach]', err);
      }
    }
    return () => {
      if (audioTrack && el) {
        try { audioTrack.detach(el); } catch (_) {}
      }
    };
  }, [audioTrack]);

  // Toggle mute state cleanly without detaching audio element
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.muted = isMuted;
    if (!isMuted && audioTrack) {
      el.play().catch((e) => {
        if (e.name !== 'AbortError') {
          console.warn('[LiveKit Tile Audio Play]', e.message);
        }
      });
    }
  }, [isMuted, audioTrack]);

  return (
    <div className={`relative bg-[#0b0f19] border ${
      isSpeaking ? 'border-emerald-500 shadow-[0_0_15px_rgba(16,185,129,0.3)]' : 'border-white/10'
    } rounded-2xl overflow-hidden flex flex-col transition-all group duration-200 aspect-[4/3] md:aspect-video`}>
      {/* Dedicated audio element for candidate WebRTC audio */}
      <audio ref={audioRef} autoPlay playsInline muted={isMuted} />

      {/* Main Video Viewport */}
      <div className="relative flex-1 bg-black flex items-center justify-center overflow-hidden">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="w-full h-full object-cover"
        />

        {/* Placeholder if active stream is buffering */}
        {((!cameraTrack && currentView === 'camera') || (!screenTrack && currentView === 'screen')) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/80 text-slate-500 gap-2">
            {currentView === 'screen'
              ? <Monitor className="w-8 h-8 animate-pulse text-slate-600" />
              : <Camera className="w-8 h-8 animate-pulse text-slate-600" />}
            <span className="text-xs font-mono">
              {currentView === 'screen' ? 'Subscribing Screen...' : 'Connecting Camera...'}
            </span>
          </div>
        )}

        {/* View Switcher Badge (if Screen Share is published) */}
        {(hasScreenPublished || screenTrack) && (
          <div className="absolute top-2 left-2 z-10 flex bg-black/70 backdrop-blur-md border border-white/10 rounded-lg p-0.5">
            <button
              onClick={() => setCurrentView('camera')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer ${
                currentView === 'camera' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Camera className="w-3 h-3" /> Cam
            </button>
            <button
              onClick={() => setCurrentView('screen')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer ${
                currentView === 'screen' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Monitor className="w-3 h-3" /> Screen
            </button>
          </div>
        )}

        {/* Speaking Pulse Badge */}
        {isSpeaking && (
          <div className="absolute top-2 right-2 z-10 bg-emerald-500/90 text-slate-950 text-[10px] font-black uppercase px-2 py-0.5 rounded-full flex items-center gap-1 shadow-lg animate-pulse">
            <span className="w-1.5 h-1.5 rounded-full bg-slate-950"></span> Speaking
          </div>
        )}

        {/* Hover Quick Actions Overlay */}
        <div className="absolute inset-0 bg-slate-950/75 backdrop-blur-sm opacity-0 group-hover:opacity-100 flex items-center justify-center gap-2 transition-opacity z-20">
          <button
            onClick={() => onToggleMute(participant.identity)}
            title={isMuted ? 'Listen to candidate audio' : 'Mute candidate audio'}
            className={`p-2.5 rounded-xl border font-bold text-xs transition-colors cursor-pointer ${
              !isMuted
                ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                : 'bg-white/10 text-white hover:bg-white/20 border-white/10'
            }`}
          >
            {!isMuted ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          <button
            onClick={() => onSendWarning(parsedStudentId, candidateName)}
            title="Send real-time proctor warning"
            className="p-2.5 bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-slate-950 border border-amber-500/30 rounded-xl font-bold text-xs transition-colors cursor-pointer"
          >
            <AlertTriangle className="w-4 h-4" />
          </button>

          <button
            onClick={() => onLockCandidate(parsedStudentId, candidateName)}
            title="Lock candidate terminal"
            className="p-2.5 bg-red-500/20 hover:bg-red-500 text-red-300 hover:text-white border border-red-500/30 rounded-xl font-bold text-xs transition-colors cursor-pointer"
          >
            <Lock className="w-4 h-4" />
          </button>

          <button
            onClick={() => onExtendTime?.(parsedStudentId, candidateName)}
            title="Grant +15m server-authoritative extra time"
            className="p-2.5 bg-indigo-500/20 hover:bg-indigo-500 text-indigo-300 hover:text-white border border-indigo-500/30 rounded-xl font-bold text-xs transition-colors cursor-pointer"
          >
            <Clock className="w-4 h-4" />
          </button>

          <button
            onClick={() => onFocusCandidate(participant, sessionInfo)}
            title="Enlarge candidate view"
            className="p-2.5 bg-cyan-500/20 hover:bg-cyan-500 text-cyan-300 hover:text-slate-950 border border-cyan-500/30 rounded-xl font-bold text-xs transition-colors cursor-pointer"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Candidate Identification Footer Bar */}
      <div className="bg-[#0f172a] px-3 py-2 flex items-center justify-between border-t border-white/5">
        <div className="min-w-0 pr-2">
          <p className="text-xs font-bold text-white truncate">{candidateName}</p>
          <p className="text-[10px] text-slate-400 font-mono truncate">
            {applicationId || parsedStudentId.substring(0, 10)}
          </p>
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          {/* Audio State Icon */}
          <button
            onClick={() => onToggleMute(participant.identity)}
            title={isMuted ? 'Unmute candidate' : 'Mute candidate'}
            className={`p-1 rounded cursor-pointer transition-colors ${
              !isMuted ? 'text-emerald-400 bg-emerald-500/10' : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            {!isMuted ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
          </button>

          <span className="w-2 h-2 rounded-full bg-emerald-500" title="Online & Streaming" />
        </div>
      </div>
    </div>
  );
}

/**
 * Main Google Meet Style Multi-Student LiveKit Proctoring Grid
 * Uses SFU selective subscription (autoSubscribe: false) + pagination + on-demand audio/screen
 */
export default function LiveKitExamProctorGrid({
  exams = [],
  activeSessions = [],
  selectedExamId: initialExamId,
  onIssueWarning,
  onLockCandidateTerminal,
  onClose
}) {
  const [selectedExamId, setSelectedExamId] = useState(initialExamId || '');
  const [selectedBatchId, setSelectedBatchId] = useState('');
  const [connectionStatus, setConnectionStatus] = useState('idle'); // 'idle' | 'connecting' | 'connected' | 'error'
  const [liveOps, setLiveOps] = useState({ active: 0, submitted: 0, timeExtended: 0, broadcasts: [] });
  const [broadcastInput, setBroadcastInput] = useState('');
  const [broadcastSeverity, setBroadcastSeverity] = useState('info');
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [roomParticipants, setRoomParticipants] = useState([]);
  // Track actively UNMUTED participant identities (empty = everyone muted by default; single-tile unmute always works)
  const [unmutedParticipants, setUnmutedParticipants] = useState(() => new Set());
  // Track identities whose tile currently requested Screen view (for on-demand SFU screen subscription)
  const [screenViewParticipants, setScreenViewParticipants] = useState(() => new Set());
  const [focusedCandidate, setFocusedCandidate] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [trackTick, setTrackTick] = useState(0);

  const roomRef = useRef(null);
  const activeExamIdRef = useRef('');
  const isConnectingRef = useRef(false);

  // Sync selected exam if changed from parent prop
  useEffect(() => {
    if (initialExamId && initialExamId !== selectedExamId) {
      setSelectedExamId(initialExamId);
    }
  }, [initialExamId]);

  // Auto-select first exam with active sessions or first published exam
  useEffect(() => {
    if (!selectedExamId && exams.length > 0) {
      if (activeSessions.length > 0 && activeSessions[0]?.exam_id) {
        setSelectedExamId(activeSessions[0].exam_id);
      } else {
        setSelectedExamId(exams[0].id);
      }
    }
  }, [exams, activeSessions, selectedExamId]);

  // Reset pagination & audio state when exam/filter changes
  useEffect(() => {
    setCurrentPage(1);
  }, [selectedExamId, selectedBatchId, searchQuery]);

  // Connect to LiveKit Room with selective subscription (autoSubscribe: false)
  const connectToExamRoom = useCallback(async (targetExamId) => {
    if (!targetExamId) return;

    if (
      roomRef.current &&
      activeExamIdRef.current === targetExamId &&
      (roomRef.current.state === 'connected' || isConnectingRef.current)
    ) {
      return;
    }

    if (roomRef.current) {
      try { roomRef.current.disconnect(); } catch (_) {}
      roomRef.current = null;
    }

    activeExamIdRef.current = targetExamId;
    isConnectingRef.current = true;
    setConnectionStatus('connecting');
    setRoomParticipants([]);
    setUnmutedParticipants(new Set());
    setScreenViewParticipants(new Set());

    try {
      const token = await getAuthToken();

      const headers = {
        'Content-Type': 'application/json',
        'X-HRTA-CSRF': '1'
      };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
        headers['x-admin-token'] = token;
        headers['x-session-token'] = token;
      }

      const resp = await fetch(`${API_BASE_URL}/api/webrtc/livekit-token`, {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ examId: targetExamId, token })
      });

      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || `Failed to acquire token (${resp.status})`);
      }

      const lkData = await resp.json();
      if (!lkData.token || !lkData.url) {
        throw new Error('Invalid LiveKit credentials received from server.');
      }

      const lkRoom = new Room({
        adaptiveStream: true,
        dynacast: true
      });

      const refreshParticipants = () => {
        const participants = Array.from(lkRoom.remoteParticipants.values()).filter((p) => {
          const ident = String(p.identity || '');
          return !ident.startsWith('admin:');
        });
        setRoomParticipants(participants);
        setTrackTick((t) => t + 1);
      };

      lkRoom.on(RoomEvent.ParticipantConnected, refreshParticipants);
      lkRoom.on(RoomEvent.ParticipantDisconnected, refreshParticipants);
      lkRoom.on(RoomEvent.TrackSubscribed, refreshParticipants);
      lkRoom.on(RoomEvent.TrackUnsubscribed, refreshParticipants);
      lkRoom.on(RoomEvent.TrackPublished, refreshParticipants);
      lkRoom.on(RoomEvent.TrackUnpublished, refreshParticipants);
      lkRoom.on(RoomEvent.Disconnected, () => {
        setConnectionStatus('idle');
        setRoomParticipants([]);
      });

      // Selective subscription: admin only downloads tracks for visible page tiles + actively unmuted audio
      await lkRoom.connect(lkData.url, lkData.token, { autoSubscribe: false });
      roomRef.current = lkRoom;
      setConnectionStatus('connected');
      refreshParticipants();

      toast.success(`Joined LiveKit SFU Room (${lkData.room})`);
    } catch (err) {
      console.error('[LiveKit Proctor Grid] Connection error:', err);
      setConnectionStatus('error');
      toast.error(`LiveKit connection failed: ${err.message}`);
    } finally {
      isConnectingRef.current = false;
    }
  }, []);

  // Connect on exam change
  useEffect(() => {
    if (selectedExamId) {
      connectToExamRoom(selectedExamId);
    }
  }, [selectedExamId, connectToExamRoom]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      if (roomRef.current) {
        try { roomRef.current.disconnect(); } catch (_) {}
        roomRef.current = null;
      }
    };
  }, []);

  const handleScreenViewChange = useCallback((identity, isViewingScreen) => {
    if (!identity) return;
    setScreenViewParticipants((prev) => {
      const has = prev.has(identity);
      if (isViewingScreen === has) return prev;
      const next = new Set(prev);
      if (isViewingScreen) next.add(identity);
      else next.delete(identity);
      return next;
    });
  }, []);

  // Derive unique batches present in activeSessions
  const activeBatches = useMemo(
    () => Array.from(new Set(activeSessions.map((s) => s.students?.batch_id).filter(Boolean))),
    [activeSessions]
  );

  // Set of authorized in-progress student IDs for this exam & batch
  const inProgressStudentIds = useMemo(() => {
    return new Set(
      activeSessions
        .filter((s) => {
          const matchesExam = !selectedExamId || s.exam_id === selectedExamId;
          const matchesBatch = !selectedBatchId || s.students?.batch_id === selectedBatchId;
          return matchesExam && matchesBatch;
        })
        .map((s) => String(s.student_id).toLowerCase())
    );
  }, [activeSessions, selectedExamId, selectedBatchId]);

  // Filter live SFU participants
  const filteredParticipants = useMemo(() => {
    return roomParticipants.filter((p) => {
      const ident = (p.identity || '').toLowerCase();

      if (activeSessions.length > 0) {
        const isCandidateActive = Array.from(inProgressStudentIds).some((sid) => ident.includes(sid));
        if (!isCandidateActive) return false;
      }

      if (!searchQuery) return true;
      const q = searchQuery.toLowerCase();
      const name = (p.name || '').toLowerCase();
      const session = activeSessions.find((s) => ident.includes(String(s.student_id).toLowerCase()));
      const fullName = (session?.students?.full_name || '').toLowerCase();
      const appId = (session?.students?.application_id || '').toLowerCase();
      return name.includes(q) || ident.includes(q) || fullName.includes(q) || appId.includes(q);
    });
  }, [roomParticipants, activeSessions, inProgressStudentIds, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredParticipants.length / GRID_PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const visibleParticipants = useMemo(() => {
    const start = (safePage - 1) * GRID_PAGE_SIZE;
    return filteredParticipants.slice(start, start + GRID_PAGE_SIZE);
  }, [filteredParticipants, safePage]);

  // Authoritative SFU Selective Subscription Sync:
  // Only subscribe to camera video on visible page, screen share on demand, and audio ONLY when unmuted
  useEffect(() => {
    const lkRoom = roomRef.current;
    if (!lkRoom || connectionStatus !== 'connected') return;

    const visibleIds = new Set(visibleParticipants.map((p) => p.identity));
    const focusedId = focusedCandidate?.participant?.identity || null;
    if (focusedId) visibleIds.add(focusedId);

    for (const participant of lkRoom.remoteParticipants.values()) {
      const ident = String(participant.identity || '');
      if (ident.startsWith('admin:')) continue;

      const isVisible = visibleIds.has(ident);
      const isFocused = focusedId === ident;
      const wantsScreen = isFocused || screenViewParticipants.has(ident);
      const wantsAudio = unmutedParticipants.has(ident);

      for (const pub of participant.trackPublications.values()) {
        try {
          if (pub.kind === Track.Kind.Audio) {
            const shouldSubAudio = isVisible && wantsAudio;
            if (typeof pub.setSubscribed === 'function') {
              pub.setSubscribed(shouldSubAudio);
            }
          } else if (pub.kind === Track.Kind.Video) {
            const isScreen = isScreenPublication(pub);
            const shouldSubVideo = isScreen ? (isVisible && wantsScreen) : isVisible;
            if (typeof pub.setSubscribed === 'function') {
              pub.setSubscribed(shouldSubVideo);
            }
            if (shouldSubVideo && typeof pub.setVideoQuality === 'function') {
              pub.setVideoQuality(isFocused ? VideoQuality.HIGH : VideoQuality.LOW);
            }
          }
        } catch (_) {}
      }
    }
  }, [
    connectionStatus,
    visibleParticipants,
    focusedCandidate,
    unmutedParticipants,
    screenViewParticipants,
    trackTick
  ]);

  // Toggle individual candidate audio cleanly (unlocks browser audio autoplay on gesture)
  const handleToggleMute = useCallback((participantIdentity) => {
    if (roomRef.current && typeof roomRef.current.startAudio === 'function') {
      roomRef.current.startAudio().catch(() => {});
    }
    setUnmutedParticipants((prev) => {
      const next = new Set(prev);
      if (next.has(participantIdentity)) {
        next.delete(participantIdentity);
        toast('Muted candidate microphone');
      } else {
        next.add(participantIdentity);
        toast.success('Listening to candidate microphone');
      }
      return next;
    });
  }, []);

  const anyUnmuted = unmutedParticipants.size > 0;

  // Toggle Master Mute / Unmute for visible page candidates
  const handleToggleMuteAll = useCallback(() => {
    if (anyUnmuted) {
      setUnmutedParticipants(new Set());
      toast('Muted all audio streams');
    } else {
      if (roomRef.current && typeof roomRef.current.startAudio === 'function') {
        roomRef.current.startAudio().catch(() => {});
      }
      const visibleIdentities = new Set(visibleParticipants.map((p) => p.identity));
      setUnmutedParticipants(visibleIdentities);
      toast(`Listening to ${visibleIdentities.size} visible candidate audio channel(s)`);
    }
  }, [anyUnmuted, visibleParticipants]);

  const selectedExam = exams.find((e) => e.id === selectedExamId);

  const fetchLiveOps = useCallback(async (examIdToLoad) => {
    if (!examIdToLoad) return;
    try {
      const token = getAuthToken();
      const res = await fetch(`${API_BASE_URL}/api/admin/exams/${encodeURIComponent(examIdToLoad)}/live-ops`, {
        headers: { Authorization: `Bearer ${token}` },
        credentials: 'include'
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setLiveOps({
          active: data.counts?.active || 0,
          submitted: data.counts?.submitted || 0,
          timeExtended: data.counts?.timeExtended || 0,
          broadcasts: data.broadcasts || []
        });
      }
    } catch (_) {}
  }, []);

  useEffect(() => {
    if (!selectedExamId) return;
    fetchLiveOps(selectedExamId);
    const id = setInterval(() => fetchLiveOps(selectedExamId), 20000);
    return () => clearInterval(id);
  }, [selectedExamId, fetchLiveOps]);

  const handlePublishBroadcast = async (e) => {
    e.preventDefault();
    if (!selectedExamId || !broadcastInput.trim()) return;
    try {
      setSendingBroadcast(true);
      const token = getAuthToken();
      const res = await fetch(`${API_BASE_URL}/api/admin/exams/${encodeURIComponent(selectedExamId)}/broadcast`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-HRTA-CSRF': '1'
        },
        credentials: 'include',
        body: JSON.stringify({
          message: broadcastInput.trim(),
          severity: broadcastSeverity
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        toast.success('Errata broadcast published to all active exam terminals.');
        setBroadcastInput('');
        fetchLiveOps(selectedExamId);
      } else {
        toast.error(data.error || 'Failed to send broadcast.');
      }
    } catch (_) {
      toast.error('Network error publishing broadcast.');
    } finally {
      setSendingBroadcast(false);
    }
  };

  const handleGrantExtraTime = useCallback(async (studentId, candidateName) => {
    if (!selectedExamId || !studentId) return;
    try {
      const token = getAuthToken();
      const res = await fetch(`${API_BASE_URL}/api/admin/exams/${encodeURIComponent(selectedExamId)}/extend-time`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-HRTA-CSRF': '1'
        },
        credentials: 'include',
        body: JSON.stringify({
          studentId,
          addMinutes: 15,
          reason: 'Invigilator live hall accommodation (+15m)'
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        toast.success(`Granted +15m to ${candidateName} (total extra: +${data.newTotalExtraMinutes}m).`);
        fetchLiveOps(selectedExamId);
      } else {
        toast.error(data.error || 'Failed to extend candidate exam time.');
      }
    } catch (_) {
      toast.error('Network error granting time extension.');
    }
  }, [selectedExamId, fetchLiveOps]);

  return (
    <div className="space-y-6 animate-fade-in font-sans">
      {/* Top Invigilation Control Bar */}
      <div className="aurora-border-card bg-[#000000] border border-white/10 rounded-2xl p-5 shadow-2xl backdrop-blur-xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* Exam Room Header & Selection */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="relative flex h-3 w-3">
                <span className={`animate-ping absolute inline-flex h-full w-full rounded-full ${
                  connectionStatus === 'connected' ? 'bg-emerald-400 opacity-75' : 'bg-amber-400 opacity-75'
                }`}></span>
                <span className={`relative inline-flex rounded-full h-3 w-3 ${
                  connectionStatus === 'connected' ? 'bg-emerald-500' : 'bg-amber-500'
                }`}></span>
              </span>
              <h2 className="text-sm font-black uppercase tracking-wider text-white">
                Live Proctoring Room (SFU Selective Grid)
              </h2>
            </div>

            {/* Exam Dropdown Selector */}
            <div className="relative">
              <select
                value={selectedExamId}
                onChange={(e) => setSelectedExamId(e.target.value)}
                className="bg-[#0b0f19] border border-white/15 rounded-xl px-3 py-1.5 text-xs font-bold text-cyan-400 focus:outline-none focus:border-cyan-500 cursor-pointer pr-8"
              >
                {exams.map((exam) => {
                  const studentCount = activeSessions.filter((s) => s.exam_id === exam.id).length;
                  return (
                    <option key={exam.id} value={exam.id} className="bg-slate-900 text-white">
                      {exam.title} ({studentCount} active)
                    </option>
                  );
                })}
              </select>
            </div>

            {/* Batch Filter Dropdown */}
            {activeBatches.length > 0 && (
              <div className="relative">
                <select
                  value={selectedBatchId}
                  onChange={(e) => setSelectedBatchId(e.target.value)}
                  className="bg-[#0b0f19] border border-white/15 rounded-xl px-3 py-1.5 text-xs font-bold text-emerald-400 focus:outline-none focus:border-emerald-500 cursor-pointer pr-8"
                >
                  <option value="">All Batches</option>
                  {activeBatches.map((bId) => (
                    <option key={bId} value={bId} className="bg-slate-900 text-white">
                      Batch: {bId}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Connection Status Badge */}
            <span className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-full border ${
              connectionStatus === 'connected'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                : connectionStatus === 'connecting'
                ? 'bg-amber-500/10 border-amber-500/30 text-amber-400 animate-pulse'
                : 'bg-red-500/10 border-red-500/30 text-red-400'
            }`}>
              {connectionStatus === 'connected' ? 'SFU Connected (Selective)' : connectionStatus === 'connecting' ? 'Connecting...' : 'Offline'}
            </span>
          </div>

          {/* Action Toolbar */}
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="text"
              placeholder="Search candidate..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-[#020205]/80 border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500 w-44"
            />

            {/* Master Audio Mute Toggle */}
            <button
              onClick={handleToggleMuteAll}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                !anyUnmuted
                  ? 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                  : 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
              }`}
            >
              {!anyUnmuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              {!anyUnmuted ? 'All Muted' : `Listening (${unmutedParticipants.size})`}
            </button>

            {/* Reconnect / Refresh Button */}
            <button
              onClick={() => connectToExamRoom(selectedExamId)}
              title="Reconnect SFU room"
              className="p-2 bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 rounded-xl text-xs font-bold transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>

            {/* Participant Count Badge */}
            <div className="bg-emerald-500/10 border border-emerald-500/30 px-3 py-1.5 rounded-xl flex items-center gap-1.5 text-emerald-400 text-xs font-black uppercase tracking-wider">
              <Users className="w-3.5 h-3.5" />
              <span>{filteredParticipants.length} Live Candidates</span>
            </div>
          </div>
        </div>

        {/* Live Invigilator Exam-Hall Control Bar (Attendance Counts + Errata Broadcast) */}
        {selectedExamId && (
          <div className="mt-4 pt-4 border-t border-white/10 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <span className="px-2.5 py-1 rounded-lg bg-cyan-500/10 border border-cyan-500/25 text-cyan-300">
                In Progress: <strong>{liveOps.active}</strong>
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-300">
                Submitted: <strong>{liveOps.submitted}</strong>
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-indigo-500/10 border border-indigo-500/25 text-indigo-300">
                Time Extended: <strong>{liveOps.timeExtended}</strong>
              </span>
            </div>
            <form onSubmit={handlePublishBroadcast} className="flex flex-wrap sm:flex-nowrap items-center gap-2 flex-1 xl:max-w-xl">
              <select
                value={broadcastSeverity}
                onChange={(e) => setBroadcastSeverity(e.target.value)}
                aria-label="Broadcast severity"
                className="bg-[#0b0f19] border border-white/15 rounded-xl px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="info">Info</option>
                <option value="warning">Errata</option>
                <option value="urgent">Urgent</option>
              </select>
              <input
                type="text"
                value={broadcastInput}
                onChange={(e) => setBroadcastInput(e.target.value)}
                placeholder="Broadcast exam-hall announcement or question errata..."
                maxLength={400}
                className="flex-1 min-w-[200px] bg-[#020205]/80 border border-white/15 rounded-xl px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
              />
              <button
                type="submit"
                disabled={sendingBroadcast || !broadcastInput.trim()}
                className="px-3 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-slate-950 font-bold text-xs flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                {sendingBroadcast ? 'Sending...' : 'Broadcast'}
              </button>
            </form>
          </div>
        )}
      </div>

      {/* Main Multi-Video Grid (Paginated Selective Subscription) */}
      {roomParticipants.length === 0 ? (
        <div className="bg-[#0b0f19]/60 border border-white/5 rounded-2xl p-16 text-center space-y-4">
          <div className="w-16 h-16 rounded-full bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center mx-auto text-cyan-400">
            <Radio className="w-8 h-8 animate-pulse" />
          </div>
          <h3 className="text-white font-extrabold text-base">Awaiting Candidate Streams</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            The LiveKit SFU room for <strong>{selectedExam?.title || 'this examination'}</strong> is active and listening. When candidates start their test, their camera and microphone feeds will connect here automatically in real-time.
          </p>
          <div className="flex justify-center gap-2 pt-2">
            <button
              onClick={() => connectToExamRoom(selectedExamId)}
              className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black text-xs uppercase px-4 py-2 rounded-xl transition-colors cursor-pointer"
            >
              Refresh Room Feeds
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {visibleParticipants.map((participant) => {
              const ident = String(participant.identity || '');
              const matchingSession = activeSessions.find((s) => {
                if (!s) return false;
                const sId = String(s.student_id || '').toLowerCase();
                const subId = String(s.students?.id || '').toLowerCase();
                const appId = String(s.students?.application_id || '').toLowerCase();
                const rollNo = String(s.students?.roll_no || '').toLowerCase();
                const identLower = ident.toLowerCase();
                return (sId && identLower.includes(sId)) ||
                       (subId && identLower.includes(subId)) ||
                       (appId && identLower.includes(appId)) ||
                       (rollNo && identLower.includes(rollNo));
              });
              const isMuted = !unmutedParticipants.has(participant.identity);

              return (
                <StudentProctorTile
                  key={participant.identity}
                  participant={participant}
                  sessionInfo={matchingSession}
                  isMuted={isMuted}
                  onToggleMute={handleToggleMute}
                  onScreenViewChange={handleScreenViewChange}
                  onSendWarning={(id, name) => onIssueWarning?.(id, name)}
                  onLockCandidate={(id, name) => onLockCandidateTerminal?.(id, name)}
                  onExtendTime={handleGrantExtraTime}
                  onFocusCandidate={(p, s) => setFocusedCandidate({ participant: p, session: s })}
                  isFocused={focusedCandidate?.participant?.identity === participant.identity}
                  trackTick={trackTick}
                />
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
                className="px-3 py-1.5 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 disabled:opacity-40 text-xs font-bold text-white flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Prev
              </button>
              <span className="text-xs font-mono text-slate-400">
                Page {safePage} / {totalPages} ({filteredParticipants.length} candidates)
              </span>
              <button
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
                className="px-3 py-1.5 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 disabled:opacity-40 text-xs font-bold text-white flex items-center gap-1 cursor-pointer"
              >
                Next <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </>
      )}

      {/* Spotlight Focused Modal (Enlarge Single Candidate View) */}
      {focusedCandidate && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-[#0b0f19] border border-white/20 rounded-2xl w-full max-w-4xl overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between bg-slate-900/50">
              <div>
                <h3 className="text-white font-extrabold text-sm">
                  {focusedCandidate.session?.students?.full_name || focusedCandidate.participant?.name || 'Candidate Focus'}
                </h3>
                <p className="text-[10px] text-slate-400 font-mono">
                  {focusedCandidate.session?.students?.application_id || focusedCandidate.participant?.identity}
                </p>
              </div>
              <button
                onClick={() => setFocusedCandidate(null)}
                className="bg-white/10 hover:bg-white/20 text-white px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer"
              >
                Close Fullscreen
              </button>
            </div>

            <div className="p-4 aspect-video bg-black flex items-center justify-center">
              <StudentProctorTile
                participant={focusedCandidate.participant}
                sessionInfo={focusedCandidate.session}
                isMuted={!unmutedParticipants.has(focusedCandidate.participant.identity)}
                onToggleMute={handleToggleMute}
                onScreenViewChange={handleScreenViewChange}
                onSendWarning={(id, name) => onIssueWarning?.(id, name)}
                onLockCandidate={(id, name) => onLockCandidateTerminal?.(id, name)}
                onExtendTime={handleGrantExtraTime}
                onFocusCandidate={() => {}}
                isFocused={true}
                trackTick={trackTick}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}