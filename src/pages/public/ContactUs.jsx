import React, { useState, useEffect, useRef } from 'react';
import Navbar from '../LandingPage/components/Navbar';
import InstitutionalFooter from '../LandingPage/components/InstitutionalFooter';
import { Send, Headphones, CheckCircle2, AlertCircle, Mail, Clock, ShieldCheck } from 'lucide-react';
import { apiClient, SUPPORT_EMAIL } from '../../lib/api';
import { AegisHairlineGrid } from '../../components/ui/Tactile3D';
import '../../styles/landing.css';

const ContactUs = () => {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const [formData, setFormData] = useState({ name: '', email: '', subject: '', message: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [ticketId, setTicketId] = useState(null);
  const [submitted, setSubmitted] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');
  const turnstileWidgetRef = useRef(null);
  const turnstileContainerRef = useRef(null);
  const siteKey = (import.meta.env.VITE_CLOUDFLARE_TURNSTILE_SITE_KEY || import.meta.env.VITE_TURNSTILE_SITE_KEY || '').trim();

  useEffect(() => {
    if (submitted || !siteKey) return undefined;
    let intervalId = null;
    const renderWidget = () => {
      if (window.turnstile && turnstileContainerRef.current && turnstileWidgetRef.current === null) {
        try {
          turnstileWidgetRef.current = window.turnstile.render(turnstileContainerRef.current, {
            sitekey: siteKey,
            theme: 'dark',
            action: 'public-contact',
            callback: (token) => {
              setTurnstileToken(token);
              setError('');
            },
            'error-callback': () => setTurnstileToken(''),
            'expired-callback': () => setTurnstileToken(''),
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
  }, [submitted, siteKey]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (siteKey && !turnstileToken) {
      setError('Please complete the verification check before submitting.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiClient('/api/contact', {
        method: 'POST',
        body: JSON.stringify({
          ...formData,
          'cf-turnstile-response': turnstileToken,
          turnstileToken,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.error || payload?.message || 'Unable to submit your inquiry right now.');
      }
      setTicketId(payload?.ticketId || null);
      setSubmitted(true);
      setFormData({ name: '', email: '', subject: '', message: '' });
    } catch (err) {
      setError(err.message || 'Network error while submitting your inquiry.');
      if (window.turnstile && turnstileWidgetRef.current !== null) {
        try {
          window.turnstile.reset(turnstileWidgetRef.current);
        } catch (_) {}
      }
      setTurnstileToken('');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div data-aegis-screen="" className="min-h-screen bg-[#080A0F] text-white font-sans flex flex-col relative overflow-x-hidden landing-scroll">
      <div className="aegis-ambient-glow" />
      <Navbar />

      {/* Header */}
      <div className="relative pt-20 pb-12 border-b border-white/10 z-10 overflow-hidden">
        <div className="absolute inset-0 pointer-events-none opacity-40">
          <AegisHairlineGrid className="w-full h-full" />
        </div>
        <div className="aegis-editorial max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-left space-y-4 relative z-10">
          <div className="aegis-kicker">
            <Headphones className="w-4 h-4 text-cyan-400" />
            <span>Support &amp; Helpdesk</span>
          </div>

          <h1 data-aegis-title="" className="aegis-display text-3xl sm:text-5xl font-black text-white tracking-tight uppercase">
            <span className="bg-gradient-to-r from-white via-cyan-100 to-emerald-200 bg-clip-text text-transparent">
              Contact HRTA Support
            </span>
          </h1>

          <p className="text-xs sm:text-sm text-zinc-400 max-w-2xl font-medium leading-relaxed">
            Reach the support desk for candidate account assistance, scorecard inquiries, or institutional onboarding.
          </p>
        </div>
      </div>

      {/* Main Content */}
      <main data-aegis-content="" className="aegis-editorial flex-grow max-w-6xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-14 z-10">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-start">
          {/* Support routes and privacy guidance */}
          <aside aria-label="Support channels" className="md:col-span-5 space-y-6">
            <div className="aurora-border-card-active rounded-3xl p-7 space-y-6">
              <h2 className="text-lg font-black text-white uppercase tracking-wider pb-3 border-b border-white/10">
                Support Channels
              </h2>

              <ol className="space-y-5">
                <li className="flex items-start gap-3">
                <Mail className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-[9px] font-mono text-slate-500">01</div>
                  <div className="text-[10px] font-black text-cyan-300 uppercase tracking-wider">Support Email</div>
                  <div className="text-xs font-bold text-white font-mono break-all">
                    {SUPPORT_EMAIL || 'Submit via Ticket Form →'}
                  </div>
                </div>
                </li>

                <li className="border-t border-white/10 pt-4 flex items-start gap-3">
                <Clock className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-[9px] font-mono text-slate-500">02</div>
                  <div className="text-[10px] font-black text-emerald-300 uppercase tracking-wider">Response Window</div>
                  <div className="text-xs text-zinc-300 leading-relaxed">
                    Inquiries are queued directly for review by the support team, with responses sent to your email address.
                  </div>
                </div>
                </li>

                <li className="border-t border-white/10 pt-4 flex items-start gap-3">
                <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-[9px] font-mono text-slate-500">03</div>
                  <div className="text-[10px] font-black text-blue-300 uppercase tracking-wider">Privacy Notice</div>
                  <div className="text-xs text-zinc-400 leading-relaxed">
                    Do not include passwords or sensitive identity documents in support messages.
                  </div>
                </div>
                </li>
              </ol>
            </div>
          </aside>

          {/* Right Ticket Form */}
          <section aria-labelledby={submitted ? 'contact-submitted-title' : 'contact-form-title'} className="md:col-span-7">
            <div className="aurora-border-card-active rounded-3xl p-8 shadow-[0_8px_32px_rgba(0,0,0,0.6)]">
              {submitted ? (
                <div className="p-8 sm:p-10 space-y-4">
                  <CheckCircle2 aria-hidden="true" className="w-11 h-11 text-emerald-400" />
                  <div className="aegis-kicker">Ticket state · recorded</div>
                  <h3 id="contact-submitted-title" role="status" aria-live="polite" className="text-2xl font-black text-white uppercase tracking-tight">Inquiry Recorded</h3>
                  {ticketId && (
                    <div className="inline-block px-3.5 py-1 rounded-full bg-cyan-500/10 border border-cyan-400/30 text-cyan-300 font-mono text-xs font-semibold">
                      Reference: {String(ticketId).slice(0, 8).toUpperCase()}
                    </div>
                  )}
                  <p className="text-zinc-300 text-xs font-medium leading-relaxed max-w-md">
                    Your inquiry has been logged in our support queue. A response will be sent to your submitted email address.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSubmitted(false);
                      setTicketId(null);
                    }}
                    className="apple-pill-btn-outline cursor-pointer mt-4"
                  >
                    Submit Another Inquiry
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-5">
                  <div className="mb-6 flex items-end justify-between gap-4 border-b border-white/10 pb-4">
                    <div>
                      <div className="aegis-kicker mb-2">Ticket intake · 02</div>
                      <h2 id="contact-form-title" className="text-lg font-black text-white uppercase tracking-wider">
                    Send an Inquiry
                      </h2>
                    </div>
                    <span className="hidden text-[9px] font-mono uppercase tracking-wider text-slate-500 sm:inline">Secure channel</span>
                  </div>

                  {error && (
                    <div role="alert" className="p-3.5 rounded-2xl bg-rose-950/60 border border-rose-500/35 text-rose-200 text-xs flex items-center gap-2.5">
                      <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                      <span>{error}</span>
                    </div>
                  )}

                  <div>
                    <label htmlFor="contact-name" className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-wider mb-2">Your Name</label>
                    <input
                      id="contact-name"
                      type="text"
                      required
                      maxLength={120}
                      placeholder="Candidate or Official Name"
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      className="aegis-input"
                    />
                  </div>

                  <div>
                    <label htmlFor="contact-email" className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-wider mb-2">Your Email</label>
                    <input
                      id="contact-email"
                      type="email"
                      required
                      maxLength={160}
                      placeholder="e.g. candidate@example.com"
                      value={formData.email}
                      onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                      className="aegis-input"
                    />
                  </div>

                  <div>
                    <label htmlFor="contact-subject" className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-wider mb-2">Subject</label>
                    <input
                      id="contact-subject"
                      type="text"
                      required
                      maxLength={180}
                      placeholder="e.g. Scorecard Inquiry / Account Assistance"
                      value={formData.subject}
                      onChange={(e) => setFormData({ ...formData, subject: e.target.value })}
                      className="aegis-input"
                    />
                  </div>

                  <div>
                    <label htmlFor="contact-message" className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-wider mb-2">Message</label>
                    <textarea
                      id="contact-message"
                      rows="4"
                      required
                      maxLength={4000}
                      placeholder="Describe your inquiry..."
                      value={formData.message}
                      onChange={(e) => setFormData({ ...formData, message: e.target.value })}
                      className="aegis-input resize-none"
                    />
                  </div>

                  {siteKey && (
                    <div className="flex justify-center pt-1">
                      <div ref={turnstileContainerRef} className="min-h-[65px]" />
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="min-h-[48px] w-full inline-flex items-center justify-center gap-2 border border-cyan-200/55 bg-gradient-to-r from-cyan-200 via-cyan-300 to-emerald-200 px-5 py-3 text-sm font-bold tracking-wide text-slate-950 shadow-[0_0_26px_rgba(0,207,255,0.16)] transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-200 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Send className="w-4 h-4 mr-2" />
                    <span>{loading ? 'Submitting Inquiry…' : 'Submit Ticket'}</span>
                  </button>
                </form>
              )}
            </div>
          </section>
        </div>
      </main>

      <InstitutionalFooter />
    </div>
  );
};

export default ContactUs;
