import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { apiClient } from '../../lib/api';
import { resolveSessionTerminalNodeId } from '../../lib/clientNodeIdentity';
import { resolveExamProctoringFlags } from '../../lib/proctoringPolicy';
import SystemCheckGate from '../../components/proctoring/SystemCheckGate';
import ConsentGatePanel from '../../components/ConsentGatePanel';
import { ShieldCheck, Info, CheckSquare, Square, Check, User, Monitor, AlertTriangle } from 'lucide-react';

const ExamInstructions = () => {
  const { examId } = useParams();
  const navigate = useNavigate();

  const [student, setStudent] = useState(null);
  const [exam, setExam] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isChecked, setIsChecked] = useState(false);
  const [consentGranted, setConsentGranted] = useState(false);
  const [showSystemCheck, setShowSystemCheck] = useState(false);
  const [language, setLanguage] = useState('english');
  const [systemNumber] = useState(() => resolveSessionTerminalNodeId());

  useEffect(() => {
    // If exam was already started in this session, automatically resume into the exam interface
    const timerKey = `exam_start_time_${examId}`;
    const wasStarted = sessionStorage.getItem(timerKey) || localStorage.getItem(timerKey);
    if (wasStarted) {
      navigate(`/student/exam/${examId}/start`, { replace: true });
      return;
    }

    const fetchData = async () => {
      try {
        const userId = sessionStorage.getItem('userId');
        const role = sessionStorage.getItem('role');

        if (!userId || role !== 'student') {
          navigate('/');
          return;
        }

        const [examResponse, profileResponse] = await Promise.all([
          apiClient(`/api/student/exams/${examId}`),
          apiClient('/api/student/profile')
        ]);

        const examPayload = await examResponse.json();
        const profilePayload = await profileResponse.json();

        const fetchedExam = examPayload?.exam || examPayload || null;
        const fetchedStudent = profilePayload?.student || profilePayload?.profile || profilePayload || null;

        if (!fetchedExam) {
          throw new Error('Exam details unavailable.');
        }

        const isExamProctored = resolveExamProctoringFlags(fetchedExam).proctoringEnabled;

        const facePending = sessionStorage.getItem('face_verification_pending') === 'true';
        const examToken = sessionStorage.getItem('examSessionToken') || '';
        if (isExamProctored && (facePending || examToken.startsWith('PARTIAL.'))) {
          console.warn('[Security] Biometric face verification not completed. Redirecting to face verification.');
          navigate(`/student/exam/${examId}/verify-face`, { replace: true });
          return;
        }

        const candidateName = (fetchedStudent?.full_name && fetchedStudent.full_name !== userId)
          ? fetchedStudent.full_name
          : (sessionStorage.getItem('userName') || 'Candidate');

        const candidateAppId = sessionStorage.getItem('appId') || sessionStorage.getItem('application_id') || fetchedStudent?.application_id || userId;

        setStudent({
          ...(fetchedStudent || {}),
          id: userId,
          full_name: candidateName,
          application_id: candidateAppId,
          photo_url: sessionStorage.getItem('capturedFaceUrl') || fetchedStudent?.photo_url || fetchedStudent?.snapshot_url
        });
        setExam(fetchedExam);
      } catch (err) {
        console.error('Error fetching instructions data:', err);
        setStudent({
          id: sessionStorage.getItem('userId'),
          full_name: sessionStorage.getItem('userName') || 'Candidate',
          application_id: sessionStorage.getItem('appId') || sessionStorage.getItem('userId'),
          photo_url: sessionStorage.getItem('capturedFaceUrl')
        });
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [examId, navigate]);

  const durationMins = exam?.duration_minutes || exam?.duration || 180;
  const verifiedPhoto = sessionStorage.getItem('capturedFaceUrl') || student?.photo_url || student?.snapshot_url;

  // Never trust client-mutable sessionStorage flags to bypass proctoring checks
  const proctorFlags = resolveExamProctoringFlags(exam);
  const isProctoringActive = Boolean(exam && proctorFlags.proctoringEnabled);
  const isAiProctoringActive = Boolean(exam && proctorFlags.aiProctoringEnabled);
  const isStrictModeActive = Boolean(exam && proctorFlags.strictModeEnabled);

  const handleProceed = () => {
    if (!isChecked || !consentGranted) return;
    if (!isProctoringActive) {
      // PROCTORING INACTIVE: Bypass SystemCheckGate completely!
      handleAllPermissionsGranted();
      return;
    }
    // PROCTORING ACTIVE: Launch System Check Gate right after instructions
    try {
      window.scrollTo({ top: 0, behavior: 'instant' });
    } catch (_) {}
    setShowSystemCheck(true);
  };

  const handleAllPermissionsGranted = () => {
    sessionStorage.setItem('cameraGranted', isProctoringActive ? 'true' : 'false');
    sessionStorage.setItem('screenGranted', isProctoringActive ? 'true' : 'false');

    const userId = sessionStorage.getItem('userId');
    if (userId && examId) {
      localStorage.removeItem(`exam_deadline_${userId}_${examId}`);
      sessionStorage.removeItem(`exam_deadline_${userId}_${examId}`);
      sessionStorage.removeItem(`exam_start_time_${examId}`);
    }

    if (isStrictModeActive || isProctoringActive) {
      try {
        if (document.documentElement.requestFullscreen) {
          document.documentElement.requestFullscreen().catch(() => {});
        } else if (document.documentElement.webkitRequestFullscreen) {
          document.documentElement.webkitRequestFullscreen().catch(() => {});
        }
      } catch (e) {}
    }

    setShowSystemCheck(false);
    navigate(`/student/exam/${examId}/start`, {
      state: {
        proctoringGatePassed: true,
        strictMode: isStrictModeActive
      }
    });
  };

  if (loading) {
    return (
      <div data-aegis-screen="" className="min-h-screen flex items-center justify-center bg-[#05070d] text-white font-sans">
        <div className="flex flex-col items-center gap-4">
          <div className="relative">
            <div className="w-12 h-12 rounded-full border-2 border-blue-500/20 border-t-blue-500 animate-spin"></div>
            <div className="absolute inset-0 flex items-center justify-center">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>
            </div>
          </div>
          <p className="text-sm font-mono tracking-wider text-slate-300 uppercase">
            Loading HRTA Examination Instructions...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div data-aegis-screen="" className="aegis-exam-gate aegis-exam-instructions min-h-screen bg-[#0C0D10] text-slate-100 flex flex-col font-sans select-none antialiased overflow-x-hidden relative">
      <div className="aegis-ambient-glow" />
      
      {/* 1. TOP SECURE SYSTEM BAR */}
      <header className="relative bg-[#0C0D10]/90 backdrop-blur-md border-b border-white/10 py-2 px-4 sm:px-8 flex justify-between items-center text-xs shrink-0 z-30">
        <div className="flex items-center gap-3">
          <span className="inline-flex rounded-full h-2 w-2 bg-emerald-400"></span>
          <span className="font-mono text-[11px] font-bold tracking-wider text-slate-300 uppercase">
            HRTA SECURE SYSTEM™ &bull; CBT EXAMINATION PROTOCOL
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span className="bg-[#141518] px-2.5 py-1 rounded-md text-[11px] text-cyan-300 font-mono border border-white/[0.08]">
            TERMINAL: {systemNumber}
          </span>
          <button
            onClick={() => navigate('/student/dashboard')}
            className="min-h-[36px] px-3 py-1 bg-white/10 hover:bg-white/15 text-slate-200 font-semibold rounded-full transition text-xs border border-white/10 cursor-pointer"
          >
            Dashboard
          </button>
        </div>
      </header>

      {/* 2. OFFICIAL HRTA BRANDING HEADER */}
      <div className="relative z-10 bg-[#141518]/80 backdrop-blur-xl px-4 sm:px-8 py-3 flex items-center justify-between border-b border-white/10 shrink-0">
        <div className="flex items-center gap-3.5">
          <div className="relative group">
            <div className="absolute -inset-1 bg-gradient-to-r from-blue-600 via-cyan-400 to-emerald-500 rounded-full blur-xs opacity-70 group-hover:opacity-100 transition duration-500"></div>
            <img
              src="/assets/brand/aegis-orbit-logo.png"
              alt="HRTA Aegis"
              className="relative h-11 w-11 object-cover rounded-full bg-black border border-cyan-400/30 shadow-md"
            />
          </div>
          <div className="flex flex-col leading-tight">
            <span className="text-[10px] text-emerald-400 font-mono font-bold tracking-widest uppercase">
              COMPUTER-BASED EXAMINATION TERMINAL
            </span>
            <span className="text-white text-base sm:text-lg font-black tracking-tight">
              HRTA AEGIS
            </span>
          </div>
        </div>

        <div className="text-right">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">Target Assessment</span>
          <div className="text-sm sm:text-base font-extrabold text-white tracking-tight uppercase truncate max-w-xs sm:max-w-md">
            {exam?.title || 'Universal Assessment Examination'}
          </div>
        </div>
      </div>

      {/* 3. CANDIDATE PROFILE & CONTROLS BAR */}
      <div className="bg-white/[0.02] border-b border-white/10 px-4 sm:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-black border border-white/20 p-0.5 rounded-xl shadow-md overflow-hidden flex items-center justify-center shrink-0">
            {verifiedPhoto ? (
              <img
                src={verifiedPhoto}
                alt="Candidate"
                className="w-full h-full object-cover rounded-lg"
              />
            ) : (
              <User className="w-5 h-5 text-slate-400" />
            )}
          </div>
          <div>
            <div className="text-[10px] text-slate-400 uppercase font-mono tracking-wider">Candidate Name</div>
            <div className="text-xs sm:text-sm font-bold text-white uppercase tracking-tight truncate">
              {student?.full_name || 'Candidate'}
            </div>
            <div className="text-[10px] font-mono text-cyan-400">
              Roll No: <strong>{student?.application_id || 'HRTA-STUDENT'}</strong>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-5">
          <div className="text-right">
            <span className="text-[10px] text-slate-400 uppercase font-mono tracking-wider">Allocated Time</span>
            <div className="text-xs sm:text-sm font-black text-emerald-400 font-mono">{durationMins} Minutes</div>
          </div>
          <div className="flex items-center space-x-2 border-l border-white/10 pl-4">
            <span className="font-medium text-xs text-slate-400 hidden sm:inline">Language:</span>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="border border-white/20 rounded-lg px-2.5 py-1 bg-black/60 font-semibold text-xs text-white focus:outline-none focus:border-blue-500 cursor-pointer"
            >
              <option value="english" className="bg-[#0b0f19] text-white">English</option>
              <option value="hindi" className="bg-[#0b0f19] text-white">हिंदी (Hindi)</option>
            </select>
          </div>
        </div>
      </div>

      {/* 4. MAIN INSTRUCTIONS CONTENT AREA */}
      <nav aria-label="Examination entry steps" className="shrink-0 border-y border-white/[0.12] px-4 sm:px-8 py-2.5">
        <ol className="max-w-6xl mx-auto grid grid-cols-3 gap-2 text-[10px] sm:text-xs">
          <li className="flex items-center gap-2 text-emerald-300 font-semibold"><span className="font-mono">01</span><span>Candidate access</span></li>
          <li className="flex items-center gap-2 text-emerald-300 font-semibold"><span className="font-mono">02</span><span>Identity check</span></li>
          <li aria-current="step" className="flex items-center gap-2 text-cyan-300 font-semibold"><span className="font-mono text-white">03</span><span>Exam briefing</span></li>
        </ol>
      </nav>
      <div className="flex flex-col md:flex-row flex-1 overflow-hidden">
        
        {/* Main Instructions Panel */}
        <div className="w-full md:w-3/4 flex flex-col overflow-y-auto p-4 sm:p-8 border-r border-white/[0.08]">
          
          <div className="border-b border-white/10 pb-3 mb-6 flex items-center justify-between">
            <h2 className="text-lg sm:text-xl font-bold text-white uppercase tracking-tight flex items-center gap-2">
              <Info className="w-5 h-5 text-blue-400" />
              <span>{language === 'hindi' ? 'कृपया निम्नलिखित निर्देशों को ध्यानपूर्वक पढ़ें' : 'General Assessment Instructions'}</span>
            </h2>
            <span className="text-[11px] font-mono text-slate-400">REVISION 2026.4</span>
          </div>

          <div className="space-y-7 text-xs sm:text-sm text-slate-300 leading-relaxed pb-32 md:pb-8">
            
            {/* Section 1: General Instructions */}
            <section className="space-y-3">
              <h3 className="font-bold text-sm sm:text-base text-blue-400 uppercase tracking-tight border-b border-white/10 pb-1.5">
                1. {language === 'hindi' ? 'सामान्य निर्देश (General Instructions):' : 'General Exam Administration:'}
              </h3>
              <ol className="list-decimal pl-5 space-y-2 text-slate-300">
                <li>
                  {language === 'hindi'
                    ? `परीक्षा की कुल अवधि ${durationMins} मिनट है।`
                    : `Total duration of examination is ${durationMins} minutes.`}
                </li>
                <li>
                  {language === 'hindi'
                    ? 'कंप्यूटर घड़ी सर्वर पर सेट है। स्क्रीन के शीर्ष पर उलटी गिनती टाइमर शेष समय प्रदर्शित करेगा। जब टाइमर शून्य पर पहुंचेगा, परीक्षा स्वतः समाप्त हो जाएगी।'
                    : 'The server clock is synchronized with the examination authority. The countdown timer at the top right of your screen will display the remaining time available for you to complete the test. When the timer reaches zero, the examination will automatically submit.'}
                </li>
                <li>
                  {language === 'hindi'
                    ? 'प्रश्न पैलेट स्क्रीन के दाईं ओर प्रत्येक प्रश्न की स्थिति को दर्शाने के लिए निम्नलिखित प्रतीकों का उपयोग करेगा:'
                    : 'The Question Palette on the right panel displays real-time status of each question using standardized state indicators:'}
                </li>
              </ol>

              {/* STANDARDIZED QUESTION PALETTE SYMBOLS TABLE */}
              <div className="my-5 bg-white/[0.02] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="font-bold text-xs uppercase tracking-wider text-slate-200 border-b border-white/10 pb-2">
                  {language === 'hindi' ? 'प्रश्न पैलेट स्थिति प्रतीक (Symbols Legend):' : 'Question Palette Status Symbols Legend:'}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {/* Symbol 1: Not Visited */}
                  <div className="flex items-center gap-3 bg-black/40 p-3 rounded-xl border border-white/10">
                    <div className="w-8 h-8 rounded-lg bg-slate-800 border border-slate-600 font-bold text-slate-300 flex items-center justify-center shrink-0 text-xs">
                      1
                    </div>
                    <span>{language === 'hindi' ? 'आपने अभी तक प्रश्न नहीं देखा है।' : 'You have not visited the question yet.'}</span>
                  </div>

                  {/* Symbol 2: Not Answered */}
                  <div className="flex items-center gap-3 bg-black/40 p-3 rounded-xl border border-white/10">
                    <div className="w-8 h-8 rounded-lg bg-rose-600 text-white font-bold flex items-center justify-center shrink-0 text-xs shadow-md shadow-rose-600/30">
                      2
                    </div>
                    <span>{language === 'hindi' ? 'आपने प्रश्न का उत्तर नहीं दिया है।' : 'You have not answered the question.'}</span>
                  </div>

                  {/* Symbol 3: Answered */}
                  <div className="flex items-center gap-3 bg-black/40 p-3 rounded-xl border border-white/10">
                    <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white font-bold flex items-center justify-center shrink-0 text-xs shadow-md shadow-emerald-600/30">
                      3
                    </div>
                    <span>{language === 'hindi' ? 'आपने प्रश्न का उत्तर दे दिया है।' : 'You have answered the question.'}</span>
                  </div>

                  {/* Symbol 4: Marked for Review */}
                  <div className="flex items-center gap-3 bg-black/40 p-3 rounded-xl border border-white/10">
                    <div className="w-8 h-8 rounded-lg bg-purple-600 text-white font-bold flex items-center justify-center shrink-0 text-xs shadow-md shadow-purple-600/30">
                      4
                    </div>
                    <span>{language === 'hindi' ? 'आपने प्रश्न का उत्तर नहीं दिया है, लेकिन समीक्षा के लिए चिह्नित किया है।' : 'You have NOT answered the question, but marked it for review.'}</span>
                  </div>

                  {/* Symbol 5: Answered and Marked for Review */}
                  <div className="flex items-center gap-3 bg-black/40 p-3 rounded-xl border border-white/10 sm:col-span-2">
                    <div className="relative w-8 h-8 rounded-lg bg-purple-600 text-white font-bold flex items-center justify-center shrink-0 text-xs shadow-md shadow-purple-600/30">
                      5
                      <span className="absolute -bottom-1 -right-1 w-3.5 h-3.5 bg-emerald-500 rounded-full border border-black"></span>
                    </div>
                    <div>
                      <strong className="text-emerald-400 font-semibold">
                        {language === 'hindi'
                          ? 'उत्तर दिया और समीक्षा के लिए चिह्नित (मूल्यांकन के लिए विचार किया जाएगा):'
                          : 'Answered and Marked for Review (Will be evaluated):'}
                      </strong>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {language === 'hindi'
                          ? 'इस प्रश्न का उत्तर दिया गया है और समीक्षा के लिए चिह्नित किया गया है। इसका मूल्यांकन किया जाएगा।'
                          : 'Questions marked in this status will be counted toward your total evaluation score.'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Section 2: Navigating to a Question */}
            <section className="space-y-3">
              <h3 className="font-bold text-sm sm:text-base text-blue-400 uppercase tracking-tight border-b border-white/10 pb-1.5">
                2. {language === 'hindi' ? 'किसी प्रश्न पर जाना (Navigating to a Question):' : 'Navigation & Action Controls:'}
              </h3>
              <ol className="list-decimal pl-5 space-y-2">
                <li>
                  {language === 'hindi'
                    ? 'सीधे उस प्रश्न पर जाने के लिए स्क्रीन के दाईं ओर प्रश्न पैलेट में प्रश्न संख्या पर क्लिक करें।'
                    : 'Click on any question number in the Question Palette to jump directly to that question.'}
                </li>
                <li>
                  {language === 'hindi'
                    ? 'वर्तमान प्रश्न के उत्तर को सुरक्षित करने और अगले प्रश्न पर जाने के लिए "Save & Next" पर क्लिक करें।'
                    : 'Click "Save & Next" to save your response and advance to the sequential question.'}
                </li>
                <li>
                  {language === 'hindi'
                    ? 'वर्तमान प्रश्न के उत्तर को सुरक्षित करने, समीक्षा के लिए चिह्नित करने और अगले प्रश्न पर जाने के लिए "Mark for Review & Next" पर क्लिक करें।'
                    : 'Click "Mark for Review & Next" to retain your answer, flag it for later inspection, and navigate onward.'}
                </li>
              </ol>
            </section>

            {/* Section 3: Answering a Question */}
            <section className="space-y-3">
              <h3 className="font-bold text-sm sm:text-base text-blue-400 uppercase tracking-tight border-b border-white/10 pb-1.5">
                3. {language === 'hindi' ? 'प्रश्नों का उत्तर देना (Answering Questions):' : 'Input Modalities & Types:'}
              </h3>
              <ol className="list-decimal pl-5 space-y-2">
                <li>
                  {language === 'hindi'
                    ? 'बहुविकल्पीय प्रकार के प्रश्नों के लिए: अपना उत्तर चुनने के लिए किसी एक विकल्प के बटन पर क्लिक करें।'
                    : 'For Multiple Choice Questions (MCQ): Select the radio button corresponding to your chosen option.'}
                </li>
                <li>
                  {language === 'hindi'
                    ? 'चुने गए उत्तर को हटाने के लिए "Clear Response" बटन पर क्लिक करें।'
                    : 'Click "Clear Response" to deselect your current option without advancing.'}
                </li>
                <li>
                  {language === 'hindi'
                    ? 'संख्यात्मक प्रश्नों के लिए: ऑन-स्क्रीन कीपैड या भौतिक कीबोर्ड से संख्यात्मक मान दर्ज करें।'
                    : 'For Numerical Value Questions (NVQ): Type integer or decimal values via the integrated on-screen numeric keypad or physical keyboard.'}
                </li>
                <li>
                  {language === 'hindi'
                    ? 'विषयपरक (Subjective) प्रश्नों के लिए: आप व्याख्या टाइप कर सकते हैं या क्यूआर कोड से हस्तलिखित पृष्ठ अपलोड कर सकते हैं।'
                    : 'For Subjective Questions: Input detailed code or explanations into the editor or scan the encrypted session QR code to submit handwritten calculation sheets.'}
                </li>
              </ol>
            </section>

            {/* Section 4: Multi-Stream AI Proctoring Protocol */}
            <section className="space-y-3">
              <h3 className={`font-bold text-sm sm:text-base uppercase tracking-tight border-b border-white/10 pb-1.5 ${isProctoringActive ? 'text-amber-400' : 'text-emerald-400'}`}>
                4. {language === 'hindi' ? 'सुरक्षा एवं प्रोक्टरिंग स्थिति:' : 'Examination Integrity & Security Protocol:'}
              </h3>
              {isProctoringActive ? (
                <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 sm:p-5 text-amber-200 space-y-2.5">
                  <div className="flex items-center gap-2 font-bold text-amber-300">
                    <AlertTriangle className="w-5 h-5 text-amber-400" />
                    <span>Strict AI Multi-Stream Proctoring Active</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-1.5 text-xs text-amber-100/90 leading-relaxed">
                    <li>This terminal enforces continuous LiveKit WebRTC video monitoring, audio capture, and biometric facial tracking.</li>
                    <li>Exiting full-screen mode, opening additional browser tabs, switching applications, or connecting unauthorized monitors will trigger immediate security flags in the administrative Live Proctoring Console.</li>
                    <li>Hardware diagnostic check will run immediately upon clicking &quot;I am Ready to Begin&quot; to verify camera, mic, and screen permissions.</li>
                  </ul>
                </div>
              ) : (
                <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4 sm:p-5 text-emerald-200 space-y-2.5">
                  <div className="flex items-center gap-2 font-bold text-emerald-300">
                    <ShieldCheck className="w-5 h-5 text-emerald-400" />
                    <span>Standard Mode Active (Proctoring Deactivated)</span>
                  </div>
                  <p className="text-xs text-emerald-100/90 leading-relaxed">
                    Camera, microphone, and AI invigilation streams have been deactivated for this assessment by the institution administrator. Hardware diagnostics are bypassed—the exam terminal will launch directly into full-screen when you proceed.
                  </p>
                </div>
              )}
            </section>
          </div>
        </div>

        {/* Sidebar: Declaration & System Check Trigger */}
        <aside className="hidden md:flex md:w-1/4 bg-white/[0.015] border-l border-white/[0.08] p-6 flex-col justify-between">
          <div className="space-y-5">
            <div className="bg-black border border-white/[0.08] p-4 rounded-2xl space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-white uppercase border-b border-white/[0.08] pb-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Verification State</span>
              </div>
              <div className="text-[11px] space-y-1.5 text-slate-300">
                <div>Candidate: <strong className="text-white">{student?.full_name || 'Candidate'}</strong></div>
                <div>Application: <strong className="font-mono text-cyan-300">{student?.application_id || 'HRTA2026'}</strong></div>
                <div>Biometric Face: <span className={isProctoringActive ? "text-emerald-400 font-bold" : "text-slate-400 font-mono"}>{isProctoringActive ? "✓ Validated" : "Bypassed (Off)"}</span></div>
                <div>Proctoring Mode: <span className={isProctoringActive ? "text-cyan-300 font-bold" : isStrictModeActive ? "text-amber-300 font-bold" : "text-slate-400 font-mono"}>{isProctoringActive ? (isAiProctoringActive ? "AI Active" : "Live Camera Only") : isStrictModeActive ? "Strict CBT" : "Standard"}</span></div>
                <div>Hardware Node: <span className="font-mono font-bold text-slate-200">{systemNumber}</span></div>
              </div>
            </div>

            <div className="space-y-3">
              <ConsentGatePanel
                examId={examId}
                title="Examination Privacy & Consent Gate"
                onConsentGranted={() => setConsentGranted(true)}
                onConsentStatusChange={(st) => setConsentGranted(Boolean(st?.hasConsent))}
              />
            </div>

            <div className="bg-black border border-white/[0.08] rounded-2xl p-4 space-y-3">
              <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                Candidate Declaration
              </h4>
              <label className="flex items-start gap-3 text-xs text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={(e) => setIsChecked(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded accent-emerald-500 cursor-pointer"
                />
                <span className="leading-relaxed text-[11px] text-slate-300">
                  I have read and understood all the assessment instructions. All assigned computer hardware is functioning properly. I agree that in case of any cheating attempts or unauthorized aids, my assessment will be immediately terminated.
                </span>
              </label>
            </div>
          </div>

          <div className="pt-6">
            <button
              type="button"
              onClick={handleProceed}
              disabled={!isChecked || !consentGranted}
              className={`w-full min-h-[48px] py-3.5 px-4 rounded-full font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer ${
                isChecked && consentGranted
                  ? 'bg-white hover:bg-neutral-200 text-black'
                  : 'bg-white/[0.06] text-slate-500 cursor-not-allowed border border-white/[0.08]'
              }`}
            >
              <span>I am Ready to Begin &rarr;</span>
            </button>
            <p className="text-[10px] text-slate-500 text-center mt-2.5">
              {!consentGranted
                ? "Please record affirmative privacy consent above before beginning the examination."
                : isProctoringActive
                ? "Automated hardware check will run before launching the exam terminal."
                : "Exam will launch directly into full-screen mode upon clicking."}
            </p>
          </div>
        </aside>

        {/* Mobile Sticky Action Bar */}
        <div className="md:hidden fixed bottom-0 left-0 right-0 bg-black/95 backdrop-blur-xl border-t border-white/[0.08] shadow-2xl px-4 py-3 z-50">
          <label className="flex items-start gap-2.5 text-xs text-slate-300 mb-2.5">
            <input
              type="checkbox"
              checked={isChecked}
              onChange={(e) => setIsChecked(e.target.checked)}
              className="mt-0.5 h-5 w-5 rounded accent-emerald-500 shrink-0"
            />
            <span className="text-[11px]">I have read and understood the instructions and agree to proceed.</span>
          </label>
          <button
            type="button"
            onClick={handleProceed}
            disabled={!isChecked || !consentGranted}
            className={`w-full min-h-[48px] py-3 rounded-full font-black text-xs uppercase tracking-wider transition ${
              isChecked && consentGranted
                ? 'bg-white hover:bg-neutral-200 text-black'
                : 'bg-white/[0.06] text-slate-500 cursor-not-allowed border border-white/[0.08]'
            }`}
          >
            {consentGranted ? 'I am Ready to Begin \u2192' : 'Record Consent Above to Begin'}
          </button>
        </div>
      </div>

      {/* System Check Gate Modal - Strictly only rendered if proctoring is active */}
      {showSystemCheck && isProctoringActive && (
        <SystemCheckGate
          exam={exam}
          student={student}
          requireCamera={true}
          requireMic={true}
          requireScreen={true}
          onAllPermissionsGranted={handleAllPermissionsGranted}
          onCancel={() => setShowSystemCheck(false)}
        />
      )}

      {/* 5. FOOTER */}
      <footer className="bg-black/80 text-slate-400 py-2.5 text-center text-[10px] font-mono tracking-wide shrink-0 border-t border-white/10">
        HRTA AEGIS &copy; 2026 &bull; ALL RIGHTS RESERVED &bull; SECURE CBT TERMINAL
      </footer>
    </div>
  );
};

export default ExamInstructions;

