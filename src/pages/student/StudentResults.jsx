import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getAuthToken } from '../../lib/authToken';
import { apiClient, PORTAL_URL } from '../../lib/api';
import { sanitizeHrefUrl } from '../../lib/urlSafety';
import { parseNumericalRangeSafe, computeMcqMultiplePartialScore } from '../../lib/examScoringMath';
import QRCodeGenerator from '../../components/QRCodeGenerator';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';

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

const StudentResults = () => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [student, setStudent] = useState(null);
  const [results, setResults] = useState([]);
  const [selectedResult, setSelectedResult] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [subjectStats, setSubjectStats] = useState({});
  const [isBlocked, setIsBlocked] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [urlToken, setUrlToken] = useState(() => new URLSearchParams(window.location.search).get('token') || '');

  const calculateStats = (qList, resultObj) => {
    const stats = {};
    const answers = resultObj.answers || {};
    const timeSpentObj = resultObj.question_statuses || {};

    qList.forEach(q => {
      // Group subjects (Physics, Chemistry, Mathematics, Other)
      const rawTopic = q.topic || resultObj.exams?.subject || 'Other';
      let subject;
      if (rawTopic.toLowerCase().includes('phys')) subject = 'Physics';
      else if (rawTopic.toLowerCase().includes('chem')) subject = 'Chemistry';
      else if (rawTopic.toLowerCase().includes('math')) subject = 'Mathematics';
      else subject = rawTopic;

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
      const hasAnswered = studentAnswer !== undefined && studentAnswer !== null && studentAnswer !== "" && (!Array.isArray(studentAnswer) || studentAnswer.length > 0);

      const isDropped = q?.status === 'dropped' || Boolean(q?.is_dropped);
      const posMarks = q.positive_marks !== null && q.positive_marks !== undefined && q.positive_marks !== '' 
        ? parseFloat(q.positive_marks) 
        : (resultObj.exams?.correct_marks !== null && resultObj.exams?.correct_marks !== undefined && resultObj.exams?.correct_marks !== '' 
          ? parseFloat(resultObj.exams.correct_marks) 
          : 4);
          
      const negMarks = q.negative_marks !== null && q.negative_marks !== undefined && q.negative_marks !== '' 
        ? parseFloat(q.negative_marks) 
        : (resultObj.exams?.negative_marks !== null && resultObj.exams?.negative_marks !== undefined && resultObj.exams?.negative_marks !== '' 
          ? parseFloat(resultObj.exams.negative_marks) 
          : 0);

      // Sum time spent
      const timeSecs = parseInt(timeSpentObj[q.id]) || 0;
      stats[subject].time_spent += timeSecs;

      if (isDropped) {
        return;
      }
      stats[subject].total_marks += posMarks;

      if (!hasAnswered) {
        stats[subject].unattempted++;
      } else {
        const qType = q.question_type || q.type;

        let correctList = [];
        try {
          correctList = JSON.parse(q.correct_answer);
          if (!Array.isArray(correctList)) correctList = [correctList];
        } catch (e) {
          if (q.correct_answer) correctList = [q.correct_answer];
        }
        correctList = Array.from(new Set(correctList.map(item => normalizeOptionForComparison(item)).filter(Boolean)));

        let selectedList = [];
        if (Array.isArray(studentAnswer)) {
          selectedList = Array.from(new Set(studentAnswer.map(item => normalizeOptionForComparison(item)).filter(Boolean)));
        } else {
          const single = normalizeOptionForComparison(studentAnswer);
          selectedList = single ? [single] : [];
        }

        if (qType === "numerical_integer" || qType === "numerical_decimal" || qType === "numerical") {
          const sNum = parseFloat(studentAnswer);
          const penalty = negMarks;
          
          if (isNaN(sNum)) {
            stats[subject].incorrect++;
            stats[subject].gained_marks -= penalty;
          } else {
            const parsedRange = parseNumericalRangeSafe(q.correct_answer);
            if (parsedRange) {
              const eps = 1e-9;
              if (sNum >= parsedRange.min - eps && sNum <= parsedRange.max + eps) {
                stats[subject].correct++;
                stats[subject].gained_marks += posMarks;
              } else {
                stats[subject].incorrect++;
                stats[subject].gained_marks -= penalty;
              }
            } else {
              const cNum = parseFloat(q.correct_answer);
              if (!isNaN(cNum) && Math.abs(sNum - cNum) < 0.0101) {
                stats[subject].correct++;
                stats[subject].gained_marks += posMarks;
              } else {
                stats[subject].incorrect++;
                stats[subject].gained_marks -= penalty;
              }
            }
          }
        } else if (qType === "mcq_single" || qType === "true_false" || qType === "single") {
          if (correctList.includes(selectedList[0])) {
            stats[subject].correct++;
            stats[subject].gained_marks += posMarks;
          } else {
            stats[subject].incorrect++;
            stats[subject].gained_marks -= negMarks;
          }
        } else if (qType === "subjective") {
          // Subjective evaluation: pending manual evaluation, no automatic negative penalty
        } else if (qType === "mcq_multiple" || qType === "multiple") {
          const hasIncorrect = selectedList.some(item => !correctList.includes(item));
          if (hasIncorrect) {
            stats[subject].incorrect++;
            stats[subject].gained_marks -= negMarks;
          } else {
            const numSel = selectedList.length;
            const numCor = correctList.length;

            if (numSel === numCor && numCor > 0) {
              stats[subject].correct++;
              stats[subject].gained_marks += posMarks;
            } else if (numSel < numCor && numSel > 0) {
              stats[subject].partial++;
              stats[subject].gained_marks += computeMcqMultiplePartialScore(numSel, numCor, posMarks);
            } else {
              stats[subject].unattempted++;
            }
          }
        } else {
          if (String(studentAnswer).trim().toLowerCase() === String(q.correct_answer).trim().toLowerCase()) {
            stats[subject].correct++;
            stats[subject].gained_marks += posMarks;
          } else {
            stats[subject].incorrect++;
            stats[subject].gained_marks -= negMarks;
          }
        }
      }
    });

    setSubjectStats(stats);
  };

  useEffect(() => {
    const fetchResults = async () => {
      try {
        const queryParams = new URLSearchParams(window.location.search);
        const resultId = queryParams.get('resultId');
        const token = queryParams.get('token');

        if (token && typeof window !== 'undefined' && window.history?.replaceState) {
          queryParams.delete('token');
          const remainingQuery = queryParams.toString();
          const scrubbedUrl = `${window.location.pathname}${remainingQuery ? `?${remainingQuery}` : ''}${window.location.hash || ''}`;
          window.history.replaceState(null, '', scrubbedUrl);
        }

        if (!resultId || resultId === 'undefined' || resultId === 'null') {
          setIsBlocked(true);
          setErrorMessage('Access Denied: Result ID is required.');
          setLoading(false);
          return;
        }

        // Get student's session token to verify identity securely in the backend
        const sessionToken = await getAuthToken();

        if (!token && !sessionToken) {
          setIsBlocked(true);
          setErrorMessage('Access Denied: Scorecards can only be accessed using the unique link sent to your registered email address or by logging into your portal.');
          setLoading(false);
          return;
        }

        const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));
        const urlTokenParam = token ? `&token=${token}` : '';
        
        const headers = {};
        if (sessionToken) {
          headers['Authorization'] = `Bearer ${sessionToken}`;
        }

        const response = await fetch(
          `${apiBaseUrl}/api/verify-scorecard-token?resultId=${resultId}${urlTokenParam}`,
          { headers }
        );
        
        if (!response.ok) {
          const errData = await response.json();
          setIsBlocked(true);
          setErrorMessage(errData.error || 'Invalid or expired secure scorecard token.');
          setLoading(false);
          return;
        }

        const data = await response.json();
        setStudent(data.result.students);
        setResults([data.result]);
        setQuestions(data.questions);
        setSelectedResult(data.result);
        
        // Calculate subject stats
        calculateStats(data.questions, data.result);

      } catch (err) {
        console.error('Error fetching scorecard:', err);
        setIsBlocked(true);
        setErrorMessage('Failed to load scorecard. Please check your network connection.');
      } finally {
        setLoading(false);
      }
    };

    fetchResults();
  }, []);

  useEffect(() => {
    // No-op - calculation is handled directly upon verification endpoint fetch
  }, [selectedResult]);

  const calculateAutoMarkForQuestion = (q, studentAnswer, posMarks, negMarks) => {
    if (studentAnswer === undefined || studentAnswer === null || studentAnswer === '' || (Array.isArray(studentAnswer) && studentAnswer.length === 0)) {
      return 0;
    }

    const qType = q.question_type || q.type;
    const policy = q.scoring_policy || 'exact_match';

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
    if (qType === 'numerical_integer' || qType === 'numerical_decimal' || qType === 'numerical') {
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

    // 2b. Subjective Questions (Evaluated manually, no automatic negative marking)
    if (qType === 'subjective') {
      return 0;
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

  const fetchQuestionsAndCalculateStats = async () => {
    try {
      const res = await apiClient(`/api/student/exams/${encodeURIComponent(selectedResult.exam_id)}/published-questions`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to load published questions');
      const qList = data?.questions || [];
      setQuestions(qList);

      const stats = {};
      const answers = selectedResult.answers || {};
      const timeSpentObj = selectedResult.question_statuses || {};

      qList.forEach(q => {
        // Group subjects (Physics, Chemistry, Mathematics, Other)
        const rawTopic = q.topic || selectedResult.exams?.subject || 'Other';
        let subject;
        if (rawTopic.toLowerCase().includes('phys')) subject = 'Physics';
        else if (rawTopic.toLowerCase().includes('chem')) subject = 'Chemistry';
        else if (rawTopic.toLowerCase().includes('math')) subject = 'Mathematics';
        else subject = rawTopic;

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
          hasAnswered = studentAnswer !== undefined && studentAnswer !== null && studentAnswer !== "" && (!Array.isArray(studentAnswer) || studentAnswer.length > 0);
        }

        const posMarks = q.positive_marks !== null && q.positive_marks !== undefined && q.positive_marks !== '' 
          ? parseFloat(q.positive_marks) 
          : (selectedResult.exams?.correct_marks !== null && selectedResult.exams?.correct_marks !== undefined && selectedResult.exams?.correct_marks !== '' 
            ? parseFloat(selectedResult.exams.correct_marks) 
            : 4);
            
        const negMarks = q.negative_marks !== null && q.negative_marks !== undefined && q.negative_marks !== '' 
          ? parseFloat(q.negative_marks) 
          : (selectedResult.exams?.negative_marks !== null && selectedResult.exams?.negative_marks !== undefined && selectedResult.exams?.negative_marks !== '' 
            ? parseFloat(selectedResult.exams.negative_marks) 
            : 0);
        stats[subject].total_marks += posMarks;

        // Sum time spent
        const timeSecs = parseInt(timeSpentObj[q.id]) || 0;
        stats[subject].time_spent += timeSecs;

        if (!hasAnswered) {
          stats[subject].unattempted++;
        } else {
          const qType = q.question_type || q.type;
          const policy = q.scoring_policy || "exact_match";

          let correctList = [];
          try {
            correctList = JSON.parse(q.correct_answer);
            if (!Array.isArray(correctList)) correctList = [correctList];
          } catch (e) {
            if (q.correct_answer) correctList = [q.correct_answer];
          }
          correctList = correctList.map(item => normalizeOptionForComparison(item));

          let selectedList = [];
          if (Array.isArray(studentAnswer)) {
            selectedList = studentAnswer.map(item => normalizeOptionForComparison(item));
          } else {
            selectedList = [normalizeOptionForComparison(studentAnswer)];
          }

          if (qType === "numerical_integer" || qType === "numerical_decimal" || qType === "numerical") {
            const sNum = parseFloat(studentAnswer);
            const penalty = negMarks;
            
            if (isNaN(sNum)) {
              stats[subject].incorrect++;
              stats[subject].gained_marks -= penalty;
            } else {
              const parsedRange = parseNumericalRangeSafe(q.correct_answer);
              if (parsedRange) {
                const eps = 1e-9;
                if (sNum >= parsedRange.min - eps && sNum <= parsedRange.max + eps) {
                  stats[subject].correct++;
                  stats[subject].gained_marks += posMarks;
                } else {
                  stats[subject].incorrect++;
                  stats[subject].gained_marks -= penalty;
                }
              } else {
                const cNum = parseFloat(q.correct_answer);
                if (!isNaN(cNum) && Math.abs(sNum - cNum) < 0.0101) {
                  stats[subject].correct++;
                  stats[subject].gained_marks += posMarks;
                } else {
                  stats[subject].incorrect++;
                  stats[subject].gained_marks -= penalty;
                }
              }
            }
          } else if (qType === "mcq_single" || qType === "true_false" || qType === "single") {
            if (correctList.includes(selectedList[0])) {
              stats[subject].correct++;
              stats[subject].gained_marks += posMarks;
            } else {
              stats[subject].incorrect++;
              stats[subject].gained_marks -= negMarks;
            }
          } else if (qType === "subjective") {
            // Subjective questions evaluated manually, no automatic negative marks
          } else if (qType === "mcq_multiple" || qType === "multiple") {
            const hasIncorrect = selectedList.some(item => !correctList.includes(item));
            if (hasIncorrect) {
              stats[subject].incorrect++;
              stats[subject].gained_marks -= negMarks;
            } else {
              const numSel = selectedList.length;
              const numCor = correctList.length;

              if (numSel === numCor && numCor > 0) {
                stats[subject].correct++;
                stats[subject].gained_marks += posMarks;
              } else if (numSel < numCor && numSel > 0) {
                stats[subject].partial++;
                stats[subject].gained_marks += computeMcqMultiplePartialScore(numSel, numCor, posMarks);
              } else {
                stats[subject].unattempted++;
              }
            }
          } else {
            if (String(studentAnswer).trim().toLowerCase() === String(q.correct_answer).trim().toLowerCase()) {
              stats[subject].correct++;
              stats[subject].gained_marks += posMarks;
            } else {
              stats[subject].incorrect++;
              stats[subject].gained_marks -= negMarks;
            }
          }
        }
      });

      setSubjectStats(stats);

    } catch (err) {
      console.error("Error evaluating subject stats:", err);
    }
  };

  const formatSubjectTime = (secs) => {
    if (!secs) return '00:00';
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const handlePrint = () => {
    window.print();
  };

  if (loading) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-[#0C0D10] flex items-center justify-center font-sans">
        <div className="text-white font-semibold text-base flex items-center gap-3">
          <svg className="animate-spin h-5 w-5 text-blue-400" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
          Generating Scorecards...
        </div>
      </div>
    );
  }

  if (isBlocked) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-[#080A0F] flex items-center justify-center font-sans p-6 text-white relative overflow-hidden">
        <div className="aegis-ambient-glow" />
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 top-0 h-[440px] z-0"
          style={{
            background:
              'radial-gradient(ellipse 65% 55% at 45% 0%, rgba(37,99,235,0.24) 0%, rgba(6,182,212,0.18) 45%, rgba(16,185,129,0.12) 72%, transparent 100%)',
          }}
        />

        <div className="relative z-10 max-w-lg w-full bg-[#141518] border border-white/[0.08] rounded-3xl p-8 text-center shadow-2xl">
          <div className="mx-auto w-16 h-16 bg-red-500/15 border border-red-500/30 rounded-2xl flex items-center justify-center mb-6">
            <svg className="w-8 h-8 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          </div>

          <h2 className="text-2xl font-bold tracking-tight text-white mb-3">
            Secure Scorecard Access Denied
          </h2>

          <p className="text-[#94A3B8] text-sm leading-relaxed mb-6">
            {errorMessage || 'For security and integrity reasons, candidate scorecards can only be accessed using the unique verification link sent to your registered email address.'}
          </p>

          <div className="bg-[#000000] border border-white/[0.08] rounded-2xl p-4 mb-6 text-left">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-400 mb-1.5">
              Instructions to Access
            </h4>
            <p className="text-[#94A3B8] text-xs leading-relaxed">
              Check your registered email inbox for the official results publication email from <span className="text-white font-semibold">HRTA Results</span> and click the <span className="text-white font-semibold">&quot;View Scorecard&quot;</span> button.
            </p>
          </div>

          <button
            onClick={() => navigate('/')}
            className="w-full min-h-[46px] bg-white hover:bg-neutral-200 text-black font-semibold py-2.5 px-6 rounded-full transition-colors text-sm cursor-pointer"
          >
            Return to Portal Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <div data-aegis-screen="" className="aegis-student-results min-h-screen bg-[#080A0F] text-white font-sans pb-14 print:bg-white print:text-black print:pb-0 print:p-0 print:m-0 print:overflow-visible print:h-auto relative overflow-x-hidden">
      {/* Holographic Crystal Emblem Prism Ambient Glow (Screen only) */}
      <div className="print:hidden aegis-ambient-glow" />
      <div
        aria-hidden="true"
        className="print:hidden pointer-events-none fixed inset-x-0 top-0 h-[440px] z-0"
        style={{
          background:
            'radial-gradient(ellipse 65% 55% at 45% 0%, rgba(37,99,235,0.24) 0%, rgba(6,182,212,0.18) 45%, rgba(16,185,129,0.12) 72%, transparent 100%)',
        }}
      />

      {/* Screen Header */}
      <div className="print:hidden relative z-10 border-b border-white/[0.08] bg-[#0C0D10]/85 backdrop-blur-xl py-4 px-4 sm:px-6 mb-8">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <p className="aegis-kicker print:hidden">Official Verified Record</p>
            <h1 data-aegis-title="" className="text-xl sm:text-2xl font-bold tracking-tight text-white mt-1 print:text-black">Candidate Scorecard</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
            {selectedResult && (
              selectedResult.status === 'published' ? (
                <button
                  onClick={() => navigate(`/student/exam/${selectedResult.exam_id}/review?resultId=${selectedResult.id}${urlToken ? `&token=${urlToken}` : ''}`)}
                  className="flex-1 sm:flex-initial min-h-[44px] bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-white font-semibold px-5 py-2 rounded-full text-xs transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                  id="view-cbt-solutions-btn"
                >
                  <svg className="w-4 h-4 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                  </svg>
                  <span>View Solutions (CBT)</span>
                </button>
              ) : (
                <div className="min-h-[44px] bg-white/[0.04] border border-white/[0.1] text-[#94A3B8] font-medium px-4 py-2 rounded-full text-xs inline-flex items-center gap-1.5" title="Answer key and CBT solutions unlock when official results are published.">
                  <span>Solutions Locked (Pending Publication)</span>
                </div>
              )
            )}
            <button
              onClick={handlePrint}
              disabled={!selectedResult}
              className="flex-1 sm:flex-initial min-h-[44px] bg-white text-black hover:bg-neutral-200 px-5 py-2 rounded-full font-semibold text-xs transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
              </svg>
              Download PDF
            </button>
          </div>
        </div>
      </div>

      <div className="relative z-10 max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col gap-6 print:block print:p-0 print:m-0 print:max-w-none print:w-full">
        <div className="w-full print:w-full print:p-0 print:m-0">
          {!selectedResult ? (
            <div className="bg-[#090D16] p-12 text-center text-[#94A3B8] border border-white/[0.08] rounded-2xl print:hidden text-sm">
              No scorecard record available yet.
            </div>
          ) : (
            <div id="scorecard-print-area" className="bg-[#090D16] border border-white/[0.08] rounded-3xl p-5 sm:p-8 print:bg-white print:text-black print:shadow-none print:border-none print:rounded-none print:p-0 print:m-0 print:w-full">
              
              <style>{`
                @media print {
                  #scorecard-print-area {
                    position: static !important;
                    width: 100% !important;
                    height: auto !important;
                    overflow: visible !important;
                    padding: 0 !important;
                    margin: 0 !important;
                    background: #ffffff !important;
                    color: #000000 !important;
                  }
                  #scorecard-print-area * {
                    color: #111827 !important;
                    border-color: #cbd5e1 !important;
                  }
                  .print-no-break {
                    page-break-inside: avoid !important;
                    break-inside: avoid !important;
                  }
                }
              `}</style>

              {/* Scorecard Header */}
              <div className="border-b border-white/[0.08] pb-5 mb-6 text-center relative flex flex-col sm:flex-row justify-center items-center gap-4">
                <img src="/assets/brand/aegis-orbit-logo.png" alt="HRTA Aegis" className="h-14 sm:h-16 w-14 sm:w-16 object-cover bg-black rounded-full border border-cyan-400/30 shrink-0" />
                <div className="flex-1 px-2">
                  <h2 className="text-white text-2xl font-bold uppercase tracking-tight">HRTA AEGIS</h2>
                  <p className="text-emerald-400 font-semibold text-xs tracking-[0.2em] uppercase mt-1">Excellence in Assessment</p>
                  <p className="text-white font-semibold text-sm sm:text-base mt-3 bg-[#000000] py-1.5 border border-white/[0.1] inline-block px-5 rounded-full">
                    {selectedResult.exams?.title} (Attempt #{selectedResult.attempt_number || 1}) — FINAL SCORECARD
                  </p>
                </div>
              </div>

              {/* Official Verification QR Code Box */}
              <div className="flex flex-col sm:flex-row items-center justify-between p-4 bg-[#000000] border-y border-white/[0.12] mb-6 gap-4 print-no-break">
                <div className="flex flex-col sm:flex-row items-center gap-4 text-center sm:text-left">
                  <div className="p-2 bg-white rounded-xl shrink-0">
                    <QRCodeGenerator
                      value={selectedResult?.id && (urlToken || selectedResult?.security_token)
                        ? `${PORTAL_URL}/verify-scorecard?resultId=${encodeURIComponent(selectedResult.id)}&token=${encodeURIComponent(urlToken || selectedResult.security_token)}`
                        : `${PORTAL_URL}/verify-scorecard`}
                      size={92}
                    />
                  </div>
                  <div>
                    <div className="text-white font-semibold text-sm">
                      Official Cryptographic Verification QR Code
                    </div>
                    <p className="text-xs text-[#94A3B8] mt-1 max-w-md leading-relaxed">
                      Scan this QR Code with any smartphone camera to verify the authenticity of this HRTA Scorecard directly against official records.
                    </p>
                  </div>
                </div>
                <div className="text-center sm:text-right text-xs text-[#94A3B8] font-mono shrink-0">
                  <div className="font-bold text-emerald-400 uppercase">Status: AUTHENTICATED</div>
                  <div>HRTA Digital Verification Stamp</div>
                </div>
              </div>

              {/* Candidate Details Grid */}
              <div className="border-y border-white/[0.12] mb-8 overflow-hidden text-sm bg-[#000000]">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[560px] text-left">
                    <tbody className="divide-y divide-white/[0.08]">
                      <tr>
                        <td className="w-1/4 bg-white/[0.03] p-3 font-semibold text-[#94A3B8] border-r border-white/[0.08]">Application Number</td>
                        <td className="w-1/4 p-3 font-bold font-mono text-cyan-400 border-r border-white/[0.08]">
                          {(() => {
                            const isUuid = (val) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val || '').trim());
                            const raw = student?.application_id || sessionStorage.getItem('appId') || sessionStorage.getItem('application_id');
                            if (raw && !isUuid(raw)) return raw;
                            const uid = student?.id || selectedResult?.student_id || '';
                            const suffix = uid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase();
                            return suffix ? `HRTA-${suffix}` : 'HRTA-STUDENT';
                          })()}
                        </td>
                        <td className="w-1/4 bg-white/[0.03] p-3 font-semibold text-[#94A3B8] border-r border-white/[0.08]">Attempt Number</td>
                        <td className="w-1/4 p-3 font-bold font-mono text-white">
                          Attempt #{selectedResult?.attempt_number || 1}
                        </td>
                      </tr>
                      <tr>
                        <td className="bg-white/[0.03] p-3 font-semibold text-[#94A3B8] border-r border-white/[0.08]">Candidate&apos;s Name</td>
                        <td className="p-3 font-bold uppercase text-white border-r border-white/[0.08]">{student?.full_name || 'Candidate'}</td>
                        <td className="bg-white/[0.03] p-3 font-semibold text-[#94A3B8] border-r border-white/[0.08]">Date of Birth</td>
                        <td className="p-3 font-medium text-white">{student?.date_of_birth || '—'}</td>
                      </tr>
                      <tr>
                        <td className="bg-white/[0.03] p-3 font-semibold text-[#94A3B8] border-r border-white/[0.08]">Email Address</td>
                        <td className="p-3 font-medium text-white border-r border-white/[0.08]">{student?.email || '—'}</td>
                        <td className="bg-white/[0.03] p-3 font-semibold text-[#94A3B8] border-r border-white/[0.08]">Contact Number</td>
                        <td className="p-3 font-medium text-white">{student?.phone || '—'}</td>
                      </tr>
                      <tr>
                        <td className="bg-white/[0.03] p-3 font-semibold text-[#94A3B8] border-r border-white/[0.08]">Category</td>
                        <td className="p-3 font-medium text-white capitalize border-r border-white/[0.08]">{student?.category || 'General'}</td>
                        <td className="bg-white/[0.03] p-3 font-semibold text-[#94A3B8] border-r border-white/[0.08]">Total Time Spent</td>
                        <td className="p-3 font-bold font-mono text-emerald-400">{calculateTotalTimeSpent(selectedResult?.started_at, selectedResult?.submitted_at, selectedResult?.question_statuses)}</td>
                      </tr>
                      <tr>
                        <td className="bg-white/[0.03] p-3 font-semibold text-[#94A3B8] border-r border-white/[0.08]">Test Started At</td>
                        <td className="p-3 font-medium text-neutral-300 border-r border-white/[0.08]">
                          {selectedResult?.started_at ? new Date(selectedResult.started_at).toLocaleString() : '—'}
                        </td>
                        <td className="bg-white/[0.03] p-3 font-semibold text-[#94A3B8] border-r border-white/[0.08]">Test Submitted At</td>
                        <td className="p-3 font-medium text-neutral-300">
                          {selectedResult?.submitted_at ? new Date(selectedResult.submitted_at).toLocaleString() : 'In Progress'}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <section aria-label="Published result summary" className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-y sm:divide-y-0 divide-white/[0.12] border-y border-white/[0.12] mb-8 print-no-break">
                <div className="p-3 sm:p-4">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">Result percentage</p>
                  <p className="text-xl sm:text-2xl font-bold text-emerald-400 tabular-nums mt-1">{selectedResult.percentage ?? 0}%</p>
                </div>
                <div className="p-3 sm:p-4">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">Official rank</p>
                  <p className="text-xl sm:text-2xl font-bold text-white tabular-nums mt-1">{selectedResult.rank ? `AIR ${selectedResult.rank}` : '—'}</p>
                </div>
                <div className="p-3 sm:p-4">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">Attempt</p>
                  <p className="text-xl sm:text-2xl font-bold text-white tabular-nums mt-1">#{selectedResult.attempt_number || 1}</p>
                </div>
                <div className="p-3 sm:p-4">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">Result status</p>
                  <p className="text-sm sm:text-base font-bold text-white uppercase mt-2">{selectedResult.status || 'Recorded'}</p>
                </div>
              </section>

              {/* Subject Breakdown Details Section */}
              <section aria-labelledby="subject-performance-heading" className="mb-8 select-none">
                <div className="flex flex-wrap items-end justify-between gap-2 border-b border-white/[0.12] pb-3 mb-3">
                  <div>
                    <p className="aegis-kicker print:hidden">Performance matrix</p>
                    <h2 id="subject-performance-heading" className="text-base font-semibold text-white mt-1">Subject-wise Performance Breakdown</h2>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500">{Object.keys(subjectStats).length} subjects</span>
                </div>

                <div className="overflow-x-auto border-y border-white/[0.1] mb-6 bg-[#000000]">
                  <table className="w-full min-w-[640px] border-collapse text-xs text-center">
                    <thead>
                      <tr className="bg-white/[0.03] text-[#94A3B8] border-b border-white/[0.08] font-semibold uppercase tracking-wider">
                        <th className="p-3 text-left w-1/4">Subject</th>
                        <th className="p-3">Total Qs</th>
                        <th className="p-3 text-emerald-400">Correct</th>
                        <th className="p-3 text-red-400">Incorrect</th>
                        <th className="p-3 text-[#94A3B8]">Unattempted</th>
                        <th className="p-3 text-cyan-400">Partial</th>
                        <th className="p-3 text-white">Time Spent</th>
                        <th className="p-3 bg-white/[0.04] text-white">Marks Gained</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] font-medium text-neutral-200">
                      {Object.keys(subjectStats).length === 0 ? (
                        <tr><td colSpan="8" className="p-6 text-center text-[#94A3B8]">No subject breakdown data available yet.</td></tr>
                      ) : (
                        Object.keys(subjectStats).map(sub => {
                          const s = subjectStats[sub];
                          return (
                            <tr key={sub} className="hover:bg-white/[0.03] transition-colors">
                              <td className="p-3 text-left font-semibold text-white">{sub}</td>
                              <td className="p-3">{s.correct + s.incorrect + s.unattempted + s.partial}</td>
                              <td className="p-3 text-emerald-400 font-bold">{s.correct}</td>
                              <td className="p-3 text-red-400 font-bold">{s.incorrect}</td>
                              <td className="p-3 text-[#94A3B8]">{s.unattempted}</td>
                              <td className="p-3 text-cyan-400 font-bold">{s.partial}</td>
                              <td className="p-3 text-neutral-300 font-mono">{formatSubjectTime(s.time_spent)}</td>
                              <td className="p-3 bg-white/[0.03] font-bold text-sm text-white">{s.gained_marks} / {s.total_marks}</td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Subject Score Comparison Chart (Screen only) */}
                {Object.keys(subjectStats).length > 0 && (
                  <div className="bg-[#000000] border-y border-white/[0.12] p-5 mb-6 print:hidden">
                    <h4 className="text-white text-xs font-semibold uppercase tracking-wider mb-4">
                      Subject Score Profile
                    </h4>
                    <div className="w-full h-72">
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
                          <XAxis dataKey="name" stroke="#94a3b8" tick={{ fill: '#94a3b8', fontSize: 10 }} />
                          <YAxis stroke="#94a3b8" tick={{ fill: '#94a3b8', fontSize: 10 }} />
                          <Tooltip contentStyle={{ backgroundColor: '#090D16', border: '1px solid rgba(255,255,255,0.12)', color: '#fff', borderRadius: '10px' }} />
                          <Legend wrapperStyle={{ fontSize: 11, paddingTop: 10 }} />
                          <Bar dataKey="Total Marks" fill="url(#cosmicTotal)" radius={[4, 4, 0, 0]} maxBarSize={40} />
                          <Bar dataKey="Obtained Marks" fill="url(#cosmicGained)" radius={[4, 4, 0, 0]} maxBarSize={40} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                )}
              </section>

              {/* Accuracy Analytics */}
              <section aria-label="Answer accuracy details" className="grid grid-cols-2 md:grid-cols-4 divide-x divide-y md:divide-y-0 divide-white/[0.12] border-y border-white/[0.12] mb-6 text-left text-sm">
                <div className="p-3 sm:p-4">
                  <p className="font-semibold text-[#94A3B8] uppercase text-[11px] mb-1">Correct Answers</p>
                  <p className="font-bold text-2xl text-emerald-400">{selectedResult.correct_count ?? 0}</p>
                </div>
                <div className="p-3 sm:p-4">
                  <p className="font-semibold text-[#94A3B8] uppercase text-[11px] mb-1">Incorrect Answers</p>
                  <p className="font-bold text-2xl text-red-400">{selectedResult.wrong_count ?? 0}</p>
                </div>
                <div className="p-3 sm:p-4">
                  <p className="font-semibold text-[#94A3B8] uppercase text-[11px] mb-1">Unattempted</p>
                  <p className="font-bold text-2xl text-[#94A3B8]">{selectedResult.unattempted_count ?? 0}</p>
                </div>
                <div className="p-3 sm:p-4">
                  <p className="font-semibold text-[#94A3B8] uppercase text-[11px] mb-1">Accuracy / Rank</p>
                  <p className="font-bold text-2xl text-white">
                    {selectedResult.percentage ?? 0}% / {selectedResult.rank ? `AIR ${selectedResult.rank}` : '—'}
                  </p>
                </div>
              </section>

              {/* AI Risk Engine & Question-wise Time Analytics Section */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8 print:hidden">
                <div className="bg-[#000000] border border-white/[0.08] text-white p-5 rounded-2xl flex flex-col justify-between">
                  <div>
                    <div className="flex justify-between items-center mb-2">
                      <span className="text-xs font-semibold uppercase text-[#94A3B8]">Integrity Risk Score</span>
                      <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full uppercase ${
                        (selectedResult.marks_adjustments?.ai_risk_score || selectedResult.ai_risk_score || 0) <= 25
                          ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                          : (selectedResult.marks_adjustments?.ai_risk_score || selectedResult.ai_risk_score || 0) <= 50
                          ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                          : (selectedResult.marks_adjustments?.ai_risk_score || selectedResult.ai_risk_score || 0) <= 75
                          ? 'bg-orange-500/15 text-orange-400 border border-orange-500/30'
                          : 'bg-red-500/15 text-red-400 border border-red-500/30'
                      }`}>
                        {(selectedResult.marks_adjustments?.ai_risk_score || selectedResult.ai_risk_score || 0) <= 25
                          ? 'Low Risk'
                          : (selectedResult.marks_adjustments?.ai_risk_score || selectedResult.ai_risk_score || 0) <= 50
                          ? 'Medium Risk'
                          : (selectedResult.marks_adjustments?.ai_risk_score || selectedResult.ai_risk_score || 0) <= 75
                          ? 'High Risk'
                          : 'Critical Risk'}
                      </span>
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-4xl font-bold">{selectedResult.marks_adjustments?.ai_risk_score || selectedResult.ai_risk_score || 0}</span>
                      <span className="text-[#94A3B8] font-semibold text-sm">/ 100</span>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#94A3B8] mt-3 border-t border-white/[0.08] pt-2.5 leading-relaxed">
                    Automated proctoring risk evaluation from verified session telemetry, stream health, and focus events.
                  </p>
                </div>

                <div className="md:col-span-2 bg-[#000000] border border-white/[0.08] text-white p-5 rounded-2xl">
                  <h4 className="text-xs font-semibold uppercase text-[#94A3B8] mb-3">
                    Question-wise Time Analytics (Seconds)
                  </h4>
                  <div className="h-44 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={
                        questions.map((q, qIdx) => ({
                          name: `Q${qIdx + 1}`,
                          "Time (s)": parseInt(selectedResult.question_statuses?.[q.id]) || 0
                        }))
                      } margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                        <XAxis dataKey="name" stroke="#64748b" tick={{ fill: '#94a3b8', fontSize: 9 }} />
                        <YAxis stroke="#64748b" tick={{ fill: '#94a3b8', fontSize: 9 }} />
                        <Tooltip contentStyle={{ backgroundColor: '#090D16', border: '1px solid rgba(255,255,255,0.12)', color: '#fff', borderRadius: '8px', fontSize: '11px' }} />
                        <Bar dataKey="Time (s)" fill="#10b981" radius={[3, 3, 0, 0]} maxBarSize={28} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Disclaimer / Remarks */}
              <div className="border border-white/[0.08] p-4 bg-[#000000] text-xs text-[#94A3B8] leading-relaxed mb-8 rounded-2xl">
                <p className="font-semibold text-white mb-2">Note:</p>
                <ol className="list-decimal pl-4 space-y-1">
                  <li>This scorecard indicates the candidate&apos;s performance in the Computer Based Test (CBT) conducted by HRTA.</li>
                  <li>Total Marks and Subject-wise marks are calculated using final verified answer keys.</li>
                  <li>No grievance with regard to answer key(s) will be entertained after scorecard publication.</li>
                  <li>In case of a tie in total score, ranking is resolved based on completion time.</li>
                </ol>
              </div>

              {/* Candidate Response Sheet & Marks Audit */}
              <div className="mt-8 border-t border-white/[0.08] pt-6">
                {/* CBT Mode Quick Action Card */}
                <div className="mb-5 bg-[#000000] border border-white/[0.1] rounded-2xl p-4 sm:p-5 text-white flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 print:hidden">
                  <div className="flex items-center gap-3.5">
                    <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-400 shrink-0">
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                      </svg>
                    </div>
                    <div>
                      <h4 className="font-semibold text-sm text-white">
                        View Paper &amp; Step-by-Step Solutions in CBT Review Mode
                      </h4>
                      <p className="text-xs text-[#94A3B8] mt-0.5">
                        Inspect question timing, your response vs official key, and detailed derivations.
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => navigate(`/student/exam/${selectedResult.exam_id}/review?resultId=${selectedResult.id}${urlToken ? `&token=${urlToken}` : ''}`)}
                    className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 bg-white hover:bg-neutral-200 text-black font-semibold text-xs rounded-full transition-colors inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <span>Launch CBT Review</span>
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M14 5l7 7m0 0l-7 7m7-7H3" />
                    </svg>
                  </button>
                </div>

                <div className="bg-white/[0.04] border border-white/[0.08] text-white font-semibold px-4 py-3 text-center uppercase tracking-wider mb-4 rounded-2xl text-xs">
                  Candidate Response Sheet &amp; Marks Audit
                </div>

                <div className="space-y-4 text-left">
                  {questions.map((q, idx) => {
                    const studentAnswer = selectedResult.answers?.[q.id];
                    const overrides = selectedResult.marks_adjustments || {};

                    const posMarks = q.positive_marks !== null && q.positive_marks !== undefined && q.positive_marks !== ''
                      ? parseFloat(q.positive_marks)
                      : (selectedResult.exams?.correct_marks !== null && selectedResult.exams?.correct_marks !== undefined && selectedResult.exams?.correct_marks !== ''
                        ? parseFloat(selectedResult.exams.correct_marks)
                        : 4);

                    const negMarks = q.negative_marks !== null && q.negative_marks !== undefined && q.negative_marks !== ''
                      ? parseFloat(q.negative_marks)
                      : (selectedResult.exams?.negative_marks !== null && selectedResult.exams?.negative_marks !== undefined && selectedResult.exams?.negative_marks !== ''
                        ? parseFloat(selectedResult.exams.negative_marks)
                        : 0);

                    const autoMark = calculateAutoMarkForQuestion(q, studentAnswer, posMarks, negMarks);
                    const finalMark = overrides[q.id] !== undefined ? parseFloat(overrides[q.id]) : autoMark;
                    const hasAnswered = studentAnswer !== undefined && studentAnswer !== null && studentAnswer !== '';
                    const timeSpentSeconds = selectedResult?.question_statuses?.[q.id];

                    return (
                      <div key={q.id} className="border-b border-white/[0.12] bg-[#000000] py-4 sm:py-5 text-xs print-no-break">
                        <div className="flex flex-wrap justify-between items-start md:items-center mb-3 border-b border-white/[0.08] pb-2.5 gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-white font-bold text-sm">Question {idx + 1}</span>
                            <span className="text-[10px] text-[#94A3B8] font-medium bg-white/[0.05] px-2 py-0.5 rounded-full border border-white/[0.08]">
                              {q.question_type}
                            </span>
                            <span className="text-[10px] text-[#94A3B8] font-medium bg-white/[0.05] px-2 py-0.5 rounded-full border border-white/[0.08]">
                              +{posMarks} / -{negMarks}
                            </span>
                            {timeSpentSeconds !== undefined && timeSpentSeconds !== null && (
                              <span className="text-[10px] text-cyan-400 font-mono bg-white/[0.05] px-2 py-0.5 rounded-full border border-white/[0.08]">
                                Time: {formatTimeSpent(timeSpentSeconds)}
                              </span>
                            )}
                          </div>
                          <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                            finalMark > 0
                              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                              : finalMark < 0
                              ? 'bg-red-500/15 text-red-400 border border-red-500/30'
                              : 'bg-white/[0.05] text-[#94A3B8] border border-white/[0.1]'
                          }`}>
                            Marks Awarded: {finalMark} {overrides[q.id] !== undefined && '(Manual Override)'}
                          </span>
                        </div>

                        <p className="text-neutral-100 text-sm font-medium mb-3 whitespace-pre-wrap leading-relaxed">
                          {q.question_text}
                        </p>

                        {q.image_url && (
                          <img src={q.image_url} alt={`Question ${idx + 1} Visual`} className="max-w-full sm:max-w-md h-auto mb-3 border border-white/[0.1] rounded-xl" />
                        )}

                        {q.question_type === 'subjective' ? (
                          <div className="space-y-3 mb-2">
                            <div className="bg-[#090D16] p-3.5 rounded-xl border border-white/[0.08]">
                              <span className="block text-[10px] font-semibold text-[#94A3B8] uppercase tracking-wider mb-1.5">
                                Your Typed Explanation / Derivation
                              </span>
                              <div className="text-xs font-sans text-white whitespace-pre-wrap bg-[#000000] p-3 rounded-lg border border-white/[0.06]">
                                {studentAnswer?.text ? studentAnswer.text : (typeof studentAnswer === 'string' && studentAnswer.trim() ? studentAnswer : <em className="text-[#64748B]">No typed text provided</em>)}
                              </div>
                            </div>

                            <div className="bg-[#090D16] p-3.5 rounded-xl border border-white/[0.08]">
                              <span className="block text-[10px] font-semibold text-[#94A3B8] uppercase tracking-wider mb-2">
                                Your Handwritten Pages ({Array.isArray(studentAnswer?.images) ? studentAnswer.images.length : 0})
                              </span>

                              {Array.isArray(studentAnswer?.images) && studentAnswer.images.length > 0 ? (
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                  {studentAnswer.images.map((img, i) => (
                                    <div key={img.id || i} className="bg-[#000000] p-2 rounded-xl border border-white/[0.08] flex flex-col items-center">
                                      <a
                                        href={sanitizeHrefUrl(img.secure_url) || '#'}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="w-full h-24 bg-black rounded-lg overflow-hidden flex items-center justify-center cursor-zoom-in"
                                      >
                                        <img src={sanitizeHrefUrl(img.secure_url) || ''} alt={`Page ${img.page_number}`} className="max-h-full max-w-full object-contain" />
                                      </a>
                                      <div className="w-full flex items-center justify-between mt-1.5 text-[10px]">
                                        <span className="font-semibold text-white">Page {img.page_number}</span>
                                        <a href={sanitizeHrefUrl(img.secure_url) || '#'} target="_blank" rel="noreferrer" className="text-cyan-400 hover:underline font-medium">
                                          Full Res ↗
                                        </a>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <div className="text-xs text-[#64748B] bg-[#000000] p-3 rounded-lg border border-dashed border-white/[0.08] text-center">
                                  No handwritten photo pages uploaded for this question.
                                </div>
                              )}
                            </div>

                            <div className="bg-emerald-500/[0.06] p-3.5 rounded-xl border border-emerald-500/25">
                              <span className="block text-[10px] font-semibold text-emerald-400 uppercase tracking-wider mb-1.5">
                                Reference Model Answer &amp; Rubric
                              </span>
                              <div className="text-xs font-sans text-neutral-200 whitespace-pre-wrap bg-[#000000]/70 p-3 rounded-lg border border-emerald-500/15">
                                {q.model_answer || q.correct_answer || 'Subjective response evaluated by examiner.'}
                              </div>
                            </div>
                          </div>
                        ) : (
                          <>
                            {q.options && Array.isArray(q.options) && (q.question_type === 'mcq_single' || q.question_type === 'mcq_multiple') && (
                              <div className="mb-4 space-y-2">
                                <span className="text-[#94A3B8] block text-[10px] uppercase font-semibold tracking-wider">Options &amp; Selected Choices</span>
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
                                        className={`p-3 rounded-xl border flex flex-col gap-2 transition-colors ${
                                          isCorrect && isSelected
                                            ? 'bg-emerald-500/15 border-emerald-500/50 text-white font-semibold'
                                            : isCorrect
                                            ? 'bg-emerald-500/[0.07] border-emerald-500/35 text-emerald-200 border-dashed'
                                            : isSelected
                                            ? 'bg-red-500/15 border-red-500/50 text-red-200 font-semibold'
                                            : 'bg-[#090D16] border-white/[0.08] text-[#94A3B8]'
                                        }`}
                                      >
                                        <div className="flex items-center gap-2 text-xs">
                                          <span className="text-sm">{isSelected ? '☑' : '☐'}</span>
                                          <span>{parsed.text}</span>
                                          {isCorrect && isSelected && (
                                            <span className="ml-auto text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 px-2 py-0.5 rounded-full">
                                              Correct
                                            </span>
                                          )}
                                          {isCorrect && !isSelected && (
                                            <span className="ml-auto text-[10px] font-medium bg-emerald-500/10 text-emerald-300 px-2 py-0.5 rounded-full">
                                              Correct Key
                                            </span>
                                          )}
                                          {!isCorrect && isSelected && (
                                            <span className="ml-auto text-[10px] font-semibold bg-red-500/20 text-red-300 px-2 py-0.5 rounded-full">
                                              Wrong
                                            </span>
                                          )}
                                        </div>
                                        {parsed.image_url && (
                                          <div className="pl-4 mt-1">
                                            <img src={parsed.image_url} alt={`Option ${i+1}`} className="max-w-full md:max-w-xl h-auto rounded-lg border border-white/10 bg-white/95 p-1 object-contain block" />
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#090D16] p-3 border border-white/[0.08] rounded-xl">
                              <div>
                                <span className="text-[#94A3B8] block text-[10px] uppercase font-semibold tracking-wider">Your Response</span>
                                <span className={`font-semibold text-xs mt-0.5 block ${hasAnswered ? 'text-white' : 'text-[#64748B] italic'}`}>
                                  {formatResponse(studentAnswer, q.options, q.question_type || q.type)}
                                </span>
                              </div>
                              <div>
                                <span className="text-[#94A3B8] block text-[10px] uppercase font-semibold tracking-wider">Official Answer Key</span>
                                <span className="text-emerald-400 font-semibold text-xs mt-0.5 block">
                                  {formatKey(q.correct_answer, q.options, q.question_type || q.type)}
                                </span>
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Digital Signature */}
              <div className="flex justify-end mt-10 mb-2">
                <div className="text-center">
                  <div className="w-36 border-b border-white/25 mb-2 border-dashed"></div>
                  <p className="font-semibold text-xs text-white">Senior Director, HRTA</p>
                  <p className="text-[10px] text-[#94A3B8] mt-1">System Generated — {new Date().toLocaleDateString()}</p>
                </div>
              </div>

            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default StudentResults;
