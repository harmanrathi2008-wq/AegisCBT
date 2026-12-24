import { useState, useEffect } from 'react'
import { apiClient } from '@/lib/api'
import { clearInMemoryAuthTokens } from '@/lib/authToken'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { User, LogOut, Save, Award, ArrowLeft, ShieldCheck, AlertTriangle } from 'lucide-react'
import ConsentGatePanel from '@/components/ConsentGatePanel'

export default function StudentProfile() {
  const navigate = useNavigate()
  const [student, setStudent] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [consentInfo, setConsentInfo] = useState(null)
  const [withdrawingConsent, setWithdrawingConsent] = useState(false)
  const [showConsentModal, setShowConsentModal] = useState(false)
  const [stats, setStats] = useState({
    totalExams: 0,
    averageScore: 0,
    bestScore: 0,
    totalCorrect: 0,
    totalWrong: 0
  })
  const [profile, setProfile] = useState({
    full_name: '',
    email: '',
    phone: '',
    date_of_birth: '',
    category: '',
  })

  const studentId = sessionStorage.getItem('userId')

  useEffect(() => {
    loadStudentData()
    loadStats()
    loadConsentStatus()
  }, [studentId])

  const loadConsentStatus = async () => {
    try {
      const res = await apiClient('/api/consent/notice')
      if (res.ok) {
        const data = await res.json().catch(() => null)
        if (data) setConsentInfo(data)
      }
    } catch (_) {}
  }

  const handleWithdrawConsent = async () => {
    setWithdrawingConsent(true)
    try {
      const res = await apiClient('/api/consent/withdraw', {
        method: 'POST',
        body: JSON.stringify({ reason: 'Candidate initiated withdrawal via Student Profile' })
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to withdraw consent.')
      }
      toast.success(`Privacy consent withdrawn (${data?.cleanup?.mediaDeletedCount || 0} proctoring snapshot asset(s) purged).`)
      await loadConsentStatus()
    } catch (err) {
      toast.error(err?.message || 'Unable to withdraw consent.')
    } finally {
      setWithdrawingConsent(false)
    }
  }

  const loadStudentData = async () => {
    try {
      const response = await apiClient(`/api/student/profile?studentId=${encodeURIComponent(studentId || '')}`);
      if (!response.ok) {
        throw new Error('Failed to fetch candidate details');
      }
      const data = await response.json();
      setStudent(data)
      setProfile({
        full_name: data.full_name || '',
        email: data.email || '',
        phone: data.phone || '',
        date_of_birth: data.date_of_birth || '',
        category: data.category || 'general',
      })
    } catch (err) {
      console.error("Error loading profile:", err);
    } finally {
      setLoading(false)
    }
  }

  const loadStats = async () => {
    try {
      const res = await apiClient('/api/student/profile/stats')
      const payload = await res.json().catch(() => ({}))
      if (res.ok && payload?.stats) {
        setStats(payload.stats)
      }
    } catch (err) {
      console.error('Error loading performance stats:', err)
    }
  }

  const handleUpdateProfile = async () => {
    setSaving(true)
    try {
      const response = await apiClient('/api/student/profile/update', {
        method: 'POST',
        body: JSON.stringify({
          studentId: studentId,
          phone: profile.phone
        })
      });
      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || 'Failed to update profile.');
      }
      toast.success('Profile updated successfully')
    } catch (err) {
      toast.error(err.message || 'Failed to update profile.')
    } finally {
      setSaving(false)
    }
  }

  const handleLogout = async () => {
    try {
      await apiClient('/api/student/logout', { method: 'POST', body: JSON.stringify({}) })
    } catch (_) {}
    clearInMemoryAuthTokens()
    try { sessionStorage.clear() } catch (_) {}
    navigate('/login')
    toast.success('Logged out successfully')
  }

  if (loading) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-[#080A0F] flex items-center justify-center text-slate-400 text-sm relative overflow-hidden">
        <div className="aegis-ambient-glow" />
        <span className="relative z-10">Loading candidate profile…</span>
      </div>
    )
  }

  return (
    <div data-aegis-screen="" className="aegis-student-profile min-h-screen bg-[#080A0F] text-slate-100 font-sans pb-16 relative overflow-x-clip">
      <div className="aegis-ambient-glow" />

      <header className="relative z-10 border-b border-white/[0.08] bg-[#080A0F]/85 backdrop-blur-xl">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <p className="aegis-kicker">Student Workspace · Account</p>
            <h1 data-aegis-title="" className="aegis-display text-3xl sm:text-4xl text-white mt-2">Candidate Profile</h1>
          </div>
          <div className="flex items-center gap-2.5">
            <Link to="/student/dashboard" className="aegis-btn-secondary">
              <ArrowLeft className="w-4 h-4" />
              <span>Workspace</span>
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="min-h-[40px] px-4 py-2 rounded-full border border-rose-500/25 bg-rose-500/[0.08] text-rose-300 hover:bg-rose-500/18 font-medium text-xs transition-colors inline-flex items-center gap-2 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main data-aegis-content="" className="aegis-editorial max-w-5xl relative z-10 pt-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Identity & Editable Fields */}
        <section aria-labelledby="profile-identity-heading" className="lg:col-span-7 aurora-border-card-active overflow-hidden">
          <div className="aegis-prism-hairline" />
          <div className="p-6 space-y-6">
          <div className="flex items-center gap-4 pb-5 border-b border-white/[0.08]">
            <div className="w-14 h-14 rounded-2xl bg-cyan-500/12 border border-cyan-400/25 flex items-center justify-center shrink-0">
              <User className="w-6 h-6 text-cyan-300" />
            </div>
            <div className="min-w-0">
              <p id="profile-identity-heading" className="aegis-kicker mb-2">Candidate identity</p>
              <h2 className="text-lg font-semibold text-white truncate">{profile.full_name || 'Candidate'}</h2>
              <p className="text-xs font-mono text-cyan-300 mt-0.5">{student?.application_id || '—'}</p>
              <p className="text-xs text-slate-400 mt-0.5 truncate">{student?.email || '—'}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.12] border-y border-white/[0.12]">
            <div className="py-3.5 sm:pr-4">
              <p className="text-[11px] font-medium text-slate-400">Date of Birth</p>
              <p className="font-mono text-sm font-medium text-white mt-1 tabular-nums">{profile.date_of_birth || '—'}</p>
            </div>
            <div className="py-3.5 sm:pl-4">
              <p className="text-[11px] font-medium text-slate-400">Registered Category</p>
              <p className="text-sm font-medium text-white capitalize mt-1">{profile.category || '—'}</p>
            </div>
          </div>

          <div className="space-y-4">
            <div className="border-b border-white/[0.1] pb-3">
              <p className="aegis-kicker">Contact details</p>
              <p className="text-xs text-slate-400 mt-2">Update the phone number associated with this candidate account.</p>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-300 mb-1.5 block">Phone Number</label>
              <input
                type="tel"
                value={profile.phone}
                onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
                placeholder="Enter your phone number"
                className="aegis-input"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-slate-300 mb-1.5 block">
                Category <span className="text-[11px] font-normal text-slate-500">(Administrator managed)</span>
              </label>
              <select
                value={profile.category}
                disabled
                className="aegis-input opacity-70 cursor-not-allowed"
              >
                <option value="general" className="bg-[#0F141F]">General</option>
                <option value="obc" className="bg-[#0F141F]">OBC</option>
                <option value="sc" className="bg-[#0F141F]">SC</option>
                <option value="st" className="bg-[#0F141F]">ST</option>
              </select>
            </div>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              onClick={handleUpdateProfile}
              disabled={saving}
              className="aegis-btn-primary w-full sm:w-auto"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Saving…' : 'Save Changes'}</span>
            </button>
          </div>
          </div>
        </section>

        {/* Right: Performance Summary & Parent Access PIN */}
        <div className="lg:col-span-5 space-y-6">
          <section aria-labelledby="profile-performance-heading" className="lg:col-span-5 aegis-card p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-cyan-400" />
              <h3 id="profile-performance-heading" className="text-sm font-semibold text-white">Performance Summary</h3>
            </div>
            <div className="grid grid-cols-2 divide-x divide-y divide-white/[0.12] border-y border-white/[0.12]">
              <div className="py-3.5 pr-3">
                <p className="text-[11px] text-slate-400">Total Exams</p>
                <p className="text-2xl font-bold text-white mt-1 tabular-nums">{stats.totalExams}</p>
              </div>
              <div className="py-3.5 pl-3">
                <p className="text-[11px] text-slate-400">Average Score</p>
                <p className="text-2xl font-bold text-emerald-400 mt-1 tabular-nums">{stats.averageScore}%</p>
              </div>
              <div className="py-3.5 pr-3">
                <p className="text-[11px] text-slate-400">Best Score</p>
                <p className="text-2xl font-bold text-cyan-300 mt-1 tabular-nums">{stats.bestScore}%</p>
              </div>
              <div className="py-3.5 pl-3">
                <p className="text-[11px] text-slate-400">Answered</p>
                <p className="text-2xl font-bold text-white mt-1 tabular-nums">{stats.totalCorrect + stats.totalWrong}</p>
              </div>
            </div>
          </section>

          <section aria-labelledby="profile-privacy-heading" className="aegis-card p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-cyan-400" />
                <h3 id="profile-privacy-heading" className="text-sm font-semibold text-white">Privacy &amp; Proctoring Consent</h3>
              </div>
              <span className={`text-[10px] font-mono px-2.5 py-0.5 rounded-full border uppercase ${
                consentInfo?.status?.hasConsent
                  ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                  : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
              }`}>
                {consentInfo?.status?.action || 'NOT RECORDED'}
              </span>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              Manage your DPDP / privacy consent for live WebRTC invigilation and pre-exam identity snapshots
              {consentInfo?.notice?.retentionDays ? ` (${consentInfo.notice.retentionDays}-day default retention, live-only streaming without continuous video recording)` : ''}.
            </p>

            {consentInfo?.status?.recordedAt && (
              <p className="text-[11px] font-mono text-slate-500">
                Last Ledger Entry: {new Date(consentInfo.status.recordedAt).toLocaleString()} &bull; {consentInfo?.notice?.noticeVersion}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              {consentInfo?.status?.hasConsent ? (
                <button
                  type="button"
                  onClick={handleWithdrawConsent}
                  disabled={withdrawingConsent}
                  className="min-h-[40px] px-4 py-2 rounded-full bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 text-xs font-semibold inline-flex items-center gap-2 transition cursor-pointer disabled:opacity-50"
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>{withdrawingConsent ? 'Withdrawing & Purging Media...' : 'Withdraw Consent / Manage Privacy'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowConsentModal((v) => !v)}
                  className="min-h-[40px] px-4 py-2 rounded-full bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-200 text-xs font-semibold inline-flex items-center gap-2 transition cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{showConsentModal ? 'Hide Privacy Notice' : 'Review Notice & Grant Consent'}</span>
                </button>
              )}
            </div>

            {showConsentModal && !consentInfo?.status?.hasConsent && (
              <div className="pt-2">
                <ConsentGatePanel
                  onConsentGranted={() => {
                    setShowConsentModal(false)
                    loadConsentStatus()
                    toast.success('Privacy consent recorded in immutable ledger.')
                  }}
                />
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  )
}
