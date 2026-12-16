import { useState, useEffect } from 'react'
import { getAuthToken } from '@/lib/authToken'
import { apiClient } from '@/lib/api'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { User, Shield, Key, LogOut, Save, Eye, EyeOff, Award, ArrowLeft } from 'lucide-react'

export default function StudentProfile() {
  const navigate = useNavigate()
  const [student, setStudent] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [parentPin, setParentPin] = useState('')
  const [showPin, setShowPin] = useState(false)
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
  }, [studentId])

  const loadStudentData = async () => {
    try {
      // Self-healing fallback: if studentSessionToken is missing, attempt to recover from Supabase session
      let token = sessionStorage.getItem("studentSessionToken") || '';
      if (!token) {
        token = await getAuthToken();
      }
      const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));
      
      const response = await fetch(`${apiBaseUrl}/api/student/profile?studentId=${studentId}`, {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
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
      let token = sessionStorage.getItem("studentSessionToken") || '';
      if (!token) {
        token = await getAuthToken();
      }
      const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));

      const response = await fetch(`${apiBaseUrl}/api/student/profile/update`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          studentId: studentId,
          phone: profile.phone,
          category: profile.category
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

  const handleSetParentPin = async () => {
    if (parentPin.length !== 6 || !/^\d+$/.test(parentPin)) {
      toast.error('PIN must be 6 digits')
      return
    }

    setSaving(true)
    try {
      let token = sessionStorage.getItem("studentSessionToken") || '';
      if (!token) {
        token = await getAuthToken();
      }
      const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));

      const response = await fetch(`${apiBaseUrl}/api/student/profile/update`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          studentId: studentId,
          parent_pin: parentPin
        })
      });
      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || 'Failed to set parent PIN.');
      }
      toast.success('Parent PIN set successfully')
      setParentPin('')
    } catch (err) {
      toast.error(err.message || 'Failed to set parent PIN.')
    } finally {
      setSaving(false)
    }
  }

  const handleLogout = () => {
    sessionStorage.clear()
    navigate('/login')
    toast.success('Logged out successfully')
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#080A0F] flex items-center justify-center text-slate-400 text-sm relative overflow-hidden">
        <div className="aegis-ambient-glow" />
        <span className="relative z-10">Loading candidate profile…</span>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#080A0F] text-slate-100 font-sans pb-16 relative overflow-x-clip">
      <div className="aegis-ambient-glow" />

      <header className="relative z-10 border-b border-white/[0.08] bg-[#080A0F]/85 backdrop-blur-xl">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <p className="text-xs font-mono uppercase tracking-[0.14em] text-cyan-300">Student Workspace · Account</p>
            <h1 className="text-2xl font-bold text-white tracking-tight mt-0.5">Candidate Profile</h1>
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

      <div className="relative z-10 max-w-5xl mx-auto px-4 sm:px-6 pt-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Identity & Editable Fields */}
        <section className="lg:col-span-7 aurora-border-card-active overflow-hidden">
          <div className="aegis-prism-hairline" />
          <div className="p-6 space-y-6">
          <div className="flex items-center gap-4 pb-5 border-b border-white/[0.08]">
            <div className="w-14 h-14 rounded-2xl bg-cyan-500/12 border border-cyan-400/25 flex items-center justify-center shrink-0">
              <User className="w-6 h-6 text-cyan-300" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-semibold text-white truncate">{profile.full_name || 'Candidate'}</h2>
              <p className="text-xs font-mono text-cyan-300 mt-0.5">{student?.application_id || '—'}</p>
              <p className="text-xs text-slate-400 mt-0.5 truncate">{student?.email || '—'}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-3.5 rounded-xl bg-[#0A0E17]/90 border border-white/[0.08]">
              <p className="text-[11px] font-medium text-slate-400">Date of Birth</p>
              <p className="font-mono text-sm font-medium text-white mt-1 tabular-nums">{profile.date_of_birth || '—'}</p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#0A0E17]/90 border border-white/[0.08]">
              <p className="text-[11px] font-medium text-slate-400">Registered Category</p>
              <p className="text-sm font-medium text-white capitalize mt-1">{profile.category || '—'}</p>
            </div>
          </div>

          <div className="space-y-4">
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
              <label className="text-xs font-medium text-slate-300 mb-1.5 block">Category</label>
              <select
                value={profile.category}
                onChange={(e) => setProfile({ ...profile, category: e.target.value })}
                className="aegis-input"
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
          <section className="aegis-card p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-white">Performance Summary</h3>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl bg-[#0A0E17]/90 border border-white/[0.08]">
                <p className="text-[11px] text-slate-400">Total Exams</p>
                <p className="text-2xl font-bold text-white mt-1 tabular-nums">{stats.totalExams}</p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#0A0E17]/90 border border-white/[0.08]">
                <p className="text-[11px] text-slate-400">Average Score</p>
                <p className="text-2xl font-bold text-emerald-400 mt-1 tabular-nums">{stats.averageScore}%</p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#0A0E17]/90 border border-white/[0.08]">
                <p className="text-[11px] text-slate-400">Best Score</p>
                <p className="text-2xl font-bold text-cyan-300 mt-1 tabular-nums">{stats.bestScore}%</p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#0A0E17]/90 border border-white/[0.08]">
                <p className="text-[11px] text-slate-400">Answered</p>
                <p className="text-2xl font-bold text-white mt-1 tabular-nums">{stats.totalCorrect + stats.totalWrong}</p>
              </div>
            </div>
          </section>

          <section className="aegis-card p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-white">Parent Access PIN</h3>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Set a 6-digit PIN so parents can review your progress using your Application ID and this PIN.
            </p>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <input
                  type={showPin ? 'text' : 'password'}
                  value={parentPin}
                  onChange={(e) => setParentPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="6-digit PIN"
                  maxLength={6}
                  className="aegis-input pr-10 font-mono tracking-widest tabular-nums"
                />
                <button
                  type="button"
                  onClick={() => setShowPin(!showPin)}
                  aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[34px] min-w-[34px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                >
                  {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <button
                onClick={handleSetParentPin}
                disabled={saving || parentPin.length !== 6}
                className="aegis-btn-secondary"
              >
                <Key className="w-3.5 h-3.5" />
                <span>Set PIN</span>
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
