import React, { useState, useEffect, useMemo, useRef } from "react";
import { useParams, useNavigate, useLocation, Link } from "react-router-dom";
import { 
  CheckCircle2, 
  XCircle, 
  Clock, 
  Award, 
  ChevronLeft, 
  ChevronRight, 
  ZoomIn, 
  Eye, 
  Filter, 
  ArrowLeft, 
  BookOpen, 
  AlertCircle, 
  FileText, 
  Check, 
  X, 
  HelpCircle,
  TrendingUp,
  Percent,
  RotateCcw,
  Sparkles
} from "lucide-react";
import { getAuthToken } from "../../lib/authToken";
import { API_BASE_URL } from "../../lib/api";

const parseOption = (opt) => {
  if (opt === null || opt === undefined) return { text: "", image_url: "", image_public_id: "" };
  if (typeof opt !== "string") {
    if (typeof opt === "object" && !Array.isArray(opt)) {
      return {
        text: opt.text !== undefined && opt.text !== null ? String(opt.text) : "",
        image_url: opt.image_url || "",
        image_public_id: opt.image_public_id || ""
      };
    }
    return { text: String(opt), image_url: "", image_public_id: "" };
  }
  const trimmed = opt.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed);
      return {
        text: parsed.text !== undefined && parsed.text !== null ? String(parsed.text) : "",
        image_url: parsed.image_url || "",
        image_public_id: parsed.image_public_id || ""
      };
    } catch (_) {}
  }
  return { text: opt, image_url: "", image_public_id: "" };
};

const normalizeOptionForComparison = (opt) => {
  const parsed = parseOption(opt);
  const val = parsed.text.trim() || parsed.image_url.trim();
  return val.toLowerCase();
};

const areOptionsEqual = (optA, optB) => {
  if (optA === optB) return true;
  return normalizeOptionForComparison(optA) === normalizeOptionForComparison(optB);
};

const formatSeconds = (sec) => {
  const s = parseInt(sec, 10) || 0;
  if (s <= 0) return "0s";
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
};

export default function ExamReviewInterface() {
  const { examId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();

  const queryParams = new URLSearchParams(location.search);
  const queryResultId = queryParams.get("resultId");
  const queryToken = queryParams.get("token");

  // Main data states
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [exam, setExam] = useState(null);
  const [student, setStudent] = useState(null);
  const [result, setResult] = useState(null);
  const [questions, setQuestions] = useState([]);

  // Active viewing states
  const [activeSection, setActiveSection] = useState("ALL");
  const [currentIdx, setCurrentIdx] = useState(0);
  const [paletteFilter, setPaletteFilter] = useState("all"); // 'all', 'correct', 'incorrect', 'unattempted'
  const [isSidebarOpen, setIsSidebarOpen] = useState(typeof window !== 'undefined' ? window.innerWidth >= 768 : true);
  const [showSolution, setShowSolution] = useState(true);

  // Zoom lightbox state
  const [zoomedImage, setZoomedImage] = useState(null);
  const [zoomScale, setZoomScale] = useState(1);
  const [avatarLoadFailed, setAvatarLoadFailed] = useState(false);

  // Fetch verified review data from secure backend
  useEffect(() => {
    const fetchReviewData = async () => {
      setLoading(true);
      setError(null);

      try {
        const sessionToken = await getAuthToken();
        const headers = {};
        if (sessionToken) {
          headers["Authorization"] = `Bearer ${sessionToken}`;
        }

        const urlParams = new URLSearchParams();
        if (queryResultId) urlParams.append("resultId", queryResultId);
        if (queryToken) urlParams.append("token", queryToken);

        const response = await fetch(
          `${API_BASE_URL}/api/student/exams/${examId}/review?${urlParams.toString()}`,
          { headers }
        );

        const data = await response.json();

        if (!response.ok || !data.success) {
          throw new Error(data.error || "Failed to load examination paper review.");
        }

        setExam(data.exam);
        setStudent(data.student);
        setResult(data.result);
        setQuestions(data.questions || []);

        // Detect sections from questions
        if (data.questions && data.questions.length > 0) {
          const firstSec = (data.questions[0].topic || data.exam?.subject || "Section A").toUpperCase().trim();
          setActiveSection(firstSec);
        }
      } catch (err) {
        console.error("Failed to load review data:", err);
        setError(err.message || "An unexpected error occurred while fetching the exam paper.");
      } finally {
        setLoading(false);
      }
    };

    fetchReviewData();
  }, [examId, queryResultId, queryToken]);

  // Section list extracted from questions
  const sections = useMemo(() => {
    if (!questions || questions.length === 0) return [];
    const secSet = new Set();
    questions.forEach((q) => {
      const sec = (q.topic || exam?.subject || "Section A").toUpperCase().trim();
      secSet.add(sec);
    });
    return Array.from(secSet);
  }, [questions, exam]);

  // Overall Statistics computed from question evaluation
  const stats = useMemo(() => {
    let totalScore = 0;
    let maxScore = 0;
    let correctCount = 0;
    let incorrectCount = 0;
    let unattemptedCount = 0;
    let totalTimeSec = 0;

    questions.forEach((q) => {
      const isDropped = q?.status === 'dropped' || Boolean(q?.is_dropped);
      const marks = q.marks_awarded || 0;
      totalScore += marks;
      if (!isDropped) {
        maxScore += (q.positive_marks_effective || 4);
      }
      totalTimeSec += (q.time_spent_seconds || 0);

      if (!q.is_attempted) {
        unattemptedCount++;
      } else if (!isDropped) {
        if (q.is_correct) {
          correctCount++;
        } else {
          incorrectCount++;
        }
      }
    });

    const accuracy = (correctCount + incorrectCount) > 0
      ? Math.round((correctCount / (correctCount + incorrectCount)) * 100)
      : null;

    return {
      totalScore: result?.total_score !== undefined ? result.total_score : totalScore,
      maxScore: result?.total_marks !== undefined ? result.total_marks : maxScore,
      correctCount,
      incorrectCount,
      unattemptedCount,
      totalTimeFormatted: formatSeconds(totalTimeSec),
      accuracy: result?.accuracy != null ? result.accuracy : accuracy
    };
  }, [questions, result]);

  // Active question object
  const current = questions[currentIdx] || null;

  // Filtered questions based on active section and palette filter
  const activeSectionQuestions = useMemo(() => {
    return questions.filter((q) => {
      const sec = (q.topic || exam?.subject || "Section A").toUpperCase().trim();
      if (activeSection !== "ALL" && sec !== activeSection) return false;
      return true;
    });
  }, [questions, activeSection, exam]);

  const paletteFilteredQuestions = useMemo(() => {
    return activeSectionQuestions.filter((q) => {
      const isDropped = q?.status === "dropped" || Boolean(q?.is_dropped);
      if (paletteFilter === "correct") return !isDropped && q.is_attempted && q.is_correct;
      if (paletteFilter === "incorrect") return !isDropped && q.is_attempted && !q.is_correct;
      if (paletteFilter === "unattempted") return !q.is_attempted;
      return true;
    });
  }, [activeSectionQuestions, paletteFilter]);

  // Loading state
  if (loading) {
    return (
      <div data-aegis-screen="" className="min-h-screen flex flex-col items-center justify-center bg-[#0C0D10] text-white select-none px-4 text-center">
        <div className="w-11 h-11 mb-4 rounded-full border-2 border-white/15 border-t-blue-400 animate-spin" />
        <span className="tracking-wider text-xs font-bold uppercase text-white">Loading Examination Review Terminal...</span>
        <span className="text-xs text-slate-400 mt-1.5 font-mono">Retrieving verified answer keys, timings &amp; derivations</span>
      </div>
    );
  }

  // Error state
  if (error || !exam || questions.length === 0) {
    return (
      <div data-aegis-screen="" className="min-h-screen flex flex-col items-center justify-center bg-[#0C0D10] text-white p-6 text-center select-none">
        <div className="w-full max-w-md bg-[#141518] border border-white/[0.08] rounded-3xl p-8 flex flex-col items-center">
          <div className="w-14 h-14 bg-red-500/10 border border-red-500/25 text-red-400 rounded-2xl flex items-center justify-center mb-4">
            <AlertCircle className="w-7 h-7" />
          </div>
          <h2 className="text-lg font-bold text-white mb-2">Access Restricted / Paper Unavailable</h2>
          <p className="text-sm text-slate-400 mb-6 leading-relaxed">
            {error || "No questions or solutions are available for this examination."}
          </p>
          <button
            onClick={() => navigate(queryResultId ? `/student/results?resultId=${queryResultId}` : "/student/dashboard")}
            className="min-h-[44px] bg-white hover:bg-neutral-200 text-black px-7 py-2.5 rounded-full font-semibold transition-colors cursor-pointer text-xs"
          >
            Back to Scorecard / Dashboard
          </button>
        </div>
      </div>
    );
  }

  // Parse correct answers array for current question
  let correctOptionList = [];
  try {
    const parsed = JSON.parse(current.correct_answer);
    correctOptionList = Array.isArray(parsed) ? parsed : [parsed];
  } catch (_) {
    if (current.correct_answer) correctOptionList = [current.correct_answer];
  }

  // Parse options list
  let optionList = [];
  if (Array.isArray(current.options)) {
    optionList = current.options;
  } else if (typeof current.options === "string") {
    try {
      const parsed = JSON.parse(current.options);
      optionList = Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      optionList = [];
    }
  }

  const qType = current.question_type || current.type || "mcq_single";
  const isNumerical = qType === "numerical_integer" || qType === "numerical_decimal" || qType === "numerical";
  const isSubjective = qType === "subjective" || qType === "descriptive" || qType === "short" || qType === "long_answer";

  // Check if option is selected by student
  const isOptionChosenByStudent = (opt) => {
    if (!current.student_answer) return false;
    if (Array.isArray(current.student_answer)) {
      return current.student_answer.some((s) => areOptionsEqual(s, opt));
    }
    return areOptionsEqual(current.student_answer, opt);
  };

  // Check if option is official correct answer
  const isOptionCorrect = (opt) => {
    return correctOptionList.some((c) => areOptionsEqual(c, opt));
  };

  return (
    <div data-aegis-screen="" className="aegis-exam-review h-screen flex flex-col bg-[#0C0D10] text-white font-sans select-none overflow-hidden">

      {/* 1. TOP NAV BAR (Obsidian Distraction-Free Header) */}
      <div className="bg-[#141518] text-white py-2 px-3 md:px-6 flex justify-between items-center gap-2 border-b border-white/[0.08] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/assets/brand/aegis-orbit-logo.png"
            alt="HRTA Aegis"
            className="h-8 w-8 object-cover bg-black rounded-full border border-cyan-400/30 shrink-0"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs md:text-sm font-bold tracking-tight text-white truncate">HRTA AEGIS — Paper Review</span>
              <span className="hidden sm:inline-flex bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full tracking-wider shrink-0">
                Solutions Mode
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate hidden sm:block">
              {exam?.title || "Examination"} • {student?.full_name || "Candidate"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden lg:flex items-center gap-2 mr-1">
            <div className="bg-black border border-white/[0.08] rounded-xl px-3 py-1.5 text-right">
              <span className="block text-[9px] text-slate-400 font-semibold uppercase">Score</span>
              <span className="font-bold text-white text-xs font-mono">
                <span className={stats.totalScore >= 0 ? "text-emerald-400" : "text-red-400"}>
                  {stats.totalScore > 0 ? `+${stats.totalScore}` : stats.totalScore}
                </span>
                <span className="text-slate-500"> / {stats.maxScore}</span>
              </span>
            </div>
            <div className="bg-black border border-white/[0.08] rounded-xl px-3 py-1.5 text-right">
              <span className="block text-[9px] text-slate-400 font-semibold uppercase">Accuracy</span>
              <span className="font-bold text-cyan-400 text-xs font-mono">{stats.accuracy != null ? `${stats.accuracy}%` : '—'}</span>
            </div>
          </div>

          {queryResultId && (
            <button
              onClick={() => navigate(`/student/results?resultId=${queryResultId}${queryToken ? `&token=${queryToken}` : ''}`)}
              className="min-h-[44px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 px-3.5 py-2 text-white font-semibold flex items-center gap-1.5 rounded-full transition-colors text-xs cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Scorecard</span>
            </button>
          )}
          <button
            onClick={() => navigate("/student/dashboard")}
            className="min-h-[44px] bg-white hover:bg-neutral-200 px-4 py-2 text-black font-semibold flex items-center gap-1.5 rounded-full transition-colors text-xs cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Dashboard</span>
          </button>
        </div>
      </div>

      {/* 2. CANDIDATE METADATA STRIP */}
      <div className="bg-black border-b border-white/[0.08] px-3 md:px-6 py-2 flex flex-wrap justify-between items-center gap-3 text-xs shrink-0">
        <div className="flex items-center gap-3 flex-1 min-w-0">
          <div className="w-9 h-9 bg-[#090D16] border border-white/15 rounded-xl overflow-hidden flex items-center justify-center shrink-0">
            {(() => {
              const candidatePhoto = student?.photo_url || student?.snapshot_url || student?.avatar_url || student?.profile_photo_url || student?.passport_photo_url;
              return candidatePhoto && !avatarLoadFailed ? (
                <img
                  src={candidatePhoto}
                  alt="Candidate"
                  crossOrigin="anonymous"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                  onError={() => setAvatarLoadFailed(true)}
                />
              ) : (
                <span className="text-slate-300 font-bold text-sm">
                  {student?.full_name?.charAt(0) || "C"}
                </span>
              );
            })()}
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-slate-400 min-w-0">
            <span className="truncate">
              Candidate: <strong className="text-white uppercase">{student?.full_name || "CANDIDATE"}</strong>
            </span>
            <span className="font-mono">
              ID:{" "}
              <strong className="text-slate-200">
                {(() => {
                  const isUuid = (val) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val || '').trim());
                  const raw = student?.application_id || sessionStorage.getItem('appId') || sessionStorage.getItem('application_id');
                  if (raw && !isUuid(raw)) return raw;
                  const uid = student?.id || '';
                  const suffix = uid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase();
                  return suffix ? `HRTA-${suffix}` : 'HRTA-STUDENT';
                })()}
              </strong>
            </span>
            <span className="hidden md:inline truncate">
              Exam: <strong className="text-white">{exam?.title || "Exam"}</strong>
            </span>
            <span className="bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-mono font-semibold px-2.5 py-0.5 rounded-full text-[10px]">
              Evaluated • Attempt #{result?.attempt_number || 1}
            </span>
          </div>
        </div>
      </div>

      {/* 3. SPLIT WORKSPACE — Distraction-Free Pure #000000 / #090D16 Surface */}
      <div className="flex flex-1 overflow-hidden p-2 md:p-3 gap-3 relative bg-black">

        {/* Left Column: Question Area & Solutions (ZERO ambient glow behind questions) */}
          <div className={`bg-[#090D16] border-y border-white/[0.12] flex flex-col overflow-hidden transition-[width] duration-200 w-full ${
          isSidebarOpen ? "md:w-2/3 lg:w-3/4" : ""
        }`}>

          {/* Section Selector Pill Tabs */}
          {sections.length > 1 && (
            <nav aria-label="Question sections" className="flex items-center gap-1.5 bg-black border-b border-white/[0.08] px-3 py-2 shrink-0 overflow-x-auto">
              {sections.map((sec) => (
                <button
                  key={sec}
                  onClick={() => {
                    setActiveSection(sec);
                    const firstIdx = questions.findIndex(
                      (q) => (q.topic || exam?.subject || "Section A").toUpperCase().trim() === sec
                    );
                    if (firstIdx !== -1) setCurrentIdx(firstIdx);
                  }}
                  aria-current={activeSection === sec ? "page" : undefined}
                  className={`min-h-[38px] px-4 py-1.5 border-b-2 text-xs font-semibold transition-colors uppercase tracking-wide cursor-pointer whitespace-nowrap ${
                    activeSection === sec
                      ? "text-white border-cyan-300"
                      : "bg-transparent hover:bg-white/[0.04] text-slate-400 border-transparent"
                  }`}
                >
                  {sec}
                </button>
              ))}
            </nav>
          )}

          {/* Question Status Header Bar */}
          <div className="bg-black border-b border-white/[0.08] px-4 py-2.5 text-xs flex flex-wrap justify-between items-center gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <span className="font-bold text-white uppercase tracking-wide">{activeSection}</span>
              <span className="text-white/25">|</span>
              <span className="text-slate-400 font-mono">Q. {currentIdx + 1} / {questions.length}</span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {(current?.status === 'dropped' || current?.is_dropped) ? (
                <span className="bg-amber-500/20 text-amber-300 border border-amber-500/35 font-bold px-2.5 py-1 rounded-full text-[11px]">
                  Dropped Question ({current.marks_awarded > 0 ? `+${current.marks_awarded}` : current.marks_awarded ?? 0})
                </span>
              ) : current.is_attempted ? (
                current.is_correct ? (
                  <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 font-bold px-2.5 py-1 rounded-full text-[11px] flex items-center gap-1">
                    <Check className="w-3.5 h-3.5 stroke-[3]" /> Correct ({current.marks_awarded > 0 ? `+${current.marks_awarded}` : current.marks_awarded})
                  </span>
                ) : (
                  <span className="bg-red-500/20 text-red-300 border border-red-500/35 font-bold px-2.5 py-1 rounded-full text-[11px] flex items-center gap-1">
                    <X className="w-3.5 h-3.5 stroke-[3]" /> Incorrect ({current.marks_awarded > 0 ? `+${current.marks_awarded}` : current.marks_awarded})
                  </span>
                )
              ) : (
                <span className="bg-white/[0.06] text-slate-300 border border-white/15 font-semibold px-2.5 py-1 rounded-full text-[11px]">
                  Unattempted (0)
                </span>
              )}

              <span className="bg-white/[0.05] border border-white/10 text-slate-300 font-mono text-[11px] px-2.5 py-1 rounded-full flex items-center gap-1">
                <Clock className="w-3 h-3 text-cyan-400" />
                {formatSeconds(current.time_spent_seconds)}
              </span>

              <button
                type="button"
                onClick={() => setIsSidebarOpen(!isSidebarOpen)}
                className="flex md:hidden items-center gap-1.5 min-h-[44px] bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 px-3.5 py-1.5 rounded-full text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                <Filter className="w-3.5 h-3.5" />
                {isSidebarOpen ? "Hide Palette" : "Palette"}
              </button>
            </div>
          </div>

          {/* Question Text & Content Area — Pure High-Contrast Reading Surface */}
          <div className="flex-1 p-4 md:p-6 overflow-y-auto space-y-5 bg-[#090D16]">

            {/* Question Prompt */}
            <div>
              <div className="flex flex-wrap justify-between items-center gap-2 border-b border-white/[0.08] pb-3 mb-4">
                <h3 className="font-bold text-base md:text-lg text-white">
                  Question {currentIdx + 1}
                </h3>
                <span className="text-[11px] text-slate-400 font-semibold uppercase tracking-wider bg-black px-3 py-1 rounded-full border border-white/[0.08]">
                  {current.topic || exam?.subject || "General"} • {qType.replace(/_/g, " ")}
                </span>
              </div>

              <div className="text-sm md:text-[15px] font-normal text-slate-100 whitespace-pre-wrap leading-relaxed">
                {current.question_text}
              </div>
            </div>

            {/* Attached Graphic Image */}
            {current.image_url && current.image_url !== "null" && current.image_url.trim() !== "" && (
              <div className="my-4 text-center border border-white/[0.08] p-3 bg-black mx-auto rounded-2xl max-w-xl">
                <div
                  className="relative inline-block cursor-zoom-in group"
                  onClick={() => { setZoomedImage(current.image_url); setZoomScale(1); }}
                  title="Click to zoom graphic"
                >
                  <img
                    src={current.image_url}
                    alt="Question Diagram"
                    className="max-w-full max-h-72 object-contain mx-auto rounded-lg block bg-white p-1"
                  />
                  <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 transition-all rounded-lg flex items-center justify-center">
                    <span className="opacity-0 group-hover:opacity-100 transition-opacity bg-black/85 text-white text-xs font-semibold px-3.5 py-1.5 rounded-full border border-white/15 flex items-center gap-1.5">
                      <ZoomIn className="w-3.5 h-3.5" /> Click to Zoom
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Lightbox for zooming diagrams */}
            {zoomedImage && (
              <div
                className="fixed inset-0 z-[9999] bg-black/95 flex items-center justify-center p-4"
                onClick={() => setZoomedImage(null)}
              >
                <div className="absolute top-4 right-4 flex items-center gap-2 z-20">
                  <button
                    onClick={(e) => { e.stopPropagation(); setZoomScale(s => Math.min(s + 0.25, 4)); }}
                    className="bg-white/15 hover:bg-white/25 text-white font-bold w-11 h-11 rounded-full text-lg cursor-pointer"
                  >+</button>
                  <button
                    onClick={(e) => { e.stopPropagation(); setZoomScale(s => Math.max(s - 0.25, 0.5)); }}
                    className="bg-white/15 hover:bg-white/25 text-white font-bold w-11 h-11 rounded-full text-lg cursor-pointer"
                  >−</button>
                  <button
                    onClick={() => setZoomedImage(null)}
                    className="bg-red-600 hover:bg-red-500 text-white font-bold w-11 h-11 rounded-full text-sm cursor-pointer ml-1"
                  >✕</button>
                </div>
                <img
                  src={zoomedImage}
                  alt="Zoomed Graphic"
                  style={{ transform: `scale(${zoomScale})` }}
                  className="max-w-full max-h-full object-contain transition-transform duration-150 bg-white rounded-xl p-2"
                  onClick={(e) => e.stopPropagation()}
                />
              </div>
            )}

            {/* OPTIONS COMPARISON SECTION */}
            <div className="border-t border-white/[0.08] pt-5 space-y-3">
              <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-2">
                {isSubjective ? "Subjective Response & Evaluation Rubric" : "Options & Candidate Evaluation"}
              </div>

              {isSubjective ? (
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl border bg-black border-white/[0.08]">
                    <div className="text-[11px] font-semibold uppercase mb-2 text-slate-400">Your Typed Response</div>
                    <div className="text-sm text-slate-100 whitespace-pre-wrap bg-[#090D16] p-3.5 rounded-xl border border-white/[0.08]">
                      {typeof current.student_answer === "object" && current.student_answer?.text
                        ? current.student_answer.text
                        : (typeof current.student_answer === "string" && current.student_answer.trim()
                            ? current.student_answer
                            : <span className="text-slate-500 italic">No typed response submitted</span>)}
                    </div>
                  </div>

                  {Array.isArray(current.student_answer?.images) && current.student_answer.images.length > 0 && (
                    <div className="p-4 rounded-2xl border bg-black border-white/[0.08]">
                      <div className="text-[11px] font-semibold uppercase mb-2 text-slate-400">
                        Uploaded Handwritten Pages ({current.student_answer.images.length})
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        {current.student_answer.images.map((img, i) => {
                          const imgSrc = typeof img === "string" ? img : (img?.secure_url || img?.url || "");
                          if (!imgSrc) return null;
                          return (
                            <div
                              key={img?.id || i}
                              onClick={() => { setZoomedImage(imgSrc); setZoomScale(1); }}
                              className="bg-[#090D16] p-2 rounded-xl border border-white/[0.08] cursor-zoom-in flex flex-col items-center gap-1.5 hover:border-cyan-500/40 transition-colors"
                            >
                              <img
                                src={imgSrc}
                                alt={`Uploaded Page ${img?.page_number || i + 1}`}
                                className="max-h-36 w-full object-contain rounded-lg bg-white p-1"
                              />
                              <span className="text-[11px] font-mono text-cyan-300">Page {img?.page_number || i + 1} (Tap to zoom)</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {(current.model_answer || current.correct_answer) && (
                    <div className="p-4 rounded-2xl border bg-emerald-500/10 border-emerald-500/35">
                      <div className="text-[11px] font-semibold uppercase mb-1.5 text-emerald-300">Evaluation Rubric / Model Answer</div>
                      <div className="text-sm text-emerald-100 whitespace-pre-wrap">
                        {current.model_answer || current.correct_answer}
                      </div>
                    </div>
                  )}
                </div>
              ) : isNumerical ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className={`p-4 rounded-2xl border ${
                    !current.is_attempted
                      ? "bg-black border-white/[0.08]"
                      : current.is_correct
                        ? "bg-emerald-500/10 border-emerald-500/40"
                        : "bg-red-500/10 border-red-500/40"
                  }`}>
                    <div className="text-[11px] font-semibold uppercase mb-1.5 text-slate-400">Candidate's Entered Value</div>
                    <div className="text-lg font-bold font-mono text-white">
                      {current.is_attempted ? current.student_answer : <span className="text-slate-500 text-sm font-sans font-medium">Not Attempted</span>}
                    </div>
                    <div className="mt-2 text-xs font-semibold">
                      {current.is_attempted ? (
                        current.is_correct ? (
                          <span className="text-emerald-400 flex items-center gap-1"><Check className="w-3.5 h-3.5" /> Correct Answer</span>
                        ) : (
                          <span className="text-red-400 flex items-center gap-1"><X className="w-3.5 h-3.5" /> Incorrect Answer</span>
                        )
                      ) : (
                        <span className="text-slate-400">Unattempted (0 Marks)</span>
                      )}
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl border bg-emerald-500/10 border-emerald-500/40">
                    <div className="text-[11px] font-semibold uppercase mb-1.5 text-emerald-300">Official Correct Value / Range</div>
                    <div className="text-lg font-bold font-mono text-emerald-200">
                      {current.correct_answer || "N/A"}
                    </div>
                    <div className="mt-2 text-xs font-semibold text-emerald-400 flex items-center gap-1">
                      <Check className="w-3.5 h-3.5 stroke-[3]" /> Official Key Verified
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {optionList.map((opt, idx) => {
                    const parsed = parseOption(opt);
                    const letter = String.fromCharCode(65 + idx);
                    const isSelected = isOptionChosenByStudent(opt);
                    const isCorrect = isOptionCorrect(opt);

                    let cardBg = "bg-black border-white/[0.08] text-slate-200";
                    let badge = null;

                    if (isCorrect && isSelected) {
                      cardBg = "bg-emerald-500/15 border-emerald-500/50 text-white";
                      badge = (
                        <span className="bg-emerald-500 text-black text-[10px] font-bold uppercase px-2.5 py-1 rounded-full flex items-center gap-1">
                          <Check className="w-3 h-3 stroke-[3]" /> Your Answer (Correct)
                        </span>
                      );
                    } else if (isCorrect && !isSelected) {
                      cardBg = "bg-emerald-500/10 border-emerald-500/40 border-dashed text-emerald-100";
                      badge = (
                        <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-semibold uppercase px-2.5 py-1 rounded-full flex items-center gap-1">
                          <Check className="w-3 h-3" /> Official Correct Answer
                        </span>
                      );
                    } else if (!isCorrect && isSelected) {
                      cardBg = "bg-red-500/15 border-red-500/50 text-red-100";
                      badge = (
                        <span className="bg-red-500 text-white text-[10px] font-bold uppercase px-2.5 py-1 rounded-full flex items-center gap-1">
                          <X className="w-3 h-3 stroke-[3]" /> Your Answer (Incorrect)
                        </span>
                      );
                    }

                    return (
                      <div
                        key={idx}
                        className={`p-3.5 md:p-4 rounded-2xl border transition-colors flex flex-col sm:flex-row sm:items-start gap-3 ${cardBg}`}
                      >
                        <div className="flex items-start gap-3 flex-1 min-w-0">
                          <div className={`w-7 h-7 rounded-lg flex items-center justify-center font-bold text-xs shrink-0 ${
                            isCorrect
                              ? "bg-emerald-500 text-black"
                              : isSelected
                                ? "bg-red-500 text-white"
                                : "bg-white/[0.08] text-slate-300"
                          }`}>
                            {letter}
                          </div>

                          <div className="flex-1 text-sm font-medium pt-0.5 min-w-0 break-words">
                            {parsed.text && <span>{parsed.text}</span>}
                            {parsed.image_url && (
                              <img
                                src={parsed.image_url}
                                alt={`Option ${letter}`}
                                className="max-h-28 object-contain mt-2 rounded-lg border border-white/10 bg-white p-1"
                              />
                            )}
                          </div>
                        </div>

                        {badge && <div className="shrink-0 self-start">{badge}</div>}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* STEP-BY-STEP DETAILED SOLUTION & EXPLANATION CARD */}
            <div className="mt-6 bg-black text-white rounded-2xl p-5 border border-white/[0.08] space-y-3">
              <div className="flex flex-wrap justify-between items-center gap-3 border-b border-white/[0.08] pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-emerald-500/15 border border-emerald-500/25 rounded-xl text-emerald-400">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="font-bold text-sm md:text-base text-white">
                      Step-by-Step Solution & Derivation
                    </h4>
                    <span className="text-[11px] text-slate-400">Official Examination Review Notes</span>
                  </div>
                </div>

                <button
                  onClick={() => setShowSolution(!showSolution)}
                  className="min-h-[44px] text-xs font-semibold text-white transition-colors cursor-pointer bg-white/[0.05] hover:bg-white/[0.1] px-4 py-2 rounded-full border border-white/15"
                >
                  {showSolution ? "Collapse" : "Expand Solution"}
                </button>
              </div>

              {showSolution && (
                <div className="space-y-4 pt-1 text-xs md:text-sm leading-relaxed text-slate-200">
                  {current.solution || current.explanation ? (
                    <div className="whitespace-pre-wrap font-sans bg-[#090D16] p-4 rounded-xl border border-white/[0.08]">
                      {current.solution || current.explanation}
                    </div>
                  ) : (
                    <div className="text-slate-400 bg-[#090D16] p-4 rounded-xl border border-white/[0.08] text-center text-xs">
                      No written step-by-step derivation was provided for this question yet.
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-2 border-t border-white/[0.08] text-[11px] font-mono">
                    <span className="bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 px-3 py-1 rounded-full">
                      Marks: {current.marks_awarded > 0 ? `+${current.marks_awarded}` : current.marks_awarded}
                    </span>
                    <span className="bg-cyan-500/15 text-cyan-300 border border-cyan-500/25 px-3 py-1 rounded-full">
                      Time on Q: {formatSeconds(current.time_spent_seconds)}
                    </span>
                    <span className="bg-white/[0.06] text-slate-300 border border-white/10 px-3 py-1 rounded-full">
                      Topic: {current.topic || "Core Syllabus"}
                    </span>
                  </div>
                </div>
              )}
            </div>

          </div>

          {/* Bottom Action / Navigation Bar */}
          <div className="bg-black px-4 py-3 border-t border-white/[0.08] flex justify-between items-center gap-3 shrink-0">
            <button
              onClick={() => setCurrentIdx(prev => Math.max(0, prev - 1))}
              disabled={currentIdx === 0}
              className="min-h-[44px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-white px-4 md:px-5 py-2 text-xs font-semibold rounded-full transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5"
            >
              <ChevronLeft className="w-4 h-4" /> Previous
            </button>

            <span className="text-xs font-mono text-slate-400 hidden sm:inline">
              Question {currentIdx + 1} of {questions.length}
            </span>

            <button
              onClick={() => setCurrentIdx(prev => Math.min(questions.length - 1, prev + 1))}
              disabled={currentIdx === questions.length - 1}
              className="min-h-[44px] bg-white hover:bg-neutral-200 text-black px-5 md:px-6 py-2 text-xs font-semibold rounded-full transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5"
            >
              Next <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mobile Backdrop for Collapsible Bottom-Sheet Question Palette */}
        {isSidebarOpen && (
          <div
            onClick={() => setIsSidebarOpen(false)}
            className="fixed inset-0 bg-black/75 backdrop-blur-xs z-30 md:hidden"
          />
        )}

        {/* Right Column (Desktop) / Collapsible Bottom-Sheet (Mobile): Question Palette & Filters */}
        <div className={`bg-[#090D16] border border-white/[0.08] p-4 flex flex-col shrink-0 transition-transform duration-300 fixed md:relative inset-x-0 bottom-0 md:inset-auto z-40 md:z-auto rounded-t-3xl md:rounded-2xl max-h-[82vh] md:max-h-none md:h-auto ${
          isSidebarOpen
            ? "translate-y-0 md:w-80 opacity-100"
            : "translate-y-full md:translate-y-0 md:hidden pointer-events-none md:pointer-events-auto"
        }`}>
          {/* Mobile sheet drag indicator */}
          <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-3 md:hidden" />

          <div className="flex justify-between items-center border-b border-white/[0.08] pb-3 mb-3">
            <h4 className="font-bold text-xs uppercase text-white tracking-wider">
              Question Palette & Filters
            </h4>
            <button
              onClick={() => setIsSidebarOpen(false)}
              className="flex md:hidden items-center justify-center min-w-[44px] min-h-[44px] -mr-2 text-slate-400 hover:text-white rounded-full cursor-pointer"
              aria-label="Close palette"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* PALETTE FILTER PILLS */}
          <div className="grid grid-cols-2 gap-2 mb-3">
            <button
              onClick={() => setPaletteFilter("all")}
              className={`min-h-[40px] px-3 py-1.5 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                paletteFilter === "all"
                  ? "bg-white text-black"
                  : "bg-white/[0.05] hover:bg-white/[0.1] text-slate-300 border border-white/10"
              }`}
            >
              All ({activeSectionQuestions.length})
            </button>
            <button
              onClick={() => setPaletteFilter("correct")}
              className={`min-h-[40px] px-3 py-1.5 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                paletteFilter === "correct"
                  ? "bg-emerald-500 text-black"
                  : "bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/25"
              }`}
            >
              Correct ({stats.correctCount})
            </button>
            <button
              onClick={() => setPaletteFilter("incorrect")}
              className={`min-h-[40px] px-3 py-1.5 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                paletteFilter === "incorrect"
                  ? "bg-red-500 text-white"
                  : "bg-red-500/10 hover:bg-red-500/20 text-red-300 border border-red-500/25"
              }`}
            >
              Incorrect ({stats.incorrectCount})
            </button>
            <button
              onClick={() => setPaletteFilter("unattempted")}
              className={`min-h-[40px] px-3 py-1.5 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                paletteFilter === "unattempted"
                  ? "bg-slate-200 text-black"
                  : "bg-white/[0.05] hover:bg-white/[0.1] text-slate-400 border border-white/10"
              }`}
            >
              Skipped ({stats.unattemptedCount})
            </button>
          </div>

          {/* STATUS LEGEND GRID */}
          <div className="border border-white/[0.08] rounded-xl p-3 mb-3 bg-black text-[11px] space-y-2">
            <div className="font-semibold text-slate-400 uppercase tracking-wider text-[10px]">
              Legend
            </div>
            <div className="grid grid-cols-2 gap-2 text-slate-300">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 bg-emerald-500 text-black rounded-md flex items-center justify-center font-bold text-[10px]">✓</span>
                <span>Correct (+{exam?.correct_marks ?? 4})</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 bg-red-500 text-white rounded-md flex items-center justify-center font-bold text-[10px]">✗</span>
                <span>Incorrect (-{exam?.negative_marks ?? 1})</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 bg-white/[0.08] text-slate-300 border border-white/15 rounded-md flex items-center justify-center font-bold text-[10px]">0</span>
                <span>Skipped</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 border-2 border-white bg-black rounded-md flex items-center justify-center font-bold text-white text-[10px]">•</span>
                <span>Active</span>
              </div>
            </div>
          </div>

          <div className="font-semibold text-[11px] uppercase text-slate-400 mb-2 tracking-wider flex justify-between">
            <span>{activeSection}</span>
            <span className="font-mono text-slate-300">{paletteFilteredQuestions.length} Qs</span>
          </div>

          {/* Question Buttons Palette Grid */}
          <div className="flex-1 overflow-y-auto border border-white/[0.08] p-2.5 bg-black rounded-xl">
            <div className="grid grid-cols-5 gap-2">
              {questions.map((q, i) => {
                const qSec = (q.topic || exam?.subject || "Section A").toUpperCase().trim();
                if (activeSection !== "ALL" && qSec !== activeSection) return null;

                const isDropped = q?.status === "dropped" || Boolean(q?.is_dropped);
                if (paletteFilter === "correct" && (isDropped || !q.is_attempted || !q.is_correct)) return null;
                if (paletteFilter === "incorrect" && (isDropped || !q.is_attempted || q.is_correct)) return null;
                if (paletteFilter === "unattempted" && q.is_attempted) return null;

                const isCurrent = currentIdx === i;

                let btnStyle = "bg-white/[0.05] text-slate-300 border-white/10 hover:bg-white/[0.12]";
                if (q.is_attempted) {
                  if (q.is_correct) {
                    btnStyle = "bg-emerald-500/20 text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/30";
                  } else {
                    btnStyle = "bg-red-500/20 text-red-300 border-red-500/40 hover:bg-red-500/30";
                  }
                }

                return (
                  <button
                    key={q.id}
                    onClick={() => {
                      setCurrentIdx(i);
                      if (window.innerWidth < 768) setIsSidebarOpen(false);
                    }}
                    className={`min-h-[44px] rounded-xl font-bold text-xs font-mono flex items-center justify-center border transition-all cursor-pointer ${btnStyle} ${
                      isCurrent ? "ring-2 ring-white ring-offset-2 ring-offset-black scale-105" : ""
                    }`}
                  >
                    {String(i + 1).padStart(2, "0")}
                  </button>
                );
              })}
            </div>
          </div>

        </div>
      </div>

    </div>
  );
}
