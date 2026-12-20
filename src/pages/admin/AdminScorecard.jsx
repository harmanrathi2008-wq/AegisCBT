import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { toast } from 'sonner';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { apiClient } from '../../lib/api';
import { parseNumericalRangeSafe, computeMcqMultiplePartialScore } from '../../lib/examScoringMath';

const parseOption = (opt) => {
  if (opt === null || opt === undefined) return { text: '', image_url: '', image_public_id: '' };
  if (typeof opt !== 'string') {
    return { text: String(opt), image_url: '', image_public_id: '' };
  }
  const trimmed = opt.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed);
      return {
        text: parsed.text !== undefined && parsed.text !== null ? String(parsed.text) : '',
        image_url: parsed.image_url || '',
        image_public_id: parsed.image_public_id || ''
      };
    } catch (e) {}
  }
  return { text: opt, image_url: '', image_public_id: '' };
};

const normalizeOptionForComparison = (opt) => {
  const parsed = parseOption(opt);
  const val = parsed.text.trim() || parsed.image_url.trim();
  return val.toLowerCase();
};

const areOptionsEqual = (optA, optB) => {
  return normalizeOptionForComparison(optA) === normalizeOptionForComparison(optB);
};

const formatTimeSpent = (seconds) => {
  if (seconds === undefined || seconds === null || isNaN(seconds)) return '0s';
  const sec = parseInt(seconds, 10);
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  const remainingSecs = sec % 60;
  return `${mins}m ${remainingSecs}s`;
};

const formatSubjectTime = (secs) => {
  if (!secs || isNaN(secs)) return '00:00';
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
};

const formatResponse = (ans, options, questionType) => {
  const isNumerical = questionType === 'numerical_integer' || questionType === 'numerical_decimal';
  if (isNumerical) {
    if (ans === null || ans === undefined || ans === '') return 'Not Attempted';
    return String(ans);
  }

  if (!ans) return 'Not Attempted';

  const list = Array.isArray(ans) ? ans : [ans];
  
  if (options && Array.isArray(options) && options.length > 0) {
    const labels = [];
    list.forEach(item => {
      const idx = options.findIndex(opt => areOptionsEqual(opt, item));
      if (idx !== -1) {
        labels.push(String.fromCharCode(65 + idx)); // 'A', 'B', etc.
      } else {
        const text = parseOption(item).text;
        if (text) labels.push(text);
      }
    });
    if (labels.length > 0) return labels.join(', ');
  }

  return list.map(item => {
    const parsed = parseOption(item);
    return parsed.text || (parsed.image_url ? '[Image]' : '');
  }).filter(Boolean).join(', ') || 'Attempted';
};

const formatKey = (keyStr, options, questionType) => {
  const isNumerical = questionType === 'numerical_integer' || questionType === 'numerical_decimal';
  if (isNumerical) {
    if (keyStr === null || keyStr === undefined) return 'N/A';
    const str = String(keyStr).trim();
    return str.length > 0 ? str : 'N/A';
  }

  if (!keyStr) return 'N/A';

  let list = [];
  try {
    const parsed = JSON.parse(keyStr);
    list = Array.isArray(parsed) ? parsed : [parsed];
  } catch (e) {
    list = [keyStr];
  }

  if (options && Array.isArray(options) && options.length > 0) {
    const labels = [];
    list.forEach(item => {
      const idx = options.findIndex(opt => areOptionsEqual(opt, item));
      if (idx !== -1) {
        labels.push(String.fromCharCode(65 + idx)); // 'A', 'B', etc.
      } else {
        const text = parseOption(item).text;
        if (text) labels.push(text);
      }
    });
    if (labels.length > 0) return labels.join(', ');
  }

  return list.map(item => {
    const parsed = parseOption(item);
    return parsed.text || (parsed.image_url ? '[Image]' : '');
  }).filter(Boolean).join(', ') || 'N/A';
};

const calculateTotalTimeSpent = (startedAt, submittedAt, questionStatuses) => {
  if (startedAt && submittedAt) {
    const diffMs = new Date(submittedAt).getTime() - new Date(startedAt).getTime();
    if (diffMs > 0) {
      const totalSec = Math.floor(diffMs / 1000);
      const hrs = Math.floor(totalSec / 3600);
      const mins = Math.floor((totalSec % 3600) / 60);
      const secs = totalSec % 60;
      if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
      if (mins > 0) return `${mins}m ${secs}s`;
      return `${secs}s`;
    }
  }
  if (questionStatuses && typeof questionStatuses === 'object') {
    let sumSec = 0;
    Object.values(questionStatuses).forEach(v => {
      const num = parseInt(v, 10);
      if (!isNaN(num) && num > 0) sumSec += num;
    });
    if (sumSec > 0) {
      const hrs = Math.floor(sumSec / 3600);
      const mins = Math.floor((sumSec % 3600) / 60);
      const secs = sumSec % 60;
      if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
      return `${mins}m ${secs}s`;
    }
  }
  return 'N/A';
};

const parseNumericalRange = (answerStr) => {
  if (!answerStr) return null;
  const clean = String(answerStr).trim();

  if (/\s+to\s+/i.test(clean)) {
    const parts = clean.split(/\s+to\s+/i);
    const min = parseFloat(parts[0]);
    const max = parseFloat(parts[1]);
    if (!isNaN(min) && !isNaN(max)) {
      return { min: Math.min(min, max), max: Math.max(min, max), isRange: true };
    }
  }

  const rangeMatch = clean.match(/^(-?\d+(?:\.\d+)?)\s*[-–—]\s*(-?\d+(?:\.\d+)?)$/);
  if (rangeMatch) {
    const min = parseFloat(rangeMatch[1]);
    const max = parseFloat(rangeMatch[2]);
    if (!isNaN(min) && !isNaN(max)) {
      return { min: Math.min(min, max), max: Math.max(min, max), isRange: true };
    }
  }

  const val = parseFloat(clean);
  if (!isNaN(val)) {
    return { min: val, max: val, isRange: false };
  }

  return null;
};

// Helper to calculate auto-marks for a single question
const calculateAutoMarkForQuestion = (q, studentAnswer, posMarks, negMarks, examData) => {
  if (studentAnswer === undefined || studentAnswer === null || studentAnswer === '' || (Array.isArray(studentAnswer) && studentAnswer.length === 0)) {
    return 0;
  }

  const qType = q.question_type || q.type;

  // Parse correct answers
  let correctList = [];
  try {
    correctList = JSON.parse(q.correct_answer);
    if (!Array.isArray(correctList)) correctList = [correctList];
  } catch (e) {
    if (q.correct_answer) correctList = [q.correct_answer];
  }
  correctList = Array.from(new Set(correctList.map(item => normalizeOptionForComparison(item)).filter(Boolean)));

  // Parse student answers
  let selectedList = [];
  if (Array.isArray(studentAnswer)) {
    selectedList = Array.from(new Set(studentAnswer.map(item => normalizeOptionForComparison(item)).filter(Boolean)));
  } else {
    const single = normalizeOptionForComparison(studentAnswer);
    selectedList = single ? [single] : [];
  }

  // 1. Numerical evaluation (NAT Marking Scheme with Range Support)
  if (qType === 'numerical_integer' || qType === 'numerical_decimal') {
    const sNum = parseFloat(studentAnswer);
    const penalty = negMarks;
    
    if (isNaN(sNum)) return -penalty;
    
    const parsedRange = parseNumericalRangeSafe(q.correct_answer);
    if (parsedRange) {
      const eps = 1e-9;
      return (sNum >= parsedRange.min - eps && sNum <= parsedRange.max + eps) ? posMarks : -penalty;
    } else {
      const cNum = parseFloat(q.correct_answer);
      if (!isNaN(cNum) && Math.abs(sNum - cNum) < 0.0101) {
        return posMarks;
      }
      return -penalty;
    }
  }

  // 2. MCQ Single & True/False
  if (qType === 'mcq_single' || qType === 'true_false' || qType === 'single') {
    return correctList.includes(selectedList[0]) ? posMarks : -negMarks;
  }

  // 2b. Subjective Type
  if (qType === 'subjective') {
    return 0; // Evaluated manually by examiner
  }

  // 3. MCQ Multiple Correct (Proportional JEE Advanced Partial Marking scaled to posMarks)
  if (qType === 'mcq_multiple' || qType === 'multiple') {
    const hasIncorrectSelected = selectedList.some(item => !correctList.includes(item));
    if (hasIncorrectSelected) {
      return -negMarks;
    }

    const numSelected = selectedList.length;
    const numCorrect = correctList.length;

    if (numSelected === numCorrect && numCorrect > 0) {
      return posMarks;
    } else if (numSelected < numCorrect && numSelected > 0) {
      return computeMcqMultiplePartialScore(numSelected, numCorrect, posMarks);
    }
    return 0;
  }

  return String(studentAnswer).trim().toLowerCase() === String(q.correct_answer).trim().toLowerCase() ? posMarks : -negMarks;
};

// Formats telemetry and audit log details into human-readable strings
const formatEventDetails = (details) => {
  if (!details) return 'Telemetry event logged';
  if (typeof details === 'string') return details;
  if (typeof details === 'object') {
    if (details.reason) return details.reason;
    if (details.message) return details.message;
    if (details.info) return details.info;
    try {
      const entries = Object.entries(details);
      if (entries.length === 0) return 'Telemetry recorded successfully';
      return entries.map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' | ');
    } catch (e) {
      return 'Telemetry details';
    }
  }
  return String(details);
};

// Unified and complete subject statistics calculation
const calculateCompleteSubjectStats = (questionsList, submission, exam) => {
  const stats = {};
  const answers = submission?.answers || {};
  const timeSpentObj = submission?.question_statuses || {};
  const overrides = submission?.marks_adjustments || {};

  if (Array.isArray(questionsList) && questionsList.length > 0) {
    questionsList.forEach(q => {
      const rawTopic = (q.topic || exam?.subject || 'General').trim();
      let subject = 'General';
      const lower = rawTopic.toLowerCase();
      if (lower.includes('phys')) subject = 'Physics';
      else if (lower.includes('chem')) subject = 'Chemistry';
      else if (lower.includes('math')) subject = 'Mathematics';
      else if (lower.includes('bio')) subject = 'Biology';
      else subject = rawTopic.charAt(0).toUpperCase() + rawTopic.slice(1);

      if (!stats[subject]) {
        stats[subject] = {
          total_marks: 0,
          gained_marks: 0,
          correct: 0,
          incorrect: 0,
          unattempted: 0,
          partial: 0,
          time_spent: 0
        };
      }

      const studentAnswer = answers[q.id];
      let hasAnswered = false;
      if (studentAnswer && typeof studentAnswer === 'object' && studentAnswer.type === 'subjective') {
        hasAnswered = Boolean(studentAnswer.text && studentAnswer.text.trim()) || (Array.isArray(studentAnswer.images) && studentAnswer.images.length > 0);
      } else {
        hasAnswered = studentAnswer !== undefined && studentAnswer !== null && studentAnswer !== '' && (!Array.isArray(studentAnswer) || studentAnswer.length > 0);
      }

      const isDropped = q?.status === 'dropped' || Boolean(q?.is_dropped);
      const posMarks = q.positive_marks !== null && q.positive_marks !== undefined && q.positive_marks !== '' 
        ? parseFloat(q.positive_marks) 
        : (exam?.correct_marks !== null && exam?.correct_marks !== undefined && exam?.correct_marks !== '' 
          ? parseFloat(exam.correct_marks) 
          : 4);
          
      const negMarks = q.negative_marks !== null && q.negative_marks !== undefined && q.negative_marks !== '' 
        ? parseFloat(q.negative_marks) 
        : (exam?.negative_marks !== null && exam?.negative_marks !== undefined && exam?.negative_marks !== '' 
          ? parseFloat(exam.negative_marks) 
          : 0);

      const timeSecs = parseInt(timeSpentObj[q.id], 10) || 0;
      stats[subject].time_spent += timeSecs;

      if (isDropped) {
        return;
      }
      stats[subject].total_marks += posMarks;

      const autoMark = calculateAutoMarkForQuestion(q, studentAnswer, posMarks, negMarks, exam);
      const finalMark = overrides[q.id] !== undefined ? parseFloat(overrides[q.id]) : autoMark;
      
      if (!hasAnswered) {
        stats[subject].unattempted += 1;
      } else {
        stats[subject].gained_marks += finalMark;
        const qType = q.question_type || q.type;
        if (finalMark > 0) {
          if ((qType === 'mcq_multiple' || qType === 'multiple') && finalMark < posMarks) {
            stats[subject].partial += 1;
          } else {
            stats[subject].correct += 1;
          }
        } else if (finalMark < 0) {
          stats[subject].incorrect += 1;
        } else {
          // Zero marks obtained but attempted
          stats[subject].incorrect += 1;
        }
      }
    });
  }

  // If no questions in list, fallback to submission summary
  if (Object.keys(stats).length === 0) {
    const defaultSub = (exam?.subject || 'General').trim();
    const correctCount = submission?.correct_count || 0;
    const wrongCount = submission?.wrong_count || 0;
    const unattemptedCount = submission?.unattempted_count || 0;
    const gainedMarks = submission?.score ?? submission?.total_score ?? 0;
    const totalMarks = submission?.total_marks ?? exam?.total_marks ?? 0;

    stats[defaultSub] = {
      total_marks: totalMarks,
      gained_marks: gainedMarks,
      correct: correctCount,
      incorrect: wrongCount,
      unattempted: unattemptedCount,
      partial: 0,
      time_spent: 0
    };
  }

  return stats;
};

const AdminScorecard = () => {
  const { submissionId } = useParams();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);
  
  const [submission, setSubmission] = useState(null);
  const [student, setStudent] = useState(null);
  const [exam, setExam] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [subjectStats, setSubjectStats] = useState({});
  const [attemptNumber, setAttemptNumber] = useState(1);

  const handleSendScorecardEmail = async () => {
    if (!submissionId) return;
    setSendingEmail(true);
    try {
      const response = await apiClient('/api/send-result-published-email', {
        method: 'POST',
        body: JSON.stringify({ submissionId })
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || 'Failed to dispatch email');
      }
      toast.success(`Scorecard email sent successfully to ${student?.email || 'candidate'}!`);
    } catch (e) {
      console.error("Scorecard email failed:", e);
      toast.error("Failed to send email: " + e.message);
    } finally {
      setSendingEmail(false);
    }
  };

  useEffect(() => {
    const fetchScorecardData = async () => {
      try {
        const role = sessionStorage.getItem('role');
        if (role !== 'super_admin' && role !== 'admin') {
          navigate('/');
          return;
        }

        const res = await apiClient(`/api/admin/results/${submissionId}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.submission) {
          throw new Error(data.error || `Failed to load scorecard details (HTTP ${res.status}).`);
        }

        setSubmission(data.submission);
        setStudent(data.student || { id: data.submission.student_id, full_name: 'Candidate', application_id: data.submission.student_id });
        setExam(data.exam || { id: data.submission.exam_id, title: 'Examination', total_marks: 0 });
        setAuditLogs(data.auditLogs || []);
        setAttemptNumber(data.submission.attempt_number || 1);
        const qList = data.questions || [];
        setQuestions(qList);

        const computedStats = calculateCompleteSubjectStats(qList, data.submission, data.exam);
        setSubjectStats(computedStats);
      } catch (err) {
        console.error("Error loading scorecard:", err);
        setError(err.message || "Failed to load scorecard details.");
      } finally {
        setLoading(false);
      }
    };

    fetchScorecardData();
  }, [submissionId, navigate]);

  const handlePrint = () => {
    window.print();
  };

  if (loading) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-black text-white flex items-center justify-center p-8">
        <div className="flex items-center gap-3 text-sm font-semibold text-slate-300">
          <div className="w-5 h-5 rounded-full border-2 border-white/20 border-t-emerald-400 animate-spin" />
          Generating Report Card...
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-black text-white flex items-center justify-center p-8">
        <div className="bg-[#090D16] border border-red-500/30 rounded-2xl p-6 text-center max-w-md">
          <p className="text-red-400 font-semibold text-sm">{error}</p>
        </div>
      </div>
    );
  }

  // Calculate overall metrics
  const subsList = Object.values(subjectStats);
  const computedCorrect = subsList.reduce((acc, s) => acc + (s.correct || 0), 0);
  const computedWrong = subsList.reduce((acc, s) => acc + (s.incorrect || 0), 0);
  const computedUnattempted = subsList.reduce((acc, s) => acc + (s.unattempted || 0), 0);
  const totalScoreGained = submission?.score ?? submission?.total_score ?? subsList.reduce((acc, s) => acc + (s.gained_marks || 0), 0);
  const maxExamMarks = submission?.total_marks ?? exam?.total_marks ?? subsList.reduce((acc, s) => acc + (s.total_marks || 0), 0);

  return (
    <div data-aegis-screen="" className="min-h-screen bg-black text-white p-4 sm:p-6 font-sans pb-14 print:bg-white print:text-black print:pb-0 print:p-0 print:m-0 print:overflow-visible print:h-auto relative overflow-x-hidden">
      <div className="aegis-ambient-glow print:hidden" />

      {/* Action Bar (Hidden on print) */}
      <div className="relative z-10 max-w-4xl mx-auto mb-6 flex flex-wrap justify-between items-center gap-3 print:hidden">
        <Link to="/admin/dashboard" className="text-slate-400 hover:text-white text-xs font-semibold transition-colors flex flex-col items-start gap-1">
          <span className="aegis-kicker">Results / official record</span>
          <span>&larr; Back to Results Management</span>
        </Link>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={handleSendScorecardEmail}
            disabled={sendingEmail}
            className="min-h-[44px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-white px-5 py-2.5 rounded-full font-semibold transition-colors flex items-center cursor-pointer disabled:opacity-50 text-xs"
          >
            {sendingEmail ? 'Sending Email...' : 'Send Scorecard Email'}
          </button>
          <button
            onClick={handlePrint}
            className="min-h-[44px] bg-white hover:bg-neutral-200 text-black px-5 py-2.5 rounded-full font-semibold transition-colors flex items-center cursor-pointer text-xs"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
            </svg>
            Print Scorecard &amp; Report
          </button>
        </div>
      </div>

      {/* Printable Scorecard Layout — Obsidian on screen, crisp white paper on print */}
      <div id="admin-scorecard-print-area" className="relative z-10 max-w-4xl mx-auto bg-[#090D16]/75 border-y border-white/[0.12] rounded-none p-5 sm:p-8 print:bg-white print:text-black print:shadow-none print:border-none print:rounded-none print:p-0 print:m-0 print:max-w-none print:w-full">
        
        <style>{`
          @media print {
            #admin-scorecard-print-area {
              position: static !important;
              width: 100% !important;
              height: auto !important;
              overflow: visible !important;
              padding: 0 !important;
              margin: 0 !important;
              background: #ffffff !important;
              color: #0f172a !important;
            }
            #admin-scorecard-print-area * {
              color: #0f172a !important;
              border-color: #cbd5e1 !important;
              box-shadow: none !important;
            }
            #admin-scorecard-print-area .bg-\\[\\#090D16\\],
            #admin-scorecard-print-area .bg-black {
              background-color: #ffffff !important;
            }
            #admin-scorecard-print-area [class*="bg-black"] {
              background-color: #ffffff !important;
            }
            .print-no-break {
              page-break-inside: avoid !important;
              break-inside: avoid !important;
            }
          }
        `}</style>

        {/* 1. NTA / HRTA Scorecard Header */}
        <div className="border-b border-white/[0.14] pb-5 mb-6 text-left sm:text-center flex justify-center items-center">
          <div className="flex-1 px-4">
            <span className="aegis-kicker">Official record / candidate outcome</span>
            <h2 className="text-white text-3xl sm:text-4xl font-bold tracking-tight mt-2">HRTA AEGIS</h2>
            <p className="text-slate-400 font-semibold text-xs mt-1 uppercase tracking-widest">Excellence in Assessment</p>
            <p className="text-white font-semibold text-sm sm:text-base mt-4 bg-white/[0.035] py-2 border-y border-white/[0.14] block px-4 sm:inline-block sm:px-5">
              {exam?.title} (Attempt #{attemptNumber}) - OFFICIAL SCORECARD
            </p>
          </div>
        </div>

        {/* 2. Comprehensive Candidate Profile & Session Details Table */}
        <section aria-label="Candidate and session details" className="border-y border-white/[0.14] mb-6 overflow-x-auto text-xs bg-black/25">
          <table className="w-full min-w-[560px] text-left border-collapse">
            <caption className="sr-only">Candidate identity and examination session information</caption>
            <tbody>
              <tr className="border-b border-white/[0.08]">
                <td className="w-1/4 bg-white/[0.04] p-3 font-bold text-slate-400 border-r border-white/[0.08]">Application Number:</td>
                <td className="w-1/4 p-3 font-bold font-mono text-white border-r border-white/[0.08]">
                  {student?.application_id || student?.application_no || student?.id || 'N/A'}
                </td>
                <td className="w-1/4 bg-white/[0.04] p-3 font-bold text-slate-400 border-r border-white/[0.08]">Roll Number:</td>
                <td className="w-1/4 p-3 font-bold font-mono text-white">
                  {student?.roll_number || student?.roll_no || (student?.application_id ? String(student.application_id).replace('HRTA', 'RL') : 'N/A')}
                </td>
              </tr>
              <tr className="border-b border-white/[0.08]">
                <td className="bg-white/[0.04] p-3 font-bold text-slate-400 border-r border-white/[0.08]">Candidate's Name:</td>
                <td className="p-3 font-black uppercase text-emerald-300 border-r border-white/[0.08]">
                  {student?.full_name || 'Candidate'}
                </td>
                <td className="bg-white/[0.04] p-3 font-bold text-slate-400 border-r border-white/[0.08]">Date of Birth:</td>
                <td className="p-3 font-bold text-white">
                  {student?.date_of_birth || student?.dob || 'N/A'}
                </td>
              </tr>
              <tr className="border-b border-white/[0.08]">
                <td className="bg-white/[0.04] p-3 font-bold text-slate-400 border-r border-white/[0.08]">Email Address:</td>
                <td className="p-3 font-bold text-white border-r border-white/[0.08]">
                  {student?.email || 'N/A'}
                </td>
                <td className="bg-white/[0.04] p-3 font-bold text-slate-400 border-r border-white/[0.08]">Contact Number:</td>
                <td className="p-3 font-bold text-white">
                  {student?.phone || student?.phone_number || student?.mobile || 'N/A'}
                </td>
              </tr>
              <tr className="border-b border-white/[0.08]">
                <td className="bg-white/[0.04] p-3 font-bold text-slate-400 border-r border-white/[0.08]">Category:</td>
                <td className="p-3 font-bold text-white border-r border-white/[0.08]">
                  {student?.category || 'General'}
                </td>
                <td className="bg-white/[0.04] p-3 font-bold text-slate-400 border-r border-white/[0.08]">Total Time Spent:</td>
                <td className="p-3 font-black font-mono text-cyan-300">
                  {calculateTotalTimeSpent(submission?.started_at, submission?.submitted_at, submission?.question_statuses)}
                </td>
              </tr>
              <tr>
                <td className="bg-white/[0.04] p-3 font-bold text-slate-400 border-r border-white/[0.08]">Test Started At:</td>
                <td className="p-3 font-bold text-white border-r border-white/[0.08]">
                  {submission?.started_at ? new Date(submission.started_at).toLocaleString() : 'N/A'}
                </td>
                <td className="bg-white/[0.04] p-3 font-bold text-slate-400 border-r border-white/[0.08]">Test Submitted At:</td>
                <td className="p-3 font-bold text-white">
                  {submission?.submitted_at ? new Date(submission.submitted_at).toLocaleString() : 'In Progress'}
                </td>
              </tr>
            </tbody>
          </table>
        </section>

        {/* 3. Subject-wise Performance Breakdown Table */}
        <section aria-label="Subject-wise performance" className="mb-6 border-y border-white/[0.14] overflow-hidden bg-black/25">
          <div className="bg-white/[0.025] border-b border-white/[0.1] text-white font-semibold px-4 py-3 uppercase tracking-wider text-xs">
            02 / Subject-wise performance breakdown
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] border-collapse text-xs text-center">
              <caption className="sr-only">Subject-level question outcomes, timing, and marks</caption>
              <thead>
                <tr className="bg-white/[0.03] border-b border-white/[0.08] font-bold text-slate-400">
                  <th className="p-3 text-left w-1/4">Subject</th>
                  <th className="p-3">Total Qs</th>
                  <th className="p-3 text-emerald-400">Correct</th>
                  <th className="p-3 text-red-400">Incorrect</th>
                  <th className="p-3 text-slate-400">Unattempted</th>
                  <th className="p-3 text-purple-400">Partial</th>
                  <th className="p-3 text-cyan-400">Time Spent</th>
                  <th className="p-3 bg-white/[0.03] font-black text-white">Marks Gained</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] font-semibold text-slate-200">
                {Object.keys(subjectStats).map(sub => {
                  const s = subjectStats[sub];
                  const totalQs = (s.correct || 0) + (s.incorrect || 0) + (s.unattempted || 0) + (s.partial || 0);
                  return (
                    <tr key={sub} className="hover:bg-white/[0.03]">
                      <td className="p-3 text-left font-bold text-white">{sub}</td>
                      <td className="p-3 font-bold text-white">{totalQs}</td>
                      <td className="p-3 text-emerald-400 font-bold">{s.correct || 0}</td>
                      <td className="p-3 text-red-400 font-bold">{s.incorrect || 0}</td>
                      <td className="p-3 text-slate-400 font-bold">{s.unattempted || 0}</td>
                      <td className="p-3 text-purple-400 font-bold">{s.partial || 0}</td>
                      <td className="p-3 text-cyan-400 font-mono font-bold">{formatSubjectTime(s.time_spent || 0)}</td>
                      <td className="p-3 bg-white/[0.02] font-black text-white">{s.gained_marks ?? 0} / {s.total_marks ?? 0}</td>
                    </tr>
                  );
                })}
              </tbody>
              {/* Grand Total Summary Row */}
              <tfoot>
                {(() => {
                  const subs = Object.values(subjectStats);
                  const grandTotalQs = subs.reduce((acc, s) => acc + (s.correct || 0) + (s.incorrect || 0) + (s.unattempted || 0) + (s.partial || 0), 0);
                  const grandCorrect = subs.reduce((acc, s) => acc + (s.correct || 0), 0);
                  const grandIncorrect = subs.reduce((acc, s) => acc + (s.incorrect || 0), 0);
                  const grandUnattempted = subs.reduce((acc, s) => acc + (s.unattempted || 0), 0);
                  const grandPartial = subs.reduce((acc, s) => acc + (s.partial || 0), 0);
                  const grandTime = subs.reduce((acc, s) => acc + (s.time_spent || 0), 0);
                  const grandGained = subs.reduce((acc, s) => acc + (s.gained_marks || 0), 0);
                  const grandTotalMarks = subs.reduce((acc, s) => acc + (s.total_marks || 0), 0);

                  return (
                    <tr className="bg-emerald-500/10 border-t border-emerald-500/30 font-black text-white">
                      <td className="p-3 text-left text-emerald-300 uppercase tracking-wider">Total / Aggregate</td>
                      <td className="p-3 font-black">{grandTotalQs}</td>
                      <td className="p-3 text-emerald-400 font-black">{grandCorrect}</td>
                      <td className="p-3 text-red-400 font-black">{grandIncorrect}</td>
                      <td className="p-3 text-slate-400 font-black">{grandUnattempted}</td>
                      <td className="p-3 text-purple-400 font-black">{grandPartial}</td>
                      <td className="p-3 text-cyan-400 font-mono font-black">{formatSubjectTime(grandTime)}</td>
                      <td className="p-3 bg-emerald-500/15 text-emerald-300 font-black">{grandGained} / {grandTotalMarks || maxExamMarks}</td>
                    </tr>
                  );
                })()}
              </tfoot>
            </table>
          </div>
        </section>

        {/* 4. Accuracy Analytics & Score Badges */}
        <section aria-label="Outcome summary" className="mb-6">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-white/[0.12] pb-3 mb-1">
          <div>
            <span className="aegis-kicker">03 / Score summary</span>
            <h3 className="text-lg font-semibold text-white mt-1">Outcome at a glance</h3>
          </div>
          <span className="text-xs font-mono text-slate-500">Computed from recorded responses</span>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-0 mb-6 text-left text-xs border-b border-white/[0.14]">
          <div className="bg-emerald-500/[0.06] border-r border-b md:border-b-0 border-white/[0.1] p-3.5">
            <p className="font-bold text-emerald-300 uppercase text-[10px] mb-1">Total Score Obtained</p>
            <p className="font-black text-xl text-white">
              {totalScoreGained} <span className="text-xs font-semibold text-slate-400">/ {maxExamMarks}</span>
            </p>
          </div>
          <div className="bg-black/20 border-r border-b md:border-b-0 border-white/[0.1] p-3.5">
            <p className="font-bold text-slate-400 uppercase text-[10px] mb-1">Correct Answers</p>
            <p className="font-black text-xl text-emerald-400">{submission?.correct_count ?? computedCorrect}</p>
          </div>
          <div className="bg-black/20 border-r border-b md:border-b-0 border-white/[0.1] p-3.5">
            <p className="font-bold text-slate-400 uppercase text-[10px] mb-1">Incorrect Answers</p>
            <p className="font-black text-xl text-red-400">{submission?.wrong_count ?? computedWrong}</p>
          </div>
          <div className="bg-black/20 border-r border-b md:border-b-0 border-white/[0.1] p-3.5">
            <p className="font-bold text-slate-400 uppercase text-[10px] mb-1">Unattempted</p>
            <p className="font-black text-xl text-slate-300">{submission?.unattempted_count ?? computedUnattempted}</p>
          </div>
          <div className="bg-black/20 p-3.5 col-span-2 md:col-span-1">
            <p className="font-bold text-slate-400 uppercase text-[10px] mb-1">Accuracy / Grade</p>
            <p className="font-black text-xl text-cyan-300">{submission?.percentage ?? (maxExamMarks > 0 ? Math.round((totalScoreGained / maxExamMarks) * 100) : 0)}%</p>
          </div>
        </div>
        </section>

        {/* 5. Performance Visualizations & Question Time Analytics (Hidden on Print) */}
        <section aria-label="Performance visualizations" className="space-y-4 mb-8 print:hidden">
          {Object.keys(subjectStats).length > 0 && (
            <div className="bg-black/25 border-y border-white/[0.12] p-5 relative overflow-hidden">
              <div className="relative z-10">
                <h4 className="text-white text-xs font-black uppercase tracking-wider mb-3">
                  Score Profile by Subject
                </h4>
                <div className="w-full h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={
                      Object.keys(subjectStats).map(sub => ({
                        name: sub,
                        "Total Marks": subjectStats[sub].total_marks,
                        "Obtained Marks": subjectStats[sub].gained_marks
                      }))
                    } margin={{ top: 15, right: 10, left: -20, bottom: 5 }}>
                      <defs>
                        <linearGradient id="cosmicTotal" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.85}/>
                          <stop offset="95%" stopColor="#0891b2" stopOpacity={0.85}/>
                        </linearGradient>
                        <linearGradient id="cosmicGained" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#10B981" stopOpacity={0.9}/>
                          <stop offset="95%" stopColor="#059669" stopOpacity={0.9}/>
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                      <XAxis dataKey="name" stroke="#94a3b8" tick={{ fill: '#94a3b8', fontSize: 10, fontWeight: 'bold' }} />
                      <YAxis stroke="#94a3b8" tick={{ fill: '#94a3b8', fontSize: 10 }} />
                      <Tooltip contentStyle={{ backgroundColor: '#090D16', border: '1px solid rgba(255,255,255,0.12)', color: '#fff', borderRadius: '12px' }} />
                      <Legend wrapperStyle={{ fontSize: 11, paddingTop: 10 }} />
                      <Bar dataKey="Total Marks" fill="url(#cosmicTotal)" radius={[4, 4, 0, 0]} maxBarSize={40} />
                      <Bar dataKey="Obtained Marks" fill="url(#cosmicGained)" radius={[4, 4, 0, 0]} maxBarSize={40} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          {questions.length > 0 && (
            <div className="bg-black/25 border-y border-white/[0.12] text-white p-5">
              <h4 className="text-xs font-bold uppercase text-slate-400 mb-3 flex items-center gap-2">
                Question-wise Time Analytics (Seconds)
              </h4>
              <div className="h-40 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={
                    questions.map((q, qIdx) => ({
                      name: `Q${qIdx + 1}`,
                      "Time (s)": parseInt(submission?.question_statuses?.[q.id], 10) || 0
                    }))
                  } margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                    <XAxis dataKey="name" stroke="#64748b" tick={{ fill: '#94a3b8', fontSize: 9 }} />
                    <YAxis stroke="#64748b" tick={{ fill: '#94a3b8', fontSize: 9 }} />
                    <Tooltip contentStyle={{ backgroundColor: '#090D16', border: '1px solid rgba(255,255,255,0.12)', color: '#fff', borderRadius: '10px', fontSize: '11px' }} />
                    <Bar dataKey="Time (s)" fill="#06b6d4" radius={[3, 3, 0, 0]} maxBarSize={28} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </section>

        {/* 6. Candidate Response Sheet & Marks Audit */}
        <div className="mt-8 border-t border-white/[0.08] pt-6">
          <div className="bg-white/[0.05] border border-white/[0.08] text-white font-bold px-4 py-3 uppercase tracking-wider mb-4 rounded-xl text-xs flex justify-between items-center">
            <span>Candidate Response Sheet & Marks Audit</span>
            <span className="bg-white/[0.08] text-slate-200 text-[10px] px-2.5 py-0.5 rounded-full font-mono">
              {questions.length} Questions Evaluated
            </span>
          </div>
          
          <div className="space-y-4">
            {questions.map((q, idx) => {
              const studentAnswer = submission?.answers?.[q.id];
              const overrides = submission?.marks_adjustments || {};
              
              const posMarks = q.positive_marks !== null && q.positive_marks !== undefined && q.positive_marks !== '' 
                ? parseFloat(q.positive_marks) 
                : (exam?.correct_marks !== null && exam?.correct_marks !== undefined && exam?.correct_marks !== '' 
                  ? parseFloat(exam.correct_marks) 
                  : 4);
                  
              const negMarks = q.negative_marks !== null && q.negative_marks !== undefined && q.negative_marks !== '' 
                ? parseFloat(q.negative_marks) 
                : (exam?.negative_marks !== null && exam?.negative_marks !== undefined && exam?.negative_marks !== '' 
                  ? parseFloat(exam.negative_marks) 
                  : 0);
              
              const autoMark = calculateAutoMarkForQuestion(q, studentAnswer, posMarks, negMarks, exam);
              const finalMark = overrides[q.id] !== undefined ? parseFloat(overrides[q.id]) : autoMark;
              const hasAnswered = studentAnswer !== undefined && studentAnswer !== null && studentAnswer !== '';
              const timeSpentSeconds = submission?.question_statuses?.[q.id];

              return (
                <div key={q.id || idx} className="bg-black border border-white/[0.08] rounded-2xl p-4 text-xs font-semibold transition-colors print-no-break">
                  <div className="flex flex-wrap justify-between items-start md:items-center mb-3 border-b border-white/[0.08] pb-2 gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-white font-black">Question {idx + 1}</span>
                      <span className="text-[10px] text-slate-300 font-bold bg-white/[0.06] px-2 py-0.5 rounded-full border border-white/[0.08]">
                        {q.question_type || q.type || 'MCQ'}
                      </span>
                      <span className="text-[10px] text-slate-300 font-bold bg-white/[0.06] px-2 py-0.5 rounded-full border border-white/[0.08]">
                        Marks: +{posMarks} / -{negMarks}
                      </span>
                      {timeSpentSeconds !== undefined && timeSpentSeconds !== null && (
                        <span className="text-[10px] text-cyan-300 font-bold bg-cyan-500/10 px-2 py-0.5 rounded-full border border-cyan-500/20">
                          Time Spent: {formatTimeSpent(timeSpentSeconds)}
                        </span>
                      )}
                    </div>
                    <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                      finalMark > 0 
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30' 
                        : finalMark < 0 
                        ? 'bg-red-500/15 text-red-300 border border-red-500/30' 
                        : 'bg-white/[0.06] text-slate-300 border border-white/[0.1]'
                    }`}>
                      Marks Awarded: {finalMark} {overrides[q.id] !== undefined && '(Manual Override)'}
                    </span>
                  </div>
                  
                  <p className="text-slate-100 font-medium mb-3 whitespace-pre-wrap leading-relaxed">
                    {q.question_text}
                  </p>

                  {/* Render question image if it exists */}
                  {q.image_url && (
                    <div className="mb-3 inline-block rounded-xl bg-white p-2 border border-white/10">
                      <img src={q.image_url} alt={`Question ${idx + 1} Visual`} className="max-w-full sm:max-w-md h-auto rounded object-contain" />
                    </div>
                  )}

                  {q.options && Array.isArray(q.options) && (q.question_type === 'subjective' || q.question_type === 'mcq_single' || q.question_type === 'mcq_multiple' || !q.question_type) && (
                    <div className="mb-4 space-y-2">
                      <span className="text-slate-400 block text-[10px] uppercase font-bold tracking-wide">Options & Selected Choices:</span>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {q.options.map((opt, i) => {
                          const parsed = parseOption(opt);
                          const isSelected = hasAnswered && (
                            Array.isArray(studentAnswer)
                              ? studentAnswer.some(ans => areOptionsEqual(ans, opt))
                              : areOptionsEqual(studentAnswer, opt)
                          );
                          
                          let correctList = [];
                          try {
                            correctList = JSON.parse(q.correct_answer);
                            if (!Array.isArray(correctList)) correctList = [correctList];
                          } catch (e) {
                            if (q.correct_answer) correctList = [q.correct_answer];
                          }
                          const isCorrect = correctList.some(c => areOptionsEqual(c, opt));

                          return (
                            <div 
                              key={i} 
                              className={`p-3 rounded-xl border flex flex-col gap-2 transition-all ${
                                isCorrect && isSelected
                                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200 font-bold'
                                  : isCorrect
                                  ? 'bg-emerald-500/5 border-emerald-500/30 text-emerald-300 border-dashed'
                                  : isSelected
                                  ? 'bg-red-500/15 border-red-500/40 text-red-200 font-bold'
                                  : 'bg-[#090D16] border-white/[0.08] text-slate-400'
                              }`}
                            >
                              <div className="flex items-center gap-2 text-[11px] font-semibold">
                                <span className="text-sm">
                                  {isSelected ? '☑' : '☐'}
                                </span>
                                <span>{parsed.text}</span>
                                {isCorrect && isSelected && (
                                  <span className="ml-auto text-[9px] font-bold bg-emerald-500/25 text-emerald-200 px-2 py-0.5 rounded-full">
                                    Correct & Selected
                                  </span>
                                )}
                                {isCorrect && !isSelected && (
                                  <span className="ml-auto text-[9px] font-medium bg-emerald-500/15 text-emerald-300 px-2 py-0.5 rounded-full">
                                    Correct (Not Selected)
                                  </span>
                                )}
                                {!isCorrect && isSelected && (
                                  <span className="ml-auto text-[9px] font-bold bg-red-500/25 text-red-200 px-2 py-0.5 rounded-full">
                                    Selected Wrong
                                  </span>
                                )}
                              </div>
                              {parsed.image_url && (
                                <div className="mt-1 pl-4">
                                  <img src={parsed.image_url} alt={`Option ${i+1}`} className="max-w-full md:max-w-xl h-auto rounded border border-white/10 bg-white p-1 object-contain block" />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#090D16] p-3 border border-white/[0.08] rounded-xl">
                    <div>
                      <span className="text-slate-400 block text-[10px] uppercase font-bold tracking-wide mb-0.5">Candidate Response:</span>
                      <span className={`font-bold ${hasAnswered ? 'text-white' : 'text-slate-500 italic'}`}>
                        {formatResponse(studentAnswer, q.options, q.question_type || q.type)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10px] uppercase font-bold tracking-wide mb-0.5">Provisional Answer Key:</span>
                      <span className="text-emerald-400 font-bold">
                        {formatKey(q.correct_answer, q.options, q.question_type || q.type)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 7. Proctoring & Telemetry Security Audit Trail Timeline */}
        <div className="mt-10 border-t border-white/[0.08] pt-6 print-no-break">
          <div className="bg-white/[0.05] border border-white/[0.08] text-white font-bold px-4 py-3 uppercase tracking-wider mb-4 rounded-xl text-xs flex justify-between items-center">
            <span className="flex items-center gap-2">Proctoring & Security Audit Trail Timeline</span>
            <span className="bg-white/[0.08] text-slate-200 text-[10px] px-2.5 py-0.5 rounded-full font-mono">
              {auditLogs.length} Security Events Recorded
            </span>
          </div>

          {/* AI Risk Summary Card */}
          <div className="bg-black border border-white/[0.08] text-white p-5 rounded-2xl mb-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div className="flex-1">
              <div className="flex flex-wrap items-center gap-2.5 mb-1.5">
                <span className="text-xs font-bold uppercase text-slate-400">Proctor AI Risk Engine Assessment</span>
                <span className={`text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase ${
                  (submission?.marks_adjustments?.ai_risk_score || submission?.ai_risk_score || 0) <= 25 
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' 
                    : (submission?.marks_adjustments?.ai_risk_score || submission?.ai_risk_score || 0) <= 50 
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' 
                    : (submission?.marks_adjustments?.ai_risk_score || submission?.ai_risk_score || 0) <= 75
                    ? 'bg-orange-500/20 text-orange-300 border border-orange-500/30'
                    : 'bg-red-500/20 text-red-300 border border-red-500/30'
                }`}>
                  {(submission?.marks_adjustments?.ai_risk_score || submission?.ai_risk_score || 0) <= 25 
                    ? 'Low Risk / Clean Session' 
                    : (submission?.marks_adjustments?.ai_risk_score || submission?.ai_risk_score || 0) <= 50 
                    ? 'Medium Risk' 
                    : (submission?.marks_adjustments?.ai_risk_score || submission?.ai_risk_score || 0) <= 75
                    ? 'High Risk / Review Recommended' 
                    : 'Critical Risk / Breach Detected'}
                </span>
              </div>
              <p className="text-xs text-slate-400 font-medium">
                Superadmin Invigilator Audit: Real-time telemetry, track health, tab switches, full-screen events, and proctoring shield logs.
              </p>
            </div>
            <div className="flex items-baseline gap-2 bg-[#090D16] px-4 py-2.5 rounded-xl border border-white/[0.08]">
              <span className="text-3xl font-black text-white">{submission?.marks_adjustments?.ai_risk_score || submission?.ai_risk_score || 0}</span>
              <span className="text-slate-400 font-bold text-xs">/ 100 Risk Index</span>
            </div>
          </div>

          <div className="border border-white/[0.08] rounded-2xl overflow-x-auto text-xs bg-black">
            {auditLogs.length > 0 ? (
              <table className="w-full min-w-[640px] text-left border-collapse">
                <thead>
                  <tr className="bg-white/[0.04] border-b border-white/[0.08] text-slate-400 font-bold uppercase text-[10px]">
                    <th className="p-3">Timestamp</th>
                    <th className="p-3">Event / Action</th>
                    <th className="p-3">Severity</th>
                    <th className="p-3">Event Parameters & Description</th>
                    <th className="p-3">Actor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] font-mono text-[11px]">
                  {auditLogs.map((log, idx) => {
                    const actionStr = String(log.action || '').toUpperCase();
                    const isAlert = actionStr.includes('UFM') || 
                      actionStr.includes('MISSING') || 
                      actionStr.includes('DEVIATION') || 
                      actionStr.includes('SUSPICIOUS') ||
                      actionStr.includes('VIOLATION') ||
                      actionStr.includes('LOCK') ||
                      actionStr.includes('TAB') ||
                      actionStr.includes('FULLSCREEN') ||
                      actionStr.includes('DEVICE') ||
                      actionStr.includes('FACE');
                    return (
                      <tr key={log.id || idx} className={`hover:bg-white/[0.03] ${isAlert ? 'bg-red-500/10' : ''}`}>
                        <td className="p-3 text-slate-300 font-semibold whitespace-nowrap">
                          {new Date(log.timestamp || log.created_at).toLocaleString()}
                        </td>
                        <td className="p-3 font-bold whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] border ${
                            isAlert ? 'bg-red-500/15 text-red-300 border-red-500/30 font-black' : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                          }`}>
                            {log.action}
                          </span>
                        </td>
                        <td className="p-3">
                          <span className={`font-bold text-[11px] ${isAlert ? 'text-red-400' : 'text-emerald-400'}`}>
                            {isAlert ? 'ALERT' : 'INFO'}
                          </span>
                        </td>
                        <td className="p-3 text-slate-200 font-sans text-xs">
                          {formatEventDetails(log.details || log.reason)}
                        </td>
                        <td className="p-3 text-slate-400 font-sans whitespace-nowrap">
                          {log.display_name || log.user_role || 'Candidate'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <div className="p-6 text-center text-slate-400 text-xs italic bg-black">
                No proctoring violation warnings, suspicious activity, or lock events logged during this exam attempt.
              </div>
            )}
          </div>
        </div>

        {/* 8. Digital Signature & Certification Seal */}
        <div className="flex justify-end mt-12 mb-4">
          <div className="text-center">
            <div className="w-36 border-b-2 border-white/25 mb-2 border-dashed"></div>
            <p className="font-bold text-xs text-white">Senior Director, HRTA</p>
            <p className="text-[10px] text-slate-400 mt-1">System Generated - {new Date().toLocaleDateString()}</p>
          </div>
        </div>

      </div>
    </div>
  );
};

export default AdminScorecard;
