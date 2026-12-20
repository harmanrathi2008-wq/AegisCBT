import React, { useState, useEffect, useRef, useCallback } from 'react';
import Navbar from '../LandingPage/components/Navbar';
import {
  Play,
  Pause,
  RotateCcw,
  Flag,
  Maximize2,
  Minimize2,
  Volume2,
  VolumeX,
  Clock,
  Target,
  Award,
  Calendar,
  Sparkles,
  BookOpen,
  CheckCircle2,
  Trash2,
  Zap,
  TrendingUp,
  ShieldCheck,
  ChevronRight,
  Radio
} from 'lucide-react';
import '../../styles/landing.css';
import InstitutionalFooter from '../LandingPage/components/InstitutionalFooter';
import { toast } from 'sonner';
import { confirmDialog } from '../../components/ui/ConfirmDialog';

// Synthesize pleasant acoustic chime with Web Audio API (Zero external MP3 dependency)
const playChime = () => {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99, 1046.5]; // C5, E5, G5, C6
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.14);
      gain.gain.setValueAtTime(0.001, ctx.currentTime + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + idx * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + idx * 0.14 + 0.6);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.14);
      osc.stop(ctx.currentTime + idx * 0.14 + 0.65);
    });
  } catch (_) {}
};

export default function StudyTimer() {
  // Modes: 'stopwatch' (count up working hours) | 'countdown' (timer / CBT mock sprint)
  const [mode, setMode] = useState('stopwatch');
  const [isRunning, setIsRunning] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [showMillis, setShowMillis] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Time States (in milliseconds)
  const [stopwatchElapsed, setStopwatchElapsed] = useState(0);
  const [countdownDuration, setCountdownDuration] = useState(25 * 60 * 1000); // 25 mins default
  const [countdownRemaining, setCountdownRemaining] = useState(25 * 60 * 1000);

  // Timestamp references to guarantee exact background timing without throttling
  const startTimeRef = useRef(null);
  const accumulatedRef = useRef(0);
  const timerFrameRef = useRef(null);
  const backgroundIntervalRef = useRef(null);
  const lastTickTimeRef = useRef(Date.now());

  // Laps and Saved Study Sessions
  const [laps, setLaps] = useState([]);
  const [selectedSubject, setSelectedSubject] = useState('General Study');
  const [dailyGoalHours, setDailyGoalHours] = useState(6);
  const [studySessions, setStudySessions] = useState(() => {
    try {
      const saved = localStorage.getItem('hrta_study_sessions');
      return saved ? JSON.parse(saved) : [];
    } catch (_) {
      return [];
    }
  });

  // Scroll to top on mount
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  // Current IST time for the official live badge
  const [istTime, setIstTime] = useState('');
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setIstTime(now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }) + ' IST');
    };
    updateTime();
    const iv = setInterval(updateTime, 1000);
    return () => clearInterval(iv);
  }, []);

  // Save sessions to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('hrta_study_sessions', JSON.stringify(studySessions));
    } catch (_) {}
  }, [studySessions]);

  // Compute Today's Total Study Time in milliseconds
  const todayDateStr = new Date().toISOString().split('T')[0];
  const todaysTotalMs = studySessions
    .filter(s => s.date === todayDateStr)
    .reduce((acc, curr) => acc + curr.durationMs, 0) + (mode === 'stopwatch' && isRunning ? stopwatchElapsed : 0);

  const todaysHours = (todaysTotalMs / (1000 * 60 * 60)).toFixed(2);
  const goalProgressPercent = Math.min(100, Math.round((todaysTotalMs / (dailyGoalHours * 3600 * 1000)) * 100));

  // =========================================================================
  // CORE BACKGROUND-RESILIENT ACCURATE TIMING ENGINE
  // Uses Date.now() delta so browser tab throttling NEVER causes time drift.
  // =========================================================================
  const tick = useCallback(() => {
    const now = Date.now();

    if (mode === 'stopwatch') {
      const current = accumulatedRef.current + (now - startTimeRef.current);
      setStopwatchElapsed(current);
    } else {
      const elapsed = accumulatedRef.current + (now - startTimeRef.current);
      const remaining = Math.max(0, countdownDuration - elapsed);
      setCountdownRemaining(remaining);

      if (remaining <= 0) {
        setIsRunning(false);
        if (soundEnabled) playChime();
        if ('Notification' in window && Notification.permission === 'granted') {
          new Notification('HRTA Focus Session Completed', {
            body: 'Your planned study sprint has finished.',
            icon: '/assets/brand/aegis-orbit-logo.png'
          });
        }
        return;
      }
    }

    if (isRunning) {
      timerFrameRef.current = requestAnimationFrame(tick);
    }
  }, [mode, countdownDuration, isRunning, soundEnabled]);

  // Handle Play/Pause
  const toggleStartPause = () => {
    if (isRunning) {
      // Pause: Save accumulated delta
      setIsRunning(false);
      cancelAnimationFrame(timerFrameRef.current);
      clearInterval(backgroundIntervalRef.current);
      if (mode === 'stopwatch') {
        accumulatedRef.current += Date.now() - startTimeRef.current;
        setStopwatchElapsed(accumulatedRef.current);
      } else {
        accumulatedRef.current += Date.now() - startTimeRef.current;
        setCountdownRemaining(Math.max(0, countdownDuration - accumulatedRef.current));
      }
    } else {
      // Start: Anchor timestamp
      startTimeRef.current = Date.now();
      setIsRunning(true);
      // Ask for notification permission gently on first user interaction
      if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
    }
  };

  // Reset
  const handleReset = () => {
    setIsRunning(false);
    cancelAnimationFrame(timerFrameRef.current);
    clearInterval(backgroundIntervalRef.current);
    startTimeRef.current = null;
    accumulatedRef.current = 0;
    setStopwatchElapsed(0);
    setCountdownRemaining(countdownDuration);
    setLaps([]);
  };

  // Set Countdown Preset
  const handleSetPreset = (minutes) => {
    const ms = minutes * 60 * 1000;
    setIsRunning(false);
    cancelAnimationFrame(timerFrameRef.current);
    clearInterval(backgroundIntervalRef.current);
    startTimeRef.current = null;
    accumulatedRef.current = 0;
    setCountdownDuration(ms);
    setCountdownRemaining(ms);
  };

  // Add Lap
  const handleAddLap = () => {
    if (mode !== 'stopwatch' || stopwatchElapsed === 0) return;
    const lastLapTime = laps.length > 0 ? laps[0].rawTime : 0;
    const splitTime = stopwatchElapsed - lastLapTime;
    const newLap = {
      id: Date.now(),
      lapNumber: laps.length + 1,
      time: formatTime(stopwatchElapsed),
      split: formatTime(splitTime),
      rawTime: stopwatchElapsed,
      timestamp: new Date().toLocaleTimeString('en-IN')
    };
    setLaps([newLap, ...laps]);
  };

  // Save Finished Session to Study Log
  const handleSaveSession = () => {
    const duration = mode === 'stopwatch' ? stopwatchElapsed : (countdownDuration - countdownRemaining);
    if (duration < 60000) {
      toast.info('Session too short to record (must be at least 1 minute).');
      return;
    }

    const newSession = {
      id: Date.now(),
      date: new Date().toISOString().split('T')[0],
      timeStr: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
      durationMs: duration,
      formattedDuration: formatTimeHuman(duration),
      subject: selectedSubject,
      mode: mode === 'stopwatch' ? 'Open Working Hours' : 'Timed Sprint'
    };

    setStudySessions([newSession, ...studySessions]);
    handleReset();
  };

  // Synchronize requestAnimationFrame & Background Interval
  useEffect(() => {
    if (isRunning) {
      startTimeRef.current = Date.now();
      timerFrameRef.current = requestAnimationFrame(tick);

      // Low-frequency background timer (every 1s) to update document.title
      backgroundIntervalRef.current = setInterval(() => {
        const curMs = mode === 'stopwatch'
          ? (accumulatedRef.current + (Date.now() - startTimeRef.current))
          : Math.max(0, countdownDuration - (accumulatedRef.current + (Date.now() - startTimeRef.current)));
        const formatted = formatTime(curMs, false);
        document.title = `${formatted} | HRTA Precision Timer`;
      }, 1000);
    } else {
      cancelAnimationFrame(timerFrameRef.current);
      clearInterval(backgroundIntervalRef.current);
      document.title = 'HRTA Official Study Timer & Working Hour Tracker';
    }

    return () => {
      cancelAnimationFrame(timerFrameRef.current);
      clearInterval(backgroundIntervalRef.current);
    };
  }, [isRunning, tick, mode, countdownDuration]);

  // Handle Tab Visibility Change (Background Tab Resync)
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (isRunning && startTimeRef.current) {
        const now = Date.now();
        if (mode === 'stopwatch') {
          const current = accumulatedRef.current + (now - startTimeRef.current);
          setStopwatchElapsed(current);
        } else {
          const elapsed = accumulatedRef.current + (now - startTimeRef.current);
          const remaining = Math.max(0, countdownDuration - elapsed);
          setCountdownRemaining(remaining);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleVisibilityChange);
    };
  }, [isRunning, mode, countdownDuration]);

  // Spacebar toggle shortcut
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.code === 'Space' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'SELECT') {
        e.preventDefault();
        toggleStartPause();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  // Fullscreen Toggle
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  useEffect(() => {
    const handleFsChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  // Format Helper: Milliseconds to HH:MM:SS.ms
  const activeTimeMs = mode === 'stopwatch' ? stopwatchElapsed : countdownRemaining;

  const getParts = (ms) => {
    const totalSec = Math.floor(ms / 1000);
    const hours = Math.floor(totalSec / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;
    const millis = Math.floor((ms % 1000) / 10);
    return {
      h: String(hours).padStart(2, '0'),
      m: String(minutes).padStart(2, '0'),
      s: String(seconds).padStart(2, '0'),
      ms: String(millis).padStart(2, '0')
    };
  };

  const parts = getParts(activeTimeMs);

  function formatTime(ms, includeMs = true) {
    const p = getParts(ms);
    return includeMs ? `${p.h}:${p.m}:${p.s}.${p.ms}` : `${p.h}:${p.m}:${p.s}`;
  }

  function formatTimeHuman(ms) {
    const totalMin = Math.round(ms / 60000);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    if (h === 0) return `${m} mins`;
    return `${h}h ${m}m`;
  }

  // Calculate Progress Percent for Countdown Circle
  const countdownProgress = countdownDuration > 0
    ? Math.max(0, Math.min(100, ((countdownDuration - countdownRemaining) / countdownDuration) * 100))
    : 0;

  return (
    <div className={`min-h-screen bg-[#080A0F] text-white font-sans flex flex-col relative select-none selection:bg-cyan-300 selection:text-[#080A0F] ${isFullscreen ? 'p-0' : 'landing-scroll'}`}>
      <div className="aegis-ambient-glow" />
      
      {/* 1. PUBLIC NAVBAR (Hidden in Fullscreen Desk-Clock Mode) */}
      {!isFullscreen && <Navbar />}

      <main data-aegis-content="" className={`flex-1 flex flex-col items-center justify-center relative z-10 px-3 sm:px-6 ${isFullscreen ? 'py-4' : 'py-10 sm:py-16 max-w-7xl mx-auto w-full'}`}>
        
        {/* Institutional Title & Badge Header */}
        {!isFullscreen && (
          <div className="text-center space-y-4 mb-8 sm:mb-10 animate-fade-in">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/[0.04] border border-white/10 text-white text-[11px] font-semibold tracking-wide backdrop-blur-xl">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              <span>HRTA AEGIS &bull; Precision Engine</span>
              <span className="text-zinc-600">|</span>
              <span className="font-mono text-cyan-400">{istTime}</span>
            </div>
            <h1 data-aegis-title="" className="text-3xl sm:text-5xl lg:text-6xl font-black text-white tracking-tight">
              Institutional Study Timer
            </h1>
            <p className="text-xs sm:text-sm text-zinc-400 max-w-2xl mx-auto font-medium leading-relaxed">
              High-accuracy background persistence. Track timed mock assessments, academic study sprints, and working hours with zero drift.
            </p>
          </div>
        )}

        {/* ================================================================= */}
        {/* MAIN TIMER CARD DISPLAY CONTAINER                                 */}
        {/* ================================================================= */}
        <div className={`w-full ${isFullscreen ? 'h-screen flex flex-col justify-center items-center p-6 bg-[#080A0F]' : 'max-w-4xl aurora-border-card p-5 sm:p-10 shadow-2xl'} transition-all`}>
          
          {/* Top Control Bar: Mode Toggle & Utility Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4 mb-6">
            
            {/* Mode Switcher */}
            <div className="inline-flex items-stretch gap-4 border-b border-white/10">
              <button
                type="button"
                onClick={() => { handleReset(); setMode('stopwatch'); }}
                aria-pressed={mode === 'stopwatch'}
                className={`min-h-[44px] flex items-center gap-1.5 px-1 py-2 border-b-2 text-xs font-bold uppercase tracking-wider transition cursor-pointer ${
                  mode === 'stopwatch'
                    ? 'border-cyan-300 text-white'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Study Stopwatch</span>
              </button>
              <button
                type="button"
                onClick={() => { handleReset(); setMode('countdown'); }}
                aria-pressed={mode === 'countdown'}
                className={`min-h-[44px] flex items-center gap-1.5 px-1 py-2 border-b-2 text-xs font-bold uppercase tracking-wider transition cursor-pointer ${
                  mode === 'countdown'
                    ? 'border-cyan-300 text-white'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                <Target className="w-3.5 h-3.5" />
                <span>Exam Countdown</span>
              </button>
            </div>

            {/* Utility Actions */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowMillis(!showMillis)}
                className={`min-h-[44px] min-w-[44px] px-3 py-2 rounded-full border text-[11px] font-mono font-bold transition cursor-pointer ${
                  showMillis ? 'bg-white/15 text-white border-white/25' : 'bg-white/[0.04] text-slate-400 border-white/[0.08] hover:text-white'
                }`}
                title="Toggle Milliseconds"
              >
                .ms
              </button>

              <button
                type="button"
                onClick={() => setSoundEnabled(!soundEnabled)}
                className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full border text-xs transition cursor-pointer ${
                  soundEnabled ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' : 'bg-white/[0.04] text-slate-400 border-white/[0.08]'
                }`}
                aria-label={soundEnabled ? 'Mute timer chime' : 'Enable timer chime'}
                aria-pressed={soundEnabled}
                title={soundEnabled ? 'Chime sound enabled' : 'Chime muted'}
              >
                {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={toggleFullscreen}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-white/[0.05] hover:bg-white/[0.1] text-white border border-white/[0.12] text-xs transition cursor-pointer"
                aria-label={isFullscreen ? 'Exit fullscreen timer' : 'Enter fullscreen timer'}
                aria-pressed={isFullscreen}
                title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Desk Clock Mode'}
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Quick Presets Bar (For Countdown Mode) */}
          {mode === 'countdown' && (
            <div className="flex flex-wrap items-center justify-center gap-2 mb-6 animate-fade-in">
              <span className="text-[10px] uppercase font-bold text-slate-400 mr-1">Presets:</span>
              {[
                { label: '25m Pomodoro', mins: 25 },
                { label: '45m Intensive', mins: 45 },
                { label: '60m Speed Test', mins: 60 },
                { label: '180m Full Exam Mock', mins: 180 }
              ].map(preset => (
                <button
                  key={preset.mins}
                  type="button"
                  onClick={() => handleSetPreset(preset.mins)}
                  className={`min-h-[40px] px-3.5 py-1.5 rounded-sm text-xs font-bold transition border cursor-pointer ${
                    countdownDuration === preset.mins * 60 * 1000
                      ? 'bg-white text-black border-white'
                      : 'bg-white/[0.04] text-slate-300 border-white/[0.08] hover:border-white/20 hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}

          {/* Subject Selector Bar */}
          <div className="flex flex-wrap items-center justify-center gap-2 mb-6">
            <span className="text-[10px] uppercase font-bold text-slate-400 flex items-center gap-1">
              <BookOpen className="w-3 h-3 text-cyan-400" /> Focus Subject:
            </span>
            {['Physics', 'Chemistry', 'Mathematics', 'Biology', 'General Study'].map(sub => (
              <button
                key={sub}
                type="button"
                onClick={() => setSelectedSubject(sub)}
                className={`min-h-[36px] px-3 py-1 rounded-full text-xs font-semibold transition border cursor-pointer ${
                  selectedSubject === sub
                    ? 'bg-white/15 text-white border-white/25'
                    : 'bg-white/[0.03] text-slate-400 border-white/[0.08] hover:text-white'
                }`}
              >
                {sub}
              </button>
            ))}
          </div>

          {/* =============================================================== */}
          {/* GIANT DIGITAL TIMER DISPLAY                                     */}
          {/* =============================================================== */}
          <div className="relative py-6 sm:py-10 flex flex-col items-center justify-center text-center">
            
            {/* Live Status Ribbon */}
            <div className="mb-4">
              <span className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold uppercase tracking-widest border ${
                isRunning
                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                  : activeTimeMs > 0
                  ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                  : 'bg-white/[0.04] text-slate-400 border-white/[0.08]'
              }`}>
                <span className={`w-2 h-2 rounded-full ${isRunning ? 'bg-emerald-400' : activeTimeMs > 0 ? 'bg-amber-400' : 'bg-slate-500'}`} />
                <span>{isRunning ? 'RUNNING IN BACKGROUND' : activeTimeMs > 0 ? 'TIMER PAUSED' : 'READY TO START'}</span>
              </span>
            </div>

            {/* Giant Monospace Numbers */}
            <div className="flex items-baseline justify-center font-mono font-black tracking-tight select-none max-w-full overflow-hidden">
              
              {/* Hours */}
              <div className="flex flex-col items-center">
                <span className="text-4xl sm:text-7xl md:text-8xl lg:text-9xl text-white">
                  {parts.h}
                </span>
                <span className="text-[9px] sm:text-xs text-slate-500 font-sans uppercase font-bold tracking-widest mt-1">Hours</span>
              </div>

              <span className="text-3xl sm:text-6xl md:text-7xl lg:text-8xl text-cyan-400/80 mx-1 sm:mx-3">:</span>

              {/* Minutes */}
              <div className="flex flex-col items-center">
                <span className="text-4xl sm:text-7xl md:text-8xl lg:text-9xl text-white">
                  {parts.m}
                </span>
                <span className="text-[9px] sm:text-xs text-slate-500 font-sans uppercase font-bold tracking-widest mt-1">Minutes</span>
              </div>

              <span className="text-3xl sm:text-6xl md:text-7xl lg:text-8xl text-cyan-400/80 mx-1 sm:mx-3">:</span>

              {/* Seconds */}
              <div className="flex flex-col items-center">
                <span className="text-4xl sm:text-7xl md:text-8xl lg:text-9xl text-emerald-400">
                  {parts.s}
                </span>
                <span className="text-[9px] sm:text-xs text-slate-500 font-sans uppercase font-bold tracking-widest mt-1">Seconds</span>
              </div>

              {/* Optional Milliseconds */}
              {showMillis && (
                <div className="flex flex-col items-center ml-1.5 sm:ml-4">
                  <span className="text-xl sm:text-4xl md:text-5xl lg:text-6xl text-slate-400 font-bold">
                    .{parts.ms}
                  </span>
                  <span className="text-[8px] sm:text-[10px] text-slate-500 font-sans uppercase font-bold tracking-widest mt-1">MS</span>
                </div>
              )}
            </div>

            {/* Countdown Linear Progress Bar (Countdown Mode) */}
            {mode === 'countdown' && (
              <div className="w-full max-w-xl mt-6">
                <div className="h-2 w-full bg-black rounded-full overflow-hidden p-0.5 border border-white/[0.08]">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-400 to-cyan-400 rounded-full transition-all duration-300"
                    style={{ width: `${countdownProgress}%` }}
                  />
                </div>
                <div className="flex justify-between items-center text-[10px] text-slate-400 font-mono mt-1.5 px-1">
                  <span>Progress: {countdownProgress.toFixed(1)}%</span>
                  <span>Target: {formatTimeHuman(countdownDuration)}</span>
                </div>
              </div>
            )}
          </div>

          {/* =============================================================== */}
          {/* PRIMARY BUTTON CONTROLS                                         */}
          {/* =============================================================== */}
          <div className="flex flex-wrap items-center justify-center gap-3 sm:gap-4 pt-6 border-t border-white/[0.08]">
            
            {/* Start / Pause Button */}
            <button
              type="button"
              onClick={toggleStartPause}
              className={`min-h-[48px] px-8 py-3.5 rounded-full text-xs sm:text-sm font-bold uppercase tracking-wider flex items-center gap-2.5 transition-all cursor-pointer ${
                isRunning
                  ? 'bg-amber-400 text-black hover:bg-amber-300'
                  : 'bg-white text-black hover:bg-neutral-200'
              }`}
            >
              {isRunning ? <Pause className="w-5 h-5 fill-current text-black" /> : <Play className="w-5 h-5 fill-current text-black" />}
              <span>{isRunning ? 'Pause Timer (Space)' : 'Start Timer (Space)'}</span>
            </button>

            {/* Reset Button */}
            <button
              type="button"
              onClick={handleReset}
              className="min-h-[48px] px-6 py-3 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-white text-xs font-bold uppercase tracking-wider flex items-center gap-2 transition cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Reset</span>
            </button>

            {/* Lap Button (Stopwatch) */}
            {mode === 'stopwatch' && (
              <button
                type="button"
                onClick={handleAddLap}
                disabled={stopwatchElapsed === 0}
                className="min-h-[48px] px-6 py-3 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-white text-xs font-bold uppercase tracking-wider flex items-center gap-2 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Flag className="w-4 h-4 text-cyan-400" />
                <span>Lap</span>
              </button>
            )}

            {/* Save Study Session */}
            {activeTimeMs >= 60000 && (
              <button
                type="button"
                onClick={handleSaveSession}
                className="min-h-[48px] px-6 py-3 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-xs font-bold uppercase tracking-wider flex items-center gap-2 transition cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                <span>Log Working Hours</span>
              </button>
            )}
          </div>
        </div>

        {/* ================================================================= */}
        {/* WORKING HOURS & STUDY METRICS SUMMARY                             */}
        {/* ================================================================= */}
        {!isFullscreen && (
          <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-3 gap-4 mt-8 animate-fade-in">
            
            {/* Card 1: Today's Logged Hours */}
            <div className="aurora-border-card p-5 rounded-2xl space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400 font-bold uppercase">
                <span className="flex items-center gap-1.5">
                  <TrendingUp className="w-4 h-4 text-cyan-400" /> Today&apos;s Total
                </span>
                <span className="text-[10px] text-cyan-400 font-mono">LOCAL LOG</span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-black text-white font-mono">{todaysHours}</span>
                <span className="text-xs text-slate-400 font-bold">Hours Logged</span>
              </div>
              <div className="w-full bg-black border border-white/[0.06] h-2 rounded-full overflow-hidden mt-2">
                <div
                  className="bg-gradient-to-r from-emerald-400 to-cyan-400 h-full rounded-full transition-all duration-500"
                  style={{ width: `${goalProgressPercent}%` }}
                />
              </div>
              <p className="text-[11px] text-slate-400">
                {goalProgressPercent}% of your daily {dailyGoalHours}h target reached.
              </p>
            </div>

            {/* Card 2: Daily Target Goal */}
            <div className="aurora-border-card p-5 rounded-2xl space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400 font-bold uppercase">
                <span className="flex items-center gap-1.5">
                  <Target className="w-4 h-4 text-emerald-400" /> Daily Target
                </span>
                <div className="flex items-center gap-1">
                  {[4, 6, 8, 10].map(h => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => setDailyGoalHours(h)}
                      className={`min-h-[32px] min-w-[32px] px-2 py-0.5 text-[10px] rounded-full font-bold transition cursor-pointer border ${
                        dailyGoalHours === h ? 'bg-white text-black border-white' : 'bg-white/[0.04] text-slate-400 border-white/[0.08] hover:text-white'
                      }`}
                    >
                      {h}h
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-black text-white font-mono">{dailyGoalHours}.0</span>
                <span className="text-xs text-slate-400 font-bold">Target Hours</span>
              </div>
              <p className="text-[11px] text-slate-400">
                Adjust daily target to match competitive, university, or institutional preparation schedules.
              </p>
            </div>

            {/* Card 3: Background Engine Status */}
            <div className="aurora-border-card p-5 rounded-2xl space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400 font-bold uppercase">
                <span className="flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" /> Background Shield
                </span>
                <span className="text-[10px] text-emerald-400 font-mono font-bold">ACTIVE</span>
              </div>
              <div className="text-xs text-slate-300 font-medium leading-relaxed">
                Delta timestamp calculation active. Timer remains synchronized even if tabs are inactive or minimized.
              </div>
              <div className="flex items-center gap-1.5 text-[10px] text-slate-400 font-mono pt-1">
                <Zap className="w-3 h-3 text-cyan-400" /> Tab title auto-reflects time
              </div>
            </div>

          </div>
        )}

        {/* ================================================================= */}
        {/* LAPS OR RECORDED SESSIONS HISTORY                                 */}
        {/* ================================================================= */}
        {!isFullscreen && (
          <div className="w-full max-w-4xl mt-8 grid grid-cols-1 md:grid-cols-2 gap-6 animate-fade-in">
            
            {/* Column A: Active Laps */}
            <div className="aurora-border-card p-6 rounded-3xl flex flex-col">
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3 mb-4">
                <div className="flex items-center gap-2">
                  <Flag className="w-4 h-4 text-cyan-400" />
                  <h3 className="text-sm font-bold text-white uppercase tracking-wider">Recorded Splits / Laps</h3>
                </div>
                <span className="text-[10px] font-mono text-slate-300 bg-white/[0.06] border border-white/[0.08] px-2.5 py-0.5 rounded-full">
                  {laps.length} Laps
                </span>
              </div>

              {laps.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center py-8 text-center text-slate-400 text-xs">
                  <Flag className="w-8 h-8 opacity-25 mb-2" />
                  <p>No laps recorded in current session.</p>
                  <p className="text-[11px] text-slate-500 mt-1">Press &quot;Lap&quot; while the stopwatch is running to record splits.</p>
                </div>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {laps.map(lap => (
                    <div key={lap.id} className="flex items-center justify-between p-3 rounded-xl bg-black/60 border border-white/[0.06] font-mono text-xs">
                      <div className="flex items-center gap-2">
                        <span className="text-cyan-400 font-bold">#{lap.lapNumber}</span>
                        <span className="text-slate-400 text-[10px]">{lap.timestamp}</span>
                      </div>
                      <div className="flex items-center gap-4">
                        <span className="text-slate-400 text-[11px]">(+{lap.split})</span>
                        <strong className="text-white">{lap.time}</strong>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Column B: Recent Study Sessions Log */}
            <div className="aurora-border-card p-6 rounded-3xl flex flex-col">
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3 mb-4">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-sm font-bold text-white uppercase tracking-wider">Saved Working Sessions</h3>
                </div>
                {studySessions.length > 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      const confirmed = await confirmDialog({
                        title: 'Clear Study Session Logs',
                        message: 'Clear all recorded study session logs?',
                        confirmLabel: 'Clear Logs',
                        tone: 'danger'
                      });
                      if (confirmed) {
                        setStudySessions([]);
                        toast.success('Study session log cleared.');
                      }
                    }}
                    className="min-h-[32px] px-2.5 text-[11px] text-rose-400 hover:text-rose-300 flex items-center gap-1 transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Clear Log
                  </button>
                )}
              </div>

              {studySessions.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center py-8 text-center text-slate-400 text-xs">
                  <Award className="w-8 h-8 opacity-25 mb-2" />
                  <p>No study sessions saved yet.</p>
                  <p className="text-[11px] text-slate-500 mt-1">Study for at least 1 minute and click &quot;Log Working Hours&quot;.</p>
                </div>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {studySessions.slice(0, 10).map(s => (
                    <div key={s.id} className="flex items-center justify-between p-3 rounded-xl bg-black/60 border border-white/[0.06] text-xs">
                      <div>
                        <div className="font-bold text-white">{s.subject}</div>
                        <div className="text-[10px] text-slate-400 font-mono">{s.date} &bull; {s.timeStr}</div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono font-bold text-emerald-400">{s.formattedDuration}</div>
                        <div className="text-[9px] text-slate-400 uppercase">{s.mode}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

          </div>
        )}

      </main>

      {/* Institutional Public Footer */}
      {!isFullscreen && (
        <InstitutionalFooter />
      )}

    </div>
  );
}
