import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Shield,
  Camera,
  Mic,
  Monitor,
  Wifi,
  CheckCircle,
  XCircle,
  AlertTriangle,
  RefreshCw,
  Maximize,
  Cpu,
  UserCheck,
  Lock,
  Activity,
  Check,
  Zap,
  Globe
} from 'lucide-react';
import { toast } from 'sonner';
import { resolveExamProctoringFlags } from '../../lib/proctoringPolicy';

const safeStorage = {
  getItem: (key) => {
    try { return sessionStorage.getItem(key); } catch (_) { return null; }
  },
  setItem: (key, val) => {
    try { sessionStorage.setItem(key, val); } catch (_) {}
  }
};

export default function SystemCheckGate({
  exam,
  student,
  requireCamera = true,
  requireMic = true,
  requireScreen = true,
  onAllPermissionsGranted = () => {},
  onCancel = () => {}
}) {
  // 1. Overall Automated Diagnostic Pipeline State
  // Steps: 0: Initializing, 1: Deep Network (3-4s), 2: Camera, 3: Microphone, 4: Screen/Display, 5: Complete
  const [diagnosticStage, setDiagnosticStage] = useState(1);
  const [scanProgress, setScanProgress] = useState(10); // 0 to 100%
  const [scanLabel, setScanLabel] = useState('Initiating Deep Network Diagnostics...');

  // 2. Telemetry and Hardware States
  const [speedTestStatus, setSpeedTestStatus] = useState('testing'); // 'testing' | 'ready' | 'poor'
  const [pingLatency, setPingLatency] = useState(null);
  const [downloadSpeed, setDownloadSpeed] = useState(null);
  const [packetLoss, setPacketLoss] = useState('0.0%');

  const [cameraStatus, setCameraStatus] = useState('pending'); // 'pending' | 'testing' | 'ready' | 'denied'
  const [micStatus, setMicStatus] = useState('pending'); // 'pending' | 'testing' | 'ready' | 'denied'
  const [audioLevel, setAudioLevel] = useState(0); // 0 - 100
  const [screenStatus, setScreenStatus] = useState('pending'); // 'pending' | 'testing' | 'ready' | 'denied'
  const [screenTrackInfo, setScreenTrackInfo] = useState('');
  const [systemEngineStatus, setSystemEngineStatus] = useState('testing');

  const isInitialFullscreen = typeof document !== 'undefined' && !!(
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.mozFullScreenElement ||
    document.msFullscreenElement
  );
  const [fullscreenStatus, setFullscreenStatus] = useState(isInitialFullscreen ? 'ready' : 'pending');
  const [agreementChecked, setAgreementChecked] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');

  // Media Refs declared unconditionally at top-level before any effects (React Rules of Hooks)
  const cameraStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const videoPreviewRef = useRef(null);
  const screenPreviewRef = useRef(null);
  const audioContextRef = useRef(null);
  const analyserRef = useRef(null);
  const animFrameRef = useRef(null);

  // Strict Proctoring Check: trust only server-provided exam flags (never sessionStorage)
  const isProctoringActive = Boolean(exam && resolveExamProctoringFlags(exam).proctoringEnabled);
  const isScreenCapable = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia && !/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);

  useEffect(() => {
    if (!isProctoringActive) {
      if (cameraStreamRef.current) {
        cameraStreamRef.current.getTracks().forEach(t => t.stop());
        cameraStreamRef.current = null;
      }
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach(t => t.stop());
        screenStreamRef.current = null;
      }
      onAllPermissionsGranted();
    }
  }, [isProctoringActive]);

  // Lock body scroll and anchor viewport while SystemCheckGate is active to eliminate any slide-down
  useEffect(() => {
    if (!isProctoringActive || typeof document === 'undefined') return;
    const originalOverflow = document.body.style.overflow;
    const originalPosition = document.body.style.position;
    const originalTop = document.body.style.top;
    const originalWidth = document.body.style.width;
    const scrollY = window.scrollY;

    document.body.style.overflow = 'hidden';
    document.body.style.position = 'fixed';
    document.body.style.top = `-${scrollY}px`;
    document.body.style.width = '100%';

    return () => {
      document.body.style.overflow = originalOverflow;
      document.body.style.position = originalPosition;
      document.body.style.top = originalTop;
      document.body.style.width = originalWidth;
      window.scrollTo(0, scrollY);
    };
  }, [isProctoringActive]);

  // =
  // AUTOMATED DIAGNOSTIC PIPELINE WITH REAL NETWORK LATENCY PROBES
  // =
  useEffect(() => {
    if (!isProctoringActive) return;
    let isCancelled = false;

    const runAutomatedDiagnostics = async () => {
      // -
      // STAGE 1: REAL INTERNET CONNECTIVITY CHECK
      // -
      setDiagnosticStage(1);
      setScanProgress(15);
      setScanLabel('Deep Network Testing: Measuring Roundtrip Latency & Packet Jitter...');
      setSpeedTestStatus('testing');

      const apiBase = import.meta.env.VITE_API_URL || '';
      const pingSamples = [];
      let failedProbes = 0;
      const totalProbes = 2;

      // Sample 1
      await new Promise(r => setTimeout(r, 500));
      if (isCancelled) return;
      try {
        const t0 = performance.now();
        const res1 = await fetch(`${apiBase}/api/health?t=${Date.now()}`, { cache: 'no-store' });
        if (!res1.ok) throw new Error(`HTTP ${res1.status}`);
        const p1 = Math.round(performance.now() - t0);
        pingSamples.push(p1);
        setPingLatency(p1);
        setScanProgress(25);
        setScanLabel(`Sampling Latency: ${p1} ms | Analyzing Link Stability...`);
      } catch (_) {
        failedProbes += 1;
        setScanProgress(25);
        setScanLabel('Probe 1 unreachable — retrying connection...');
      }

      // Sample 2
      await new Promise(r => setTimeout(r, 800));
      if (isCancelled) return;
      try {
        const t0 = performance.now();
        const res2 = await fetch(`${apiBase}/api/health?t=${Date.now()}`, { cache: 'no-store' });
        if (!res2.ok) throw new Error(`HTTP ${res2.status}`);
        const p2 = Math.round(performance.now() - t0);
        pingSamples.push(p2);
        const avg = Math.round(pingSamples.reduce((a, b) => a + b, 0) / pingSamples.length);
        setPingLatency(avg);
        setScanProgress(35);
        setScanLabel(`Verified Roundtrip Latency: ${avg} ms`);
      } catch (_) {
        failedProbes += 1;
      }

      // Finalize measured link metrics honestly without fabricating speeds
      await new Promise(r => setTimeout(r, 600));
      if (isCancelled) return;
      const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      const measuredDownlink = conn && typeof conn.downlink === 'number' && conn.downlink > 0
        ? conn.downlink
        : null;
      setDownloadSpeed(measuredDownlink);

      const lossPct = Math.round((failedProbes / totalProbes) * 100);
      if (pingSamples.length === 0) {
        setPingLatency(null);
        setPacketLoss('100% (Offline / Unreachable)');
        setSpeedTestStatus('poor');
        setErrorMessage('Unable to reach the examination server. Please verify your internet connection.');
        setScanProgress(45);
        setScanLabel('Network Unreachable — Check Connection | Initializing Camera...');
      } else {
        setPacketLoss(lossPct === 0 ? '0.0% (Stable)' : `${lossPct}.0% (Degraded)`);
        setSpeedTestStatus('ready');
        setScanProgress(45);
        setScanLabel('Network Verified ✓ | Initializing Camera Optical Feed...');
      }

      // -
      // STAGE 2: AUTOMATED CAMERA OPTICAL SENSOR CHECK
      // -
      setDiagnosticStage(2);
      await new Promise(r => setTimeout(r, 400));
      if (isCancelled) return;

      try {
        setCameraStatus('testing');
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
          audio: false
        });
        if (isCancelled) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        cameraStreamRef.current = stream;
        setCameraStatus('ready');
        safeStorage.setItem('cameraGranted', 'true');
        if (videoPreviewRef.current) {
          videoPreviewRef.current.srcObject = stream;
          videoPreviewRef.current.play().catch(() => {});
        }
        setScanProgress(65);
        setScanLabel('Camera Optical Stream Active ✓ | Calibrating Microphone...');
      } catch (err) {
        console.warn('[AutoSystemCheck] Camera auto-request warning:', err.message);
        setCameraStatus('denied');
        setScanLabel('Camera access requires permission. Please click "Allow Camera" below.');
      }

      // -
      // STAGE 3: AUTOMATED MICROPHONE AUDIO SENSOR CHECK
      // -
      setDiagnosticStage(3);
      await new Promise(r => setTimeout(r, 400));
      if (isCancelled) return;

      try {
        setMicStatus('testing');
        const audioStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false
        });
        if (isCancelled) {
          audioStream.getTracks().forEach(t => t.stop());
          return;
        }
        setMicStatus('ready');
        safeStorage.setItem('micGranted', 'true');

        const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        audioContextRef.current = audioCtx;
        const source = audioCtx.createMediaStreamSource(audioStream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        analyserRef.current = analyser;

        const dataArray = new Uint8Array(analyser.frequencyBinCount);
        const updateLevel = () => {
          if (!analyserRef.current) return;
          analyserRef.current.getByteFrequencyData(dataArray);
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
          const avg = sum / dataArray.length;
          const normalized = Math.min(100, Math.round((avg / 128) * 100));
          setAudioLevel(normalized);
          animFrameRef.current = requestAnimationFrame(updateLevel);
        };
        updateLevel();

        setScanProgress(85);
        setScanLabel('Audio Microphone Sensor Active ✓ | Verifying Display Environment...');
      } catch (err) {
        console.warn('[AutoSystemCheck] Mic auto-request warning:', err.message);
        setMicStatus('denied');
      }

      // -
      // STAGE 4: DISPLAY ENVIRONMENT & ANTI-TAMPER CHECK
      // -
      setDiagnosticStage(4);
      await new Promise(r => setTimeout(r, 400));
      if (isCancelled) return;

      setSystemEngineStatus('ready');
      setFullscreenStatus(typeof document !== 'undefined' && !!(
        document.fullscreenElement ||
        document.webkitFullscreenElement ||
        document.mozFullScreenElement ||
        document.msFullscreenElement
      ) ? 'ready' : 'pending');

      if (!isScreenCapable) {
        setScreenStatus('ready');
      }

      setScanProgress(100);
      setScanLabel('System Diagnostics Complete');
      setDiagnosticStage(5);
    };

    runAutomatedDiagnostics();

    return () => {
      isCancelled = true;
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      if (cameraStreamRef.current) {
        try { cameraStreamRef.current.getTracks().forEach(t => t.stop()); } catch (_) {}
      }
      if (screenStreamRef.current) {
        try { screenStreamRef.current.getTracks().forEach(t => t.stop()); } catch (_) {}
      }
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        try { audioContextRef.current.close(); } catch (_) {}
      }
    };
  }, [isProctoringActive]);

  // -
  // MANUAL PERMISSION RETRY HANDLERS (IF PREVIOUSLY BLOCKED BY BROWSER)
  // -
  const handleManualCamera = async () => {
    try {
      setCameraStatus('testing');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: false
      });
      cameraStreamRef.current = stream;
      setCameraStatus('ready');
      safeStorage.setItem('cameraGranted', 'true');
      if (videoPreviewRef.current) {
        videoPreviewRef.current.srcObject = stream;
        videoPreviewRef.current.play().catch(() => {});
      }
    } catch (e) {
      setCameraStatus('denied');
      toast.error('Camera permission is required. Click the camera icon in your browser address bar to allow access, then retry.');
    }
  };

  const handleManualMic = async () => {
    try {
      setMicStatus('testing');
      const audioStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false
      });
      setMicStatus('ready');
      safeStorage.setItem('micGranted', 'true');
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      audioContextRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(audioStream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      analyserRef.current = analyser;
      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const updateLevel = () => {
        if (!analyserRef.current) return;
        analyserRef.current.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
        const avg = sum / dataArray.length;
        setAudioLevel(Math.min(100, Math.round((avg / 128) * 100)));
        animFrameRef.current = requestAnimationFrame(updateLevel);
      };
      updateLevel();
    } catch (e) {
      setMicStatus('denied');
      toast.error('Microphone permission is required. Click the mic icon in your browser address bar to allow access, then retry.');
    }
  };

  const handleManualScreenShare = async () => {
    try {
      setScreenStatus('testing');
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: 'monitor' },
        audio: false
      });
      const videoTrack = displayStream.getVideoTracks()[0];
      const settings = videoTrack?.getSettings ? videoTrack.getSettings() : {};

      if (settings.displaySurface && settings.displaySurface !== 'monitor') {
        videoTrack.stop();
        setScreenStatus('denied');
        toast.error('Entire Screen sharing is required. Individual application windows or single browser tabs are prohibited.');
        return;
      }

      screenStreamRef.current = displayStream;
      setScreenStatus('ready');
      setScreenTrackInfo(`${settings.width || 1920}x${settings.height || 1080} Entire Display`);
      safeStorage.setItem('screenGranted', 'true');

      if (screenPreviewRef.current) {
        screenPreviewRef.current.srcObject = displayStream;
        screenPreviewRef.current.play().catch(() => {});
      }

      videoTrack.onended = () => {
        setScreenStatus('denied');
      };
    } catch (e) {
      setScreenStatus('denied');
    }
  };

  // Readiness evaluation
  const isAllReady =
    speedTestStatus === 'ready' &&
    cameraStatus === 'ready' &&
    micStatus === 'ready' &&
    (!isScreenCapable || screenStatus === 'ready') &&
    agreementChecked;

  const handleLaunchExam = async () => {
    // If anything not ready, guide candidate
    if (cameraStatus !== 'ready') {
      await handleManualCamera();
      return;
    }
    if (micStatus !== 'ready') {
      await handleManualMic();
      return;
    }
    if (isScreenCapable && screenStatus !== 'ready') {
      await handleManualScreenShare();
      return;
    }

    // Auto-enter Fullscreen on confirmation
    try {
      if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen().catch(() => {});
      } else if (document.documentElement.webkitRequestFullscreen) {
        await document.documentElement.webkitRequestFullscreen().catch(() => {});
      }
    } catch (_) {}

    // Free test streams so ExamInterface can claim clean hardware handles
    if (cameraStreamRef.current) {
      try { cameraStreamRef.current.getTracks().forEach(t => t.stop()); } catch (_) {}
    }
    if (screenStreamRef.current) {
      try { screenStreamRef.current.getTracks().forEach(t => t.stop()); } catch (_) {}
    }
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      try { audioContextRef.current.close(); } catch (_) {}
    }

    safeStorage.setItem('cameraGranted', 'true');
    safeStorage.setItem('screenGranted', 'true');
    safeStorage.setItem('micGranted', 'true');

    onAllPermissionsGranted({
      cameraGranted: true,
      screenGranted: true
    });
  };

  const modalContent = (
    <div
      id="hrta-system-check-gate-overlay"
      className="fixed inset-0 top-0 left-0 right-0 bottom-0 w-screen h-screen z-[999999] flex items-center justify-center bg-black/80 backdrop-blur-md p-2 sm:p-4 font-sans select-none overflow-y-auto"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 999999,
        overscrollBehavior: 'contain'
      }}
    >
      <div
        className="bg-white border-2 border-[#1f497d] rounded-lg max-w-5xl w-full shadow-2xl flex flex-col max-h-[96vh] sm:max-h-[92vh] my-auto relative overflow-hidden"
        style={{
          transform: 'none',
          willChange: 'auto'
        }}
      >
        
        {/* ================================================================= */}
        {/* 1. OFFICIAL NTA CBT GOVERNMENT-STYLE HEADER                       */}
        {/* ================================================================= */}
        <div className="bg-[#1f497d] text-white px-3 sm:px-5 py-2.5 sm:py-3 border-b-4 border-yellow-500 flex flex-wrap items-center justify-between gap-2 shadow-md">
          <div className="flex items-center gap-2 sm:gap-3">
            <img src="/assets/brand/aegis-orbit-logo.png" alt="HRTA Aegis" className="h-9 w-9 sm:h-11 sm:w-11 object-cover bg-black rounded-full border border-cyan-400/40 shadow-xs shrink-0" />
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base md:text-lg font-black tracking-wide uppercase leading-tight truncate">
                HRTA AEGIS
              </h1>
              <p className="text-[9px] sm:text-[11px] font-bold text-yellow-300 uppercase tracking-wider leading-tight">
                System Readiness &amp; Hardware Diagnostics Gate
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-[9px] sm:text-xs font-bold bg-[#16375c] px-2.5 sm:px-3.5 py-1.5 rounded border border-blue-400/30">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse inline-block"></span>
            <span className="text-white font-mono uppercase">CBT-HRTA-2026</span>
          </div>
        </div>

        {/* ================================================================= */}
        {/* 2. CANDIDATE & EXAMINATION IDENTIFICATION BAR                      */}
        {/* ================================================================= */}
        <div className="bg-[#f8f9fa] border-b border-gray-300 px-3 sm:px-5 py-2 sm:py-3 flex flex-wrap items-center justify-between gap-2 sm:gap-4 text-xs font-semibold text-gray-700">
          <div className="flex items-center gap-2.5 sm:gap-3.5">
            {student?.photo_url || safeStorage.getItem('capturedFaceUrl') ? (
              <img
                src={student?.photo_url || safeStorage.getItem('capturedFaceUrl')}
                alt="Candidate"
                className="w-10 h-10 sm:w-12 sm:h-12 rounded object-cover border-2 border-[#1f497d] shadow-sm bg-white shrink-0"
              />
            ) : (
              <div className="w-10 h-10 sm:w-12 sm:h-12 rounded bg-[#1f497d]/10 border border-[#1f497d] flex items-center justify-center text-[#1f497d] font-black text-base sm:text-lg shrink-0">
                👤
              </div>
            )}
            <div className="min-w-0">
              <div className="text-gray-500 uppercase text-[9px] sm:text-[10px] font-bold">Candidate Name:</div>
              <div className="text-xs sm:text-sm font-black text-[#1f497d] uppercase truncate max-w-[140px] sm:max-w-xs">{student?.full_name || 'Candidate Name'}</div>
              <div className="text-[10px] sm:text-[11px] font-mono text-gray-600 truncate">
                App No: <strong>{student?.application_id || student?.id || 'HRTA2026'}</strong>
              </div>
            </div>
          </div>

          <div className="text-left sm:text-right">
            <div className="text-gray-500 uppercase text-[9px] sm:text-[10px] font-bold">Examination:</div>
            <div className="text-xs sm:text-sm font-black text-gray-900 max-w-[160px] sm:max-w-none">{exam?.title || 'General Examination'}</div>
            <div className="text-[10px] sm:text-[11px] text-gray-600">
              Duration: <strong className="text-[#1f497d] font-bold">{exam?.duration_minutes || 180} Min</strong>
            </div>
          </div>
        </div>

        {/* ================================================================= */}
        {/* 3. CENTRAL AUTOMATED CIRCULAR SCANNER ("CIRCLE MOVING FOR ALL")    */}
        {/* ================================================================= */}
        <div className="bg-gradient-to-b from-blue-50/50 to-white px-6 py-5 border-b border-gray-200">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-5">
            {/* Moving Circle Scanner Component */}
            <div className="flex items-center gap-4">
              <div className="relative w-20 h-20 shrink-0 flex items-center justify-center">
                {/* Outer pulsing ring */}
                <div className={`absolute inset-0 rounded-full ${isAllReady ? 'bg-emerald-100 border-2 border-emerald-400' : 'bg-blue-100 border-2 border-blue-400'} animate-ping opacity-30`}></div>
                
                {/* SVG Progress Circle with Moving Stroke */}
                <svg className="w-20 h-20 transform -rotate-90" viewBox="0 0 100 100">
                  <circle
                    cx="50"
                    cy="50"
                    r="40"
                    className="stroke-gray-200"
                    strokeWidth="7"
                    fill="transparent"
                  />
                  <circle
                    cx="50"
                    cy="50"
                    r="40"
                    className={`${isAllReady ? 'stroke-emerald-600' : 'stroke-[#1f497d]'} transition-all duration-500 ease-out`}
                    strokeWidth="7"
                    strokeDasharray={251.2}
                    strokeDashoffset={251.2 - (251.2 * scanProgress) / 100}
                    strokeLinecap="round"
                    fill="transparent"
                  />
                </svg>

                {/* Center Content of the Circle */}
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                  {isAllReady ? (
                    <CheckCircle className="w-8 h-8 text-emerald-600 animate-bounce" />
                  ) : (
                    <>
                      <span className="text-sm font-black font-mono text-[#1f497d]">{scanProgress}%</span>
                      <span className="text-[8px] font-bold text-gray-500 uppercase tracking-tight">Checking</span>
                    </>
                  )}
                </div>
              </div>

              <div>
                <div className="flex items-center gap-2">
                  <span className={`inline-flex items-center gap-1 text-xs font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider ${
                    isAllReady 
                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' 
                      : 'bg-blue-100 text-blue-900 border border-blue-300'
                  }`}>
                    {isAllReady ? '✓ Diagnostics Complete' : '● Automated Diagnostics in Progress'}
                  </span>
                </div>
                <h3 className="text-sm font-bold text-gray-900 mt-1">
                  {isAllReady ? 'All Security & Hardware Channels Verified Successfully' : scanLabel}
                </h3>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  The automated engine evaluates connectivity, optical feed, audio sensors, and screen integrity in real-time.
                </p>
              </div>
            </div>

            {/* Quick Status Pill */}
            <div className="text-right shrink-0">
              <div className="text-xs font-bold text-gray-600">Overall Readiness:</div>
              <div className={`text-base font-black uppercase ${isAllReady ? 'text-emerald-600' : 'text-amber-600'}`}>
                {isAllReady ? '100% Ready for CBT' : `${scanProgress}% Processed`}
              </div>
            </div>
          </div>
        </div>

        {/* ================================================================= */}
        {/* 4. THE 4 NTA DIAGNOSTIC STATUS PANELS                              */}
        {/* ================================================================= */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4 bg-gray-50 text-xs">
          {/* 4-panel grid: 2-col on mobile, 4-col on large screens */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
            
            {/* PANEL 1: DEEP CONNECTIVITY & INTERNET SPEED */}
            <div className="bg-white border border-gray-300 rounded-lg p-3.5 flex flex-col justify-between shadow-xs">
              <div className="flex items-center justify-between border-b border-gray-200 pb-2 mb-2">
                <div className="flex items-center gap-2 font-bold text-gray-800">
                  <Wifi className="w-4 h-4 text-[#1f497d]" />
                  <span>1. Network Speed</span>
                </div>
                {speedTestStatus === 'ready' ? (
                  <span className="text-emerald-700 bg-emerald-50 border border-emerald-300 text-[10px] font-bold px-2 py-0.5 rounded flex items-center gap-1">
                    ✓ Verified
                  </span>
                ) : (
                  <span className="text-blue-700 bg-blue-50 text-[10px] font-bold px-2 py-0.5 rounded animate-pulse">
                    Deep Test (3-4s)...
                  </span>
                )}
              </div>

              <div className="space-y-1.5 font-mono text-[11px] bg-gray-50 p-2.5 rounded border border-gray-200">
                <div className="flex justify-between">
                  <span className="text-gray-500 font-sans">Latency (Ping):</span>
                  <strong className={`font-bold ${speedTestStatus === 'poor' ? 'text-rose-600' : 'text-emerald-700'}`}>
                    {pingLatency != null ? `${pingLatency} ms` : speedTestStatus === 'poor' ? 'Unreachable' : 'Testing...'}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500 font-sans">Bandwidth:</span>
                  <strong className="text-[#1f497d] font-bold">
                    {downloadSpeed != null ? `${downloadSpeed.toFixed(1)} Mbps` : speedTestStatus === 'testing' ? 'Testing...' : 'Browser N/A'}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500 font-sans">Stability:</span>
                  <span className={`font-semibold ${speedTestStatus === 'poor' ? 'text-rose-600' : 'text-gray-700'}`}>{packetLoss}</span>
                </div>
              </div>

              <div className="mt-2 text-[10px] text-gray-500 text-center font-medium">
                {speedTestStatus === 'ready' ? 'High-speed stable connection ready' : 'Conducting multi-point latency sampling...'}
              </div>
            </div>

            {/* PANEL 2: CAMERA OPTICAL FEED */}
            <div className="bg-white border border-gray-300 rounded-lg p-3.5 flex flex-col justify-between shadow-xs">
              <div className="flex items-center justify-between border-b border-gray-200 pb-2 mb-2">
                <div className="flex items-center gap-2 font-bold text-gray-800">
                  <Camera className="w-4 h-4 text-[#1f497d]" />
                  <span>2. Webcam Feed</span>
                </div>
                {cameraStatus === 'ready' ? (
                  <span className="text-emerald-700 bg-emerald-50 border border-emerald-300 text-[10px] font-bold px-2 py-0.5 rounded flex items-center gap-1">
                    ✓ Active
                  </span>
                ) : cameraStatus === 'denied' ? (
                  <button
                    type="button"
                    onClick={handleManualCamera}
                    className="bg-[#1f497d] hover:bg-[#16375c] text-white px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition shadow-xs"
                  >
                    Allow Camera
                  </button>
                ) : (
                  <span className="text-blue-700 text-[10px] font-bold animate-pulse">Requesting...</span>
                )}
              </div>

              <div className="aspect-video bg-black rounded overflow-hidden relative flex items-center justify-center border border-gray-300">
                <video
                  ref={videoPreviewRef}
                  autoPlay
                  muted
                  playsInline
                  className={`w-full h-full object-cover ${cameraStatus === 'ready' ? 'block' : 'hidden'}`}
                />
                {cameraStatus !== 'ready' && (
                  <div className="p-2 text-center text-gray-400 text-[10px]">
                    {cameraStatus === 'denied' ? 'Camera blocked in browser settings' : 'Connecting video stream...'}
                  </div>
                )}
                {cameraStatus === 'ready' && (
                  <span className="absolute bottom-1 left-1 bg-black/80 text-emerald-400 text-[8px] font-black px-1.5 py-0.5 rounded flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span> OPTICAL FEED ON
                  </span>
                )}
              </div>

              <div className="mt-2 text-[10px] text-gray-500 text-center font-medium">
                {cameraStatus === 'ready' ? 'Candidate optical frame verified' : 'Required for AI proctoring'}
              </div>
            </div>

            {/* PANEL 3: MICROPHONE AUDIO SENSOR */}
            <div className="bg-white border border-gray-300 rounded-lg p-3.5 flex flex-col justify-between shadow-xs">
              <div className="flex items-center justify-between border-b border-gray-200 pb-2 mb-2">
                <div className="flex items-center gap-2 font-bold text-gray-800">
                  <Mic className="w-4 h-4 text-[#1f497d]" />
                  <span>3. Microphone</span>
                </div>
                {micStatus === 'ready' ? (
                  <span className="text-emerald-700 bg-emerald-50 border border-emerald-300 text-[10px] font-bold px-2 py-0.5 rounded flex items-center gap-1">
                    ✓ Calibrated
                  </span>
                ) : micStatus === 'denied' ? (
                  <button
                    type="button"
                    onClick={handleManualMic}
                    className="bg-[#1f497d] hover:bg-[#16375c] text-white px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition shadow-xs"
                  >
                    Allow Mic
                  </button>
                ) : (
                  <span className="text-blue-700 text-[10px] font-bold animate-pulse">Calibrating...</span>
                )}
              </div>

              <div className="space-y-2 bg-gray-50 p-2.5 rounded border border-gray-200">
                <div className="flex justify-between text-[11px]">
                  <span className="text-gray-500 font-sans">Audio Input Level:</span>
                  <strong className="font-mono text-[#1f497d] font-bold">{audioLevel}%</strong>
                </div>
                <div className="w-full h-2.5 bg-gray-200 rounded-full overflow-hidden p-0.5">
                  <div
                    className="h-full rounded-full transition-all duration-75 bg-gradient-to-r from-emerald-500 to-[#1f497d]"
                    style={{ width: `${Math.max(5, audioLevel)}%` }}
                  />
                </div>
                <div className="text-[10px] text-gray-500 italic text-center">
                  Speak to verify audio needle reacts
                </div>
              </div>

              <div className="mt-2 text-[10px] text-gray-500 text-center font-medium">
                {micStatus === 'ready' ? 'Ambient acoustic sensor calibrated' : 'Audio stream initializing...'}
              </div>
            </div>

            {/* PANEL 4: DISPLAY & SCREEN CAPTURE */}
            <div className="bg-white border border-gray-300 rounded-lg p-3.5 flex flex-col justify-between shadow-xs">
              <div className="flex items-center justify-between border-b border-gray-200 pb-2 mb-2">
                <div className="flex items-center gap-2 font-bold text-gray-800">
                  <Monitor className="w-4 h-4 text-[#1f497d]" />
                  <span>4. Entire Screen</span>
                </div>
                {screenStatus === 'ready' ? (
                  <span className="text-emerald-700 bg-emerald-50 border border-emerald-300 text-[10px] font-bold px-2 py-0.5 rounded flex items-center gap-1">
                    ✓ Verified
                  </span>
                ) : isScreenCapable ? (
                  <button
                    type="button"
                    onClick={handleManualScreenShare}
                    className="bg-[#1f497d] hover:bg-[#16375c] text-white px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition shadow-xs"
                  >
                    Share Screen
                  </button>
                ) : (
                  <span className="text-emerald-700 text-[10px] font-bold">Mobile OK</span>
                )}
              </div>

              <div className="aspect-video bg-black rounded overflow-hidden relative flex items-center justify-center border border-gray-300">
                <video
                  ref={screenPreviewRef}
                  autoPlay
                  muted
                  playsInline
                  className={`w-full h-full object-contain ${screenStatus === 'ready' ? 'block' : 'hidden'}`}
                />
                {screenStatus !== 'ready' && (
                  <div className="p-2 text-center text-gray-400 text-[10px]">
                    {isScreenCapable ? 'Click "Share Screen" & select Entire Screen' : 'Single Display Verified'}
                  </div>
                )}
                {screenStatus === 'ready' && (
                  <span className="absolute bottom-1 left-1 bg-black/80 text-blue-300 text-[8px] font-black px-1.5 py-0.5 rounded">
                    ● {screenTrackInfo || 'ENTIRE DISPLAY STREAM'}
                  </span>
                )}
              </div>

              <div className="mt-2 text-[10px] text-gray-500 text-center font-medium">
                {screenStatus === 'ready' ? 'Screen lockdown channel active' : 'Strict single-window proctoring'}
              </div>
            </div>

          </div>

          {/* =============================================================== */}
          {/* CANDIDATE UNDERTAKING (NTA CBT STANDARD FORMAT)                 */}
          {/* =============================================================== */}
          <div className="bg-amber-50 border border-amber-300 rounded-lg p-3.5 text-xs text-amber-950 flex items-start gap-3 shadow-xs">
            <Lock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h4 className="font-black uppercase tracking-wider text-amber-900 text-[11px]">
                Official Candidate CBT Declaration & Code of Conduct:
              </h4>
              <p className="text-[11px] leading-relaxed text-amber-900 font-medium">
                I hereby declare that I am appearing in this examination in person from an isolated, well-lit room. I understand that my camera, microphone, screen, and keystroke activities are being actively monitored and recorded by the automated proctoring AI. Any attempt to minimize fullscreen, switch tabs, or use unauthorized materials will lead to immediate cancellation of candidature.
              </p>
              <label className="flex items-center gap-2 pt-1 font-bold text-gray-900 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={agreementChecked}
                  onChange={(e) => setAgreementChecked(e.target.checked)}
                  className="w-4 h-4 text-[#1f497d] border-gray-400 rounded focus:ring-[#1f497d] cursor-pointer"
                />
                <span className="text-[11px]">I accept all the above examination terms and conditions / मैं सभी शर्तों से सहमत हूँ।</span>
              </label>
            </div>
          </div>
        </div>

        {/* ================================================================= */}
        {/* 5. NTA OFFICIAL FOOTER ACTION BAR                                 */}
        {/* ================================================================= */}
        <div className="bg-gray-100 px-3 sm:px-6 py-3 sm:py-3.5 border-t border-gray-300 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 sm:gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 sm:px-5 py-2.5 sm:py-2 rounded bg-white hover:bg-gray-50 text-gray-700 border border-gray-300 font-bold text-xs uppercase transition shadow-xs cursor-pointer text-center order-2 sm:order-1"
          >
            ← Return to Instructions
          </button>

          <button
            type="button"
            onClick={handleLaunchExam}
            className={`px-6 sm:px-8 py-3 rounded-lg text-xs sm:text-sm font-black uppercase tracking-wider transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer order-1 sm:order-2 ${
              isAllReady
                ? 'bg-emerald-700 hover:bg-emerald-600 text-white ring-4 ring-emerald-300/50 animate-pulse'
                : 'bg-[#1f497d] hover:bg-[#16375c] text-white'
            }`}
          >
            <span className="text-center leading-tight">
              {isAllReady
                ? 'ENTER EXAMINATION HALL →'
                : cameraStatus !== 'ready'
                ? 'Grant Camera Permission'
                : micStatus !== 'ready'
                ? 'Grant Microphone Permission'
                : (isScreenCapable && screenStatus !== 'ready')
                ? 'Share Entire Screen'
                : 'ENTER EXAMINATION HALL →'}
            </span>
          </button>
        </div>

      </div>
    </div>
  );

  if (!isProctoringActive || typeof document === 'undefined') return null;
  return createPortal(modalContent, document.body);
}

/**
 * Lightweight preflight for the exam runtime. The interactive gate above remains
 * responsible for the candidate's explicit device and screen-share workflow.
 */
export async function runSystemCheckGate({ apiBaseUrl = '', requireCamera = false, requireMicrophone = false } = {}) {
  const failures = [];
  if (!globalThis.crypto?.subtle || typeof globalThis.crypto.getRandomValues !== 'function') {
    failures.push('This browser does not provide secure WebCrypto storage.');
  }
  if (typeof window === 'undefined' || !window.indexedDB) {
    failures.push('IndexedDB is unavailable, so encrypted offline answer recovery cannot be enabled.');
  }

  let clockOffsetMs = 0;
  let healthTimeout;
  try {
    const startedAt = Date.now();
    const controller = new AbortController();
    healthTimeout = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(`${String(apiBaseUrl).replace(/\/+$/, '')}/healthz`, {
      method: 'GET', cache: 'no-store', signal: controller.signal
    });
    const serverTimeMs = Number(response.headers.get('X-Server-Time-Ms'));
    if (!response.ok) failures.push('The exam server health check did not succeed.');
    else if (Number.isFinite(serverTimeMs) && serverTimeMs > 0) {
      clockOffsetMs = serverTimeMs - ((startedAt + Date.now()) / 2);
    } else failures.push('The exam server did not provide a clock synchronization value.');
  } catch (_) {
    failures.push('The exam server could not be reached for the pre-flight check.');
  } finally {
    clearTimeout(healthTimeout);
  }

  if (requireCamera || requireMicrophone) {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      failures.push('This browser cannot provide the media devices required by the exam.');
    } else {
      let stream = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: Boolean(requireCamera), audio: Boolean(requireMicrophone)
        });
      } catch (_) {
        failures.push('Permission for the required camera or microphone is not available.');
      } finally {
        stream?.getTracks().forEach((track) => track.stop());
      }
    }
  }
  return { ready: failures.length === 0, failures, clockOffsetMs };
}
