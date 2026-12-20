import { useState, useEffect } from 'react'
import { apiClient } from '@/lib/api'
import { Trophy, Medal, Award, Crown, TrendingUp, TrendingDown } from 'lucide-react'
import { cn } from '@/lib/utils'

export default function Leaderboard() {
  const [leaderboard, setLeaderboard] = useState([])
  const [selectedExam, setSelectedExam] = useState(null)
  const [exams, setExams] = useState([])
  const [loading, setLoading] = useState(true)
  const [currentStudentRank, setCurrentStudentRank] = useState(null)

  const studentId = sessionStorage.getItem('userId')

  useEffect(() => {
    loadExams()
  }, [])

  useEffect(() => {
    if (selectedExam) {
      loadLeaderboard()
    }
  }, [selectedExam])

  const loadExams = async () => {
    try {
      const res = await apiClient('/api/student/leaderboard')
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(payload.error || 'Failed to load exams')
      const data = payload?.exams || []
      setExams(data)
      if (data.length > 0) {
        setSelectedExam(data[0].id)
      } else {
        setLoading(false)
      }
    } catch (err) {
      console.error('Failed to load exams for leaderboard:', err)
      setLoading(false)
    }
  }

  const loadLeaderboard = async () => {
    setLoading(true)
    try {
      const res = await apiClient(`/api/student/leaderboard?examId=${encodeURIComponent(selectedExam)}`)
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(payload.error || 'Failed to load leaderboard')
      const rankedResults = payload?.leaderboard || []
      setLeaderboard(rankedResults)

      const currentStudent = rankedResults.find(r => r.student_id === studentId)
      setCurrentStudentRank(currentStudent?.rank || null)
    } catch (err) {
      console.error('Failed to load leaderboard standings:', err)
      setLeaderboard([])
      setCurrentStudentRank(null)
    } finally {
      setLoading(false)
    }
  }

  const getRankIcon = (rank) => {
    switch(rank) {
      case 1: return <Crown className="w-6 h-6 text-yellow-400" />
      case 2: return <Medal className="w-6 h-6 text-gray-400" />
      case 3: return <Medal className="w-6 h-6 text-orange-400" />
      default: return <span className="text-sm font-bold w-6 text-center">{rank}</span>
    }
  }

  const getRankBg = (rank) => {
    switch(rank) {
      case 1: return 'bg-yellow-500/20 border-yellow-500/30'
      case 2: return 'bg-gray-500/20 border-gray-500/30'
      case 3: return 'bg-orange-500/20 border-orange-500/30'
      default: return ''
    }
  }

  const top3 = leaderboard.slice(0, 3)

  return (
    <div className="aegis-editorial max-w-5xl mx-auto space-y-6 pb-8">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-5 border-b border-white/[0.12] pb-5">
        <div className="space-y-1.5">
          <p className="aegis-kicker">Official Merit Standings</p>
          <h1 data-aegis-title="" className="aegis-display text-3xl sm:text-4xl text-white">Leaderboard</h1>
          <p className="text-sm text-[#94A3B8]">Verified top performers from published exam evaluations</p>
        </div>
        <label className="flex flex-col gap-1.5 w-full sm:w-auto sm:min-w-[20rem]">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Published examination</span>
        <select
          value={selectedExam || ''}
          onChange={(e) => setSelectedExam(e.target.value)}
          className="w-full min-h-[44px] px-4 py-2.5 rounded-md bg-[#090D16] text-white border border-white/[0.12] focus:border-emerald-400/60 focus:outline-none text-sm font-medium transition-colors"
        >
          <option value="" className="bg-[#090D16] text-white">Select an exam</option>
          {exams.map(exam => (
            <option key={exam.id} value={exam.id} className="bg-[#090D16] text-white">{exam.title} ({exam.subject})</option>
          ))}
        </select>
        </label>
      </header>

      {!selectedExam && !loading && (
        <div className="bg-[#090D16] border border-white/[0.08] rounded-2xl p-10 text-center">
          <Trophy className="w-10 h-10 text-[#64748B] mx-auto mb-3" />
          <p className="text-sm font-medium text-[#94A3B8]">No published examinations available yet.</p>
        </div>
      )}

      {selectedExam && (
        <>
          {/* Current Student Rank Card */}
          {currentStudentRank && (
            <div className="grid grid-cols-[auto_1fr] items-center gap-x-4 border-y border-emerald-500/30 px-4 py-4 text-left">
              <p className="row-span-2 text-3xl sm:text-4xl font-bold text-white tracking-tight tabular-nums">#{currentStudentRank}</p>
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">Your verified rank</p>
              <p className="text-xs text-[#94A3B8] mt-0.5">Among {leaderboard.length} evaluated candidates</p>
            </div>
          )}

          {/* Podium (Top 3) */}
          {top3.length >= 3 && (
            <div aria-label="Top three candidates" className="flex items-end justify-center gap-2 sm:gap-5 pt-2 pb-4">
              {/* 2nd Place */}
              <div className="text-center flex-1 max-w-[140px]">
                <div className="mb-2.5">
                  <Medal className="w-7 h-7 mx-auto text-slate-300" />
                  <p className="text-sm font-semibold text-white mt-1.5 truncate">
                    {top3[1]?.students?.full_name ? top3[1].students.full_name.split(' ')[0] : (top3[1]?.students?.application_id || 'Candidate')}
                  </p>
                  <p className="text-xs text-[#94A3B8]">{top3[1]?.percentage ?? 0}%</p>
                </div>
                <div className="w-full h-24 border-t-2 border-slate-300/35 bg-white/[0.025] flex items-center justify-center">
                  <span className="text-2xl font-bold text-slate-300">2</span>
                </div>
              </div>

              {/* 1st Place */}
              <div className="text-center flex-1 max-w-[160px]">
                <div className="mb-2.5">
                  <Crown className="w-9 h-9 mx-auto text-amber-400" />
                  <p className="text-sm font-bold text-white mt-1.5 truncate">
                    {top3[0]?.students?.full_name ? top3[0].students.full_name.split(' ')[0] : (top3[0]?.students?.application_id || 'Candidate')}
                  </p>
                  <p className="text-xs font-semibold text-emerald-400">{top3[0]?.percentage ?? 0}%</p>
                </div>
                <div className="w-full h-32 border-t-2 border-amber-400/60 bg-amber-400/[0.04] flex items-center justify-center">
                  <span className="text-3xl font-bold text-amber-400">1</span>
                </div>
              </div>

              {/* 3rd Place */}
              <div className="text-center flex-1 max-w-[140px]">
                <div className="mb-2.5">
                  <Medal className="w-7 h-7 mx-auto text-orange-400" />
                  <p className="text-sm font-semibold text-white mt-1.5 truncate">
                    {top3[2]?.students?.full_name ? top3[2].students.full_name.split(' ')[0] : (top3[2]?.students?.application_id || 'Candidate')}
                  </p>
                  <p className="text-xs text-[#94A3B8]">{top3[2]?.percentage ?? 0}%</p>
                </div>
                <div className="w-full h-20 border-t-2 border-orange-400/40 bg-orange-400/[0.025] flex items-center justify-center">
                  <span className="text-2xl font-bold text-orange-400">3</span>
                </div>
              </div>
            </div>
          )}

          {/* Full Leaderboard Table */}
          <section aria-label="Published candidate standings" className="border-y border-white/[0.12] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[540px]">
                <thead className="border-b border-white/[0.08] bg-white/[0.02]">
                  <tr>
                    <th className="text-left p-4 text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">Rank</th>
                    <th className="text-left p-4 text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">Candidate</th>
                    <th className="text-left p-4 text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">App ID</th>
                    <th className="text-right p-4 text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">Score</th>
                    <th className="text-right p-4 text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">Percentage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {loading ? (
                    <tr><td colSpan="5" className="text-center py-10 text-sm text-[#94A3B8]">Loading standings...</td></tr>
                  ) : leaderboard.length === 0 ? (
                    <tr><td colSpan="5" className="text-center py-10 text-sm text-[#94A3B8]">No published results available yet for this exam.</td></tr>
                  ) : (
                    leaderboard.map((item) => (
                      <tr
                        key={item.id}
                        className={cn(
                          "hover:bg-white/[0.03] transition-colors",
                          item.student_id === studentId && "bg-emerald-500/[0.06] border-l-2 border-l-emerald-400"
                        )}
                      >
                        <td className="p-4 text-white">
                          <div className="flex items-center gap-2">
                            {getRankIcon(item.rank)}
                          </div>
                        </td>
                        <td className="p-4">
                          <p className="text-sm font-semibold text-white">{item.students?.full_name || 'Candidate'}</p>
                        </td>
                        <td className="p-4">
                          <p className="text-xs font-mono text-cyan-400">{item.students?.application_id || '—'}</p>
                        </td>
                        <td className="p-4 text-right">
                          <p className="text-sm font-medium text-white">{item.total_score ?? 0}</p>
                        </td>
                        <td className="p-4 text-right">
                          <p className="text-sm font-bold text-emerald-400">{item.percentage ?? 0}%</p>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Note */}
          <p className="text-center text-xs text-[#64748B]">
            Rankings reflect official published examination records
          </p>
        </>
      )}
    </div>
  )
}
