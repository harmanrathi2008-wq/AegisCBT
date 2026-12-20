import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { 
  Target, ChevronDown, Bell, Moon, Sun, HelpCircle, Shield, Sparkles, 
  BookOpen, FileText, CheckCircle2, Award, Flame, Calendar, Clock, 
  ArrowRight, Play, Brain, BarChart3, Users, Smartphone, Headphones, 
  Lock, Unlock, Key, RefreshCw, X, ChevronRight, AlertCircle, Compass,
  Layers, CheckSquare, MessageSquare, StickyNote, Activity, Eye, Zap, Command,
  CreditCard, Receipt, Printer
} from 'lucide-react';
import { 
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip 
} from 'recharts';
import { apiClient, SUPPORT_EMAIL } from '../../lib/api';
import { toast } from 'sonner';
import CommandPalette from '../../components/CommandPalette';
import BatchCheckoutModal from '../../components/student/BatchCheckoutModal';
import { formatMinorCurrency, printPaymentReceipt } from '../../lib/printableDocument';

export default function StudentDashboard() {
  const navigate = useNavigate();

  // Authentication & Profile State
  const [student, setStudent] = useState(() => {
    try {
      const cached = sessionStorage.getItem('student');
      return cached ? JSON.parse(cached) : null;
    } catch (_) {
      return null;
    }
  });

  // Batch Enrollment State
  const [enrolledBatches, setEnrolledBatches] = useState([]);
  const [publicBatches, setPublicBatches] = useState([]);
  const [activeBatchId, setActiveBatchId] = useState(null);
  const [batchDropdownOpen, setBatchDropdownOpen] = useState(false);

  // Active Workspace Data State
  const [workspace, setWorkspace] = useState(null);
  const [loading, setLoading] = useState(true);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);

  // Passcode Enrollment Modal & Input State
  const [passcodeInput, setPasscodeInput] = useState('');
  const [enrolling, setEnrolling] = useState(false);
  const [passcodeError, setPasscodeError] = useState('');
  const [enrollSuccessMsg, setEnrollSuccessMsg] = useState('');
  const [selectedCatalogBatch, setSelectedCatalogBatch] = useState(null);
  const [showCatalogModal, setShowCatalogModal] = useState(false);
  const [paymentOrders, setPaymentOrders] = useState([]);
  const [receiptsModalOpen, setReceiptsModalOpen] = useState(false);
  const [reconcilingOrderId, setReconcilingOrderId] = useState(null);

  // Active Sidebar Item
  const [activeTab, setActiveTab] = useState('workspace');
  const [supportModalOpen, setSupportModalOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);

  // Live IST Clock
  const [currentTime, setCurrentTime] = useState(() => 
    new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }));
    }, 10000);
    return () => clearInterval(timer);
  }, []);

  // 1. Initial Load: Profile, Enrolled Batches, and Public Catalog
  useEffect(() => {
    loadInitialData();
  }, []);

  const loadPaymentOrders = async () => {
    try {
      const res = await apiClient('/api/payments/my-orders');
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        setPaymentOrders(Array.isArray(data.orders) ? data.orders : []);
      }
    } catch (_) {}
  };

  const loadInitialData = async () => {
    try {
      setLoading(true);
      const [profileRes, enrolledRes, publicRes, ordersRes] = await Promise.allSettled([
        apiClient('/api/student/profile').then(r => r.ok ? r.json() : null),
        apiClient('/api/student/batches').then(r => r.ok ? r.json() : null),
        apiClient('/api/batches').then(r => r.ok ? r.json() : null),
        apiClient('/api/payments/my-orders').then(r => r.ok ? r.json() : null)
      ]);

      if (profileRes.status === 'fulfilled' && profileRes.value) {
        const p = profileRes.value.student || profileRes.value.profile || profileRes.value;
        if (p) {
          setStudent(p);
          sessionStorage.setItem('student', JSON.stringify(p));
        }
      }

      let batchesList = [];
      if (enrolledRes.status === 'fulfilled' && enrolledRes.value?.batches) {
        batchesList = enrolledRes.value.batches || [];
        setEnrolledBatches(batchesList);
      }

      if (publicRes.status === 'fulfilled' && publicRes.value?.batches) {
        setPublicBatches(publicRes.value.batches || []);
      }

      if (ordersRes.status === 'fulfilled' && Array.isArray(ordersRes.value?.orders)) {
        const loadedOrders = ordersRes.value.orders;
        setPaymentOrders(loadedOrders);
        // Auto-reconcile Stripe/Cashfree redirect return matching exact query param order/session ID
        if (typeof window !== 'undefined') {
          const params = new URLSearchParams(window.location.search);
          const returnedSessionId = params.get('session_id');
          const returnedOrderId = params.get('payment_order_id');
          if (returnedSessionId || returnedOrderId) {
            const matchedPending = loadedOrders.find(
              (o) =>
                (o.status === 'pending' || o.status === 'created') &&
                ((returnedOrderId && (o.id === returnedOrderId || o.gateway_order_id === returnedOrderId)) ||
                  (returnedSessionId && o.gateway_order_id === returnedSessionId))
            ) || loadedOrders.find((o) => o.status === 'pending' || o.status === 'created');
            if (matchedPending) {
              apiClient(`/api/payments/orders/${matchedPending.id}/reconcile`, {
                method: 'POST',
                body: JSON.stringify({})
              }).then(async (r) => {
                const recData = await r.json().catch(() => ({}));
                if (r.ok && recData.reconciledStatus === 'verified') {
                  toast.success('Payment confirmed! Your batch access is now active.');
                  loadInitialData();
                }
              }).catch(() => {});
            }
          }
        }
      }

      // If student has enrolled batches, pick the active one
      if (batchesList.length > 0) {
        const savedId = localStorage.getItem('hrta_active_batch_id');
        const found = batchesList.find(b => b.id === savedId) || batchesList[0];
        setActiveBatchId(found.id);
        await loadBatchWorkspace(found.id);
      } else {
        setActiveBatchId(null);
        setWorkspace(null);
      }
    } catch (err) {
      console.warn('[Dashboard] Load initial data warning:', err.message);
    } finally {
      setLoading(false);
    }
  };

  // 2. Load Single Unified Batch Workspace Data
  const loadBatchWorkspace = async (batchId) => {
    if (!batchId) return;
    try {
      setWorkspaceLoading(true);
      const res = await apiClient(`/api/student/batches/${batchId}/workspace`);
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.workspace) {
          setWorkspace(data.workspace);
          localStorage.setItem('hrta_active_batch_id', batchId);
        }
      } else if (res.status === 403) {
        // Not enrolled or locked
        setWorkspace(null);
      }
    } catch (err) {
      console.error('[Dashboard] Error loading batch workspace:', err);
    } finally {
      setWorkspaceLoading(false);
    }
  };

  // Switch Active Batch
  const handleSelectBatch = (batchId) => {
    setActiveBatchId(batchId);
    setBatchDropdownOpen(false);
    loadBatchWorkspace(batchId);
  };

  const handleCheckoutCompleted = async (unlockedBatchId) => {
    await loadInitialData();
    if (unlockedBatchId) {
      setActiveBatchId(unlockedBatchId);
      await loadBatchWorkspace(unlockedBatchId);
    }
  };

  const handleReconcileOrderFromList = async (orderId) => {
    try {
      setReconcilingOrderId(orderId);
      const res = await apiClient(`/api/payments/orders/${orderId}/reconcile`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.reconciledStatus === 'verified') {
        toast.success('Payment verified and batch enrollment activated!');
        await loadInitialData();
      } else {
        toast.info(data.message || data.error || 'Payment still awaiting gateway capture.');
      }
    } catch (err) {
      toast.error(err.message || 'Reconciliation error');
    } finally {
      setReconcilingOrderId(null);
    }
  };

  // Handle Passcode Submission (Ultra-Secure Server Verification)
  const handleEnrollWithPasscode = async (e, customCode = null, targetBatchId = null) => {
    if (e && e.preventDefault) e.preventDefault();
    const code = (customCode || passcodeInput || '').trim();
    if (!code) {
      setPasscodeError('Please enter a valid batch join passcode.');
      return;
    }

    try {
      setEnrolling(true);
      setPasscodeError('');
      setEnrollSuccessMsg('');

      const res = await apiClient('/api/batches/by-code/enroll', {
        method: 'POST',
        body: JSON.stringify({ join_code: code })
      });
      const data = await res.json();

      if (res.ok && data.success) {
        setEnrollSuccessMsg(`🎉 Successfully enrolled in ${data.batchTitle || 'Batch'}! Unlocking workspace...`);
        setPasscodeInput('');
        setSelectedCatalogBatch(null);

        // Reload batches and select newly enrolled batch
        const enrolledRes = await apiClient('/api/student/batches');
        if (enrolledRes.ok) {
          const eJson = await enrolledRes.json();
          const updated = eJson.batches || [];
          setEnrolledBatches(updated);
          const target = data.batchId ? updated.find(b => b.id === data.batchId) : updated[0];
          if (target) {
            setActiveBatchId(target.id);
            await loadBatchWorkspace(target.id);
          }
        }
      } else {
        setPasscodeError(data.error || 'Invalid passcode or payment required.');
      }
    } catch (err) {
      setPasscodeError('Enrollment request failed: ' + err.message);
    } finally {
      setEnrolling(false);
    }
  };

  // Navigation Routing Helper
  const handleNavigateModule = (moduleKey) => {
    if (!activeBatchId) {
      toast.info('Please enroll in an active batch first to unlock this module.');
      return;
    }
    switch (moduleKey) {
      case 'classes':
        navigate(`/student/batch/${activeBatchId}?tab=classes`);
        break;
      case 'assignments':
        navigate(`/student/batch/${activeBatchId}?tab=assignments`);
        break;
      case 'exams':
        navigate(`/student/batch/${activeBatchId}?tab=exams`);
        break;
      case 'materials':
        navigate(`/student/batch/${activeBatchId}?tab=materials`);
        break;
      case 'practice':
        navigate(`/student/batch/${activeBatchId}?tab=practice`);
        break;
      case 'ai':
        navigate(`/student/batch/${activeBatchId}/ai`);
        break;
      default:
        navigate(`/student/batch/${activeBatchId}`);
    }
  };

  const activeBatchObj = enrolledBatches.find(b => b.id === activeBatchId) || (workspace?.batch) || null;

  // Active initials
  const studentInitials = student?.full_name 
    ? student.full_name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase() 
    : 'HR';

  return (
    <div className="aegis-student-dashboard min-h-screen bg-[#080A0F] text-slate-100 flex flex-col font-sans selection:bg-cyan-500/30 selection:text-white overflow-x-clip relative">
      <div className="aegis-ambient-glow" />

      {/* =========================================================================
          TOP WORKSPACE HEADER BAR
      ========================================================================= */}
      <header className="sticky top-0 z-40 bg-[#080A0F]/85 backdrop-blur-xl border-b border-white/[0.08] px-4 lg:px-6 h-16 flex items-center justify-between gap-3">
        {/* Left: Brand Lockup */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#0E131D] border border-white/[0.12] overflow-hidden flex items-center justify-center shrink-0">
            <img
              src="/assets/brand/aegis-emblem.png"
              alt="HRTA Aegis"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="hidden sm:block min-w-0">
            <div className="font-bold tracking-tight text-sm text-white leading-none whitespace-nowrap">HRTA AEGIS</div>
            <div className="text-[11px] text-slate-400 font-medium mt-0.5 truncate">Student Workspace</div>
          </div>
        </div>

        {/* Center: Active Batch Switcher */}
        <div className="relative">
          {enrolledBatches.length > 0 ? (
            <div className="relative">
              <button
                type="button"
                onClick={() => setBatchDropdownOpen(!batchDropdownOpen)}
                className="min-h-[38px] flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-[#10131A] hover:bg-[#151923] border border-white/[0.1] text-xs font-medium text-white transition-colors cursor-pointer"
              >
                <Target className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                {(activeBatchObj?.class_name || activeBatchObj?.className || activeBatchObj?.targetExam) && (
                  <>
                    <span className="hidden sm:inline text-slate-400 font-mono text-[11px]">
                      {activeBatchObj?.class_name || activeBatchObj?.className || activeBatchObj?.targetExam}
                    </span>
                    <span className="hidden sm:inline text-slate-600">·</span>
                  </>
                )}
                <span className="text-white font-semibold max-w-[130px] sm:max-w-[190px] truncate">
                  {activeBatchObj?.title || 'Active Batch'}
                </span>
                <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${batchDropdownOpen ? 'rotate-180' : ''}`} />
              </button>

              {batchDropdownOpen && (
                <div className="absolute top-full mt-2 left-1/2 -translate-x-1/2 w-64 bg-[#10131A] border border-white/[0.12] rounded-xl p-1.5 shadow-2xl z-50">
                  <div className="text-[11px] font-medium text-slate-400 px-2.5 py-1.5 border-b border-white/[0.06] mb-1">
                    Enrolled Batches ({enrolledBatches.length})
                  </div>
                  <div className="max-h-60 overflow-y-auto space-y-0.5 custom-scrollbar">
                    {enrolledBatches.map(b => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => handleSelectBatch(b.id)}
                        className={`w-full min-h-[40px] text-left px-2.5 py-2 rounded-lg text-xs flex items-center justify-between transition-colors cursor-pointer ${
                          b.id === activeBatchId
                            ? 'bg-blue-500/15 text-white font-semibold'
                            : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                        }`}
                      >
                        <div className="truncate">
                          <p className="font-medium truncate">{b.title}</p>
                          <p className="text-[11px] text-slate-400 truncate">{b.class_name || 'Standard'}</p>
                        </div>
                        {b.id === activeBatchId && <CheckCircle2 className="w-4 h-4 text-blue-400 shrink-0 ml-2" />}
                      </button>
                    ))}
                  </div>
                  <div className="border-t border-white/[0.06] mt-1 pt-1">
                    <button
                      type="button"
                      onClick={() => { setBatchDropdownOpen(false); setShowCatalogModal(true); }}
                      className="w-full min-h-[36px] text-center py-1.5 text-xs text-blue-400 hover:text-blue-300 font-medium hover:bg-white/[0.04] rounded-lg transition-colors cursor-pointer"
                    >
                      + Browse &amp; Join Batch
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-300 text-xs font-medium">
              <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="hidden sm:inline">No Active Batch · Enrollment Required</span>
              <span className="sm:hidden">Enroll Required</span>
            </div>
          )}
        </div>

        {/* Right: Quick Jump, Help, Notifications, Profile */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCommandOpen(true)}
            className="hidden sm:flex items-center gap-2 min-h-[38px] text-xs font-medium text-slate-300 hover:text-white px-3 py-1.5 rounded-xl bg-[#10131A] hover:bg-[#151923] border border-white/[0.09] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title="Quick Jump (Ctrl/Cmd + K)"
          >
            <Command className="w-3.5 h-3.5 text-slate-400" />
            <span>Quick Jump</span>
            <kbd className="text-[10px] font-mono text-slate-400 bg-white/[0.06] px-1.5 py-0.5 rounded">⌘K</kbd>
          </button>

          <button
            type="button"
            onClick={() => setSupportModalOpen(true)}
            aria-label="Help and support"
            className="hidden md:flex items-center justify-center w-9 h-9 rounded-xl bg-[#10131A] hover:bg-[#151923] border border-white/[0.09] text-slate-400 hover:text-white transition-colors cursor-pointer shrink-0"
            title="Candidate Support"
          >
            <HelpCircle className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => activeBatchId && navigate(`/student/batch/${activeBatchId}?tab=announcements`)}
            aria-label="Batch announcements"
            className="relative w-9 h-9 rounded-xl bg-[#10131A] hover:bg-[#151923] border border-white/[0.09] flex items-center justify-center text-slate-400 hover:text-white transition-colors cursor-pointer shrink-0"
            title="Batch Announcements"
          >
            <Bell className="w-4 h-4" />
            {(workspace?.announcements?.length || 0) > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 bg-blue-500 text-[10px] font-semibold text-white rounded-full flex items-center justify-center border-2 border-[#090B10] tabular-nums">
                {workspace.announcements.length}
              </span>
            )}
          </button>

          <Link
            to="/student/profile"
            className="flex items-center gap-2.5 min-h-[38px] pl-1.5 pr-3 py-1 rounded-xl bg-[#10131A] hover:bg-[#151923] border border-white/[0.09] transition-colors shrink-0"
          >
            <div className="w-7 h-7 rounded-lg bg-blue-500/15 border border-blue-500/25 text-blue-300 flex items-center justify-center font-semibold text-xs">
              {studentInitials}
            </div>
            <div className="text-left hidden lg:block">
              <p className="text-xs font-semibold text-white leading-tight max-w-[120px] truncate">
                {student?.full_name || 'Candidate'}
              </p>
              <p className="text-[10px] text-slate-400 font-mono leading-tight tabular-nums">{currentTime} IST</p>
            </div>
          </Link>
        </div>
      </header>

      {/* =========================================================================
          MAIN WORKSPACE LAYOUT (LEFT RAIL + MAIN CANVAS)
      ========================================================================= */}
      <div className="flex-1 flex overflow-hidden relative z-10">
        {/* LEFT SIDEBAR RAIL */}
        <aside className="w-60 bg-[#0B0F17]/90 backdrop-blur-xl border-r border-white/[0.08] flex-col justify-between py-5 px-3 shrink-0 hidden md:flex">
          <div className="space-y-6 overflow-y-auto custom-scrollbar">
            {/* Primary Section */}
            <div>
              <p className="px-3 text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">
                Workspace
              </p>
              <nav className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => setActiveTab('workspace')}
                  className={`w-full min-h-[38px] flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium transition-all cursor-pointer ${
                    activeTab === 'workspace'
                      ? 'bg-gradient-to-r from-blue-500/22 via-cyan-500/16 to-emerald-500/10 text-white border border-cyan-400/40 shadow-[0_3px_0_rgba(8,51,68,0.75),0_0_24px_-6px_rgba(6,182,212,0.45),inset_0_1px_0_rgba(255,255,255,0.2)]'
                      : 'text-slate-400 hover:text-white hover:bg-white/[0.05] border border-transparent'
                  }`}
                >
                  <Compass className={`w-4 h-4 shrink-0 ${activeTab === 'workspace' ? 'text-cyan-300' : 'text-slate-500'}`} />
                  <span className="truncate">Overview</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleNavigateModule('classes')}
                  className="w-full min-h-[38px] flex items-center justify-between px-3 py-2 rounded-lg text-[13px] font-medium text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Play className="w-4 h-4 text-slate-500 shrink-0" />
                    <span className="truncate">Classes</span>
                  </span>
                  {!activeBatchId && <Lock className="w-3.5 h-3.5 text-slate-600 shrink-0" />}
                </button>

                <button
                  type="button"
                  onClick={() => handleNavigateModule('exams')}
                  className="w-full min-h-[38px] flex items-center justify-between px-3 py-2 rounded-lg text-[13px] font-medium text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <CheckSquare className="w-4 h-4 text-slate-500 shrink-0" />
                    <span className="truncate">Tests &amp; Mocks</span>
                  </span>
                  {!activeBatchId && <Lock className="w-3.5 h-3.5 text-slate-600 shrink-0" />}
                </button>

                <button
                  type="button"
                  onClick={() => handleNavigateModule('assignments')}
                  className="w-full min-h-[38px] flex items-center justify-between px-3 py-2 rounded-lg text-[13px] font-medium text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <FileText className="w-4 h-4 text-slate-500 shrink-0" />
                    <span className="truncate">Assignments</span>
                  </span>
                  {!activeBatchId && <Lock className="w-3.5 h-3.5 text-slate-600 shrink-0" />}
                </button>

                <button
                  type="button"
                  onClick={() => handleNavigateModule('materials')}
                  className="w-full min-h-[38px] flex items-center justify-between px-3 py-2 rounded-lg text-[13px] font-medium text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <BookOpen className="w-4 h-4 text-slate-500 shrink-0" />
                    <span className="truncate">Study Material</span>
                  </span>
                  {!activeBatchId && <Lock className="w-3.5 h-3.5 text-slate-600 shrink-0" />}
                </button>

                <button
                  type="button"
                  onClick={() => handleNavigateModule('practice')}
                  className="w-full min-h-[38px] flex items-center justify-between px-3 py-2 rounded-lg text-[13px] font-medium text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Target className="w-4 h-4 text-slate-500 shrink-0" />
                    <span className="truncate">Practice</span>
                  </span>
                  {!activeBatchId && <Lock className="w-3.5 h-3.5 text-slate-600 shrink-0" />}
                </button>
              </nav>
            </div>

            {/* Tools & Progress Section */}
            <div>
              <p className="px-3 text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">
                Tools &amp; Progress
              </p>
              <nav className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => handleNavigateModule('ai')}
                  className="w-full min-h-[38px] flex items-center justify-between px-3 py-2 rounded-lg text-[13px] font-medium text-blue-300 hover:text-white hover:bg-blue-500/10 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Brain className="w-4 h-4 text-blue-400 shrink-0" />
                    <span className="truncate">AI Doubt Solver</span>
                  </span>
                  {!activeBatchId && <Lock className="w-3.5 h-3.5 text-slate-600 shrink-0" />}
                </button>

                <Link
                  to="/student/results"
                  className="w-full min-h-[38px] flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors"
                >
                  <BarChart3 className="w-4 h-4 text-slate-500 shrink-0" />
                  <span className="truncate">Performance</span>
                </Link>

                <Link
                  to="/student/tasks"
                  className="w-full min-h-[38px] flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors"
                >
                  <StickyNote className="w-4 h-4 text-slate-500 shrink-0" />
                  <span className="truncate">Notes</span>
                </Link>

                <Link
                  to="/student/messages"
                  className="w-full min-h-[38px] flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors"
                >
                  <Users className="w-4 h-4 text-slate-500 shrink-0" />
                  <span className="truncate">Batch Community</span>
                </Link>

                <button
                  type="button"
                  onClick={() => { loadPaymentOrders(); setReceiptsModalOpen(true); }}
                  className="w-full min-h-[38px] flex items-center justify-between px-3 py-2 rounded-lg text-[13px] font-medium text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Receipt className="w-4 h-4 text-slate-500 shrink-0" />
                    <span className="truncate">Fee Receipts</span>
                  </span>
                  {paymentOrders.length > 0 && (
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.07] text-slate-300">
                      {paymentOrders.length}
                    </span>
                  )}
                </button>
              </nav>
            </div>
          </div>

          {/* Support Trigger */}
          <div className="pt-4 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={() => setSupportModalOpen(true)}
              className="w-full px-3 py-2.5 rounded-xl bg-[#10131A] hover:bg-[#151923] border border-white/[0.08] flex items-center gap-2.5 text-left transition-colors cursor-pointer"
            >
              <Headphones className="w-4 h-4 text-blue-400 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-200 leading-tight">Candidate Help Desk</p>
                <p className="text-[11px] text-slate-500 truncate mt-0.5">08:00 AM – 10:00 PM IST</p>
              </div>
            </button>
          </div>
        </aside>

        {/* =====================================================================
            MAIN WORKSPACE CANVAS
        ===================================================================== */}
        <main className="flex-1 overflow-y-auto bg-transparent p-4 sm:p-6 lg:p-8 custom-scrollbar">
          {/* Mobile Quick Navigation Strip */}
          <div className="md:hidden flex items-center gap-2 overflow-x-auto pb-4 mb-2 -mx-1 px-1">
            {[
              { label: 'Classes', action: () => handleNavigateModule('classes') },
              { label: 'Tests & Mocks', action: () => handleNavigateModule('exams') },
              { label: 'AI Doubt Solver', action: () => handleNavigateModule('ai') },
              { label: 'Assignments', action: () => handleNavigateModule('assignments') },
              { label: 'Materials', action: () => handleNavigateModule('materials') },
              { label: 'Results', action: () => navigate('/student/results') },
              { label: 'Notes', action: () => navigate('/student/tasks') },
              { label: 'Support', action: () => setSupportModalOpen(true) }
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.action}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#10131A] border border-white/[0.09] text-xs font-medium text-slate-200 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* ===================================================================
              CASE A: STUDENT NOT ENROLLED IN ANY BATCH
          =================================================================== */}
          {enrolledBatches.length === 0 ? (
            <div className="max-w-5xl mx-auto space-y-8">
              {/* Passcode Activation Card */}
              <section aria-labelledby="batch-activation-heading" className="aurora-border-card-active overflow-hidden">
                <div className="aegis-prism-hairline" />
                <div className="p-6 sm:p-8">
                <div className="max-w-2xl">
                  <p className="aegis-kicker text-amber-400">
                    <Lock className="w-3.5 h-3.5" />
                    <span>Batch Activation Required</span>
                  </p>
                  <h1 id="batch-activation-heading" className="aegis-display text-3xl sm:text-4xl text-white mt-3">
                    Unlock your academic preparation workspace.
                  </h1>
                  <p className="mt-2.5 text-sm text-slate-400 leading-relaxed">
                    Enter your official Batch Passcode below or choose an available batch to unlock live classes, weekly mock tests, study handbooks, and the AI Doubt Solver.
                  </p>

                  <form onSubmit={handleEnrollWithPasscode} className="mt-6 flex flex-col sm:flex-row gap-3">
                    <div className="relative flex-1">
                      <Key className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={passcodeInput}
                        onChange={(e) => setPasscodeInput(e.target.value)}
                        placeholder="Enter Batch Passcode or Voucher Code"
                        className="aegis-input pl-10 font-mono"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={enrolling || !passcodeInput.trim()}
                      className="aegis-btn-primary min-h-[42px]"
                    >
                      {enrolling ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Unlock className="w-4 h-4" />}
                      <span>{enrolling ? 'Verifying…' : 'Unlock Batch'}</span>
                    </button>
                  </form>

                  {passcodeError && (
                    <div className="mt-3 flex items-center gap-2 text-rose-300 text-xs bg-rose-950/40 border border-rose-500/30 px-3.5 py-2.5 rounded-xl">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{passcodeError}</span>
                    </div>
                  )}

                  {enrollSuccessMsg && (
                    <div className="mt-3 flex items-center gap-2 text-emerald-300 text-xs bg-emerald-950/40 border border-emerald-500/30 px-3.5 py-2.5 rounded-xl">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>{enrollSuccessMsg}</span>
                    </div>
                  )}
                </div>
                </div>
              </section>

              {/* Official Batches Catalog */}
              <section>
                <div className="flex items-end justify-between mb-4 gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-white">Available Official Batches</h2>
                    <p className="text-xs text-slate-400 mt-0.5">Select your target curriculum and verify your join passcode.</p>
                  </div>
                  <span className="text-xs font-mono text-slate-400 tabular-nums">
                    {publicBatches.length} active
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {publicBatches.map(b => {
                    const pricePaise = Number(b.price_paise || 0);
                    const policy = String(b.access_policy || (pricePaise > 0 ? 'paid' : (b.is_free ? 'free' : 'passcode'))).toLowerCase();
                    const isPaid = policy === 'paid' || pricePaise > 0;
                    const feeLabel = isPaid
                      ? `${formatMinorCurrency(pricePaise, b.currency || 'INR')}${Number(b.tax_percent || 0) > 0 ? ` (+${b.tax_percent}% tax)` : ''}`
                      : policy === 'free'
                        ? 'Open Access'
                        : policy === 'invite_only'
                          ? 'Invite Only'
                          : 'Passcode Verified';

                    return (
                    <div
                      key={b.id}
                      className="aegis-card-interactive p-5 flex flex-col justify-between"
                    >
                      <div>
                        <p className="text-xs font-medium text-blue-400">
                          {b.class_name || 'Standard'} <span className="text-slate-600">·</span>{' '}
                          <span className="text-slate-400">{b.badge_text || 'Admissions Open'}</span>
                        </p>
                        <h3 className="text-base font-semibold text-white mt-2">
                          {b.title}
                        </h3>
                        <p className="text-xs text-slate-400 mt-1.5 line-clamp-2 leading-relaxed">
                          {b.description || 'Comprehensive exam preparation curriculum with live classes, mock tests, and AI doubt resolution.'}
                        </p>

                        <div className="mt-4 pt-3.5 border-t border-white/[0.06] space-y-1.5 text-xs text-slate-300">
                          <div className="flex items-center gap-2">
                            <CheckCircle2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                            <span>AI Doubt Solver included</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <CheckCircle2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                            <span>Weekly CBT mock exams &amp; DPPs</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <CheckCircle2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                            <span>Structured notes &amp; formula handbooks</span>
                          </div>
                        </div>
                      </div>

                      <div className="mt-5 pt-3.5 border-t border-white/[0.06] flex items-center justify-between gap-2">
                        <span className={`text-[11px] font-mono ${isPaid ? 'text-cyan-300 font-semibold' : 'text-slate-400'}`}>
                          {feeLabel}
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedCatalogBatch(b)}
                          className="aegis-btn-primary min-h-[36px] py-1.5 px-3.5 text-xs"
                        >
                          <span>{isPaid ? 'Enroll & Pay' : 'Enroll'}</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    );
                  })}
                </div>
              </section>
            </div>
          ) : (
            /* =================================================================
                CASE B: ACTIVE BATCH WORKSPACE
            ================================================================= */
            <div className="space-y-6 max-w-6xl mx-auto">
              {/* 1. ACTIVE BATCH SUMMARY BANNER */}
              <section aria-labelledby="active-batch-heading" className="aurora-border-card-active overflow-hidden">
                <div className="aegis-prism-hairline" />
                <div className="p-6">
                <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
                  {/* Left: Batch Identity */}
                  <div className="min-w-0">
                    <p className="aegis-kicker">
                      Active Batch
                      {(workspace?.batch?.targetExam || activeBatchObj?.class_name) && (
                        <>
                          {' '}<span className="text-slate-600">·</span>{' '}
                          <span className="font-mono text-slate-300">
                            {workspace?.batch?.targetExam || activeBatchObj?.class_name}
                          </span>
                        </>
                      )}
                    </p>
                    <h1 id="active-batch-heading" className="aegis-display text-3xl sm:text-4xl text-white mt-2 truncate">
                      {workspace?.batch?.title || activeBatchObj?.title || 'Active Batch'}
                    </h1>
                    <p className="text-xs sm:text-sm text-slate-400 mt-1">
                      Track your syllabus progress, upcoming assessments, and daily study targets.
                    </p>
                  </div>

                  {/* Right: Key Tabular Metrics + Single Primary CTA */}
                  <div className="flex flex-wrap items-center gap-6 w-full lg:w-auto justify-between lg:justify-end">
                    <div className="flex items-center gap-5 sm:gap-6">
                      {/* Batch Progress Ring */}
                      <div className="flex items-center gap-3">
                        <div className="relative w-12 h-12 flex items-center justify-center shrink-0">
                          <svg className="w-12 h-12 -rotate-90" viewBox="0 0 36 36">
                            <path
                              className="text-white/[0.08]"
                              strokeWidth="3.2"
                              stroke="currentColor"
                              fill="none"
                              d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                            />
                            <path
                              className="text-blue-500 transition-all duration-700 ease-out"
                              strokeDasharray={`${workspace?.batchProgress ?? 0}, 100`}
                              strokeWidth="3.2"
                              strokeLinecap="round"
                              stroke="currentColor"
                              fill="none"
                              d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                            />
                          </svg>
                          <span className="absolute text-[11px] font-bold font-mono text-white tabular-nums">
                            {workspace?.batchProgress ?? 0}%
                          </span>
                        </div>
                        <div>
                          <p className="text-[11px] text-slate-400">Progress</p>
                          <p className="text-sm font-semibold text-white tabular-nums">Syllabus</p>
                        </div>
                      </div>

                      <div className="h-8 w-px bg-white/[0.08] hidden sm:block" />

                      {/* Rank */}
                      <div>
                        <p className="text-[11px] text-slate-400">Batch Rank</p>
                        <p className="text-lg font-bold font-mono text-white tabular-nums leading-tight mt-0.5">
                          {workspace?.rank != null ? `#${workspace.rank}` : '—'}
                        </p>
                      </div>

                      <div className="h-8 w-px bg-white/[0.08] hidden sm:block" />

                      {/* Streak */}
                      <div>
                        <p className="text-[11px] text-slate-400">Study Streak</p>
                        <p className="text-lg font-bold font-mono text-white tabular-nums leading-tight mt-0.5 flex items-center gap-1.5">
                          <Flame className="w-4 h-4 text-amber-400 shrink-0" />
                          <span>{workspace?.streakDays ?? 0}d</span>
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleNavigateModule('classes')}
                      className="aegis-btn-primary"
                    >
                      <span>Continue Learning</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                </div>
              </section>

              {/* 2. PRIMARY ROW: STUDY MODULES · PROGRESS · TODAY'S MISSION */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* 2A. STUDY MODULES (4 COLS) */}
                <section aria-labelledby="student-modules-heading" className="lg:col-span-4 aegis-card p-5 flex flex-col justify-between">
                  <div>
                    <h2 id="student-modules-heading" className="text-sm font-semibold text-white">Study Modules</h2>
                    <p className="text-xs text-slate-400 mt-0.5 mb-4">Quick access to your active batch resources</p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5">
                      {[
                        { key: 'classes', title: 'Classes', desc: 'Live & recorded', Icon: Play, tone: 'text-cyan-300 bg-cyan-500/12' },
                        { key: 'assignments', title: 'Assignments', desc: 'Practice & submit', Icon: FileText, tone: 'text-slate-200 bg-white/[0.06]' },
                        { key: 'exams', title: 'Tests & Mocks', desc: 'Scheduled tests', Icon: CheckSquare, tone: 'text-emerald-300 bg-emerald-500/12' },
                        { key: 'materials', title: 'Materials', desc: 'Notes & PDFs', Icon: BookOpen, tone: 'text-slate-200 bg-white/[0.06]' },
                        { key: 'practice', title: 'Practice', desc: 'Topic drills', Icon: Target, tone: 'text-amber-300 bg-amber-500/12' },
                        { key: 'ai', title: 'AI Solver', desc: 'Instant doubts', Icon: Brain, tone: 'text-blue-300 bg-blue-500/15' },
                      ].map((mod) => {
                        const ModIcon = mod.Icon;
                        return (
                          <button
                            key={mod.key}
                            type="button"
                            onClick={() => handleNavigateModule(mod.key)}
                            className="min-w-0 flex items-center gap-3 border-b border-white/[0.1] py-3 text-left transition-colors group cursor-pointer hover:bg-white/[0.025]"
                          >
                            <div className={`w-9 h-9 rounded-md flex items-center justify-center shrink-0 ${mod.tone}`}>
                              <ModIcon className="w-4 h-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-white">{mod.title}</p>
                              <p className="text-[11px] text-slate-400 mt-0.5 truncate">{mod.desc}</p>
                            </div>
                            <ArrowRight className="w-3.5 h-3.5 text-slate-600 group-hover:text-cyan-300 transition-colors shrink-0" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </section>

                {/* 2B. YOUR PROGRESS (5 COLS) */}
                <section aria-labelledby="student-performance-heading" className="lg:col-span-5 aegis-card p-5 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-4">
                      <div>
                        <h2 id="student-performance-heading" className="text-sm font-semibold text-white">Performance Overview</h2>
                        <p className="text-xs text-slate-400 mt-0.5">Accuracy and weekly score trajectory</p>
                      </div>
                      <Link to="/student/results" className="text-xs font-medium text-cyan-300 hover:text-white transition-colors">
                        Details →
                      </Link>
                    </div>

                    {/* Clean 3-Stat Row */}
                    <div className="grid grid-cols-3 gap-3 pb-5 border-b border-white/[0.07]">
                      <div>
                        <p className="text-[11px] text-slate-400">Questions Solved</p>
                        <p className="text-lg font-bold font-mono text-white tabular-nums mt-1">
                          {(workspace?.stats?.questionsSolved ?? 0).toLocaleString()}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-slate-400">Accuracy</p>
                        <p className="text-lg font-bold font-mono text-emerald-400 tabular-nums mt-1">
                          {workspace?.stats?.accuracy != null ? `${workspace.stats.accuracy}%` : '—'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-slate-400">Active Streak</p>
                        <p className="text-lg font-bold font-mono text-white tabular-nums mt-1">
                          {workspace?.stats?.streakDays ?? 0}d
                        </p>
                      </div>
                    </div>

                    {/* Weekly Performance Chart */}
                    <div className="mt-4">
                      <div className="flex items-center justify-between mb-2.5">
                        <span className="text-xs font-medium text-slate-300">Weekly Trend</span>
                        <span className="text-[11px] font-mono text-slate-500">Last 7 days</span>
                      </div>
                      {Array.isArray(workspace?.weeklyPerformance) && workspace.weeklyPerformance.some((d) => d && d.score !== null) ? (
                        <div className="h-32 w-full">
                          <ResponsiveContainer width="100%" height="100%">
                            <LineChart data={workspace.weeklyPerformance}>
                              <XAxis
                                dataKey="day"
                                stroke="#64748b"
                                fontSize={11}
                                tickLine={false}
                                axisLine={false}
                              />
                              <YAxis hide domain={[0, 100]} />
                              <Tooltip
                                contentStyle={{
                                  backgroundColor: '#10131A',
                                  border: '1px solid rgba(255,255,255,0.12)',
                                  borderRadius: '10px',
                                  fontSize: '12px',
                                  color: '#f8fafc'
                                }}
                              />
                              <Line
                                type="monotone"
                                dataKey="score"
                                connectNulls
                                stroke="#3b82f6"
                                strokeWidth={2.2}
                                dot={{ fill: '#3b82f6', r: 3.5, strokeWidth: 1.5, stroke: '#090B10' }}
                                activeDot={{ r: 5, fill: '#60a5fa' }}
                              />
                            </LineChart>
                          </ResponsiveContainer>
                        </div>
                      ) : (
                        <div className="h-32 w-full rounded-xl bg-[#0B0E14] border border-white/[0.06] flex items-center justify-center text-xs text-slate-500">
                          Complete a mock test to generate your weekly trend.
                        </div>
                      )}
                    </div>
                  </div>
                </section>

                {/* 2C. TODAY'S MISSION (3 COLS) */}
                <section aria-labelledby="student-focus-heading" className="lg:col-span-3 aegis-card p-5 flex flex-col justify-between">
                  <div>
                    <h2 id="student-focus-heading" className="text-sm font-semibold text-white">Today&apos;s Focus</h2>
                    <p className="text-xs text-slate-400 mt-0.5 mb-4">Scheduled target for this session</p>

                    <div className="border-l-2 border-blue-400/50 pl-3.5 py-1 mb-3.5">
                      <p className="text-xs font-semibold text-white">{workspace?.todaysMission?.subject || 'No Active Target'}</p>
                      <p className="text-[11px] text-slate-400 truncate mt-0.5">{workspace?.todaysMission?.topic || 'No assigned module yet'}</p>
                      <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 mt-2.5 tabular-nums">
                        <span>{workspace?.todaysMission?.lectureNo || 'Standby'}</span>
                        {workspace?.todaysMission?.durationMinutes != null && (
                          <span className="flex items-center gap-1">
                            <Clock className="w-3 h-3" /> {workspace.todaysMission.durationMinutes}m
                          </span>
                        )}
                      </div>
                      <div className="w-full h-1.5 bg-white/[0.07] rounded-full mt-2.5 overflow-hidden">
                        <div className="h-full bg-blue-500 rounded-full" style={{ width: `${workspace?.todaysMission?.lectureProgress ?? 0}%` }} />
                      </div>
                    </div>

                    <div className="space-y-2 mb-4">
                      {workspace?.todaysMission?.tasks && workspace.todaysMission.tasks.length > 0 ? (
                        workspace.todaysMission.tasks.map(t => (
                          <div key={t.id} className="flex items-center gap-2.5 text-xs text-slate-300 px-0 py-2 border-b border-white/[0.08]">
                            <div className={`w-3.5 h-3.5 rounded-full border shrink-0 ${t.isDone ? 'bg-blue-500 border-blue-400' : 'border-slate-600'}`} />
                            <div className="truncate flex-1">
                              <p className="font-medium text-slate-200 truncate">{t.title}</p>
                              <p className="text-[11px] text-slate-500">{t.note || (t.count ? `${t.count} questions` : 'Ready')}</p>
                            </div>
                          </div>
                        ))
                      ) : (
                        <div className="p-3 text-xs text-slate-500 border-l border-white/[0.16]">
                          All current targets completed.
                        </div>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (workspace?.todaysMission?.examId) {
                        navigate(`/exam/${workspace.todaysMission.examId}`);
                      } else {
                        handleNavigateModule('exams');
                      }
                    }}
                    className="aegis-btn-primary w-full"
                  >
                    <span>{workspace?.todaysMission?.examId ? 'Start Exam' : 'Open Assessments'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </section>
              </div>

              {/* 3. BATCH ACTIVITY BAR */}
              <section className="aegis-card px-5 py-3.5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                <div className="flex items-center gap-2.5 shrink-0">
                  <Activity className="w-4 h-4 text-cyan-400" />
                  <h3 className="text-xs font-semibold text-white">Recent Batch Updates</h3>
                </div>

                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs flex-1">
                  {workspace?.recentActivity && workspace.recentActivity.length > 0 ? (
                    workspace.recentActivity.map(act => (
                      <div key={act.id} className="flex items-center gap-2">
                        {act.type === 'lecture' ? (
                          <Play className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                        ) : act.type === 'evaluation' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : (
                          <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )}
                        <span className="text-[11px] font-mono text-slate-500 tabular-nums">{act.time}</span>
                        <span className="text-slate-200 font-medium">{act.title}</span>
                      </div>
                    ))
                  ) : (
                    <span className="text-xs text-slate-500">
                      New lectures, materials, and evaluated exams will appear here as they are published.
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleNavigateModule('materials')}
                  className="text-xs text-blue-400 hover:text-blue-300 font-medium flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <span>View All</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </section>

              {/* 4. LOWER ROW: ANNOUNCEMENTS & UPCOMING DEADLINES */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Announcements */}
                <section className="aegis-card p-5">
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-white">Announcements</h3>
                      <p className="text-xs text-slate-400 mt-0.5">Official circulars from your instructors</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => activeBatchId && navigate(`/student/batch/${activeBatchId}?tab=announcements`)}
                      className="text-xs font-medium text-cyan-300 hover:text-white cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                    >
                      View All →
                    </button>
                  </div>

                  {(workspace?.announcements || []).length === 0 ? (
                    <div className="p-6 rounded-xl bg-[#0A0E17]/90 border border-white/[0.06] text-center">
                      <p className="text-xs font-medium text-slate-300">No active circulars</p>
                      <p className="text-[11px] text-slate-500 mt-1">Notices posted for your enrolled batch will appear here.</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
                      {(workspace.announcements).slice(0, 4).map((a, idx) => (
                        <div key={a.id || idx} className="py-3 flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-white truncate">{a.title}</p>
                            <p className="text-[11px] text-slate-500 font-mono mt-0.5 tabular-nums">
                              {a.created_at ? new Date(a.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : 'Notice'}
                              {a.priority === 'urgent' ? ' · Urgent' : ''}
                            </p>
                          </div>
                          {a.priority === 'urgent' && (
                            <span className="text-[11px] font-medium text-rose-400 shrink-0">Urgent</span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Upcoming Deadlines */}
                <section className="aegis-card p-5">
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-white">Upcoming Deadlines</h3>
                      <p className="text-xs text-slate-400 mt-0.5">Scheduled assessments and submission cutoffs</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => activeBatchId ? navigate(`/student/batch/${activeBatchId}?tab=exams`) : navigate('/student/exams')}
                      className="text-xs font-medium text-blue-400 hover:text-blue-300 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Exam Center →
                    </button>
                  </div>

                  {(workspace?.upcomingDeadlines || []).length === 0 ? (
                    <div className="p-6 rounded-xl bg-[#0B0E14] border border-white/[0.06] text-center">
                      <p className="text-xs font-medium text-slate-300">No upcoming deadlines</p>
                      <p className="text-[11px] text-slate-500 mt-1">All scheduled batch assessments are up to date.</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
                      {(workspace.upcomingDeadlines).slice(0, 4).map((d, idx) => {
                        const dateParts = (d.date || '').split(' ');
                        const day = dateParts[0] || '—';
                        const month = (dateParts[1] || 'SCH').toUpperCase();
                        const isHigh = d.priority === 'High';
                        return (
                          <div key={d.id || idx} className="py-3 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <div className="w-10 py-1 rounded-lg bg-[#0B0E14] border border-white/[0.08] text-center shrink-0">
                                <p className="text-xs font-bold font-mono text-white leading-none tabular-nums">{day}</p>
                                <p className="text-[9px] font-mono text-slate-400 uppercase leading-none mt-1">{month}</p>
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-medium text-white truncate">{d.title}</p>
                                <p className="text-[11px] text-slate-500 font-mono truncate tabular-nums">{d.time || '11:59 PM'}</p>
                              </div>
                            </div>
                            <span className={`text-[11px] font-medium shrink-0 ${isHigh ? 'text-rose-400' : 'text-amber-400'}`}>
                              {d.priority || 'Scheduled'}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* =========================================================================
          MODAL: BATCH CHECKOUT / PASSCODE ENROLLMENT
      ========================================================================= */}
      {selectedCatalogBatch && selectedCatalogBatch.id && (
        <BatchCheckoutModal
          batch={selectedCatalogBatch}
          student={student}
          onClose={() => setSelectedCatalogBatch(null)}
          onEnrolled={handleCheckoutCompleted}
        />
      )}

      {/* =========================================================================
          MODAL: BROWSE CATALOG FOR ADDITIONAL BATCHES
      ========================================================================= */}
      {showCatalogModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#10131A] border border-white/[0.12] rounded-2xl max-w-2xl w-full p-6 shadow-2xl relative max-h-[88vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => setShowCatalogModal(false)}
              aria-label="Close batch catalog"
              className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <h3 className="text-base font-semibold text-white mb-1">Enroll in Another Academic Batch</h3>
            <p className="text-xs text-slate-400 mb-4">Choose a public cohort below or enter a private passcode from the home screen.</p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {publicBatches
                .filter((b) => !enrolledBatches.some((e) => e.id === b.id))
                .map((b) => {
                  const pPaise = Number(b.price_paise || 0);
                  const isPaid = String(b.access_policy || '').toLowerCase() === 'paid' || pPaise > 0;
                  return (
                    <div key={b.id} className="p-4 rounded-xl bg-[#0B0E14] border border-white/[0.08] flex flex-col justify-between gap-3">
                      <div>
                        <p className="text-[11px] font-mono text-cyan-300">{b.class_name || 'Standard'}</p>
                        <p className="text-sm font-semibold text-white mt-0.5">{b.title}</p>
                        <p className="text-xs text-slate-400 mt-1 line-clamp-2">{b.description || 'Official institutional cohort.'}</p>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-white/[0.06]">
                        <span className="text-xs font-mono text-slate-300">
                          {isPaid ? formatMinorCurrency(pPaise, b.currency || 'INR') : b.is_free ? 'Open Access' : 'Passcode'}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setShowCatalogModal(false);
                            setSelectedCatalogBatch(b);
                          }}
                          className="aegis-btn-primary text-xs py-1.5 px-3"
                        >
                          {isPaid ? 'Checkout' : 'Enroll'}
                        </button>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL: FEE RECEIPTS & ORDER HISTORY
      ========================================================================= */}
      {receiptsModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#10131A] border border-white/[0.12] rounded-2xl max-w-2xl w-full p-6 shadow-2xl relative max-h-[88vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => setReceiptsModalOpen(false)}
              aria-label="Close fee receipts"
              className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center text-cyan-300 shrink-0">
                <Receipt className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-white">Fee Receipts &amp; Payment Ledger</h3>
                <p className="text-xs text-slate-400">QR-verifiable receipts and pending UPI reconciliation</p>
              </div>
            </div>

            {paymentOrders.length === 0 ? (
              <div className="p-8 rounded-xl bg-[#0B0E14] border border-white/[0.06] text-center text-xs text-slate-400">
                No payment or fee-waiver transactions recorded on your account yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {paymentOrders.map((ord) => (
                  <div key={ord.id} className="p-3.5 rounded-xl bg-[#0B0E14] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-white">{ord.receipt_no}</span>
                        <span className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase ${
                          ord.status === 'verified'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : ord.status === 'refunded' || ord.status === 'disputed'
                              ? 'bg-rose-500/15 text-rose-300'
                              : 'bg-amber-500/15 text-amber-300'
                        }`}>
                          {ord.status}
                        </span>
                      </div>
                      <p className="text-slate-300 mt-1 truncate">
                        {ord.batch_snapshot?.title || 'Batch'} · <span className="font-mono">{formatMinorCurrency(ord.total_paise, ord.currency)}</span> ({ord.gateway})
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                        {new Date(ord.verified_at || ord.created_at).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {(ord.status === 'pending' || ord.status === 'created') && ord.gateway !== 'voucher_waiver' && (
                        <button
                          type="button"
                          onClick={() => handleReconcileOrderFromList(ord.id)}
                          disabled={reconcilingOrderId === ord.id}
                          className="aegis-btn-secondary text-xs py-1.5 px-2.5"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${reconcilingOrderId === ord.id ? 'animate-spin' : ''}`} />
                          <span>Verify</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => printPaymentReceipt({ order: ord })}
                        className="aegis-btn-secondary text-xs py-1.5 px-2.5"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>QR Receipt</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL: CANDIDATE SUPPORT
      ========================================================================= */}
      {supportModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#10131A] border border-white/[0.12] rounded-2xl max-w-sm w-full p-6 shadow-2xl relative">
            <button
              type="button"
              onClick={() => setSupportModalOpen(false)}
              aria-label="Close support dialog"
              className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <h3 className="text-base font-semibold text-white">Candidate Support Desk</h3>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              Need assistance with batches, proctored assessments, or the AI Doubt Solver? Contact our examination help desk.
            </p>

            <div className="mt-4 p-3.5 rounded-xl bg-[#0B0E14] border border-white/[0.07] space-y-1.5 font-mono text-xs">
              <p className="text-slate-400">Support: <span className="text-white">{SUPPORT_EMAIL || 'Official Helpdesk (/contact)'}</span></p>
              <p className="text-slate-400">Hours: <span className="text-slate-200">08:00 AM – 10:00 PM IST</span></p>
            </div>

            <button
              type="button"
              onClick={() => setSupportModalOpen(false)}
              className="mt-5 w-full aegis-btn-secondary"
            >
              Close
            </button>
          </div>
        </div>
      )}

      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        subtitle="STUDENT WORKSPACE SHORTCUTS"
        placeholder="Jump to exams, materials, scorecard, or timer..."
        items={[
          { id: 'overview', label: 'Workspace Overview', group: 'Portal', Icon: Compass, onSelect: () => setActiveTab('workspace') },
          { id: 'exams', label: 'Batch Examinations', group: 'Academics', Icon: FileText, onSelect: () => handleNavigateModule('exams') },
          { id: 'classes', label: 'Live & Recorded Classes', group: 'Academics', Icon: Play, onSelect: () => handleNavigateModule('classes') },
          { id: 'materials', label: 'Study Materials', group: 'Academics', Icon: BookOpen, onSelect: () => handleNavigateModule('materials') },
          { id: 'assignments', label: 'Assignments & Tasks', group: 'Academics', Icon: CheckSquare, onSelect: () => handleNavigateModule('assignments') },
          { id: 'practice', label: 'Practice Tests', group: 'Academics', Icon: Target, onSelect: () => handleNavigateModule('practice') },
          { id: 'ai', label: 'AI Doubt Solver', group: 'Study Tools', Icon: Brain, onSelect: () => handleNavigateModule('ai') },
          { id: 'timer', label: 'Precision CBT Study Timer', group: 'Focus Utility', Icon: Clock, onSelect: () => navigate('/study-timer') },
          { id: 'scorecard', label: 'Scorecard Verification', group: 'Credentials', Icon: Award, onSelect: () => navigate('/verify-scorecard') },
          { id: 'profile', label: 'Candidate Profile', group: 'Account', Icon: Shield, onSelect: () => navigate('/student/profile') },
          { id: 'support', label: 'Candidate Support Desk', group: 'Help', Icon: HelpCircle, onSelect: () => setSupportModalOpen(true) },
        ]}
      />
    </div>
  );
}
