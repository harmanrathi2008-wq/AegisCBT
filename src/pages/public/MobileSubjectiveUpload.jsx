import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { 
  Camera, 
  UploadCloud, 
  CheckCircle2, 
  AlertTriangle, 
  RotateCw, 
  FileText, 
  ShieldCheck, 
  Image as ImageIcon,
  Clock,
  RefreshCw,
  XCircle,
  Check,
  Lock
} from 'lucide-react';
import { optimizeSubjectiveImage, validateSourceFile } from '../../lib/subjectiveImageOptimizer';
import { SUBJECTIVE_CONFIG } from '../../config/subjectiveConfig';
import { generateDynamicCsrf } from '../../lib/authToken';
import { toast } from 'sonner';
import { confirmDialog } from '../../components/ui/ConfirmDialog';
import '../../styles/landing.css';

export default function MobileSubjectiveUpload() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [sessionData, setSessionData] = useState(null);
  const [error, setError] = useState(null);

  // Upload processing state
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [previews, setPreviews] = useState([]);
  const [optimizing, setOptimizing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [currentUploadIndex, setCurrentUploadIndex] = useState(0);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState('');
  const [uploadSuccess, setUploadSuccess] = useState(false);
  const [isCompletedAndRevoked, setIsCompletedAndRevoked] = useState(false);
  const [finalizing, setFinalizing] = useState(false);

  const fileInputCameraRef = useRef(null);
  const fileInputGalleryRef = useRef(null);

  const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));

  // 1. Fetch authoritative session data on load
  const fetchSessionData = async () => {
    if (!token) {
      setError('Missing upload authorization token. Please scan a valid QR code from the active exam screen.');
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError(null);
      const dynamicCsrf = await generateDynamicCsrf(token || 'subjective_session');
      const res = await fetch(`${apiBaseUrl}/api/subjective-paper/session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-HRTA-CSRF': '1',
          'X-CSRF-Token': dynamicCsrf
        },
        body: JSON.stringify({ token })
      });
      const data = await res.json();

      if (!res.ok || !data.valid) {
        throw new Error(data.error || 'Invalid or expired upload authorization session.');
      }

      setSessionData(data);
    } catch (err) {
      console.error('Session load error:', err);
      setError(err.message || 'Failed to connect to exam session.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSessionData();
  }, [token]);

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      previews.forEach(p => URL.revokeObjectURL(p.url));
    };
  }, [previews]);

  // 2. Handle File Selection (Single Camera or Multi Gallery up to quota)
  const handleFileSelected = (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    // Reset inputs
    if (fileInputCameraRef.current) fileInputCameraRef.current.value = '';
    if (fileInputGalleryRef.current) fileInputGalleryRef.current.value = '';

    const maxAllowed = sessionData?.maxImages || 5;
    const currentCount = sessionData?.existingCount || 0;
    const remainingSlots = Math.max(0, maxAllowed - currentCount);

    if (remainingSlots <= 0) {
      toast.warning(`Maximum upload limit of ${maxAllowed} pages reached.`);
      return;
    }

    // Limit files to remaining quota
    const filesToProcess = files.slice(0, remainingSlots);
    if (files.length > remainingSlots) {
      toast.warning(`You can only add up to ${remainingSlots} more page(s). Only the first ${remainingSlots} were selected.`);
    }

    // Validate each file
    const validFiles = [];
    const newPreviews = [];

    for (const file of filesToProcess) {
      const validation = validateSourceFile(file);
      if (!validation.valid) {
        toast.error(`File "${file.name}" rejected: ${validation.error}`);
        continue;
      }
      validFiles.push(file);
      newPreviews.push({
        name: file.name,
        sizeMB: (file.size / (1024 * 1024)).toFixed(1),
        url: URL.createObjectURL(file)
      });
    }

    if (validFiles.length > 0) {
      setSelectedFiles(validFiles);
      setPreviews(newPreviews);
      setUploadSuccess(false);
    }
  };

  // 3. Process Adaptive Optimization & Multi-File Upload
  const handleOptimizeAndUpload = async () => {
    if (selectedFiles.length === 0 || !token) return;

    setOptimizing(true);
    setUploading(true);
    setUploadProgress(0);

    try {
      for (let i = 0; i < selectedFiles.length; i++) {
        const file = selectedFiles[i];
        setCurrentUploadIndex(i + 1);
        setStatusMessage(`Optimizing page ${i + 1} of ${selectedFiles.length}...`);

        // Step A: Client-side intelligent optimization
        const optimizedResult = await optimizeSubjectiveImage(
          file,
          {
            maxWidth: SUBJECTIVE_CONFIG.MAX_IMAGE_WIDTH,
            maxHeight: SUBJECTIVE_CONFIG.MAX_IMAGE_HEIGHT,
            targetMB: SUBJECTIVE_CONFIG.TARGET_IMAGE_MB
          },
          (progress) => {
            setStatusMessage(`Page ${i + 1}/${selectedFiles.length}: ${progress.message}`);
          }
        );

        setStatusMessage(`Uploading page ${i + 1} of ${selectedFiles.length}...`);

        // Step B: Upload with progress and idempotency key
        const idempotencyKey = crypto.randomUUID ? crypto.randomUUID() : `idemp_${Date.now()}_${Math.random()}`;

        const uploadPayload = {
          token: token,
          image: optimizedResult.dataUrl,
          idempotencyKey: idempotencyKey,
          originalSizeBytes: optimizedResult.originalSizeBytes,
          optimizedSizeBytes: optimizedResult.optimizedSizeBytes,
          width: optimizedResult.width,
          height: optimizedResult.height
        };

        const dynamicCsrf = await generateDynamicCsrf(token || 'subjective_upload');

        // Use XMLHttpRequest to track accurate upload progress
        await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', `${apiBaseUrl}/api/subjective-paper/upload`);
          xhr.setRequestHeader('Content-Type', 'application/json');
          xhr.setRequestHeader('X-Subjective-Token', token || '');
          xhr.setRequestHeader('X-HRTA-CSRF', '1');
          xhr.setRequestHeader('X-CSRF-Token', dynamicCsrf);

          xhr.upload.onprogress = (event) => {
            if (event.lengthComputable) {
              const filePercent = Math.round((event.loaded / event.total) * 100);
              const overallPercent = Math.round(((i * 100) + filePercent) / selectedFiles.length);
              setUploadProgress(overallPercent);
              setStatusMessage(`Uploading page ${i + 1}/${selectedFiles.length} (${filePercent}%)...`);
            }
          };

          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              try {
                const responseData = JSON.parse(xhr.responseText);
                resolve(responseData);
              } catch (e) {
                resolve(xhr.responseText);
              }
            } else {
              let errorMsg = 'Failed to upload image.';
              try {
                const errObj = JSON.parse(xhr.responseText);
                if (errObj.error) errorMsg = errObj.error;
              } catch (_) {}
              reject(new Error(errorMsg));
            }
          };

          xhr.onerror = () => reject(new Error('Network connection error during upload.'));
          xhr.ontimeout = () => reject(new Error('Upload request timed out.'));

          xhr.send(JSON.stringify(uploadPayload));
        });
      }

      setStatusMessage('All selected pages uploaded and verified!');
      setUploadSuccess(true);
      setSelectedFiles([]);
      previews.forEach(p => URL.revokeObjectURL(p.url));
      setPreviews([]);

      // Refresh authoritative session data to update page counter & thumbnail list
      await fetchSessionData();

    } catch (uploadErr) {
      console.error('Upload failed:', uploadErr);
      toast.error(`Upload Error: ${uploadErr.message}`);
      setStatusMessage('Upload failed. You may retry.');
    } finally {
      setOptimizing(false);
      setUploading(false);
    }
  };

  const cancelSelection = () => {
    previews.forEach(p => URL.revokeObjectURL(p.url));
    setSelectedFiles([]);
    setPreviews([]);
  };

  // 4. Finalize Upload & Revoke Token
  const handleFinalizeAndRevoke = async () => {
    const confirmed = await confirmDialog({
      title: 'Finalize & Revoke Upload Link',
      message: 'Are you sure you have uploaded all your handwritten pages for this question?\n\nOnce finalized, this upload link will be permanently revoked.',
      confirmLabel: 'Finalize & Revoke',
      tone: 'danger'
    });
    if (!confirmed) {
      return;
    }

    setFinalizing(true);
    try {
      const dynamicCsrf = await generateDynamicCsrf(token || 'subjective_finish');
      const res = await fetch(`${apiBaseUrl}/api/subjective-paper/finish-session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-HRTA-CSRF': '1',
          'X-CSRF-Token': dynamicCsrf
        },
        body: JSON.stringify({ token })
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to finalize session');
      }

      setIsCompletedAndRevoked(true);
    } catch (err) {
      toast.error("Failed to finalize session: " + err.message);
    } finally {
      setFinalizing(false);
    }
  };

  // Completion Screen (Token Revoked)
  if (isCompletedAndRevoked) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-[#0C0D10] text-white flex flex-col items-center justify-center p-6 text-center selection:bg-blue-500 selection:text-white relative">
        <div className="aegis-ambient-glow" />
        <div className="relative z-10 aurora-border-card-active p-8 sm:p-10 rounded-3xl max-w-md w-full shadow-2xl space-y-4 animate-fadeIn">
          <div className="w-16 h-16 bg-emerald-500/10 text-emerald-400 rounded-full flex items-center justify-center mx-auto border border-emerald-500/30 shadow-lg shadow-emerald-500/10">
            <Check className="w-8 h-8 stroke-[3]" />
          </div>
          <h2 className="text-2xl font-black text-white tracking-tight">Uploads Synchronized!</h2>
          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
            All your handwritten answers have been safely uploaded and synchronized with your exam interface.
          </p>
          <div className="bg-[#0c0d12] border border-white/10 rounded-2xl p-4 text-xs text-zinc-400 flex items-center space-x-3 text-left">
            <Lock className="w-5 h-5 text-amber-400 flex-shrink-0" />
            <span>
              <strong className="text-white">Upload Token Revoked:</strong> For exam security, this upload session is now closed and cannot be reopened.
            </span>
          </div>
          <div className="pt-2 text-xs text-cyan-400 font-semibold">
            👉 Please return to your computer screen to review your submission and complete the exam.
          </div>
        </div>
      </div>
    );
  }

  // Loading Screen
  if (loading) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-[#0C0D10] text-white flex flex-col items-center justify-center p-6 text-center selection:bg-blue-500 selection:text-white relative">
        <div className="aegis-ambient-glow" />
        <div className="relative z-10 flex items-center justify-center mb-6">
          <div className="aurora-halo-spinner w-20 h-20" />
          <div className="absolute inset-2 rounded-full overflow-hidden flex items-center justify-center bg-black">
            <img 
              src="/assets/brand/aegis-orbit-logo.png"
              alt="HRTA Aegis" 
              className="w-full h-full object-cover"
            />
          </div>
        </div>
        <p className="font-bold text-base text-white tracking-wide">Connecting to Exam Upload Session...</p>
        <p className="text-xs text-zinc-500 mt-1 font-mono uppercase">Verifying Digital Authorization Token...</p>
      </div>
    );
  }

  // Error Screen
  if (error || !sessionData) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-[#0C0D10] text-white flex flex-col items-center justify-center p-6 text-center selection:bg-rose-500 selection:text-white relative">
        <div className="aegis-ambient-glow" />
        <div className="relative z-10 aurora-border-card p-8 rounded-3xl max-w-md w-full shadow-2xl">
          <div className="w-16 h-16 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-400 flex items-center justify-center mx-auto mb-4">
            <XCircle className="w-8 h-8" />
          </div>
          <h2 className="text-xl font-black text-white tracking-tight">Session Invalid or Expired</h2>
          <p className="text-xs sm:text-sm text-zinc-400 mt-2 leading-relaxed">{error || 'This upload session is no longer active.'}</p>
          <div className="mt-6 pt-4 border-t border-white/[0.08] text-xs text-zinc-500">
            Please ask the candidate to generate a fresh QR code from their exam screen.
          </div>
        </div>
      </div>
    );
  }

  const { examTitle, studentName, questionNumber, maxImages, existingCount, images = [] } = sessionData;
  const isLimitReached = existingCount >= maxImages;
  const remainingSlots = Math.max(0, maxImages - existingCount);

  return (
    <div data-aegis-screen="" className="min-h-screen bg-[#0C0D10] text-white flex flex-col selection:bg-blue-500 selection:text-white relative">
      <div className="aegis-ambient-glow" />
      {/* Header */}
      <header className="bg-[#080d15]/88 backdrop-blur-lg border-b border-white/10 px-4 py-3 sticky top-0 z-20 flex items-center justify-between">
        <div className="flex items-center space-x-2.5">
          <img 
            src="/assets/brand/aegis-orbit-logo.png"
            alt="HRTA Aegis" 
            className="w-8 h-8 rounded-full bg-black object-cover border border-cyan-400/30"
          />
          <div>
            <h1 data-aegis-title="" className="text-sm font-bold text-white tracking-wide">HRTA Candidate Gateway</h1>
            <p className="text-[10px] text-cyan-400 font-semibold uppercase tracking-wider">Mobile Subjective Upload</p>
          </div>
        </div>
        <button 
          type="button"
          onClick={fetchSessionData}
          className="p-1.5 text-zinc-400 hover:text-white bg-white/[0.05] border border-white/10 rounded-lg transition"
          title="Refresh session"
        >
          <RefreshCw className="w-4 h-4" />
        </button>
      </header>

      {/* Main Content Area */}
      <main data-aegis-content="" className="aegis-editorial flex-1 p-4 max-w-lg mx-auto w-full space-y-4">
        {/* Candidate & Question Context Card */}
        <div className="aurora-border-card p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs text-zinc-400 mb-1">
            <span>{examTitle}</span>
            <span className="font-mono bg-white/[0.06] text-cyan-300 px-2.5 py-0.5 rounded-full border border-white/10 text-[11px]">
              Q{questionNumber} Subjective
            </span>
          </div>
          <h2 className="text-base font-black text-white tracking-tight">{studentName}</h2>
          
          {/* Progress Pill Bar */}
          <div className="mt-3 pt-3 border-t border-white/[0.08] flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-300">Pages Uploaded:</span>
            <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${
              isLimitReached 
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' 
                : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
            }`}>
              {existingCount} of {maxImages} Max Pages
            </span>
          </div>
        </div>

        {/* Upload Success Alert */}
        {uploadSuccess && (
          <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-4 flex items-start space-x-3 text-emerald-200 animate-fadeIn">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 flex-shrink-0 mt-0.5" />
            <div className="text-xs flex-1">
              <p className="font-bold text-sm text-emerald-100">Page(s) Uploaded Successfully!</p>
              <p className="mt-0.5 text-emerald-300/80">
                The handwritten sheets are synchronized with the candidate's exam screen.
              </p>
            </div>
          </div>
        )}

        {/* Action Panel / Photo Selector */}
        {selectedFiles.length === 0 ? (
          <div className="space-y-3">
            {!isLimitReached ? (
              <div className="aurora-border-card p-6 text-center space-y-4">
                <div className="w-12 h-12 bg-cyan-500/10 text-cyan-400 rounded-full flex items-center justify-center mx-auto mb-1">
                  <Camera className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white tracking-wide">Capture or Select Handwritten Pages</h3>
                  <p className="text-xs text-zinc-400 leading-relaxed mt-1">
                    You can upload up to <strong className="text-cyan-300">{remainingSlots} more page(s)</strong> (Max {maxImages} per question).
                  </p>
                </div>

                {/* Hidden File Inputs */}
                <input 
                  type="file" 
                  accept="image/*" 
                  capture="environment" 
                  ref={fileInputCameraRef} 
                  onChange={handleFileSelected} 
                  className="hidden" 
                />
                <input 
                  type="file" 
                  accept="image/jpeg,image/png,image/webp" 
                  multiple={true} 
                  ref={fileInputGalleryRef} 
                  onChange={handleFileSelected} 
                  className="hidden" 
                />

                <div className="grid grid-cols-1 gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => fileInputCameraRef.current?.click()}
                    className="min-h-[48px] w-full inline-flex items-center justify-center gap-2 border border-cyan-200/55 bg-gradient-to-r from-cyan-200 to-emerald-200 px-4 py-3 text-xs font-bold tracking-wide text-slate-950 transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-200 cursor-pointer"
                  >
                    <Camera className="w-4 h-4 text-black" />
                    <span>Take Photo with Camera</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputGalleryRef.current?.click()}
                    className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 border border-white/15 px-4 py-3 text-xs font-semibold text-slate-300 transition hover:border-cyan-300/40 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-200 cursor-pointer"
                  >
                    <ImageIcon className="w-4 h-4 text-cyan-400" />
                    <span>Select {remainingSlots > 1 ? `up to ${remainingSlots} Photos` : 'Photo'} from Gallery</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="bg-amber-950/40 border border-amber-500/30 rounded-xl p-5 text-center">
                <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto mb-2" />
                <h4 className="text-sm font-bold text-amber-200">Maximum Page Limit Reached</h4>
                <p className="text-xs text-slate-300 mt-1">
                  All {maxImages} allowed pages have been uploaded for Question {questionNumber}.
                </p>
              </div>
            )}
          </div>
        ) : (
          /* Pre-Upload Preview & Optimization Card */
          <div className="bg-[#090D16] border border-white/[0.12] rounded-2xl p-4 space-y-4 shadow-xl">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span className="font-bold text-white">Selected Pages ({selectedFiles.length})</span>
              <span>Total: {(selectedFiles.reduce((acc, f) => acc + f.size, 0) / (1024 * 1024)).toFixed(1)} MB</span>
            </div>

            {/* Thumbnails grid of selected files */}
            <div className="grid grid-cols-2 gap-2 max-h-60 overflow-y-auto p-1.5 bg-black rounded-xl border border-white/[0.08]">
              {previews.map((prev, idx) => (
                <div key={idx} className="relative rounded-lg overflow-hidden border border-white/[0.08] bg-black flex flex-col items-center">
                  <img 
                    src={typeof prev?.url === 'string' && prev.url.startsWith('blob:') ? prev.url : ''} 
                    alt={`Selected page ${idx + 1}`} 
                    className="h-28 w-full object-contain bg-black"
                  />
                  <div className="absolute bottom-0 inset-x-0 bg-black/80 px-2 py-1 text-[10px] text-white flex justify-between">
                    <span>Page {existingCount + idx + 1}</span>
                    <span className="text-slate-400">{prev.sizeMB} MB</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Status & Progress Bar */}
            {(optimizing || uploading) && (
              <div role="status" aria-live="polite" className="space-y-2 border-y border-white/[0.08] bg-black/35 p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-cyan-400 font-semibold">{statusMessage}</span>
                  {uploading && <span className="font-mono text-white">{uploadProgress}%</span>}
                </div>
                <div className="w-full bg-white/[0.08] rounded-full h-2 overflow-hidden">
                  <div 
                    className="bg-gradient-to-r from-emerald-400 to-cyan-400 h-2 transition-all duration-200"
                    style={{ width: `${uploadProgress}%` }}
                  ></div>
                </div>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex items-center space-x-3 pt-1">
              <button
                type="button"
                onClick={cancelSelection}
                disabled={optimizing || uploading}
                className="flex-1 min-h-[44px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 disabled:opacity-50 text-white font-semibold py-2.5 rounded-full text-xs transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleOptimizeAndUpload}
                disabled={optimizing || uploading}
                className="flex-[2] min-h-[44px] bg-white hover:bg-neutral-200 disabled:opacity-50 text-black font-bold py-2.5 rounded-full text-xs flex items-center justify-center space-x-2 transition active:scale-[0.98]"
              >
                <UploadCloud className="w-4 h-4" />
                <span>{optimizing ? 'Processing...' : uploading ? `Uploading (${uploadProgress}%)...` : `Upload ${selectedFiles.length} Page(s)`}</span>
              </button>
            </div>
          </div>
        )}

        {/* Existing Uploaded Thumbnails Strip */}
        {images.length > 0 && (
          <div className="bg-[#090D16] border border-white/[0.08] rounded-2xl p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Uploaded Sheets ({images.length} of {maxImages})
            </h4>
            <div className="grid grid-cols-3 gap-2">
              {images.map((img, i) => (
                <div key={img.id || i} className="relative bg-black rounded-xl border border-white/[0.08] p-1.5 flex flex-col items-center">
                  <img 
                    src={img.secure_url} 
                    alt={`Page ${img.page_number}`} 
                    className="h-20 w-full object-cover rounded-lg bg-black"
                  />
                  <span className="text-[10px] font-bold text-white mt-1">Page {img.page_number}</span>
                  {img.optimized_size_bytes && (
                    <span className="text-[9px] text-slate-400">
                      {(img.optimized_size_bytes / (1024 * 1024)).toFixed(1)} MB
                    </span>
                  )}
                </div>
              ))}
            </div>

            {/* Finish & Revoke Token Button */}
            <div className="pt-2">
              <button
                onClick={handleFinalizeAndRevoke}
                disabled={finalizing || optimizing || uploading}
                className="w-full min-h-[44px] bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 font-bold py-3 px-4 rounded-full text-xs flex items-center justify-center space-x-2 transition active:scale-[0.98]"
              >
                <Check className="w-4 h-4" />
                <span>{finalizing ? 'Finalizing...' : 'Done Uploading • Finish & Revoke Token'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Security & Instruction Note */}
        <div className="text-[11px] text-slate-400 text-center leading-relaxed px-2 py-4">
          <p>Protected by HRTA Zero-Trust Examination Protocol.</p>
          <p className="mt-0.5">Uploaded images are encrypted and linked directly to the student&apos;s active session.</p>
        </div>
      </main>
    </div>
  );
}
