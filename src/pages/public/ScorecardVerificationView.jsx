import React, { useState, useEffect } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { ShieldCheck, Award, Calendar, User, BookOpen, CheckCircle, AlertTriangle, Printer, FileText, ArrowLeft } from 'lucide-react';
import Navbar from '../LandingPage/components/Navbar';
import InstitutionalFooter from '../LandingPage/components/InstitutionalFooter';
import '../../styles/landing.css';

const verificationRequestCache = new Map();

function fetchSingleUseVerification(token) {
  const key = String(token || '').trim();
  if (verificationRequestCache.has(key)) {
    return verificationRequestCache.get(key);
  }
  const reqPromise = (async () => {
    const res = await fetch(`/api/scorecard/public-verify?token=${encodeURIComponent(key)}`);
    const json = await res.json();
    if (!res.ok || !json.success) {
      verificationRequestCache.delete(key);
      throw new Error(json.error || 'Failed to verify scorecard token');
    }
    return json;
  })();
  verificationRequestCache.set(key, reqPromise);
  return reqPromise;
}

export default function ScorecardVerificationView() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState(null);

  useEffect(() => {
    if (!token) {
      setError('Verification token missing. Please use the complete verification link from your email or admit card.');
      setLoading(false);
      return;
    }

    let cancelled = false;
    const verifyToken = async () => {
      try {
        const json = await fetchSingleUseVerification(token);
        if (!cancelled) {
          setData(json);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Invalid or Expired Scorecard Token');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    verifyToken();
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (loading) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-[#080A0F] flex flex-col items-center justify-center p-6 text-white font-sans selection:bg-cyan-300 selection:text-[#080A0F] relative">
        <div className="aegis-ambient-glow" />
        <div className="relative flex items-center justify-center mb-6">
          <div className="aurora-halo-spinner w-20 h-20" />
          <div className="absolute inset-2 rounded-full overflow-hidden flex items-center justify-center bg-black">
            <img 
              src="/assets/brand/aegis-orbit-logo.png"
              alt="HRTA Aegis" 
              className="w-full h-full object-cover"
            />
          </div>
        </div>
        <p className="text-sm font-semibold tracking-wide text-zinc-300">
          Verifying Scorecard Record...
        </p>
        <span className="text-[10px] text-zinc-500 font-mono mt-1">
          HRTA VERIFICATION GATE
        </span>
      </div>
    );
  }

  if (error) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-[#080A0F] flex items-center justify-center p-6 font-sans selection:bg-rose-500 selection:text-white relative">
        <div className="aegis-ambient-glow" />
        <div className="relative z-10 max-w-md w-full aurora-border-card p-8 text-center shadow-2xl">
          <div className="w-16 h-16 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-400 flex items-center justify-center mx-auto mb-4">
            <AlertTriangle className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-black text-white tracking-tight mb-2">Scorecard Verification Failed</h2>
          <p className="text-zinc-400 mb-6 text-xs sm:text-sm leading-relaxed">{error}</p>
          <Link
            to="/verify-scorecard"
            className="apple-pill-btn !py-2.5 !px-6 text-xs inline-flex items-center gap-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Search by Roll Number Instead</span>
          </Link>
        </div>
      </div>
    );
  }

  const { student, exam, result } = data;

  return (
    <div data-aegis-screen="" className="min-h-screen bg-[#080A0F] text-white font-sans flex flex-col relative selection:bg-cyan-300 selection:text-[#080A0F] print:bg-white print:text-black">
      <div className="print:hidden aegis-ambient-glow" />
      <div className="print:hidden">
        <Navbar />
      </div>

      <div className="flex-grow max-w-4xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-10 sm:py-16 space-y-8 z-10 print:p-0 print:max-w-none">
        
        {/* Verification Status Banner */}
        <div className="aurora-border-card-active p-6 shadow-2xl flex flex-col sm:flex-row items-center justify-between gap-4 print:hidden">
          <div className="flex items-center gap-4">
            <div className="p-3 bg-emerald-500/10 rounded-2xl border border-emerald-500/30 text-emerald-400 shadow-lg shadow-emerald-500/10">
              <ShieldCheck className="w-8 h-8" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 px-2.5 py-0.5 rounded-full border border-emerald-500/30">
                  Official Cryptographic Verification
                </span>
                <span className="text-xs text-zinc-400 font-mono">ID: {student.application_no}</span>
              </div>
              <h1 data-aegis-title="" className="text-xl font-black text-white tracking-tight mt-1 print:text-2xl">Authenticated Candidate Scorecard</h1>
            </div>
          </div>
          
          <button
            onClick={() => window.print()}
            className="apple-pill-btn-outline !py-2.5 !px-5 text-xs flex items-center gap-2 print:hidden cursor-pointer"
          >
            <Printer className="w-4 h-4 text-cyan-400" />
            <span>Print / Save PDF</span>
          </button>
        </div>

        {/* Scorecard Paper Container */}
        <div className="aurora-border-card p-8 sm:p-12 shadow-2xl backdrop-blur-xl print:border-none print:shadow-none print:bg-white print:text-black print:p-0">
          
          {/* Header Branding */}
          <div className="flex justify-between items-start pb-8 border-b border-white/[0.08] print:border-black">
            <div className="flex items-center gap-3.5">
              <img 
                src="/assets/brand/aegis-orbit-logo.png"
                alt="HRTA Aegis" 
                className="w-12 h-12 rounded-full bg-black object-cover border border-cyan-400/30 print:border-black"
              />
              <div>
                <div className="text-white font-black text-2xl tracking-tight print:text-black">HRTA AEGIS</div>
                <p className="text-[10px] text-zinc-400 uppercase tracking-widest mt-0.5 print:text-gray-600">Official Candidate Evaluation &amp; Percentile Report</p>
              </div>
            </div>
            <div className="text-right">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 bg-emerald-500/10 text-emerald-400 rounded-full border border-emerald-500/20 print:border-black print:text-black">
                <CheckCircle className="w-3.5 h-3.5" /> Cryptographically Verified
              </span>
            </div>
          </div>

          {/* Student Profile Box */}
          <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-6 bg-[#090D16] p-6 rounded-2xl border border-white/[0.08] print:bg-gray-50 print:border-gray-300">
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <User className="w-4 h-4 text-cyan-400 print:text-black" />
                <span className="text-xs uppercase text-slate-400 font-semibold print:text-gray-600">Candidate Name:</span>
                <span className="text-sm font-bold text-white print:text-black">{student.name || '—'}</span>
              </div>
              <div className="flex items-center gap-3">
                <FileText className="w-4 h-4 text-cyan-400 print:text-black" />
                <span className="text-xs uppercase text-slate-400 font-semibold print:text-gray-600">Application No:</span>
                <span className="text-sm font-mono font-bold text-cyan-400 print:text-black">{student.application_no || '—'}</span>
              </div>
              <div className="flex items-center gap-3">
                <Calendar className="w-4 h-4 text-cyan-400 print:text-black" />
                <span className="text-xs uppercase text-slate-400 font-semibold print:text-gray-600">Birth Year / Masked DOB:</span>
                <span className="text-sm font-bold text-white print:text-black">{student.dob_masked || student.dob || 'Verified'}</span>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <BookOpen className="w-4 h-4 text-cyan-400 print:text-black" />
                <span className="text-xs uppercase text-slate-400 font-semibold print:text-gray-600">Enrolled Batch:</span>
                <span className="text-sm font-bold text-emerald-400 print:text-black">{student.batch_name || '—'}</span>
              </div>
              <div className="flex items-center gap-3">
                <Award className="w-4 h-4 text-cyan-400 print:text-black" />
                <span className="text-xs uppercase text-slate-400 font-semibold print:text-gray-600">Class Category:</span>
                <span className="text-sm font-bold text-white print:text-black">{student.class_name || '—'}</span>
              </div>
              <div className="flex items-center gap-3">
                <Calendar className="w-4 h-4 text-cyan-400 print:text-black" />
                <span className="text-xs uppercase text-slate-400 font-semibold print:text-gray-600">Exam Name:</span>
                <span className="text-sm font-bold text-white print:text-black">{exam.title || '—'}</span>
              </div>
            </div>
          </div>

          {/* Performance Summary Metrics */}
          <div className="mt-8">
            <h3 className="text-xs font-bold uppercase text-slate-400 tracking-wider mb-4 print:text-black">Performance Summary</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="bg-[#090D16] p-4 rounded-2xl border border-white/[0.08] text-center print:bg-gray-100 print:border-gray-300">
                <span className="text-xs text-slate-400 block font-medium print:text-gray-600">Total Score</span>
                <span className="text-2xl font-black text-white mt-1 block print:text-black">{result.score ?? 0} / {exam.total_marks ?? 0}</span>
              </div>

              <div className="bg-[#090D16] p-4 rounded-2xl border border-white/[0.08] text-center print:bg-gray-100 print:border-gray-300">
                <span className="text-xs text-slate-400 block font-medium print:text-gray-600">Percentage</span>
                <span className="text-2xl font-black text-cyan-400 mt-1 block print:text-black">{result.percentage ?? 0}%</span>
              </div>

              <div className="bg-[#090D16] p-4 rounded-2xl border border-white/[0.08] text-center print:bg-gray-100 print:border-gray-300">
                <span className="text-xs text-slate-400 block font-medium print:text-gray-600">All-India Rank</span>
                <span className="text-2xl font-black text-emerald-400 mt-1 block print:text-black">{result.rank ? `#${result.rank}` : '—'}</span>
              </div>

              <div className="bg-[#090D16] p-4 rounded-2xl border border-white/[0.08] text-center print:bg-gray-100 print:border-gray-300">
                <span className="text-xs text-slate-400 block font-medium print:text-gray-600">Percentile</span>
                <span className="text-2xl font-black text-white mt-1 block print:text-black">{result.percentile != null ? `${result.percentile} %ile` : '—'}</span>
              </div>
            </div>
          </div>

          {/* Subject Performance Breakdown Table */}
          <div className="mt-8">
            <h3 className="text-xs font-bold uppercase text-slate-400 tracking-wider mb-4 print:text-black">Subject Breakdown</h3>
            <div className="overflow-x-auto rounded-2xl border border-white/[0.08]">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="bg-[#090D16] border-b border-white/[0.08] text-slate-400 text-xs uppercase print:bg-gray-200 print:text-black print:border-gray-400">
                    <th className="p-3 font-semibold">Subject</th>
                    <th className="p-3 font-semibold">Score Obtained</th>
                    <th className="p-3 font-semibold">Max Score</th>
                    <th className="p-3 font-semibold">Accuracy</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] bg-black/50 print:divide-gray-300">
                  {Object.entries(result.subject_breakdown || {}).length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-6 text-center text-xs text-slate-400">
                        No subject breakdown data available yet.
                      </td>
                    </tr>
                  ) : (
                    Object.entries(result.subject_breakdown || {}).map(([subj, stats]) => (
                      <tr key={subj} className="hover:bg-white/[0.03] transition-colors print:hover:bg-transparent">
                        <td className="p-3 font-medium text-white print:text-black">{subj}</td>
                        <td className="p-3 font-bold text-cyan-400 print:text-black">{stats.score ?? 0}</td>
                        <td className="p-3 text-slate-400 print:text-gray-700">{stats.total ?? 0}</td>
                        <td className="p-3 text-emerald-400 font-semibold print:text-black">
                          {stats.total > 0 ? `${Math.round((stats.score / stats.total) * 100)}%` : '0%'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Verification Footer */}
          <div className="mt-10 pt-6 border-t border-white/[0.08] flex flex-col sm:flex-row justify-between items-center gap-4 text-xs text-slate-400 print:border-gray-400 print:text-gray-600">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>Record Verification Index: <strong className="text-white print:text-black">{result.proctoring_score != null ? `${result.proctoring_score}% Verified` : 'Not recorded'}</strong></span>
            </div>
            <div>
              <span>Generated by HRTA Verification Portal • Non-transferable Official Report</span>
            </div>
          </div>

        </div>

      </div>

      <div className="print:hidden">
        <InstitutionalFooter />
      </div>
    </div>
  );
}
