import React, { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { getAuthToken } from "../../lib/authToken";
import { apiClient } from "../../lib/api";
import { resolveSessionTerminalNodeId } from "../../lib/clientNodeIdentity";
import { useDynamicTabFavicon } from "../../lib/faviconManager";
import { resolveExamProctoringFlags } from "../../lib/proctoringPolicy";
import { Monitor, User, Lock, KeyRound, ShieldAlert, CheckCircle, Delete, RotateCcw } from "lucide-react";

export default function ExamLogin() {
  const { examId } = useParams();
  const navigate = useNavigate();

  const [student, setStudent] = useState(() => {
    try {
      const cached = sessionStorage.getItem('student');
      return cached ? JSON.parse(cached) : null;
    } catch (_) {
      return null;
    }
  });
  const [exam, setExam] = useState(null);
  const [applicationId, setApplicationId] = useState(() => {
    const sessionAppId = sessionStorage.getItem('appId') || sessionStorage.getItem('application_id');
    if (sessionAppId) return sessionAppId;
    try {
      const legacy = localStorage.getItem('studentAppId');
      if (legacy) {
        sessionStorage.setItem('appId', legacy);
        localStorage.removeItem('studentAppId');
        return legacy;
      }
    } catch (_) {}
    return "";
  });
  const [password, setPassword] = useState(""); // DOB password (DD-MM-YYYY)
  const [loading, setLoading] = useState(true);
  const [submitLoading, setSubmitLoading] = useState(false);
  const [error, setError] = useState("");
  const [systemNumber] = useState(() => resolveSessionTerminalNodeId());
  const [hasDirectAccess, setHasDirectAccess] = useState(false);
  const [showVirtualKeypad, setShowVirtualKeypad] = useState(true);

  // Tab Header Loading Favicon Spinner
  useDynamicTabFavicon(submitLoading);

  // Non-blocking background camera permission check (does not block instant UI paint)
  useEffect(() => {
    const checkCamera = async () => {
      const cameraGranted = sessionStorage.getItem("cameraGranted") === "true";
      if (!cameraGranted && typeof navigator !== 'undefined' && navigator?.mediaDevices?.getUserMedia) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          stream.getTracks().forEach(track => track.stop());
          sessionStorage.setItem("cameraGranted", "true");
        } catch (camErr) {
          console.warn("[ExamLogin] Camera background auto-request:", camErr.message);
          sessionStorage.setItem("cameraGranted", "false");
        }
      }
    };
    checkCamera();
  }, []);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const userId = sessionStorage.getItem("userId");
        const role = sessionStorage.getItem("role");

        if (!userId || role !== "student") {
          navigate("/");
          return;
        }

        // Self-healing fallback: if studentSessionToken is missing, attempt to recover from Supabase session
        let token = sessionStorage.getItem("studentSessionToken") || '';
        if (!token) {
          token = await getAuthToken();
        }

        const isRawUuid = (val) => {
          if (!val || typeof val !== 'string') return false;
          return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());
        };

        const resolveCleanAppId = (cand, uid) => {
          let legacyLocal = null;
          try {
            legacyLocal = localStorage.getItem('studentAppId');
            if (legacyLocal) {
              sessionStorage.setItem('appId', legacyLocal);
              localStorage.removeItem('studentAppId');
            }
          } catch (_) {}
          const candidates = [
            sessionStorage.getItem('appId'),
            sessionStorage.getItem('application_id'),
            legacyLocal,
            cand?.application_id,
            cand?.roll_number,
            cand?.candidate_id,
            cand?.application_no
          ];
          for (const c of candidates) {
            if (c && typeof c === 'string' && c.trim() && !isRawUuid(c)) {
              return c.trim().toUpperCase();
            }
          }
          const cleanSuffix = (cand?.id || uid || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase();
          return cleanSuffix ? `HRTA-${cleanSuffix}` : 'HRTA-STUDENT';
        };

        // Concurrent fetch: direct access status, student profile, and exam info
        const accessFetch = apiClient(`/api/student/exams/${examId}/access-status`).then(async accessRes => {
          if (accessRes.ok) {
            const accessData = await accessRes.json();
            if (accessData.hasDirectAccess) {
              setHasDirectAccess(true);
            }
          }
        }).catch(() => {});

        const studentFetch = apiClient(`/api/student/profile`).then(async r => {
          if (r.ok) {
            const json = await r.json();
            return { data: json.student || json.profile || json, error: null };
          }
          throw new Error("Failed to fetch candidate profile");
        }).catch(() => {
          const storedAppId = resolveCleanAppId(null, userId);
          return {
            data: {
              id: userId,
              full_name: (sessionStorage.getItem('userName') && sessionStorage.getItem('userName') !== userId) ? sessionStorage.getItem('userName') : 'Candidate',
              application_id: storedAppId,
              date_of_birth: ''
            },
            error: null
          };
        });

        const examFetch = apiClient(`/api/student/exams/${examId}`).then(async r => {
          const json = await r.json().catch(() => ({}));
          if (r.ok) {
            return { data: json.exam || json, error: null };
          }
          return { data: null, error: new Error(json.error || `Unable to load examination (HTTP ${r.status})`) };
        }).catch((err) => ({ data: null, error: err }));

        const [_, studentRes, examRes] = await Promise.all([
          accessFetch,
          studentFetch,
          examFetch
        ]);

        const rawExam = examRes?.data || {};
        const targetExam = rawExam.exam || (rawExam.id ? rawExam : null);

        const rawStudent = studentRes?.data || {};
        const cleanDefaultAppId = resolveCleanAppId(rawStudent, userId);
        const candidateData = rawStudent.student || rawStudent.profile || (rawStudent.id ? rawStudent : {
          id: userId,
          full_name: (sessionStorage.getItem('userName') && sessionStorage.getItem('userName') !== userId) ? sessionStorage.getItem('userName') : 'Candidate',
          application_id: cleanDefaultAppId,
          date_of_birth: ''
        });

        const finalCleanAppId = resolveCleanAppId(candidateData, userId);
        if (!candidateData.application_id || isRawUuid(candidateData.application_id)) {
          candidateData.application_id = finalCleanAppId;
        }

        // Cache clean Application ID across current session
        sessionStorage.setItem('appId', finalCleanAppId);
        sessionStorage.setItem('application_id', finalCleanAppId);

        setStudent(candidateData);
        setExam(targetExam);
        setApplicationId(finalCleanAppId);

      } catch (err) {
        setError(err.message || "Failed to load candidate terminal details.");
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [examId, navigate]);

  // Formats input automatically to DD-MM-YYYY
  const handlePasswordChange = (e) => {
    formatAndSetPassword(e.target.value);
  };

  const formatAndSetPassword = (rawVal) => {
    let digits = rawVal.replace(/\D/g, "").slice(0, 8);
    let formatted = digits;
    if (digits.length > 2 && digits.length <= 4) {
      formatted = digits.slice(0, 2) + "-" + digits.slice(2);
    } else if (digits.length > 4) {
      formatted = digits.slice(0, 2) + "-" + digits.slice(2, 4) + "-" + digits.slice(4, 8);
    }
    setPassword(formatted);
  };

  // Virtual Keypad handlers
  const handleKeypadDigit = (digit) => {
    const raw = password.replace(/\D/g, "");
    if (raw.length < 8) {
      formatAndSetPassword(raw + digit);
    }
  };

  const handleKeypadBackspace = () => {
    const raw = password.replace(/\D/g, "");
    if (raw.length > 0) {
      formatAndSetPassword(raw.slice(0, -1));
    }
  };

  const handleKeypadClear = () => {
    setPassword("");
  };

  const executeTerminalEntry = async (isDirect = false) => {
    setError("");
    setSubmitLoading(true);

    try {
      if (!isDirect && !hasDirectAccess && password.length !== 10) {
        throw new Error("Password must be entered in DD-MM-YYYY format (e.g. 15-08-2005).");
      }

      const verifyRes = await apiClient(`/api/student/exams/${examId}/verify-exam-login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          dob: password || 'DIRECT-PASS',
          applicationId: applicationId.trim()
        })
      });

      const verifyData = await verifyRes.json();
      if (!verifyRes.ok) {
        throw new Error(verifyData.error || "Verification failed. Please check your Date of Birth.");
      }

      // Check whether proctoring is active on this exam (authoritative server flags; never disable proctoring on directAccess)
      const currentExam = verifyData.exam || exam || {};
      const proctorFlags = resolveExamProctoringFlags(currentExam);
      const isProctoringActive = proctorFlags.proctoringEnabled;
      const requiresFaceStep = isProctoringActive && (verifyData.isPartial !== false);

      sessionStorage.setItem(`exam_proctoring_active_${examId}`, isProctoringActive ? 'true' : 'false');

      if (verifyData.student?.id) {
        sessionStorage.setItem('examStudentId', verifyData.student.id);
        sessionStorage.setItem('userId', verifyData.student.id);
      }

      if (requiresFaceStep) {
        // Step 1 only: DO NOT issue 100% full exam session token on partial verification
        sessionStorage.removeItem('examSessionToken');
        sessionStorage.setItem('partialExamToken', verifyData.partialExamToken || '');
        sessionStorage.setItem('face_verification_pending', 'true');
        navigate(`/student/exam/${examId}/verify-face`);
      } else {
        // Full Verification (Proctoring OFF or Direct Access): issue 100% full token
        sessionStorage.removeItem('face_verification_pending');
        sessionStorage.removeItem('partialExamToken');
        if (verifyData.examSessionToken) {
          sessionStorage.setItem('examSessionToken', verifyData.examSessionToken);
          sessionStorage.setItem('studentSessionToken', verifyData.examSessionToken);
          sessionStorage.setItem('sessionToken', verifyData.examSessionToken);
        }
        navigate(`/student/exam/${examId}/instructions`);
      }
    } catch (err) {
      setError(err.message || "Failed to verify examination login credentials.");
    } finally {
      setSubmitLoading(false);
    }
  };

  const handleLogin = (e) => {
    e.preventDefault();
    executeTerminalEntry(hasDirectAccess);
  };

  const handleDirectLogin = () => {
    executeTerminalEntry(true);
  };

  if (loading) {
    return (
      <div data-aegis-screen="" className="min-h-screen flex items-center justify-center bg-[#0C0D10] text-blue-400 font-bold font-sans select-none">
        <svg className="animate-spin h-8 w-8 mr-3 text-blue-400" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none"></circle>
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
        </svg>
        Initializing HRTA Secure Terminal...
      </div>
    );
  }

  const candidatePhoto = student?.photo_url || student?.avatar_url || student?.profile_photo_url || student?.passport_photo_url || student?.snapshot_url;

  return (
    <div data-aegis-screen="" className="aegis-exam-gate aegis-exam-login min-h-screen bg-[#080A0F] text-white font-sans select-none flex flex-col justify-between relative overflow-x-hidden">
      
      {/* Holographic Crystal Emblem Prism Ambient Glow */}
      <div className="aegis-ambient-glow" />
      <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden">
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 65% 55% at 45% 0%, rgba(37,99,235,0.26) 0%, rgba(6,182,212,0.18) 45%, rgba(16,185,129,0.12) 72%, transparent 88%)',
          }}
        />
      </div>

      {/* 1. TOP HEADER BANNER */}
      <header className="relative z-10 bg-[#080A0F]/85 backdrop-blur-xl border-b border-white/10 px-4 sm:px-8 py-3.5 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3.5">
          <img
            src="/assets/brand/aegis-orbit-logo.png"
            alt="HRTA Aegis"
            className="h-10 sm:h-11 w-10 sm:w-11 object-cover bg-black rounded-full border border-cyan-400/30 shadow-[0_0_16px_rgba(6,182,212,0.25)] shrink-0"
          />
          <div className="flex flex-col justify-center">
            <div className="flex items-center gap-2">
              <span className="text-white text-sm sm:text-base font-black tracking-tight">
                HRTA AEGIS
              </span>
              <span className="hidden sm:inline-block text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                SECURE CBT
              </span>
            </div>
            <span className="text-[10px] text-neutral-400 font-medium">
              Autonomous Computer-Based Testing Infrastructure
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden sm:flex flex-col text-right">
            <span className="text-[9px] font-bold text-neutral-500 uppercase tracking-wider">Assessment Node</span>
            <span className="text-xs font-mono font-bold text-cyan-400">{systemNumber}</span>
          </div>
          <button
            type="button"
            onClick={() => navigate("/student/dashboard")}
            className="px-3.5 py-1.5 rounded-full bg-white/5 hover:bg-white/10 text-neutral-300 hover:text-white border border-white/10 text-xs font-semibold transition-all cursor-pointer"
          >
            Dashboard
          </button>
        </div>
      </header>

      {/* 2. SUB-BANNER WITH SECURITY ADVISORY */}
      <div className="relative z-10 bg-white/[0.02] border-b border-white/5 px-4 sm:px-8 py-2 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 text-xs">
        <div className="flex items-center gap-2">
          <Monitor className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span className="text-neutral-400 text-[11px]">
            Node ID: <strong className="text-cyan-400 font-mono">{systemNumber}</strong>
          </span>
        </div>
        <div className="text-amber-400/90 font-medium text-[11px] flex items-center gap-1.5">
          <ShieldAlert className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>Verify your candidate card details before entering the examination terminal</span>
        </div>
      </div>

      {/* 3. MAIN DUAL-COLUMN HRTA AUTHENTICATION TERMINAL */}
      <main data-aegis-content="" className="aegis-editorial max-w-5xl relative z-10 flex-1 p-4 sm:p-6 flex flex-col justify-center">
        <nav aria-label="Examination entry steps" className="mb-5 border-y border-white/[0.12] py-3">
          <ol className="grid grid-cols-3 gap-2 text-[10px] sm:text-xs">
            <li aria-current="step" className="flex items-center gap-2 text-cyan-300 font-semibold">
              <span className="font-mono text-white">01</span><span>Candidate access</span>
            </li>
            <li className="flex items-center gap-2 text-slate-500">
              <span className="font-mono">02</span><span>Identity check</span>
            </li>
            <li className="flex items-center gap-2 text-slate-500">
              <span className="font-mono">03</span><span>Exam briefing</span>
            </li>
          </ol>
        </nav>
        <div className="border-y border-white/[0.12] overflow-hidden flex flex-col md:flex-row relative">
          
          {/* Left Column: Candidate Verification Card */}
          <div className="w-full md:w-1/2 p-6 sm:p-8 border-b md:border-b-0 md:border-r border-white/[0.08] flex flex-col justify-between space-y-6">
            <div className="space-y-5">
              <div className="border-b border-white/[0.08] pb-3">
                <span className="text-[10px] font-bold text-cyan-400 uppercase tracking-widest">Candidate Identification Card</span>
                <h2 className="text-lg sm:text-xl font-bold text-white mt-2 uppercase tracking-tight">
                  {exam?.title || "Examination Assessment"}
                </h2>
              </div>

              {/* Candidate Info with Photo Container */}
              <div className="flex items-center gap-4 bg-black border border-white/[0.08] p-4 rounded-2xl">
                <div className="w-20 h-24 bg-[#090D16] border border-white/[0.12] rounded-xl overflow-hidden flex items-center justify-center shrink-0 relative">
                  {candidatePhoto ? (
                    <img
                      src={candidatePhoto}
                      alt="Candidate Portrait"
                      className="w-full h-full object-cover"
                      onError={(e) => { e.target.style.display = 'none'; }}
                    />
                  ) : (
                    <User className="w-8 h-8 text-slate-500" />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent pointer-events-none" />
                </div>

                <div className="min-w-0 space-y-1.5 text-xs">
                  <div>
                    <span className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">Candidate Name</span>
                    <div className="text-sm font-black text-white uppercase truncate">
                      {(student?.full_name && student.full_name !== student?.application_id && student.full_name !== student?.id)
                        ? student.full_name
                        : (sessionStorage.getItem('userName') || "REGISTERED CANDIDATE")}
                    </div>
                  </div>
                  <div>
                    <span className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">Application / Roll ID</span>
                    <div className="font-mono font-bold text-cyan-400 text-xs">
                      {applicationId || "HRTA-STUDENT"}
                    </div>
                  </div>
                  <div>
                    <span className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">Examination Paper</span>
                    <div className="font-medium text-slate-300 text-xs truncate">
                      {exam?.title || "Core Syllabus Examination"}
                    </div>
                  </div>
                </div>
              </div>

              {/* Login Protocol Advisory */}
              <div className="bg-black border border-white/[0.08] rounded-2xl p-4 text-[11px] text-slate-300 space-y-2 leading-relaxed">
                <div className="font-bold flex items-center gap-1.5 text-emerald-400 uppercase text-xs tracking-wider">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Terminal Access Protocol</span>
                </div>
                <ol className="list-decimal pl-4 space-y-1 text-slate-400 text-[11px]">
                  <li>Your official Application Number is automatically mapped to this node.</li>
                  <li>Enter your <strong className="text-white">Date of Birth (DD-MM-YYYY)</strong> passkey.</li>
                  <li>You may use your physical keyboard or the on-screen numeric keypad.</li>
                  <li>Click <strong className="text-emerald-400">Authenticate &amp; Enter</strong> to proceed to Biometric Verification.</li>
                </ol>
              </div>
            </div>

            <div className="pt-3 border-t border-white/[0.08] text-[10px] text-slate-400 flex items-center justify-between">
              <span>HRTA Zero-Trust Active Session</span>
              <span className="text-emerald-400 font-bold flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                Network Synchronized
              </span>
            </div>
          </div>

          {/* Right Column: Candidate Authentication Form */}
          <div className="w-full md:w-1/2 p-6 sm:p-8 bg-black/50 flex flex-col justify-between space-y-6">
            <div>
              <div className="border-b border-white/[0.08] pb-3 mb-5 flex items-center justify-between">
                <div>
                  <h3 className="font-bold text-xs uppercase tracking-widest text-white">
                    Candidate Authentication Gate
                  </h3>
                  <p className="text-[10px] text-slate-400 mt-0.5">Secure terminal credential validation</p>
                </div>
                <span className="text-[9px] bg-white/[0.05] border border-white/[0.1] px-2.5 py-1 rounded-full font-mono text-cyan-300">
                  CBT-HRTA
                </span>
              </div>

              <form onSubmit={handleLogin} className="space-y-4">
                {error && (
                  <div className="bg-rose-500/10 border border-rose-500/30 text-rose-300 p-3 text-xs text-center font-bold rounded-xl">
                    {error}
                  </div>
                )}

                {hasDirectAccess && (
                  <div className="bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 p-3.5 rounded-2xl text-xs space-y-2">
                    <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-emerald-400">
                      <CheckCircle className="w-4 h-4 text-emerald-400" />
                      <span>Superadmin Direct Pass Active</span>
                    </div>
                    <p className="text-[11px] text-slate-300">
                      Administrative direct pass active. Password / secret code verification is bypassed.
                    </p>
                    <button
                      type="button"
                      onClick={handleDirectLogin}
                      disabled={submitLoading}
                      className="w-full min-h-[44px] bg-white hover:bg-neutral-200 text-black py-2.5 px-4 rounded-full text-xs font-black uppercase tracking-wider transition cursor-pointer"
                    >
                      {submitLoading ? "Entering Terminal..." : "Enter Directly (Direct Pass)"}
                    </button>
                  </div>
                )}

                {/* Application ID Field */}
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                    Application / Roll Number
                  </label>
                  <input
                    type="text"
                    disabled
                    value={applicationId}
                    className="w-full min-h-[44px] bg-white/[0.03] border border-white/[0.08] px-3.5 py-2.5 rounded-xl text-xs font-mono font-bold text-slate-300 outline-none select-none cursor-not-allowed"
                    placeholder="Candidate Application ID"
                  />
                </div>

                {/* Password / DOB Field */}
                <div>
                  <div className="flex justify-between items-center mb-1.5">
                    <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                      Passkey (DOB as DD-MM-YYYY)
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowVirtualKeypad(!showVirtualKeypad)}
                      className="text-[10px] text-cyan-400 hover:text-cyan-300 font-bold transition cursor-pointer"
                    >
                      {showVirtualKeypad ? "Hide Virtual Keypad" : "Show Virtual Keypad"}
                    </button>
                  </div>
                  <input
                    type="text"
                    required={!hasDirectAccess}
                    maxLength="10"
                    value={password}
                    onChange={handlePasswordChange}
                    className="w-full min-h-[44px] bg-black border border-white/[0.15] px-3.5 py-2.5 rounded-xl text-sm font-mono font-bold text-white outline-none focus:border-white/40 tracking-widest text-center transition-colors placeholder:text-slate-500"
                    placeholder={hasDirectAccess ? "Bypassed via Direct Pass" : "DD-MM-YYYY"}
                  />
                </div>

                {/* Modern Dark Virtual Keypad */}
                {showVirtualKeypad && !hasDirectAccess && (
                  <div className="bg-black border border-white/[0.08] p-3 rounded-2xl">
                    <div className="text-[9px] text-slate-400 font-bold text-center mb-2.5 uppercase tracking-wider">
                      Secure Numeric Keypad
                    </div>
                    <div className="grid grid-cols-3 gap-2 max-w-[240px] mx-auto">
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => (
                        <button
                          key={num}
                          type="button"
                          onClick={() => handleKeypadDigit(String(num))}
                          className="min-h-[44px] bg-white/[0.05] hover:bg-white/[0.1] active:bg-white/20 border border-white/[0.1] rounded-xl font-bold text-sm text-white transition-all cursor-pointer"
                        >
                          {num}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={handleKeypadClear}
                        className="min-h-[44px] bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 rounded-xl font-bold text-[11px] text-rose-400 uppercase transition-all cursor-pointer"
                        title="Clear all"
                      >
                        Clear
                      </button>
                      <button
                        type="button"
                        onClick={() => handleKeypadDigit("0")}
                        className="min-h-[44px] bg-white/[0.05] hover:bg-white/[0.1] active:bg-white/20 border border-white/[0.1] rounded-xl font-bold text-sm text-white transition-all cursor-pointer"
                      >
                        0
                      </button>
                      <button
                        type="button"
                        onClick={handleKeypadBackspace}
                        className="min-h-[44px] bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/25 rounded-xl font-bold text-sm text-amber-400 flex items-center justify-center transition-all cursor-pointer"
                        title="Backspace"
                      >
                        ⌫
                      </button>
                    </div>
                  </div>
                )}

                {/* Authentication Submit Button */}
                <button
                  type="submit"
                  disabled={submitLoading}
                  className="w-full min-h-[48px] bg-white hover:bg-neutral-200 text-black py-3.5 rounded-full font-black uppercase transition-all text-xs tracking-wider cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <Lock className="w-4 h-4" />
                  <span>{submitLoading ? "Authenticating Terminal..." : hasDirectAccess ? "Proceed with Direct Pass" : "Authenticate & Enter Examination"}</span>
                </button>
              </form>
            </div>
          </div>
        </div>
      </main>

      {/* 4. FOOTER */}
      <footer className="relative z-10 bg-black/80 backdrop-blur-xl border-t border-white/10 py-3 text-center text-neutral-400 text-[10px] font-medium tracking-wide shrink-0">
        HRTA AEGIS © 2026. All Rights Reserved. Autonomous Computer-Based Testing Infrastructure.
      </footer>
    </div>
  );
}
