import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { getAuthToken, generateDynamicCsrf } from '../../lib/authToken';

const ManageStudents = () => {
  const navigate = useNavigate();
  const fileInputRef = useRef(null);

  const [loading, setLoading] = useState(true);
  const [students, setStudents] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  
  // Modal & Form State
  const [showAddModal, setShowAddModal] = useState(false);
  const [saving, setSaving] = useState(false);
  
  const [formData, setFormData] = useState({
    full_name: '',
    email: '',
    date_of_birth: '',
    phone: '',
    category: 'General'
  });
  
  // Image Upload State
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState('');

  // 2FA Step-up Administrative authorization state
  const [showStepUpModal, setShowStepUpModal] = useState(false);
  const [stepUpSecret, setStepUpSecret] = useState('');
  const [stepUpOtp, setStepUpOtp] = useState('');
  const [studentToDelete, setStudentToDelete] = useState(null);

  // Fetch Students
  useEffect(() => {
    fetchStudents();
  }, [navigate]);

  const fetchStudents = async () => {
    try {
      const role = sessionStorage.getItem('role');
      if (role !== 'super_admin' && role !== 'admin') {
        navigate('/');
        return;
      }
      
      const token = await getAuthToken();
      const loginLogId = sessionStorage.getItem('loginLogId') || '';
      const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));

      const response = await fetch(`${apiBaseUrl}/api/admin/students`, {
        headers: {
          'Authorization': `Bearer ${token}`,
          'X-Session-ID': loginLogId
        }
      });
      if (!response.ok) {
        throw new Error('Failed to fetch candidates roster');
      }
      const data = await response.json();
      setStudents(data || []);
    } catch (err) {
      console.error("Error fetching students:", err);
    } finally {
      setLoading(false);
    }
  };

  // Image Upload Logic
  const handleImageChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      if (file.size > 2 * 1024 * 1024) {
        toast.error("Image size must be less than 2MB.");
        return;
      }
      setImageFile(file);
      const reader = new FileReader();
      reader.onloadend = () => {
        setImagePreview(reader.result);
      };
      reader.readAsDataURL(file);
    }
  };

  const uploadImageToCloudinary = async (base64Image) => {
    try {
      const token = await getAuthToken();
      const loginLogId = sessionStorage.getItem('loginLogId') || '';

      const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));
      const response = await fetch(`${apiBaseUrl}/api/upload-image`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-Session-ID': loginLogId
        },
        body: JSON.stringify({ image: base64Image })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      return data.secure_url || data.url;
    } catch (err) {
      console.error("Cloudinary upload failed:", err);
      throw err;
    }
  };

  // Student Creation Logic
  const generateApplicationId = () => {
    if (students.length === 0) return 'HRTA001';
    
    // Find the highest number in existing application IDs
    let maxId = 0;
    students.forEach(s => {
      if (s.application_id && s.application_id.startsWith('HRTA')) {
        const numPart = parseInt(s.application_id.replace('HRTA', ''), 10);
        if (!isNaN(numPart) && numPart > maxId) {
          maxId = numPart;
        }
      }
    });
    
    return `HRTA${(maxId + 1).toString().padStart(3, '0')}`;
  };

  const handleAddStudent = async (e) => {
    e.preventDefault();
    setSaving(true);
    
    try {
      // 1. Upload Photo if selected
      let photoUrl = null;
      if (imagePreview) {
        photoUrl = await uploadImageToCloudinary(imagePreview);
      }

      // 2. Generate Application ID
      const newAppId = generateApplicationId();

      // 3. Build Payload DYNAMICALLY to avoid schema cache errors
      const newStudent = {
        application_id: newAppId,
        full_name: formData.full_name,
        email: formData.email,
        date_of_birth: formData.date_of_birth,
        phone: formData.phone,
        category: formData.category,
        status: 'active'
      };

      // ONLY append photo_url if we actually have an image!
      if (photoUrl) {
        newStudent.photo_url = photoUrl;
      }

      // 4. Save to Backend Proxy
      const token = await getAuthToken();
      const loginLogId = sessionStorage.getItem('loginLogId') || '';
      const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));

      const response = await fetch(`${apiBaseUrl}/api/admin/students`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-Session-ID': loginLogId
        },
        body: JSON.stringify(newStudent)
      });
      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || 'Failed to register candidate.');
      }
      const savedStudent = await response.json();

      // Update UI
      setStudents([savedStudent, ...students]);
      setShowAddModal(false);
      resetForm();
      toast.success(`Student registered successfully! App ID: ${newAppId}`);

    } catch (err) {
      console.error("Add student error:", err);
      toast.error(err.message || "Failed to add student. Ensure email is unique.");
    } finally {
      setSaving(false);
    }
  };

  const resetForm = () => {
    setFormData({ full_name: '', email: '', date_of_birth: '', phone: '', category: 'General' });
    setImageFile(null);
    setImagePreview('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Actions
  const toggleStudentStatus = async (id, currentStatus) => {
    const newStatus = currentStatus === 'active' ? 'disabled' : 'active';
    try {
      const token = await getAuthToken();
      const loginLogId = sessionStorage.getItem('loginLogId') || '';
      const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));

      const response = await fetch(`${apiBaseUrl}/api/admin/students/${id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-Session-ID': loginLogId
        },
        body: JSON.stringify({ status: newStatus })
      });
      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || 'Failed to update status.');
      }
      setStudents(students.map(s => s.id === id ? { ...s, status: newStatus } : s));
      toast.success(`Candidate login ${newStatus === 'active' ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      toast.error(err.message || "Failed to update status.");
    }
  };

  const deleteStudent = (id, name) => {
    setStudentToDelete({ id, name });
    setShowStepUpModal(true);
  };

  const handleConfirmDelete = async (e) => {
    e.preventDefault();
    if (!studentToDelete) return;

    try {
      const token = await getAuthToken();
      const loginLogId = sessionStorage.getItem('loginLogId') || '';
      const dynamicCsrf = await generateDynamicCsrf(token || 'admin_students');
      const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));

      const response = await fetch(`${apiBaseUrl}/api/admin/students/${studentToDelete.id}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: {
          'Authorization': `Bearer ${token}`,
          'X-Session-ID': loginLogId,
          'X-HRTA-CSRF': '1',
          'X-CSRF-Token': dynamicCsrf,
          'x-stepup-secret': stepUpSecret,
          'x-stepup-otp': stepUpOtp
        }
      });

      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || 'Failed to delete student.');
      }

      setStudents(students.filter(s => s.id !== studentToDelete.id));
      setShowStepUpModal(false);
      setStudentToDelete(null);
      setStepUpSecret('');
      setStepUpOtp('');
      toast.success("Candidate deleted successfully!");
    } catch (err) {
      toast.error(err.message || "Failed to delete student.");
    }
  };

  // Filtering
  const filteredStudents = students.filter(s => 
    s.full_name.toLowerCase().includes(searchTerm.toLowerCase()) || 
    s.application_id.toLowerCase().includes(searchTerm.toLowerCase()) ||
    s.email.toLowerCase().includes(searchTerm.toLowerCase())
  );

  if (loading) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-black text-white flex items-center justify-center p-8">
        <div className="flex items-center gap-3 text-sm font-semibold text-slate-300">
          <div className="w-5 h-5 rounded-full border-2 border-white/20 border-t-emerald-400 animate-spin" />
          Loading Candidate Database...
        </div>
      </div>
    );
  }

  return (
    <div data-aegis-screen="" className="min-h-screen bg-black text-white font-sans pb-14 relative overflow-x-hidden">
      <div className="aegis-ambient-glow" />

      {/* Header */}
      <div className="relative z-10 border-b border-white/[0.08] bg-black/40 px-4 sm:px-8 py-6 mb-8">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div>
            <Link to="/admin/dashboard" className="text-slate-400 hover:text-white text-xs font-semibold mb-2 inline-block transition-colors">&larr; Back to Dashboard</Link>
            <span className="aegis-kicker mb-2">Institutional operations / people</span>
            <h1 data-aegis-title="" className="text-3xl sm:text-4xl font-bold text-white tracking-tight">Candidate Database</h1>
            <p className="text-sm text-slate-400 mt-1">Manage registered students, profile photos, and portal access.</p>
          </div>
          <button
            onClick={() => setShowAddModal(true)}
            className="min-h-[44px] bg-white hover:bg-neutral-200 text-black px-6 py-2.5 rounded-full font-semibold transition-colors text-xs cursor-pointer"
          >
            + Register New Student
          </button>
        </div>
      </div>

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">

        <section className="mb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/[0.1] pb-4">
          <div>
            <span className="aegis-kicker">Directory / candidate accounts</span>
            <h2 className="text-lg font-semibold text-white mt-1">Candidate records</h2>
            <p className="text-xs text-slate-400 mt-1">Search account identifiers and review access state from one roster.</p>
          </div>
          <span className="text-xs font-mono text-slate-400 tabular-nums">
            {filteredStudents.length} <span className="text-slate-500">of {students.length} records</span>
          </span>
        </section>

        {/* Search controls */}
        <div className="mb-6 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto] gap-3 items-end border-b border-white/[0.08] pb-5">
          <label className="block w-full md:max-w-xl">
            <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500 mb-1.5">Find candidate</span>
            <input
              type="search"
              placeholder="Name, application ID, or email"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full min-h-[46px] px-4 py-2 bg-[#0a1019] border border-white/[0.14] rounded-md text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-300/70"
            />
          </label>
          <p className="text-xs text-slate-500 pb-1">Login controls and deletion are available on each record.</p>
        </div>

        {/* Data Table */}
        <section aria-label="Candidate records table" className="border-y border-white/[0.14] bg-[#080d15]/40 overflow-hidden">
          <div className="px-4 sm:px-5 py-3 flex items-center justify-between border-b border-white/[0.1]">
            <h3 className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-300">Directory</h3>
            <span className="text-[10px] text-slate-500">{filteredStudents.length} visible</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-left">
              <caption className="sr-only">Registered candidates, contact information, account status, and available access actions</caption>
            <thead className="sticky top-0 z-10 bg-[#080d15] border-b border-white/[0.12]">
                <tr>
                  <th className="px-6 py-3.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Profile</th>
                  <th className="px-6 py-3.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">App ID &amp; Name</th>
                  <th className="px-6 py-3.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Contact Details</th>
                  <th className="px-6 py-3.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">DOB &amp; Category</th>
                  <th className="px-6 py-3.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Status</th>
                  <th className="px-6 py-3.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredStudents.length === 0 ? (
                  <tr>
                    <td colSpan="6" className="px-6 py-12 text-center text-slate-400 text-sm">
                      No candidates found matching your search.
                    </td>
                  </tr>
                ) : (
                  filteredStudents.map((student) => (
                    <tr key={student.id} className="hover:bg-white/[0.03] transition-colors">
                      <td className="px-6 py-4 whitespace-nowrap">
                        {student.photo_url ? (
                          <img src={student.photo_url} alt="Profile" className="h-11 w-11 rounded-xl object-cover border border-white/15" />
                        ) : (
                          <div className="h-11 w-11 rounded-xl bg-black border border-white/10 flex items-center justify-center text-slate-500 font-semibold text-[11px]">
                            No Pic
                          </div>
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="text-xs font-mono font-bold text-emerald-400">{student.application_id}</div>
                        <div className="text-sm font-semibold text-white mt-0.5">{student.full_name}</div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="text-sm text-slate-200">{student.email}</div>
                        <div className="text-xs text-slate-400 font-mono mt-0.5">{student.phone || '—'}</div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="text-xs font-mono text-slate-300">{student.date_of_birth}</div>
                        <span className="mt-1 px-2.5 py-0.5 inline-flex text-[11px] font-medium rounded-full bg-white/[0.06] border border-white/10 text-slate-300">
                          {student.category}
                        </span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className={`px-3 py-1 inline-flex text-[11px] font-semibold rounded-full border ${
                          student.status === 'active'
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                            : 'bg-red-500/15 text-red-300 border-red-500/30'
                        }`}>
                          {student.status.toUpperCase()}
                        </span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            onClick={() => toggleStudentStatus(student.id, student.status)}
                            className={`min-h-[36px] px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer transition-colors ${
                              student.status === 'active'
                                ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/30'
                                : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/30'
                            }`}
                          >
                            {student.status === 'active' ? 'Disable Login' : 'Enable Login'}
                          </button>
                          <button
                            onClick={() => deleteStudent(student.id, student.full_name)}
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

      {/* ADD STUDENT MODAL */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="bg-[#080d15] border-y border-white/[0.16] shadow-2xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="bg-[#0d1420] border-b border-white/[0.12] text-white px-5 sm:px-7 py-5 flex justify-between items-center">
              <div>
                <span className="aegis-kicker">Directory / new record</span>
                <h2 className="font-semibold text-lg mt-1">Register New Candidate</h2>
              </div>
              <button onClick={() => { setShowAddModal(false); resetForm(); }} className="text-slate-400 hover:text-white text-xl font-bold p-1 cursor-pointer">&times;</button>
            </div>

            <div className="p-5 sm:p-7 overflow-y-auto flex-1">
              <form id="add-student-form" onSubmit={handleAddStudent} className="space-y-5">

                <div className="border-b border-white/[0.12] pb-3">
                  <span className="aegis-kicker">01 / Candidate identity</span>
                  <p className="text-xs text-slate-400 mt-1">Enter the candidate profile and contact details used by the portal.</p>
                </div>

                {/* Photo Upload Section */}
                <div className="border-y border-white/[0.12] p-4 bg-black/25 flex flex-col sm:flex-row gap-4 items-center">
                  <div className="flex-1 w-full">
                    <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">Candidate Photo (Optional)</label>
                    <input
                      type="file"
                      accept="image/*"
                      ref={fileInputRef}
                      onChange={handleImageChange}
                      className="text-xs w-full text-slate-400 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border file:border-white/15 file:text-xs file:font-semibold file:bg-white/[0.06] file:text-white hover:file:bg-white/[0.12] file:cursor-pointer"
                    />
                  </div>
                  {imagePreview && (
                    <div className="h-20 w-20 rounded-xl border border-emerald-500/40 overflow-hidden shrink-0">
                      <img src={imagePreview} alt="Preview" className="h-full w-full object-cover" />
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-5 gap-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">Full Name *</label>
                    <input
                      type="text"
                      required
                      value={formData.full_name}
                      onChange={e => setFormData({ ...formData, full_name: e.target.value })}
                      className="w-full min-h-[44px] px-4 py-2 bg-black border border-white/[0.12] rounded-xl text-sm text-white focus:border-emerald-400/60 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">Email Address *</label>
                    <input
                      type="email"
                      required
                      value={formData.email}
                      onChange={e => setFormData({ ...formData, email: e.target.value })}
                      className="w-full min-h-[44px] px-4 py-2 bg-black border border-white/[0.12] rounded-xl text-sm text-white focus:border-emerald-400/60 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">Date of Birth (Password) *</label>
                    <input
                      type="date"
                      required
                      value={formData.date_of_birth}
                      onChange={e => setFormData({ ...formData, date_of_birth: e.target.value })}
                      className="w-full min-h-[44px] px-4 py-2 bg-black border border-white/[0.12] rounded-xl text-sm text-white focus:border-emerald-400/60 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">Phone Number</label>
                    <input
                      type="tel"
                      value={formData.phone}
                      onChange={e => setFormData({ ...formData, phone: e.target.value })}
                      className="w-full min-h-[44px] px-4 py-2 bg-black border border-white/[0.12] rounded-xl text-sm text-white focus:border-emerald-400/60 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">Category</label>
                    <select
                      value={formData.category}
                      onChange={e => setFormData({ ...formData, category: e.target.value })}
                      className="w-full min-h-[44px] px-4 py-2 bg-black border border-white/[0.12] rounded-xl text-sm text-white focus:border-emerald-400/60 outline-none"
                    >
                      <option value="General">General</option>
                      <option value="OBC-NCL">OBC-NCL</option>
                      <option value="SC">SC</option>
                      <option value="ST">ST</option>
                      <option value="Gen-EWS">Gen-EWS</option>
                    </select>
                  </div>
                </div>
              </form>
            </div>

            <div className="sticky bottom-0 bg-[#080d15]/95 backdrop-blur px-5 sm:px-7 py-4 border-t border-white/[0.12] flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
              <button
                onClick={() => { setShowAddModal(false); resetForm(); }}
                className="min-h-[44px] px-6 py-2 bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-white rounded-full font-semibold text-xs cursor-pointer transition-colors"
              >
                Cancel
              </button>
              <button
                form="add-student-form"
                type="submit"
                disabled={saving}
                className="min-h-[44px] px-6 py-2 bg-white hover:bg-neutral-200 text-black rounded-full font-semibold text-xs cursor-pointer transition-colors disabled:opacity-50"
              >
                {saving ? 'Registering...' : 'Register Candidate'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STEP-UP 2FA AUTHORIZATION MODAL FOR DELETION */}
      {showStepUpModal && (
        <div className="fixed inset-0 bg-black/85 backdrop-blur-md z-[60] flex items-center justify-center p-4">
          <div className="bg-[#080d15] border-y border-red-500/35 max-w-md w-full overflow-hidden shadow-2xl">
            <div className="bg-red-950/20 px-5 py-4 flex justify-between items-center border-b border-red-500/20">
              <h2 className="font-bold text-white text-sm uppercase tracking-wider flex items-center gap-2">
                <span className="text-red-400">⚠️</span> Step-Up Authentication Required
              </h2>
              <button
                onClick={() => {
                  setShowStepUpModal(false);
                  setStudentToDelete(null);
                  setStepUpSecret('');
                  setStepUpOtp('');
                }}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-xl font-bold"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleConfirmDelete} className="p-6 space-y-4">
              <p className="text-xs text-slate-400 leading-relaxed">
                You are performing a sensitive operation: deleting candidate <strong className="text-white">{studentToDelete?.name}</strong>. This permanently removes their exams, results, and histories. Re-verify your administrator identity below.
              </p>

              <div>
                <label className="block text-[11px] text-slate-400 font-semibold uppercase tracking-wider mb-1.5">Super Admin Secret Key</label>
                <input
                  type="password"
                  required
                  placeholder="••••••••••••••••"
                  value={stepUpSecret}
                  onChange={e => setStepUpSecret(e.target.value)}
                  className="w-full min-h-[44px] bg-black border border-white/[0.12] rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-emerald-400/60 transition-colors font-mono"
                />
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 font-semibold uppercase tracking-wider mb-1.5">6-Digit Google Authenticator OTP</label>
                <input
                  type="text"
                  required
                  placeholder="000 000"
                  maxLength={6}
                  value={stepUpOtp}
                  onChange={e => setStepUpOtp(e.target.value.replace(/\D/g, ''))}
                  className="w-full min-h-[44px] bg-black border border-white/[0.12] rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-emerald-400/60 transition-colors font-mono tracking-widest text-center"
                />
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowStepUpModal(false);
                    setStudentToDelete(null);
                    setStepUpSecret('');
                    setStepUpOtp('');
                  }}
                  className="flex-1 min-h-[44px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-white py-2.5 rounded-full font-semibold text-xs transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[44px] bg-red-600 hover:bg-red-500 text-white py-2.5 rounded-full font-semibold text-xs transition-colors cursor-pointer"
                >
                  Confirm Delete
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};

export default ManageStudents;
