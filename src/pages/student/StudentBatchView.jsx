import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, Link, useSearchParams } from 'react-router-dom';
import { 
  BookOpen, Calendar, Clock, Award, FileText, Bell, CheckCircle2, 
  ArrowLeft, Download, ShieldAlert, Filter, Search, 
  Trophy, User, ExternalLink, Zap, Lock, Hash, Eye, GraduationCap,
  CheckSquare, AlertCircle, FileCheck, Layers, HelpCircle, Sparkles
} from 'lucide-react';
import { apiClient } from '../../lib/api';
import { sanitizeHrefUrl } from '../../lib/urlSafety';
import { toast } from 'sonner';
import HRTAChat from '../../components/HRTAChat/HRTAChat';

export default function StudentBatchView() {
  const { batchId } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const resolveTabFromParam = (rawTab) => {
    if (!rawTab) return 'exams';
    if (['exams', 'materials', 'announcements', 'leaderboard', 'ai'].includes(rawTab)) return rawTab;
    if (rawTab === 'classes' || rawTab === 'assignments') return 'materials';
    if (rawTab === 'practice') return 'exams';
    return 'exams';
  };
  const urlTab = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState(resolveTabFromParam(urlTab));

  useEffect(() => {
    const currentTab = searchParams.get('tab');
    if (currentTab) {
      setActiveTab(resolveTabFromParam(currentTab));
    }
  }, [searchParams]);

  const handleTabSelect = (tabKey) => {
    setActiveTab(tabKey);
    setSearchParams({ tab: tabKey });
  };
  const [examCategory, setExamCategory] = useState('active'); // 'active', 'upcoming', 'completed', 'missed'
  const [selectedSubject, setSelectedSubject] = useState('All');
  const [examTypeFilter, setExamTypeFilter] = useState('All'); // 'All', 'mock', 'dpp'
  const [searchQuery, setSearchQuery] = useState('');
  const [currentTime, setCurrentTime] = useState(new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }));

  const [batch, setBatch] = useState(null);
  const [exams, setExams] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [announcements, setAnnouncements] = useState([]);
  const [student, setStudent] = useState(() => {
    try {
      const cached = sessionStorage.getItem('student');
      return cached ? JSON.parse(cached) : null;
    } catch (_) {
      return null;
    }
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Live IST Clock
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date().toLocaleString('en-IN', { 
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true
      }));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    fetchBatchDetails();
  }, [batchId]);

  const fetchBatchDetails = async () => {
    try {
      setLoading(true);
      setError('');

      // Concurrent fetch: load batch details, exams, materials, announcements, and profile simultaneously
      const parseApiResponse = async (res) => {
        const json = await res.json().catch(() => null);
        return { ok: res.ok, status: res.status, data: json };
      };

      const [batchRes, examsRes, materialsRes, announcementsRes, profileRes] = await Promise.all([
        apiClient(`/api/batches/${batchId}`).then(parseApiResponse),
        apiClient(`/api/student/batches/${batchId}/exams`).then(parseApiResponse),
        apiClient(`/api/batches/${batchId}/materials`).then(parseApiResponse),
        apiClient(`/api/batches/${batchId}/announcements`).then(parseApiResponse),
        apiClient('/api/student/profile').then(parseApiResponse)
      ]);

      const blockedRes = [batchRes, examsRes, materialsRes, announcementsRes].find(
        (r) => !r.ok && (r.status === 401 || r.status === 402 || r.status === 403 || r.status === 404)
      );

      if (!batchRes.ok) {
        if (batchRes.status === 401) {
          setError(batchRes.data?.error || 'Authentication session expired. Please sign in again.');
          return;
        }
        if (batchRes.status === 402) {
          setError(batchRes.data?.error || 'Payment or active enrollment is required to unlock this batch.');
          return;
        }
        if (batchRes.status === 403) {
          setError(batchRes.data?.error || 'Access restricted: You are not actively enrolled in this batch (or your batch validity expired).');
          return;
        }
        if (batchRes.status === 404) {
          setError(batchRes.data?.error || 'Batch not found or no longer active.');
          return;
        }
      }

      if (batchRes.ok && batchRes.data?.batch) {
        setBatch(batchRes.data.batch);
      } else if (blockedRes) {
        setError(blockedRes.data?.error || 'Access restricted for this batch.');
        return;
      }

      if (examsRes.ok && examsRes.data?.exams) {
        setExams(examsRes.data.exams || []);
      }
      if (materialsRes.ok && materialsRes.data?.materials) {
        setMaterials(materialsRes.data.materials || []);
      }
      if (announcementsRes.ok && announcementsRes.data?.announcements) {
        setAnnouncements(announcementsRes.data.announcements || []);
      }
      if (profileRes.ok && profileRes.data) {
        const fetched = profileRes.data?.student || profileRes.data?.profile || profileRes.data || null;
        if (fetched) {
          setStudent(fetched);
          try {
            sessionStorage.setItem('student', JSON.stringify(fetched));
          } catch (_) {}
        }
      }
    } catch (err) {
      setError(err.message || 'Failed to load batch details');
    } finally {
      setLoading(false);
    }
  };

  const candidateName = student?.full_name || sessionStorage.getItem('userName') || 'Candidate';
  const candidateAppId = student?.application_id || sessionStorage.getItem('appId') || sessionStorage.getItem('userId') || 'HRTA-CANDIDATE';
  const candidatePhoto = student?.photo_url || student?.snapshot_url || sessionStorage.getItem('capturedFaceUrl') || null;

  if (loading) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-black text-white flex flex-col items-center justify-center p-6 font-sans relative overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(20,20,35,0.7),_#000000_75%)]" />
        <div className="relative z-10 bg-white/[0.03] border border-white/10 p-8 max-w-md w-full text-center shadow-2xl rounded-2xl backdrop-blur-xl">
          <div className="w-12 h-12 border-4 border-cyan-400 border-t-transparent rounded-full animate-spin mx-auto mb-4 shadow-[0_0_20px_rgba(6,182,212,0.5)]" />
          <div className="text-[11px] font-bold text-cyan-400 uppercase tracking-widest">HRTA SECURE SYSTEM™ • ENTERPRISE CBT</div>
          <h3 className="text-base font-black text-white mt-1 uppercase tracking-wider">Loading Batch Workspace</h3>
          <p className="text-xs text-neutral-400 mt-2">Connecting to Secure HRTA Sovereign Assessment Terminal...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-black text-white flex items-center justify-center p-6 font-sans relative overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(20,20,35,0.7),_#000000_75%)]" />
        <div className="max-w-md w-full bg-white/[0.03] border border-red-500/40 p-8 text-center shadow-2xl rounded-2xl backdrop-blur-xl relative z-10">
          <ShieldAlert className="w-14 h-14 text-red-500 mx-auto mb-3" />
          <h2 className="text-lg font-black text-red-400 uppercase tracking-tight">Access Notification</h2>
          <p className="text-neutral-300 my-4 text-xs leading-relaxed border-t border-b border-white/10 py-3">{error}</p>
          <button
            onClick={() => navigate('/student/dashboard')}
            className="w-full py-2.5 bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white font-bold text-xs uppercase tracking-wider rounded-xl transition-all shadow-lg cursor-pointer"
          >
            ← Return to Candidate Dashboard
          </button>
        </div>
      </div>
    );
  }

  const filteredExams = exams.filter(ex => {
    if (selectedSubject !== 'All' && ex.subject_category !== selectedSubject) return false;
    if (examTypeFilter !== 'All' && ex.exam_type !== examTypeFilter) return false;
    if (searchQuery.trim() && !ex.title?.toLowerCase().includes(searchQuery.toLowerCase())) return false;
    return true;
  });

  const filteredMaterials = materials.filter(m => {
    if (selectedSubject !== 'All' && m.subject_category && m.subject_category !== selectedSubject) return false;
    if (searchQuery.trim() && !m.title?.toLowerCase().includes(searchQuery.toLowerCase())) return false;
    return true;
  });

  const filteredAnnouncements = announcements.filter(a => {
    if (searchQuery.trim() && !(a.title?.toLowerCase().includes(searchQuery.toLowerCase()) || a.content?.toLowerCase().includes(searchQuery.toLowerCase()))) return false;
    return true;
  });

  const now = new Date();
  const activeExams = filteredExams.filter(ex => 
    !ex.isSubmitted && 
    (!ex.start_datetime || new Date(ex.start_datetime) <= now) && 
    (!ex.end_datetime || new Date(ex.end_datetime) >= now || ex.personalAssignment === 'active' || ex.lateRequest === 'approved')
  );

  const upcomingExams = filteredExams.filter(ex => 
    !ex.isSubmitted && 
    ex.start_datetime && 
    new Date(ex.start_datetime) > now && 
    ex.personalAssignment !== 'active'
  );

  const completedExams = filteredExams.filter(ex => ex.isSubmitted);

  const missedExams = filteredExams.filter(ex => 
    !ex.isSubmitted && 
    ex.end_datetime && 
    new Date(ex.end_datetime) < now && 
    ex.personalAssignment !== 'active' && 
    ex.lateRequest !== 'approved'
  );

  const currentList = 
    examCategory === 'active' ? activeExams :
    examCategory === 'upcoming' ? upcomingExams :
    examCategory === 'completed' ? completedExams : missedExams;

  return (
    <div data-aegis-screen="" className="aegis-student-batch min-h-screen bg-[#080A0F] text-white font-sans flex flex-col antialiased relative overflow-x-hidden selection:bg-cyan-300 selection:text-[#080A0F]">

      {/* Holographic Crystal Emblem Prism Radial Background */}
      <div className="aegis-ambient-glow" />
      <div
        aria-hidden="true"
        className="fixed top-[-140px] left-1/2 -translate-x-1/2 w-[960px] h-[540px] rounded-full blur-3xl pointer-events-none z-0"
        style={{
          background:
            'radial-gradient(ellipse at 35% 45%, rgba(37, 99, 235, 0.24) 0%, rgba(6, 182, 212, 0.18) 45%, rgba(16, 185, 129, 0.12) 72%, transparent 88%)',
        }}
      />

      {/* ─── 1. TOP HRTA ENTERPRISE UTILITY BAR ─── */}
      <div className="bg-[#0E121A]/90 text-white px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between text-xs font-medium border-b border-white/[0.08] backdrop-blur-2xl relative z-10">
        <div className="flex items-center gap-2">
          <span className="font-mono text-cyan-400 font-semibold">HRTA Official Examination Network</span>
          <span className="text-neutral-600">·</span>
          <span className="text-neutral-300">Classroom &amp; Batch Hub</span>
        </div>
        <div className="flex items-center gap-4 text-[11px] text-neutral-400">
          <div className="hidden md:flex items-center gap-1.5 font-mono tabular-nums">
            <Clock className="w-3.5 h-3.5 text-cyan-400" />
            <span>IST: <strong className="text-white">{currentTime}</strong></span>
          </div>
          <span className="hidden sm:inline bg-emerald-500/10 text-emerald-300 border border-emerald-500/25 font-medium px-2.5 py-0.5 rounded-full text-[11px]">
            Portal Synchronized
          </span>
        </div>
      </div>

      {/* ─── 2. OFFICIAL HRTA BRAND & CANDIDATE BANNER ──────────────────── */}
      <header className="sticky top-0 z-40 bg-[#11141B]/85 border-b border-white/[0.08] px-3 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-4 backdrop-blur-2xl">
        
        {/* Logo & Agency Branding */}
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full overflow-hidden border border-cyan-400/30 bg-black shrink-0 flex items-center justify-center shadow-[0_0_16px_rgba(6,182,212,0.2)]">
            <img src="/assets/brand/aegis-orbit-logo.png" alt="HRTA Aegis" className="w-full h-full object-cover" />
          </div>
          <div className="flex flex-col leading-tight">
            <span className="text-white text-base sm:text-lg font-bold tracking-tight whitespace-nowrap">
              HRTA Aegis
            </span>
            <span className="text-[11px] text-neutral-400 hidden sm:inline">
              Autonomous Computer-Based Testing System
            </span>
          </div>
        </div>

        {/* Candidate Dossier Box & Navigation */}
        <div className="flex items-center gap-3 ml-auto">
          <div className="bg-white/[0.04] border border-white/10 rounded-xl px-3 py-1.5 flex items-center gap-2.5 backdrop-blur-md">
            <div className="w-8 h-8 bg-black/60 border border-white/15 rounded-lg overflow-hidden flex items-center justify-center shrink-0">
              {candidatePhoto ? (
                <img src={candidatePhoto} alt="Candidate" className="w-full h-full object-cover" />
              ) : (
                <User className="w-4 h-4 text-neutral-400" />
              )}
            </div>
            <div className="leading-tight text-left">
              <div className="text-[9px] text-neutral-400 uppercase font-bold">Candidate:</div>
              <div className="text-xs font-black text-white uppercase truncate max-w-[130px] sm:max-w-[180px]">
                {candidateName}
              </div>
              <div className="text-[10px] font-mono text-cyan-400">
                Roll: <strong>{candidateAppId}</strong>
              </div>
            </div>
          </div>

          <button
            onClick={() => navigate(`/student/batch/${batchId}/ai`)}
            className="px-3.5 py-2 bg-gradient-to-r from-blue-500/15 via-emerald-500/15 to-transparent hover:from-blue-500/25 hover:via-emerald-500/25 text-white border border-white/15 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-[0_0_15px_rgba(59,130,246,0.15)] group"
            title="Launch AI Doubt Solver"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-400 group-hover:rotate-12 transition-transform" />
            <span className="hidden md:inline font-sans font-semibold">AI Doubt Solver</span>
          </button>

          <button
            onClick={() => navigate('/student/dashboard')}
            className="px-3.5 py-2 bg-white/5 hover:bg-white/10 text-neutral-200 hover:text-white border border-white/15 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-sm"
            title="Return to Student Portal"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Back</span>
          </button>
        </div>
      </header>

      {/* ─── 3. MAIN WORKSPACE CONTAINER ────────────────────────────────── */}
      <main data-aegis-content="" className="aegis-editorial max-w-7xl p-3 sm:p-6 space-y-6 flex-1 relative z-10">

        {/* ─── BATCH DOSSIER INSTITUTIONAL CARD (Apple-Grade Bento Style) ─── */}
        <section aria-label="Batch overview" className="border-y border-white/[0.14] overflow-hidden relative">
          {/* Top Subtle Aurora Accent Line */}
          <div className="h-px bg-gradient-to-r from-blue-500 via-emerald-400 to-transparent" />

          <div className="p-5 sm:p-7 bg-gradient-to-r from-white/[0.025] to-transparent border-b border-white/10">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <span className="bg-white/10 border border-white/15 text-white text-[10px] font-extrabold uppercase px-3 py-1 rounded-full tracking-wider shadow-sm">
                    {batch?.class_name || 'CLASS 12 CBT BATCH'}
                  </span>
                  <span className="bg-white/5 text-cyan-300 border border-white/10 text-[10px] font-bold px-3 py-1 rounded-full flex items-center gap-1">
                    <Hash className="w-3 h-3 text-cyan-400" /> Batch Code: <strong className="font-mono text-white">{batch?.join_code || 'N/A'}</strong>
                  </span>
                  {batch?.is_free ? (
                    <span className="bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[10px] font-bold px-3 py-1 rounded-full">
                      Open Grant Access
                    </span>
                  ) : (
                    <span className="bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 text-[10px] font-bold px-3 py-1 rounded-full flex items-center gap-1">
                      <Lock className="w-3 h-3" /> Enrolled &amp; Verified
                    </span>
                  )}
                </div>

                <h1 data-aegis-title="" className="aegis-display text-3xl sm:text-4xl text-white uppercase">
                  {batch?.title || 'National Assessment Batch Workspace'}
                </h1>
                <p className="text-xs text-neutral-400 mt-1.5 max-w-4xl leading-relaxed">
                  {batch?.description || 'Authentic proctored examination center with timed CBT test papers, daily practice problems (DPP), and institutional advisories.'}
                </p>
              </div>

              {/* Validity Details */}
              <div className="text-left sm:text-right text-xs border-l-2 border-emerald-400/50 pl-3.5 py-1 shrink-0">
                <div className="text-[10px] text-neutral-400 uppercase font-mono tracking-wider font-semibold">Academic Session Window</div>
                <div className="font-bold text-white mt-0.5">
                  {batch?.start_date && !isNaN(new Date(batch.start_date).getTime()) ? new Date(batch.start_date).toLocaleDateString('en-GB') : 'Session Start'} &mdash; {batch?.end_date && !isNaN(new Date(batch.end_date).getTime()) ? new Date(batch.end_date).toLocaleDateString('en-GB') : '2026 Examination'}
                </div>
                <div className="text-[10px] text-emerald-400 font-bold mt-1 flex items-center justify-end gap-1">
                  <CheckCircle2 className="w-3 h-3 text-emerald-400" /> Proctoring Protocol Active
                </div>
              </div>
            </div>
          </div>

          {/* 4 NTA METRIC BLOCKS */}
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-y sm:divide-y-0 divide-white/10 bg-black/25 text-left text-xs text-white">
            <div className="p-4">
              <div className="text-[10px] font-bold uppercase text-neutral-400 tracking-wider">Scheduled CBT Tests</div>
              <div className="text-2xl font-black text-cyan-400 mt-1">{exams.length}</div>
            </div>
            <div className="p-4">
              <div className="text-[10px] font-bold uppercase text-neutral-400 tracking-wider">Study Notes &amp; DPPs</div>
              <div className="text-2xl font-black text-indigo-400 mt-1">{materials.length}</div>
            </div>
            <div className="p-4">
              <div className="text-[10px] font-bold uppercase text-neutral-400 tracking-wider">Advisories &amp; Notices</div>
              <div className="text-2xl font-black text-purple-400 mt-1">{announcements.length}</div>
            </div>
            <div className="p-4">
              <div className="text-[10px] font-bold uppercase text-neutral-400 tracking-wider">Enrolment Status</div>
              <div className="inline-flex items-center gap-1 text-[11px] font-black text-emerald-400 bg-emerald-500/15 px-3 py-1 rounded-full border border-emerald-500/30 mt-1.5">
                <CheckSquare className="w-3 h-3" /> VERIFIED
              </div>
            </div>
          </div>
        </section>

        {/* ─── DEDICATED AI DOUBT SOLVING HERO CARD ─────────────────────── */}
        <section aria-labelledby="batch-ai-heading" className="border-y border-emerald-400/25 bg-emerald-500/[0.025] py-4 sm:py-5 relative overflow-hidden group transition-colors hover:bg-emerald-500/[0.04]">
          <div className="relative z-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-md bg-[#000000] border border-emerald-500/30 flex items-center justify-center shrink-0">
                <Sparkles className="w-6 h-6 text-emerald-400" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-semibold text-emerald-400 uppercase tracking-widest bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-0.5 rounded-full">
                    Academic AI Engine
                  </span>
                  <span className="text-[10px] text-[#94A3B8]">
                    HRTA Proctored Context
                  </span>
                </div>
                <h2 id="batch-ai-heading" className="text-base sm:text-lg font-bold text-white mt-1">
                  Batch AI Doubt Solving &amp; Concept Clearance
                </h2>
                <p className="text-xs text-[#94A3B8] mt-0.5 max-w-xl">
                  Ask deep physics, chemistry, and mathematics questions bound to institutional batch quotas.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 w-full md:w-auto shrink-0">
              <button
                onClick={() => handleTabSelect('ai')}
                className="flex-1 md:flex-initial min-h-[44px] px-4 py-2 bg-white/[0.05] hover:bg-white/[0.1] text-white border border-white/15 font-semibold text-xs rounded-full transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>View In Tab</span>
              </button>
              <button
                onClick={() => navigate(`/student/batch/${batchId}/ai`)}
                className="flex-1 md:flex-initial min-h-[44px] px-5 py-2 bg-white hover:bg-neutral-200 text-black font-semibold text-xs rounded-full transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>Launch Full Page</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </section>

        {/* ─── INSTITUTIONAL PILL TABS BAR ──────────────────────────────── */}
        <nav aria-label="Batch sections" className="border-y border-white/[0.12] py-2 flex flex-wrap items-center justify-between gap-2">
          
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => handleTabSelect('exams')}
              aria-pressed={activeTab === 'exams'}
              className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-full transition-all flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'exams'
                  ? 'bg-white text-black'
                  : 'bg-transparent text-[#94A3B8] hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>CBT Test Papers ({exams.length})</span>
            </button>

            <button
              onClick={() => handleTabSelect('materials')}
              aria-pressed={activeTab === 'materials'}
              className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-full transition-all flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'materials'
                  ? 'bg-white text-black'
                  : 'bg-transparent text-[#94A3B8] hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Notes &amp; DPPs ({materials.length})</span>
            </button>

            <button
              onClick={() => handleTabSelect('announcements')}
              aria-pressed={activeTab === 'announcements'}
              className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-full transition-all flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'announcements'
                  ? 'bg-white text-black'
                  : 'bg-transparent text-[#94A3B8] hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              <span>Notices ({announcements.length})</span>
            </button>

            <button
              onClick={() => handleTabSelect('leaderboard')}
              aria-pressed={activeTab === 'leaderboard'}
              className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-full transition-all flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'leaderboard'
                  ? 'bg-white text-black'
                  : 'bg-transparent text-[#94A3B8] hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <Trophy className="w-3.5 h-3.5" />
              <span>Guidelines</span>
            </button>

            <button
              onClick={() => handleTabSelect('ai')}
              aria-pressed={activeTab === 'ai'}
              className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-full transition-all flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'ai'
                  ? 'bg-white text-black'
                  : 'bg-white/[0.04] text-emerald-300 hover:text-white hover:bg-white/[0.08] border border-emerald-500/25'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI Doubt Solver</span>
            </button>
          </div>

          {/* Quick Search */}
          <div className="relative w-full sm:w-60 px-1">
            <Search className="w-3.5 h-3.5 absolute left-4 top-1/2 -translate-y-1/2 text-[#94A3B8]" />
            <input
              type="text"
              placeholder="Search paper or topic..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full min-h-[40px] bg-[#000000] border border-white/[0.12] rounded-full pl-9 pr-3.5 py-2 text-xs text-white placeholder-[#64748B] focus:outline-none focus:border-emerald-400/60 transition-colors"
            />
          </div>
        </nav>

        {/* ─── TAB 1: CBT TEST PAPERS HUB ─────────────────────────────────── */}
        {activeTab === 'exams' && (
          <div className="space-y-4">
            
            {/* Exam Category Sub-Tabs & Filters */}
            <div className="bg-white/[0.02] border border-white/10 rounded-2xl p-4 shadow-xl space-y-3 backdrop-blur-xl">
              
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* State Pills */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => setExamCategory('active')}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer ${
                      examCategory === 'active'
                        ? 'bg-emerald-600 text-white shadow-[0_0_15px_rgba(16,185,129,0.4)]'
                        : 'bg-white/5 text-neutral-300 hover:text-white hover:bg-white/10 border border-white/10'
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full bg-white animate-ping" />
                    <span>Live / Active Tests ({activeExams.length})</span>
                  </button>

                  <button
                    onClick={() => setExamCategory('upcoming')}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer ${
                      examCategory === 'upcoming'
                        ? 'bg-indigo-600 text-white shadow-[0_0_15px_rgba(99,102,241,0.4)]'
                        : 'bg-white/5 text-neutral-300 hover:text-white hover:bg-white/10 border border-white/10'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>Upcoming ({upcomingExams.length})</span>
                  </button>

                  <button
                    onClick={() => setExamCategory('completed')}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer ${
                      examCategory === 'completed'
                        ? 'bg-cyan-600 text-white shadow-[0_0_15px_rgba(6,182,212,0.4)]'
                        : 'bg-white/5 text-neutral-300 hover:text-white hover:bg-white/10 border border-white/10'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Completed &amp; Evaluated ({completedExams.length})</span>
                  </button>

                  <button
                    onClick={() => setExamCategory('missed')}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer ${
                      examCategory === 'missed'
                        ? 'bg-rose-600 text-white shadow-[0_0_15px_rgba(244,63,94,0.4)]'
                        : 'bg-white/5 text-neutral-300 hover:text-white hover:bg-white/10 border border-white/10'
                    }`}
                  >
                    <AlertCircle className="w-3.5 h-3.5" />
                    <span>Missed / Re-Auth ({missedExams.length})</span>
                  </button>
                </div>

                {/* Dropdown Filters */}
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <div className="flex items-center gap-1 text-neutral-400 font-bold uppercase text-[10px]">
                    <Filter className="w-3 h-3 text-cyan-400" /> Filter:
                  </div>

                  <select
                    value={selectedSubject}
                    onChange={(e) => setSelectedSubject(e.target.value)}
                    className="min-h-[40px] border border-white/[0.12] rounded-full px-3.5 py-1.5 bg-[#000000] text-xs font-semibold text-white focus:outline-none focus:border-emerald-400/60"
                  >
                    <option value="All" className="bg-[#090D16] text-white">All Subjects</option>
                    <option value="Physics" className="bg-[#090D16] text-white">Physics</option>
                    <option value="Chemistry" className="bg-[#090D16] text-white">Chemistry</option>
                    <option value="Mathematics" className="bg-[#090D16] text-white">Mathematics</option>
                    <option value="Biology" className="bg-[#090D16] text-white">Biology</option>
                  </select>

                  <select
                    value={examTypeFilter}
                    onChange={(e) => setExamTypeFilter(e.target.value)}
                    className="min-h-[40px] border border-white/[0.12] rounded-full px-3.5 py-1.5 bg-[#000000] text-xs font-semibold text-white focus:outline-none focus:border-emerald-400/60"
                  >
                    <option value="All" className="bg-[#090D16] text-white">All Test Types</option>
                    <option value="mock" className="bg-[#090D16] text-white">Full Syllabus Mock</option>
                    <option value="dpp" className="bg-[#090D16] text-white">Daily Practice DPP</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Structured Examination Table / List */}
            {currentList.length === 0 ? (
              <div className="bg-white/[0.02] border border-white/10 rounded-2xl p-12 text-center text-neutral-400 shadow-xl backdrop-blur-xl">
                <BookOpen className="w-12 h-12 mx-auto text-neutral-500 mb-2" />
                <h4 className="text-sm font-bold text-white uppercase">No Examinations Found</h4>
                <p className="text-xs text-neutral-400 mt-1 max-w-sm mx-auto">
                  There are currently no {examCategory} examinations scheduled under your selected filters.
                </p>
              </div>
            ) : (
              <div className="bg-white/[0.02] border border-white/10 rounded-2xl shadow-2xl overflow-hidden backdrop-blur-xl">
                <div className="bg-black/70 text-white px-4 py-3 flex items-center justify-between text-xs font-bold uppercase tracking-wider border-b border-white/10">
                  <span>Official Computer Based Test (CBT) Schedule</span>
                  <span className="text-[10px] text-neutral-400 font-mono">
                    Showing {currentList.length} Paper(s)
                  </span>
                </div>

                {/* Desktop Table View */}
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-black/50 border-b border-white/10 text-neutral-400 font-bold uppercase text-[10px] tracking-wider">
                        <th className="py-3 px-3 w-12 text-center">Sl.</th>
                        <th className="py-3 px-4">Test Paper Code &amp; Title</th>
                        <th className="py-3 px-3">Subject / Pattern</th>
                        <th className="py-3 px-3 text-center">Duration</th>
                        <th className="py-3 px-3 text-center">Max Marks</th>
                        <th className="py-3 px-3">Schedule Window</th>
                        <th className="py-3 px-3 text-center">CBT Status</th>
                        <th className="py-3 px-4 text-center">Candidate Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {currentList.map((ex, idx) => (
                        <tr key={ex.id} className="hover:bg-white/[0.03] transition-colors text-neutral-200">
                          <td className="py-3.5 px-3 text-center font-bold text-neutral-400">{idx + 1}</td>
                          <td className="py-3.5 px-4">
                            <div className="font-extrabold text-white text-sm hover:text-cyan-300 transition-colors">{ex.title}</div>
                            <div className="text-[10px] text-neutral-400 line-clamp-1 mt-0.5">
                              {ex.description || 'Full syllabus proctored examination based on official HRTA blueprint.'}
                            </div>
                          </td>
                          <td className="py-3.5 px-3">
                            <span className="bg-white/5 text-cyan-300 font-bold px-2 py-0.5 rounded-lg text-[10px] uppercase border border-white/10 inline-block">
                              {ex.subject_category || 'General'}
                            </span>
                            <div className="text-[10px] text-neutral-400 font-semibold mt-0.5">
                              {ex.exam_type === 'dpp' ? 'Daily DPP' : 'Full Length Mock'}
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-center font-semibold text-neutral-300">
                            {ex.duration_minutes != null ? `${ex.duration_minutes} Mins` : '—'}
                          </td>
                          <td className="py-3.5 px-3 text-center font-semibold text-neutral-300">
                            {ex.total_marks != null ? ex.total_marks : '—'}
                          </td>
                          <td className="py-3.5 px-3 text-[11px] text-neutral-300">
                            <div>
                              Start: <strong className="text-white">
                                {ex.start_datetime && !isNaN(new Date(ex.start_datetime).getTime()) ? new Date(ex.start_datetime).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Open'}
                              </strong>
                            </div>
                            <div className="text-[10px] text-neutral-400 mt-0.5">
                              End: {ex.end_datetime && !isNaN(new Date(ex.end_datetime).getTime()) ? new Date(ex.end_datetime).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Session Close'}
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-center">
                            {examCategory === 'completed' ? (
                              <span className="bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[10px] font-bold px-2.5 py-1 rounded-lg uppercase">
                                Evaluated
                              </span>
                            ) : examCategory === 'upcoming' ? (
                              <span className="bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-bold px-2.5 py-1 rounded-lg uppercase">
                                Scheduled
                              </span>
                            ) : examCategory === 'missed' ? (
                              <span className="bg-rose-500/15 text-rose-400 border border-rose-500/30 text-[10px] font-bold px-2.5 py-1 rounded-lg uppercase">
                                Closed
                              </span>
                            ) : (
                              <span className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 text-[10px] font-black px-2.5 py-1 rounded-lg uppercase inline-flex items-center gap-1 shadow-sm">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" /> Live
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-center">
                            {examCategory === 'completed' ? (
                              <div className="flex items-center justify-center gap-2">
                                <button
                                  onClick={() => navigate(ex.resultId ? `/student/results?resultId=${ex.resultId}` : '/student/results')}
                                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs uppercase rounded-xl transition-all shadow-md cursor-pointer"
                                >
                                  Scorecard
                                </button>
                                {ex.isResultsPublished && (
                                  <button
                                    onClick={() => navigate(`/student/exam/${ex.id}/review?resultId=${ex.resultId}`)}
                                    className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs uppercase rounded-xl transition-all shadow-md flex items-center gap-1 cursor-pointer"
                                  >
                                    <Eye className="w-3 h-3" /> Solutions
                                  </button>
                                )}
                              </div>
                            ) : examCategory === 'upcoming' ? (
                              <span className="text-[11px] font-bold text-neutral-400 uppercase bg-white/5 px-2.5 py-1 rounded-lg border border-white/10">
                                Starts Soon
                              </span>
                            ) : examCategory === 'missed' ? (
                              <button
                                onClick={async () => {
                                  try {
                                    await apiClient('/api/student/request-exam-access', {
                                      method: 'POST',
                                      body: JSON.stringify({ examId: ex.id })
                                    });
                                    toast.success("Late access authorization request submitted to Superadmin.");
                                  } catch (e) {
                                    toast.error(e?.message || "Failed to submit late access request. Please try again.");
                                  }
                                }}
                                className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-500 text-white font-bold text-[11px] uppercase rounded-xl transition-all cursor-pointer shadow-md"
                              >
                                Request Re-Entry
                              </button>
                            ) : (
                              <button
                                onClick={() => navigate(`/student/exam/${ex.id}/login`)}
                                className="min-h-[40px] px-5 py-2 bg-white hover:bg-neutral-200 text-black font-semibold text-xs rounded-full transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <span>Enter Exam</span>
                                <ArrowLeft className="w-3.5 h-3.5 rotate-180" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Responsive Cards */}
                <div className="lg:hidden divide-y divide-white/10 p-3 space-y-3">
                  {currentList.map((ex, idx) => (
                    <div key={ex.id} className="pt-3 first:pt-0 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="text-[10px] font-bold text-neutral-400 uppercase">Test #{idx + 1}</span>
                          <h4 className="font-extrabold text-white text-sm leading-tight">{ex.title}</h4>
                        </div>
                        <span className="bg-white/5 text-cyan-300 text-[10px] font-bold px-2 py-0.5 rounded-lg border border-white/10 shrink-0">
                          {ex.subject_category || 'General'}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px] text-[#94A3B8] bg-[#000000] p-3 rounded-xl border border-white/[0.08]">
                        <div>Duration: <strong className="text-white">{ex.duration_minutes != null ? `${ex.duration_minutes} Mins` : '—'}</strong></div>
                        <div>Max Marks: <strong className="text-white">{ex.total_marks != null ? ex.total_marks : '—'}</strong></div>
                      </div>

                      <div className="pt-1">
                        {examCategory === 'completed' ? (
                          <div className="flex gap-2">
                            <button
                              onClick={() => navigate(ex.resultId ? `/student/results?resultId=${ex.resultId}` : '/student/results')}
                              className="flex-1 min-h-[44px] py-2 bg-white hover:bg-neutral-200 text-black font-semibold text-xs rounded-full text-center transition-colors"
                            >
                              Scorecard
                            </button>
                            {ex.isResultsPublished && (
                              <button
                                onClick={() => navigate(`/student/exam/${ex.id}/review?resultId=${ex.resultId}`)}
                                className="flex-1 min-h-[44px] py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-white font-semibold text-xs rounded-full text-center transition-colors"
                              >
                                Solutions
                              </button>
                            )}
                          </div>
                        ) : examCategory === 'upcoming' ? (
                          <div className="min-h-[44px] flex items-center justify-center py-2 bg-white/[0.04] text-[#94A3B8] font-semibold text-xs rounded-full text-center border border-white/[0.08]">
                            Scheduled • Portal Opens Soon
                          </div>
                        ) : examCategory === 'missed' ? (
                          <button
                            onClick={async () => {
                              try {
                                await apiClient('/api/student/request-exam-access', {
                                  method: 'POST',
                                  body: JSON.stringify({ examId: ex.id })
                                });
                                toast.success("Late access request submitted.");
                              } catch (e) {
                                toast.error(e?.message || "Failed to submit late access request. Please try again.");
                              }
                            }}
                            className="w-full min-h-[44px] py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-amber-500/35 text-amber-300 font-semibold text-xs rounded-full transition-colors"
                          >
                            Request Re-Entry
                          </button>
                        ) : (
                          <button
                            onClick={() => navigate(`/student/exam/${ex.id}/login`)}
                            className="w-full min-h-[44px] py-2.5 bg-white hover:bg-neutral-200 text-black font-semibold text-xs rounded-full text-center transition-colors"
                          >
                            Enter Examination Terminal →
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ─── TAB 2: STUDY NOTES & DPP DOSSIERS ──────────────────────────── */}
        {activeTab === 'materials' && (
          <div className="bg-white/[0.02] border border-white/10 rounded-2xl shadow-2xl overflow-hidden backdrop-blur-xl">
            <div className="bg-black/70 text-white px-4 py-3 flex items-center justify-between text-xs font-bold uppercase tracking-wider border-b border-white/10">
              <span>Academic Modules &amp; Daily Practice Problem (DPP) Repository</span>
              <span className="text-[10px] text-neutral-400 font-mono">
                {filteredMaterials.length} Document(s) Verified
              </span>
            </div>

            {filteredMaterials.length === 0 ? (
              <div className="p-12 text-center text-neutral-400">
                <FileText className="w-12 h-12 mx-auto text-neutral-500 mb-2" />
                <h4 className="text-sm font-bold text-white uppercase">No Academic Notes Uploaded</h4>
                <p className="text-xs text-neutral-400 mt-1 max-w-sm mx-auto">
                  No official course PDFs or DPP modules have been published for this batch yet.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-black/50 border-b border-white/10 text-neutral-400 font-bold uppercase text-[10px] tracking-wider">
                      <th className="py-3 px-3 w-12 text-center">Sl.</th>
                      <th className="py-3 px-4">Document Title &amp; Module</th>
                      <th className="py-3 px-3">Subject</th>
                      <th className="py-3 px-3 text-center">File Format</th>
                      <th className="py-3 px-3">Date Published</th>
                      <th className="py-3 px-4 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-neutral-200">
                    {filteredMaterials.map((m, idx) => (
                      <tr key={m.id} className="hover:bg-white/[0.03] transition-colors">
                        <td className="py-3.5 px-3 text-center font-bold text-neutral-400">{idx + 1}</td>
                        <td className="py-3.5 px-4">
                          <div className="font-bold text-white text-sm">{m.title}</div>
                          <div className="text-[10px] text-neutral-400">Official Course Material • Verified Curriculum</div>
                        </td>
                        <td className="py-3.5 px-3">
                          <span className="bg-white/5 text-cyan-300 font-bold px-2 py-0.5 rounded-lg text-[10px] uppercase border border-white/10">
                            {m.subject_category || 'General'}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 text-center font-mono font-bold text-neutral-300">
                          {m.file_type || 'PDF'}
                        </td>
                        <td className="py-3.5 px-3 text-neutral-300 text-[11px]">
                          {m.created_at && !isNaN(new Date(m.created_at).getTime()) ? new Date(m.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Academic Session 2026'}
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          {sanitizeHrefUrl(m.file_url, { fallback: '' }) ? (
                            <a
                              href={sanitizeHrefUrl(m.file_url, { fallback: '' })}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white font-bold text-xs uppercase rounded-xl transition-all shadow-md"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Download PDF</span>
                            </a>
                          ) : (
                            <span className="text-[11px] text-neutral-500 font-mono">Unavailable</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ─── TAB 3: PUBLIC NOTICES & ADVISORIES ─────────────────────────── */}
        {activeTab === 'announcements' && (
          <div className="space-y-4">
            <div className="bg-black/70 text-white px-4 py-3 rounded-2xl border border-white/10 flex items-center justify-between text-xs font-bold uppercase tracking-wider backdrop-blur-xl">
              <span>National Assessment Examination Directorate &bull; Public Notices &amp; Advisories</span>
              <span className="text-[10px] text-neutral-400 font-mono">{filteredAnnouncements.length} Published</span>
            </div>

            {filteredAnnouncements.length === 0 ? (
              <div className="bg-white/[0.02] border border-white/10 rounded-2xl p-12 text-center text-neutral-400 shadow-xl backdrop-blur-xl">
                <Bell className="w-12 h-12 mx-auto text-neutral-500 mb-2" />
                <h4 className="text-sm font-bold text-white uppercase">No Notices Broadcasted</h4>
                <p className="text-xs text-neutral-400 mt-1 max-w-sm mx-auto">
                  No public circulars or scheduling announcements have been issued for this batch yet.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredAnnouncements.map((a, idx) => (
                  <div key={a.id} className="bg-white/[0.03] border border-white/10 rounded-2xl p-5 shadow-xl space-y-3 backdrop-blur-xl text-white">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                      <div className="flex items-center gap-2">
                        <span className="bg-white/5 text-cyan-300 border border-white/10 text-[10px] font-black px-2.5 py-0.5 rounded-lg uppercase">
                          NOTICE REF #{idx + 101}
                        </span>
                        <span className="text-xs font-bold text-neutral-300 uppercase">
                          Issued By: {a.author_name || 'Superadmin / Controller of Examinations'}
                        </span>
                        {a.target_student_id && (
                          <span className="bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-black px-2 py-0.5 rounded-lg uppercase">
                            Candidate Priority Directive
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono text-neutral-400">
                        Date: {a.created_at && !isNaN(new Date(a.created_at).getTime()) ? new Date(a.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Official Release'}
                      </span>
                    </div>

                    <h3 className="text-base font-extrabold text-white uppercase tracking-tight">
                      {a.title}
                    </h3>

                    <p className="text-xs text-neutral-200 leading-relaxed bg-black/50 border border-white/10 p-3.5 rounded-xl whitespace-pre-wrap">
                      {a.content}
                    </p>

                    {a.file_url && sanitizeHrefUrl(a.file_url, { fallback: '' }) && (
                      <div className="pt-1">
                        <a
                          href={sanitizeHrefUrl(a.file_url, { fallback: '' })}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs font-bold text-cyan-400 hover:text-cyan-300 transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>View Official Attachment / Gazette Circular</span>
                        </a>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ─── TAB 4: MERIT & GUIDELINES ──────────────────────────────────── */}
        {activeTab === 'leaderboard' && (
          <div className="bg-white/[0.03] border border-white/10 rounded-2xl shadow-2xl p-6 space-y-6 backdrop-blur-xl text-white">
            <div className="border-b border-white/10 pb-3">
              <h2 className="text-base sm:text-lg font-black text-white uppercase tracking-wider">
                Official HRTA Scoring System &amp; Examination Code of Conduct
              </h2>
              <p className="text-xs text-neutral-400 mt-1">
                Evaluation standards enforced across all Computer Based Tests (CBT) under the HRTA Examination Directorate.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="bg-white/[0.02] border border-white/10 p-4 rounded-xl space-y-2">
                <div className="font-extrabold text-emerald-400 uppercase flex items-center gap-1.5">
                  <Award className="w-4 h-4 text-emerald-400" /> Exam Marking Scheme
                </div>
                <p className="text-neutral-300 leading-relaxed">
                  Marks awarded for correct answers, partial credit (where applicable), and negative deductions strictly follow each test&apos;s configured marking policy. Unattempted questions receive 0 marks.
                </p>
              </div>

              <div className="bg-white/[0.02] border border-white/10 p-4 rounded-xl space-y-2">
                <div className="font-extrabold text-amber-400 uppercase flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-amber-400" /> Normalization &amp; Percentile
                </div>
                <p className="text-neutral-300 leading-relaxed">
                  Batch rankings are calculated via the standard HRTA Percentile Formula across all active sessions with multi-shift difficulty normalization.
                </p>
              </div>

              <div className="bg-white/[0.02] border border-white/10 p-4 rounded-xl space-y-2">
                <div className="font-extrabold text-rose-400 uppercase flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-rose-400" /> AI Proctoring Protocol
                </div>
                <p className="text-neutral-300 leading-relaxed">
                  Webcam face tracking, tab-switch interception, and background audio sentinels are cryptographically synchronized with the Superadmin Control Room.
                </p>
              </div>
            </div>

            <div className="bg-cyan-500/10 border border-cyan-500/20 p-4 rounded-xl text-xs space-y-1">
              <div className="font-bold text-cyan-300 uppercase">National Ranking Advisory</div>
              <p className="text-neutral-300 leading-relaxed">
                Official scorecards, AIR prediction sheets, and subject-wise percentile distribution become accessible immediately upon the conclusion of each examination cycle under the <strong className="text-white">Scorecard</strong> terminal.
              </p>
            </div>
          </div>
        )}

        {/* ─── TAB 5: BATCH AI DOUBT SOLVER ───────────────────────────────── */}
        {activeTab === 'ai' && (
          <div className="bg-[#000000] border border-white/10 rounded-2xl shadow-2xl overflow-hidden backdrop-blur-xl h-[780px] flex flex-col relative">
            <div className="bg-black/80 border-b border-white/10 px-4 py-2.5 flex items-center justify-between text-xs shrink-0 backdrop-blur-xl">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-cyan-400" />
                <span className="font-semibold text-white">Batch Academic AI Doubt Solver</span>
                <span className="text-[10px] text-neutral-400 hidden sm:inline">&bull; Integrated Workspace Tab</span>
              </div>
              <button
                onClick={() => navigate(`/student/batch/${batchId}/ai`)}
                className="px-3 py-1 bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 hover:text-white rounded-lg font-bold text-[11px] flex items-center gap-1.5 transition-all cursor-pointer shadow-[0_0_10px_rgba(6,182,212,0.15)]"
              >
                <span>Open Dedicated Full Page</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>
            <div className="flex-1 relative overflow-hidden">
              <HRTAChat
                batchId={batchId}
                batchName={batch?.title}
                onExit={() => handleTabSelect('exams')}
              />
            </div>
          </div>
        )}

      </main>

      {/* ─── 4. OFFICIAL HRTA INSTITUTIONAL FOOTER ───────────────────────── */}
      <footer className="mt-auto bg-black/80 border-t border-white/10 text-neutral-400 text-xs py-5 px-4 sm:px-8 backdrop-blur-xl relative z-10">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left">
          <div className="flex items-center gap-2">
            <span className="font-bold text-white">HRTA CBT Batch Examination Workspace</span>
            <span className="text-neutral-600">&bull;</span>
            <span className="text-cyan-400 font-mono">Version 4.2 Proctored</span>
          </div>
          <div className="text-[11px] text-neutral-500">
            &copy; 2026 HRTA AEGIS. All Rights Reserved. National Assessment Protocol.
          </div>
        </div>
      </footer>

    </div>
  );
}
