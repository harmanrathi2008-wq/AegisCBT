import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { confirmDialog } from '../../components/ui/ConfirmDialog';
import { getAuthToken, generateDynamicCsrf } from '../../lib/authToken';

const ExamsList = () => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [exams, setExams] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    fetchExams();
  }, [navigate]);

  const getAdminHeaders = async () => {
    const token = await getAuthToken();
    const loginLogId = sessionStorage.getItem('loginLogId') || 'HRTA_ADMIN_SESSION';
    const dynamicCsrf = await generateDynamicCsrf(token || 'admin_exams');

    return {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
      'X-Session-ID': loginLogId,
      'X-HRTA-CSRF': '1',
      'X-CSRF-Token': dynamicCsrf
    };
  };

  const API_BASE_URL = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));

  const fetchExams = async () => {
    try {
      const role = sessionStorage.getItem('role');
      if (role !== 'super_admin' && role !== 'admin') {
        navigate('/');
        return;
      }

      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/exams`, { headers });
      if (res.ok) {
        const data = await res.json();
        setExams(data.exams || []);
      }
    } catch (err) {
      console.error("Error fetching exams:", err);
    } finally {
      setLoading(false);
    }
  };

  const toggleStatus = async (id, currentStatus) => {
    const newStatus = currentStatus === 'draft' ? 'published' : 'draft';
    if (newStatus === 'published') {
      const confirmed = await confirmDialog({
        title: 'Publish Examination',
        message: 'Publishing this exam will make it visible to students immediately if the start time is valid. Proceed?',
        confirmLabel: 'Publish Exam',
        tone: 'primary'
      });
      if (!confirmed) return;
    }

    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/exams/${id}/status`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ status: newStatus })
      });
      if (!res.ok) throw new Error("Failed");
      setExams(exams.map(e => e.id === id ? { ...e, status: newStatus } : e));
      toast.success(`Exam ${newStatus === 'published' ? 'published' : 'moved to draft'}.`);
    } catch (err) {
      toast.error("Failed to update status.");
    }
  };

  const deleteExam = async (id, title) => {
    const confirmed = await confirmDialog({
      title: 'Delete Examination Permanently',
      message: `Deleting "${title}" will permanently erase all associated questions and student results. This cannot be undone. Continue?`,
      confirmLabel: 'Delete Exam',
      tone: 'danger'
    });
    if (!confirmed) return;

    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/exams/${id}`, {
        method: 'DELETE',
        headers
      });
      if (!res.ok) throw new Error("Failed");
      setExams(exams.filter(e => e.id !== id));
      toast.success(`Deleted "${title}".`);
    } catch (err) {
      toast.error("Failed to delete exam. Delete all dependent records first.");
    }
  };

  const filteredExams = exams.filter(e => e.title.toLowerCase().includes(searchTerm.toLowerCase()) || e.subject.toLowerCase().includes(searchTerm.toLowerCase()));

  if (loading) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-black text-white flex items-center justify-center p-8">
        <div className="flex items-center gap-3 text-sm font-semibold text-slate-300">
          <div className="w-5 h-5 rounded-full border-2 border-white/20 border-t-emerald-400 animate-spin" />
          Loading Exam Roster...
        </div>
      </div>
    );
  }

  return (
    <div data-aegis-screen="" className="min-h-screen bg-black text-white font-sans pb-14 relative overflow-x-hidden">
      <div className="aegis-ambient-glow" />
      <div className="relative z-10 border-b border-white/[0.08] bg-black/40 px-4 sm:px-8 py-6 mb-8">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div>
            <Link to="/admin/dashboard" className="text-slate-400 hover:text-white text-xs font-semibold mb-2 inline-flex items-center gap-1 transition-colors">
              &larr; Back to Dashboard
            </Link>
            <span className="aegis-kicker mb-2">Institutional operations / assessment</span>
            <h1 data-aegis-title="" className="text-3xl sm:text-4xl font-bold text-white tracking-tight">Examination Roster</h1>
            <p className="text-sm text-slate-400 mt-1">Manage assessments, configure schedules, and control candidate availability.</p>
          </div>
          <Link to="/admin/exams/create">
            <button className="min-h-[44px] bg-white hover:bg-neutral-200 text-black px-6 py-2.5 rounded-full font-semibold transition-colors text-xs cursor-pointer">
              + Create New Exam
            </button>
          </Link>
        </div>
      </div>

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <section className="mb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/[0.1] pb-4">
          <div>
            <span className="aegis-kicker">Assessment / exam registry</span>
            <h2 className="text-lg font-semibold text-white mt-1">Scheduled and draft examinations</h2>
            <p className="text-xs text-slate-400 mt-1">Open a record to author questions, edit controls, or manage publication.</p>
          </div>
          <span className="text-xs font-mono text-slate-400 tabular-nums">{filteredExams.length} <span className="text-slate-500">visible exams</span></span>
        </section>
        <div className="mb-6 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto] gap-3 items-end border-b border-white/[0.08] pb-5">
          <label className="block w-full md:max-w-xl">
            <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500 mb-1.5">Find examination</span>
            <input
              type="search"
              placeholder="Title or subject"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full min-h-[46px] px-4 py-2 bg-[#0a1019] border border-white/[0.14] rounded-md text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-300/70"
            />
          </label>
          <p className="text-xs text-slate-500 pb-1">Publication and deletion controls are recorded per exam.</p>
        </div>

        <section aria-label="Examination registry" className="border-y border-white/[0.14] bg-[#080d15]/40 overflow-hidden">
          <div className="px-4 sm:px-5 py-3 flex items-center justify-between border-b border-white/[0.1]">
            <h3 className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-300">Exam registry</h3>
            <span className="text-[10px] text-slate-500">{filteredExams.length} visible</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1040px] text-left">
              <caption className="sr-only">Exam schedules, scoring rules, publication status, and available operations</caption>
              <thead className="sticky top-0 z-10 bg-[#080d15] border-b border-white/[0.12]">
                <tr>
                  <th className="px-6 py-3.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Exam Details</th>
                  <th className="px-6 py-3.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Schedule Bounds</th>
                  <th className="px-6 py-3.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Base Rules</th>
                  <th className="px-6 py-3.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Status</th>
                  <th className="px-6 py-3.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredExams.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="px-6 py-12 text-center text-slate-400 text-sm">
                      No examinations available yet.
                    </td>
                  </tr>
                ) : (
                  filteredExams.map((exam) => (
                    <tr key={exam.id} className="hover:bg-white/[0.03] transition-colors">
                      <td className="px-6 py-4">
                        <div className="text-sm font-bold text-white">{exam.title}</div>
                        <div className="text-[11px] text-slate-300 font-medium mt-1.5 bg-white/[0.06] border border-white/10 inline-block px-2.5 py-0.5 rounded-full">
                          {exam.subject}
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="text-xs text-emerald-400 font-mono">
                          Start: {exam.start_datetime ? new Date(exam.start_datetime).toLocaleString() : 'Open'}
                        </div>
                        <div className="text-xs text-slate-400 font-mono mt-1">
                          End: {exam.end_datetime ? new Date(exam.end_datetime).toLocaleString() : 'Open'}
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="text-sm font-semibold text-white">{exam.duration_minutes} Mins</div>
                        <div className="text-xs text-slate-400 font-mono mt-1">
                          Marks: +{exam.correct_marks} / -{exam.negative_marks}
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className={`px-3 py-1 inline-flex text-[11px] font-semibold rounded-full border ${
                          exam.status === 'published'
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                            : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                        }`}>
                          {exam.status.toUpperCase()}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <Link
                            to={`/admin/exams/${exam.id}/studio`}
                            className="inline-flex items-center min-h-[36px] bg-white hover:bg-neutral-200 text-black px-3.5 py-1.5 rounded-full font-semibold text-xs transition-colors"
                          >
                            Studio
                          </Link>
                          <Link
                            to={`/admin/exams/${exam.id}/questions`}
                            className="inline-flex items-center min-h-[36px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-slate-200 px-3 py-1.5 rounded-full font-medium text-xs transition-colors"
                          >
                            Questions
                          </Link>
                          <Link
                            to={`/admin/exams/${exam.id}/edit`}
                            className="inline-flex items-center min-h-[36px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-slate-200 px-3 py-1.5 rounded-full font-medium text-xs transition-colors"
                          >
                            Edit
                          </Link>
                          <button
                            onClick={() => toggleStatus(exam.id, exam.status)}
                            className={`min-h-[36px] px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer transition-colors ${
                              exam.status === 'draft'
                                ? 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/30'
                                : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/30'
                            }`}
                          >
                            {exam.status === 'draft' ? 'Publish' : 'Unpublish'}
                          </button>
                          <button
                            onClick={() => deleteExam(exam.id, exam.title)}
                            className="min-h-[36px] px-3 py-1.5 rounded-full text-xs font-semibold bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/25 cursor-pointer transition-colors"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
};

export default ExamsList;
