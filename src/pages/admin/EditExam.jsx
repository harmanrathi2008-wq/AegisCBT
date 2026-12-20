import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { apiClient } from '../../lib/api';
import { resolveExamProctoringFlags } from '../../lib/proctoringPolicy';

const EditExam = () => {
  const { examId } = useParams();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Local UI state for visibility toggle
  const [visibilityMode, setVisibilityMode] = useState('lifetime'); 

  const [formData, setFormData] = useState({
    title: '',
    description: '',
    subject: 'Physics',
    duration_minutes: 180,
    exam_type: 'real',
    correct_marks: 4,
    negative_marks: 1,
    passing_percentage: 33,
    start_datetime: '',
    end_datetime: '',
    status: 'draft',
    total_marks: '',
    enable_proctoring: true,
    enable_ai_proctoring: true,
    strict_mode: true
  });

  // Helper to format ISO String to YYYY-MM-DDTHH:MM for datetime-local inputs
  const formatDateTimeLocal = (isoString) => {
    if (!isoString) return '';
    try {
      const date = new Date(isoString);
      if (isNaN(date.getTime())) return '';
      const tzOffset = date.getTimezoneOffset() * 60000;
      return new Date(date.getTime() - tzOffset).toISOString().slice(0, 16);
    } catch (e) {
      return '';
    }
  };

  useEffect(() => {
    const fetchExamDetails = async () => {
      try {
        const role = sessionStorage.getItem('role');
        if (role !== 'super_admin' && role !== 'admin') {
          navigate('/');
          return;
        }

        const res = await apiClient(`/api/admin/exams/${encodeURIComponent(examId)}`);
        const payload = await res.json().catch(() => ({}));
        if (!res.ok || !payload?.exam) {
          throw new Error(payload?.error || 'Exam not found.');
        }
        const data = payload.exam;

        const flags = resolveExamProctoringFlags(data);
        setFormData({
          title: data.title || '',
          description: data.description || '',
          subject: data.subject || 'Physics',
          duration_minutes: data.duration_minutes || 180,
          exam_type: data.exam_type || 'real',
          correct_marks: data.correct_marks || 4,
          negative_marks: data.negative_marks || 1,
          passing_percentage: data.passing_percentage || 33,
          start_datetime: formatDateTimeLocal(data.start_datetime),
          end_datetime: formatDateTimeLocal(data.end_datetime),
          status: data.status || 'draft',
          total_marks: data.total_marks || '',
          enable_proctoring: flags.proctoringEnabled,
          enable_ai_proctoring: flags.aiProctoringEnabled,
          strict_mode: flags.strictModeEnabled
        });

        if (data.start_datetime || data.end_datetime) {
          setVisibilityMode('scheduled');
        } else {
          setVisibilityMode('lifetime');
        }

      } catch (err) {
        console.error("Error loading exam settings:", err);
        setError(err.message || "Failed to load exam data.");
      } finally {
        setLoading(false);
      }
    };

    fetchExamDetails();
  }, [examId, navigate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');

    try {
      const updatedExam = {
        title: formData.title,
        description: formData.description,
        subject: formData.subject,
        duration_minutes: parseInt(formData.duration_minutes) || 180,
        exam_type: formData.exam_type,
        correct_marks: parseFloat(formData.correct_marks) || 4,
        negative_marks: parseFloat(formData.negative_marks) || 1,
        passing_percentage: parseFloat(formData.passing_percentage) || 33,
        status: formData.status,
        total_marks: formData.total_marks ? parseInt(formData.total_marks) : null,
        enable_proctoring: formData.enable_proctoring !== false,
        enable_ai_proctoring: formData.enable_proctoring !== false && formData.enable_ai_proctoring !== false,
        strict_mode: formData.strict_mode !== false
      };

      if (visibilityMode === 'scheduled') {
        updatedExam.start_datetime = formData.start_datetime ? new Date(formData.start_datetime).toISOString() : null;
        updatedExam.end_datetime = formData.end_datetime ? new Date(formData.end_datetime).toISOString() : null;
      } else {
        updatedExam.start_datetime = null;
        updatedExam.end_datetime = null;
      }

      const res = await apiClient(`/api/admin/exams/${encodeURIComponent(examId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedExam)
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Failed to save exam details.');

      setSuccess('Exam blueprint updated successfully! All changes are now live.');
      
      // Auto-navigate back after a short delay
      setTimeout(() => {
        navigate('/admin/exams');
      }, 1500);

    } catch (err) {
      console.error("Update error:", err);
      setError(err.message || 'Failed to save exam details.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-black text-white flex items-center justify-center p-8">
        <div className="flex items-center gap-3 text-sm font-semibold text-slate-300">
          <div className="w-5 h-5 rounded-full border-2 border-white/20 border-t-emerald-400 animate-spin" />
          Loading Exam Details...
        </div>
      </div>
    );
  }

  return (
    <div data-aegis-screen="" className="min-h-screen bg-black text-white font-sans pb-14 relative overflow-x-hidden">
      <div className="aegis-ambient-glow" />
      <div className="relative z-10 border-b border-white/[0.08] bg-black/40 px-4 sm:px-8 py-6 mb-8">
        <div className="max-w-4xl mx-auto">
          <Link to="/admin/exams" className="text-slate-400 hover:text-white text-xs font-semibold mb-2 inline-block transition-colors">&larr; Back to Roster</Link>
          <span className="aegis-kicker mb-2">Assessment / configuration record</span>
          <h1 data-aegis-title="" className="text-3xl sm:text-4xl font-bold text-white tracking-tight">Edit Exam Configuration</h1>
          <p className="text-sm text-slate-400 mt-1">Modify test timings, details, active state, and scheduled window bounds.</p>
        </div>
      </div>

      <div className="relative z-10 max-w-4xl mx-auto px-4">
        <div className="bg-[#090D16]/65 rounded-none border-y border-white/[0.12] overflow-hidden">
          <div className="bg-[#0d1420] border-b border-white/[0.12] text-white px-5 sm:px-8 py-4 flex flex-wrap justify-between items-center gap-3">
            <div>
              <span className="aegis-kicker">Configuration / existing blueprint</span>
              <h2 className="text-sm font-semibold mt-1">Modify settings</h2>
            </div>
            <span className={`px-3 py-1 rounded-full text-[11px] uppercase font-semibold border ${
              formData.status === 'published'
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
            }`}>
              Current Status: {formData.status}
            </span>
          </div>

          <form onSubmit={handleSubmit} className="p-5 sm:p-8 space-y-7">
            {error && <div className="bg-red-500/10 text-red-300 p-3.5 rounded-xl font-medium border border-red-500/30 text-sm">{error}</div>}
            {success && <div className="bg-emerald-500/10 text-emerald-300 p-3.5 rounded-xl font-medium border border-emerald-500/30 text-sm">{success}</div>}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">
              <div className="md:col-span-2 border-b border-white/[0.12] pb-3">
                <span className="aegis-kicker">01 / Identity and syllabus</span>
                <p className="text-xs text-slate-400 mt-1">Update the candidate-facing title, syllabus, subject, and duration.</p>
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">Exam Title *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g., JEE Advanced Mock Test 1"
                  value={formData.title}
                  onChange={e => setFormData({ ...formData, title: e.target.value })}
                  className="w-full min-h-[44px] px-4 py-2.5 bg-black border border-white/[0.12] rounded-xl focus:border-emerald-400/60 outline-none text-white placeholder-slate-500 text-sm"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">Description / Syllabus Instructions</label>
                <textarea
                  rows="3"
                  placeholder="Brief instructions or syllabus covered..."
                  value={formData.description}
                  onChange={e => setFormData({ ...formData, description: e.target.value })}
                  className="w-full px-4 py-3 bg-black border border-white/[0.12] rounded-xl focus:border-emerald-400/60 outline-none text-white placeholder-slate-500 text-sm"
                ></textarea>
              </div>

              <div className="md:col-span-2 border-b border-white/[0.12] pb-3 mt-2">
                <span className="aegis-kicker">02 / Delivery and scoring</span>
                <p className="text-xs text-slate-400 mt-1">Changes apply to the exam configuration when saved.</p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">Primary Subject *</label>
                <select
                  value={formData.subject}
                  onChange={e => setFormData({ ...formData, subject: e.target.value })}
                  className="w-full min-h-[44px] px-4 py-2.5 bg-black border border-white/[0.12] rounded-xl focus:border-emerald-400/60 outline-none text-white text-sm"
                >
                  <option value="Physics">Physics</option>
                  <option value="Chemistry">Chemistry</option>
                  <option value="Mathematics">Mathematics</option>
                  <option value="Full Syllabus (PCM)">Full Syllabus (PCM)</option>
                  <option value="General Aptitude">General Aptitude</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">Duration (Minutes) *</label>
                <input
                  type="number"
                  required
                  min="1"
                  value={formData.duration_minutes}
                  onChange={e => setFormData({ ...formData, duration_minutes: e.target.value })}
                  className="w-full min-h-[44px] px-4 py-2.5 bg-black border border-white/[0.12] rounded-xl focus:border-emerald-400/60 outline-none text-white font-mono text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">Target Total Marks (Optional)</label>
                <input
                  type="number"
                  min="1"
                  placeholder="e.g. 300"
                  value={formData.total_marks}
                  onChange={e => setFormData({ ...formData, total_marks: e.target.value })}
                  className="w-full min-h-[44px] px-4 py-2.5 bg-black border border-white/[0.12] rounded-xl focus:border-emerald-400/60 outline-none text-white font-mono placeholder-slate-500 text-sm"
                />
                <span className="text-[11px] text-slate-400 block mt-1.5">If blank, total marks will sum dynamically from question points.</span>
              </div>

              {/* Status / Activation controls */}
              <div className="p-5 bg-amber-500/[0.04] border-y border-amber-500/25 md:col-span-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-amber-300 border-b border-amber-500/20 pb-2 mb-3">
                  03 / Exam activation control
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">Activation Status *</label>
                  <select
                    value={formData.status}
                    onChange={e => setFormData({ ...formData, status: e.target.value })}
                    className="w-full max-w-sm min-h-[44px] px-4 py-2.5 bg-black border border-white/[0.12] rounded-xl focus:border-emerald-400/60 outline-none text-white font-semibold text-sm"
                  >
                    <option value="draft">DEACTIVATED / DRAFT (Hidden from Students)</option>
                    <option value="published">ACTIVATED / PUBLISHED (Visible to Students)</option>
                  </select>
                  <p className="text-xs text-slate-400 mt-2">
                    Switching to deactivated/draft immediately removes this exam from student dashboards.
                  </p>
                </div>
              </div>

              <div className="p-5 bg-black/25 border-y border-white/[0.12] md:col-span-2 grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-3 text-xs font-semibold uppercase tracking-wider text-slate-300 border-b border-white/[0.08] pb-2">
                  Global Default Marking Scheme (Overridable per question)
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">Positive Marks (+)</label>
                  <input type="number" required min="1" value={formData.correct_marks} onChange={e => setFormData({ ...formData, correct_marks: e.target.value })} className="w-full min-h-[44px] px-3.5 py-2 bg-[#090D16] border border-white/[0.12] rounded-xl text-white font-mono text-sm outline-none focus:border-emerald-400/60" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">Negative Marks (-)</label>
                  <input type="number" required min="0" value={formData.negative_marks} onChange={e => setFormData({ ...formData, negative_marks: e.target.value })} className="w-full min-h-[44px] px-3.5 py-2 bg-[#090D16] border border-white/[0.12] rounded-xl text-white font-mono text-sm outline-none focus:border-emerald-400/60" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">Passing %</label>
                  <input type="number" required min="0" max="100" value={formData.passing_percentage} onChange={e => setFormData({ ...formData, passing_percentage: e.target.value })} className="w-full min-h-[44px] px-3.5 py-2 bg-[#090D16] border border-white/[0.12] rounded-xl text-white font-mono text-sm outline-none focus:border-emerald-400/60" />
                </div>
              </div>

              {/* VISIBILITY & ACCESS MODE */}
              <div className="p-5 bg-black/25 border-y border-white/[0.12] md:col-span-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-300 border-b border-white/[0.08] pb-2 mb-4">
                  04 / Availability &amp; visibility rules
                </div>

                <div className="flex flex-wrap gap-6 mb-5">
                  <label className="flex items-center space-x-2.5 cursor-pointer min-h-[36px]">
                    <input
                      type="radio"
                      name="visibilityMode"
                      value="lifetime"
                      checked={visibilityMode === 'lifetime'}
                      onChange={() => setVisibilityMode('lifetime')}
                      className="w-4 h-4 accent-emerald-400"
                    />
                    <span className="font-semibold text-white text-sm">Lifetime (One-Time Attempt)</span>
                  </label>
                  <label className="flex items-center space-x-2.5 cursor-pointer min-h-[36px]">
                    <input
                      type="radio"
                      name="visibilityMode"
                      value="scheduled"
                      checked={visibilityMode === 'scheduled'}
                      onChange={() => setVisibilityMode('scheduled')}
                      className="w-4 h-4 accent-emerald-400"
                    />
                    <span className="font-semibold text-white text-sm">Scheduled Window</span>
                  </label>
                </div>

                {visibilityMode === 'lifetime' ? (
                  <div className="bg-[#090D16] p-4 border border-white/[0.08] rounded-xl text-sm text-slate-300 leading-relaxed">
                    <span className="text-emerald-400 font-semibold">Lifetime Mode Active:</span> This exam remains visible on the student's dashboard until completed, after which it moves to lifetime history.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-[#090D16] p-4 border border-white/[0.08] rounded-xl">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">Start Date & Time *</label>
                      <input
                        type="datetime-local"
                        required={visibilityMode === 'scheduled'}
                        value={formData.start_datetime}
                        onChange={e => setFormData({ ...formData, start_datetime: e.target.value })}
                        className="w-full min-h-[44px] px-3.5 py-2 bg-black border border-white/[0.12] rounded-xl text-white text-sm outline-none focus:border-emerald-400/60"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">End Date & Time *</label>
                      <input
                        type="datetime-local"
                        required={visibilityMode === 'scheduled'}
                        value={formData.end_datetime}
                        onChange={e => setFormData({ ...formData, end_datetime: e.target.value })}
                        className="w-full min-h-[44px] px-3.5 py-2 bg-black border border-white/[0.12] rounded-xl text-white text-sm outline-none focus:border-emerald-400/60"
                      />
                    </div>
                    <div className="md:col-span-2 text-xs text-slate-400">
                      Exams are strictly single-attempt. If the student does not attempt the exam within this window, it will expire.
                    </div>
                  </div>
                )}
              </div>

              {/* PROCTORING & STRICT MODE SWITCHBOARD */}
              <div className="md:col-span-2 border-b border-white/[0.12] pb-3 mt-2">
                <span className="aegis-kicker">05 / Exam integrity controls</span>
                <p className="text-xs text-slate-400 mt-1">Review the camera, AI, and browser enforcement settings for this assessment.</p>
              </div>
              <div className="p-5 bg-emerald-500/[0.035] border-y border-emerald-500/25 md:col-span-2 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-white">
                      Live Camera &amp; Biometric Proctoring
                    </div>
                    <div className="text-xs text-slate-400 mt-1">
                      When enabled, candidates complete face capture, camera/mic/screen verification, and LiveKit invigilator streaming.
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={formData.enable_proctoring !== false}
                      onChange={e => setFormData({
                        ...formData,
                        enable_proctoring: e.target.checked,
                        enable_ai_proctoring: e.target.checked
                      })}
                      className="sr-only peer"
                    />
                    <div className="w-12 h-6 bg-[#090D16] border border-white/15 aegis-toggle-3d peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-6 after:content-[''] after:absolute after:top-[3px] after:left-[3px] after:bg-gradient-to-b after:from-white after:to-slate-300 after:rounded-full after:h-[18px] after:w-[18px] after:transition-all after:shadow-[0_2px_6px_rgba(0,0,0,0.7),inset_0_1px_1px_#ffffff] peer-checked:bg-gradient-to-r peer-checked:from-cyan-500 peer-checked:to-emerald-500 peer-checked:border-emerald-300/60 peer-checked:shadow-[0_0_18px_rgba(16,185,129,0.4)]"></div>
                  </label>
                </div>

                <div className="flex items-center justify-between gap-4 pt-3 border-t border-white/[0.08]">
                  <div>
                    <div className="text-sm font-semibold text-white">
                      AI Vision &amp; Acoustic Engine
                    </div>
                    <div className="text-xs text-slate-400 mt-1">
                      Analyzes camera frames and speech heuristics alongside live streaming.
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={formData.enable_proctoring !== false && formData.enable_ai_proctoring !== false}
                      onChange={e => setFormData({
                        ...formData,
                        enable_proctoring: e.target.checked ? true : formData.enable_proctoring,
                        enable_ai_proctoring: e.target.checked
                      })}
                      className="sr-only peer"
                    />
                    <div className="w-12 h-6 bg-[#090D16] border border-white/15 aegis-toggle-3d peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-6 after:content-[''] after:absolute after:top-[3px] after:left-[3px] after:bg-gradient-to-b after:from-white after:to-slate-300 after:rounded-full after:h-[18px] after:w-[18px] after:transition-all after:shadow-[0_2px_6px_rgba(0,0,0,0.7),inset_0_1px_1px_#ffffff] peer-checked:bg-gradient-to-r peer-checked:from-cyan-500 peer-checked:to-emerald-500 peer-checked:border-emerald-300/60 peer-checked:shadow-[0_0_18px_rgba(16,185,129,0.4)]"></div>
                  </label>
                </div>

                <div className="flex items-center justify-between gap-4 pt-3 border-t border-white/[0.08]">
                  <div>
                    <div className="text-sm font-semibold text-white">
                      Strict Fullscreen &amp; Tab Shield
                    </div>
                    <div className="text-xs text-slate-400 mt-1">
                      Enforces fullscreen lock, tab-switch UFM tracking, and blocks developer/clipboard shortcuts.
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={formData.strict_mode !== false}
                      onChange={e => setFormData({ ...formData, strict_mode: e.target.checked })}
                      className="sr-only peer"
                    />
                    <div className="w-12 h-6 bg-[#090D16] border border-white/15 aegis-toggle-3d peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-6 after:content-[''] after:absolute after:top-[3px] after:left-[3px] after:bg-gradient-to-b after:from-white after:to-slate-300 after:rounded-full after:h-[18px] after:w-[18px] after:transition-all after:shadow-[0_2px_6px_rgba(0,0,0,0.7),inset_0_1px_1px_#ffffff] peer-checked:bg-gradient-to-r peer-checked:from-amber-500 peer-checked:to-orange-500 peer-checked:border-amber-300/60"></div>
                  </label>
                </div>
              </div>
            </div>

            <div className="sticky bottom-0 -mx-5 sm:-mx-8 px-5 sm:px-8 py-4 bg-[#080d15]/95 backdrop-blur border-t border-white/[0.14] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-500">Verify published availability and policy controls before saving.</p>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[46px] bg-white hover:bg-neutral-200 text-black px-7 py-3 rounded-md font-semibold text-xs transition-colors disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Saving Configuration...' : 'Save Configuration Changes'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default EditExam;
