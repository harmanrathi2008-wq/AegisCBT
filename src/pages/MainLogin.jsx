import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { ArrowRight, RefreshCw, Phone, Mail, Shield, MapPin, X, KeyRound, Lock, AlertTriangle } from 'lucide-react';
import { apiClient, SUPPORT_EMAIL, ADMIN_EMAIL } from '../lib/api';
import { useDynamicTabFavicon } from '../lib/faviconManager';
import '../styles/landing.css';

const HRTACosmicBackground = React.memo(() => {
  return (
    <div aria-hidden="true" className="fixed inset-0 w-full h-full pointer-events-none z-0 overflow-hidden select-none bg-[#090B10]">
      <div
        className="absolute -top-24 left-1/2 -translate-x-1/2 w-[min(960px,92vw)] h-[360px] rounded-full blur-[110px]"
        style={{
          background:
            'radial-gradient(ellipse at 50% 35%, rgba(59, 130, 246, 0.14) 0%, rgba(37, 99, 235, 0.06) 55%, transparent 80%)',
        }}
      />
    </div>
  );
});

const LOGIN_SESSION_KEYS = [
  'role',
  'userId',
  'userEmail',
  'loginLogId',
  'studentSessionToken',
  'loginTime',
  'examStudentId',
  'examId',
  'cameraGranted',
  'otpVerified',
  'mfaVerified',
  'student',
  'admin',
  'sessionToken',
  'adminToken',
];

const clearLoginState = () => {
  LOGIN_SESSION_KEYS.forEach((key) => sessionStorage.removeItem(key));
  sessionStorage.removeItem('appId');
  sessionStorage.removeItem('application_id');
  sessionStorage.removeItem('userName');
  sessionStorage.removeItem('capturedFaceUrl');
  try {
    localStorage.removeItem('studentAppId');
    localStorage.removeItem('capturedFaceUrl');
  } catch (_) {}
};

const MainLogin = () => {
  const navigate = useNavigate();
  const [step, setStep] = useState('login');
  const [applicationId, setApplicationId] = useState('');
  const [dob, setDob] = useState('');
  const [captchaId, setCaptchaId] = useState('');
  const [captchaSvg, setCaptchaSvg] = useState('');
  const [captchaInput, setCaptchaInput] = useState('');
  const [captchaUnavailable, setCaptchaUnavailable] = useState(false);
  const [otp, setOtp] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [maskedEmail, setMaskedEmail] = useState('');
  const [showBulletinModal, setShowBulletinModal] = useState(false);
  const [showContactModal, setShowContactModal] = useState(false);
  const [lockoutRemaining, setLockoutRemaining] = useState(0);
  const siteKey = (import.meta.env.VITE_CLOUDFLARE_TURNSTILE_SITE_KEY || import.meta.env.VITE_TURNSTILE_SITE_KEY || '').trim();

  const turnstileWidgetId = useRef(null);
  const turnstileTokenRef = useRef('');

  // Live Lockdown Timer Countdown
  useEffect(() => {
    let timer = null;
    if (lockoutRemaining > 0) {
      timer = setInterval(() => {
        setLockoutRemaining((prev) => {
          if (prev <= 1) {
            setError('');
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [lockoutRemaining]);

  const formatLockoutTimer = (seconds) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  // Sovereign Tab Header Favicon Loading Indicator
  useDynamicTabFavicon(loading);

  const commitFullSession = (loginData) => {
    // Strict Zero-Trust Guard: Withhold full token unless 100% of verification factors are completed
    if (!loginData?.sessionToken || loginData.mfaRequired || loginData.mfaSetupRequired || loginData.isPartial) {
      console.warn('[Security] Partial authentication: Full session token withheld.');
      return false;
    }

    sessionStorage.setItem('role', loginData.role);
    sessionStorage.setItem('userId', loginData.userId);
    if (loginData.userEmail) sessionStorage.setItem('userEmail', loginData.userEmail);
    const nameToSave = loginData.userName || loginData.fullName || loginData.displayName || '';
    if (nameToSave) {
      sessionStorage.setItem('userName', nameToSave);
    }
    // Save candidate Application ID strictly in ephemeral sessionStorage
    const cleanCandidateAppId = applicationId ? applicationId.trim() : (loginData.applicationId || loginData.appId || '');
    if (cleanCandidateAppId) {
      sessionStorage.setItem('appId', cleanCandidateAppId);
      sessionStorage.setItem('application_id', cleanCandidateAppId);
      try {
        localStorage.removeItem('studentAppId');
      } catch (_) {}
    }
    if (loginData.loginLogId) sessionStorage.setItem('loginLogId', loginData.loginLogId);
    if (loginData.sessionToken) {
      sessionStorage.setItem('sessionToken', loginData.sessionToken);
      sessionStorage.setItem('studentSessionToken', loginData.sessionToken);
    }
    sessionStorage.setItem('loginTime', new Date().toISOString());
    return true;
  };

  useEffect(() => {
    clearLoginState();
    setError('');
    setOtp('');
    generateCaptcha();

    // In-place instantaneous Turnstile reset without iframe destruction or re-rendering
    if (turnstileWidgetId.current !== null && window.turnstile) {
      try {
        window.turnstile.reset(turnstileWidgetId.current);
        turnstileTokenRef.current = '';
      } catch (_) {}
    }
  }, []);

  const generateCaptcha = async () => {
    setCaptchaInput('');
    setCaptchaUnavailable(false);
    try {
      const res = await apiClient('/api/security/captcha');
      if (res.ok) {
        const data = await res.json();
        if (data.captchaId && data.svg) {
          setCaptchaId(data.captchaId);
          setCaptchaSvg(data.svg);
          return;
        }
      }
    } catch (_) {}

    setCaptchaId('');
    setCaptchaSvg('');
    setCaptchaUnavailable(true);
  };

  useEffect(() => {
    let timer;
    let cancelled = false;

    const renderTurnstile = () => {
      if (cancelled || !siteKey) return;
      const container = document.getElementById('turnstile-container');
      if (!container) return;

      if (window.turnstile) {
        try {
          // If widget is already mounted and active in the container, do not thrash or re-render
          if (turnstileWidgetId.current !== null && container.childElementCount > 0) {
            return;
          }

          container.innerHTML = '';
          turnstileTokenRef.current = '';
          turnstileWidgetId.current = window.turnstile.render('#turnstile-container', {
            sitekey: siteKey,
            action: 'turnstile-spin-v2',
            theme: 'dark',
            callback: (t) => {
              turnstileTokenRef.current = t;
            },
            'expired-callback': () => {
              turnstileTokenRef.current = '';
            },
            'error-callback': () => {
              turnstileTokenRef.current = '';
            }
          });
        } catch (e) {
          console.warn('Turnstile render warning:', e);
        }
      } else {
        timer = setTimeout(renderTurnstile, 200);
      }
    };

    if (step === 'login') {
      timer = setTimeout(renderTurnstile, 50);
    } else {
      // If navigating to OTP or MFA step, clean up widget reference
      if (turnstileWidgetId.current !== null && window.turnstile) {
        try { window.turnstile.remove(turnstileWidgetId.current); } catch (_) {}
        turnstileWidgetId.current = null;
      }
    }

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [step, siteKey]);



  const redirectByRole = (role) => {
    if (role === 'super_admin' || role === 'admin') {
      navigate('/admin/dashboard', { replace: true });
    } else {
      navigate('/student/dashboard', { replace: true });
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('expired') === 'true' || params.get('session_expired') === 'true') {
      setError('Your session has expired. Please log in again.');
    }
  }, []);

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!captchaId || !captchaSvg) {
      setError('Verification challenge unavailable. Click refresh to load challenge from server.');
      return;
    }

    if (!captchaInput.trim()) {
      setError('Please complete the verification challenge.');
      return;
    }

    let token = turnstileTokenRef.current;
    if (!token && window.turnstile) {
      try {
        if (turnstileWidgetId.current !== null) token = window.turnstile.getResponse(turnstileWidgetId.current);
        if (!token) token = window.turnstile.getResponse();
      } catch (err) {
        console.warn('Turnstile token getResponse error:', err);
      }
    }

    if (!token) {
      const inputEl = document.querySelector('[name="cf-turnstile-response"]');
      if (inputEl && inputEl.value) token = inputEl.value;
    }

    if (!token) {
      setError('Security Verification Required: Please complete the security challenge before proceeding.');
      return;
    }

    setLoading(true);
    try {
      const wakeCtrl = new AbortController();
      const wakeTimer = setTimeout(() => wakeCtrl.abort(), 5000);
      await apiClient('/api/wakeup', {
        method: 'GET',
        signal: wakeCtrl.signal
      }).catch(() => {});
      clearTimeout(wakeTimer);

      const payload = {
        applicationId: applicationId.trim(),
        dateOfBirth: dob,
        captchaId,
        captchaInput: captchaInput.trim(),
        'cf-turnstile-response': token,
        turnstileToken: token,
        recaptchaToken: token
      };

      const sendRes = await apiClient('/api/send-student-otp', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      const sendData = await sendRes.json();
      if (!sendRes.ok) {
        if (sendRes.status === 423 || sendData.code === 'AEGIS_TERMINAL_LOCKED') {
          setLockoutRemaining(sendData.remainingSeconds || 120);
        }
        throw new Error(sendData.error || sendData.message || 'Failed to send OTP.');
      }
      if (sendData.maskedEmail) setMaskedEmail(sendData.maskedEmail);
      setStep('otp');
    } catch (err) {
      setError(err.message === 'Failed to fetch' || err.name === 'TypeError'
        ? 'Unable to connect to HRTA servers. The system may be starting up — please wait 10 seconds and try again.'
        : err.message);
      if (window.turnstile && turnstileWidgetId.current !== null) {
        try { window.turnstile.reset(turnstileWidgetId.current); } catch (_) {}
      }
      turnstileTokenRef.current = '';
      generateCaptcha();
    } finally {
      setLoading(false);
    }
  };

  const handleOtpSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const identifier = applicationId.trim();
      const response = await apiClient('/api/verify-otp', {
        method: 'POST',
        body: JSON.stringify({
          identifier,
          otp: otp.trim(),
          role: 'student'
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        if (response.status === 423 || data.code === 'AEGIS_TERMINAL_LOCKED') {
          setLockoutRemaining(data.remainingSeconds || 120);
        }
        throw new Error(data.error || 'Verification failed');
      }

      // Purge any lingering tokens so partial verifications can never inherit an active session
      sessionStorage.removeItem('adminToken');
      sessionStorage.removeItem('admin_token');
      sessionStorage.removeItem('studentSessionToken');
      sessionStorage.removeItem('sessionToken');

      if (data.isPartial || !data.sessionToken || data.mfaRequired || data.mfaSetupRequired) {
        throw new Error('Authentication verification incomplete. Please retry login.');
      }

      const saved = commitFullSession(data);
      if (saved) {
        redirectByRole(data.role);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="aegis-login-page min-h-screen bg-[#080A0F] text-slate-100 font-sans flex flex-col relative overflow-x-clip selection:bg-cyan-500/30 selection:text-white">
      <div className="aegis-ambient-glow" />
      <HRTACosmicBackground />

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-20 bg-[#080A0F]/85 backdrop-blur-xl border-b border-white/[0.08]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex justify-between items-center gap-4">
          <Link to="/" className="flex items-center gap-3 min-w-0 group">
            <img
              src="/assets/brand/aegis-emblem.png"
              alt="HRTA Aegis"
              className="h-9 w-9 rounded-full object-contain p-0.5 bg-[#0E131D] border border-white/[0.12] shrink-0"
            />
            <div className="min-w-0">
              <div className="text-white font-bold text-sm sm:text-base tracking-tight leading-none">
                HRTA AEGIS
              </div>
              <div className="text-slate-400 text-[11px] font-medium mt-0.5 truncate">
                Institutional Examination Portal
              </div>
            </div>
          </Link>

          <nav className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="hidden sm:inline-flex min-h-[38px] items-center px-3.5 py-2 rounded-full text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.07] border border-transparent hover:border-white/10 transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => setShowBulletinModal(true)}
              className="hidden sm:inline-flex min-h-[38px] items-center px-3.5 py-2 rounded-full text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.07] border border-transparent hover:border-white/10 transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              Information Bulletin
            </button>
            <button
              type="button"
              onClick={() => setShowContactModal(true)}
              className="hidden sm:inline-flex min-h-[38px] items-center px-3.5 py-2 rounded-full text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.07] border border-transparent hover:border-white/10 transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              Help Desk
            </button>
            <Link
              to="/executive-access"
              className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-gradient-to-b from-white/[0.09] to-white/[0.03] hover:from-cyan-500/20 hover:to-blue-600/15 border border-white/[0.16] hover:border-cyan-400/45 shadow-[0_2px_0_rgba(2,6,23,0.85),inset_0_1px_0_rgba(255,255,255,0.18)] text-xs font-semibold text-slate-200 hover:text-white transition-all whitespace-nowrap shrink-0"
              title="Administrative Portal"
            >
              <span>Admin Console</span>
              <ArrowRight className="w-3.5 h-3.5 text-cyan-400" />
            </Link>
          </nav>
        </div>
      </header>

      {/* Main Split Portal Layout */}
      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-10 sm:py-14 flex-1 w-full z-10 relative flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
          {/* Left Column: Candidate Portal Overview */}
          <section className="lg:col-span-7 space-y-7 lg:pt-2">
            <div className="space-y-3.5">
              <div className="aegis-kicker">
                HRTA AEGIS &bull; Candidate Portal
              </div>
              <h1 className="text-3xl sm:text-4xl lg:text-[42px] font-bold text-white tracking-tight leading-[1.12]">
                Sign in to your <span className="aegis-display-spectrum">academic workspace.</span>
              </h1>
              <p className="text-sm sm:text-base text-slate-300/90 leading-relaxed max-w-xl">
                Access scheduled assessments, batch study resources, doubt support, and verified official scorecards from one unified portal.
              </p>
            </div>

            {/* Institutional Notice Card */}
            <div className="aurora-border-card px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-300 leading-relaxed">
                <span className="font-semibold text-white">2026 Academic Cycle:</span>{' '}
                Examination schedules and batch learning modules are open for enrolled candidates.
              </div>
              <button
                type="button"
                onClick={() => setShowBulletinModal(true)}
                className="text-xs font-semibold text-cyan-300 hover:text-white whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer transition-colors"
              >
                Read Bulletin &rarr;
              </button>
            </div>

            {/* Portal Highlights (Zero Auth/Security Disclosure) */}
            <div className="aurora-border-card overflow-hidden divide-y divide-white/[0.06]">
              <div className="p-5 flex gap-4 items-start">
                <div className="w-8 h-8 rounded-xl bg-blue-500/15 border border-cyan-400/25 text-cyan-300 font-mono text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                  01
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-white">Scheduled Assessments</h2>
                  <p className="text-xs text-slate-400 leading-relaxed mt-1">
                    Access assigned institutional tests and practice series aligned with your enrolled batch calendar.
                  </p>
                </div>
              </div>
              <div className="p-5 flex gap-4 items-start">
                <div className="w-8 h-8 rounded-xl bg-white/[0.05] border border-white/[0.1] text-slate-200 font-mono text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                  02
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-white">Batch Study Workspace</h2>
                  <p className="text-xs text-slate-400 leading-relaxed mt-1">
                    Review lectures, curated notes, subject modules, and structured preparation tools in one place.
                  </p>
                </div>
              </div>
              <div className="p-5 flex gap-4 items-start">
                <div className="w-8 h-8 rounded-xl bg-white/[0.05] border border-white/[0.1] text-slate-200 font-mono text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                  03
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-white">Official Academic Records</h2>
                  <p className="text-xs text-slate-400 leading-relaxed mt-1">
                    Track published results, subject-wise analytics, and verifiable institutional scorecards anytime.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Right Column: Candidate Sign-In Card */}
          <section className="lg:col-span-5 w-full">
            <div className="aurora-border-card-active overflow-hidden">
              <div className="aegis-prism-hairline" />

              <div className="px-6 py-5 border-b border-white/[0.08]">
                <h2 className="text-base font-semibold text-white tracking-tight">
                  {step === 'otp' ? 'Account Verification' : 'Candidate Sign In'}
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  {step === 'otp' ? 'Enter the code delivered to your registered email' : 'Sign in with your issued candidate credentials'}
                </p>
              </div>

              <div className="p-6">
                {lockoutRemaining > 0 && (
                  <div className="mb-5 bg-rose-950/50 border border-rose-500/35 p-4 rounded-xl text-rose-200 text-xs">
                    <div className="flex items-center justify-between font-semibold mb-1.5">
                      <span className="flex items-center gap-2 text-rose-300">
                        <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                        Access Temporarily Paused
                      </span>
                      <span className="font-mono text-sm font-bold text-white tabular-nums">
                        {formatLockoutTimer(lockoutRemaining)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 leading-relaxed">
                      Please wait until the countdown finishes before attempting to sign in again.
                    </p>
                  </div>
                )}

                {error && (
                  <div className="mb-5 bg-rose-500/10 border border-rose-500/30 p-3.5 text-rose-300 text-xs font-medium flex items-start gap-2.5 rounded-xl">
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}

                {step === 'login' && (
                  <form onSubmit={handleLoginSubmit} className="space-y-4">
                    <div>
                      <label htmlFor="candidate-app-id" className="block text-xs font-medium text-slate-300 mb-1.5">
                        Application Number <span className="text-rose-400">*</span>
                      </label>
                      <input
                        id="candidate-app-id"
                        type="text"
                        required
                        value={applicationId}
                        onChange={(e) => setApplicationId(e.target.value)}
                        className="aegis-input font-medium"
                        placeholder="e.g. HRTA001"
                      />
                    </div>

                    <div>
                      <label htmlFor="candidate-dob" className="block text-xs font-medium text-slate-300 mb-1.5">
                        Date of Birth <span className="text-rose-400">*</span>
                      </label>
                      <input
                        id="candidate-dob"
                        type="date"
                        required
                        value={dob}
                        onChange={(e) => setDob(e.target.value)}
                        className="aegis-input font-medium [color-scheme:dark]"
                      />
                    </div>

                    <div className="pt-1">
                      <label htmlFor="candidate-captcha" className="block text-xs font-medium text-slate-300 mb-1.5">
                        Verification Code <span className="text-rose-400">*</span>
                      </label>
                      <div className="flex items-center gap-2.5 mb-2.5">
                        {captchaSvg ? (
                          <div
                            className="flex-1 bg-[#080A0F]/90 border border-white/[0.12] px-3 py-1.5 rounded-xl overflow-hidden flex items-center justify-center select-none"
                            onContextMenu={(e) => e.preventDefault()}
                          >
                            <img
                              src={captchaSvg}
                              alt="Verification Code"
                              className="h-9 w-auto select-none pointer-events-none"
                              draggable={false}
                            />
                          </div>
                        ) : (
                          <div className="flex-1 bg-[#080A0F]/90 border border-white/[0.12] px-3 py-2.5 text-xs text-slate-400 rounded-xl select-none text-center">
                            {captchaUnavailable ? 'Code unavailable — click reload' : 'Loading code…'}
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={generateCaptcha}
                          className="min-h-[42px] min-w-[42px] bg-gradient-to-b from-white/[0.09] to-white/[0.03] hover:from-cyan-500/20 hover:to-blue-600/15 text-cyan-200 rounded-xl transition-all border border-white/[0.16] hover:border-cyan-400/45 shadow-[0_3px_0_rgba(2,6,23,0.9),inset_0_1px_0_rgba(255,255,255,0.2)] cursor-pointer flex items-center justify-center"
                          title="Reload Verification Code"
                          aria-label="Reload Verification Code"
                        >
                          <RefreshCw className="w-4 h-4" />
                        </button>
                      </div>
                      <input
                        id="candidate-captcha"
                        type="text"
                        required
                        value={captchaInput}
                        onChange={(e) => setCaptchaInput(e.target.value)}
                        className="aegis-input font-mono tracking-wider"
                        placeholder="Enter characters shown above"
                      />
                    </div>

                    <div className={siteKey ? 'flex justify-center pt-1 min-h-[65px] overflow-x-auto' : 'hidden'}>
                      <div
                        id="turnstile-container"
                        className="cf-turnstile"
                        data-sitekey={siteKey}
                        data-action="turnstile-spin-v2"
                        data-theme="dark"
                        style={siteKey ? { minHeight: '65px', minWidth: '300px', contain: 'layout paint' } : undefined}
                      ></div>
                    </div>

                    <button
                      type="submit"
                      disabled={loading || lockoutRemaining > 0}
                      aria-busy={loading}
                      className="min-h-[50px] inline-flex w-full items-center justify-center gap-2 border border-cyan-200/55 bg-gradient-to-r from-cyan-200 via-cyan-300 to-emerald-200 px-5 py-3 text-sm font-bold tracking-wide text-slate-950 shadow-[0_0_28px_rgba(0,207,255,0.16)] transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-200 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Lock className="w-4 h-4" />
                      <span>
                        {loading ? 'Signing in…' : (lockoutRemaining > 0 ? `Paused (${formatLockoutTimer(lockoutRemaining)})` : 'Continue')}
                      </span>
                    </button>
                  </form>
                )}

                {step === 'otp' && (
                  <form onSubmit={handleOtpSubmit} className="space-y-5">
                    <div className="text-center space-y-2">
                      <div className="inline-flex p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-400/25 text-cyan-300">
                        <KeyRound className="w-5 h-5" />
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Enter the verification code sent to{' '}
                        {maskedEmail ? <strong className="text-white font-medium">{maskedEmail}</strong> : 'your registered email address'}.
                      </p>
                    </div>

                    <div>
                      <label htmlFor="candidate-email-otp" className="sr-only">Six-digit email verification code</label>
                      <input
                        id="candidate-email-otp"
                        type="text"
                        required
                        maxLength="6"
                        value={otp}
                        onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        className="w-full border border-white/[0.15] focus:border-cyan-400/60 px-4 py-3.5 text-center text-2xl font-mono font-bold tracking-[0.55em] rounded-xl bg-[#080A0F]/90 text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-cyan-400/20"
                        placeholder="••••••"
                      />
                    </div>

                    <div className="flex gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => { setStep('login'); setOtp(''); generateCaptcha(); }}
                        className="w-1/3 aegis-btn-secondary"
                      >
                        Back
                      </button>
                      <button
                        type="submit"
                        disabled={loading || otp.length !== 6 || lockoutRemaining > 0}
                        aria-busy={loading}
                        className="min-h-[48px] inline-flex w-2/3 items-center justify-center gap-2 border border-cyan-200/55 bg-gradient-to-r from-cyan-200 to-emerald-200 px-4 py-3 text-sm font-bold tracking-wide text-slate-950 transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-200 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {loading ? 'Verifying…' : (lockoutRemaining > 0 ? `Paused (${formatLockoutTimer(lockoutRemaining)})` : 'Sign In')}
                      </button>
                    </div>
                  </form>
                )}
              </div>

              <div className="bg-[#0B0F17]/90 border-t border-white/[0.08] py-3.5 px-6 flex justify-between items-center text-xs text-slate-400">
                <button
                  type="button"
                  onClick={() => setShowContactModal(true)}
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Trouble signing in?
                </button>
                <button
                  type="button"
                  onClick={() => setShowBulletinModal(true)}
                  className="text-cyan-300 hover:text-white font-medium transition-colors cursor-pointer"
                >
                  Candidate Guidelines
                </button>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Information Bulletin Modal */}
      {showBulletinModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-2xl w-full aurora-border-card-active overflow-hidden flex flex-col max-h-[90vh]">
            <div className="aegis-prism-hairline" />
            <div className="px-6 py-4 border-b border-white/[0.08] flex justify-between items-center">
              <div>
                <h2 className="text-white font-semibold text-base">HRTA Information Bulletin 2026</h2>
                <p className="text-slate-400 text-xs mt-0.5">Candidate Instructions &amp; Conduct Guidelines</p>
              </div>
              <button
                type="button"
                onClick={() => setShowBulletinModal(false)}
                aria-label="Close bulletin"
                className="min-h-[38px] min-w-[38px] text-slate-400 hover:text-white rounded-xl hover:bg-white/[0.06] transition-colors flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-3 text-xs text-slate-300 leading-relaxed custom-scrollbar">
              {[
                {
                  title: '1. Candidate Eligibility & Reporting',
                  body: 'All registered candidates should sign in ahead of their scheduled assessment window with a valid institutional Admit Card and official photo identification.'
                },
                {
                  title: '2. Workspace Readiness',
                  body: 'Use a supported desktop or laptop browser with a reliable internet connection in a quiet, distraction-free study space before opening an assessment.'
                },
                {
                  title: '3. Marking Scheme & Navigation',
                  body: 'Standard objective marking awards +4 for correct responses, -1 for incorrect responses, and 0 for unattempted questions unless stated otherwise on the question paper.'
                },
                {
                  title: '4. Fair Conduct & Academic Integrity',
                  body: 'Candidates are expected to complete assessments independently in accordance with institutional academic honesty standards. Authorized invigilators oversee active examination cycles.'
                },
                {
                  title: '5. Official Scorecards & Records',
                  body: 'Submitted responses are preserved securely and evaluated upon schedule completion. Official scorecards with subject breakdowns are published directly to your candidate dashboard.'
                }
              ].map((item, index) => (
                <article key={item.title} className="border-t border-white/[0.08] py-4">
                  <span className="mb-2 block text-[9px] font-mono uppercase tracking-[0.18em] text-cyan-400/75">0{index + 1}</span>
                  <h3 className="font-semibold text-white text-sm mb-1">{item.title}</h3>
                  <p className="text-slate-400">{item.body}</p>
                </article>
              ))}
            </div>

            <div className="px-6 py-4 bg-[#0B0F17]/90 border-t border-white/[0.08] flex flex-col sm:flex-row justify-between items-center gap-3">
              <span className="text-xs text-slate-400">Explore institutional overview</span>
              <div className="flex gap-2.5 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setShowBulletinModal(false)}
                  className="flex-1 sm:flex-none aegis-btn-secondary"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => { setShowBulletinModal(false); navigate('/features'); }}
                  className="flex-1 sm:flex-none aegis-btn-primary"
                >
                  Platform Features
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Contact Us Modal */}
      {showContactModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-xl w-full bg-[#10131A] border border-white/[0.12] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-6 py-4 border-b border-white/[0.08] flex justify-between items-center">
              <div>
                <h2 className="text-white font-semibold text-base">Candidate Support &amp; Help Desk</h2>
                <p className="text-slate-400 text-xs mt-0.5">Examination Control Desk</p>
              </div>
              <button
                type="button"
                onClick={() => setShowContactModal(false)}
                aria-label="Close contact dialog"
                className="min-h-[38px] min-w-[38px] text-slate-400 hover:text-white rounded-lg hover:bg-white/[0.06] transition-colors flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-3 text-xs text-slate-300 leading-relaxed custom-scrollbar">
              <div className="p-4 rounded-xl bg-[#0B0E14] border border-white/[0.07] flex items-start gap-3.5">
                <div className="w-9 h-9 rounded-lg bg-blue-500/10 text-blue-400 flex items-center justify-center shrink-0 border border-blue-500/20">
                  <Phone className="w-4 h-4" />
                </div>
                <div>
                  <div className="font-semibold text-white text-sm">National Toll-Free Helpline</div>
                  <div className="text-blue-400 font-mono text-xs font-semibold mt-0.5">1800-4782-228</div>
                  <div className="text-slate-400 mt-1">Monday to Saturday, 08:00 AM – 08:00 PM IST</div>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-[#0B0E14] border border-white/[0.07] flex items-start gap-3.5">
                <div className="w-9 h-9 rounded-lg bg-white/[0.04] text-slate-300 flex items-center justify-center shrink-0 border border-white/[0.08]">
                  <Mail className="w-4 h-4" />
                </div>
                <div>
                  <div className="font-semibold text-white text-sm">Candidate Queries</div>
                  <div className="text-slate-200 font-mono text-xs mt-0.5">{SUPPORT_EMAIL || 'Available via Support Desk (/contact)'}</div>
                  <div className="text-slate-400 mt-1">Application, admit card, scorecard, and login assistance</div>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-[#0B0E14] border border-white/[0.07] flex items-start gap-3.5">
                <div className="w-9 h-9 rounded-lg bg-white/[0.04] text-slate-300 flex items-center justify-center shrink-0 border border-white/[0.08]">
                  <Shield className="w-4 h-4" />
                </div>
                <div>
                  <div className="font-semibold text-white text-sm">Administrative Secretariat</div>
                  <div className="text-slate-200 font-mono text-xs mt-0.5">{ADMIN_EMAIL || 'Available via Support Desk (/contact)'}</div>
                  <div className="text-slate-400 mt-1">Institutional partnerships, examination centers, and compliance</div>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-[#0B0E14] border border-white/[0.07] flex items-start gap-3.5">
                <div className="w-9 h-9 rounded-lg bg-white/[0.04] text-slate-300 flex items-center justify-center shrink-0 border border-white/[0.08]">
                  <MapPin className="w-4 h-4" />
                </div>
                <div>
                  <div className="font-semibold text-white text-sm">Examination Directorate</div>
                  <div className="text-slate-400 mt-0.5">
                    HRTA AEGIS Examination Complex, Institutional Area, Sector 14, Gurugram - 122001, India.
                  </div>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 bg-[#0C0F15] border-t border-white/[0.08] flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowContactModal(false)}
                className="aegis-btn-secondary"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => { setShowContactModal(false); navigate('/contact'); }}
                className="aegis-btn-primary"
              >
                Contact Page
              </button>
            </div>
          </div>
        </div>
      )}

      <footer className="border-t border-white/[0.08] bg-[#090B10] text-slate-400 mt-auto py-5 z-10 relative">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row justify-between items-center gap-3 text-xs">
          <p>© {new Date().getFullYear()} HRTA AEGIS. Developed by Harman Rathi (HRTA AEGIS).</p>
          <div className="flex items-center gap-4 text-slate-400">
            <button type="button" className="hover:text-white transition-colors cursor-pointer" onClick={() => setShowBulletinModal(true)}>Bulletin</button>
            <button type="button" className="hover:text-white transition-colors cursor-pointer" onClick={() => setShowContactModal(true)}>Contact</button>
            <button type="button" className="hover:text-white transition-colors cursor-pointer" onClick={() => navigate('/privacy')}>Privacy</button>
          </div>
        </div>
      </footer>

      <style>{`
        input:-webkit-autofill,
        input:-webkit-autofill:hover,
        input:-webkit-autofill:focus,
        input:-webkit-autofill:active {
          -webkit-text-fill-color: #ffffff !important;
          -webkit-box-shadow: 0 0 0px 1000px #0B0E14 inset !important;
          box-shadow: 0 0 0px 1000px #0B0E14 inset !important;
          caret-color: #60a5fa !important;
          transition: background-color 5000s ease-in-out 0s;
        }
        input[type="date"]::-webkit-calendar-picker-indicator {
          filter: invert(1);
          cursor: pointer;
        }
      `}</style>
    </div>
  );
};

export default MainLogin;
