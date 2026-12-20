import React, { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Camera, CheckCircle2, Clock, RefreshCw, Search } from 'lucide-react';
import { getAuthToken } from '../../lib/authToken';
import { apiClient } from '../../lib/api';
import { toast } from 'sonner';

const ExamCountdown = ({ startDatetime, onComplete }) => {
  const [timeLeft, setTimeLeft] = useState('');

  useEffect(() => {
    const target = new Date(startDatetime).getTime();

    const updateTimer = () => {
      const now = Date.now();
      const diff = target - now;

      if (diff <= 0) {
        setTimeLeft('Active');
        if (onComplete) onComplete();
        return;
      }

      const days = Math.floor(diff / (1000 * 60 * 60 * 24));
      const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      const mins = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      const secs = Math.floor((diff % (1000 * 60)) / 1000);

      setTimeLeft(`${days}d ${hours}h ${mins}m ${secs}s`);
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [startDatetime, onComplete]);

  return <span className="font-mono text-amber-300 font-semibold tabular-nums">{timeLeft}</span>;
};

const StudentExams = () => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  
  const [activeExams, setActiveExams] = useState([]);
  const [upcomingExams, setUpcomingExams] = useState([]);
  const [completedExams, setCompletedExams] = useState([]);
  const [examSearch, setExamSearch] = useState('');
  
  const [checkingCamera, setCheckingCamera] = useState(false);
  const [cameraDeniedModal, setCameraDeniedModal] = useState(false);
  const [pendingExamId, setPendingExamId] = useState(null);

  const handleStartExamClick = async (examId) => {
    setPendingExamId(examId);
    setCheckingCamera(true);
    setCameraDeniedModal(false);
    const userId = sessionStorage.getItem("userId");
    const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));
    
    const token = await getAuthToken();
    const loginLogId = sessionStorage.getItem('loginLogId') || '';

    try {
      // Prompt for camera permission
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      // Stop all tracks immediately to release the device
      stream.getTracks().forEach(track => track.stop());
      
      // Store flag in sessionStorage
      sessionStorage.setItem("cameraGranted", "true");

      // Log CAMERA_GRANTED
      try {
        await fetch(`${apiBaseUrl}/api/audit-log`, {
          method: 'POST',
          headers: { 
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`,
            'X-Session-ID': loginLogId
          },
          body: JSON.stringify({
            userId: userId || 'Unknown',
            userRole: 'student',
            displayName: sessionStorage.getItem('userEmail') || 'Student',
            action: 'CAMERA_GRANTED',
            details: { exam_id: examId }
          })
        });
      } catch (logErr) {
        console.warn("Failed to audit CAMERA_GRANTED:", logErr);
      }
      
      // Navigate to the login page of the exam
      navigate(`/student/exam/${examId}/login`);
    } catch (err) {
      console.warn("Camera permission denied:", err);
      sessionStorage.removeItem("cameraGranted");
      setCameraDeniedModal(true);

      // Log CAMERA_DENIED
      try {
        await fetch(`${apiBaseUrl}/api/audit-log`, {
          method: 'POST',
          headers: { 
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`,
            'X-Session-ID': loginLogId
          },
          body: JSON.stringify({
            userId: userId || 'Unknown',
            userRole: 'student',
            displayName: sessionStorage.getItem('userEmail') || 'Student',
            action: 'CAMERA_DENIED',
            details: { exam_id: examId, error: err.message || String(err) }
          })
        });
      } catch (logErr) {
        console.warn("Failed to audit CAMERA_DENIED:", logErr);
      }
    } finally {
      setCheckingCamera(false);
    }
  };

  const fetchExams = useCallback(async () => {
    try {
      const userId = sessionStorage.getItem('userId');
      const role = sessionStorage.getItem('role');

      if (!userId || role !== 'student') {
        navigate('/');
        return;
      }

      const res = await apiClient('/api/student/exams-overview');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to fetch examinations');
      const allExams = data?.exams || [];
      const results = data?.results || [];
      const assignments = data?.assignments || [];
      const requests = data?.lateRequests || [];

      const personalMap = new Map(assignments.map(a => [a.exam_id, a]));
      const requestsMap = new Map(requests.map(r => [r.exam_id, r]));

      // Group attempts by exam
      const attemptsCountMap = new Map();
      const inProgressMap = new Map();
      const completedAttemptsMap = new Map();

      results.forEach(r => {
        if (r.status === 'in_progress') {
          inProgressMap.set(r.exam_id, r);
        } else {
          attemptsCountMap.set(r.exam_id, (attemptsCountMap.get(r.exam_id) || 0) + 1);
          const list = completedAttemptsMap.get(r.exam_id) || [];
          list.push(r);
          completedAttemptsMap.set(r.exam_id, list);
        }
      });

      const now = new Date();
      const active = [];
      const upcoming = [];
      const completed = [];

      allExams.forEach(exam => {
        const prevAttempts = attemptsCountMap.get(exam.id) || 0;
        const hasDraft = inProgressMap.has(exam.id);
        const examAttempts = completedAttemptsMap.get(exam.id) || [];
        const req = requestsMap.get(exam.id);
        const hasPersonal = personalMap.has(exam.id);
        const startDate = exam.start_datetime ? new Date(exam.start_datetime) : null;
        const endDate = exam.end_datetime ? new Date(exam.end_datetime) : null;

        const examWithMeta = {
          ...exam,
          lateRequest: req ? req.status : null,
          personalAssignment: hasPersonal ? 'active' : null,
          nextAttemptNumber: prevAttempts + 1,
          hasDraft,
          prevAttempts
        };

        // Push every completed attempt into the completed list
        examAttempts.forEach((resAttempt, idx) => {
          completed.push({
            ...examWithMeta,
            result: {
              ...resAttempt,
              attempt_number: resAttempt.attempt_number || (idx + 1)
            }
          });
        });

        // Check if exam should be available in active list for initial attempt or re-attempt
        const latestResult = examAttempts.length > 0 ? examAttempts[examAttempts.length - 1] : null;
        const hasActiveWindow = (!endDate || endDate > now);

        if (hasPersonal || hasDraft) {
          active.push(examWithMeta);
        } else if (startDate && startDate > now) {
          upcoming.push(examWithMeta);
        } else if (!latestResult || latestResult.status === 'published') {
          // Unattempted OR previous attempt result is published -> allow student to take (or re-attempt)
          if (hasActiveWindow || hasPersonal || exam.lifetime_access) {
            active.push(examWithMeta);
          }
        }
      });

      setActiveExams(active);
      setUpcomingExams(upcoming);
      setCompletedExams(completed.reverse()); // Show newest completed attempts first

    } catch (err) {
      console.error('Error fetching exams:', err);
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  useEffect(() => {
    fetchExams();
  }, [fetchExams]);

  const handleRequestLateAttempt = async (examId) => {
    try {
      const res = await apiClient('/api/student/late-requests', {
        method: 'POST',
        body: JSON.stringify({ examId })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to submit late request');
      const reqStatus = data?.request?.status || 'pending';
      setActiveExams(prev => prev.map(e => (e.id === examId ? { ...e, lateRequest: reqStatus } : e)));
      toast.success("Late attempt request submitted successfully to administrator.");
    } catch (err) {
      toast.error("Failed to submit request: " + (err.message || 'Unknown error'));
    }
  };

  if (loading) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-[#080A0F] flex items-center justify-center font-sans relative overflow-hidden">
        <div className="aegis-ambient-glow" />
        <div className="relative z-10 text-slate-300 font-medium text-sm flex items-center gap-3">
          <RefreshCw className="w-4 h-4 text-cyan-400 animate-spin" />
          <span>Loading examination roster…</span>
        </div>
      </div>
    );
  }

  const normalizedExamSearch = examSearch.trim().toLocaleLowerCase();
  const matchesExamSearch = (exam) => !normalizedExamSearch ||
    `${exam.title || ''} ${exam.subject || ''}`.toLocaleLowerCase().includes(normalizedExamSearch);
  const visibleActiveExams = activeExams.filter(matchesExamSearch);
  const visibleUpcomingExams = upcomingExams.filter(matchesExamSearch);
  const visibleCompletedExams = completedExams.filter(matchesExamSearch);

  return (
    <div data-aegis-screen="" className="aegis-student-exams min-h-screen bg-[#080A0F] text-slate-100 font-sans pb-16 relative overflow-x-clip">
      <div className="aegis-ambient-glow" />

      {/* Top Header */}
      <header className="relative z-10 border-b border-white/[0.08] bg-[#080A0F]/85 backdrop-blur-xl">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <p className="aegis-kicker">Student workspace · Assessments</p>
            <h1 data-aegis-title="" className="aegis-display text-3xl sm:text-4xl text-white mt-2">Examination Center</h1>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">
              Active assessment sessions, scheduled windows, and verified attempt history.
            </p>
          </div>
          <Link
            to="/student/dashboard"
            className="aegis-btn-secondary"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Workspace</span>
          </Link>
        </div>
      </header>

      <div className="aegis-editorial max-w-6xl relative z-10 pt-7 space-y-6">
        <section aria-labelledby="exam-search-heading" className="border-y border-white/[0.12] py-4">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(16rem,25rem)] sm:items-center">
            <div>
              <h2 id="exam-search-heading" className="text-sm font-semibold text-white">Find an assessment</h2>
              <p className="text-xs text-slate-400 mt-1">Search exam titles and subjects across every status.</p>
            </div>
            <label className="relative block">
              <span className="sr-only">Search exams by title or subject</span>
              <Search aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={examSearch}
                onChange={(event) => setExamSearch(event.target.value)}
                placeholder="Exam title or subject"
                className="min-h-11 w-full border border-white/[0.16] bg-white/[0.035] pl-10 pr-3 text-sm text-white placeholder:text-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
              />
            </label>
          </div>
        </section>

        {/* Crisp Summary Metrics Strip */}
        <div className="grid grid-cols-3 divide-x divide-white/[0.12] border-y border-white/[0.12]">
          <div className="px-3 sm:px-5 py-3.5">
            <p className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-slate-400">Active Now</p>
            <p className="text-xl sm:text-2xl font-bold text-white tabular-nums mt-1">{activeExams.length}</p>
          </div>
          <div className="px-3 sm:px-5 py-3.5">
            <p className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-slate-400">Upcoming</p>
            <p className="text-xl sm:text-2xl font-bold text-white tabular-nums mt-1">{upcomingExams.length}</p>
          </div>
          <div className="px-3 sm:px-5 py-3.5">
            <p className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-slate-400">Completed</p>
            <p className="text-xl sm:text-2xl font-bold text-white tabular-nums mt-1">{completedExams.length}</p>
          </div>
        </div>

        {/* 1. ACTIVE EXAMINATIONS */}
        <section aria-labelledby="active-examinations-heading" className="aurora-border-card-active overflow-hidden">
          <div className="aegis-prism-hairline" />
          <div className="border-b border-white/[0.08] px-5 py-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              <h2 id="active-examinations-heading" className="text-sm font-semibold text-white">Active Examinations</h2>
            </div>
            <span className="text-xs font-mono text-cyan-300 tabular-nums">{visibleActiveExams.length}{normalizedExamSearch ? ` / ${activeExams.length}` : ''} available</span>
          </div>

          <div className="overflow-x-auto">
            {activeExams.length === 0 ? (
              <div className="p-10 text-center text-slate-400 text-xs">
                No active examinations currently available for your batch.
              </div>
            ) : visibleActiveExams.length === 0 ? (
              <div className="p-8 text-center text-slate-400 text-xs" role="status">No active examinations match “{examSearch}”.</div>
            ) : (
              <table className="w-full min-w-[680px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#0B0F17]/90 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-5">Exam Title</th>
                    <th className="py-3 px-5">Subject</th>
                    <th className="py-3 px-5 text-right">Duration</th>
                    <th className="py-3 px-5 text-right">Total Marks</th>
                    <th className="py-3 px-5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-sm">
                  {visibleActiveExams.map((exam) => {
                    const now = new Date();
                    const endDate = exam.end_datetime ? new Date(exam.end_datetime) : null;

                    const hasPersonal = exam.personalAssignment === 'active';
                    const isLate = endDate && endDate < now && !hasPersonal;
                    const isApproved = exam.lateRequest === 'approved';
                    const isPending = exam.lateRequest === 'pending';
                    const isRejected = exam.lateRequest === 'rejected';

                    const canStart = hasPersonal || !isLate || isApproved;

                    return (
                      <tr key={exam.id} className="hover:bg-white/[0.025] transition-colors">
                        <td className="py-3.5 px-5 font-medium text-white">
                          <div className="flex flex-col gap-0.5">
                            <span>{exam.title}</span>
                            {hasPersonal && (
                              <span className="text-[11px] font-medium text-cyan-300">Direct access granted</span>
                            )}
                            {isLate && isApproved && (
                              <span className="text-[11px] font-medium text-emerald-400">Late entry approved</span>
                            )}
                            {isLate && !isApproved && !hasPersonal && (
                              <span className="text-[11px] font-medium text-rose-400">Window expired</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-5 text-xs text-slate-400">{exam.subject || '—'}</td>
                        <td className="py-3.5 px-5 text-xs font-mono text-slate-300 text-right tabular-nums">
                          {exam.duration_minutes != null ? `${exam.duration_minutes} min` : '—'}
                        </td>
                        <td className="py-3.5 px-5 text-xs font-mono text-right tabular-nums">
                          {isLate && !isApproved && !hasPersonal ? (
                            <span className="text-rose-400 font-medium">Ended</span>
                          ) : (
                            <span className="font-semibold text-white">
                              {exam.total_marks != null ? exam.total_marks : '—'}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-5 text-right">
                          {canStart ? (
                            <button
                              onClick={() => handleStartExamClick(exam.id)}
                              disabled={checkingCamera}
                              className="aegis-btn-primary"
                            >
                              {checkingCamera ? 'Checking Camera…' : exam.hasDraft ? 'Resume Exam' : (exam.nextAttemptNumber > 1 ? `Start Attempt #${exam.nextAttemptNumber}` : 'Start Exam')}
                            </button>
                          ) : isPending ? (
                            <button disabled className="min-h-[38px] bg-amber-500/10 border border-amber-500/25 text-amber-300 px-3.5 py-2 rounded-full font-medium text-xs cursor-not-allowed whitespace-nowrap">
                              Request Pending
                            </button>
                          ) : isRejected ? (
                            <span className="text-rose-400 font-medium text-xs">Request Rejected</span>
                          ) : (
                            <button
                              onClick={() => handleRequestLateAttempt(exam.id)}
                              className="min-h-[38px] bg-white/[0.04] hover:bg-white/[0.08] border border-amber-400/35 text-amber-300 px-3.5 py-2 rounded-full font-medium text-xs transition-colors cursor-pointer whitespace-nowrap"
                            >
                              Request Late Entry
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>

        {/* 2. UPCOMING EXAMINATIONS */}
        <section aria-labelledby="upcoming-examinations-heading" className="aegis-card overflow-hidden">
          <div className="border-b border-white/[0.08] px-5 py-4 flex items-center justify-between gap-3">
            <h2 id="upcoming-examinations-heading" className="text-sm font-semibold text-white">Upcoming Examinations</h2>
            <span className="text-xs font-mono text-slate-400 tabular-nums">{visibleUpcomingExams.length}{normalizedExamSearch ? ` / ${upcomingExams.length}` : ''} scheduled</span>
          </div>

          <div className="overflow-x-auto">
            {upcomingExams.length === 0 ? (
              <div className="p-10 text-center text-slate-400 text-xs">
                No upcoming examinations scheduled at this time.
              </div>
            ) : visibleUpcomingExams.length === 0 ? (
              <div className="p-8 text-center text-slate-400 text-xs" role="status">No upcoming examinations match “{examSearch}”.</div>
            ) : (
              <table className="w-full min-w-[680px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#0B0F17]/90 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-5">Exam Title</th>
                    <th className="py-3 px-5">Subject</th>
                    <th className="py-3 px-5">Scheduled Start</th>
                    <th className="py-3 px-5">Scheduled End</th>
                    <th className="py-3 px-5 text-right">Opens In</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-sm">
                  {visibleUpcomingExams.map((exam) => (
                    <tr key={exam.id} className="hover:bg-white/[0.025] transition-colors">
                      <td className="py-3.5 px-5 font-medium text-white">{exam.title}</td>
                      <td className="py-3.5 px-5 text-xs text-slate-400">{exam.subject || '—'}</td>
                      <td className="py-3.5 px-5 text-xs font-mono text-cyan-300 tabular-nums">{exam.start_datetime ? new Date(exam.start_datetime).toLocaleString() : '—'}</td>
                      <td className="py-3.5 px-5 text-xs font-mono text-slate-400 tabular-nums">{exam.end_datetime ? new Date(exam.end_datetime).toLocaleString() : '—'}</td>
                      <td className="py-3.5 px-5 text-right text-xs">
                        <span className="inline-flex items-center gap-1.5 text-slate-300">
                          <Clock className="w-3.5 h-3.5 text-amber-400" />
                          <ExamCountdown startDatetime={exam.start_datetime} onComplete={fetchExams} />
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>

        {/* 3. COMPLETED EXAMINATIONS */}
        <section aria-labelledby="completed-examinations-heading" className="aegis-card overflow-hidden">
          <div className="border-b border-white/[0.08] px-5 py-4 flex items-center justify-between gap-3">
            <h2 id="completed-examinations-heading" className="text-sm font-semibold text-white">Completed Examinations</h2>
            <span className="text-xs font-mono text-slate-400 tabular-nums">{visibleCompletedExams.length}{normalizedExamSearch ? ` / ${completedExams.length}` : ''} records</span>
          </div>

          <div className="overflow-x-auto">
            {completedExams.length === 0 ? (
              <div className="p-10 text-center text-slate-400 text-xs">
                You have not completed any examinations yet.
              </div>
            ) : visibleCompletedExams.length === 0 ? (
              <div className="p-8 text-center text-slate-400 text-xs" role="status">No completed examinations match “{examSearch}”.</div>
            ) : (
              <table className="w-full min-w-[720px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#0C0F15] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-5">Exam Title</th>
                    <th className="py-3 px-5">Attempt</th>
                    <th className="py-3 px-5">Subject</th>
                    <th className="py-3 px-5">Status</th>
                    <th className="py-3 px-5 text-right">Scorecard &amp; Solutions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-sm">
                  {visibleCompletedExams.map((exam, idx) => (
                    <tr key={`${exam.id}-${exam.result?.id || idx}`} className="hover:bg-white/[0.025] transition-colors">
                      <td className="py-3.5 px-5 font-medium text-white">{exam.title}</td>
                      <td className="py-3.5 px-5 font-mono text-xs text-slate-300 tabular-nums">
                        Attempt #{exam.result.attempt_number || 1}
                      </td>
                      <td className="py-3.5 px-5 text-xs text-slate-400">{exam.subject || '—'}</td>
                      <td className="py-3.5 px-5 text-xs">
                        {exam.result.status === 'published' ? (
                          <span className="text-emerald-400 font-medium inline-flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Evaluated
                          </span>
                        ) : exam.result.status === 'blocked' ? (
                          <span className="text-rose-400 font-medium">Access Revoked</span>
                        ) : (
                          <span className="text-amber-400 font-medium inline-flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5" />
                            Pending Result
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        {exam.result.status === 'published' ? (
                          <div className="flex items-center justify-end gap-2 flex-wrap">
                            <Link
                              to={`/student/results?resultId=${exam.result.id}`}
                              className="inline-flex items-center justify-center min-h-[36px] bg-white hover:bg-slate-200 text-[#090B10] font-semibold text-xs px-3.5 py-1.5 rounded-lg transition-colors whitespace-nowrap"
                            >
                              Scorecard
                            </Link>
                            <Link
                              to={`/student/exam/${exam.id}/review?resultId=${exam.result.id}`}
                              className="inline-flex items-center justify-center min-h-[36px] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-slate-200 font-medium text-xs px-3.5 py-1.5 rounded-lg transition-colors whitespace-nowrap"
                            >
                              Solutions
                            </Link>
                            <button
                              type="button"
                              onClick={() => handleStartExamClick(exam.id)}
                              disabled={checkingCamera}
                              className="inline-flex items-center justify-center min-h-[36px] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-blue-300 font-medium text-xs px-3.5 py-1.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                              title="Take another attempt for this examination"
                            >
                              {checkingCamera ? 'Preparing…' : `Re-attempt #${exam.nextAttemptNumber}`}
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-500">
                            {exam.result.status === 'blocked' ? 'Revoked' : 'Awaiting release'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>

      {cameraDeniedModal && (
        <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-[#10131A] border border-white/[0.12] rounded-2xl max-w-md w-full shadow-2xl overflow-hidden p-6">
            <div className="text-center">
              <div className="mx-auto flex items-center justify-center h-12 w-12 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-400 mb-4">
                <Camera className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-white tracking-tight mb-2">Camera Access Required</h3>
              <div className="text-xs text-slate-400 leading-relaxed mb-6">
                Proctoring is enabled for this examination. Grant camera permission in your browser settings to proceed.
              </div>
              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={() => setCameraDeniedModal(false)}
                  className="flex-1 aegis-btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (pendingExamId) handleStartExamClick(pendingExamId);
                    else setCameraDeniedModal(false);
                  }}
                  className="flex-1 aegis-btn-primary"
                >
                  Try Again
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default StudentExams;
