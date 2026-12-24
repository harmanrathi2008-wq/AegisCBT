import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Camera,
  CheckCircle2,
  ShieldCheck,
  AlertCircle,
  RefreshCw,
  Lock,
  User,
  Info,
  Check
} from 'lucide-react';
import { apiClient, API_BASE_URL } from '../../lib/api';
import { getInMemoryExamSessionToken, getInMemoryPartialExamToken, setInMemoryAuthTokens, rehydrateExamSession } from '../../lib/authToken';
import { resolveSessionTerminalNodeId } from '../../lib/clientNodeIdentity';
import { useDynamicTabFavicon } from '../../lib/faviconManager';
import { resolveExamProctoringFlags } from '../../lib/proctoringPolicy';
import ConsentGatePanel from '../../components/ConsentGatePanel';

export default function ExamFaceVerification() {
  const { examId } = useParams();
  const navigate = useNavigate();

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);

  const [stream, setStream] = useState(null);
  const [cameraError, setCameraError] = useState(null);
  const [capturedImage, setCapturedImage] = useState(null);
  const [registeredPhoto, setRegisteredPhoto] = useState('');
  const [uploading, setUploading] = useState(false);
  const [verificationSuccess, setVerificationSuccess] = useState(false);
  const [candidateName, setCandidateName] = useState('Candidate');
  const [applicationId, setApplicationId] = useState('');
  const [examTitle, setExamTitle] = useState('Assessment Examination');
  const [systemNumber] = useState(() => resolveSessionTerminalNodeId());
  const [uploadError, setUploadError] = useState('');
  const [policyError, setPolicyError] = useState('');
  const [isVerifyingProctoring, setIsVerifyingProctoring] = useState(true);
  const [consentGranted, setConsentGranted] = useState(false);

  useDynamicTabFavicon(uploading || isVerifyingProctoring);

  // Downscale and optimize captured camera frame on client side (~120KB JPEG)
  const compressImageDataUrl = (dataUrl, maxWidth = 800, quality = 0.82) => {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch (_) {}
      });
      streamRef.current = null;
    }
    setStream(null);
  };

  const startCamera = async () => {
    setCameraError(null);
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: 'user'
        },
        audio: false
      });
      streamRef.current = mediaStream;
      setStream(mediaStream);
      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream;
        videoRef.current.play().catch(() => {});
      }
      sessionStorage.setItem('cameraGranted', 'true');
    } catch (err) {
      console.warn('[ExamFaceVerification] Camera access notice:', err.message);
      setCameraError('Live webcam access is required for biometric verification. Please grant camera permissions in your browser and click Retry Camera.');
    }
  };

  const verifyProctoringPolicy = async () => {
    setIsVerifyingProctoring(true);
    setPolicyError('');

    try {
      const res = await apiClient(`/api/student/exams/${examId}`);
      if (!res.ok) {
        throw new Error(`Unable to verify examination proctoring policy (HTTP ${res.status}).`);
      }
      const data = await res.json();
      const targetExam = data?.exam || data || {};
      if (targetExam?.title) setExamTitle(targetExam.title);

      const isProctoringActive = resolveExamProctoringFlags(targetExam).proctoringEnabled;

      sessionStorage.setItem(`exam_proctoring_active_${examId}`, isProctoringActive ? 'true' : 'false');

      if (!isProctoringActive) {
        stopCamera();
        navigate(`/student/exam/${examId}/instructions`, { replace: true });
      } else {
        setIsVerifyingProctoring(false);
      }
    } catch (err) {
      // Fail closed: never allow cached sessionStorage flags to bypass biometric verification
      setIsVerifyingProctoring(false);
      setPolicyError(err?.message || 'Unable to verify exam security policy with the server. Please check your connection and retry.');
    }
  };

  useEffect(() => {
    const userId = sessionStorage.getItem('userId');
    const role = sessionStorage.getItem('role');

    if (!userId || role !== 'student') {
      navigate('/');
      return;
    }

    const storedName = sessionStorage.getItem('userName') || 'Candidate';
    const storedAppId = sessionStorage.getItem('appId') || sessionStorage.getItem('application_id') || userId;
    setCandidateName(storedName);
    setApplicationId(storedAppId);

    // Fetch student profile to display official reference photo (reference only, never reusable as live capture)
    apiClient('/api/student/profile')
      .then((res) => (res.ok ? res.json() : null))
      .then((profile) => {
        if (profile) {
          if (profile.full_name) setCandidateName(profile.full_name);
          const photo = profile.profile_photo_url || profile.avatar_url || profile.passport_photo_url || profile.photo_url || '';
          if (photo) setRegisteredPhoto(photo);
        }
      })
      .catch(() => {});

    // Hydrate partial/full exam cookies seamlessly after an accidental F5 refresh
    rehydrateExamSession(examId, API_BASE_URL).catch(() => {});

    verifyProctoringPolicy();

    return () => {
      stopCamera();
    };
  }, [examId, navigate]);

  useEffect(() => {
    if (!isVerifyingProctoring && !policyError && consentGranted && !streamRef.current) {
      startCamera();
    }
  }, [isVerifyingProctoring, policyError, consentGranted]);

  // Keep video element continuously synchronized with stream track
  useEffect(() => {
    if (videoRef.current && streamRef.current) {
      if (videoRef.current.srcObject !== streamRef.current) {
        videoRef.current.srcObject = streamRef.current;
      }
      videoRef.current.play().catch(() => {});
    }
  }, [capturedImage, stream]);

  const handleCapturePhoto = async () => {
    if (!videoRef.current || !canvasRef.current || !streamRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');

    const width = video.videoWidth || 640;
    const height = video.videoHeight || 480;
    canvas.width = width;
    canvas.height = height;
    ctx.drawImage(video, 0, 0, width, height);

    const rawDataUrl = canvas.toDataURL('image/jpeg', 0.88);
    const optimized = await compressImageDataUrl(rawDataUrl, 800, 0.82);
    setCapturedImage(optimized);
    setUploadError('');
  };

  const handleRetakePhoto = async () => {
    setCapturedImage(null);
    setVerificationSuccess(false);
    setUploadError('');
    if (!streamRef.current || streamRef.current.getTracks().every((t) => t.readyState === 'ended')) {
      await startCamera();
    } else if (videoRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => {});
    }
  };

  const handleConfirmAndUpload = async () => {
    if (!capturedImage) return;
    setUploading(true);
    setUploadError('');

    try {
      const studentId = sessionStorage.getItem('userId') || sessionStorage.getItem('studentId') || applicationId;
      const examSessionToken = getInMemoryExamSessionToken();
      const partialExamToken = getInMemoryPartialExamToken();

      try {
        localStorage.removeItem('capturedFaceUrl');
      } catch (_) {}

      const headers = {
        'Content-Type': 'application/json',
        'x-student-id': studentId
      };
      if (examSessionToken) {
        headers['x-exam-session-token'] = examSessionToken;
      }
      if (partialExamToken) {
        headers['x-partial-exam-token'] = partialExamToken;
      }

      const res = await apiClient('/api/student/upload-face-snapshot', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          examId,
          studentId,
          imageData: capturedImage,
          partialExamToken: partialExamToken || undefined
        })
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 451 || json?.code === 'CONSENT_REQUIRED') {
          setConsentGranted(false);
          stopCamera();
        }
        throw new Error(json.error || `Biometric verification rejected (HTTP ${res.status}). Please retry.`);
      }

      const verifiedUrl = json.snapshotUrl || capturedImage;
      sessionStorage.setItem('capturedFaceUrl', verifiedUrl);

      if (json.examSessionToken) {
        setInMemoryAuthTokens({
          examSessionToken: json.examSessionToken,
          partialExamToken: ''
        });
        sessionStorage.removeItem('face_verification_pending');
      }

      setVerificationSuccess(true);
      stopCamera();

      setTimeout(() => {
        navigate(`/student/exam/${examId}/instructions`);
      }, 900);
    } catch (err) {
      console.warn('[ExamFaceVerification] Upload rejected:', err);
      // Fail closed: require successful server-side verification before entering exam instructions
      setUploadError(err.message || 'Biometric verification could not be completed. Please check your connection and retry.');
    } finally {
      setUploading(false);
    }
  };

  if (isVerifyingProctoring) {
    return (
      <div data-aegis-screen="" className="min-h-screen flex items-center justify-center bg-[#05070d] text-white font-sans" role="status" aria-live="polite">
        <div className="flex flex-col items-center gap-4">
          <div className="relative">
            <div className="w-12 h-12 rounded-full border-2 border-emerald-500/20 border-t-emerald-500 animate-spin"></div>
            <div className="absolute inset-0 flex items-center justify-center">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>
            </div>
          </div>
          <p className="text-xs font-mono tracking-wider text-slate-300 uppercase">
            Verifying Terminal Security &amp; Proctoring Policy...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div data-aegis-screen="" className="aegis-exam-gate aegis-face-verification min-h-screen bg-[#0C0D10] text-slate-100 flex flex-col font-sans antialiased overflow-x-hidden relative">
      <div className="aegis-ambient-glow" />

      {/* 1. TOP SECURE SYSTEM BAR */}
      <header className="relative bg-[#0C0D10]/90 backdrop-blur-xl border-b border-white/[0.08] py-2.5 px-4 sm:px-8 flex justify-between items-center text-xs shrink-0 z-30">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex rounded-full h-2 w-2 bg-emerald-400 shrink-0"></span>
            <span className="font-mono text-[11px] font-bold tracking-wider text-slate-300 uppercase truncate">
              HRTA SECURE SYSTEM™ &bull; BIOMETRIC VERIFICATION GATE
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <span className="hidden sm:inline-block bg-[#141518] px-3 py-1 rounded-full text-[11px] text-cyan-300 font-mono border border-white/[0.08]">
            TERMINAL: {systemNumber}
          </span>
          <button
            type="button"
            onClick={() => navigate('/student/dashboard')}
            className="min-h-[38px] px-3.5 py-1.5 bg-white/[0.05] hover:bg-white/[0.1] text-white font-semibold rounded-full transition text-xs border border-white/15 cursor-pointer"
          >
            Dashboard
          </button>
        </div>
      </header>

      {/* 2. OFFICIAL HRTA BRANDING HEADER */}
      <div className="relative z-10 bg-[#141518]/80 backdrop-blur-xl px-4 sm:px-8 py-3.5 flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] shrink-0">
        <div className="flex items-center gap-3.5">
          <img
            src="/assets/brand/aegis-orbit-logo.png"
            alt="HRTA Aegis"
            className="h-11 w-11 object-cover rounded-full bg-black border border-cyan-400/30 shadow-[0_0_16px_rgba(6,182,212,0.2)]"
          />
          <div className="flex flex-col leading-tight">
            <span className="text-[10px] text-emerald-400 font-mono font-bold tracking-widest uppercase">
              AI PROCTORING PROTOCOL
            </span>
            <span className="text-white text-base sm:text-lg font-black tracking-tight">
              HRTA AEGIS
            </span>
            <span className="text-[11px] text-slate-400 font-medium">
              Enterprise Computer-Based Testing &amp; Integrity Verification
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2.5 bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-1.5 rounded-full text-emerald-300 text-xs font-semibold">
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          <span>Stage 2: Live Camera Biometric Gate</span>
        </div>
      </div>

      {/* 3. CANDIDATE & EXAMINATION METRICS BAR */}
      <div className="bg-black border-b border-white/[0.08] px-4 sm:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-white/[0.05] border border-white/[0.08] flex items-center justify-center text-cyan-400 shrink-0">
            <User className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-slate-400 uppercase font-mono tracking-wider">Candidate Name</div>
            <div className="text-sm font-bold text-white uppercase tracking-tight truncate">{candidateName}</div>
          </div>
        </div>

        <div className="flex items-center gap-6">
          <div>
            <div className="text-[10px] text-slate-400 uppercase font-mono tracking-wider">Roll / Application No.</div>
            <div className="text-xs font-mono font-bold text-cyan-300">{applicationId || 'HRTA-STUDENT'}</div>
          </div>
          <div className="hidden sm:block text-right">
            <div className="text-[10px] text-slate-400 uppercase font-mono tracking-wider">Target Examination</div>
            <div className="text-xs font-bold text-slate-200 max-w-xs truncate">{examTitle}</div>
          </div>
        </div>
      </div>

      {/* 4. MAIN VERIFICATION BODY */}
      <main data-aegis-content="" className="aegis-editorial max-w-6xl flex-1 p-4 sm:p-6 lg:p-8 flex flex-col justify-center">
        <nav aria-label="Examination entry steps" className="mb-5 border-y border-white/[0.12] py-3">
          <ol className="grid grid-cols-3 gap-2 text-[10px] sm:text-xs">
            <li className="flex items-center gap-2 text-emerald-300 font-semibold"><span className="font-mono">01</span><span>Candidate access</span></li>
            <li aria-current="step" className="flex items-center gap-2 text-cyan-300 font-semibold"><span className="font-mono text-white">02</span><span>Identity check</span></li>
            <li className="flex items-center gap-2 text-slate-500"><span className="font-mono">03</span><span>Exam briefing</span></li>
          </ol>
        </nav>
        {policyError ? (
          <div className="max-w-lg mx-auto bg-[#090D16] border border-red-500/30 rounded-3xl p-8 text-center space-y-4">
            <AlertCircle className="w-12 h-12 text-red-400 mx-auto" />
            <h2 className="text-lg font-bold text-white">Security Policy Verification Required</h2>
            <p className="text-xs text-slate-300 leading-relaxed">{policyError}</p>
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={verifyProctoringPolicy}
                className="min-h-[44px] px-5 py-2.5 bg-white hover:bg-neutral-200 text-black text-xs font-bold rounded-full inline-flex items-center gap-2 transition cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                Retry Verification
              </button>
              <button
                type="button"
                onClick={() => navigate('/student/dashboard')}
                className="min-h-[44px] px-5 py-2.5 bg-white/5 hover:bg-white/10 text-white text-xs font-semibold rounded-full border border-white/15 transition cursor-pointer"
              >
                Return to Dashboard
              </button>
            </div>
          </div>
        ) : !consentGranted ? (
          <div className="max-w-3xl mx-auto">
            <ConsentGatePanel
              examId={examId}
              title="Pre-Exam Biometric & Proctoring Privacy Notice"
              onConsentGranted={() => setConsentGranted(true)}
            />
          </div>
        ) : (
          <div className="border-y border-white/[0.12] overflow-hidden flex flex-col lg:flex-row">

            {/* Left Column: Live Optical Camera Feed */}
            <div className="w-full lg:w-7/12 p-5 sm:p-8 border-b lg:border-b-0 lg:border-r border-white/[0.08] flex flex-col items-center justify-between">
              <div className="w-full flex flex-wrap items-center justify-between gap-3 mb-4 border-b border-white/[0.08] pb-3">
                <h2 className="text-sm font-bold text-white uppercase tracking-tight flex items-center gap-2">
                  <Camera className="w-4 h-4 text-emerald-400" />
                  <span>Live Optical Verification Feed</span>
                </h2>
                <span className="text-[11px] font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-3 py-1 rounded-full">
                  LIVE CAMERA ONLY
                </span>
              </div>

              {/* Viewport Box */}
              <div className="relative w-full aspect-[4/3] max-w-md bg-black rounded-2xl border border-white/[0.12] overflow-hidden flex items-center justify-center">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover transform -scale-x-100 ${
                    !capturedImage ? 'block' : 'hidden'
                  }`}
                />

                {!capturedImage && !cameraError && (
                  <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                    <div className="w-48 h-60 border-2 border-dashed border-emerald-400/90 rounded-[50%] flex flex-col items-center justify-between py-4">
                      <span className="text-[10px] font-mono font-bold text-white bg-black/80 px-2.5 py-0.5 rounded-full border border-emerald-400/40 uppercase tracking-widest">
                        ALIGN FACE HERE
                      </span>
                      <div className="w-16 h-0.5 bg-gradient-to-r from-transparent via-emerald-400 to-transparent"></div>
                      <span className="text-[10px] font-mono text-emerald-300 bg-black/80 px-2.5 py-0.5 rounded-full border border-emerald-400/40">
                        LOOK STRAIGHT &bull; HOLD STILL
                      </span>
                    </div>
                  </div>
                )}

                {capturedImage && (
                  <div className="relative w-full h-full">
                    <img
                      src={capturedImage}
                      alt="Candidate Verification Preview"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute top-3 right-3 bg-emerald-500/90 backdrop-blur-md text-black text-xs font-bold px-3 py-1 rounded-full flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Ready for Upload</span>
                    </div>
                  </div>
                )}

                <canvas ref={canvasRef} className="hidden" />

                {cameraError && !capturedImage && (
                  <div className="absolute inset-0 bg-black/95 flex flex-col items-center justify-center p-6 text-center text-slate-200 space-y-3 z-10">
                    <AlertCircle className="w-10 h-10 text-amber-400" />
                    <p className="font-semibold text-xs text-slate-300 max-w-sm">{cameraError}</p>
                    <button
                      type="button"
                      onClick={startCamera}
                      className="min-h-[44px] px-5 py-2 bg-white hover:bg-neutral-200 text-black rounded-full text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Retry Camera
                    </button>
                  </div>
                )}
              </div>

              {uploadError && (
                <div className="w-full mt-4 p-3.5 bg-red-500/10 border border-red-500/30 rounded-2xl text-red-300 text-xs font-semibold text-center">
                  {uploadError}
                </div>
              )}

              {/* Action Buttons */}
              <div className="w-full flex items-center justify-center gap-3 mt-5">
                {!capturedImage ? (
                  <button
                    type="button"
                    onClick={handleCapturePhoto}
                    disabled={!!cameraError || !stream}
                    className="w-full max-w-sm min-h-[48px] py-3 bg-white hover:bg-neutral-200 disabled:opacity-40 text-black font-bold rounded-full text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Capture Live Photograph</span>
                  </button>
                ) : (
                  <div className="w-full flex items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={handleRetakePhoto}
                      disabled={uploading || verificationSuccess}
                      className="flex-1 max-w-[140px] min-h-[48px] py-3 bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-50 text-white font-semibold rounded-full text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 border border-white/15 transition cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retake</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleConfirmAndUpload}
                      disabled={uploading || verificationSuccess}
                      className="flex-1 max-w-xs min-h-[48px] py-3 bg-white hover:bg-neutral-200 disabled:opacity-50 text-black font-bold rounded-full text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition cursor-pointer"
                    >
                      {uploading ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          <span>Verifying &amp; Uploading...</span>
                        </>
                      ) : verificationSuccess ? (
                        <>
                          <Check className="w-4 h-4 text-emerald-600" />
                          <span>Verified! Launching...</span>
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="w-4 h-4 text-emerald-600" />
                          <span>Upload &amp; Confirm Identity</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Biometric Protocol & Security Seal */}
            <div className="w-full lg:w-5/12 p-5 sm:p-8 bg-black/40 flex flex-col justify-between text-xs text-slate-300 leading-relaxed">
              <div>
                {registeredPhoto ? (
                  <div className="mb-5 p-3.5 bg-white/[0.03] border border-white/10 rounded-2xl flex items-center gap-3.5">
                    <div className="w-14 h-16 bg-black border border-white/20 rounded-xl overflow-hidden shrink-0 flex items-center justify-center">
                      <img
                        src={registeredPhoto}
                        alt="Registered Profile Record"
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <span className="text-[9px] font-mono font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30 uppercase tracking-wider">
                        REFERENCE RECORD PHOTO
                      </span>
                      <div className="font-bold text-white text-xs truncate mt-1">{candidateName}</div>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Your live capture is archived alongside this reference record for invigilation review.
                      </p>
                    </div>
                  </div>
                ) : null}

                <div className="flex items-center gap-2 text-white font-bold text-sm border-b border-white/10 pb-3 mb-4 uppercase tracking-tight">
                  <Info className="w-4 h-4 text-blue-400" />
                  <span>Biometric Compliance Guidelines</span>
                </div>

                <div className="space-y-3.5">
                  <div className="flex items-start gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-bold shrink-0 mt-0.5">1</span>
                    <p><strong className="text-white">Face Alignment:</strong> Center your face within the elliptical guide. Eyes, nose, and mouth must be clearly visible.</p>
                  </div>

                  <div className="flex items-start gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-bold shrink-0 mt-0.5">2</span>
                    <p><strong className="text-white">Lighting:</strong> Ensure even ambient front lighting. Avoid intense backlighting or deep facial shadows.</p>
                  </div>

                  <div className="flex items-start gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-bold shrink-0 mt-0.5">3</span>
                    <p><strong className="text-white">Prohibited Accessories:</strong> Sunglasses, tinted eyewear, hats, caps, or head coverings obscuring the forehead must be removed.</p>
                  </div>

                  <div className="flex items-start gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-bold shrink-0 mt-0.5">4</span>
                    <p><strong className="text-white">Continuous Integrity:</strong> Live camera verification is strictly required—file uploads and cached bypasses are disabled.</p>
                  </div>
                </div>

                <div className="mt-6 p-3.5 bg-blue-500/10 border border-blue-500/20 rounded-2xl text-slate-300 text-xs">
                  <div className="font-bold text-white flex items-center gap-1.5 mb-1">
                    <Lock className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Server-Verified Biometric Gate</span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-normal">
                    Your live snapshot is validated for binary integrity and bound to your signed examination session before assessment commencement.
                  </p>
                </div>
              </div>

              <div className="mt-6 pt-3.5 border-t border-white/10 flex items-center justify-between text-[11px] text-slate-400 font-mono">
                <span>HRTA SECURE GATEWAY</span>
                <span className="text-emerald-400 font-bold flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                  INTEGRITY SECURE
                </span>
              </div>
            </div>

          </div>
        )}
      </main>

      {/* 5. FOOTER */}
      <footer className="bg-black/80 border-t border-white/10 py-3 px-4 text-center text-xs text-slate-400 shrink-0">
        <p className="font-medium text-[11px]">
          &copy; {new Date().getFullYear()} HRTA AEGIS. Universal Enterprise Examination System.
        </p>
      </footer>

    </div>
  );
}
