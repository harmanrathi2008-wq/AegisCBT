import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { getAuthToken } from '../../lib/authToken';
import { apiClient } from '../../lib/api';
import { sanitizeHrefUrl } from '../../lib/urlSafety';
import { parseNumericalRangeSafe, computeMcqMultiplePartialScore } from '../../lib/examScoringMath';
import { confirmDialog } from '../../components/ui/ConfirmDialog';
import { toast } from 'sonner';
import { Shield, Clock, User, Mail, Phone, Calendar, Award, CheckCircle2, AlertTriangle, FileText, Send, RefreshCw, Lock, Unlock, ArrowLeft } from 'lucide-react';

const parseOption = (opt) => {
  if (opt === null || opt === undefined) return { text: '', image_url: '', image_public_id: '' };
  if (typeof opt !== 'string') {
    if (typeof opt === 'object' && !Array.isArray(opt)) {
      return {
        text: opt.text !== undefined && opt.text !== null ? String(opt.text) : '',
        image_url: opt.image_url || '',
        image_public_id: opt.image_public_id || ''
      };
    }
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

const isStudentAnswerAttempted = (studentAns) => {
  if (studentAns === undefined || studentAns === null || studentAns === '') return false;
  if (typeof studentAns === 'string') return studentAns.trim().length > 0;
  if (Array.isArray(studentAns)) return studentAns.length > 0;
  if (typeof studentAns === 'object') {
    const hasImages = Array.isArray(studentAns.images) && studentAns.images.length > 0;
    const hasText = typeof studentAns.text === 'string' && studentAns.text.trim().length > 0;
    return hasImages || hasText || Boolean(studentAns.image_url);
  }
  return true;
};

const normalizeOptionForComparison = (opt) => {
  const parsed = parseOption(opt);
  const val = parsed.text.trim() || parsed.image_url.trim();
  return val.toLowerCase();
};

const areOptionsEqual = (optA, optB) => {
  return normalizeOptionForComparison(optA) === normalizeOptionForComparison(optB);
};

const formatDuration = (seconds) => {
  if (!seconds || isNaN(seconds)) return '0s';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${secs}s`;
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

const formatResponse = (ans, options, questionType) => {
  if (questionType === 'subjective') {
    if (!ans) return 'Not Attempted';
    if (typeof ans === 'object' && ans.type === 'subjective') {
      const parts = [];
      if (ans.text && ans.text.trim()) {
        parts.push(`Typed: "${ans.text.trim().substring(0, 40)}${ans.text.length > 40 ? '...' : ''}"`);
      }
      if (Array.isArray(ans.images) && ans.images.length > 0) {
        parts.push(`${ans.images.length} handwritten page(s)`);
      }
      return parts.length > 0 ? parts.join(' + ') : 'Not Attempted';
    }
    return typeof ans === 'string' && ans.trim() ? ans : 'Not Attempted';
  }

  // Handle numerical types first — a student answer of 0 is valid, not "Not Attempted"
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
  // Handle numerical types first — they store plain values, not JSON-wrapped option references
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

const ReviewSubmission = () => {
  const { submissionId } = useParams();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [unpublishing, setUnpublishing] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [error, setError] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);
  
  const [submission, setSubmission] = useState(null);
  const [student, setStudent] = useState(null);
  const [exam, setExam] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [proctorReviewEvents, setProctorReviewEvents] = useState([]);
  const [proctorReviewScore, setProctorReviewScore] = useState(null);
  const [serverBehavioralSignals, setServerBehavioralSignals] = useState([]);
  const [reviewNotesByEvent, setReviewNotesByEvent] = useState({});
  const [reviewUpdatingId, setReviewUpdatingId] = useState(null);
  const [attemptNumber, setAttemptNumber] = useState(1);
  const [showLogsSection, setShowLogsSection] = useState(true);
  
  // Track manual overrides: { questionId: numericMark }
  const [markOverrides, setMarkOverrides] = useState({});
  const originalOverridesRef = React.useRef(null);

  // Helper to log audit events
  const logAuditEvent = async (action, details = {}) => {
    try {
      const admin = JSON.parse(sessionStorage.getItem('admin') || '{}');
      const role = sessionStorage.getItem('role') || 'admin';
      const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/+$/, '');

      const token = await getAuthToken();
      const loginLogId = sessionStorage.getItem('loginLogId') || '';
      
      await fetch(`${apiBaseUrl}/api/audit-log`, {
        method: 'POST',
        credentials: 'include',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-Session-ID': loginLogId,
          'X-HRTA-CSRF': '1'
        },
        body: JSON.stringify({
          userId: admin.id || 'Unknown',
          userRole: role,
          displayName: admin.name || admin.email || 'Admin',
          action,
          details: {
            submission_id: submissionId,
            student_id: student?.id,
            student_name: student?.full_name,
            exam_id: exam?.id,
            exam_title: exam?.title,
            ...details
          }
        })
      });
    } catch (e) {
      console.error('Failed to log audit event:', e);
    }
  };

  useEffect(() => {
    const fetchSubmissionData = async () => {
      try {
        const role = sessionStorage.getItem('role');
        if (role !== 'super_admin' && role !== 'admin') {
          navigate('/');
          return;
        }

        const res = await apiClient(`/api/admin/results/${submissionId}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.submission) {
          throw new Error(data.error || `Failed to fetch submission details (HTTP ${res.status}).`);
        }

        setSubmission(data.submission);
        setStudent(data.student || { id: data.submission.student_id, full_name: 'Candidate', application_id: data.submission.student_id });
        setExam(data.exam || { id: data.submission.exam_id, title: 'Examination', total_marks: 300 });
        setQuestions(data.questions || []);
        setAuditLogs(data.auditLogs || []);
        setAttemptNumber(data.submission.attempt_number || 1);
        if (data.submission.marks_adjustments || data.submission.subjective_scores) {
          setMarkOverrides({
            ...(data.submission.marks_adjustments || {}),
            ...(data.submission.subjective_scores || {})
          });
        }

        // Load human-in-the-loop proctoring review queue (client-reported + server-observed signals)
        try {
          const revRes = await apiClient(`/api/proctoring/review/${submissionId}`);
          if (revRes.ok) {
            const revData = await revRes.json();
            setProctorReviewEvents(Array.isArray(revData.events) ? revData.events : []);
            setProctorReviewScore(typeof revData.reviewRiskScore === 'number' ? revData.reviewRiskScore : null);
            setServerBehavioralSignals(Array.isArray(revData.serverBehavioralSignals) ? revData.serverBehavioralSignals : []);
          }
        } catch (_) {}
      } catch (err) {
        console.error("Error fetching submission:", err);
        setError("Failed to load submission data: " + err.message);
      } finally {
        setLoading(false);
      }
    };

    fetchSubmissionData();
  }, [submissionId, navigate]);

  const handleReviewSignalDisposition = async (eventId, reviewStatus) => {
    setReviewUpdatingId(eventId);
    try {
      const reviewerNote = reviewNotesByEvent[eventId] || '';
      const res = await apiClient(`/api/proctoring/events/${eventId}/review`, {
        method: 'PATCH',
        body: JSON.stringify({ reviewStatus, reviewerNote, submissionId })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to update review disposition.');
      }
      setProctorReviewEvents((prev) =>
        prev.map((ev) =>
          ev.id === eventId
            ? { ...ev, reviewStatus: data.reviewStatus, adminNotes: data.reviewerNote, reviewedAt: data.reviewedAt }
            : ev
        )
      );
      if (typeof data.recalculatedRiskScore === 'number') {
        setProctorReviewScore(data.recalculatedRiskScore);
        setSubmission((prev) =>
          prev
            ? {
                ...prev,
                marks_adjustments: {
                  ...(prev.marks_adjustments || {}),
                  ai_risk_score: data.recalculatedRiskScore
                }
              }
            : prev
        );
      }
      toast.success(
        reviewStatus === 'CLEARED_FALSE_POSITIVE'
          ? 'Signal cleared as false positive; review score recalculated.'
          : 'Signal confirmed for institutional review.'
      );
    } catch (err) {
      toast.error(err.message || 'Could not save review decision.');
    } finally {
      setReviewUpdatingId(null);
    }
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

  const calculateAutoMark = (question) => {
    const studentAnswer = submission?.answers?.[question.id];
    
    // Unattempted
    if (
      studentAnswer === undefined || 
      studentAnswer === null || 
      studentAnswer === '' || 
      (Array.isArray(studentAnswer) && studentAnswer.length === 0)
    ) {
      return 0;
    }

    const qType = question.question_type || question.type;
    const posMarks = parseFloat(question.positive_marks) || parseFloat(exam?.correct_marks) || 4;
    const negMarks = question.negative_marks !== null && question.negative_marks !== undefined && question.negative_marks !== '' 
      ? parseFloat(question.negative_marks) 
      : (exam?.negative_marks !== null && exam?.negative_marks !== undefined && exam?.negative_marks !== '' 
        ? parseFloat(exam.negative_marks) 
        : 0);
    const policy = question.scoring_policy || 'exact_match';

    // Parse correct answers
    let correctList = [];
    try {
      correctList = JSON.parse(question.correct_answer);
      if (!Array.isArray(correctList)) {
        correctList = [correctList];
      }
    } catch (e) {
      if (question.correct_answer) {
        correctList = [question.correct_answer];
      }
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
      
      const parsedRange = parseNumericalRangeSafe(question.correct_answer);
      if (parsedRange) {
        const eps = 1e-9;
        return (sNum >= parsedRange.min - eps && sNum <= parsedRange.max + eps) ? posMarks : -penalty;
      } else {
        const cNum = parseFloat(question.correct_answer);
        if (!isNaN(cNum) && Math.abs(sNum - cNum) < 0.0101) {
          return posMarks;
        }
        return -penalty;
      }
    }

    // 2. Single Correct MCQ & True/False
    if (qType === 'mcq_single' || qType === 'true_false' || qType === 'single') {
      const isCorrect = correctList.includes(selectedList[0]);
      return isCorrect ? posMarks : -negMarks;
    }

    // 2b. Subjective Type (Evaluated manually)
    if (qType === 'subjective') {
      return 0;
    }

    // 3. Multiple Correct MCQ (Proportional JEE Advanced Partial Marking scaled to posMarks)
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

    // Fallback string matching
    const isMatch = String(studentAnswer).trim().toLowerCase() === String(question.correct_answer).trim().toLowerCase();
    return isMatch ? posMarks : -negMarks;
  };

  const handleOverrideChange = (qId, value) => {
    setMarkOverrides(prev => ({
      ...prev,
      [qId]: value === '' ? undefined : parseFloat(value) // allow clearing the override
    }));
  };

  // Shared function to calculate and save result
  const calculateAndSave = async (newStatus, overridesMap = markOverrides) => {
    const activeOverrides = overridesMap && typeof overridesMap === 'object' ? overridesMap : {};
    let totalScore = 0;
    let totalMarks = 0;
    let correctCount = 0;
    let wrongCount = 0;
    let unattemptedCount = 0;
    const subjectiveScores = {};

    questions.forEach(q => {
      if (q.status !== 'dropped') {
        totalMarks += (parseFloat(q.positive_marks) || parseFloat(exam.correct_marks) || 4);
      }
      const autoMark = calculateAutoMark(q);
      const rawOverride = activeOverrides[q.id];
      const hasOverride = rawOverride !== undefined && rawOverride !== null && rawOverride !== '' && !Number.isNaN(Number(rawOverride));
      const finalMark = hasOverride ? parseFloat(rawOverride) : autoMark;
      if (q.question_type === 'subjective' && hasOverride) {
        subjectiveScores[q.id] = finalMark;
      }
      totalScore += finalMark;
      const studentAns = submission?.answers?.[q.id];
      const hasAnswered = isStudentAnswerAttempted(studentAns);

      if (!hasAnswered && !hasOverride) {
        unattemptedCount++;
      } else if (!hasAnswered && q.question_type === 'subjective') {
        unattemptedCount++;
      } else if (finalMark > 0) {
        correctCount++;
      } else {
        wrongCount++;
      }
    });

    const percentage = totalMarks > 0 ? Math.round((totalScore / totalMarks) * 100) : 0;

    const payload = {
      status: newStatus,
      total_score: totalScore,
      total_marks: totalMarks,
      percentage,
      correct_count: correctCount,
      wrong_count: wrongCount,
      unattempted_count: unattemptedCount,
      marks_adjustments: activeOverrides,
      subjective_scores: subjectiveScores,
    };
    if (newStatus === 'published') {
      payload.published_at = new Date().toISOString();
    }

    const updateRes = await apiClient(`/api/admin/results/${submissionId}`, {
      method: 'PATCH',
      headers: { 'X-Audit-Reason': 'Manual review mark override and evaluation save' },
      body: JSON.stringify(payload)
    });

    if (!updateRes.ok) {
      const errData = await updateRes.json().catch(() => ({}));
      throw new Error(errData.error || 'Failed to update result on server');
    }

    const resData = await updateRes.json();
    if (resData.submission) {
      setSubmission(resData.submission);
    }
  };

  const saveOverridesToDatabase = async (newStatus = submission?.status, overridesMap = markOverrides) => {
    try {
      await calculateAndSave(newStatus || submission?.status, overridesMap);
      toast.success("Marks auto-saved & score updated in database!");
    } catch (err) {
      console.error("Auto-save failed:", err);
      toast.error("Failed to auto-save adjustments: " + err.message);
    }
  };

  const handleOverrideBlur = async () => {
    await saveOverridesToDatabase();
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.target.blur();
    }
  };

  const sendResultNotification = async () => {
    try {
      const response = await apiClient('/api/send-result-published-email', {
        method: 'POST',
        body: JSON.stringify({ submissionId })
      });

      if (!response.ok) {
        const errResult = await response.json().catch(() => ({}));
        throw new Error(errResult.error || 'Failed to dispatch email');
      }
    } catch (e) {
      console.error("Result published notification email dispatch failed:", e);
      toast.error("Result published to DB, but email notification failed: " + e.message);
    }
  };

  const handleManualSendEmail = async () => {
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
      toast.success(`✉️ Scorecard email sent successfully to ${student?.email || 'candidate'}!`);
    } catch (e) {
      console.error("Manual result email failed:", e);
      toast.error("Failed to send email: " + e.message);
    } finally {
      setSendingEmail(false);
    }
  };

  const handlePublish = async () => {
    const confirmed = await confirmDialog({
      title: 'Publish Examination Result',
      message: 'Publish this result? The student will immediately see their score on their dashboard.',
      confirmLabel: 'Publish'
    });
    if (!confirmed) return;
    setPublishing(true);
    try {
      await calculateAndSave('published');
      await logAuditEvent('PUBLISH_EXAM_RESULT', { status: 'published' });
      await sendResultNotification();
      toast.success('Result published! Student can now see their scorecard.');
      navigate('/admin/results');
    } catch (err) {
      console.error('Publish Error:', err);
      toast.error('Failed to publish result: ' + err.message);
    } finally {
      setPublishing(false);
    }
  };

  const handleUnpublish = async () => {
    const confirmed = await confirmDialog({
      title: 'Unpublish Result',
      message: 'Unpublish this result? The student will no longer see their scorecard until you republish.',
      confirmLabel: 'Unpublish',
      tone: 'danger'
    });
    if (!confirmed) return;
    setUnpublishing(true);
    try {
      const res = await apiClient(`/api/admin/results/${submissionId}/unpublish`, {
        method: 'POST',
        headers: { 'X-Audit-Reason': 'Submission review manual unpublish' }
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to unpublish');
      }
      await logAuditEvent('UNPUBLISH_EXAM_RESULT', { status: 'reviewed' });
      toast.success('Result unpublished. Student can no longer see this result.');
      navigate('/admin/results');
    } catch (err) {
      console.error('Unpublish Error:', err);
      toast.error('Failed to unpublish: ' + err.message);
    } finally {
      setUnpublishing(false);
    }
  };

  const handleRepublish = async () => {
    const confirmed = await confirmDialog({
      title: 'Save & Republish Marks',
      message: 'Save updated marks and republish? Changes will go live immediately on the student dashboard.',
      confirmLabel: 'Save & Republish'
    });
    if (!confirmed) return;
    setPublishing(true);
    try {
      await calculateAndSave('published');
      await logAuditEvent('MODIFY_AND_REPUBLISH_EXAM_RESULT', { 
        status: 'published',
        manual_overrides: markOverrides
      });
      await sendResultNotification();
      setEditMode(false);
      toast.success('Marks updated and result republished!');
    } catch (err) {
      console.error('Republish Error:', err);
      toast.error('Failed to republish: ' + err.message);
    } finally {
      setPublishing(false);
    }
  };

  const handleResetAttempt = async () => {
    const studentName = student?.full_name || 'Student';
    const examTitle = exam?.title || 'Exam';

    const confirmed = await confirmDialog({
      title: 'Reset Candidate Attempt',
      message: `Are you sure you want to RESET the attempt for ${studentName} on "${examTitle}"?\n\nThis will delete their exam submission permanently and let them take the test again.`,
      confirmLabel: 'Reset Attempt',
      tone: 'danger'
    });
    if (!confirmed) return;

    try {
      const res = await apiClient(`/api/admin/results/${submissionId}`, {
        method: 'DELETE'
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to delete submission');
      }
      await logAuditEvent('RESET_EXAM_ATTEMPT', {
        before_delete_answers: submission?.answers
      });
      toast.success("Attempt reset successfully. Candidate can now retake this exam.");
      navigate('/admin/dashboard');
    } catch (err) {
      console.error(err);
      toast.error("Failed to reset attempt: " + err.message);
    }
  };

  const handleToggleAccess = async () => {
    const studentName = student?.full_name || 'Student';
    const examTitle = exam?.title || 'Exam';
    const isBlocking = submission?.status !== 'blocked';

    const confirmed = await confirmDialog({
      title: isBlocking ? 'Revoke Scorecard Access' : 'Restore Scorecard Access',
      message: isBlocking
        ? `Are you sure you want to REVOKE access for ${studentName} on "${examTitle}"?\n\nThey will not be able to view their scorecard or attempt it again.`
        : `Are you sure you want to RESTORE access for ${studentName} on "${examTitle}"?`,
      confirmLabel: isBlocking ? 'Revoke Access' : 'Restore Access',
      tone: isBlocking ? 'danger' : 'primary'
    });
    if (!confirmed) return;

    try {
      const newStatus = isBlocking ? 'blocked' : 'submitted';
      const res = await apiClient(`/api/admin/results/${submissionId}`, {
        method: 'PATCH',
        headers: {
          'X-Audit-Reason': isBlocking
            ? 'Revoke candidate scorecard and attempt access'
            : 'Restore candidate scorecard access'
        },
        body: JSON.stringify({ status: newStatus })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to update access');
      }
      const data = await res.json();
      if (data.submission) setSubmission(data.submission);
      await logAuditEvent(isBlocking ? 'REVOKE_STUDENT_EXAM_ACCESS' : 'RESTORE_STUDENT_EXAM_ACCESS', {
        new_status: newStatus
      });
      toast.success(isBlocking ? "Access revoked successfully." : "Access restored successfully.");
    } catch (err) {
      console.error(err);
      toast.error("Failed to update access status: " + err.message);
    }
  };

  if (loading) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-black text-white flex items-center justify-center p-8">
        <div className="flex items-center gap-3 text-sm font-semibold text-slate-300">
          <span className="w-4 h-4 rounded-full border-2 border-emerald-400 border-t-transparent animate-spin" />
          Loading Submission Data...
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-black text-white flex items-center justify-center p-8">
        <div className="bg-[#090D16] border border-red-500/30 rounded-2xl p-6 text-center text-red-400 font-bold max-w-md">
          {error}
        </div>
      </div>
    );
  }

  // Calculate live stats for the header
  let liveTotalScore = 0;
  questions.forEach(q => {
    const autoMark = calculateAutoMark(q);
    const finalMark = markOverrides[q.id] !== undefined ? markOverrides[q.id] : autoMark;
    liveTotalScore += finalMark;
  });

  return (
    <div data-aegis-screen="" className="min-h-screen bg-black text-white p-4 sm:p-6 font-sans relative overflow-x-hidden">
      <div className="aegis-ambient-glow" />
      
      {/* Header & Back Button */}
      <div className="relative z-10 max-w-6xl mx-auto mb-5 flex flex-col xl:flex-row justify-between items-start xl:items-end gap-5 border-b border-white/[0.12] pb-5">
        <div>
          <Link to="/admin/dashboard" className="text-slate-400 hover:text-white mb-1 inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider min-h-[36px]">
            &larr; Back to Dashboard
          </Link>
          <span className="aegis-kicker mb-1">Assessment / human review</span>
          <h1 data-aegis-title="" className="text-3xl sm:text-4xl font-bold text-white tracking-tight">Review Submission</h1>
        </div>
        <div className="w-full xl:w-auto flex flex-wrap gap-2 border-t xl:border-t-0 xl:border-l border-white/[0.12] pt-3 xl:pt-0 xl:pl-5">
          <button
            onClick={handleResetAttempt}
            className="px-4 py-2.5 min-h-[44px] rounded-full font-semibold text-red-300 bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 transition-colors cursor-pointer text-xs uppercase tracking-wider"
          >
            Reset Attempt
          </button>
          
          {submission.status === 'blocked' ? (
            <button
              onClick={handleToggleAccess}
              className="px-4 py-2.5 min-h-[44px] rounded-full font-semibold text-emerald-300 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 transition-colors cursor-pointer text-xs uppercase tracking-wider"
            >
              Restore Access
            </button>
          ) : (
            <button
              onClick={handleToggleAccess}
              className="px-4 py-2.5 min-h-[44px] rounded-full font-semibold text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 transition-colors cursor-pointer text-xs uppercase tracking-wider"
            >
              Revoke Access
            </button>
          )}

          {/* ===== SCORECARD BUTTON (Always visible unless blocked) ===== */}
          {submission.status !== 'blocked' && (
            <Link
              to={`/admin/results/${submissionId}/scorecard`}
              className="px-4 py-2.5 min-h-[44px] rounded-full font-semibold text-white bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 transition-colors text-xs uppercase tracking-wider flex items-center justify-center cursor-pointer"
            >
              View Scorecard
            </Link>
          )}

          {submission.status === 'published' && (
            <button
              onClick={handleManualSendEmail}
              disabled={sendingEmail}
              className="px-4 py-2.5 min-h-[44px] rounded-full font-semibold text-cyan-300 bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 transition-colors text-xs uppercase tracking-wider flex items-center justify-center cursor-pointer disabled:opacity-50"
            >
              {sendingEmail ? 'Sending...' : 'Send Scorecard Email'}
            </button>
          )}

          {/* ===== PUBLISHED STATE BUTTONS ===== */}
          {submission.status === 'published' && (
            <>
              {!editMode ? (
                <button
                  onClick={() => {
                    originalOverridesRef.current = { ...markOverrides };
                    setEditMode(true);
                  }}
                  className="px-5 py-2.5 min-h-[44px] rounded-full font-semibold text-black bg-white hover:bg-neutral-200 transition-colors cursor-pointer text-xs uppercase tracking-wider"
                >
                  Edit Marks
                </button>
              ) : (
                <>
                  <button
                    onClick={handleRepublish}
                    disabled={publishing}
                    className="px-5 py-2.5 min-h-[44px] rounded-full font-semibold text-black bg-white hover:bg-neutral-200 transition-colors cursor-pointer text-xs uppercase tracking-wider disabled:opacity-50"
                  >
                    {publishing ? 'Republishing...' : 'Save & Republish'}
                  </button>
                  <button
                    onClick={async () => {
                      setEditMode(false);
                      if (originalOverridesRef.current) {
                        setMarkOverrides(originalOverridesRef.current);
                        await saveOverridesToDatabase(submission?.status, originalOverridesRef.current);
                      }
                    }}
                    className="px-4 py-2.5 min-h-[44px] rounded-full font-semibold text-slate-300 bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 transition-colors cursor-pointer text-xs uppercase tracking-wider"
                  >
                    Cancel Edit
                  </button>
                </>
              )}

              <button
                onClick={handleUnpublish}
                disabled={unpublishing}
                className="px-4 py-2.5 min-h-[44px] rounded-full font-semibold text-orange-300 bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/30 transition-colors cursor-pointer text-xs uppercase tracking-wider disabled:opacity-50"
              >
                {unpublishing ? 'Unpublishing...' : 'Unpublish'}
              </button>
            </>
          )}

          {/* ===== NOT YET PUBLISHED BUTTONS ===== */}
          {submission.status !== 'published' && submission.status !== 'blocked' && (
            <button
              onClick={handlePublish}
              disabled={publishing}
              className="px-6 py-2.5 min-h-[44px] rounded-full font-bold text-black bg-white hover:bg-neutral-200 transition-colors cursor-pointer text-xs uppercase tracking-wider disabled:opacity-50"
            >
              {publishing ? 'Publishing...' : 'Publish Result'}
            </button>
          )}
        </div>
      </div>

      {/* Status Banner */}
      {submission.status === 'published' && (
        <div className={`relative z-10 max-w-6xl mx-auto mb-5 px-4 py-3.5 border-l-2 font-semibold text-xs sm:text-sm flex items-center gap-3 ${
          editMode 
            ? 'bg-cyan-500/[0.06] border-cyan-400/50 text-cyan-200'
            : 'bg-emerald-500/[0.05] border-emerald-400/50 text-emerald-200'
        }`}>
          {editMode ? (
            <span>EDIT MODE — Modify marks below then click <strong className="text-white">Save & Republish</strong> to push changes live to the student dashboard.</span>
          ) : (
            <span>This result is <strong className="text-white">PUBLISHED</strong> and visible on the student's dashboard. Click <strong className="text-white">Edit Marks</strong> to change marks and republish.</span>
          )}
        </div>
      )}
      {submission.status === 'reviewed' && (
        <div className="relative z-10 max-w-6xl mx-auto mb-5 px-4 py-3.5 font-semibold text-xs sm:text-sm flex items-center gap-3 bg-amber-500/[0.06] border-l-2 border-amber-400/70 text-amber-200">
          <span>This result is <strong className="text-white">UNPUBLISHED</strong>. Student cannot see their result. Click <strong className="text-white">Publish Result</strong> to make it visible.</span>
        </div>
      )}

      {/* Meta Info Cards */}
      <section className="relative z-10 max-w-6xl mx-auto mb-6">
      <div className="flex items-end justify-between gap-4 border-b border-white/[0.12] pb-3 mb-1">
        <div>
          <span className="aegis-kicker">Review file / context</span>
          <h2 className="text-lg font-semibold text-white mt-1">Candidate, attempt and review state</h2>
        </div>
        <span className="text-xs font-mono text-slate-400">Attempt {attemptNumber}</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-0 border-b border-white/[0.12]">
        {/* Candidate Details Card */}
        <div className="bg-[#090D16]/25 p-5 border-b sm:border-r border-white/[0.1] space-y-2">
          <div className="flex justify-between items-center">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Candidate Details</span>
            <span className="text-[10px] font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/25 px-2.5 py-0.5 rounded-full">
              {student?.category || 'General'}
            </span>
          </div>
          <div>
            <p className="font-bold text-base text-white">{student?.full_name || 'Candidate'}</p>
            <p className="text-xs text-slate-400 font-mono">App ID: <strong className="text-slate-200">{student?.application_id || student?.id || 'N/A'}</strong></p>
            <p className="text-xs text-slate-400 font-mono">Roll No: <strong className="text-slate-200">{student?.application_id ? String(student.application_id).replace('HRTA', 'RL') : 'N/A'}</strong></p>
          </div>
          <div className="text-[11px] text-slate-400 pt-2 border-t border-white/[0.08] space-y-0.5">
            <p className="truncate">{student?.email || 'No email'}</p>
            {student?.phone && <p>{student?.phone}</p>}
            {student?.date_of_birth && <p>DOB: {student.date_of_birth}</p>}
          </div>
        </div>
        
        {/* Exam Details Card */}
        <div className="bg-[#090D16]/25 p-5 border-b xl:border-r border-white/[0.1] space-y-2">
          <div className="flex justify-between items-start gap-1">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Exam Details</span>
            <span className="bg-white/[0.08] text-slate-200 text-[10px] px-2.5 py-0.5 rounded-full font-bold uppercase shrink-0">
              Attempt #{attemptNumber}
            </span>
          </div>
          <div>
            <p className="font-bold text-base text-white">{exam?.title || 'Examination'}</p>
            <p className="text-xs text-slate-400">Subject: <strong className="text-slate-200">{exam?.subject || 'General'}</strong></p>
          </div>
          <div className="text-[11px] text-slate-400 pt-2 border-t border-white/[0.08] space-y-0.5">
            <p>Total Time Spent: <strong className="text-cyan-300 font-mono">{calculateTotalTimeSpent(submission?.started_at, submission?.submitted_at, submission?.question_statuses)}</strong></p>
            <p>Submitted: {submission?.submitted_at ? new Date(submission.submitted_at).toLocaleString() : 'In Progress'}</p>
          </div>
        </div>

        {/* Live Score Preview Card */}
        <div className="bg-[#090D16]/25 p-5 border-b sm:border-r border-white/[0.1] space-y-2">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">Live Score Preview</span>
          <div className="flex items-baseline gap-2">
            <p className="font-black text-3xl text-white">{liveTotalScore}</p>
            <p className="text-xs text-slate-400">/ {questions.reduce((acc, q) => acc + (parseFloat(q.positive_marks) || parseFloat(exam?.correct_marks) || 4), 0)} Marks</p>
          </div>
          <div className="text-[11px] text-slate-400 pt-2 border-t border-white/[0.08] flex justify-between">
            <span>Accuracy: <strong className="text-emerald-400">{questions.length > 0 ? Math.round((liveTotalScore / questions.reduce((acc, q) => acc + (parseFloat(q.positive_marks) || parseFloat(exam?.correct_marks) || 4), 0)) * 100) : 0}%</strong></span>
            <span>Status: <strong className="uppercase text-cyan-300">{submission?.status}</strong></span>
          </div>
        </div>

        {/* Proctoring & Telemetry Integrity Card */}
        <div className="bg-[#090D16]/25 p-5 border-b border-white/[0.1] space-y-2">
          <div className="flex justify-between items-center">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Human Review Priority</span>
            <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full uppercase ${
              (proctorReviewScore ?? submission?.marks_adjustments?.ai_risk_score ?? 0) > 30 ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30' : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
            }`}>
              {(proctorReviewScore ?? submission?.marks_adjustments?.ai_risk_score ?? 0) > 30 ? 'Needs Review' : 'Nominal'}
            </span>
          </div>
          <p className={`font-black text-3xl ${(proctorReviewScore ?? submission?.marks_adjustments?.ai_risk_score ?? 0) > 30 ? 'text-amber-300' : 'text-emerald-400'}`}>
            {proctorReviewScore ?? submission?.marks_adjustments?.ai_risk_score ?? 0}%
          </p>
          <div className="text-[11px] text-slate-400 pt-2 border-t border-white/[0.08] flex justify-between items-center">
            <span>Auto-Disqualify: <strong className="text-emerald-300">Disabled</strong></span>
            <strong className="font-mono text-white">{proctorReviewEvents.length || auditLogs.length} signals</strong>
          </div>
        </div>
      </div>
      </section>

      {/* Human-in-the-Loop Proctoring Signal Review Queue */}
      {(proctorReviewEvents.length > 0 || serverBehavioralSignals.length > 0) && (
        <section className="relative z-10 max-w-6xl mx-auto bg-[#090D16]/35 border-y border-white/[0.14] mb-8 overflow-hidden">
          <div className="p-4 sm:p-5 bg-white/[0.02] border-b border-white/[0.1] flex flex-wrap justify-between items-center gap-3">
            <div>
              <h3 className="text-sm font-bold text-white">
                Human Invigilator Signal Review Queue ({proctorReviewEvents.length} Recorded Signals)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Client browser telemetry is strictly a risk signal—never automatic proof. Clear false positives (dim lighting, shared rooms, OS popups) or confirm genuine incidents with an audited note.
              </p>
            </div>
            <span className="text-[11px] font-mono px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300">
              Audit-Logged Human Review
            </span>
          </div>

          <div className="p-4 sm:p-5 space-y-0 max-h-[28rem] overflow-y-auto">
            {proctorReviewEvents.map((ev) => {
              const isServerObserved = String(ev.evidenceTrust || '').startsWith('server_observed');
              const isCleared = ev.reviewStatus === 'CLEARED_FALSE_POSITIVE';
              const isConfirmed = ev.reviewStatus === 'CONFIRMED_FLAGGED';
              return (
                <div
                  key={ev.id}
                  className={`p-4 border-b flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                    isCleared
                      ? 'bg-emerald-500/[0.04] border-emerald-500/20'
                      : isConfirmed
                        ? 'bg-rose-500/[0.06] border-rose-500/30'
                        : 'bg-black/50 border-white/[0.08]'
                  }`}
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono text-slate-400">
                        {ev.occurredAt ? new Date(ev.occurredAt).toLocaleTimeString() : '—'}
                      </span>
                      <span className="font-mono font-bold text-white">{ev.eventType}</span>
                      <span
                        className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                          isServerObserved
                            ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                            : 'bg-white/5 text-slate-300 border-white/15'
                        }`}
                      >
                        {isServerObserved ? 'SERVER OBSERVED' : 'CLIENT SIGNAL'}
                      </span>
                      <span className="text-[11px] text-slate-400">(+{ev.effectiveWeight} weight)</span>
                      <span
                        className={`text-[11px] font-semibold ${
                          isCleared ? 'text-emerald-400' : isConfirmed ? 'text-rose-400' : 'text-amber-300'
                        }`}
                      >
                        &bull; {String(ev.reviewStatus || 'PENDING_HUMAN_REVIEW').replace(/_/g, ' ')}
                      </span>
                    </div>
                    {ev.detail && <p className="text-xs text-slate-300">{ev.detail}</p>}
                    {ev.adminNotes && (
                      <p className="text-[11px] text-cyan-300 font-mono">Invigilator Note: {ev.adminNotes}</p>
                    )}
                    {ev.snapshotUrl && (
                      <a
                        href={sanitizeHrefUrl(ev.snapshotUrl) || '#'}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block text-[11px] text-cyan-400 underline hover:text-cyan-300"
                      >
                        Inspect Raw Snapshot Evidence
                      </a>
                    )}
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                    <input
                      type="text"
                      value={reviewNotesByEvent[ev.id] ?? ev.adminNotes ?? ''}
                      onChange={(e) =>
                        setReviewNotesByEvent((prev) => ({ ...prev, [ev.id]: e.target.value }))
                      }
                      placeholder="Optional invigilator note..."
                      className="px-3 py-1.5 rounded-lg bg-black/70 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400 sm:w-48"
                    />
                    <button
                      type="button"
                      disabled={reviewUpdatingId === ev.id}
                      onClick={() => handleReviewSignalDisposition(ev.id, 'CLEARED_FALSE_POSITIVE')}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-50 border border-emerald-500/30 text-emerald-300 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
                    >
                      Clear (False Positive)
                    </button>
                    <button
                      type="button"
                      disabled={reviewUpdatingId === ev.id}
                      onClick={() => handleReviewSignalDisposition(ev.id, 'CONFIRMED_FLAGGED')}
                      className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-50 border border-rose-500/30 text-rose-300 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
                    >
                      Confirm Flag
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Proctoring & Security Audit Trail Timeline Section */}
      <div className="relative z-10 max-w-6xl mx-auto bg-[#090D16] rounded-3xl border border-white/[0.08] mb-8 overflow-hidden">
        <div
          onClick={() => setShowLogsSection(!showLogsSection)}
          className="p-4 sm:p-5 bg-white/[0.03] border-b border-white/[0.08] flex justify-between items-center cursor-pointer hover:bg-white/[0.05] transition-colors gap-3"
        >
          <div>
            <h3 className="text-sm font-bold text-white">
              Candidate Proctoring & Security Audit Trail ({auditLogs.length} Events)
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Full chronological timeline of camera health, facial missing alerts, tab switches, and submission checkpoints.
            </p>
          </div>
          <button className="text-xs font-bold text-emerald-400 hover:text-emerald-300 font-mono shrink-0">
            {showLogsSection ? '▲ Hide Audit Logs' : '▼ View Audit Logs'}
          </button>
        </div>

        {showLogsSection && (
          <div className="p-4 overflow-x-auto max-h-72 overflow-y-auto bg-black">
            {auditLogs.length > 0 ? (
              <table className="w-full min-w-[640px] text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-white/[0.04] border-b border-white/[0.08] text-slate-400 font-bold uppercase text-[10px]">
                    <th className="p-3">Timestamp</th>
                    <th className="p-3">Action / Event</th>
                    <th className="p-3">Severity</th>
                    <th className="p-3">Event Details & Description</th>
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
                        <td className="p-3 text-slate-300 whitespace-nowrap">
                          {new Date(log.timestamp || log.created_at).toLocaleString()}
                        </td>
                        <td className="p-3 font-bold whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] border ${
                            isAlert ? 'bg-red-500/15 text-red-300 border-red-500/30' : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                          }`}>
                            {log.action}
                          </span>
                        </td>
                        <td className="p-3">
                          <span className={`font-bold ${isAlert ? 'text-red-400' : 'text-emerald-400'}`}>
                            {isAlert ? 'ALERT' : 'INFO'}
                          </span>
                        </td>
                        <td className="p-3 text-slate-200 font-sans text-xs">
                          {typeof log.details === 'object'
                            ? JSON.stringify(log.details)
                            : log.details || log.reason || 'Event recorded'}
                        </td>
                        <td className="p-3 text-slate-400 whitespace-nowrap">
                          {log.display_name || log.user_role || 'Candidate'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <div className="p-6 text-center text-slate-400 text-xs italic">
                No automated violation warnings or suspicious alerts logged during this exam attempt.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Question Review List */}
      <div className="relative z-10 max-w-6xl mx-auto space-y-5">
        <div className="border-b border-white/[0.12] pb-3">
          <span className="aegis-kicker">Assessment / response ledger</span>
          <h2 className="text-xl font-semibold text-white mt-1">Question-by-question breakdown</h2>
          <p className="text-xs text-slate-400 mt-1">Compare the submitted answer with the provisional key, then inspect or adjust marks where permitted.</p>
        </div>
        
        {questions.map((q, index) => {
          const studentAnswer = submission?.answers?.[q.id];
          const hasAnswered = isStudentAnswerAttempted(studentAnswer);
          const autoMark = calculateAutoMark(q);
          const hasOverride = markOverrides[q.id] !== undefined;
          const currentMark = hasOverride ? markOverrides[q.id] : autoMark;
          const questionTimeSpent = submission?.question_statuses?.[q.id];

          return (
            <article key={q.id} className="bg-[#090D16]/35 p-5 sm:p-6 border-y border-white/[0.12] relative overflow-hidden">
              
              {/* Question Status Indicator Strip */}
              <div className={`absolute left-0 top-0 bottom-0 w-1.5 ${
                !hasAnswered ? 'bg-slate-600' : currentMark > 0 ? 'bg-emerald-500' : 'bg-red-500'
              }`}></div>

              <div className="pl-3 sm:pl-4">
                <div className="flex flex-wrap justify-between items-start gap-2 mb-4">
                  <div className="font-bold text-lg text-white">Question {index + 1}</div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {questionTimeSpent !== undefined && (
                      <span className="text-xs font-bold text-cyan-300 bg-cyan-500/10 border border-cyan-500/25 px-3 py-1 rounded-full">
                        Time Spent: {formatDuration(questionTimeSpent)}
                      </span>
                    )}
                    <div className="text-xs font-semibold text-slate-300 bg-white/[0.06] border border-white/[0.08] px-3 py-1 rounded-full">
                      Type: {q.question_type} | Max Marks: {q.positive_marks || exam.correct_marks}
                    </div>
                  </div>
                </div>

                <div className="text-slate-100 font-medium mb-4 whitespace-pre-wrap leading-relaxed">
                  {q.question_text}
                </div>
                
                {q.image_url && (
                  <div className="mb-4 inline-block rounded-xl bg-white p-2 border border-white/10">
                    <img src={q.image_url} alt="Question Graphic" className="max-w-full sm:max-w-md h-auto rounded object-contain" />
                  </div>
                )}

                {q.question_type === 'subjective' ? (
                  <div className="space-y-4 mb-4">
                    {/* Student Typed Work */}
                    <div className="bg-black p-4 rounded-2xl border border-white/[0.08]">
                      <span className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-2">
                        Candidate's Typed Explanation / Steps:
                      </span>
                      <div className="text-sm font-sans text-slate-100 whitespace-pre-wrap bg-[#090D16] p-3.5 rounded-xl border border-white/[0.08]">
                        {studentAnswer?.text ? studentAnswer.text : (typeof studentAnswer === 'string' && studentAnswer.trim() ? studentAnswer : <em className="text-slate-500">No typed text provided</em>)}
                      </div>
                    </div>

                    {/* Student Handwritten Work Gallery */}
                    <div className="bg-black p-4 rounded-2xl border border-white/[0.08]">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                          Handwritten Pages Uploaded:
                        </span>
                        <span className="text-xs font-bold text-white bg-white/[0.08] px-2.5 py-0.5 rounded-full">
                          {Array.isArray(studentAnswer?.images) ? studentAnswer.images.length : 0} Page(s)
                        </span>
                      </div>

                      {Array.isArray(studentAnswer?.images) && studentAnswer.images.length > 0 ? (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                          {studentAnswer.images.map((img, idx) => (
                            <div key={img.id || idx} className="bg-[#090D16] p-2 rounded-xl border border-white/[0.08] flex flex-col items-center">
                              <a
                                href={sanitizeHrefUrl(img.secure_url) || '#'}
                                target="_blank"
                                rel="noreferrer"
                                className="w-full h-32 bg-black rounded-lg overflow-hidden flex items-center justify-center cursor-zoom-in"
                              >
                                <img src={sanitizeHrefUrl(img.secure_url) || ''} alt={`Page ${img.page_number}`} className="max-h-full max-w-full object-contain" />
                              </a>
                              <div className="w-full flex items-center justify-between mt-2 text-xs">
                                <span className="font-bold text-white">Page {img.page_number}</span>
                                <a href={sanitizeHrefUrl(img.secure_url) || '#'} target="_blank" rel="noreferrer" className="text-emerald-400 hover:underline text-[11px] font-semibold">
                                  Full Res ↗
                                </a>
                              </div>
                              {img.optimized_size_bytes && (
                                <span className="text-[10px] text-slate-500 font-mono self-start mt-0.5">
                                  {(img.optimized_size_bytes / (1024 * 1024)).toFixed(1)} MB
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="text-xs text-slate-500 italic bg-[#090D16] p-3 rounded-xl border border-dashed border-white/[0.1] text-center">
                          No handwritten photo pages uploaded for this question.
                        </div>
                      )}
                    </div>

                    {/* Reference / Model Rubric */}
                    <div className="bg-emerald-500/10 p-4 rounded-2xl border border-emerald-500/25">
                      <span className="block text-[11px] font-bold text-emerald-300 uppercase tracking-wider mb-1.5">
                        Evaluation Rubric / Reference Model Answer:
                      </span>
                      <div className="text-sm font-sans text-emerald-100 whitespace-pre-wrap bg-black/60 p-3.5 rounded-xl border border-emerald-500/20">
                        {q.model_answer || q.correct_answer || 'Subjective response evaluated manually by evaluator.'}
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    {q.options && Array.isArray(q.options) && (q.question_type === 'mcq_single' || q.question_type === 'mcq_multiple') && (
                      <div className="mb-4 space-y-2">
                        <span className="text-slate-400 block text-[10px] uppercase font-bold tracking-wider">Options & Selected Choices:</span>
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
                                    : 'bg-black border-white/[0.08] text-slate-400'
                                }`}
                              >
                                <div className="flex items-center gap-2 text-xs font-semibold font-sans">
                                  <span className="text-sm font-sans">
                                    {isSelected ? '☑' : '☐'}
                                  </span>
                                  <span>{parsed.text}</span>
                                  {isCorrect && isSelected && (
                                    <span className="ml-auto text-[10px] font-bold bg-emerald-500/25 text-emerald-200 px-2 py-0.5 rounded-full font-sans">
                                      Correct & Selected
                                    </span>
                                  )}
                                  {isCorrect && !isSelected && (
                                    <span className="ml-auto text-[10px] font-medium bg-emerald-500/15 text-emerald-300 px-2 py-0.5 rounded-full font-sans">
                                      Correct (Not Selected)
                                    </span>
                                  )}
                                  {!isCorrect && isSelected && (
                                    <span className="ml-auto text-[10px] font-bold bg-red-500/25 text-red-200 px-2 py-0.5 rounded-full font-sans">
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

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-0 bg-black/25 border-y border-white/[0.12] mb-4">
                      <div>
                        <span className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">Student's Answer</span>
                        <span className={`font-mono text-base font-bold ${!hasAnswered ? 'text-slate-500 italic' : 'text-white'}`}>
                          {formatResponse(studentAnswer, q.options, q.question_type || q.type)}
                        </span>
                      </div>
                      <div className="border-t md:border-t-0 md:border-l border-white/[0.1] mt-3 md:mt-0 pt-3 md:pt-0 md:pl-5">
                        <span className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">Provisional Key</span>
                        <span className="font-mono text-base font-bold text-emerald-400">
                          {formatKey(q.correct_answer, q.options, q.question_type || q.type)}
                        </span>
                      </div>
                    </div>
                  </>
                )}

                {/* Marking Override Engine — only editable when not published OR in edit mode */}
                <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 border-l-2 ${
                  editMode || submission.status !== 'published'
                    ? 'bg-cyan-500/10 border-cyan-500/25'
                    : 'bg-black border-white/[0.08]'
                }`}>
                  <div className="flex flex-col">
                    <span className="text-sm font-bold text-white">Auto-Calculated Marks: {autoMark}</span>
                    {hasOverride && <span className="text-xs text-amber-400 font-bold mt-1">Manual Override Active</span>}
                    {submission.status === 'published' && !editMode && (
                      <span className="text-xs text-slate-400 font-medium mt-1">Click "Edit Marks" to change</span>
                    )}
                  </div>
                  
                  <div className="flex items-center space-x-3">
                    <label className="text-xs font-bold text-slate-300 uppercase tracking-wider">Final Awarded Marks:</label>
                    <input 
                      type="number"
                      step="any"
                      value={markOverrides[q.id] !== undefined ? markOverrides[q.id] : ''}
                      onChange={(e) => handleOverrideChange(q.id, e.target.value)}
                      onBlur={handleOverrideBlur}
                      onKeyDown={handleKeyDown}
                      placeholder={autoMark.toString()}
                      disabled={submission.status === 'published' && !editMode}
                      className={`w-24 px-3 py-2 min-h-[44px] border rounded-xl font-bold focus:outline-none focus:border-emerald-400 ${
                        submission.status === 'published' && !editMode
                          ? 'bg-white/[0.04] border-white/[0.08] text-slate-500 cursor-not-allowed'
                          : hasOverride
                          ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                          : 'bg-black border-white/[0.15] text-white'
                      }`}
                    />
                  </div>
                </div>

              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
};

export default ReviewSubmission;
