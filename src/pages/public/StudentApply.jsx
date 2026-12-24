import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import Navbar from '../LandingPage/components/Navbar';
import { apiClient } from '../../lib/api';
import { 
  Sparkles, 
  ShieldCheck, 
  Send, 
  CheckCircle2, 
  AlertCircle, 
  Copy, 
  ArrowRight, 
  ArrowLeft,
  User, 
  Mail, 
  Phone, 
  Calendar, 
  BookOpen, 
  Home, 
  Lock,
  RefreshCw
} from 'lucide-react';
import '../../styles/landing.css';
import InstitutionalFooter from '../LandingPage/components/InstitutionalFooter';

export default function StudentApply() {
  const navigate = useNavigate();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  // Multi-step state: 'form' | 'otp' | 'success'
  const [step, setStep] = useState('form');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [maskedEmail, setMaskedEmail] = useState('');
  const [applicationNo, setApplicationNo] = useState('');
  const [copied, setCopied] = useState(false);

  // Form Fields
  const initialGrant = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('grant') === '1';
  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    phone: '',
    dateOfBirth: '',
    fatherName: '',
    address: '',
    targetExam: 'Universal Standard Assessment',
    batchPreference: 'General Standard Batch',
    grantWaiverRequested: initialGrant
  });

  // OTP State
  const [otp, setOtp] = useState('');
  const [resendCountdown, setResendCountdown] = useState(120);
  const [canResend, setCanResend] = useState(false);

  // Turnstile token
  const [turnstileToken, setTurnstileToken] = useState('');
  const turnstileWidgetRef = useRef(null);
  const turnstileContainerRef = useRef(null);
  const siteKey = (import.meta.env.VITE_CLOUDFLARE_TURNSTILE_SITE_KEY || import.meta.env.VITE_TURNSTILE_SITE_KEY || '').trim();

  // Render Cloudflare Turnstile on Step 1 (initial submit) and Step 2 (only when resend becomes available)
  useEffect(() => {
    const shouldRenderTurnstile = step === 'form' || (step === 'otp' && canResend);
    if (!shouldRenderTurnstile) {
      setTurnstileToken('');
      return;
    }

    let intervalId = null;
    const renderWidget = () => {
      if (!siteKey) return;
      if (window.turnstile && turnstileContainerRef.current && turnstileWidgetRef.current === null) {
        try {
          turnstileWidgetRef.current = window.turnstile.render(turnstileContainerRef.current, {
            sitekey: siteKey,
            theme: 'dark',
            action: step === 'otp' ? 'student-application-resend' : 'student-application',
            callback: (token) => {
              setTurnstileToken(token);
              setError('');
            },
            'error-callback': () => {
              setTurnstileToken('');
              setError('Security check failed. Please refresh the page and try again.');
            },
            'expired-callback': () => {
              setTurnstileToken('');
            }
          });
        } catch (_) {}
      }
    };

    renderWidget();
    intervalId = setInterval(() => {
      if (turnstileWidgetRef.current === null) renderWidget();
      else clearInterval(intervalId);
    }, 500);

    return () => {
      if (intervalId) clearInterval(intervalId);
      if (turnstileWidgetRef.current !== null && window.turnstile) {
        try {
          window.turnstile.remove(turnstileWidgetRef.current);
          turnstileWidgetRef.current = null;
        } catch (_) {}
      }
    };
  }, [step, canResend, siteKey]);

  // Resend Timer Countdown
  useEffect(() => {
    let timer = null;
    if (step === 'otp' && resendCountdown > 0) {
      timer = setInterval(() => {
        setResendCountdown((prev) => {
          if (prev <= 1) {
            setCanResend(true);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [step, resendCountdown]);

  // Auto-format Date of Birth to DD-MM-YYYY
  const handleDobChange = (e) => {
    let val = e.target.value.replace(/\D/g, '');
    if (val.length > 2 && val.length <= 4) {
      val = val.slice(0, 2) + '-' + val.slice(2);
    } else if (val.length > 4) {
      val = val.slice(0, 2) + '-' + val.slice(2, 4) + '-' + val.slice(4, 8);
    }
    setFormData((prev) => ({ ...prev, dateOfBirth: val }));
  };

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    if (name === 'phone') {
      const digitsOnly = value.replace(/\D/g, '').slice(0, 10);
      setFormData((prev) => ({ ...prev, phone: digitsOnly }));
      return;
    }
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleChange = handleInputChange;

  // Step 1: Submit Application Form & Request OTP
  const handleApplySubmit = async (e) => {
    e.preventDefault();
    setError('');

    // Input Validation
    if (!formData.fullName.trim()) {
      setError('Please enter your full legal name.');
      return;
    }
    if (!/^\d{10}$/.test(formData.phone.trim())) {
      setError('Please enter a valid 10-digit mobile number.');
      return;
    }
    if (!formData.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!/^\d{2}-\d{2}-\d{4}$/.test(formData.dateOfBirth)) {
      setError('Date of birth must be in DD-MM-YYYY format (e.g. 15-08-2005).');
      return;
    }
    if (siteKey && !turnstileToken) {
      setError('Please complete the security verification check before submitting.');
      return;
    }

    setLoading(true);
    try {
      const response = await apiClient('/api/apply-student', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-HRTA-CSRF': '1',
          ...(turnstileToken ? { 'X-Turnstile-Token': turnstileToken } : {})
        },
        body: JSON.stringify({
          ...formData,
          'cf-turnstile-response': turnstileToken,
          turnstileToken
        })
      });

      let data = {};
      try {
        data = await response.json();
      } catch (_) {
        data = {};
      }

      if (response.status === 429) {
        throw new Error('Application rate limit reached. Please wait a moment before trying again.');
      }

      if (!response.ok) {
        throw new Error(data.error || `Failed to submit application (HTTP ${response.status}). Please try again.`);
      }

      setMaskedEmail(data.maskedEmail || 'your registered email');
      setTurnstileToken('');
      setStep('otp');
      setResendCountdown(120);
      setCanResend(false);
      setOtp('');
    } catch (err) {
      setError(err.message || 'Network error occurred while submitting.');
      setTurnstileToken('');
      if (window.turnstile && turnstileWidgetRef.current !== null) {
        try { window.turnstile.reset(turnstileWidgetRef.current); } catch (_) {}
      }
    } finally {
      setLoading(false);
    }
  };

  const handleFormSubmit = handleApplySubmit;

  // Step 2: Verify OTP & Finalize Application
  const handleOtpVerify = async (e) => {
    e.preventDefault();
    setError('');

    if (!otp.trim() || otp.trim().length !== 6) {
      setError('Please enter the verification code sent to your email.');
      return;
    }

    setLoading(true);
    try {
      const response = await apiClient('/api/apply-student/verify-otp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-HRTA-CSRF': '1',
          ...(turnstileToken ? { 'X-Turnstile-Token': turnstileToken } : {})
        },
        body: JSON.stringify({
          email: formData.email.trim(),
          otp: otp.trim()
        })
      });

      let data = {};
      try {
        data = await response.json();
      } catch (_) {
        data = {};
      }

      if (response.status === 429) {
        throw new Error('Verification attempts exceeded. Please wait 10 minutes or request a new code.');
      }

      if (!response.ok || !data.applicationNo) {
        throw new Error(data.error || `Invalid or expired verification code (HTTP ${response.status}).`);
      }

      setApplicationNo(data.applicationNo);
      setStep('success');
    } catch (err) {
      setError(err.message || 'Failed to verify code.');
    } finally {
      setLoading(false);
    }
  };

  // Resend OTP
  const handleResendOtp = async () => {
    if (!canResend || loading) return;
    if (siteKey && !turnstileToken) {
      setError('Please complete the security check below before requesting a new code.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const response = await apiClient('/api/apply-student', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-HRTA-CSRF': '1',
          ...(turnstileToken ? { 'X-Turnstile-Token': turnstileToken } : {})
        },
        body: JSON.stringify({
          ...formData,
          'cf-turnstile-response': turnstileToken,
          turnstileToken
        })
      });

      let data = {};
      try {
        data = await response.json();
      } catch (_) {
        data = {};
      }

      if (!response.ok) throw new Error(data.error || 'Failed to resend code.');
      if (data.maskedEmail) setMaskedEmail(data.maskedEmail);
      setTurnstileToken('');
      setResendCountdown(120);
      setCanResend(false);
      setOtp('');
    } catch (err) {
      setError(err.message || 'Failed to resend verification code.');
      setTurnstileToken('');
      if (window.turnstile && turnstileWidgetRef.current !== null) {
        try { window.turnstile.reset(turnstileWidgetRef.current); } catch (_) {}
      }
    } finally {
      setLoading(false);
    }
  };

  const copyReferenceId = () => {
    if (!applicationNo) return;
    navigator.clipboard.writeText(applicationNo).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }).catch(() => {});
  };

  return (
    <div data-aegis-screen="" className="min-h-screen bg-[#080A0F] text-white font-sans flex flex-col relative overflow-x-hidden landing-scroll selection:bg-cyan-300 selection:text-[#080A0F]">
      <div className="aegis-ambient-glow" />
      <Navbar />

      {/* Header */}
      <div className="relative pt-20 pb-12 border-b border-white/[0.08] overflow-hidden">
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse 65% 60% at 45% 0%, rgba(37,99,235,0.24) 0%, rgba(6,182,212,0.18) 45%, rgba(16,185,129,0.12) 72%, transparent 100%)',
          }}
        />
        <div className="aegis-editorial max-w-3xl mx-auto px-4 text-left space-y-4 relative z-10">
          <div className="aegis-kicker">
            <Sparkles className="w-4 h-4 text-cyan-400" />
            <span className="tracking-wide">Official Candidate Enrollment</span>
          </div>

          <h1 data-aegis-title="" className="text-3xl sm:text-5xl font-black text-white tracking-tight">
            Student Registration Portal
          </h1>

          <p className="text-xs sm:text-sm text-zinc-400 max-w-xl leading-relaxed">
            Submit your verified academic details to register with the HRTA AEGIS. Permanent credentials are dispatched upon administrative review.
          </p>

          {/* Progress Indicators */}
          <ol aria-label="Candidate enrollment progress" className="flex flex-wrap items-center justify-start gap-x-3 gap-y-1 pt-4 border-t border-white/10 max-w-3xl mx-auto px-4">
            <li aria-current={step === 'form' ? 'step' : undefined} className={`flex items-center gap-2 px-1 py-2 border-b-2 text-xs font-semibold transition-all ${step === 'form' ? 'border-cyan-300 text-white font-bold' : 'border-transparent text-zinc-500'}`}>
              <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold ${step === 'form' ? 'bg-black text-white' : 'bg-zinc-800 text-zinc-400'}`}>1</span>
              <span>Details</span>
            </li>
            <li aria-hidden="true" className="text-zinc-600">→</li>
            <li aria-current={step === 'otp' ? 'step' : undefined} className={`flex items-center gap-2 px-1 py-2 border-b-2 text-xs font-semibold transition-all ${step === 'otp' ? 'border-cyan-300 text-white font-bold' : 'border-transparent text-zinc-500'}`}>
              <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold ${step === 'otp' ? 'bg-black text-white' : 'bg-zinc-800 text-zinc-400'}`}>2</span>
              <span>Verify Email</span>
            </li>
            <li aria-hidden="true" className="text-zinc-600">→</li>
            <li aria-current={step === 'success' ? 'step' : undefined} className={`flex items-center gap-2 px-1 py-2 border-b-2 text-xs font-semibold transition-all ${step === 'success' ? 'border-emerald-300 text-emerald-100 font-bold' : 'border-transparent text-zinc-500'}`}>
              <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold ${step === 'success' ? 'bg-black text-emerald-400' : 'bg-zinc-800 text-zinc-400'}`}>3</span>
              <span>Reference ID</span>
            </li>
          </ol>
        </div>
      </div>

      {/* Main Form Container */}
      <main data-aegis-content="" className="aegis-editorial flex-grow max-w-2xl mx-auto w-full px-4 sm:px-6 py-12 z-10">
        
        {/* Error Notification Alert */}
        {error && (
          <div className="mb-6 p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs font-semibold flex items-start gap-3 backdrop-blur-xl animate-in fade-in">
            <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div className="flex-1">{error}</div>
          </div>
        )}

        {/* STEP 1: Candidate Application Form */}
        {step === 'form' && (
          <div className="aurora-border-card p-8 sm:p-10 shadow-2xl space-y-6">
            <div className="border-b border-white/[0.08] pb-4">
              <h2 className="text-lg font-black text-white tracking-wide">Candidate Information</h2>
              <p className="text-xs text-zinc-400 mt-0.5">Please provide accurate personal details matching your official school or government ID.</p>
            </div>

            <form onSubmit={handleFormSubmit} className="space-y-4">
              {/* Full Name */}
              <div>
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Full Legal Name *</span>
                </label>
                <input
                  type="text"
                  name="fullName"
                  value={formData.fullName}
                  onChange={handleChange}
                  placeholder="e.g. Rahul Sharma"
                  required
                  className="w-full px-4 py-3 rounded-xl bg-[#0c0d12] border border-white/10 text-white placeholder-zinc-500 text-xs focus:outline-none focus:border-cyan-400 focus:bg-white/[0.06] transition-all"
                />
              </div>

              {/* Email & Phone */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-zinc-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Email Address *</span>
                  </label>
                  <input
                    type="email"
                    name="email"
                    value={formData.email}
                    onChange={handleChange}
                    placeholder="student@example.com"
                    required
                    className="w-full px-4 py-3 rounded-xl bg-[#0c0d12] border border-white/10 text-white placeholder-zinc-500 text-xs focus:outline-none focus:border-cyan-400 focus:bg-white/[0.06] transition-all"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Mobile Number *</span>
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    name="phone"
                    value={formData.phone}
                    onChange={handleChange}
                    placeholder="10-digit number"
                    maxLength={10}
                    required
                    className="w-full px-4 py-3 rounded-xl bg-[#0c0d12] border border-white/10 text-white placeholder-zinc-500 text-xs focus:outline-none focus:border-cyan-400 focus:bg-white/[0.06] transition-all"
                  />
                </div>
              </div>

              {/* Date of Birth & Father Name */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-zinc-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Date of Birth (DD-MM-YYYY) *</span>
                  </label>
                  <input
                    type="text"
                    name="dateOfBirth"
                    value={formData.dateOfBirth}
                    onChange={handleDobChange}
                    placeholder="DD-MM-YYYY"
                    maxLength={10}
                    required
                    className="w-full px-4 py-3 rounded-xl bg-[#0c0d12] border border-white/10 text-white placeholder-zinc-500 text-xs font-mono focus:outline-none focus:border-cyan-400 focus:bg-white/[0.06] transition-all"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Father / Guardian Name</span>
                  </label>
                  <input
                    type="text"
                    name="fatherName"
                    value={formData.fatherName}
                    onChange={handleChange}
                    placeholder="Guardian's full name"
                    className="w-full px-4 py-3 rounded-xl bg-[#0c0d12] border border-white/10 text-white placeholder-zinc-500 text-xs focus:outline-none focus:border-cyan-400 focus:bg-white/[0.06] transition-all"
                  />
                </div>
              </div>

              {/* Address / City */}
              <div>
                <label className="block text-xs font-bold text-zinc-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                  <Home className="w-3.5 h-3.5 text-cyan-400" />
                  <span>City / State of Residence</span>
                </label>
                <input
                  type="text"
                  name="address"
                  value={formData.address}
                  onChange={handleChange}
                  placeholder="e.g. New Delhi, Delhi"
                  className="w-full px-4 py-3 rounded-xl bg-[#0c0d12] border border-white/10 text-white placeholder-zinc-500 text-xs focus:outline-none focus:border-cyan-400 focus:bg-white/[0.06] transition-all"
                />
              </div>

              {/* Target Exam & Batch Preference */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-zinc-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Target Examination</span>
                  </label>
                  <select
                    name="targetExam"
                    value={formData.targetExam}
                    onChange={handleChange}
                    className="w-full px-4 py-3 rounded-xl bg-[#0c0d12] border border-white/10 text-white text-xs focus:outline-none focus:border-cyan-400 focus:bg-white/[0.06] transition-all"
                  >
                    <option value="Universal Standard Assessment">Universal Standard Assessment (General / All Disciplines)</option>
                    <option value="Engineering & STEM">Engineering &amp; STEM (Engineering / Technical / GATE)</option>
                    <option value="Medical & Health Sciences">Medical &amp; Health Sciences (Medical / Nursing / Allied)</option>
                    <option value="University & College Finals">University &amp; College Semester Examinations</option>
                    <option value="Civil Services & Recruitment">Civil Services, Public Service &amp; Recruitment Exams</option>
                    <option value="Corporate & Coding Assessments">Corporate, Software &amp; Professional Certifications</option>
                    <option value="School & Higher Secondary">High School, K-12 &amp; Foundation Board Tests</option>
                    <option value="Institutional Custom Exam">Custom Institutional / Organization Examination</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Batch Preference</span>
                  </label>
                  <select
                    name="batchPreference"
                    value={formData.batchPreference}
                    onChange={handleChange}
                    className="w-full px-4 py-3 rounded-xl bg-[#0c0d12] border border-white/10 text-white text-xs focus:outline-none focus:border-cyan-400 focus:bg-white/[0.06] transition-all"
                  >
                    <option value="General Standard Batch">General Standard Batch</option>
                    <option value="Morning Advanced Batch">Morning Advanced Batch</option>
                    <option value="Weekend Intensive Batch">Weekend Intensive Batch</option>
                    <option value="Self-Study Assessment Batch">Self-Study Assessment Batch</option>
                  </select>
                </div>
              </div>

              {/* Optional Institutional Grant Waiver Request (3D Switch) */}
              <label className="flex items-center justify-between gap-4 p-4 rounded-2xl bg-[#0b101b]/90 border border-cyan-400/20 hover:border-cyan-400/45 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] cursor-pointer transition-all">
                <div className="space-y-0.5">
                  <div className="text-xs font-bold text-white flex items-center gap-2">
                    <span>Request Fee Waiver / Scholarship Grant</span>
                    <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 uppercase">
                      Optional
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400">
                    Request consideration for a 100% institutional fee waiver during admissions review.
                  </p>
                </div>
                <div className="relative inline-flex items-center shrink-0">
                  <input
                    type="checkbox"
                    checked={Boolean(formData.grantWaiverRequested)}
                    onChange={(e) => setFormData((prev) => ({ ...prev, grantWaiverRequested: e.target.checked }))}
                    className="sr-only peer"
                  />
                  <div className="w-12 h-6 bg-[#090D16] border border-white/15 aegis-toggle-3d rounded-full peer peer-checked:after:translate-x-6 after:content-[''] after:absolute after:top-[3px] after:left-[3px] after:bg-gradient-to-b after:from-white after:to-slate-300 after:rounded-full after:h-[18px] after:w-[18px] after:transition-all after:shadow-[0_2px_6px_rgba(0,0,0,0.7)] peer-checked:bg-gradient-to-r peer-checked:from-cyan-500 peer-checked:to-emerald-500 peer-checked:border-emerald-300/60" />
                </div>
              </label>

              {/* Turnstile Security Challenge */}
              <div className="flex flex-col items-center justify-center pt-2">
                <div ref={turnstileContainerRef} className="my-2 min-h-[65px]" />
              </div>

              {/* Submit CTA */}
              <button
                type="submit"
                disabled={loading}
                className="min-h-[50px] w-full inline-flex items-center justify-center gap-3 border border-cyan-200/55 bg-gradient-to-r from-cyan-200 via-cyan-300 to-emerald-200 px-5 py-3 text-sm font-bold tracking-wide text-slate-950 shadow-[0_0_28px_rgba(0,207,255,0.16)] transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-200 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin text-black" />
                    <span>Processing Application...</span>
                  </>
                ) : (
                  <>
                    <span>Proceed to Email Verification</span>
                    <ArrowRight className="w-4 h-4 text-black" />
                  </>
                )}
              </button>
            </form>
          </div>
        )}

        {/* STEP 2: Email OTP Verification */}
        {step === 'otp' && (
          <div className="aurora-border-card-active p-8 sm:p-10 shadow-2xl space-y-6 text-center">
            <span className="block mx-auto h-[2px] w-12 rounded-full bg-gradient-to-r from-blue-500 via-cyan-400 to-emerald-400" />

            <div className="space-y-1">
              <h2 className="text-xl font-black text-white tracking-wide">Verify Email Address</h2>
              <p className="text-xs text-zinc-300">
                A verification code has been sent to:
              </p>
              <div className="font-mono text-cyan-300 font-bold text-sm pt-1">{maskedEmail}</div>
              <p className="text-[11px] text-amber-400 font-medium">Enter the code shortly after receipt to complete enrollment.</p>
            </div>

            <form onSubmit={handleOtpVerify} className="space-y-6 max-w-sm mx-auto">
              <div>
                <label htmlFor="enrollment-email-otp" className="sr-only">Six-digit email verification code</label>
                <input
                  id="enrollment-email-otp"
                  type="text"
                  maxLength={6}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="• • • • • •"
                  autoFocus
                  required
                  className="w-full text-center tracking-[12px] text-2xl font-mono py-3.5 rounded-xl bg-[#0c0d12] border border-white/10 focus:border-cyan-400 text-cyan-300 placeholder-zinc-700 focus:outline-none transition-colors"
                />
              </div>

              {canResend && siteKey && (
                <div className="flex flex-col items-center justify-center pt-1">
                  <div ref={turnstileContainerRef} className="my-1 min-h-[65px]" />
                </div>
              )}

              <div className="flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => setStep('form')}
                  className="text-zinc-400 hover:text-white flex items-center gap-1 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Edit Details</span>
                </button>

                <button
                  type="button"
                  onClick={handleResendOtp}
                  disabled={!canResend || loading || (Boolean(siteKey) && !turnstileToken)}
                  className={`font-semibold ${canResend && (!siteKey || turnstileToken) ? 'text-cyan-400 hover:underline cursor-pointer' : 'text-zinc-500'}`}
                >
                  {canResend ? 'Resend Code' : `Resend in ${resendCountdown}s`}
                </button>
              </div>

              <button
                type="submit"
                disabled={loading || otp.length !== 6}
                className="min-h-[50px] w-full inline-flex items-center justify-center gap-3 border border-cyan-200/55 bg-gradient-to-r from-cyan-200 via-cyan-300 to-emerald-200 px-5 py-3 text-sm font-bold tracking-wide text-slate-950 shadow-[0_0_28px_rgba(0,207,255,0.16)] transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-200 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin text-black" />
                    <span>Verifying Code...</span>
                  </>
                ) : (
                  <>
                    <span>Confirm &amp; Submit Application</span>
                    <CheckCircle2 className="w-4 h-4 text-black" />
                  </>
                )}
              </button>
            </form>
          </div>
        )}

        {/* STEP 3: Submission Success & Reference ID */}
        {step === 'success' && (
          <div className="aurora-border-card-active p-8 sm:p-10 shadow-2xl space-y-8 text-center animate-in zoom-in-95">
            <div className="w-20 h-20 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mx-auto text-emerald-400 shadow-lg shadow-emerald-500/10">
              <CheckCircle2 className="w-10 h-10" />
            </div>

            <div className="space-y-2">
              <span className="text-[10px] font-bold uppercase tracking-widest text-emerald-400 bg-emerald-500/10 px-3 py-1 rounded-full border border-emerald-400/30">
                Application Registered Successfully
              </span>
              <h2 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
                Welcome, {formData.fullName}
              </h2>
              <p className="text-xs text-zinc-300 max-w-md mx-auto">
                Your application has been received and logged into the HRTA central admissions registry.
              </p>
            </div>

            {/* Application Reference ID Box */}
            <div className="p-6 rounded-2xl bg-black/60 border border-white/[0.08] space-y-3">
              <div className="text-[11px] font-bold text-zinc-400 uppercase tracking-widest">
                Public Application Reference Number
              </div>
              <div className="font-mono text-2xl sm:text-3xl font-black text-cyan-300 tracking-wider">
                {applicationNo}
              </div>
              <button
                type="button"
                onClick={copyReferenceId}
                className="apple-pill-btn-outline !py-1.5 !px-4 text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copied ? 'Copied to Clipboard!' : 'Copy Reference Number'}</span>
              </button>
            </div>

            {/* Next Steps Card */}
            <div className="text-left p-6 rounded-2xl bg-[#0c0d12] border border-white/10 space-y-3 text-xs text-zinc-300">
              <div className="font-bold text-white uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-cyan-400" />
                <span>What Happens Next?</span>
              </div>
              <ol className="list-decimal pl-5 space-y-1.5 text-zinc-300">
                <li>Our admissions council verifies your academic application.</li>
                <li>Upon approval, your official <strong>HRTA Candidate ID</strong> is issued and sent to your registered email.</li>
                <li>Use your issued credentials to sign in at the Candidate Portal once approved.</li>
              </ol>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <button
                type="button"
                onClick={() => navigate('/')}
                className="apple-pill-btn-outline flex-1 !py-3 text-xs uppercase tracking-wider cursor-pointer"
              >
                Return to Home
              </button>
              <button
                type="button"
                onClick={() => navigate('/login')}
                className="apple-pill-btn flex-1 !py-3 text-xs uppercase tracking-wider cursor-pointer"
              >
                Proceed to Student Login
              </button>
            </div>
          </div>
        )}

      </main>

      {/* Institutional Public Footer */}
      <InstitutionalFooter />
    </div>
  );
}
