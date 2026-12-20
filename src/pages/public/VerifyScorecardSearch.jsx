import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { apiClient, API_BASE_URL, PORTAL_URL } from '../../lib/api';
import Navbar from '../LandingPage/components/Navbar';
import QRCodeGenerator from '../../components/QRCodeGenerator';
import { 
  ShieldCheck, 
  Search, 
  Award, 
  FileCheck, 
  CheckCircle2, 
  AlertCircle, 
  User, 
  Calendar, 
  Hash, 
  BookOpen, 
  QrCode, 
  Lock,
  Printer,
  Sparkles,
  BarChart2,
  Check,
  X,
  Minus,
  Receipt
} from 'lucide-react';
import '../../styles/landing.css';
import InstitutionalFooter from '../LandingPage/components/InstitutionalFooter';
import { formatMinorCurrency } from '../../lib/printableDocument';



const VerifyScorecardSearch = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [verifyMode, setVerifyMode] = useState(searchParams.get('receiptNo') ? 'receipt' : 'scorecard');

  // Search Form States
  const [candidateName, setCandidateName] = useState('');
  const [rollNumber, setRollNumber] = useState(searchParams.get('rollNumber') || searchParams.get('resultId') || '');
  const [dob, setDob] = useState('');
  const [selectedExamId, setSelectedExamId] = useState('ALL');
  const [availableExams, setAvailableExams] = useState([]);
  const [receiptNumber, setReceiptNumber] = useState(searchParams.get('receiptNo') || '');

  // Verification States
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [verificationResult, setVerificationResult] = useState(null);
  const [receiptResult, setReceiptResult] = useState(null);
  const [subjectStats, setSubjectStats] = useState({});

  const executeReceiptVerification = async (rawReceiptNo) => {
    const cleaned = String(rawReceiptNo || '').trim().toUpperCase();
    if (!cleaned) {
      setErrorMsg('Please enter an Official Fee Receipt Number (e.g. AEGIS-REC-20260401-ABCD1234).');
      return;
    }
    setLoading(true);
    setErrorMsg('');
    setReceiptResult(null);
    setVerificationResult(null);
    try {
      const response = await fetch(`${API_BASE_URL}/api/public/verify-receipt/${encodeURIComponent(cleaned)}`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.receipt) {
        throw new Error(data.error || 'Fee receipt could not be verified on the server.');
      }
      setReceiptResult(data);
    } catch (err) {
      setErrorMsg(err.message || 'Fee receipt verification failed.');
    } finally {
      setLoading(false);
    }
  };

  // Auto-verify if rollNumber, resultId, or receiptNo is passed in URL query
  useEffect(() => {
    window.scrollTo(0, 0);
    const fetchExams = async () => {
      try {
        const res = await apiClient('/api/public/published-exams');
        if (res.ok) {
          const payload = await res.json().catch(() => ({}));
          if (Array.isArray(payload.exams)) setAvailableExams(payload.exams);
        }
      } catch (err) {
        console.warn('Failed to load published exams list:', err);
      }
    };
    fetchExams();

    const queryReceiptNo = searchParams.get('receiptNo');
    const queryResultId = searchParams.get('resultId');
    const queryToken = searchParams.get('token');
    const queryRoll = searchParams.get('rollNumber') || searchParams.get('candidateName');

    if (queryReceiptNo) {
      setVerifyMode('receipt');
      setReceiptNumber(queryReceiptNo.toUpperCase());
      executeReceiptVerification(queryReceiptNo);
    } else if (queryResultId && queryToken) {
      executeVerification({ resultId: queryResultId, token: queryToken });
    } else if (queryRoll) {
      setRollNumber(queryRoll);
    }
  }, []);

  const calculateSubjectStats = (questions, result) => {
    if (!questions || questions.length === 0) return {};
    const stats = {};
    const answers = result.answers || {};

    questions.forEach(q => {
      const rawTopic = q.topic || result.exams?.subject || 'General';
      let subject = 'General';
      if (rawTopic.toLowerCase().includes('phys')) subject = 'Physics';
      else if (rawTopic.toLowerCase().includes('chem')) subject = 'Chemistry';
      else if (rawTopic.toLowerCase().includes('math')) subject = 'Mathematics';
      else subject = rawTopic;

      if (!stats[subject]) {
        stats[subject] = { total_questions: 0, correct: 0, incorrect: 0, unattempted: 0, gained_marks: 0 };
      }

      stats[subject].total_questions++;
      const studentAns = answers[q.id];
      const hasAns = studentAns !== undefined && studentAns !== null && studentAns !== '' && (!Array.isArray(studentAns) || studentAns.length > 0);

      const posMarks = q.positive_marks ? parseFloat(q.positive_marks) : (result.exams?.correct_marks ? parseFloat(result.exams.correct_marks) : 4);
      const negMarks = q.negative_marks ? parseFloat(q.negative_marks) : (result.exams?.negative_marks ? parseFloat(result.exams.negative_marks) : 1);

      if (!hasAns) {
        stats[subject].unattempted++;
      } else {
        // Approximate correct check matching server total
        const isCorrect = String(studentAns).trim().toLowerCase() === String(q.correct_answer).trim().toLowerCase();
        if (isCorrect) {
          stats[subject].correct++;
          stats[subject].gained_marks += posMarks;
        } else {
          stats[subject].incorrect++;
          stats[subject].gained_marks -= negMarks;
        }
      }
    });

    return stats;
  };

  const executeVerification = async (payload) => {
    setLoading(true);
    setErrorMsg('');
    setVerificationResult(null);

    try {
      const response = await apiClient('/api/public/verify-scorecard', {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Verification failed. Candidate record not found.');
      }

      setVerificationResult(data);
      const computedStats = calculateSubjectStats(data.questions || [], data.result);
      setSubjectStats(computedStats);
    } catch (err) {
      setErrorMsg(err.message || 'Scorecard verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifySubmit = (e) => {
    e.preventDefault();
    if (!candidateName.trim() && !rollNumber.trim()) {
      setErrorMsg('Please enter Candidate Name or Application ID / Roll Number.');
      return;
    }
    if (!dob.trim()) {
      setErrorMsg('Please enter Date of Birth to verify candidate identity.');
      return;
    }
    executeVerification({
      candidateName: candidateName.trim(),
      rollNumber: rollNumber.trim(),
      dob: dob.trim(),
      examId: selectedExamId
    });
  };

  // Construct absolute verification URL for QR Code using cryptographically signed token
  const resId = verificationResult?.result?.id;
  const resToken = verificationResult?.result?.security_token;
  const qrVerificationUrl = (resId && resToken)
    ? `${PORTAL_URL}/verify-scorecard?resultId=${encodeURIComponent(resId)}&token=${encodeURIComponent(resToken)}`
    : `${PORTAL_URL}/verify-scorecard`;

  return (
    <div data-aegis-screen="" className="min-h-screen bg-[#080A0F] text-white font-sans flex flex-col relative landing-scroll selection:bg-cyan-300 selection:text-[#080A0F]">
      <div className="aegis-ambient-glow" />
      <Navbar />

      {/* Hero Header */}
      <div className="relative pt-20 pb-12 border-b border-white/[0.08] overflow-hidden">
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse 65% 60% at 45% 0%, rgba(37,99,235,0.24) 0%, rgba(6,182,212,0.18) 45%, rgba(16,185,129,0.12) 72%, transparent 100%)',
          }}
        />
        <div className="aegis-editorial max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 text-left relative z-10">
          <div className="aegis-kicker mb-4">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span className="tracking-wide">Institutional Cryptographic Verification Gate</span>
          </div>
          <h1 data-aegis-title="" className="aegis-display text-3xl sm:text-5xl lg:text-6xl font-black text-white tracking-tight">
            {verifyMode === 'receipt' ? 'Fee Receipt Authenticity Verification' : 'Scorecard Authenticity Verification'}
          </h1>
          <p className="mt-3 text-zinc-400 text-sm sm:text-base max-w-2xl leading-relaxed">
            {verifyMode === 'receipt'
              ? 'Verify official institutional batch fee receipts, applied fee waivers, and live settlement status directly against the server ledger.'
              : 'Verify official examination scorecards, performance metrics, and digital authenticity seals issued by the HRTA AEGIS.'}
          </p>

          {/* Verification mode tabs */}
          <div className="mt-6 flex justify-start">
            <div role="group" aria-label="Choose what to verify" className="flex flex-wrap gap-x-6 border-b border-white/10">
              <button
                type="button"
                aria-pressed={verifyMode === 'scorecard'}
                onClick={() => { setVerifyMode('scorecard'); setErrorMsg(''); }}
                className={`min-h-11 inline-flex items-center gap-2 border-b-2 px-1 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200 ${verifyMode === 'scorecard' ? 'border-cyan-300 text-white' : 'border-transparent text-slate-500 hover:text-white'}`}
              >
                <Award className="h-3.5 w-3.5" />
                Verify Scorecard
              </button>
              <button
                type="button"
                aria-pressed={verifyMode === 'receipt'}
                onClick={() => { setVerifyMode('receipt'); setErrorMsg(''); }}
                className={`min-h-11 inline-flex items-center gap-2 border-b-2 px-1 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200 ${verifyMode === 'receipt' ? 'border-cyan-300 text-white' : 'border-transparent text-slate-500 hover:text-white'}`}
              >
                <Receipt className="h-3.5 w-3.5" />
                Verify Fee Receipt
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Main Verification Container */}
      <main data-aegis-content="" className="aegis-editorial flex-grow max-w-5xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-12 z-10">
        
        {/* Verification Form Card */}
        {verifyMode === 'receipt' ? (
          <div className="aurora-border-card p-6 sm:p-10 mb-10 shadow-2xl">
            <form
              id="receipt-verification-form"
              onSubmit={(e) => {
                e.preventDefault();
                executeReceiptVerification(receiptNumber);
              }}
              className="space-y-6"
            >
              <div className="flex items-center justify-between pb-4 border-b border-white/[0.08]">
                <span className="text-xs font-bold tracking-widest text-zinc-300 uppercase flex items-center space-x-2">
                  <Receipt className="w-4 h-4 text-cyan-400" />
                  <span>Enter Official Batch Fee Receipt Number</span>
                </span>
                <span className="text-[10px] text-emerald-400 font-mono bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/25">
                  Live Payment Ledger Check
                </span>
              </div>

              <div>
                <label htmlFor="receipt-number" className="block text-xs font-bold text-zinc-300 uppercase mb-2 flex items-center space-x-1.5">
                  <Hash className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Receipt Number *</span>
                </label>
                <input
                  id="receipt-number"
                  type="text"
                  required
                  placeholder="e.g. AEGIS-REC-20260401-A1B2C3D4"
                  value={receiptNumber}
                  onChange={(e) => setReceiptNumber(e.target.value.toUpperCase())}
                  className="w-full bg-[#0c0d12] border border-white/20 focus:border-cyan-400 focus:bg-white/[0.08] rounded-xl px-4 py-3 text-sm text-white placeholder-zinc-500 focus:outline-none transition-all font-mono uppercase"
                  style={{ color: '#ffffff', backgroundColor: '#0c0d12' }}
                />
              </div>

              {errorMsg && (
                <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-medium flex items-center space-x-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={loading}
                  className="min-h-[48px] inline-flex items-center justify-center gap-3 border border-emerald-200/55 bg-gradient-to-r from-cyan-200 via-cyan-300 to-emerald-200 px-6 py-3 text-sm font-bold tracking-wide text-slate-950 shadow-[0_0_26px_rgba(0,207,255,0.16)] transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-200 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {loading ? (
                    <span className="flex items-center space-x-2">
                      <div className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
                      <span>Verifying Receipt...</span>
                    </span>
                  ) : (
                    <>
                      <FileCheck className="w-4 h-4 text-black" />
                      <span>Verify Fee Receipt</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        ) : (
        <div className="aurora-border-card p-6 sm:p-10 mb-10 shadow-2xl">
          <form id="scorecard-verification-form" onSubmit={handleVerifySubmit} className="space-y-6">
            <div className="flex items-center justify-between pb-4 border-b border-white/[0.08]">
              <span className="text-xs font-bold tracking-widest text-zinc-300 uppercase flex items-center space-x-2">
                <Search className="w-4 h-4 text-cyan-400" />
                <span>Enter Candidate Record Coordinates</span>
              </span>
              <span className="text-[10px] text-emerald-400 font-mono bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/25">
                🔒 Cryptographic Integrity Verified
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              {/* Candidate Name */}
              <div>
                <label htmlFor="scorecard-candidate-name" className="block text-xs font-bold text-zinc-300 uppercase mb-2 flex items-center space-x-1.5">
                  <User className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Candidate Full Name</span>
                </label>
                <input
                  id="scorecard-candidate-name"
                  type="text"
                  placeholder="e.g. Candidate Name"
                  value={candidateName}
                  onChange={(e) => setCandidateName(e.target.value)}
                  className="w-full bg-[#0c0d12] border border-white/20 focus:border-cyan-400 focus:bg-white/[0.08] rounded-xl px-4 py-3 text-sm text-white placeholder-zinc-500 focus:outline-none transition-all"
                  style={{ color: '#ffffff', backgroundColor: '#0c0d12' }}
                />
              </div>

              {/* Application ID / Roll Number */}
              <div>
                <label htmlFor="scorecard-roll-number" className="block text-xs font-bold text-zinc-300 uppercase mb-2 flex items-center space-x-1.5">
                  <Hash className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Application ID / Roll Number</span>
                </label>
                <input
                  id="scorecard-roll-number"
                  type="text"
                  placeholder="e.g. HRTA202600124"
                  value={rollNumber}
                  onChange={(e) => setRollNumber(e.target.value)}
                  className="w-full bg-[#0c0d12] border border-white/20 focus:border-cyan-400 focus:bg-white/[0.08] rounded-xl px-4 py-3 text-sm text-white placeholder-zinc-500 focus:outline-none transition-all font-mono"
                  style={{ color: '#ffffff', backgroundColor: '#0c0d12' }}
                />
              </div>

              {/* Date of Birth */}
              <div>
                <label htmlFor="scorecard-dob" className="block text-xs font-bold text-zinc-300 uppercase mb-2 flex items-center space-x-1.5">
                  <Calendar className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Date of Birth *</span>
                </label>
                <input
                  id="scorecard-dob"
                  type="date"
                  required
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                  className="w-full bg-[#0c0d12] border border-white/20 focus:border-cyan-400 focus:bg-white/[0.08] rounded-xl px-4 py-3 text-sm text-white placeholder-zinc-500 focus:outline-none transition-all"
                  style={{ color: '#ffffff', backgroundColor: '#0c0d12' }}
                />
              </div>

              {/* Target Examination Selection */}
              <div>
                <label htmlFor="scorecard-exam" className="block text-xs font-bold text-zinc-300 uppercase mb-2 flex items-center space-x-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Target Examination</span>
                </label>
                <select
                  id="scorecard-exam"
                  value={selectedExamId}
                  onChange={(e) => setSelectedExamId(e.target.value)}
                  className="w-full bg-[#0c0d12] border border-white/20 focus:border-cyan-400 focus:bg-white/[0.08] rounded-xl px-4 py-3 text-sm text-white placeholder-zinc-500 focus:outline-none transition-all"
                  style={{ color: '#ffffff', backgroundColor: '#0c0d12' }}
                >
                  <option value="ALL">All Examinations / Latest Published</option>
                  {availableExams.map(ex => (
                    <option key={ex.id} value={ex.id}>{ex.title} ({ex.subject || 'Assessment'})</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Error Message Alert */}
            {errorMsg && (
              <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-medium flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Search Action Button */}
            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={loading}
                className="min-h-[48px] inline-flex items-center justify-center gap-3 border border-emerald-200/55 bg-gradient-to-r from-cyan-200 via-cyan-300 to-emerald-200 px-6 py-3 text-sm font-bold tracking-wide text-slate-950 shadow-[0_0_26px_rgba(0,207,255,0.16)] transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-200 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading ? (
                  <span className="flex items-center space-x-2">
                    <div className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
                    <span>Verifying Record...</span>
                  </span>
                ) : (
                  <>
                    <FileCheck className="w-4 h-4 text-black" />
                    <span>Search &amp; Verify Scorecard</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
        )}

        {/* Receipt Verification Result Output */}
        {verifyMode === 'receipt' && receiptResult?.receipt && (
          <div className="aurora-border-card-active p-6 sm:p-10 shadow-2xl relative space-y-6 mb-10">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between pb-6 border-b border-white/[0.08] gap-4">
              <div>
                <div className="flex items-center flex-wrap gap-2">
                  <span className="font-black text-xl text-white tracking-tight">OFFICIAL FEE RECEIPT SEAL</span>
                  <span className={`px-2.5 py-0.5 rounded text-[10px] font-black border tracking-wider uppercase ${
                    receiptResult.valid
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                      : 'bg-rose-500/20 text-rose-300 border-rose-500/30'
                  }`}>
                    {receiptResult.valid ? 'VERIFIED SETTLED' : String(receiptResult.receipt.status || 'INVALID').toUpperCase()}
                  </span>
                </div>
                <p className="text-xs text-zinc-400 mt-1 font-mono">Receipt No: {receiptResult.receipt.receiptNo}</p>
              </div>
              <button
                onClick={() => window.print()}
                className="apple-pill-btn-outline !py-2.5 !px-5 text-xs flex items-center space-x-2"
              >
                <Printer className="w-4 h-4 text-cyan-400" />
                <span>Print Receipt Verification</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-6 p-6 rounded-2xl bg-black/60 border border-white/[0.08] items-center">
              <div className="md:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <div className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Candidate Name</div>
                  <div className="text-base font-bold text-white mt-0.5">{receiptResult.receipt.candidateName}</div>
                </div>
                <div>
                  <div className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Application ID</div>
                  <div className="text-sm font-mono font-bold text-cyan-400 mt-0.5">{receiptResult.receipt.applicationId}</div>
                </div>
                <div>
                  <div className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Enrolled Batch</div>
                  <div className="text-sm font-bold text-white mt-0.5">{receiptResult.receipt.batchTitle}</div>
                </div>
                <div>
                  <div className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Payment Gateway</div>
                  <div className="text-sm font-mono text-zinc-200 uppercase mt-0.5">{receiptResult.receipt.gateway}</div>
                </div>
                <div>
                  <div className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Total Verified Paid</div>
                  <div className="text-lg font-mono font-black text-emerald-400 mt-0.5">
                    {formatMinorCurrency(receiptResult.receipt.totalPaise, receiptResult.receipt.currency)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Verified Timestamp</div>
                  <div className="text-xs font-mono text-zinc-300 mt-0.5">
                    {receiptResult.receipt.verifiedAt ? new Date(receiptResult.receipt.verifiedAt).toLocaleString() : 'Not verified yet'}
                  </div>
                </div>
              </div>

              <div className="md:col-span-4 flex flex-col items-center justify-center p-4 rounded-xl bg-[#0c0d12] border border-white/10 text-center">
                <QRCodeGenerator
                  value={`${PORTAL_URL}/verify-scorecard?receiptNo=${encodeURIComponent(receiptResult.receipt.receiptNo)}`}
                  size={130}
                  className="mb-2"
                />
                <div className="flex items-center space-x-1 text-[10px] font-bold text-cyan-400 uppercase tracking-wider mb-1">
                  <QrCode className="w-3.5 h-3.5" />
                  <span>Live Ledger Seal</span>
                </div>
                <p className="text-[9px] text-zinc-400 leading-tight max-w-[180px]">
                  Scan to verify this receipt directly against the live institutional ledger.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Verification Result Output */}
        {verifyMode === 'scorecard' && verificationResult && (
          <div className="aurora-border-card-active p-6 sm:p-10 shadow-2xl relative space-y-8">
            
            {/* Header Stamp & Action */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between pb-6 border-b border-white/[0.08] gap-4">
              <div className="flex items-center space-x-3">
                <div>
                  <div className="flex items-center space-x-2">
                    <span className="font-black text-xl text-white tracking-tight">OFFICIAL HRTA SCORECARD</span>
                    <span className="px-2.5 py-0.5 rounded text-[10px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 tracking-wider">
                      VERIFIED AUTHENTIC
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">Verification Date: {new Date(verificationResult.result.verified_at).toLocaleString()}</p>
                </div>
              </div>

              <button
                onClick={() => window.print()}
                className="apple-pill-btn-outline !py-2.5 !px-5 text-xs flex items-center space-x-2"
              >
                <Printer className="w-4 h-4 text-cyan-400" />
                <span>Print Official Scorecard</span>
              </button>
            </div>

            {/* Candidate & QR Verification Banner */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-6 p-6 rounded-2xl bg-black/60 border border-white/[0.08] items-center">
              
              {/* Left Candidate Details */}
              <div className="md:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <div className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Candidate Full Name</div>
                  <div className="text-lg font-black text-white mt-0.5">{verificationResult.result.students?.full_name || 'N/A'}</div>
                </div>

                <div>
                  <div className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Application ID / Roll No</div>
                  <div className="text-base font-bold text-cyan-400 font-mono mt-0.5">{verificationResult.result.students?.application_id || verificationResult.result.student_id}</div>
                </div>

                <div>
                  <div className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Examination Title</div>
                  <div className="text-sm font-bold text-white mt-0.5">{verificationResult.result.exams?.title || 'Institutional Assessment'}</div>
                </div>

                <div>
                  <div className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Paper / Subject</div>
                  <div className="text-sm font-semibold text-zinc-300 mt-0.5">{verificationResult.result.exams?.subject || 'General Engineering'}</div>
                </div>

                <div>
                  <div className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Category / Quota</div>
                  <div className="text-sm font-semibold text-zinc-300 mt-0.5 uppercase">{verificationResult.result.students?.category || 'General'}</div>
                </div>

                <div>
                  <div className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Submission Date</div>
                  <div className="text-xs font-mono text-zinc-300 mt-0.5">{new Date(verificationResult.result.submitted_at).toLocaleString()}</div>
                </div>
              </div>

              {/* Right Scannable QR Code */}
              <div className="md:col-span-4 flex flex-col items-center justify-center p-4 rounded-xl bg-[#0c0d12] border border-white/10 text-center">
                <QRCodeGenerator value={qrVerificationUrl} size={130} className="mb-2" />
                <div className="flex items-center space-x-1 text-[10px] font-bold text-cyan-400 uppercase tracking-wider mb-1">
                  <QrCode className="w-3.5 h-3.5" />
                  <span>Scan to Verify Online</span>
                </div>
                <p className="text-[9px] text-zinc-400 leading-tight max-w-[180px]">
                  Scan with smartphone camera to open live cryptographic verification URL.
                </p>
              </div>

            </div>

            {/* Performance Metric Breakdown */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="p-5 rounded-xl bg-[#0c0d12] border border-white/10 text-center">
                <div className="text-[10px] font-bold text-zinc-400 uppercase">Total Marks Obtained</div>
                <div className="text-3xl font-black text-emerald-400 font-mono mt-1">{verificationResult.result.total_marks}</div>
              </div>

              <div className="p-5 rounded-xl bg-[#0c0d12] border border-white/10 text-center">
                <div className="text-[10px] font-bold text-zinc-400 uppercase">Accuracy Percentage</div>
                <div className="text-3xl font-black text-cyan-400 font-mono mt-1">{(verificationResult.result.accuracy_percentage || 0).toFixed(1)}%</div>
              </div>

              <div className="p-5 rounded-xl bg-[#0c0d12] border border-white/10 text-center">
                <div className="text-[10px] font-bold text-indigo-400 uppercase flex items-center justify-center space-x-1">
                  <Check className="w-3.5 h-3.5" />
                  <span>Correct Answers</span>
                </div>
                <div className="text-3xl font-black text-indigo-400 font-mono mt-1">{verificationResult.result.correct_count}</div>
              </div>

              <div className="p-5 rounded-xl bg-[#0c0d12] border border-white/10 text-center">
                <div className="text-[10px] font-bold text-rose-400 uppercase flex items-center justify-center space-x-1">
                  <X className="w-3.5 h-3.5" />
                  <span>Incorrect Answers</span>
                </div>
                <div className="text-3xl font-black text-rose-400 font-mono mt-1">{verificationResult.result.incorrect_count}</div>
              </div>
            </div>

            {/* Subject-Wise Performance Breakdown Table */}
            {Object.keys(subjectStats).length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center space-x-2 text-white font-bold text-sm">
                  <BarChart2 className="w-4 h-4 text-cyan-400" />
                  <span>Subject-Wise Score Analysis</span>
                </div>

                <div className="overflow-x-auto rounded-xl border border-white/10">
                  <table className="w-full text-xs text-left text-zinc-300">
                    <thead className="bg-[#0c0d12] text-zinc-400 uppercase font-bold text-[10px] border-b border-white/10">
                      <tr>
                        <th className="px-4 py-3">Subject / Module</th>
                        <th className="px-4 py-3 text-center">Questions</th>
                        <th className="px-4 py-3 text-center text-emerald-400">Correct</th>
                        <th className="px-4 py-3 text-center text-rose-400">Incorrect</th>
                        <th className="px-4 py-3 text-center text-amber-400">Unattempted</th>
                        <th className="px-4 py-3 text-right">Marks Gained</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] bg-black/40">
                      {Object.entries(subjectStats).map(([subj, stat]) => (
                        <tr key={subj} className="hover:bg-white/[0.03] transition-colors">
                          <td className="px-4 py-3 font-bold text-white">{subj}</td>
                          <td className="px-4 py-3 text-center font-mono">{stat.total_questions}</td>
                          <td className="px-4 py-3 text-center font-mono text-emerald-400 font-bold">{stat.correct}</td>
                          <td className="px-4 py-3 text-center font-mono text-rose-400 font-bold">{stat.incorrect}</td>
                          <td className="px-4 py-3 text-center font-mono text-amber-400">{stat.unattempted}</td>
                          <td className="px-4 py-3 text-right font-mono font-bold text-cyan-400">{stat.gained_marks}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Cryptographic Authenticity Footer */}
            <div className="pt-4 border-t border-white/[0.08] flex flex-col sm:flex-row items-center justify-between text-xs text-zinc-400 gap-3">
              <div className="flex items-center space-x-2 font-mono">
                <Lock className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span>SHA-256 HASH: {verificationResult.result.security_hash?.substring(0, 32)}...</span>
              </div>
              <div className="flex items-center space-x-2 text-emerald-400 font-semibold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Digitally Authenticated by HRTA AEGIS</span>
              </div>
            </div>

          </div>
        )}

      </main>

      {/* Institutional Public Footer */}
      <InstitutionalFooter />
    </div>
  );
};

export default VerifyScorecardSearch;
