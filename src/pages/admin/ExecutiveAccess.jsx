import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { apiClient } from '../../lib/api';
import { useDynamicTabFavicon } from '../../lib/faviconManager';
import '../../styles/landing.css';
import { Lock, AlertTriangle, ArrowLeft, KeyRound, Smartphone, RefreshCw } from 'lucide-react';

export default function ExecutiveAccess() {
  const navigate = useNavigate();
  const [step, setStep] = useState('login'); // 'login' | 'otp' | 'mfa_challenge'
  const [email, setEmail] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [showSecretKey, setShowSecretKey] = useState(false);
  const [captchaId, setCaptchaId] = useState('');
  const [captchaSvg, setCaptchaSvg] = useState('');
  const [captchaInput, setCaptchaInput] = useState('');
  const [captchaUnavailable, setCaptchaUnavailable] = useState(false);
  const [otp, setOtp] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [mfaTempToken, setMfaTempToken] = useState('');
  const [mfaEmail, setMfaEmail] = useState('');
  const [maskedEmail, setMaskedEmail] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [lockoutRemaining, setLockoutRemaining] = useState(0);
  const [geoInfo, setGeoInfo] = useState(null);

  const siteKey = (import.meta.env.VITE_CLOUDFLARE_TURNSTILE_SITE_KEY || import.meta.env.VITE_TURNSTILE_SITE_KEY || '').trim();
  const turnstileWidgetId = useRef(null);
  const turnstileTokenRef = useRef('');

  useDynamicTabFavicon(loading);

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

  useEffect(() => {
    generateCaptcha();
    checkPerimeter();
  }, []);

  const checkPerimeter = async () => {
    try {
      const res = await apiClient('/api/aegis/perimeter-check');
      if (res.ok) {
        const data = await res.json();
        if (data.allowed === false) {
          setGeoInfo({
            blocked: true,
            country: data.country,
            countryCode: data.countryCode,
            region: data.region,
            reason: data.reason
          });
        }
      }
    } catch (_) {}
  };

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

  // Cloudflare Turnstile Render
  useEffect(() => {
    let timer;
    let cancelled = false;

    const renderTurnstile = () => {
      if (cancelled || !siteKey) return;
      const container = document.getElementById('turnstile-executive-container');
      if (!container) return;

      if (window.turnstile) {
        try {
          if (turnstileWidgetId.current !== null && container.childElementCount > 0) return;
          container.replaceChildren();
          turnstileTokenRef.current = '';
          turnstileWidgetId.current = window.turnstile.render('#turnstile-executive-container', {
            sitekey: siteKey,
            theme: 'dark',
            action: 'executive-auth',
            callback: (t) => { turnstileTokenRef.current = t; },
            'expired-callback': () => { turnstileTokenRef.current = ''; },
            'error-callback': () => { turnstileTokenRef.current = ''; }
          });
        } catch (_) {}
      } else {
        timer = setTimeout(renderTurnstile, 200);
      }
    };

    if (step === 'login') {
      timer = setTimeout(renderTurnstile, 100);
    }

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [step, siteKey]);

  const commitFullSession = (loginData) => {
    if (!loginData?.sessionToken || loginData.mfaRequired || loginData.mfaSetupRequired || loginData.isPartial) {
      return false;
    }
    sessionStorage.setItem('role', loginData.role);
    sessionStorage.setItem('userId', loginData.userId);
    if (loginData.userEmail) sessionStorage.setItem('userEmail', loginData.userEmail);
    sessionStorage.setItem('userName', loginData.userName || loginData.fullName || 'Administrator');
    sessionStorage.setItem('sessionToken', loginData.sessionToken);
    sessionStorage.setItem('adminToken', loginData.sessionToken);
    sessionStorage.setItem('admin_token', loginData.sessionToken);
    sessionStorage.setItem('loginTime', new Date().toISOString());
    return true;
  };

  // Step 1: Submit Credentials & Request OTP
  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!captchaId || !captchaSvg) {
      setError('Server security challenge is unavailable. Please click refresh to retry.');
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
      } catch (_) {}
    }

    if (!token) {
      const inputEl = document.querySelector('[name="cf-turnstile-response"]');
      if (inputEl && inputEl.value) token = inputEl.value;
    }

    if (!token) {
      setError('Security Verification Required: Please complete the Cloudflare challenge.');
      return;
    }

    setLoading(true);
    try {
      const payload = {
        email: email.trim().toLowerCase(),
        secretKey: secretKey.trim(),
        captchaId,
        captchaInput: captchaInput.trim(),
        'cf-turnstile-response': token,
        turnstileToken: token
      };

      const res = await apiClient('/api/send-superadmin-otp', {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (!res.ok) {
        if (res.status === 423 || data.code === 'AEGIS_TERMINAL_LOCKED') {
          setLockoutRemaining(data.remainingSeconds || 120);
        }
        if (res.status === 403 || (data.code && data.code.startsWith('AEGIS_GEO'))) {
          setGeoInfo({
            blocked: true,
            country: data.country,
            countryCode: data.countryCode,
            region: data.region,
            reason: data.error
          });
        }
        throw new Error(data.error || data.message || 'Authentication dispatch failed.');
      }

      if (data.maskedEmail) setMaskedEmail(data.maskedEmail);
      setStep('otp');
    } catch (err) {
      setError(err.message);
      if (window.turnstile && turnstileWidgetId.current !== null) {
        try { window.turnstile.reset(turnstileWidgetId.current); } catch (_) {}
      }
      turnstileTokenRef.current = '';
    } finally {
      setLoading(false);
    }
  };

  // Step 2: Verify Email OTP
  const handleOtpSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await apiClient('/api/verify-otp', {
        method: 'POST',
        body: JSON.stringify({
          identifier: email.trim().toLowerCase(),
          otp: otp.trim(),
          role: 'super_admin'
        })
      });

      const data = await res.json();
      if (!res.ok) {
        if (res.status === 423 || data.code === 'AEGIS_TERMINAL_LOCKED') {
          setLockoutRemaining(data.remainingSeconds || 120);
        }
        throw new Error(data.error || 'Verification failed');
      }

      sessionStorage.removeItem('adminToken');
      sessionStorage.removeItem('sessionToken');

      if (data.mfaRequired && data.tempToken) {
        setMfaTempToken(data.tempToken);
        setMfaEmail(data.maskedEmail || maskedEmail || '');
        setStep('mfa_challenge');
        setMfaCode('');
        return;
      }

      throw new Error('Administrator authenticator verification is mandatory. Login blocked.');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Verify Authenticator Challenge (strictly TOTP verified against server-stored mfa_secret)
  const handleMfaSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await apiClient('/api/verify-mfa', {
        method: 'POST',
        body: JSON.stringify({ tempToken: mfaTempToken, code: mfaCode.trim() })
      });

      const data = await res.json();
      if (!res.ok) {
        if (res.status === 423 || data.code === 'AEGIS_TERMINAL_LOCKED') {
          setLockoutRemaining(data.remainingSeconds || 120);
        }
        throw new Error(data.error || data.message || 'Invalid Authenticator code.');
      }

      const saved = commitFullSession(data);
      if (saved) {
        navigate('/admin/dashboard', { replace: true });
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div data-aegis-screen="" className="min-h-screen w-full bg-[#090B10] text-slate-100 flex flex-col justify-between selection:bg-blue-500/30 selection:text-white relative overflow-x-clip font-sans">
      {/* Subtle Stationary Top-Edge Atmospheric Light */}
      <div className="aegis-ambient-glow" />

      {/* Executive Gateway Top Bar */}
      <header className="relative z-10 h-16 border-b border-white/[0.08] bg-[#090B10]/85 backdrop-blur-xl px-4 sm:px-6 flex items-center">
        <div className="w-full max-w-6xl mx-auto flex items-center justify-between gap-3">
          <Link
            to="/login"
            className="aegis-btn-secondary !min-h-[38px] !px-3.5 !py-1.5 text-xs"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-slate-400" />
            <span>Candidate Portal</span>
          </Link>

          <div className="flex items-center gap-2.5 text-xs font-semibold text-slate-200">
            <div className="w-7 h-7 rounded-lg overflow-hidden border border-white/[0.12] bg-black shrink-0">
              <img
                src="/assets/brand/aegis-orbit-logo.png"
                alt="HRTA Aegis"
                className="w-full h-full object-cover"
              />
            </div>
            <span className="tracking-tight">HRTA Aegis</span>
          </div>
        </div>
      </header>

      {/* Main Executive Auth Container */}
      <main data-aegis-content="" className="relative z-10 flex-1 flex items-center justify-center p-4 sm:p-6 lg:p-10">
        <div className="w-full max-w-6xl grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(25rem,0.9fr)] bg-[#080d15]/65 border-y border-white/[0.14]">
          <aside aria-label="Executive console access" className="hidden lg:flex min-h-[36rem] flex-col justify-between p-10 xl:p-14 border-r border-white/[0.12] bg-gradient-to-br from-blue-950/20 via-transparent to-cyan-950/10">
            <div>
              <div className="flex items-center gap-3 mb-12">
                <div className="w-11 h-11 overflow-hidden border border-white/[0.16] bg-black shrink-0">
                  <img src="/assets/brand/aegis-orbit-logo.png" alt="HRTA Aegis" className="w-full h-full object-cover" />
                </div>
                <div>
                  <span className="aegis-kicker">Institutional operations</span>
                  <p className="text-xs text-slate-500 mt-1">Restricted access point</p>
                </div>
              </div>
              <span className="aegis-kicker">Identity / executive</span>
              <h2 className="text-5xl xl:text-6xl font-bold tracking-[-0.06em] leading-[0.95] text-white mt-5 max-w-[9ch]">
                Executive <span className="aegis-display-spectrum">Console</span>
              </h2>
              <p className="text-sm leading-7 text-slate-400 mt-6 max-w-md">
                Authorized administrative access for institutional operations. Complete the checks presented here to continue to the console.
              </p>
            </div>
            <div className="border-t border-white/[0.12] pt-5">
              <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-slate-500">Access boundary</span>
              <p className="text-xs text-slate-400 mt-2 max-w-sm">Sign-in is subject to configured authentication, verification, and access restrictions.</p>
            </div>
          </aside>

          <section aria-labelledby="executive-access-title" className="relative min-w-0 w-full max-w-[36rem] mx-auto lg:max-w-none">
          <div className="aegis-prism-hairline" />

          {/* Card Header (Zero Auth-Flow Disclosure) */}
          <div className="px-5 sm:px-7 pt-6 pb-5 border-b border-white/[0.12] bg-white/[0.015]">
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-black border border-cyan-400/25 overflow-hidden flex items-center justify-center shadow-[0_0_20px_rgba(6,182,212,0.18)] shrink-0">
                <img
                  src="/assets/brand/aegis-orbit-logo.png"
                  alt="HRTA Aegis Emblem"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="min-w-0">
                <span className="aegis-kicker">Access / operator sign-in</span>
                <h1 data-aegis-title="" id="executive-access-title" className="text-2xl sm:text-3xl font-semibold tracking-tight text-white mt-1">
                  Executive Console
                </h1>
                <p className="text-xs text-slate-400 mt-1">
                  Authorized administrative access
                </p>
              </div>
            </div>
          </div>

          <div className="p-5 sm:p-7 lg:p-8">
            {/* Sovereign Geo-Fence Airlock Banner */}
            {geoInfo?.blocked && (
              <div role="status" className="mb-5 bg-rose-500/[0.06] border-l-2 border-rose-400/70 p-4 text-rose-200 text-xs">
                <div className="flex items-center gap-2 text-rose-300 font-semibold mb-1.5">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>Access Restricted</span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {geoInfo.reason || 'Access from this network region is currently restricted.'}
                </p>
              </div>
            )}

            {/* Live Aegis Quarantine Banner */}
            {lockoutRemaining > 0 && (
              <div className="mb-5 bg-rose-500/[0.06] border-l-2 border-rose-400/70 p-4 text-rose-200 text-xs">
                <div className="flex items-center justify-between font-semibold mb-1.5">
                  <span className="flex items-center gap-2 text-rose-300">
                    <span className="inline-block w-2 h-2 bg-rose-400 rounded-full" />
                    Access Temporarily Paused
                  </span>
                  <span className="text-xs font-mono font-bold text-white bg-rose-500/20 px-2.5 py-0.5 rounded-md border border-rose-500/30 tabular-nums">
                    {formatLockoutTimer(lockoutRemaining)}
                  </span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Too many unsuccessful attempts. Please wait until the timer completes before retrying.
                </p>
              </div>
            )}

            {/* Error Message */}
            {error && (
              <div role="alert" className="mb-5 bg-rose-500/[0.06] border-l-2 border-rose-400/70 p-3.5 text-rose-300 text-xs font-medium flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span className="leading-relaxed">{error}</span>
              </div>
            )}

            {/* CREDENTIALS */}
            {step === 'login' && (
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div>
                  <label htmlFor="executive-email" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Executive Email <span className="text-rose-400">*</span>
                  </label>
                  <input
                    id="executive-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="aegis-input"
                    placeholder="admin@organization.org"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="executive-access-key" className="block text-xs font-medium text-slate-300">
                      Access Key <span className="text-rose-400">*</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowSecretKey(!showSecretKey)}
                      aria-pressed={showSecretKey}
                      className="text-xs font-medium text-cyan-400 hover:text-cyan-300 transition-colors cursor-pointer"
                    >
                      {showSecretKey ? 'Hide Key' : 'Reveal Key'}
                    </button>
                  </div>
                  <input
                    id="executive-access-key"
                    type={showSecretKey ? 'text' : 'password'}
                    required
                    value={secretKey}
                    onChange={(e) => setSecretKey(e.target.value)}
                    className="aegis-input font-mono"
                    placeholder="••••••••••••••••"
                  />
                </div>

                {/* Verification Code Challenge */}
                <div>
                  <label htmlFor="executive-captcha" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Verification Code <span className="text-rose-400">*</span>
                  </label>
                  <div className="flex gap-2 mb-2">
                    {captchaSvg ? (
                      <div
                        className="flex-1 bg-[#080A0F] border border-white/[0.12] px-2 py-1.5 rounded-xl overflow-hidden flex items-center justify-center select-none"
                        onContextMenu={(e) => e.preventDefault()}
                      >
                        <img
                          src={captchaSvg}
                          alt="Verification Code"
                          className="h-10 w-auto select-none pointer-events-none"
                          draggable={false}
                        />
                      </div>
                    ) : (
                      <div className="flex-1 bg-[#080A0F] border border-white/[0.12] px-4 py-2.5 text-xs font-medium text-slate-400 rounded-xl select-none text-center flex items-center justify-center">
                        {captchaUnavailable ? 'Code unavailable — click refresh' : 'Loading...'}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={generateCaptcha}
                      className="aegis-btn-secondary !min-w-[44px] !px-3 !rounded-xl"
                      title="Reload Code"
                      aria-label="Reload verification code"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  </div>
                  <input
                    id="executive-captcha"
                    type="text"
                    required
                    value={captchaInput}
                    onChange={(e) => setCaptchaInput(e.target.value)}
                    className="aegis-input"
                    placeholder="Enter characters shown above"
                  />
                </div>

                {/* Turnstile */}
                <div className={siteKey ? 'flex justify-center min-h-[65px] pt-1' : 'hidden'}>
                  <div id="turnstile-executive-container" className="cf-turnstile"></div>
                </div>

                <button
                  type="submit"
                  disabled={loading || lockoutRemaining > 0}
                  className="aegis-btn-primary w-full !min-h-[44px] text-sm"
                >
                  <Lock className="w-4 h-4" />
                  <span>{loading ? 'Verifying...' : (lockoutRemaining > 0 ? `Locked (${formatLockoutTimer(lockoutRemaining)})` : 'Continue')}</span>
                </button>
              </form>
            )}

            {/* VERIFICATION CODE */}
            {step === 'otp' && (
              <form onSubmit={handleOtpSubmit} className="space-y-5">
                <div className="text-center">
                  <div className="inline-flex p-3 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-400 mb-3">
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <h3 className="font-semibold text-base text-white">Security Verification</h3>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                    Enter the verification code sent to <strong className="text-slate-200">{maskedEmail || 'your authorized email'}</strong>.
                  </p>
                </div>
                <label htmlFor="executive-email-otp" className="sr-only">Email verification code</label>
                <input
                  id="executive-email-otp"
                  type="text"
                  required
                  maxLength="6"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                  className="w-full bg-[#090B10] border border-white/[0.14] focus:border-blue-500/60 py-3.5 text-center text-3xl font-mono font-bold tracking-[0.55em] rounded-xl text-white tabular-nums transition focus:outline-none"
                  placeholder="••••••"
                />
                <div className="flex flex-col-reverse sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={() => { setStep('login'); setOtp(''); generateCaptcha(); }}
                    className="aegis-btn-secondary w-full sm:w-1/3 !min-h-[44px]"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={loading || otp.length !== 6 || lockoutRemaining > 0}
                    className="aegis-btn-primary w-full sm:w-2/3 !min-h-[44px]"
                  >
                    {loading ? 'Verifying...' : (lockoutRemaining > 0 ? `Locked (${formatLockoutTimer(lockoutRemaining)})` : 'Verify')}
                  </button>
                </div>
              </form>
            )}

            {/* AUTHENTICATOR CHALLENGE (TOTP VERIFIED AGAINST SERVER SECRET) */}
            {step === 'mfa_challenge' && (
              <form onSubmit={handleMfaSubmit} className="space-y-5">
                <div className="text-center">
                  <div className="inline-flex p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 mb-3">
                    <Smartphone className="w-5 h-5" />
                  </div>
                  <h3 className="font-semibold text-base text-white">
                    Authenticator Verification
                  </h3>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                    Enter the code from your authenticator app{mfaEmail ? <> for <strong className="text-slate-200">{mfaEmail}</strong></> : ''}.
                  </p>
                </div>

                <label htmlFor="executive-authenticator-code" className="sr-only">Authenticator verification code</label>
                <input
                  id="executive-authenticator-code"
                  type="text"
                  required
                  maxLength="6"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ''))}
                  className="w-full bg-[#090B10] border border-white/[0.14] focus:border-emerald-500/60 py-3.5 text-center text-3xl font-mono font-bold tracking-[0.55em] rounded-xl text-white tabular-nums transition focus:outline-none"
                  placeholder="••••••"
                />
                <div className="flex flex-col-reverse sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={() => { setStep('login'); setMfaCode(''); }}
                    className="aegis-btn-secondary w-full sm:w-1/3 !min-h-[44px]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={loading || mfaCode.length !== 6 || lockoutRemaining > 0}
                    className="aegis-btn-primary w-full sm:w-2/3 !min-h-[44px]"
                  >
                    {loading ? 'Authorizing...' : (lockoutRemaining > 0 ? `Locked (${formatLockoutTimer(lockoutRemaining)})` : 'Authorize Console')}
                  </button>
                </div>
              </form>
            )}
          </div>
          </section>
        </div>
      </main>

      {/* Footer */}
      <footer className="relative z-10 border-t border-white/[0.08] bg-[#090B10] px-6 py-4 text-center text-xs text-slate-500">
        HRTA AEGIS · Restricted Administrative Console
      </footer>
    </div>
  );
}
