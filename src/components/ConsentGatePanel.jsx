import React, { useEffect, useState } from 'react';
import { ShieldCheck, Lock, AlertCircle, CheckCircle2, RefreshCw } from 'lucide-react';
import { apiClient } from '../lib/api';

const GUARDIAN_METHODS = [
  { value: 'parent_email', label: 'Parent / Guardian Email Verification' },
  { value: 'parent_phone', label: 'Parent / Guardian Phone OTP / Confirmation' },
  { value: 'institutional_guardian_attestation', label: 'Institutional Minor-Consent Attestation' },
  { value: 'signed_declaration', label: 'Signed Physical / School Guardian Declaration' }
];

export default function ConsentGatePanel({
  examId = null,
  onConsentGranted = null,
  onConsentStatusChange = null,
  title = 'Privacy & Live Proctoring Notice (Affirmative Consent Required)'
}) {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [status, setStatus] = useState(null);
  const [selectedPurposes, setSelectedPurposes] = useState({});
  const [isMinorChecked, setIsMinorChecked] = useState(false);
  const [guardian, setGuardian] = useState({
    guardianName: '',
    guardianContact: '',
    verificationMethod: 'institutional_guardian_attestation',
    referenceToken: '',
    confirmed: false
  });

  const loadNoticeAndStatus = async () => {
    setLoading(true);
    setError('');
    try {
      const qs = examId ? `?examId=${encodeURIComponent(examId)}` : '';
      const res = await apiClient(`/api/consent/notice${qs}`);
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload?.notice) {
        throw new Error(payload?.error || `Unable to load privacy notice (HTTP ${res.status}).`);
      }
      setNotice(payload.notice);
      setStatus(payload.status || null);
      onConsentStatusChange?.(payload.status || null, payload.notice);

      if (payload.status?.requiresGuardianAttestation) {
        setIsMinorChecked(true);
      }

      if (payload.status?.hasConsent) {
        onConsentGranted?.(payload);
      } else {
        // Explicit affirmative opt-in: always start all purposes unchecked
        setSelectedPurposes({});
      }
    } catch (err) {
      setError(err?.message || 'Unable to verify privacy consent notice with server.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadNoticeAndStatus();
  }, [examId]);

  const togglePurpose = (key) => {
    setSelectedPurposes((prev) => ({
      ...prev,
      [key]: !prev[key]
    }));
  };

  const requiresMinorSection = Boolean(status?.requiresGuardianAttestation || isMinorChecked);
  const allRequiredChecked = Boolean(
    notice?.purposes?.every((p) => !p.required || selectedPurposes[p.key] === true)
  );
  const guardianReady = !requiresMinorSection || (
    guardian.guardianName.trim().length >= 2 &&
    guardian.guardianContact.trim().length >= 5 &&
    guardian.referenceToken.trim().length >= 4 &&
    guardian.confirmed === true
  );

  const handleSubmitConsent = async (e) => {
    e?.preventDefault?.();
    if (!notice || !allRequiredChecked || !guardianReady) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await apiClient('/api/consent/record', {
        method: 'POST',
        body: JSON.stringify({
          examId: examId || null,
          noticeVersion: notice.noticeVersion,
          purposes: selectedPurposes,
          isMinor: requiresMinorSection,
          guardianAttestation: requiresMinorSection ? guardian : null
        })
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.error || `Failed to record consent (HTTP ${res.status}).`);
      }
      const nextStatus = {
        ...(status || {}),
        hasConsent: true,
        action: 'GRANTED',
        recordedAt: payload?.consent?.recorded_at || new Date().toISOString()
      };
      setStatus(nextStatus);
      onConsentStatusChange?.(nextStatus, notice);
      onConsentGranted?.(payload);
    } catch (err) {
      setError(err?.message || 'Failed to record affirmative privacy consent.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-[#090D16] border border-white/[0.12] rounded-2xl p-6 text-xs text-slate-300 flex items-center gap-3">
        <RefreshCw className="w-4 h-4 animate-spin text-cyan-400 shrink-0" />
        <span>Loading standalone privacy notice &amp; consent ledger status...</span>
      </div>
    );
  }

  if (status?.hasConsent) {
    return (
      <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4 flex items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5 text-emerald-300">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <div>
            <span className="font-bold">Privacy &amp; Proctoring Consent Recorded</span>
            <span className="text-emerald-200/80 ml-2 font-mono text-[11px]">
              ({notice?.noticeVersion})
            </span>
          </div>
        </div>
        <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-300 bg-emerald-500/15 px-2.5 py-1 rounded-full">
          ACTIVE
        </span>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmitConsent}
      className="bg-[#090D16] border border-cyan-500/30 rounded-2xl p-5 sm:p-6 space-y-4 text-xs text-slate-300"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.08] pb-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-cyan-300 font-bold uppercase tracking-wider text-xs">
            <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0" />
            <span>{title}</span>
          </div>
          {notice?.organizationName && (
            <p className="text-[11px] text-slate-400">
              Data Fiduciary / Controller: <strong className="text-slate-200">{notice.organizationName}</strong>
            </p>
          )}
        </div>
        {notice?.noticeVersion && (
          <span className="text-[10px] font-mono bg-white/[0.05] border border-white/10 px-2.5 py-1 rounded-full text-cyan-300">
            Notice {notice.noticeVersion}
          </span>
        )}
      </div>

      {error && (
        <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-300 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="flex-1">
            <span>{error}</span>
            {!notice && (
              <button
                type="button"
                onClick={loadNoticeAndStatus}
                className="ml-2 underline text-white font-semibold cursor-pointer"
              >
                Retry
              </button>
            )}
          </div>
        </div>
      )}

      {notice && (
        <>
          <div className="bg-black/50 border border-white/[0.08] rounded-xl p-3.5 space-y-1.5 text-[11px] text-slate-300 leading-relaxed">
            <p>{notice.streamingDisclosure}</p>
            <p className="text-slate-400">
              {notice.withdrawalInstruction} Grievance / Erasure Contact:{' '}
              <span className="font-mono text-cyan-300">{notice.grievanceEmail}</span>
            </p>
          </div>

          <div className="space-y-2.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-200">
              Itemized Purposes (Please check each item to grant affirmative consent)
            </p>
            {(notice.purposes || []).map((purpose) => (
              <label
                key={purpose.key}
                className="flex items-start gap-3 p-3 rounded-xl bg-white/[0.02] hover:bg-white/[0.04] border border-white/[0.08] cursor-pointer transition select-none"
              >
                <input
                  type="checkbox"
                  checked={selectedPurposes[purpose.key] === true}
                  onChange={() => togglePurpose(purpose.key)}
                  className="mt-0.5 h-4 w-4 rounded accent-cyan-400 shrink-0 cursor-pointer"
                />
                <div className="space-y-0.5">
                  <div className="font-semibold text-white">
                    {purpose.title}{' '}
                    {purpose.required && (
                      <span className="text-[10px] font-mono text-cyan-300">(Required)</span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">{purpose.description}</p>
                </div>
              </label>
            ))}
          </div>

          {/* Minor / Under-18 Guardian Attestation */}
          <div className="border-t border-white/[0.08] pt-3 space-y-3">
            <label className="flex items-center gap-2.5 text-[11px] text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={requiresMinorSection}
                disabled={Boolean(status?.requiresGuardianAttestation)}
                onChange={(e) => setIsMinorChecked(e.target.checked)}
                className="h-4 w-4 rounded accent-amber-400 shrink-0 cursor-pointer"
              />
              <span>
                Candidate is under 18 years of age (requires verifiable parent/guardian or institutional attestation)
              </span>
            </label>

            {requiresMinorSection && (
              <div className="p-4 rounded-xl bg-amber-500/5 border border-amber-500/25 space-y-3">
                <div className="flex items-center gap-2 text-amber-300 font-bold text-[11px] uppercase tracking-wider">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Verifiable Parent / Guardian Attestation (Under-18)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] text-slate-400 uppercase mb-1">
                      Parent / Guardian Full Name
                    </label>
                    <input
                      type="text"
                      value={guardian.guardianName}
                      onChange={(e) => setGuardian({ ...guardian, guardianName: e.target.value })}
                      placeholder="Full legal name"
                      className="w-full bg-black border border-white/15 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 uppercase mb-1">
                      Guardian Email or Phone
                    </label>
                    <input
                      type="text"
                      value={guardian.guardianContact}
                      onChange={(e) => setGuardian({ ...guardian, guardianContact: e.target.value })}
                      placeholder="guardian@example.com or +91..."
                      className="w-full bg-black border border-white/15 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 uppercase mb-1">
                      Verification Method
                    </label>
                    <select
                      value={guardian.verificationMethod}
                      onChange={(e) => setGuardian({ ...guardian, verificationMethod: e.target.value })}
                      className="w-full bg-black border border-white/15 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
                    >
                      {GUARDIAN_METHODS.map((m) => (
                        <option key={m.value} value={m.value} className="bg-[#090D16]">
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 uppercase mb-1">
                      Guardian Verification / Slip Reference ID
                    </label>
                    <input
                      type="text"
                      value={guardian.referenceToken}
                      onChange={(e) => setGuardian({ ...guardian, referenceToken: e.target.value })}
                      placeholder="Approval code / parent ref (min 4 chars)"
                      className="w-full bg-black border border-white/15 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
                    />
                  </div>
                </div>
                <label className="flex items-start gap-2.5 text-[11px] text-amber-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={guardian.confirmed}
                    onChange={(e) => setGuardian({ ...guardian, confirmed: e.target.checked })}
                    className="mt-0.5 h-4 w-4 rounded accent-amber-400 shrink-0 cursor-pointer"
                  />
                  <span>
                    I attest that verifiable parental/guardian consent has been authorized for this under-18 candidate to undergo live assessment proctoring and identity verification.
                  </span>
                </label>
              </div>
            )}
          </div>

          <div className="pt-1 flex justify-end">
            <button
              type="submit"
              disabled={submitting || !allRequiredChecked || !guardianReady}
              className="min-h-[44px] px-5 py-2.5 rounded-full bg-white hover:bg-neutral-200 disabled:opacity-40 disabled:cursor-not-allowed text-black font-bold text-xs uppercase tracking-wider inline-flex items-center gap-2 transition cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>{submitting ? 'Recording Consent...' : 'Grant Affirmative Consent & Continue'}</span>
            </button>
          </div>
        </>
      )}
    </form>
  );
}
