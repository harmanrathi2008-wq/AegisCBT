import React, { useState, useEffect, useRef } from 'react';
import AegisMeasure from '../../components/AegisMeasure';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { getAuthToken, generateDynamicCsrf, clearInMemoryAuthTokens } from '../../lib/authToken';
import { apiClient, SUPPORT_EMAIL } from '../../lib/api';
import { toast } from 'sonner';
import { promptDialog } from '../../components/ui/ConfirmDialog';
import {
  generateECDHKeyPair,
  exportPublicKey,
  importPeerPublicKey,
  deriveSharedKey,
  encryptPayload,
  decryptPayload
} from '../../lib/webrtcCrypto';
import { Room, RoomEvent, Track } from 'livekit-client';
import LiveKitExamProctorGrid from '../../components/admin/LiveKitExamProctorGrid';
import { resolveExamProctoringFlags } from '../../lib/proctoringPolicy';
import {
  LayoutDashboard,
  Globe,
  Video,
  Users,
  FileText,
  ClipboardList,
  KeyRound,
  BookOpen,
  Megaphone,
  Lock,
  ShieldAlert,
  ScrollText,
  Bot,
  Flame,
  Mail,
  User,
  Search,
  Menu,
  X,
  LogOut,
  ShieldCheck,
  RefreshCw,
  Server,
  Activity,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Command,
  CreditCard,
  Ticket,
  Receipt,
  Printer,
  Ban,
  Webhook
} from 'lucide-react';
import CommandPalette from '../../components/CommandPalette';
import AdminTelemetryAnalyticsConsole from '../../components/admin/AdminTelemetryAnalyticsConsole';
import { formatMinorCurrency, printPaymentReceipt } from '../../lib/printableDocument';

const API_BASE_URL = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));

// Mathematical Equirectangular World & Regional Map Projection Engine (Real Latitude/Longitude to Canvas X/Y)
const projectGeoCoordinates = (lat, lon, mode = 'world', width = 1000, height = 540) => {
  if (lat === null || lat === undefined || lat === '' || lon === null || lon === undefined || lon === '') {
    return null;
  }
  const latitude = typeof lat === 'number' ? lat : Number(lat);
  const longitude = typeof lon === 'number' ? lon : Number(lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return null;
  }

  if (mode === 'india') {
    // High-resolution Subcontinent Bounds (Lat 6°N - 37.5°N, Lon 68°E - 97.5°E)
    const minLon = 68.0, maxLon = 97.5;
    const minLat = 6.0, maxLat = 37.5;
    const clampedLon = Math.max(minLon, Math.min(maxLon, longitude));
    const clampedLat = Math.max(minLat, Math.min(maxLat, latitude));
    const x = ((clampedLon - minLon) / (maxLon - minLon)) * (width - 160) + 80;
    const y = ((maxLat - clampedLat) / (maxLat - minLat)) * (height - 100) + 50;
    return { x: Math.round(x), y: Math.round(y) };
  }

  // Global Equirectangular World Map Projection (180°W to 180°E, 85°N to 85°S)
  const clampedLon = Math.max(-180, Math.min(180, longitude));
  const clampedLat = Math.max(-85, Math.min(85, latitude));
  const x = ((clampedLon + 180) / 360) * width;
  const y = ((90 - clampedLat) / 180) * height;
  return { x: Math.round(x), y: Math.round(y) };
};

const AdminDashboard = () => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  
  const [stats, setStats] = useState({
    totalStudents: 0,
    activeStudents: 0,
    totalExams: 0,
    publishedExams: 0,
    pendingSubmissions: 0,
    totalSubmissions: 0
  });

  const [pendingResults, setPendingResults] = useState([]);
  const [allResults, setAllResults] = useState([]);
  const [resultsLoading, setResultsLoading] = useState(false);
  const [publishingId, setPublishingId] = useState(null);
  const [loginLogs, setLoginLogs] = useState([]);
  const [logsError, setLogsError] = useState(false);
  const [auditLogs, setAuditLogs] = useState([]);
  const [auditError, setAuditError] = useState(false);
  const [lateRequests, setLateRequests] = useState([]);
  const [requestsError, setRequestsError] = useState(false);
  const [supportTickets, setSupportTickets] = useState([]);
  const [ticketsError, setTicketsError] = useState(false);

  // Proctoring States
  const [activeSessions, setActiveSessions] = useState([]);
  const [proctorSelectedExamId, setProctorSelectedExamId] = useState('');
  const [monitoringStudent, setMonitoringStudent] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [remoteScreenStream, setRemoteScreenStream] = useState(null);
  const [remoteAudioStream, setRemoteAudioStream] = useState(null);
  const [hasLiveCamera, setHasLiveCamera] = useState(false);
  const [hasLiveScreen, setHasLiveScreen] = useState(false);
  const [hasLiveAudio, setHasLiveAudio] = useState(false);
  const [streamLayout, setStreamLayout] = useState('side-by-side'); // 'side-by-side' | 'screen-focus' | 'camera-focus'
  const [monitorStatus, setMonitorStatus] = useState("Connecting...");
  const [timeTick, setTimeTick] = useState(0);

  // Proctoring Unlock & Audio Mute States
  const [isStudentLocked, setIsStudentLocked] = useState(false);
  const [pendingUnlockRequest, setPendingUnlockRequest] = useState(false);
  const [lockedReason, setLockedReason] = useState("");
  const [isAudioMuted, setIsAudioMuted] = useState(true);

  const [globalViolations, setGlobalViolations] = useState([]);
  const [proctoringReportModal, setProctoringReportModal] = useState(null);
  const [reportLoading, setReportLoading] = useState(false);
  
  // Advanced Security Dashboard States (Persisted across reloads and route changes)
  const [activeTab, setActiveTab] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('tab') || sessionStorage.getItem('adminActiveTab') || 'overview';
  });

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [commandOpen, setCommandOpen] = useState(false);

  const handleTabChange = (newTab) => {
    setActiveTab(newTab);
    setMobileSidebarOpen(false);
    sessionStorage.setItem('adminActiveTab', newTab);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', newTab);
      window.history.replaceState({}, '', url.toString());
    } catch (_) {}
  };

  const handleAdminSignOut = async () => {
    try {
      await apiClient('/api/admin/logout', { method: 'POST' });
    } catch (_) {}
    clearInMemoryAuthTokens();
    [
      'adminToken',
      'admin_token',
      'sessionToken',
      'hrta_session_token',
      'role',
      'userId',
      'userEmail',
      'userName',
      'loginLogId',
      'adminActiveTab'
    ].forEach((k) => {
      sessionStorage.removeItem(k);
      localStorage.removeItem(k);
    });
    toast.success('Signed out of Executive Console.');
    navigate('/executive-access', { replace: true });
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    if (tabParam && tabParam !== activeTab) {
      setActiveTab(tabParam);
      sessionStorage.setItem('adminActiveTab', tabParam);
    }
  }, [window.location.search]);
  const [sessionsRoster, setSessionsRoster] = useState([]);
  const [intrusionAlerts, setIntrusionAlerts] = useState([]);
  const [signedAuditLogs, setSignedAuditLogs] = useState([]);
  const [isLogChainValid, setIsLogChainValid] = useState(true);
  const [keyStatus, setKeyStatus] = useState(null);
  const [mfaPin, setMfaPin] = useState("");
  const [superadminSecret, setSuperadminSecret] = useState("");
  const [isRotatorOpen, setIsRotatorOpen] = useState(false);
  const [loadingKeys, setLoadingKeys] = useState(false);
  const [verifyingChain, setVerifyingChain] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);

  // Dedicated HRTA AI Limits & Quotas State
  const [aiDefaultQuota, setAiDefaultQuota] = useState(30);
  const [aiLockedStudents, setAiLockedStudents] = useState([]);
  const [aiBatchOverrides, setAiBatchOverrides] = useState([]);
  const [aiStudentOverrides, setAiStudentOverrides] = useState([]);
  const [aiQuotaLoading, setAiQuotaLoading] = useState(false);
  const [overrideStudentId, setOverrideStudentId] = useState('');
  const [overrideLimit, setOverrideLimit] = useState(50);
  const [selectedBatchForQuota, setSelectedBatchForQuota] = useState('');
  const [batchQuotaValue, setBatchQuotaValue] = useState(40);

  // Dedicated Live Tracking & Global Threat Map Telemetry State
  const [telemetryEvents, setTelemetryEvents] = useState([]);
  const [telemetryActiveCount, setTelemetryActiveCount] = useState(0);
  const [telemetryLoading, setTelemetryLoading] = useState(false);
  const [telemetryFilter, setTelemetryFilter] = useState('ALL'); // 'ALL', 'CANDIDATE', 'ADMIN', 'PUBLIC'
  const [telemetrySearch, setTelemetrySearch] = useState('');
  const [selectedTraceNode, setSelectedTraceNode] = useState(null);
  const [copiedTraceId, setCopiedTraceId] = useState(null);
  const [mapProjectionMode, setMapProjectionMode] = useState('world'); // 'world' | 'india'
  const [telemetryMetrics, setTelemetryMetrics] = useState({
    totalOnline: 0,
    studentsCount: 0,
    visitorsCount: 0,
    adminsCount: 0,
    inExamCount: 0,
    routeDistribution: {}
  });

  // Unified Candidates & Exams states
  const [students, setStudents] = useState([]);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [studentSearch, setStudentSearch] = useState("");
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [showAddStudentModal, setShowAddStudentModal] = useState(false);
  const [showEditStudentModal, setShowEditStudentModal] = useState(false);
  const [savingStudent, setSavingStudent] = useState(false);
  const [studentImageFile, setStudentImageFile] = useState(null);
  const [studentImagePreview, setStudentImagePreview] = useState("");
  const [studentFormData, setStudentFormData] = useState({
    full_name: '',
    email: '',
    date_of_birth: '',
    phone: '',
    category: 'General'
  });
  
  const [showDeleteStudentModal, setShowDeleteStudentModal] = useState(false);
  const [studentToDelete, setStudentToDelete] = useState(null);
  const [deleteSecret, setDeleteSecret] = useState('');
  const [deleteOtp, setDeleteOtp] = useState('');

  const [exams, setExams] = useState([]);
  const [examsLoading, setExamsLoading] = useState(false);
  const [examSearch, setExamSearch] = useState("");

  // Batches Management States
  const [batches, setBatches] = useState([]);
  const [batchesLoading, setBatchesLoading] = useState(false);
  const [batchSearch, setBatchSearch] = useState("");
  const [showCreateBatchModal, setShowCreateBatchModal] = useState(false);
  const [creatingBatch, setCreatingBatch] = useState(false);
  const [newBatch, setNewBatch] = useState({
    title: '',
    class_name: 'Class 12',
    description: '',
    badge_text: 'NEW',
    join_code: '',
    thumbnail_url: 'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?w=800&auto=format&fit=crop&q=80',
    is_free: false,
    access_policy: 'passcode',
    price_rupees: '',
    currency: 'INR',
    tax_percent: '0',
    access_duration_days: ''
  });

  // Batch Vouchers & Payment Ledger States
  const [vouchers, setVouchers] = useState([]);
  const [vouchersLoading, setVouchersLoading] = useState(false);
  const [creatingVoucher, setCreatingVoucher] = useState(false);
  const [voucherForm, setVoucherForm] = useState({
    code: '',
    description: '',
    batch_id: '',
    discount_type: 'percent',
    discount_value: '25',
    max_uses: '50',
    per_student_limit: '1',
    min_order_rupees: '',
    expires_at: ''
  });
  const [adminPaymentOrders, setAdminPaymentOrders] = useState([]);
  const [adminPaymentOrdersLoading, setAdminPaymentOrdersLoading] = useState(false);

  // Assign Exam to Batch Modal State
  const [showAssignExamBatchModal, setShowAssignExamBatchModal] = useState(false);
  const [selectedBatchForExam, setSelectedBatchForExam] = useState(null);
  const [selectedExamIdToAssign, setSelectedExamIdToAssign] = useState('');
  const [selectedStudentForExamToAssign, setSelectedStudentForExamToAssign] = useState('');
  const [assigningExamToBatch, setAssigningExamToBatch] = useState(false);

  // Batch Announcement Modal State
  const [showBatchAnnouncementModal, setShowBatchAnnouncementModal] = useState(false);
  const [selectedBatchForAnnouncement, setSelectedBatchForAnnouncement] = useState(null);
  const [selectedStudentForAnnouncement, setSelectedStudentForAnnouncement] = useState('');
  const [batchAnnouncementForm, setBatchAnnouncementForm] = useState({ title: '', content: '' });
  const [postingBatchAnnouncement, setPostingBatchAnnouncement] = useState(false);

  // Edit Batch Modal State
  const [showEditBatchModal, setShowEditBatchModal] = useState(false);
  const [editingBatch, setEditingBatch] = useState(null);
  const [updatingBatch, setUpdatingBatch] = useState(false);

  // Batch Email Invite Broadcast Modal State
  const [showBatchEmailInviteModal, setShowBatchEmailInviteModal] = useState(false);
  const [selectedBatchForEmail, setSelectedBatchForEmail] = useState(null);
  const [batchEmailTarget, setBatchEmailTarget] = useState('all');
  const [batchEmailRecipients, setBatchEmailRecipients] = useState('');
  const [batchEmailCustomMsg, setBatchEmailCustomMsg] = useState('');
  const [sendingBatchEmail, setSendingBatchEmail] = useState(false);

  // Batch Study Material Modal State
  const [showBatchMaterialModal, setShowBatchMaterialModal] = useState(false);
  const [selectedBatchForMaterial, setSelectedBatchForMaterial] = useState(null);
  const [selectedStudentForMaterial, setSelectedStudentForMaterial] = useState('');
  const [batchMaterialForm, setBatchMaterialForm] = useState({ title: '', file_url: '', subject_category: 'General', file_type: 'PDF' });
  const [uploadingBatchMaterial, setUploadingBatchMaterial] = useState(false);

  // Assign Exam to Student states
  const [showAssignExamModal, setShowAssignExamModal] = useState(false);
  const [assignExamStudent, setAssignExamStudent] = useState(null);
  const [assignExamId, setAssignExamId] = useState('');
  const [assignExamCustomStart, setAssignExamCustomStart] = useState('');
  const [assignExamCustomEnd, setAssignExamCustomEnd] = useState('');
  const [assignExamNote, setAssignExamNote] = useState('');
  const [assigningExam, setAssigningExam] = useState(false);

  // Candidate Exam Access Requests State
  const [examAccessRequests, setExamAccessRequests] = useState([]);
  const [loadingAccessRequests, setLoadingAccessRequests] = useState(false);
  const [processingAccessReqId, setProcessingAccessReqId] = useState(null);

  // Student Applications Review System
  const [studentApplications, setStudentApplications] = useState([]);
  const [applicationsLoading, setApplicationsLoading] = useState(false);
  const [appStatusFilter, setAppStatusFilter] = useState('ALL');
  const [appSearchQuery, setAppSearchQuery] = useState('');
  const [selectedAppForDossier, setSelectedAppForDossier] = useState(null);
  const [selectedAppForApproval, setSelectedAppForApproval] = useState(null);
  const [selectedAppForRejection, setSelectedAppForRejection] = useState(null);
  const [approvalBatchId, setApprovalBatchId] = useState('');
  const [approvalNotes, setApprovalNotes] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [processingAppId, setProcessingAppId] = useState(null);

  // Batch Enrolled Students Inspector Modal
  const [showBatchStudentsModal, setShowBatchStudentsModal] = useState(false);
  const [selectedBatchForStudents, setSelectedBatchForStudents] = useState(null);
  const [batchEnrolledStudents, setBatchEnrolledStudents] = useState([]);
  const [loadingBatchStudents, setLoadingBatchStudents] = useState(false);

  // Direct Exam Access Pass Modal State
  const [showDirectAccessModal, setShowDirectAccessModal] = useState(false);
  const [directAccessStudent, setDirectAccessStudent] = useState(null);
  const [directAccessExamId, setDirectAccessExamId] = useState('');
  const [grantingDirectPass, setGrantingDirectPass] = useState(false);

  // Student Batch Assignment Modal
  const [showAssignBatchModal, setShowAssignBatchModal] = useState(false);
  const [studentForBatchAssignment, setStudentForBatchAssignment] = useState(null);
  const [batchToAssignId, setBatchToAssignId] = useState('');
  const [assigningStudentToBatch, setAssigningStudentToBatch] = useState(false);

  // Mail System states
  const [mailRecipients, setMailRecipients] = useState('');
  const [mailSubject, setMailSubject] = useState('');
  const [mailBody, setMailBody] = useState('');
  const [mailAttachments, setMailAttachments] = useState([]);
  const [sendingMail, setSendingMail] = useState(false);
  const [mailLogs, setMailLogs] = useState([]);
  const [showMailPreview, setShowMailPreview] = useState(false);
  const mailAttachInputRef = React.useRef(null);

  const loadMailTemplate = (type) => {
    if (type === 'announcement') {
      setMailSubject('[HRTA Announcement] Important Examination Updates & Schedule Notification');
      setMailBody(`Dear Candidate,

We are writing to inform you about important upcoming examination updates on the HRTA AEGIS Portal.

Key Instructions:
1. Please ensure your device, camera, and network connection are verified before the exam window starts.
2. Log into your HRTA Student Dashboard 15 minutes prior to the scheduled exam start time.
3. Keep your admit card details and official photo ID ready for verification.

For any assistance or support, please visit the HRTA Help Desk on your student dashboard.

Best regards,
Central Controller of Examinations
HRTA AEGIS`);
    } else if (type === 'result') {
      setMailSubject('[HRTA Scorecard] Official Examination Results & Performance Summary Published');
      setMailBody(`Dear Candidate,

Your official examination scorecard has been evaluated and published on the HRTA Testing Portal.

You can now view your comprehensive scorecard, question-wise analytics, and AI risk evaluation metrics by logging into your student dashboard.

Steps to access your scorecard:
1. Visit the HRTA Portal and log into your Student Account.
2. Navigate to "My Exams" -> "Completed Exams".
3. Click "View Official Scorecard".

Congratulations on completing your assessment!

Best regards,
Evaluation & Assessment Cell
HRTA AEGIS`);
    } else if (type === 'security') {
      setMailSubject('[HRTA Security Alert] Account Verification & Security Status Notice');
      setMailBody(`Dear User,

This is an automated security notice regarding your account activity on the HRTA AEGIS Portal.

If you recently requested password reset or logged in from a new browser/device, no action is required. If you did not initiate this activity, please immediately reach out to our security desk at ${SUPPORT_EMAIL || 'the official HRTA Support Desk (/contact)'}.

Stay vigilant and protect your credentials.

Best regards,
Cybersecurity & Infrastructure Wing
HRTA AEGIS`);
    }
  };

  // Firewall states
  const [firewallRules, setFirewallRules] = useState([]);
  const [firewallLoading, setFirewallLoading] = useState(false);
  const [blockIpInput, setBlockIpInput] = useState('');
  const [blockIpReason, setBlockIpReason] = useState('');
  const [blockingIp, setBlockingIp] = useState(false);
  const [firewallSearch, setFirewallSearch] = useState('');

  // Real-time Telemetry states (null until fetched from backend — zero synthetic baselines)
  const [telemetry, setTelemetry] = useState({ cpu: null, ram: { used: null, total: null }, avgLatencyMs: null, dbConnections: null, uptime: null });

  // Generated Token
  const [generatedToken, setGeneratedToken] = useState(null);
  const [generatingToken, setGeneratingToken] = useState(false);

  // Exam creation form states
  const [showAddExamModal, setShowAddExamModal] = useState(false);
  const [showEditExamModal, setShowEditExamModal] = useState(false);
  const [editingExam, setEditingExam] = useState(null);
  const [savingEditExam, setSavingEditExam] = useState(false);
  const [editExamFormData, setEditExamFormData] = useState({
    title: '',
    description: '',
    subject: 'Physics',
    duration_minutes: 180,
    total_marks: 100,
    correct_marks: 4,
    negative_marks: 1,
    passing_percentage: 33,
    start_datetime: '',
    end_datetime: '',
    status: 'draft',
    enable_proctoring: true,
    enable_ai_proctoring: true,
    strict_mode: true
  });
  const [examVisibilityMode, setExamVisibilityMode] = useState('lifetime');
  const [savingExam, setSavingExam] = useState(false);
  const [examFormData, setExamFormData] = useState({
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
    total_marks: '',
    enable_proctoring: true,
    enable_ai_proctoring: true,
    strict_mode: true
  });

  // Search everywhere query
  const [globalSearchQuery, setGlobalSearchQuery] = useState("");

  const getDaysUntilRotation = () => {
    if (!keyStatus?.nextRotation) return 120;
    const diff = new Date(keyStatus.nextRotation).getTime() - Date.now();
    const days = Math.ceil(diff / (1000 * 60 * 60 * 24));
    return days > 0 ? days : 0;
  };

  const handleVerifyChain = async () => {
    setVerifyingChain(true);
    toast.info("Performing cryptographic signature audits across audit log ledger...");
    try {
      await loadSecurityData();
      toast.success("Cryptographic integrity audit verification completed.");
    } catch (err) {
      toast.error("Integrity check failed.");
    } finally {
      setVerifyingChain(false);
    }
  };

  // SOC Operations Center States & Actions
  const [socScanning, setSocScanning] = useState(false);
  const [socScanResult, setSocScanResult] = useState(null);
  const [dbAuditResult, setDbAuditResult] = useState(null);
  const [dbAuditLoading, setDbAuditLoading] = useState(false);

  const getAdminHeaders = async () => {
    const token = await getAuthToken();
    const loginLogId = sessionStorage.getItem('loginLogId') || 'HRTA_ADMIN_SESSION';
    const dynamicCsrf = await generateDynamicCsrf(token || 'admin_dashboard');

    return {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
      'x-admin-token': token,
      'X-Session-ID': loginLogId,
      'X-HRTA-CSRF': '1',
      'X-CSRF-Token': dynamicCsrf
    };
  };

  const handleRunSocScan = async () => {
    setSocScanning(true);
    toast.info("Initializing child process dependency scanning...");
    try {
      const headers = await getAdminHeaders();
      const response = await fetch(`${API_BASE_URL}/api/admin/security/run-dependency-scan`, {
        method: 'POST',
        headers
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to run scan');
      setSocScanResult(data);
      toast.success("Security dependency & package CVE scan completed.");
    } catch (err) {
      toast.error("Vulnerability scan failed: " + err.message);
    } finally {
      setSocScanning(false);
    }
  };

  const handleRunDbAudit = async () => {
    setDbAuditLoading(true);
    toast.info("Auditing table access Row Level Security rules...");
    try {
      const headers = await getAdminHeaders();
      const response = await fetch(`${API_BASE_URL}/api/admin/security/db-audit`, {
        headers: { 'Authorization': headers['Authorization'] }
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to audit database');
      setDbAuditResult(data.tables);
      toast.success("Database Row Level Security (RLS) integrity checked.");
    } catch (err) {
      toast.error("Database audit failed: " + err.message);
    } finally {
      setDbAuditLoading(false);
    }
  };

  const proctorChannelsRef = useRef({});

  const peerConnectionRef = useRef(null);
  const livekitRoomRef = useRef(null);
  const proctorChannelRef = useRef(null);
  const connectIntervalRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const monitoringSessionIdRef = useRef(null);
  const videoRef = useRef(null);
  const screenVideoRef = useRef(null);
  const audioRef = useRef(null);
  const ownKeyPairRef = useRef(null);
  const sharedKeyRef = useRef(null);
  const pollIntervalRef = useRef(null);
  const lastStudentPubkeyRef = useRef(null);

  // Stop monitoring and close WebRTC peer connection
  const stopMonitoring = async () => {
    if (monitoringStudent) {
      // Log audit event: ADMIN_MONITOR_STOP
      try {
        const adminId = sessionStorage.getItem('userId');
        const adminRole = sessionStorage.getItem('role') || 'admin';
        const adminEmail = sessionStorage.getItem('userEmail') || 'Administrator';
        const token = await getAuthToken();
        const loginLogId = sessionStorage.getItem('loginLogId') || '';
        const dynamicCsrf = await generateDynamicCsrf(token || 'admin_monitor');

        fetch(`${API_BASE_URL}/api/audit-log`, {
          method: 'POST',
          credentials: 'include',
          headers: { 
            'Content-Type': 'application/json',
            'X-HRTA-CSRF': '1',
            'X-CSRF-Token': dynamicCsrf,
            'Authorization': `Bearer ${token}`,
            'X-Session-ID': loginLogId
          },
          body: JSON.stringify({
            userId: adminId || 'Unknown',
            userRole: adminRole,
            displayName: adminEmail,
            action: 'ADMIN_MONITOR_STOP',
            details: {
              monitored_student_id: monitoringStudent.student_id,
              monitored_student_name: monitoringStudent.students?.full_name,
              exam_id: monitoringStudent.exam_id,
              exam_title: monitoringStudent.exams?.title
            }
          })
        }).catch(err => console.warn("Failed to audit ADMIN_MONITOR_STOP:", err));
      } catch (logErr) {
        console.warn("Failed to audit ADMIN_MONITOR_STOP:", logErr);
      }
    }

    monitoringSessionIdRef.current = null;

    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }

    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }

    if (connectIntervalRef.current) {
      clearInterval(connectIntervalRef.current);
      connectIntervalRef.current = null;
    }

    lastStudentPubkeyRef.current = null;

    // Call backend to clear the signaling session
    if (monitoringStudent) {
      const studentId = monitoringStudent.student_id;
      getAuthToken().then(async (token) => {
        const dynamicCsrf = await generateDynamicCsrf(token || 'admin_signal_clear');
        fetch(`${API_BASE_URL}/api/webrtc-signal/clear`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-HRTA-CSRF': '1',
            'X-CSRF-Token': dynamicCsrf,
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({ studentId })
        }).catch(err => console.warn("Failed to clear signaling backend session:", err));
      });
    }

    if (peerConnectionRef.current) {
      peerConnectionRef.current.close();
      peerConnectionRef.current = null;
    }
    if (livekitRoomRef.current) {
      try { livekitRoomRef.current.disconnect(); } catch (_) {}
      livekitRoomRef.current = null;
    }

    if (videoRef.current) videoRef.current.srcObject = null;
    if (screenVideoRef.current) screenVideoRef.current.srcObject = null;
    if (audioRef.current) audioRef.current.srcObject = null;

    setMonitoringStudent(null);
    setRemoteStream(null);
    setRemoteScreenStream(null);
    setRemoteAudioStream(null);
    setHasLiveCamera(false);
    setHasLiveScreen(false);
    setHasLiveAudio(false);
    setMonitorStatus("Connecting...");
    setIsStudentLocked(false);
    setPendingUnlockRequest(false);
    setLockedReason("");
    setIsAudioMuted(true);
  };

  // Start monitoring student live camera feed
  const startMonitoring = async (session) => {
    stopMonitoring();

    monitoringSessionIdRef.current = session.student_id;
    setMonitoringStudent(session);
    setMonitorStatus("Initializing...");

    // Retrieve authentication token at root function scope
    let token = await getAuthToken();

    // Log audit event: ADMIN_MONITOR_START
    try {
      const adminId = sessionStorage.getItem('userId');
      const adminRole = sessionStorage.getItem('role') || 'admin';
      const adminEmail = sessionStorage.getItem('userEmail') || 'Administrator';
      const loginLogId = sessionStorage.getItem('loginLogId') || '';

      fetch(`${API_BASE_URL}/api/audit-log`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-Session-ID': loginLogId
        },
        body: JSON.stringify({
          userId: adminId || 'Unknown',
          userRole: adminRole,
          displayName: adminEmail,
          action: 'ADMIN_MONITOR_START',
          details: {
            monitored_student_id: session.student_id,
            monitored_student_name: session.students?.full_name,
            exam_id: session.exam_id,
            exam_title: session.exams?.title
          }
        })
      }).catch(err => console.warn("Failed to audit ADMIN_MONITOR_START:", err));
    } catch (logErr) {
      console.warn("Failed to audit ADMIN_MONITOR_START:", logErr);
    }

    const studentId = session.student_id;
    let livekitConnected = false;

    // 1. Attempt Instant LiveKit SFU Connection (Sub-second low latency relay)
    try {
      const lkHeaders = {
        'Content-Type': 'application/json',
        'X-HRTA-CSRF': '1'
      };
      if (token) {
        lkHeaders['Authorization'] = `Bearer ${token}`;
        lkHeaders['x-admin-token'] = token;
      }
      const lkResp = await fetch(`${API_BASE_URL}/api/webrtc/livekit-token`, {
        method: 'POST',
        credentials: 'include',
        headers: lkHeaders,
        body: JSON.stringify({
          examId: session.exam_id,
          studentId: session.student_id
        })
      });

      if (lkResp.ok) {
        const lkData = await lkResp.json();
        if (lkData.token && lkData.url) {
          setMonitorStatus("Connecting (LiveKit)...");
          const lkRoom = new Room({
            adaptiveStream: true,
            dynacast: true
          });

          const isTargetStudentParticipant = (participant) => {
            if (!participant || !studentId) return false;
            const identLower = String(participant.identity || '').toLowerCase();
            if (identLower.startsWith('admin_') || identLower.startsWith('superadmin_')) return false;
            const studentIdLower = String(studentId || '').toLowerCase();
            const appIdLower = String(session.students?.application_id || '').toLowerCase();
            const rollLower = String(session.students?.roll_no || '').toLowerCase();
            return (
              identLower.includes(studentIdLower) ||
              (appIdLower && identLower.includes(appIdLower)) ||
              (rollLower && identLower.includes(rollLower))
            );
          };

          const syncTargetParticipantSubscriptions = (participant) => {
            if (!participant) return;
            const isTarget = isTargetStudentParticipant(participant);
            for (const pub of participant.trackPublications.values()) {
              if (typeof pub.setSubscribed === 'function') {
                if (isTarget && !pub.isSubscribed) {
                  pub.setSubscribed(true);
                } else if (!isTarget && pub.isSubscribed) {
                  pub.setSubscribed(false);
                }
              }
            }
          };

          const attachRemoteTrack = (track, publication, participant) => {
            if (participant && studentId && !isTargetStudentParticipant(participant)) {
              return; // Media belongs to another candidate in the same canonical exam room
            }
            console.log(`[HRTA LiveKit] Subscribed remote track: ${track.kind} (${publication?.trackName || 'media'})`);
            if (track.kind === Track.Kind.Video) {
              const trackName = (publication?.trackName || '').toLowerCase();
              const isScreen = trackName.includes('screen') || publication?.source === Track.Source.ScreenShare;
              if (isScreen) {
                setHasLiveScreen(true);
                if (screenVideoRef.current) {
                  screenVideoRef.current.muted = true;
                  screenVideoRef.current.defaultMuted = true;
                  screenVideoRef.current.playsInline = true;
                  track.attach(screenVideoRef.current);
                  screenVideoRef.current.play().catch(() => {});
                }
                setRemoteScreenStream(new MediaStream([track.mediaStreamTrack]));
              } else {
                setHasLiveCamera(true);
                if (videoRef.current) {
                  videoRef.current.muted = true;
                  videoRef.current.defaultMuted = true;
                  videoRef.current.playsInline = true;
                  track.attach(videoRef.current);
                  videoRef.current.play().catch(() => {});
                }
                setRemoteStream(new MediaStream([track.mediaStreamTrack]));
              }
            } else if (track.kind === Track.Kind.Audio) {
              setHasLiveAudio(true);
              if (audioRef.current) {
                audioRef.current.playsInline = true;
                audioRef.current.muted = isAudioMuted;
                track.attach(audioRef.current);
                audioRef.current.play().catch(() => {});
              }
              setRemoteAudioStream(new MediaStream([track.mediaStreamTrack]));
            }
            setMonitorStatus("Live");
          };

          lkRoom.on(RoomEvent.ParticipantConnected, (participant) => {
            syncTargetParticipantSubscriptions(participant);
          });

          lkRoom.on(RoomEvent.TrackPublished, (publication, participant) => {
            if (isTargetStudentParticipant(participant) && typeof publication.setSubscribed === 'function') {
              publication.setSubscribed(true);
            }
          });

          lkRoom.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
            attachRemoteTrack(track, publication, participant);
          });

          lkRoom.on(RoomEvent.TrackUnsubscribed, (track, publication, participant) => {
            track.detach();
            if (participant && isTargetStudentParticipant(participant)) {
              if (track.kind === Track.Kind.Audio) {
                setHasLiveAudio(false);
              } else if (track.kind === Track.Kind.Video) {
                const trackName = (publication?.trackName || '').toLowerCase();
                const isScreen = trackName.includes('screen') || publication?.source === Track.Source.ScreenShare;
                if (isScreen) setHasLiveScreen(false);
                else setHasLiveCamera(false);
              }
            }
          });

          lkRoom.on(RoomEvent.Disconnected, () => {
            console.warn("[HRTA LiveKit] Admin room disconnected.");
            if (livekitRoomRef.current === lkRoom) {
              livekitRoomRef.current = null;
            }
            setMonitorStatus("Disconnected (LiveKit)");
          });

          // Selective subscription: do NOT auto-subscribe to all other candidates in exam room
          await lkRoom.connect(lkData.url, lkData.token, { autoSubscribe: false });
          if (monitoringSessionIdRef.current !== studentId) {
            try { lkRoom.disconnect(); } catch (_) {}
            return;
          }
          livekitRoomRef.current = lkRoom;
          livekitConnected = true;
          console.log("[HRTA LiveKit] Connected to LiveKit room (selective subscribe):", lkData.room);

          // Subscribe ONLY to the target student's tracks
          for (const participant of lkRoom.remoteParticipants.values()) {
            syncTargetParticipantSubscriptions(participant);
            if (isTargetStudentParticipant(participant)) {
              for (const pub of participant.trackPublications.values()) {
                if (pub.track) {
                  attachRemoteTrack(pub.track, pub, participant);
                }
              }
            }
          }
        }
      }
    } catch (lkErr) {
      console.warn("[HRTA LiveKit] LiveKit connection attempt skipped/failed, using P2P fallback:", lkErr.message);
    }

    // ── P2P Fallback Block: Only runs when LiveKit is NOT connected ──
    if (!livekitConnected) {
      if (monitoringSessionIdRef.current !== studentId) return;

      // Generate own ECDH key pair for E2E signaling encryption
      const keyPair = await generateECDHKeyPair();
      ownKeyPairRef.current = keyPair;
      const jwkPub = await exportPublicKey(keyPair.publicKey);

      // Register admin public key & check if student public key is available
      try {
        const regResp = await fetch(`${API_BASE_URL}/api/webrtc-signal/admin-pubkey`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({ studentId, pubkey: jwkPub })
        });
        if (regResp.ok) {
          const regData = await regResp.json();
          if (regData.studentPubkey) {
            console.log("[HRTA Proctor] E2E shared key derived initially on admin.");
            const peerKey = await importPeerPublicKey(regData.studentPubkey);
            sharedKeyRef.current = await deriveSharedKey(keyPair.privateKey, peerKey);
            lastStudentPubkeyRef.current = typeof regData.studentPubkey === 'string' ? regData.studentPubkey : JSON.stringify(regData.studentPubkey);
          }
        }
      } catch (regErr) {
        console.warn("[HRTA Proctor] Failed to register admin public key initially. Polling will retry.", regErr);
      }

      // Mark admin as connected
      try {
        await fetch(`${API_BASE_URL}/api/webrtc-signal/admin-connected`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({ studentId })
        });
      } catch (connErr) {
        console.warn("[HRTA Proctor] Failed to send admin connected signal:", connErr);
      }

      let iceServers = [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" },
        { urls: "stun:stun2.l.google.com:19302" }
      ];

      try {
        const configResp = await fetch(`${API_BASE_URL}/api/webrtc-config`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (configResp.ok) {
          const configData = await configResp.json();
          if (configData && configData.iceServers && configData.iceServers.length > 0) {
            iceServers = configData.iceServers;
          }
        }
      } catch (configErr) {
        console.warn("[HRTA Proctor] Failed to fetch WebRTC config, using STUN fallback:", configErr);
      }

      const iceCandidateQueue = [];

      const createAdminPeerConnection = () => {
        if (peerConnectionRef.current) {
          try { peerConnectionRef.current.close(); } catch (_) {}
          peerConnectionRef.current = null;
        }
        const pc = new RTCPeerConnection({ iceServers });
        peerConnectionRef.current = pc;
        console.log("[HRTA Proctor] Admin RTCPeerConnection created with WebRTC config.");

        pc.ontrack = (event) => {
          console.log(`[HRTA Proctor] Remote track received (${event.track?.kind}, label=${event.track?.label})`);

          if (event.track?.kind === 'video') {
            const stream = event.streams && event.streams[0] ? event.streams[0] : new MediaStream([event.track]);
            const label = (event.track?.label || '').toLowerCase();
            const streamId = (event.streams?.[0]?.id || '').toLowerCase();
            const isScreen = label.includes('screen') || label.includes('window') || label.includes('display') || label.includes('desktop') || streamId.includes('screen');

            if (isScreen) {
              console.log("[HRTA Proctor] Screen stream attached to monitor");
              setRemoteScreenStream(stream);
              setHasLiveScreen(true);
              if (screenVideoRef.current) {
                screenVideoRef.current.srcObject = stream;
                screenVideoRef.current.play().catch(() => {});
              }
            } else {
              console.log("[HRTA Proctor] Webcam stream attached to monitor");
              setRemoteStream(stream);
              setHasLiveCamera(true);
              if (videoRef.current) {
                videoRef.current.srcObject = stream;
                videoRef.current.play().catch(() => {});
              }
            }
          } else if (event.track?.kind === 'audio') {
            console.log("[HRTA Proctor] Audio stream attached to player");
            const aStream = event.streams && event.streams[0] ? event.streams[0] : new MediaStream([event.track]);
            setRemoteAudioStream(aStream);
            setHasLiveAudio(true);
            if (audioRef.current) {
              audioRef.current.srcObject = aStream;
              audioRef.current.play().catch(e => console.warn("Audio autoplay notification:", e.message));
            }
          }
          setMonitorStatus("Live");
        };

        pc.onicecandidate = async (event) => {
          if (event.candidate && sharedKeyRef.current) {
            try {
              const encryptedCand = await encryptPayload(event.candidate, sharedKeyRef.current);
              fetch(`${API_BASE_URL}/api/webrtc-signal/admin-ice`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ studentId, candidate: encryptedCand })
              }).catch(e => console.warn("Failed to send admin ICE candidate:", e));
            } catch (err) {
              console.warn("Failed to encrypt/send admin ICE candidate:", err);
            }
          }
        };

        pc.oniceconnectionstatechange = () => {
          console.log("WebRTC iceConnectionState changed:", pc.iceConnectionState);
          if (peerConnectionRef.current !== pc || monitoringSessionIdRef.current !== studentId) return;
          if (pc.iceConnectionState === "disconnected" || pc.iceConnectionState === "failed") {
            setMonitorStatus("Reconnecting...");
            if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
            reconnectTimerRef.current = setTimeout(() => {
              if (monitoringSessionIdRef.current !== studentId) return;
              console.log("Auto-reconnecting WebRTC live stream...");
              startMonitoring(session);
            }, 3000);
          } else if (pc.iceConnectionState === "closed") {
            setMonitorStatus("Disconnected");
          }
        };

        return pc;
      };

      createAdminPeerConnection();

      // Send instant join request signal to active student channel
      const channel = proctorChannelsRef.current[studentId];
      if (channel) {
        channel.send({
          type: 'broadcast',
          event: 'signal',
          payload: {
            type: 'VIEWER_JOIN_REQUEST',
            adminPubkey: jwkPub
          }
        }).catch(err => console.warn("Failed to broadcast VIEWER_JOIN_REQUEST:", err));
      }

      // Poll signaling relay interval
      let pollInFlight = false;
      pollIntervalRef.current = setInterval(async () => {
        if (pollInFlight || monitoringSessionIdRef.current !== studentId) return;
        pollInFlight = true;
        try {
          // 1. Resolve shared key if not done
          if (!sharedKeyRef.current) {
            const regResp = await fetch(`${API_BASE_URL}/api/webrtc-signal/admin-pubkey`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
              },
              body: JSON.stringify({ studentId, pubkey: jwkPub })
            });
            if (!regResp.ok) return;
            const regData = await regResp.json();
            if (regData.studentPubkey) {
              console.log("[HRTA Proctor] E2E shared key derived on admin from poll.");
              const peerKey = await importPeerPublicKey(regData.studentPubkey);
              sharedKeyRef.current = await deriveSharedKey(ownKeyPairRef.current.privateKey, peerKey);
              lastStudentPubkeyRef.current = typeof regData.studentPubkey === 'string' ? regData.studentPubkey : JSON.stringify(regData.studentPubkey);
            } else {
              return; // wait for student public key
            }
          }

          // Notify student that admin is connected
          fetch(`${API_BASE_URL}/api/webrtc-signal/admin-connected`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ studentId })
          }).catch(() => {});

          // 2. Poll student's signal queue (SDP Offer and student ICE candidates)
          const pollResp = await fetch(`${API_BASE_URL}/api/webrtc-signal/poll-admin?studentId=${encodeURIComponent(studentId)}`, {
            headers: {
              'Authorization': `Bearer ${token}`
            }
          });
          if (!pollResp.ok) return;
          const pollData = await pollResp.json();

          // Self-healing: Check if student public key changed (indicates student reloaded page or resumed)
          const currentStudentPubStr = pollData.studentPubkey ? (typeof pollData.studentPubkey === 'string' ? pollData.studentPubkey : JSON.stringify(pollData.studentPubkey)) : null;
          if (currentStudentPubStr && currentStudentPubStr !== lastStudentPubkeyRef.current) {
            console.log("[HRTA Proctor] Student public key changed on reconnect; resetting PeerConnection.");
            lastStudentPubkeyRef.current = currentStudentPubStr;
            iceCandidateQueue.length = 0;

            try {
              const peerKey = await importPeerPublicKey(pollData.studentPubkey);
              sharedKeyRef.current = await deriveSharedKey(ownKeyPairRef.current.privateKey, peerKey);
            } catch (e) {
              console.error("[HRTA Proctor] Failed to derive new shared key:", e);
              sharedKeyRef.current = null;
            }

            // Recreate fresh RTCPeerConnection so the new SDP offer from student is accepted
            createAdminPeerConnection();
          }

          // Process SDP Offer
          if (pollData.offer && peerConnectionRef.current && sharedKeyRef.current) {
            if (!peerConnectionRef.current.remoteDescription) {
              const decryptedOffer = await decryptPayload(pollData.offer, sharedKeyRef.current);
              console.log(`[HRTA Proctor] Decrypted SDP_OFFER received from student.`);
              setMonitorStatus("Connecting...");
              await peerConnectionRef.current.setRemoteDescription(new RTCSessionDescription(decryptedOffer));

              console.log("[HRTA Proctor] Creating SDP_ANSWER...");
              const answer = await peerConnectionRef.current.createAnswer();
              await peerConnectionRef.current.setLocalDescription(answer);

              console.log("[HRTA Proctor] Sending encrypted SDP_ANSWER to student...");
              const encryptedAns = await encryptPayload(answer, sharedKeyRef.current);
              await fetch(`${API_BASE_URL}/api/webrtc-signal/answer`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ studentId, answer: encryptedAns })
              });

              // Process queued ICE candidates
              while (iceCandidateQueue.length > 0) {
                const cand = iceCandidateQueue.shift();
                if (cand) {
                  await peerConnectionRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(e =>
                    console.warn("Error processing queued ICE candidate:", e)
                  );
                }
              }
            }
          }

          // Process student ICE candidates
          if (pollData.studentCandidates && pollData.studentCandidates.length > 0 && peerConnectionRef.current && sharedKeyRef.current) {
            for (const encryptedCand of pollData.studentCandidates) {
              const decryptedCand = await decryptPayload(encryptedCand, sharedKeyRef.current);
              if (peerConnectionRef.current.remoteDescription) {
                await peerConnectionRef.current.addIceCandidate(new RTCIceCandidate(decryptedCand));
              } else {
                iceCandidateQueue.push(decryptedCand);
              }
            }
          }
        } catch (err) {
          console.warn("[HRTA Proctor] Error in admin poll signaling loop:", err);
        } finally {
          pollInFlight = false;
        }
      }, 5000);
    } // end if (!livekitConnected) P2P fallback block
  };

  // Bind remote stream to video element
  // Bind remote webcam stream to video element
  useEffect(() => {
    if (videoRef.current && remoteStream) {
      videoRef.current.srcObject = remoteStream;
      videoRef.current.play().catch(() => {});
    }
  }, [remoteStream]);

  // Bind remote screen stream to screen video element
  useEffect(() => {
    if (screenVideoRef.current && remoteScreenStream) {
      screenVideoRef.current.srcObject = remoteScreenStream;
      screenVideoRef.current.play().catch(() => {});
    }
  }, [remoteScreenStream]);

  // Bind remote audio stream to audio element
  useEffect(() => {
    if (audioRef.current && remoteAudioStream) {
      audioRef.current.srcObject = remoteAudioStream;
      audioRef.current.play().catch(() => {});
    }
  }, [remoteAudioStream]);

  // Bind audio mute state programmatically & unlock LiveKit audio playback on unmute
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = isAudioMuted;
      if (!isAudioMuted) {
        audioRef.current.play().catch(() => {});
      }
    }
    if (!isAudioMuted && livekitRoomRef.current) {
      livekitRoomRef.current.startAudio().catch(() => {});
    }
    if (videoRef.current) {
      videoRef.current.muted = true; // prevent audio echo in video tag
    }
  }, [isAudioMuted]);

  // Handle Approve Unlock command
  const handleApproveUnlock = async () => {
    if (!monitoringStudent) return;
    
    // 1. Update status in database proctor_locks via backend API
    try {
      const headers = await getAdminHeaders();
      await fetch(`${API_BASE_URL}/api/admin/proctor-locks/approve`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          studentId: monitoringStudent.student_id,
          examId: monitoringStudent.exam_id
        })
      });
    } catch (dbErr) {
      console.warn("Error updating lock status to approved in DB:", dbErr);
    }

    // 2. Send signaling approve
    if (proctorChannelRef.current) {
      try {
        await proctorChannelRef.current.send({
          type: "broadcast",
          event: "signal",
          payload: { type: "UNLOCK_APPROVED", sender: "admin" }
        });
        toast.success("Unlock command broadcasted successfully.");
      } catch (err) {
        console.warn("Failed to broadcast approve signal:", err);
        toast.error("Failed to broadcast unlock command.");
      }
    }

    // 2. Log admin audit event
    try {
      const adminId = sessionStorage.getItem('userId');
      const adminRole = sessionStorage.getItem('role') || 'admin';
      const adminEmail = sessionStorage.getItem('userEmail') || 'Administrator';
      const token = await getAuthToken();
      const loginLogId = sessionStorage.getItem('loginLogId') || '';

      await fetch(`${API_BASE_URL}/api/audit-log`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-Session-ID': loginLogId
        },
        body: JSON.stringify({
          userId: adminId || 'Unknown',
          userRole: adminRole,
          displayName: adminEmail,
          action: 'ADMIN_UNLOCK_APPROVED',
          details: {
            monitored_student_id: monitoringStudent.student_id,
            monitored_student_name: monitoringStudent.students?.full_name,
            exam_id: monitoringStudent.exam_id,
            exam_title: monitoringStudent.exams?.title
          }
        })
      });
    } catch (logErr) {
      console.warn("Failed to audit ADMIN_UNLOCK_APPROVED:", logErr);
    }

    // 3. Clear local states
    setIsStudentLocked(false);
    setPendingUnlockRequest(false);
    setLockedReason("");
  };

  // Handle Reject Unlock command
  const handleRejectUnlock = async () => {
    if (!monitoringStudent) return;
    
    // 1. Send signaling reject
    if (proctorChannelRef.current) {
      try {
        await proctorChannelRef.current.send({
          type: "broadcast",
          event: "signal",
          payload: { type: "UNLOCK_REJECTED", sender: "admin" }
        });
      } catch (err) {
        console.warn("Failed to broadcast reject signal:", err);
      }
    }

    // 2. Perform DB update via secure backend API
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/proctor-locks/reject`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          studentId: monitoringStudent.student_id,
          examId: monitoringStudent.exam_id,
          examResultId: monitoringStudent.id
        })
      });
      if (!res.ok) throw new Error("Server error");
      toast.error("Unlock request rejected. Candidate is blocked and marked as failed.");
    } catch (dbErr) {
      console.error("Error updating exam_results status to blocked:", dbErr);
      toast.error("Failed to block exam result directly in database, but rejection signal was sent.");
    }

    // 3. Clear local monitoring / lock state
    setIsStudentLocked(false);
    setPendingUnlockRequest(false);
    setLockedReason("");
  };

  // Clean up if monitored student is no longer active (submitted or left)
  useEffect(() => {
    if (monitoringStudent) {
      const isStillActive = activeSessions.some(
        (session) => session.student_id === monitoringStudent.student_id
      );
      if (!isStillActive) {
        stopMonitoring();
      }
    }
  }, [activeSessions, monitoringStudent]);

  // Timer tick effect for updating live start_time duration string
  useEffect(() => {
    const timerTick = setInterval(() => {
      setTimeTick(t => t + 1);
    }, 1000);
    return () => clearInterval(timerTick);
  }, []);

  // Dynamic subscription to active student proctoring channels (safely throttled)
  useEffect(() => {
    // Only establish Realtime channels if proctoring tab is active
    if (activeTab !== 'proctoring') {
      Object.keys(proctorChannelsRef.current).forEach((studentId) => {
        try {
          supabase.removeChannel(proctorChannelsRef.current[studentId]);
        } catch (_) {}
        delete proctorChannelsRef.current[studentId];
      });
      return;
    }

    const activeStudentIds = activeSessions.map(s => s.student_id).filter(Boolean);
    
    // Unsubscribe from channels that are no longer active
    Object.keys(proctorChannelsRef.current).forEach((studentId) => {
      if (!activeStudentIds.includes(studentId)) {
        try {
          supabase.removeChannel(proctorChannelsRef.current[studentId]);
        } catch (_) {}
        delete proctorChannelsRef.current[studentId];
      }
    });

    // Subscribe to new active channels (cap at 10 to protect WebSocket limit)
    const candidatesToSubscribe = activeSessions.slice(0, 10);
    candidatesToSubscribe.forEach((session) => {
      const studentId = session.student_id;
      if (studentId && !proctorChannelsRef.current[studentId]) {
        try {
          const channelName = `exam_proctor_${studentId}`;
          const channel = supabase.channel(channelName);
          
          channel.on("broadcast", { event: "signal" }, async ({ payload }) => {
            const { type, sender, data } = payload || {};
            if (sender === "student") {
              if (type === "PROCTORING_VIOLATION" || type === "UNLOCK_REQUEST") {
                setGlobalViolations(prev => {
                  const existingIdx = prev.findIndex(v => v.studentId === studentId);
                  const newViolation = {
                    id: Date.now() + Math.random().toString(),
                    studentId: studentId,
                    studentName: data?.studentName || session.students?.full_name || "Unknown Candidate",
                    examName: session.exams?.title || "Exam",
                    reason: data?.reason || "Violation detected",
                    type: type,
                    timestamp: new Date().toISOString(),
                    examResultId: session.id,
                    session: session
                  };
                  
                  if (existingIdx > -1) {
                    const updated = [...prev];
                    updated[existingIdx] = newViolation;
                    return updated;
                  } else {
                    return [newViolation, ...prev];
                  }
                });

                if (type === "PROCTORING_VIOLATION") {
                  toast.error(`Violation: ${data?.reason || "Exam Locked"} by ${session.students?.full_name || "Student"}`);
                } else {
                  toast.warning(`Unlock requested by ${session.students?.full_name || "Student"}`);
                }
              }
            }
          });
          
          channel.subscribe((status, err) => {
            if (status === 'CHANNEL_ERROR' || err) {
              console.warn(`[Realtime Socket] ${channelName} status:`, status);
            }
          });
          proctorChannelsRef.current[studentId] = channel;
        } catch (subErr) {
          console.warn('[Realtime Socket] Failed to subscribe to channel:', subErr.message);
        }
      }
    });
  }, [activeSessions, activeTab]);

  // Clean up all dynamically subscribed channels on component unmount
  useEffect(() => {
    return () => {
      Object.keys(proctorChannelsRef.current).forEach((studentId) => {
        supabase.removeChannel(proctorChannelsRef.current[studentId]);
      });
      proctorChannelsRef.current = {};
    };
  }, []);

  const handleGlobalApproveUnlock = async (violation) => {
    const { studentId, examId, examResultId } = violation;
    const channelName = `exam_proctor_${studentId}`;
    
    let channel = proctorChannelsRef.current[studentId];
    if (!channel) {
      channel = supabase.channel(channelName);
      await channel.subscribe();
      proctorChannelsRef.current[studentId] = channel;
    }

    // 1. Update status in database proctor_locks via backend API
    try {
      const headers = await getAdminHeaders();
      await fetch(`${API_BASE_URL}/api/admin/proctor-locks/approve`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ studentId, examId })
      });
    } catch (dbErr) {
      console.warn("Error updating lock status to approved in DB:", dbErr);
    }

    // 2. Send real-time signaling command
    try {
      await channel.send({
        type: "broadcast",
        event: "signal",
        payload: { type: "UNLOCK_APPROVED", sender: "admin" }
      });
      toast.success(`Unlock command approved for ${violation.studentName}`);
    } catch (err) {
      console.warn("Failed to send unlock approved signal:", err);
      toast.error("Failed to broadcast unlock command.");
    }

    setGlobalViolations(prev => prev.filter(v => v.studentId !== studentId));
  };

  const handleGlobalRejectUnlock = async (violation) => {
    const { studentId, examId, examResultId } = violation;
    const channelName = `exam_proctor_${studentId}`;
    
    let channel = proctorChannelsRef.current[studentId];
    if (!channel) {
      channel = supabase.channel(channelName);
      await channel.subscribe();
      proctorChannelsRef.current[studentId] = channel;
    }

    // 1. Send real-time signaling command
    try {
      await channel.send({
        type: "broadcast",
        event: "signal",
        payload: { type: "UNLOCK_REJECTED", sender: "admin" }
      });
      toast.error(`Rejection sent for ${violation.studentName}`);
    } catch (err) {
      console.warn("Failed to send unlock rejected signal:", err);
    }

    // 2. Perform DB update via backend API
    try {
      const headers = await getAdminHeaders();
      await fetch(`${API_BASE_URL}/api/admin/proctor-locks/reject`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ studentId, examId, examResultId })
      });
    } catch (dbErr) {
      console.error("Error updating exam_results status to blocked:", dbErr);
    }

    setGlobalViolations(prev => prev.filter(v => v.studentId !== studentId));
  };

  const handleSendProctorWarning = async (studentId, studentName) => {
    const rawMessage = await promptDialog({
      title: `Send Warning to ${studentName}`,
      message: 'Enter the live proctor warning message to broadcast to the candidate terminal.',
      defaultValue: 'Please look directly at your screen and maintain examination silence.',
      placeholder: 'Enter proctor warning...',
      confirmLabel: 'Send Warning',
      tone: 'primary'
    });
    const message = rawMessage?.trim();
    if (!message) return;
    try {
      const channelName = `exam_proctor_${studentId}`;
      let channel = proctorChannelsRef.current[studentId];
      if (!channel) {
        channel = supabase.channel(channelName);
        if (!channel || typeof channel.send !== 'function') {
          throw new Error('Realtime proctor channel is not configured.');
        }
        await channel.subscribe();
        proctorChannelsRef.current[studentId] = channel;
      }
      if (typeof channel.send !== 'function') {
        throw new Error('Realtime proctor channel is unavailable.');
      }
      await channel.send({
        type: 'broadcast',
        event: 'signal',
        payload: {
          type: 'PROCTOR_MESSAGE',
          sender: 'admin',
          data: { message }
        }
      });
      toast.success(`Warning dispatched to ${studentName}`);
    } catch (err) {
      toast.error(`Failed to dispatch warning: ${err.message}`);
    }
  };

  const handleLockStudentTerminal = async (studentId, studentName) => {
    const rawReason = await promptDialog({
      title: `Lock Terminal for ${studentName}`,
      message: 'Enter the violation reason to immediately lock this candidate exam session.',
      defaultValue: 'Integrity Security Policy Breach',
      placeholder: 'Enter violation reason...',
      confirmLabel: 'Lock Terminal',
      tone: 'danger'
    });
    const reason = rawReason?.trim();
    if (!reason) return;
    try {
      const channelName = `exam_proctor_${studentId}`;
      let channel = proctorChannelsRef.current[studentId];
      if (!channel) {
        channel = supabase.channel(channelName);
        if (!channel || typeof channel.send !== 'function') {
          throw new Error('Realtime proctor channel is not configured.');
        }
        await channel.subscribe();
        proctorChannelsRef.current[studentId] = channel;
      }
      if (typeof channel.send !== 'function') {
        throw new Error('Realtime proctor channel is unavailable.');
      }
      await channel.send({
        type: 'broadcast',
        event: 'signal',
        payload: {
          type: 'LOCK_INTERFACE',
          sender: 'admin',
          data: { reason }
        }
      });
      toast.error(`Locked examination terminal for ${studentName}`);
    } catch (err) {
      toast.error(`Failed to lock candidate: ${err.message}`);
    }
  };

  const loadSecurityData = async () => {
    try {
      const headers = await getAdminHeaders();
      const loginLogId = sessionStorage.getItem('loginLogId') || '';
      headers['X-Session-ID'] = loginLogId;

      // 1. Fetch Sessions
      const resSessions = await fetch(`${API_BASE_URL}/api/admin/sessions`, { headers });
      if (resSessions.ok) {
        const data = await resSessions.json();
        setSessionsRoster(Array.isArray(data) ? data : []);
      }

      // 2. Fetch Intrusion Alerts
      const resIntrusion = await fetch(`${API_BASE_URL}/api/admin/intrusion-alerts`, { headers });
      if (resIntrusion.ok) {
        const data = await resIntrusion.json();
        setIntrusionAlerts(Array.isArray(data) ? data : []);
      }

      // 3. Fetch Signed Audit Logs
      const resLogs = await fetch(`${API_BASE_URL}/api/admin/audit-logs`, { headers });
      if (resLogs.ok) {
        const data = await resLogs.json();
        setSignedAuditLogs(data && Array.isArray(data.logs) ? data.logs : []);
        setIsLogChainValid(data ? data.isChainValid : false);
      }

      // 4. Fetch Key Status
      const resKeys = await fetch(`${API_BASE_URL}/api/admin/key-status`, { headers });
      if (resKeys.ok) {
        const data = await resKeys.json();
        setKeyStatus(data);
      }

      // 5. Fetch Students
      setStudentsLoading(true);
      const resStudents = await fetch(`${API_BASE_URL}/api/admin/students`, { headers });
      if (resStudents.ok) {
        const data = await resStudents.json();
        setStudents(Array.isArray(data) ? data : []);
      }
      setStudentsLoading(false);

      // 6. Fetch Exams, Batches, Applications & Requests
      loadExams();
      loadBatches();
      fetchStudentApplications();
      fetchExamAccessRequests();
    } catch (err) {
      console.error("Error loading security dashboard data:", err);
      setStudentsLoading(false);
      setExamsLoading(false);
    }
  };

  const loadTelemetryMapData = async () => {
    try {
      setTelemetryLoading(true);
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/telemetry/active-sessions`, { headers });
      if (res.ok) {
        const data = await res.json();
        const sessionsList = data.sessions || data.events || [];
        setTelemetryEvents(sessionsList);
        setTelemetryActiveCount(data.totalOnline || data.activeCount || sessionsList.length);
        setTelemetryMetrics({
          totalOnline: data.totalOnline || sessionsList.length,
          studentsCount: data.studentsCount || 0,
          visitorsCount: data.visitorsCount || 0,
          adminsCount: data.adminsCount || 0,
          inExamCount: data.inExamCount || 0,
          routeDistribution: data.routeDistribution || {}
        });
      }
    } catch (err) {
      console.warn("Failed to load telemetry map data:", err.message);
    } finally {
      setTelemetryLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'threatmap') {
      loadTelemetryMapData();
      const interval = setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        loadTelemetryMapData();
      }, 15000);
      return () => clearInterval(interval);
    }
  }, [activeTab]);

  const loadExams = async () => {
    setExamsLoading(true);
    try {
      const res = await apiClient('/api/admin/exams');
      if (res.ok) {
        const data = await res.json();
        setExams(data.exams || []);
      }
    } catch (err) {
      console.error("Error loading exams:", err);
    } finally {
      setExamsLoading(false);
    }
  };

  const loadBatches = async () => {
    setBatchesLoading(true);
    try {
      const res = await apiClient('/api/batches');
      if (res.ok) {
        const data = await res.json();
        setBatches(data.batches || []);
      }
      loadVouchersAndOrders();
    } catch (err) {
      console.warn("Failed to load batches:", err);
    } finally {
      setBatchesLoading(false);
    }
  };

  const loadVouchersAndOrders = async () => {
    try {
      setVouchersLoading(true);
      setAdminPaymentOrdersLoading(true);
      const [vRes, oRes] = await Promise.all([
        apiClient('/api/admin/vouchers').then((r) => r.ok ? r.json() : null).catch(() => null),
        apiClient('/api/admin/payments/orders?limit=60').then((r) => r.ok ? r.json() : null).catch(() => null)
      ]);
      if (vRes?.success) setVouchers(vRes.vouchers || []);
      if (oRes?.success) setAdminPaymentOrders(oRes.orders || []);
    } finally {
      setVouchersLoading(false);
      setAdminPaymentOrdersLoading(false);
    }
  };

  const handleCreateVoucher = async (e) => {
    e.preventDefault();
    const code = voucherForm.code.trim().toUpperCase();
    if (code.length < 4) {
      toast.error('Voucher code must be at least 4 alphanumeric characters.');
      return;
    }
    try {
      setCreatingVoucher(true);
      const dval = voucherForm.discount_type === 'flat_paise'
        ? Math.round(Number(voucherForm.discount_value || 0) * 100)
        : Math.round(Number(voucherForm.discount_value || 0));
      const minPaise = Math.max(0, Math.round(Number(voucherForm.min_order_rupees || 0) * 100));

      const res = await apiClient('/api/admin/vouchers', {
        method: 'POST',
        body: JSON.stringify({
          code,
          description: voucherForm.description.trim() || undefined,
          batch_id: voucherForm.batch_id || undefined,
          discount_type: voucherForm.discount_type,
          discount_value: voucherForm.discount_type === 'full_waiver' ? 100 : dval,
          max_uses: Number(voucherForm.max_uses || 1),
          per_student_limit: Number(voucherForm.per_student_limit || 1),
          min_order_paise: minPaise,
          expires_at: voucherForm.expires_at ? new Date(voucherForm.expires_at).toISOString() : undefined
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        toast.success(`Hashed voucher ${data.voucher.code_preview} created securely.`);
        setVoucherForm({
          code: '',
          description: '',
          batch_id: '',
          discount_type: 'percent',
          discount_value: '25',
          max_uses: '50',
          per_student_limit: '1',
          min_order_rupees: '',
          expires_at: ''
        });
        loadVouchersAndOrders();
      } else {
        toast.error(data.error || 'Failed to create voucher.');
      }
    } catch (err) {
      toast.error('Voucher error: ' + err.message);
    } finally {
      setCreatingVoucher(false);
    }
  };

  const handleToggleVoucher = async (voucherId) => {
    try {
      const res = await apiClient(`/api/admin/vouchers/${voucherId}/toggle`, {
        method: 'PATCH',
        body: JSON.stringify({})
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        toast.success(`Voucher ${data.voucher.code_preview} ${data.voucher.is_active ? 'enabled' : 'disabled'}.`);
        loadVouchersAndOrders();
      } else {
        toast.error(data.error || 'Could not update voucher.');
      }
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleRevokePaymentOrder = (order) => {
    setConfirmDialog({
      title: 'Revoke Payment Access & Mark Refunded',
      message: `Revoke student batch enrollment linked to receipt "${order.receipt_no}" (${formatMinorCurrency(order.total_paise, order.currency)})? Access will be suspended immediately.`,
      confirmLabel: 'Revoke Access',
      tone: 'danger',
      onConfirm: async () => {
        try {
          const res = await apiClient(`/api/admin/payments/orders/${order.id}/revoke`, {
            method: 'POST',
            body: JSON.stringify({ reason: 'Superadmin revocation / refund settlement' })
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.success) {
            toast.success(`Receipt ${order.receipt_no} refunded and enrollment suspended.`);
            loadVouchersAndOrders();
          } else {
            toast.error(data.error || 'Revocation failed.');
          }
        } catch (err) {
          toast.error(err.message);
        }
      }
    });
  };

  const handleCreateBatch = async (e) => {
    e.preventDefault();
    if (!newBatch.title.trim() || !newBatch.class_name.trim()) {
      toast.error("Batch title and class name are required.");
      return;
    }
    setCreatingBatch(true);
    try {
      const cleanPricePaise = newBatch.access_policy === 'paid'
        ? Math.max(0, Math.round(Number(newBatch.price_rupees || 0) * 100))
        : 0;
      const payload = {
        ...newBatch,
        price_paise: cleanPricePaise,
        currency: newBatch.currency || 'INR',
        tax_percent: Math.min(50, Math.max(0, Number(newBatch.tax_percent || 0))),
        access_policy: cleanPricePaise > 0 ? 'paid' : (newBatch.access_policy || 'passcode'),
        is_free: cleanPricePaise === 0 && newBatch.access_policy === 'free',
        access_duration_days: newBatch.access_duration_days ? Math.max(1, Math.round(Number(newBatch.access_duration_days))) : null
      };

      const res = await apiClient('/api/batches', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(`Batch "${data.batch.title}" created!${data.batch.join_code ? ` Join code: ${data.batch.join_code}` : ''}`);
        setShowCreateBatchModal(false);
        setNewBatch({
          title: '', class_name: 'Class 12', description: '', badge_text: 'NEW', join_code: '',
          thumbnail_url: 'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?w=800&auto=format&fit=crop&q=80',
          is_free: false, access_policy: 'passcode', visibility: 'public', price_rupees: '', currency: 'INR', tax_percent: '0', access_duration_days: ''
        });
        loadBatches();
      } else {
        toast.error(data.error || "Failed to create batch.");
      }
    } catch (err) {
      toast.error("Error creating batch: " + err.message);
    } finally {
      setCreatingBatch(false);
    }
  };

  const executeDeleteBatch = async (batchId, batchTitle) => {
    try {
      const res = await apiClient(`/api/batches/${batchId}`, { method: 'DELETE' });
      if (res.ok) {
        toast.success(`Batch "${batchTitle}" deleted.`);
        loadBatches();
      } else {
        toast.error("Failed to delete batch.");
      }
    } catch (err) {
      toast.error("Error deleting batch: " + err.message);
    }
  };

  const handleDeleteBatch = (batchId, batchTitle) => {
    setConfirmDialog({
      title: 'Delete Cohort Batch',
      message: `Are you sure you want to delete batch "${batchTitle}"? This action removes the cohort configuration.`,
      confirmLabel: 'Delete Batch',
      tone: 'danger',
      onConfirm: () => executeDeleteBatch(batchId, batchTitle)
    });
  };

  const handleEditBatch = async (e) => {
    e.preventDefault();
    if (!editingBatch || !editingBatch.title.trim() || !editingBatch.class_name.trim()) {
      toast.error("Batch title and class name are required.");
      return;
    }
    setUpdatingBatch(true);
    try {
      const cleanPricePaise = editingBatch.access_policy === 'paid'
        ? Math.max(0, Math.round(Number(editingBatch.price_rupees ?? ((editingBatch.price_paise || 0) / 100)) * 100))
        : 0;
      const payload = {
        ...editingBatch,
        price_paise: cleanPricePaise,
        currency: editingBatch.currency || 'INR',
        tax_percent: Math.min(50, Math.max(0, Number(editingBatch.tax_percent || 0))),
        access_policy: cleanPricePaise > 0 ? 'paid' : (editingBatch.access_policy || 'passcode'),
        is_free: cleanPricePaise === 0 && editingBatch.access_policy === 'free',
        access_duration_days: editingBatch.access_duration_days ? Math.max(1, Math.round(Number(editingBatch.access_duration_days))) : null
      };

      const res = await apiClient(`/api/batches/${editingBatch.id}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(`Batch "${data.batch.title}" updated successfully!`);
        setShowEditBatchModal(false);
        setEditingBatch(null);
        loadBatches();
      } else {
        toast.error(data.error || "Failed to update batch.");
      }
    } catch (err) {
      toast.error("Error updating batch: " + err.message);
    } finally {
      setUpdatingBatch(false);
    }
  };

  const handleSendBatchEmailInvite = async (e) => {
    e.preventDefault();
    if (!selectedBatchForEmail) return;
    setSendingBatchEmail(true);
    try {
      let recList = [];
      if (batchEmailTarget === 'custom' && batchEmailRecipients.trim()) {
        recList = batchEmailRecipients.split(',').map(s => s.trim()).filter(Boolean);
      }
      const res = await apiClient(`/api/batches/${selectedBatchForEmail.id}/send-email-invite`, {
        method: 'POST',
        body: JSON.stringify({
          recipient_emails: recList,
          custom_message: batchEmailCustomMsg
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(`Custom batch invite emails successfully sent to ${data.sentCount} student(s)!`);
        setShowBatchEmailInviteModal(false);
        setSelectedBatchForEmail(null);
        setBatchEmailRecipients('');
        setBatchEmailCustomMsg('');
      } else {
        toast.error(data.error || "Failed to send batch invite emails.");
      }
    } catch (err) {
      toast.error("Email send error: " + err.message);
    } finally {
      setSendingBatchEmail(false);
    }
  };

  const handleAssignExamToBatch = async (e) => {
    e.preventDefault();
    if (!selectedBatchForExam || !selectedExamIdToAssign) {
      toast.error("Please select both a batch and an exam.");
      return;
    }
    setAssigningExamToBatch(true);
    try {
      const adminHeaders = await getAdminHeaders();
      const res = await apiClient('/api/superadmin/assign-exam', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ 
          examId: selectedExamIdToAssign, 
          batchId: selectedBatchForExam.id,
          studentId: selectedStudentForExamToAssign || null
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(data.message || `Exam assigned to batch "${selectedBatchForExam.title}"!`);
        setShowAssignExamBatchModal(false);
        setSelectedBatchForExam(null);
        setSelectedExamIdToAssign('');
        setSelectedStudentForExamToAssign('');
        loadBatches();
      } else {
        toast.error(data.error || "Failed to assign exam to batch.");
      }
    } catch (err) {
      toast.error("Error assigning exam: " + err.message);
    } finally {
      setAssigningExamToBatch(false);
    }
  };

  const handleCreateBatchAnnouncement = async (e) => {
    e.preventDefault();
    if (!selectedBatchForAnnouncement || !batchAnnouncementForm.title.trim() || !batchAnnouncementForm.content.trim()) {
      toast.error("Title and content are required.");
      return;
    }
    setPostingBatchAnnouncement(true);
    try {
      const adminHeaders = await getAdminHeaders();
      const res = await apiClient('/api/superadmin/post-announcement', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ 
          batchId: selectedBatchForAnnouncement.id,
          targetStudentId: selectedStudentForAnnouncement || null,
          title: batchAnnouncementForm.title,
          content: batchAnnouncementForm.content
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success("Batch announcement published!");
        setShowBatchAnnouncementModal(false);
        setSelectedBatchForAnnouncement(null);
        setSelectedStudentForAnnouncement('');
        setBatchAnnouncementForm({ title: '', content: '' });
      } else {
        toast.error(data.error || "Failed to post announcement.");
      }
    } catch (err) {
      toast.error("Error posting announcement: " + err.message);
    } finally {
      setPostingBatchAnnouncement(false);
    }
  };

  const handleUploadBatchMaterial = async (e) => {
    e.preventDefault();
    if (!selectedBatchForMaterial || !batchMaterialForm.title.trim() || !batchMaterialForm.file_url.trim()) {
      toast.error("Title and file URL are required.");
      return;
    }
    setUploadingBatchMaterial(true);
    try {
      const adminHeaders = await getAdminHeaders();
      const res = await apiClient('/api/superadmin/upload-study-material', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          batchId: selectedBatchForMaterial.id,
          targetStudentId: selectedStudentForMaterial || null,
          title: batchMaterialForm.title,
          fileUrl: batchMaterialForm.file_url,
          fileType: batchMaterialForm.file_type || 'PDF',
          subjectCategory: batchMaterialForm.subject_category || 'General'
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success("Study material uploaded to batch!");
        setShowBatchMaterialModal(false);
        setSelectedBatchForMaterial(null);
        setSelectedStudentForMaterial('');
        setBatchMaterialForm({ title: '', file_url: '', subject_category: 'General', file_type: 'PDF' });
      } else {
        toast.error(data.error || "Failed to upload study material.");
      }
    } catch (err) {
      toast.error("Error uploading study material: " + err.message);
    } finally {
      setUploadingBatchMaterial(false);
    }
  };

  const fetchExamAccessRequests = async () => {
    setLoadingAccessRequests(true);
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/late-requests`, { headers });
      if (res.ok) {
        const data = await res.json();
        setExamAccessRequests(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.error("Failed to fetch access requests:", err);
    } finally {
      setLoadingAccessRequests(false);
    }
  };

  const handleApproveExamAccess = async (reqItem) => {
    setProcessingAccessReqId(reqItem.id);
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/approve-exam-access`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: reqItem.id,
          examId: reqItem.exam_id || reqItem.exams?.id,
          studentId: reqItem.student_id || reqItem.students?.id
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(data.message || "Candidate verified and exam access granted!");
        fetchExamAccessRequests();
      } else {
        toast.error(data.error || "Failed to approve request.");
      }
    } catch (err) {
      toast.error("Error approving request: " + err.message);
    } finally {
      setProcessingAccessReqId(null);
    }
  };

  const handleRejectExamAccess = async (reqItem) => {
    setProcessingAccessReqId(reqItem.id);
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/reject-exam-access`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: reqItem.id,
          examId: reqItem.exam_id || reqItem.exams?.id,
          studentId: reqItem.student_id || reqItem.students?.id
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.info("Request rejected.");
        fetchExamAccessRequests();
      } else {
        toast.error(data.error || "Failed to reject request.");
      }
    } catch (err) {
      toast.error("Error rejecting request: " + err.message);
    } finally {
      setProcessingAccessReqId(null);
    }
  };

  const fetchStudentApplications = async (filterOverride = null, searchOverride = null) => {
    setApplicationsLoading(true);
    try {
      const headers = await getAdminHeaders();
      const statusToUse = filterOverride !== null ? filterOverride : appStatusFilter;
      const searchToUse = searchOverride !== null ? searchOverride : appSearchQuery;

      let url = `${API_BASE_URL}/api/admin/applications?status=${statusToUse}`;
      if (searchToUse && searchToUse.trim()) {
        url += `&q=${encodeURIComponent(searchToUse.trim())}`;
      }
      const res = await fetch(url, { headers });
      if (res.ok) {
        const data = await res.json();
        setStudentApplications(data.applications || []);
      }
    } catch (err) {
      console.error("Failed to fetch student applications:", err);
    } finally {
      setApplicationsLoading(false);
    }
  };

  const handleApproveApplication = async (appId) => {
    if (!appId) return;
    setProcessingAppId(appId);
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/applications/${appId}/approve`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          batchId: approvalBatchId || null,
          notes: approvalNotes || null
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(`Application approved! Permanent ID: ${data.permanentApplicationId}. Verified credentials dispatched via email.`);
        setSelectedAppForApproval(null);
        setApprovalBatchId('');
        setApprovalNotes('');
        fetchStudentApplications();
        if (typeof fetchDashboardData === 'function') fetchDashboardData();
      } else {
        toast.error(data.error || "Failed to approve application.");
      }
    } catch (err) {
      toast.error("Error approving application: " + err.message);
    } finally {
      setProcessingAppId(null);
    }
  };

  const handleRejectApplication = async (appId) => {
    if (!appId) return;
    if (!rejectionReason || rejectionReason.trim().length < 3) {
      toast.error("A rejection reason of at least 3 characters is required.");
      return;
    }
    setProcessingAppId(appId);
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/applications/${appId}/reject`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: rejectionReason.trim() })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.info("Application rejected and rejection notice dispatched via email.");
        setSelectedAppForRejection(null);
        setRejectionReason('');
        fetchStudentApplications();
      } else {
        toast.error(data.error || "Failed to reject application.");
      }
    } catch (err) {
      toast.error("Error rejecting application: " + err.message);
    } finally {
      setProcessingAppId(null);
    }
  };

  const handleGrantDirectExamAccess = async ({ studentId, examId, requestId }) => {
    if (!studentId || !examId) {
      toast.error("Student ID and Exam ID are required.");
      return;
    }
    setProcessingAccessReqId(requestId || studentId);
    setGrantingDirectPass(true);
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/grant-direct-exam-access`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId, examId })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(data.message || "Direct Access Pass granted! Candidate does not require any secret code / password.");
        fetchExamAccessRequests();
        setShowDirectAccessModal(false);
      } else {
        toast.error(data.error || "Failed to grant direct access pass.");
      }
    } catch (err) {
      toast.error("Error granting direct pass: " + err.message);
    } finally {
      setProcessingAccessReqId(null);
      setGrantingDirectPass(false);
    }
  };

  const handleInspectBatchStudents = async (batch) => {
    setSelectedBatchForStudents(batch);
    setShowBatchStudentsModal(true);
    setLoadingBatchStudents(true);
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/batches/${batch.id}/students`, { headers });
      if (res.ok) {
        const data = await res.json();
        setBatchEnrolledStudents(data.enrollments || []);
      }
    } catch (err) {
      toast.error("Failed to load batch students: " + err.message);
    } finally {
      setLoadingBatchStudents(false);
    }
  };

  const handleAssignStudentBatch = async (studentId, batchId) => {
    if (!studentId || !batchId) {
      toast.error("Student ID and Batch ID are required.");
      return;
    }
    setAssigningStudentToBatch(true);
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/students/${studentId}/assign-batch`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchId })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(data.message || "Candidate enrolled into batch successfully.");
        setShowAssignBatchModal(false);
        if (typeof fetchDashboardData === 'function') fetchDashboardData();
      } else {
        toast.error(data.error || "Failed to assign batch.");
      }
    } catch (err) {
      toast.error("Error assigning batch: " + err.message);
    } finally {
      setAssigningStudentToBatch(false);
    }
  };

  const executeRevokeSession = async (sessionId) => {
    const originalRoster = [...sessionsRoster];
    setSessionsRoster(prev => prev.map(s => s.id === sessionId ? { ...s, is_revoked: true } : s));

    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/sessions/revoke`, {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ sessionId })
      });

      if (res.ok) {
        toast.success("Session successfully revoked.");
        loadSecurityData();
      } else {
        setSessionsRoster(originalRoster);
        const data = await res.json();
        toast.error(data.error || "Failed to revoke session.");
      }
    } catch (err) {
      setSessionsRoster(originalRoster);
      toast.error("Network error during session revocation.");
    }
  };

  const handleRevokeSession = (sessionId) => {
    setConfirmDialog({
      title: 'Revoke Active Session',
      message: 'Revoke this session immediately? The user will be signed out across active gateways.',
      confirmLabel: 'Revoke Session',
      tone: 'danger',
      onConfirm: () => executeRevokeSession(sessionId)
    });
  };

  // Candidates & Students Management Actions
  const handleSuspendStudent = async (studentId, currentSuspended) => {
    const newSuspended = !currentSuspended;
    setStudents(prev => prev.map(s => s.id === studentId ? { ...s, is_suspended: newSuspended } : s));
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/students/${studentId}/suspend`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ is_suspended: newSuspended })
      });
      if (!res.ok) throw new Error("Failed to update suspension.");
      toast.success("Candidate suspension updated.");
    } catch (err) {
      toast.error("Failed to update suspension.");
      setStudents(prev => prev.map(s => s.id === studentId ? { ...s, is_suspended: currentSuspended } : s));
    }
  };

  const handleBanStudent = async (studentId, currentBanned) => {
    const newBanned = !currentBanned;
    setStudents(prev => prev.map(s => s.id === studentId ? { ...s, is_banned: newBanned } : s));
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/students/${studentId}/ban`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ is_banned: newBanned })
      });
      if (!res.ok) throw new Error("Failed to ban student.");
      toast.success("Candidate ban status updated.");
    } catch (err) {
      toast.error("Failed to ban student.");
      setStudents(prev => prev.map(s => s.id === studentId ? { ...s, is_banned: currentBanned } : s));
    }
  };

  const handleConfirmDeleteStudent = async (e) => {
    e.preventDefault();
    if (!studentToDelete) return;
    try {
      const token = await getAuthToken();
      const loginLogId = sessionStorage.getItem('loginLogId') || '';

      const response = await fetch(`${API_BASE_URL}/api/admin/students/${studentToDelete.id}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${token}`,
          'X-Session-ID': loginLogId,
          'x-stepup-secret': deleteSecret,
          'x-stepup-otp': deleteOtp
        }
      });

      const resData = await response.json();
      if (!response.ok) {
        throw new Error(resData.error || 'Failed to delete student');
      }

      toast.success("Candidate deleted successfully.");
      setStudents(prev => prev.filter(s => s.id !== studentToDelete.id));
      setShowDeleteStudentModal(false);
      setStudentToDelete(null);
      setDeleteSecret('');
      setDeleteOtp('');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleRegisterStudent = async (e) => {
    e.preventDefault();
    setSavingStudent(true);
    try {
      let photoUrl = '';
      if (studentImagePreview) {
        const token = await getAuthToken();
        const loginLogId = sessionStorage.getItem('loginLogId') || '';
        
        const uploadRes = await fetch(`${API_BASE_URL}/api/upload-image`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`,
            'X-Session-ID': loginLogId
          },
          body: JSON.stringify({ image: studentImagePreview })
        });
        if (uploadRes.ok) {
          const uploadData = await uploadRes.json();
          photoUrl = uploadData.url;
        }
      }

      const adminHeaders = await getAdminHeaders();

      // Use POST /api/admin/students (correct endpoint)
      const response = await fetch(`${API_BASE_URL}/api/admin/students`, {
        method: 'POST',
        credentials: 'include',
        headers: adminHeaders,
        body: JSON.stringify({
          ...studentFormData,
          photo_url: photoUrl
        })
      });

      const resData = await response.json();
      if (!response.ok) {
        throw new Error(resData.error || 'Failed to register candidate');
      }

      const appId = resData.application_id;
      toast.success(
        `Candidate registered! App ID: ${appId} (Initial login uses registered DOB & Email OTP)`,
        { duration: 9000 }
      );

      setShowAddStudentModal(false);
      setStudentImagePreview('');
      setStudentImageFile(null);
      setStudentFormData({
        full_name: '',
        email: '',
         date_of_birth: '',
        phone: '',
        category: 'General'
      });
      loadSecurityData();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSavingStudent(false);
    }
  };

  const handleStudentImageChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      if (file.size > 2 * 1024 * 1024) {
        toast.error("Image size must be less than 2MB");
        return;
      }
      setStudentImageFile(file);
      const reader = new FileReader();
      reader.onloadend = () => {
        setStudentImagePreview(reader.result);
      };
      reader.readAsDataURL(file);
    }
  };

  const executeToggleExamStatus = async (id, newStatus) => {
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/exams/${id}/status`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ status: newStatus })
      });
      if (!res.ok) throw new Error("Failed to update exam status");
      setExams(prev => prev.map(e => e.id === id ? { ...e, status: newStatus } : e));
      toast.success(`Exam status updated to ${newStatus}.`);
    } catch (err) {
      toast.error("Failed to update status.");
    }
  };

  // Exams Management Actions
  const toggleExamStatus = (id, currentStatus) => {
    const newStatus = currentStatus === 'draft' ? 'published' : 'draft';
    if (newStatus === 'published') {
      setConfirmDialog({
        title: 'Publish Examination',
        message: 'Publishing this exam makes it immediately visible to assigned candidates when the test window opens. Proceed?',
        confirmLabel: 'Publish Exam',
        tone: 'primary',
        onConfirm: () => executeToggleExamStatus(id, newStatus)
      });
      return;
    }
    executeToggleExamStatus(id, newStatus);
  };

  const handleToggleExamProctoring = async (id, currentProctoringEnabled) => {
    const newEnabled = !currentProctoringEnabled;
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/exams/${id}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          enable_proctoring: newEnabled,
          enable_ai_proctoring: newEnabled,
          strict_mode: newEnabled
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to update proctoring configuration');
      
      setExams(prev => prev.map(e => e.id === id ? { ...e, enable_proctoring: newEnabled, enable_ai_proctoring: newEnabled, strict_mode: newEnabled } : e));
      toast.success(`Exam AI Proctoring ${newEnabled ? 'ACTIVATED (LiveKit + AI Vision)' : 'DEACTIVATED (Bypass Mode)'}`);
    } catch (err) {
      toast.error(err.message || 'Failed to update proctoring status');
    }
  };

  const executeDeleteExam = async (id) => {
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/exams/${id}`, {
        method: 'DELETE',
        headers
      });
      if (!res.ok) throw new Error("Failed to delete exam");
      setExams(prev => prev.filter(e => e.id !== id));
      toast.success("Exam deleted successfully.");
    } catch (err) {
      toast.error("Failed to delete exam. Delete all dependent records first.");
    }
  };

  const handleDeleteExam = (id, title) => {
    setConfirmDialog({
      title: 'Delete Examination',
      message: `Deleting "${title}" permanently removes all associated questions and candidate submissions. Continue?`,
      confirmLabel: 'Delete Exam',
      tone: 'danger',
      onConfirm: () => executeDeleteExam(id)
    });
  };

  const handleOpenEditExam = (exam) => {
    const flags = resolveExamProctoringFlags(exam);
    setEditingExam(exam);
    setEditExamFormData({
      title: exam.title || '',
      description: exam.description || '',
      subject: exam.subject || 'Physics',
      duration_minutes: exam.duration_minutes || 180,
      total_marks: exam.total_marks || 100,
      correct_marks: exam.correct_marks || 4,
      negative_marks: exam.negative_marks || 1,
      passing_percentage: exam.passing_percentage || 33,
      start_datetime: exam.start_datetime ? new Date(exam.start_datetime).toISOString().slice(0, 16) : '',
      end_datetime: exam.end_datetime ? new Date(exam.end_datetime).toISOString().slice(0, 16) : '',
      status: exam.status || 'draft',
      enable_proctoring: flags.proctoringEnabled,
      enable_ai_proctoring: flags.aiProctoringEnabled,
      strict_mode: flags.strictModeEnabled
    });
    setShowEditExamModal(true);
  };

  const handleUpdateExam = async (e) => {
    e.preventDefault();
    if (!editingExam) return;
    setSavingEditExam(true);
    try {
      const headers = await getAdminHeaders();
      const payload = {
        title: editExamFormData.title,
        description: editExamFormData.description,
        subject: editExamFormData.subject,
        duration_minutes: parseInt(editExamFormData.duration_minutes) || 60,
        total_marks: parseInt(editExamFormData.total_marks) || 100,
        correct_marks: parseInt(editExamFormData.correct_marks) || 4,
        negative_marks: parseInt(editExamFormData.negative_marks) || 0,
        passing_percentage: parseInt(editExamFormData.passing_percentage) || 33,
        status: editExamFormData.status,
        enable_proctoring: editExamFormData.enable_proctoring !== false,
        enable_ai_proctoring: editExamFormData.enable_proctoring !== false && editExamFormData.enable_ai_proctoring !== false,
        strict_mode: editExamFormData.strict_mode !== false,
        start_datetime: editExamFormData.start_datetime ? new Date(editExamFormData.start_datetime).toISOString() : null,
        end_datetime: editExamFormData.end_datetime ? new Date(editExamFormData.end_datetime).toISOString() : null
      };
      const res = await fetch(`${API_BASE_URL}/api/admin/exams/${editingExam.id}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to update exam');
      setExams(prev => prev.map(ex => ex.id === editingExam.id ? { ...ex, ...data.exam } : ex));
      toast.success(`Exam "${editExamFormData.title}" updated successfully!`);
      setShowEditExamModal(false);
      setEditingExam(null);
    } catch (err) {
      toast.error(err.message || 'Failed to update exam');
    } finally {
      setSavingEditExam(false);
    }
  };

  const handleDuplicateExam = async (exam) => {
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/exams/${exam.id}/duplicate`, {
        method: 'POST',
        headers
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setExams(prev => [data.exam, ...prev]);
        toast.success("Exam duplicated as draft.");
      } else {
        toast.error(data.error || "Failed to duplicate exam.");
      }
    } catch (err) {
      toast.error("Failed to duplicate exam.");
    }
  };

  const handleCreateExam = async (e) => {
    e.preventDefault();
    setSavingExam(true);
    try {
      const newExam = {
        title: examFormData.title,
        description: examFormData.description,
        subject: examFormData.subject,
        duration_minutes: parseInt(examFormData.duration_minutes),
        exam_type: examFormData.exam_type,
        correct_marks: parseInt(examFormData.correct_marks),
        negative_marks: parseInt(examFormData.negative_marks),
        passing_percentage: parseInt(examFormData.passing_percentage),
        total_marks: examFormData.total_marks ? parseInt(examFormData.total_marks) : null,
        status: 'draft',
        enable_proctoring: examFormData.enable_proctoring !== false,
        enable_ai_proctoring: examFormData.enable_proctoring !== false && examFormData.enable_ai_proctoring !== false,
        strict_mode: examFormData.strict_mode !== false
      };

      if (examVisibilityMode === 'scheduled') {
        newExam.start_datetime = examFormData.start_datetime ? new Date(examFormData.start_datetime).toISOString() : null;
        newExam.end_datetime = examFormData.end_datetime ? new Date(examFormData.end_datetime).toISOString() : null;
      }

      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/exams`, {
        method: 'POST',
        headers,
        body: JSON.stringify(newExam)
      });
      const resData = await res.json();

      if (!res.ok || !resData.success) throw new Error(resData.error || "Failed to create exam");
      const data = resData.exam;

      toast.success("Exam blueprint created successfully!");
      setExams(prev => [data, ...prev]);
      setShowAddExamModal(false);
      
      setExamFormData({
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
        total_marks: ''
      });
      
      navigate(`/admin/exams/${data.id}/questions`);
    } catch (err) {
      toast.error(err.message || "Failed to create exam.");
    } finally {
      setSavingExam(false);
    }
  };

  const handleRotateKeys = async () => {
    if (!superadminSecret || !mfaPin) {
      toast.error("Super Admin Secret and Authenticator PIN are required.");
      return;
    }

    setLoadingKeys(true);
    try {
      const adminHeaders = await getAdminHeaders();

      const res = await fetch(`${API_BASE_URL}/api/admin/rotate-keys`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          ...adminHeaders,
          'X-StepUp-Secret': superadminSecret,
          'X-StepUp-OTP': mfaPin
        }
      });

      const data = await res.json();
      if (res.ok) {
        toast.success(`Keys successfully rotated to version ${data.activeVersion}!`);
        setIsRotatorOpen(false);
        setMfaPin("");
        setSuperadminSecret("");
        loadSecurityData();
      } else {
        toast.error(data.error || "Key rotation failed.");
      }
    } catch (err) {
      toast.error("Failed to execute key rotation.");
    } finally {
      setLoadingKeys(false);
    }
  };

  // FIREWALL HANDLERS
  const loadFirewallRules = async () => {
    setFirewallLoading(true);
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/firewall/rules`, { headers });
      if (res.ok) {
        const data = await res.json();
        setFirewallRules(Array.isArray(data) ? data : []);
      }
    } catch (e) { console.error('Firewall load error:', e); }
    finally { setFirewallLoading(false); }
  };

  const handleBlockIP = async () => {
    if (!blockIpInput.trim()) { toast.error('Enter an IP address to block.'); return; }
    setBlockingIp(true);
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/firewall/block`, {
        method: 'POST', headers,
        body: JSON.stringify({ ip_address: blockIpInput.trim(), reason: blockIpReason || 'Blocked by administrator' })
      });
      const data = await res.json();
      if (res.ok) {
        toast.success(`IP ${blockIpInput} has been BLOCKED. Block page will appear immediately.`);
        setBlockIpInput(''); setBlockIpReason('');
        loadFirewallRules();
      } else { toast.error(data.error || 'Failed to block IP.'); }
    } catch (e) { toast.error('Network error.'); }
    finally { setBlockingIp(false); }
  };

  const executeUnblockIP = async (ip) => {
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/firewall/unblock`, {
        method: 'POST', headers, body: JSON.stringify({ ip_address: ip })
      });
      if (res.ok) { toast.success(`IP ${ip} unblocked.`); loadFirewallRules(); }
      else { const d = await res.json(); toast.error(d.error || 'Failed to unblock.'); }
    } catch (e) { toast.error('Network error.'); }
  };

  const handleUnblockIP = (ip) => {
    setConfirmDialog({
      title: 'Unblock IP Address',
      message: `Remove firewall block rule for ${ip} and restore access?`,
      confirmLabel: 'Unblock IP',
      tone: 'primary',
      onConfirm: () => executeUnblockIP(ip)
    });
  };

  // MAIL SYSTEM HANDLERS
  const handleMailAttachment = async (e) => {
    const files = Array.from(e.target.files);
    if (!files.length) return;
    const headers = await getAdminHeaders();
    for (const file of files) {
      if (file.size > 20 * 1024 * 1024) { toast.error(`${file.name} is too large (max 20MB)`); continue; }
      try {
        const reader = new FileReader();
        reader.onload = async (ev) => {
          const base64 = ev.target.result.split(',')[1];
          const res = await fetch(`${API_BASE_URL}/api/admin/mail/upload-attachment`, {
            method: 'POST', headers,
            body: JSON.stringify({ file: base64, filename: file.name, mimetype: file.type })
          });
          if (res.ok) {
            const data = await res.json();
            setMailAttachments(prev => [...prev, { filename: file.name, url: data.url, size: file.size }]);
            toast.success(`Uploaded: ${file.name}`);
          }
        };
        reader.readAsDataURL(file);
      } catch (ex) { toast.error(`Failed to upload ${file.name}`); }
    }
    e.target.value = '';
  };

  const handleSendMail = async () => {
    if (!mailRecipients.trim()) { toast.error('Add at least one recipient.'); return; }
    if (!mailSubject.trim()) { toast.error('Subject is required.'); return; }
    if (!mailBody.trim()) { toast.error('Email body is required.'); return; }
    const recipients = mailRecipients.split(/[\n,;]+/).map(e => e.trim()).filter(e => e.includes('@'));
    if (recipients.length === 0) { toast.error('No valid email addresses found.'); return; }
    if (recipients.length > 1000) { toast.error('Maximum 1000 recipients per send.'); return; }
    setSendingMail(true);
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/mail/compose`, {
        method: 'POST', headers,
        body: JSON.stringify({ recipients, subject: mailSubject, body: mailBody.replace(/\n/g, '<br>'), attachments: [] })
      });
      const data = await res.json();
      if (res.ok) {
        toast.success(`✅ Email sent to ${data.sent} recipients!`);
        setMailRecipients(''); setMailSubject(''); setMailBody(''); setMailAttachments([]);
        loadMailLogs();
      } else { toast.error(data.error || 'Send failed.'); }
    } catch (e) { toast.error('Network error.'); }
    finally { setSendingMail(false); }
  };

  const loadMailLogs = async () => {
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/mail/logs`, { headers });
      if (res.ok) {
        const data = await res.json();
        setMailLogs(Array.isArray(data) ? data : []);
      }
    } catch (e) { console.error('Failed to load mail logs:', e); }
  };

  // ASSIGN EXAM HANDLER
  const handleAssignExam = async () => {
    if (!assignExamStudent || !assignExamId) { toast.error('Select a student and exam.'); return; }
    setAssigningExam(true);
    try {
      const res = await apiClient('/api/superadmin/assign-exam', {
        method: 'POST',
        body: JSON.stringify({ 
          examId: assignExamId, 
          studentId: assignExamStudent.id,
          customStart: assignExamCustomStart || null, 
          customEnd: assignExamCustomEnd || null, 
          note: assignExamNote || null 
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(data.message || `Exam assigned to ${assignExamStudent.full_name}!`);
        setShowAssignExamModal(false); setAssignExamStudent(null); setAssignExamId('');
        setAssignExamCustomStart(''); setAssignExamCustomEnd(''); setAssignExamNote('');
      } else { toast.error(data.error || 'Assignment failed.'); }
    } catch (e) { toast.error('Network error: ' + e.message); }
    finally { setAssigningExam(false); }
  };

  // TOKEN GENERATION
  const handleGenerateToken = async () => {
    setGeneratingToken(true);
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/generate-test-token`, { method: 'POST', headers });
      const data = await res.json();
      if (res.ok) {
        setGeneratedToken(data);
        toast.success('Administrative token generated successfully.');
      } else { toast.error(data.error || 'Failed to generate token.'); }
    } catch (e) { toast.error('Network error.'); }
    finally { setGeneratingToken(false); }
  };

  const copyTraceToClipboard = (traceId) => {
    if (!traceId) return;
    try {
      if (navigator?.clipboard?.writeText) {
        navigator.clipboard.writeText(String(traceId));
        toast.success(`Trace ID copied: ${String(traceId).slice(0, 16)}...`);
      } else {
        toast.info(`Trace ID: ${traceId}`);
      }
    } catch (_) {
      toast.info(`Trace ID: ${traceId}`);
    }
  };

  const fetchDashboardData = React.useCallback(async () => {
    setLoading(true);
    try {
      let role = null;
      try { role = sessionStorage.getItem('role'); } catch (_) {}
      if (role !== 'super_admin' && role !== 'admin') {
        navigate('/');
        return;
      }

      const statsRes = await apiClient('/api/admin/dashboard-stats');
      if (statsRes.ok) {
        const serverStats = await statsRes.json();
        if (serverStats.success) {
          setStats({
            totalStudents: serverStats.totalStudents || 0,
            activeStudents: serverStats.activeStudents || 0,
            totalExams: serverStats.totalExams || 0,
            publishedExams: serverStats.publishedExams || 0,
            totalSubmissions: serverStats.totalSubmissions || 0,
            pendingSubmissions: serverStats.pendingSubmissions || 0
          });
          if (serverStats.recentPending) setPendingResults(serverStats.recentPending);
          if (serverStats.activeSessions) setActiveSessions(serverStats.activeSessions);
        }
      }
    } catch (err) {
      console.error("Error fetching dashboard stats:", err);
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  useEffect(() => {
    fetchDashboardData();
    loadAllResults();
    loadProctorLocks();
    loadSupportTickets();
    loadSecurityData();
    loadFirewallRules();
    loadMailLogs();

    // Poll security data every 30 seconds for visible tabs only
    const pollSecInterval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      loadSecurityData();
    }, 30000);

    // Poll telemetry every 30 seconds for visible tabs only
    const pollTelemetry = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const headers = await getAdminHeaders();
        const res = await fetch(`${API_BASE_URL}/api/admin/telemetry`, { headers });
        if (res.ok) {
          const data = await res.json();
          setTelemetry(data);
        }
      } catch (_) {}
    };
    pollTelemetry();
    const pollTelemetryInterval = setInterval(pollTelemetry, 30000);

    // Poll real-time active candidate sessions every 20 seconds for visible tabs only
    const pollActiveSessions = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const headers = await getAdminHeaders();
        const res = await fetch(`${API_BASE_URL}/api/admin/proctoring/active-sessions`, { headers });
        if (res.ok) {
          const data = await res.json();
          if (data.activeSessions) {
            setActiveSessions(data.activeSessions);
          }
        }
      } catch (_) {}
    };
    pollActiveSessions();
    const pollActiveSessionsInterval = setInterval(pollActiveSessions, 20000);

    // Subscribe to real-time updates of exam_results
    const realtimeChannel = supabase
      .channel('admin-dashboard-realtime')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'exam_results'
        },
        () => {
          fetchDashboardData();
          loadAllResults();
        }
      )
      .subscribe();

    // Subscribe to real-time updates of proctor_locks
    const locksRealtimeChannel = supabase
      .channel('admin-proctor-locks-realtime')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'proctor_locks'
        },
        () => {
          loadProctorLocks();
        }
      )
      .subscribe();

    // Subscribe to real-time updates of support_tickets
    const ticketsRealtimeChannel = supabase
      .channel('admin-support-tickets-realtime')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'support_tickets'
        },
        () => {
          loadSupportTickets();
        }
      )
      .subscribe();

    // Subscribe to real-time updates of audit_logs
    const auditRealtimeChannel = supabase
      .channel('admin-audit-logs-realtime')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'audit_logs'
        },
        () => {
          fetchAuditLogs();
        }
      )
      .subscribe();

    return () => {
      clearInterval(pollSecInterval);
      clearInterval(pollTelemetryInterval);
      clearInterval(pollActiveSessionsInterval);
      supabase.removeChannel(realtimeChannel);
      supabase.removeChannel(locksRealtimeChannel);
      supabase.removeChannel(ticketsRealtimeChannel);
      supabase.removeChannel(auditRealtimeChannel);
    };
  }, [navigate]);

  const loadAllResults = async () => {
    setResultsLoading(true);
    try {
      const res = await apiClient('/api/admin/results');
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.results) {
          setAllResults(data.results);
        }
      }
    } catch (err) {
      console.warn("Notice: admin results backend fetch error:", err);
    } finally {
      setResultsLoading(false);
    }
  };

  const loadProctorLocks = async () => {
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/proctor-locks`, { headers });
      if (res.ok) {
        const resData = await res.json();
        const data = resData.locks || [];
        const violations = data
          .filter(lock => lock.status === 'locked' || lock.status === 'pending_unlock')
          .map(lock => ({
            id: lock.id,
            studentId: lock.student_id,
            examId: lock.exam_id,
            studentName: lock.students?.full_name || "Unknown Candidate",
            examName: lock.exams?.title || "Exam",
            reason: lock.reason || "Lock triggered",
            type: lock.status === 'pending_unlock' ? 'UNLOCK_REQUEST' : 'PROCTORING_VIOLATION',
            timestamp: lock.created_at,
            examResultId: lock.exam_result_id,
            dbLockId: lock.id
          }));
        setGlobalViolations(violations);
      }
    } catch (err) {
      console.error("Error loading proctor locks:", err);
    }
  };

  const loadAIQuotaData = async () => {
    try {
      setAiQuotaLoading(true);
      if (!batches || batches.length === 0) {
        loadBatches();
      }
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/ai/admin/quotas`, { headers });
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          if (data.defaultDailyQuota) setAiDefaultQuota(data.defaultDailyQuota);
          if (data.lockedStudents) setAiLockedStudents(data.lockedStudents);
          if (data.batchOverrides) setAiBatchOverrides(data.batchOverrides);
          if (data.studentOverrides) setAiStudentOverrides(data.studentOverrides);
        }
      }
    } catch (err) {
      console.warn("Failed to load AI quotas:", err);
    } finally {
      setAiQuotaLoading(false);
    }
  };

  const handleResetStudentAILock = async (studentId) => {
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/ai/admin/quotas/reset-student`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ studentId })
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message || `Candidate ${studentId} AI lock successfully reset & unlocked!`);
        loadAIQuotaData();
      } else {
        toast.error(data.error || "Failed to reset student lock");
      }
    } catch (err) {
      toast.error(err.message || "Failed to reset student lock");
    }
  };

  const handleUpdateDefaultQuota = async (newVal) => {
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/ai/admin/quotas`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ newDefaultQuota: Number(newVal) })
      });
      const data = await res.json();
      if (data.success) {
        toast.success("Global default AI quota updated!");
        loadAIQuotaData();
      }
    } catch (err) {
      toast.error("Failed to update default quota");
    }
  };

  const handleSetBatchQuota = async () => {
    if (!selectedBatchForQuota) return toast.error("Select a batch first");
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/ai/admin/quotas`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ batchId: selectedBatchForQuota, batchLimit: Number(batchQuotaValue) })
      });
      const data = await res.json();
      if (data.success) {
        toast.success(`Quota set for batch ${selectedBatchForQuota}!`);
        loadAIQuotaData();
      }
    } catch (err) {
      toast.error("Failed to update batch quota");
    }
  };

  const handleSetStudentOverride = async () => {
    if (!overrideStudentId) return toast.error("Enter student ID or Application ID");
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/ai/admin/quotas/override`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ studentId: overrideStudentId.trim(), limit: Number(overrideLimit) })
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message || `Quota override saved for ${overrideStudentId}!`);
        setOverrideStudentId('');
        loadAIQuotaData();
      } else {
        toast.error(data.error || "Failed to set student override");
      }
    } catch (err) {
      toast.error(err.message || "Failed to set student override");
    }
  };

  const handleRemoveBatchQuota = async (batchId) => {
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/ai/admin/quotas`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ batchId, batchLimit: -1 })
      });
      const data = await res.json();
      if (data.success) {
        toast.success("Batch quota override removed successfully!");
        loadAIQuotaData();
      } else {
        toast.error(data.error || "Failed to remove batch quota");
      }
    } catch (err) {
      toast.error(err.message || "Failed to remove batch quota");
    }
  };

  const handleRemoveStudentOverride = async (studentId) => {
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/ai/admin/quotas/override`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ studentId, limit: -1 })
      });
      const data = await res.json();
      if (data.success) {
        toast.success("Candidate quota override removed successfully!");
        loadAIQuotaData();
      } else {
        toast.error(data.error || "Failed to remove candidate override");
      }
    } catch (err) {
      toast.error(err.message || "Failed to remove candidate override");
    }
  };

  const loadSupportTickets = async () => {
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/support-tickets`, { headers });
      if (res.ok) {
        const resData = await res.json();
        setSupportTickets(resData.tickets || []);
        setTicketsError(false);
      } else {
        setTicketsError(false);
      }
    } catch (err) {
      setTicketsError(false);
    }
  };

  const sendResultNotification = async (submissionId) => {
    try {
      const token = await getAuthToken();
      const loginLogId = sessionStorage.getItem('loginLogId') || '';
      
      const response = await fetch(`${API_BASE_URL}/api/send-result-published-email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-Session-ID': loginLogId
        },
        body: JSON.stringify({ submissionId })
      });

      if (!response.ok) {
        const errResult = await response.json();
        throw new Error(errResult.error || 'Failed to dispatch email');
      }
    } catch (e) {
      console.error("Failed to send result publication notification email:", e);
      toast.error("Result published, but email notification failed: " + e.message);
    }
  };

  const handleResendEmail = async (resultId) => {
    setIsProcessing(true);
    try {
      const token = await getAuthToken();
      const loginLogId = sessionStorage.getItem('loginLogId') || '';
      
      const response = await fetch(`${API_BASE_URL}/api/send-result-published-email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-Session-ID': loginLogId
        },
        body: JSON.stringify({ submissionId: resultId })
      });

      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || 'Failed to dispatch email');
      }
      toast.success('Scorecard email notification sent successfully.');
    } catch (e) {
      console.error("Failed to resend result email:", e);
      toast.error("Failed to send email: " + e.message);
    } finally {
      setIsProcessing(false);
    }
  };

  const executeQuickPublish = async (resultId, studentName) => {
    setPublishingId(resultId);
    try {
      const res = await apiClient(`/api/admin/results/${resultId}/publish`, {
        method: 'POST'
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to publish result');
      }
      toast.success(`Result published for ${studentName}!`);
      await sendResultNotification(resultId);
      await loadAllResults();
    } catch(e) {
      toast.error('Failed to publish: ' + e.message);
    } finally {
      setPublishingId(null);
    }
  };

  const handleQuickPublish = (resultId, studentName) => {
    setConfirmDialog({
      title: 'Publish Candidate Result',
      message: `Publish scorecard for ${studentName}? They will immediately view their evaluation results.`,
      confirmLabel: 'Publish Result',
      tone: 'primary',
      onConfirm: () => executeQuickPublish(resultId, studentName)
    });
  };

  const executeQuickUnpublish = async (resultId, studentName) => {
    setPublishingId(resultId);
    try {
      const res = await apiClient(`/api/admin/results/${resultId}/unpublish`, {
        method: 'POST',
        headers: { 'X-Audit-Reason': 'Admin dashboard manual result unpublish' }
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to unpublish result');
      }
      toast.success(`Result unpublished for ${studentName}.`);
      await loadAllResults();
    } catch(e) {
      toast.error('Failed to unpublish: ' + e.message);
    } finally {
      setPublishingId(null);
    }
  };

  const handleQuickUnpublish = (resultId, studentName) => {
    setConfirmDialog({
      title: 'Unpublish Candidate Result',
      message: `Unpublish scorecard for ${studentName}? It will no longer be visible on their candidate portal.`,
      confirmLabel: 'Unpublish Result',
      tone: 'danger',
      onConfirm: () => executeQuickUnpublish(resultId, studentName)
    });
  };

  const fetchProctoringReport = async (examId, studentId) => {
    setReportLoading(true);
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/proctoring/report/${examId}?studentId=${studentId}`, { headers });
      const data = await res.json();
      if (data.success && data.report) {
        setProctoringReportModal(data.report);
      } else {
        toast.info("Proctoring report not found or telemetry is empty for this attempt.");
      }
    } catch (e) {
      console.warn("Failed to fetch proctoring report:", e);
      toast.error("Error loading proctoring report.");
    } finally {
      setReportLoading(false);
    }
  };

  const handleEventReview = async (eventId, status, adminNotes = '') => {
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/proctoring/review`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId, status, adminNotes })
      });
      const data = await res.json();
      if (data.success && proctoringReportModal) {
        setProctoringReportModal({
          ...proctoringReportModal,
          timeline: proctoringReportModal.timeline.map(t => t.id === eventId ? { ...t, review_status: status } : t)
        });
      }
    } catch (e) {
      console.warn("Failed to review event:", e);
    }
  };

  const fetchSecurityLogs = async () => {
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/login-logs`, { headers });
      if (res.ok) {
        const logsData = await res.json();
        setLoginLogs(logsData || []);
        setLogsError(false);
      }
    } catch (err) {
      setLogsError(false);
    }
  };

  const fetchAuditLogs = async () => {
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/audit-logs`, { headers });
      if (res.ok) {
        const json = await res.json();
        setAuditLogs(json.logs || json || []);
        setAuditError(false);
      }
    } catch (err) {
      setAuditError(false);
    }
  };

  const fetchLateRequests = async () => {
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/late-requests`, { headers });
      if (res.ok) {
        const data = await res.json();
        setLateRequests(data || []);
        setRequestsError(false);
      }
    } catch (err) {
      setRequestsError(false);
    }
  };

  const handleApproveRequest = async (id) => {
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/late-requests/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status: 'approved' })
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Failed to approve request');
      toast.success("Late attempt request approved.");
      fetchLateRequests();
    } catch (err) {
      toast.error("Failed to approve request: " + err.message);
    }
  };

  const handleRejectRequest = async (id) => {
    try {
      const headers = await getAdminHeaders();
      const res = await fetch(`${API_BASE_URL}/api/admin/late-requests/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status: 'rejected' })
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Failed to reject request');
      toast.success("Late attempt request rejected.");
      fetchLateRequests();
    } catch (err) {
      toast.error("Failed to reject request: " + err.message);
    }
  };

  useEffect(() => {
    fetchSecurityLogs();
    fetchAuditLogs();
    fetchLateRequests();
    const interval = setInterval(() => {
      fetchSecurityLogs();
      fetchAuditLogs();
      fetchLateRequests();
    }, 60000);
    return () => clearInterval(interval);
  }, []);

  const formatDuration = (seconds) => {
    if (!seconds || seconds < 0) return '0s';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  };

  const isSessionActive = (lastActivityAt) => {
    if (!lastActivityAt) return false;
    const lastActivity = new Date(lastActivityAt).getTime();
    const twoMinutesAgo = Date.now() - (2 * 60 * 1000);
    return lastActivity > twoMinutesAgo;
  };

  // Automatic AI Quota Matrix Fetch on Tab Switch / Direct URL Hit
  useEffect(() => {
    if (activeTab === 'ai-limits') {
      loadAIQuotaData();
    }
  }, [activeTab]);

  if (loading) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-[#080A0F] flex items-center justify-center font-sans relative overflow-hidden">
        <div className="aegis-ambient-glow" />
        <div className="relative z-10 flex items-center gap-3 px-6 py-4 rounded-2xl aegis-card text-slate-200 text-sm font-semibold">
          <RefreshCw className="w-4 h-4 text-cyan-400 animate-spin" />
          <span>Loading Executive Console...</span>
        </div>
      </div>
    );
  }

  const StatCard = ({ title, value, subtext, accentTone = 'blue', iconPath }) => {
    const toneStyles =
      accentTone === 'emerald'
        ? 'text-emerald-300 bg-emerald-500/12 border-emerald-400/25'
        : accentTone === 'amber'
        ? 'text-amber-300 bg-amber-500/12 border-amber-400/25'
        : accentTone === 'violet'
        ? 'text-cyan-300 bg-cyan-500/12 border-cyan-400/25'
        : 'text-blue-300 bg-blue-500/12 border-blue-400/25';

    return (
      <div className="aegis-card-interactive p-5 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-400 truncate">{title}</p>
          <p className="text-2xl sm:text-3xl font-bold text-white mt-1.5 tabular-nums tracking-tight">{value}</p>
          {subtext && <p className="text-xs text-slate-400/80 mt-1 truncate">{subtext}</p>}
        </div>
        <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${toneStyles}`}>
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" d={iconPath}></path>
          </svg>
        </div>
      </div>
    );
  };

  const pendingAppsCount = studentApplications.filter(a => a.status === 'PENDING').length;
  const pendingAccessCount = examAccessRequests.filter(r => r.status === 'pending').length;
  const activeAlertsCount = intrusionAlerts.filter(a => !a.resolved).length;
  const blockedIpsCount = firewallRules.filter(r => r.is_blocked).length;
  const operatorEmail = sessionStorage.getItem('userEmail') || 'Authorized Operator';
  const operatorName = sessionStorage.getItem('userName') || 'Executive Console';

  const navSections = [
    {
      label: 'Operations',
      items: [
        { id: 'overview', label: 'Overview', Icon: LayoutDashboard },
        { id: 'threatmap', label: 'Live Threat Map', Icon: Globe, badge: telemetryActiveCount > 0 ? `${telemetryActiveCount}` : null, onSelect: () => loadTelemetryMapData() },
        { id: 'proctoring', label: 'Live Proctoring', Icon: Video, badge: activeSessions.length > 0 ? `${activeSessions.length}` : null }
      ]
    },
    {
      label: 'Academics',
      items: [
        { id: 'students', label: 'Candidates', Icon: Users },
        { id: 'exams', label: 'Examinations', Icon: FileText },
        { id: 'batches', label: 'Batches & Cohorts', Icon: BookOpen },
        { id: 'applications', label: 'Applications', Icon: ClipboardList, badge: pendingAppsCount > 0 ? `${pendingAppsCount}` : null, onSelect: () => fetchStudentApplications() },
        { id: 'access-requests', label: 'Access Requests', Icon: KeyRound, badge: pendingAccessCount > 0 ? `${pendingAccessCount}` : null, onSelect: () => fetchExamAccessRequests() },
        { id: 'results', label: 'Result Publishing', Icon: Megaphone }
      ]
    },
    {
      label: 'Governance & Security',
      items: [
        { id: 'ai-limits', label: 'AI Limits & Quotas', Icon: Bot, badge: aiLockedStudents.length > 0 ? `${aiLockedStudents.length}` : null, onSelect: () => loadAIQuotaData() },
        { id: 'telemetry-analytics', label: 'Webhooks & Analytics', Icon: Webhook },
        { id: 'sessions', label: 'Active Sessions', Icon: Lock },
        { id: 'intrusion', label: 'Intrusion Alerts', Icon: ShieldAlert, badge: activeAlertsCount > 0 ? `${activeAlertsCount}` : null },
        { id: 'audit', label: 'Signed Audit Logs', Icon: ScrollText },
        { id: 'keys', label: 'Crypto Keys', Icon: KeyRound },
        { id: 'soc', label: 'SOC Scanner', Icon: ShieldCheck },
        { id: 'firewall', label: 'IP Firewall', Icon: Flame, badge: blockedIpsCount > 0 ? `${blockedIpsCount}` : null }
      ]
    },
    {
      label: 'System',
      items: [
        { id: 'mail', label: 'Mail Dispatcher', Icon: Mail },
        { id: 'profile', label: 'Operator Profile', Icon: User }
      ]
    }
  ];

  const activeMeta = {
    overview: { section: 'Command Center', title: 'Overview Dashboard' },
    threatmap: { section: 'Edge Telemetry', title: 'Live Geospatial Telemetry' },
    proctoring: { section: 'Live Supervision', title: 'Live Proctoring Operations' },
    students: { section: 'Candidate Registry', title: 'Candidate Management' },
    applications: { section: 'Admissions', title: 'Student Applications Review' },
    exams: { section: 'Assessments', title: 'Exam Management' },
    'access-requests': { section: 'Permissions', title: 'Candidate Access Requests' },
    batches: { section: 'Curriculum', title: 'Batches & Cohorts' },
    results: { section: 'Evaluations', title: 'Results Publishing' },
    'ai-limits': { section: 'AI Governance', title: 'HRTA AI Limits & Quotas' },
    'telemetry-analytics': { section: 'Payment & Infra Forensics', title: 'Webhooks, Replays & Ecosystem Analytics' },
    sessions: { section: 'Zero-Trust Identity', title: 'Active Sessions & Revocation' },
    intrusion: { section: 'Threat Detection', title: 'Intrusion Detection Alerts' },
    audit: { section: 'Immutable Ledger', title: 'Signed Security Audit Logs' },
    keys: { section: 'Key Vault', title: 'Cryptographic Key Status' },
    soc: { section: 'Compliance', title: 'SOC Scanner Center' },
    firewall: { section: 'Network Edge', title: 'IP Firewall Ledger' },
    mail: { section: 'Communications', title: 'Enterprise Mail Dispatcher' },
    profile: { section: 'Account', title: 'Operator Profile' }
  }[activeTab] || { section: 'Command Center', title: 'Executive Console' };

  return (
    <div data-aegis-screen="" className="h-screen h-[100dvh] bg-[#080A0F] text-slate-100 font-sans relative overflow-hidden flex flex-col md:flex-row selection:bg-cyan-500/30 selection:text-white">
      {/* Landing-Page Radial Crystal Prism Atmospheric Glow */}
      <div className="aegis-ambient-glow" />

      {/* Mobile Sidebar Backdrop */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 bg-black/70 backdrop-blur-sm z-40 md:hidden"
          onClick={() => setMobileSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Executive Sidebar Navigation */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-72 md:w-64 shrink-0 h-full border-r border-white/[0.08] bg-[#0B0F17]/92 backdrop-blur-xl flex flex-col justify-between transition-transform duration-200 ease-out md:static md:translate-x-0 ${
          mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Brand Lockup */}
          <div className="h-16 px-4 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl overflow-hidden border border-white/[0.12] bg-black shrink-0 flex items-center justify-center">
                <img
                  src="/assets/brand/aegis-orbit-logo.png"
                  alt="HRTA AEGIS"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-bold tracking-tight text-white whitespace-nowrap truncate">HRTA Aegis</h2>
                <p className="text-[11px] text-slate-400 font-medium whitespace-nowrap">Executive Console</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(false)}
              aria-label="Close navigation menu"
              className="md:hidden min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Grouped Navigation Menu */}
          <nav aria-label="Executive console navigation" className="px-3 py-4 space-y-5 flex-1 min-h-0 overflow-y-auto custom-scrollbar">
            {navSections.map((group) => (
              <div key={group.label}>
                <p className="px-2.5 mb-1.5 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                  {group.label}
                </p>
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const IconComp = item.Icon;
                    const isActive = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => {
                          handleTabChange(item.id);
                          if (item.onSelect) item.onSelect();
                        }}
                        className={`w-full min-h-[38px] text-left px-2.5 py-2 text-[13px] font-medium rounded-xl transition-all flex items-center justify-between gap-2.5 cursor-pointer ${
                          isActive
                            ? 'bg-gradient-to-r from-blue-500/18 via-cyan-500/12 to-emerald-500/8 text-white border border-cyan-400/30 shadow-[0_0_20px_-6px_rgba(6,182,212,0.4)]'
                            : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-100 border border-transparent'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <IconComp className={`w-4 h-4 shrink-0 ${isActive ? 'text-cyan-300' : 'text-slate-500'}`} />
                          <span className="truncate whitespace-nowrap">{item.label}</span>
                        </span>
                        {item.badge && (
                          <span className={`text-[11px] font-mono font-semibold tabular-nums px-1.5 py-0.5 rounded-md shrink-0 ${
                            item.id === 'intrusion' || item.id === 'firewall'
                              ? 'bg-rose-500/15 text-rose-300 border border-rose-500/25'
                              : item.id === 'ai-limits' || item.id === 'access-requests'
                              ? 'bg-amber-500/15 text-amber-300 border border-amber-500/25'
                              : 'bg-blue-500/15 text-blue-300 border border-blue-500/25'
                          }`}>
                            {item.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>

        {/* Operator Footer & Sign Out */}
        <div className="p-3.5 border-t border-white/[0.08] bg-[#090B10]/70 shrink-0 space-y-2.5">
          <div className="flex items-center gap-2.5 px-1">
            <div className="w-8 h-8 rounded-lg bg-blue-500/12 border border-blue-500/25 flex items-center justify-center font-semibold text-blue-300 text-xs shrink-0">
              {operatorName.slice(0, 2).toUpperCase()}
            </div>
            <div className="truncate flex-1 min-w-0">
              <p className="text-xs font-semibold text-white truncate">{operatorName}</p>
              <p className="text-[11px] text-slate-400 truncate">{operatorEmail}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleAdminSignOut}
            className="w-full min-h-[38px] flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-white/[0.04] hover:bg-rose-500/10 border border-white/[0.08] hover:border-rose-500/25 text-xs font-medium text-slate-300 hover:text-rose-300 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Executive Workspace */}
      <main data-aegis-content="" className="flex-1 min-w-0 min-h-0 h-full z-10 relative overflow-y-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 custom-scrollbar">
        {/* Top Executive Bar */}
        <header className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 mb-6 pb-5 border-b border-white/[0.08]">
          <div className="flex items-center gap-3 w-full lg:w-auto">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open executive navigation"
              className="md:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-[#10131A] border border-white/[0.08] text-slate-200 hover:text-white cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <span className="aegis-kicker">Executive console / workspace</span>
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-400">
                <span className="truncate">{activeMeta.section}</span>
                <span className="text-slate-600">/</span>
                <span className="text-cyan-300 truncate">{activeMeta.title}</span>
              </div>
              <h1 data-aegis-title="" className="text-2xl sm:text-3xl font-bold text-white tracking-tight truncate mt-1">
                {activeMeta.title}
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0 w-full lg:w-auto">
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              className="aegis-btn-secondary !min-h-[40px] !px-3 text-xs shrink-0"
              title="Executive Quick Jump (Ctrl/Cmd + K)"
            >
              <Command className="w-3.5 h-3.5 text-slate-400" />
              <span className="hidden sm:inline">Quick Jump</span>
              <kbd className="text-[10px] font-mono text-slate-400 bg-white/[0.06] px-1.5 py-0.5 rounded">⌘K</kbd>
            </button>

            <div className="relative flex-1 sm:flex-initial sm:w-64">
              <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                aria-label="Search console records"
                placeholder="Search candidates, exams..."
                value={globalSearchQuery}
                onChange={(e) => setGlobalSearchQuery(e.target.value)}
                className="aegis-input !min-h-[40px] !py-2 !pl-10 text-xs"
              />
            </div>

            {activeTab === 'exams' && (
              <button
                type="button"
                onClick={() => setShowAddExamModal(true)}
                className="aegis-btn-primary !min-h-[40px] text-xs"
              >
                <Plus className="w-4 h-4" />
                <span>Create Exam</span>
              </button>
            )}
            {activeTab === 'students' && (
              <button
                type="button"
                onClick={() => setShowAddStudentModal(true)}
                className="aegis-btn-primary !min-h-[40px] text-xs"
              >
                <Plus className="w-4 h-4" />
                <span>Register Candidate</span>
              </button>
            )}
          </div>
        </header>

        {/* Tab content panels */}
        {activeTab === 'overview' && (
          <div className="space-y-6 animate-fade-in">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-white/[0.12] pb-4">
              <div>
                <span className="aegis-kicker">Operations / institutional overview</span>
                <h2 className="text-xl font-semibold text-white mt-1">Platform at a glance</h2>
                <p className="text-xs text-slate-400 mt-1">Current account, assessment, review, and submission totals.</p>
              </div>
              <span className="text-[10px] font-mono text-slate-500 uppercase tracking-wider">Current values from connected services</span>
            </div>
            {/* Stat Cards Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <StatCard
                title="Total Candidates"
                value={stats.totalStudents}
                subtext={`${stats.activeStudents} active accounts`}
                accentTone="blue"
                iconPath="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z"
              />
              <StatCard
                title="Total Examinations"
                value={stats.totalExams}
                subtext={`${stats.publishedExams} published`}
                accentTone="violet"
                iconPath="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
              />
              <StatCard
                title="Pending Evaluations"
                value={stats.pendingSubmissions}
                subtext="Awaiting release"
                accentTone="amber"
                iconPath="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
              />
              <StatCard
                title="Total Submissions"
                value={stats.totalSubmissions}
                subtext="Recorded attempts"
                accentTone="emerald"
                iconPath="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
              />
            </div>
            <section aria-label="Assessment and account proportions" className="grid gap-5 border-y border-white/10 py-5 sm:grid-cols-2">
              <AegisMeasure label="Active accounts" value={stats.activeStudents} total={stats.totalStudents} />
              <AegisMeasure label="Published examinations" value={stats.publishedExams} total={stats.totalExams} />
            </section>

            {/* Server Telemetry Monitor & Connection Health */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <div className="lg:col-span-2 aurora-border-card-active overflow-hidden flex flex-col justify-between">
                <div className="aegis-prism-hairline" />
                <div className="p-6 flex-1 flex flex-col justify-between gap-6">
                <div className="space-y-6">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                        <Server className="w-4 h-4 text-cyan-400" />
                        <span>Server Resource Telemetry</span>
                      </h3>
                      <p className="text-xs text-slate-400 mt-1">Live indicators reported by core backend hosting metrics.</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                    <div className="space-y-2">
                      <div className="flex justify-between text-xs font-medium">
                        <span className="text-slate-400">CPU Utilization</span>
                        <span className={`font-mono tabular-nums font-semibold ${(telemetry?.cpu ?? 0) > 80 ? 'text-rose-400' : 'text-blue-400'}`}>
                          {telemetry?.cpu != null && Number.isFinite(Number(telemetry.cpu)) ? `${Number(telemetry.cpu)}%` : '—'}
                        </span>
                      </div>
                      <div className="w-full bg-white/[0.06] rounded-full h-1.5 overflow-hidden">
                        <div
                          className="bg-blue-500 h-1.5 rounded-full transition-all duration-700"
                          style={{ width: `${telemetry?.cpu != null && Number.isFinite(Number(telemetry.cpu)) ? Math.max(0, Math.min(Number(telemetry.cpu), 100)) : 0}%` }}
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex justify-between text-xs font-medium">
                        <span className="text-slate-400">RAM Memory</span>
                        <span className="font-mono tabular-nums font-semibold text-indigo-300">
                          {telemetry?.ram?.used != null && telemetry?.ram?.total != null
                            ? `${telemetry.ram.used} MB / ${telemetry.ram.total} MB`
                            : telemetry?.ram?.used != null
                              ? `${telemetry.ram.used} MB`
                              : '—'}
                        </span>
                      </div>
                      <div className="w-full bg-white/[0.06] rounded-full h-1.5 overflow-hidden">
                        <div
                          className="bg-indigo-400 h-1.5 rounded-full transition-all duration-700"
                          style={{
                            width: `${telemetry?.ram?.used != null && telemetry?.ram?.total > 0
                              ? Math.max(0, Math.min((telemetry.ram.used / telemetry.ram.total) * 100, 100))
                              : 0}%`
                          }}
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex justify-between text-xs font-medium">
                        <span className="text-slate-400">Live Active Pool</span>
                        <span className="font-mono tabular-nums font-semibold text-emerald-400">
                          {telemetry?.dbConnections != null ? `${telemetry.dbConnections} Active` : '—'}
                        </span>
                      </div>
                      <div className="w-full bg-white/[0.06] rounded-full h-1.5 overflow-hidden">
                        <div
                          className="bg-emerald-500 h-1.5 rounded-full transition-all duration-700"
                          style={{ width: `${telemetry?.dbConnections != null ? Math.max(0, Math.min(telemetry.dbConnections * 3, 100)) : 0}%` }}
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex justify-between text-xs font-medium">
                        <span className="text-slate-400">Average API Latency</span>
                        <span className="font-mono tabular-nums font-semibold text-amber-400">
                          {telemetry?.avgLatencyMs != null && Number.isFinite(Number(telemetry.avgLatencyMs))
                            ? `${telemetry.avgLatencyMs} ms ${telemetry.avgLatencyMs < 100 ? '(Nominal)' : telemetry.avgLatencyMs < 300 ? '(Moderate)' : '(Elevated)'}`
                            : 'No traffic yet'}
                        </span>
                      </div>
                      <div className="w-full bg-white/[0.06] rounded-full h-1.5 overflow-hidden">
                        <div
                          className="bg-amber-400 h-1.5 rounded-full transition-all duration-700"
                          style={{ width: `${telemetry?.avgLatencyMs != null ? Math.max(0, Math.min(telemetry.avgLatencyMs / 10, 100)) : 0}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                  <span>Active sessions monitored: <strong className="text-slate-200 font-mono tabular-nums">{activeSessions.length}</strong></span>
                  <span>Firewall rules active: <strong className="text-slate-200 font-mono tabular-nums">{blockedIpsCount}</strong></span>
                </div>
                </div>
              </div>

              <div className="aegis-card p-6 flex flex-col justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                    <Activity className="w-4 h-4 text-cyan-400" />
                    <span>Connection Health</span>
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">Live state from telemetry endpoint.</p>
                </div>

                <div className="space-y-1.5 mt-4">
                  {[
                    {
                      name: 'API Gateway',
                      value: telemetry.avgLatencyMs != null ? `${telemetry.avgLatencyMs} ms avg` : 'Awaiting telemetry',
                      ok: telemetry.avgLatencyMs != null && telemetry.avgLatencyMs < 1000
                    },
                    {
                      name: 'Database Pool',
                      value: telemetry.dbConnections != null ? `${telemetry.dbConnections} active` : 'Awaiting telemetry',
                      ok: telemetry.dbConnections != null
                    },
                    {
                      name: 'CPU Load',
                      value: telemetry.cpu != null ? `${telemetry.cpu}%` : 'Awaiting telemetry',
                      ok: telemetry.cpu != null && telemetry.cpu < 90
                    },
                    {
                      name: 'Memory Usage',
                      value: telemetry.ram?.used != null ? `${telemetry.ram.used} / ${telemetry.ram.total || '—'} MB` : 'Awaiting telemetry',
                      ok: telemetry.ram?.used != null
                    },
                    {
                      name: 'Evaluation Queue',
                      value: `${stats.pendingSubmissions ?? 0} queued`,
                      ok: true
                    }
                  ].map((srv, idx) => (
                    <div key={idx} className="flex justify-between items-center text-xs py-2 border-b border-white/[0.06] last:border-0">
                      <span className="text-slate-400">{srv.name}</span>
                      <span className={`font-mono tabular-nums font-medium ${srv.ok ? 'text-emerald-400' : 'text-slate-400'}`}>
                        {srv.value}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Results releases table */}
            <div className="aegis-card overflow-hidden">
              <div className="border-b border-white/[0.08] px-6 py-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                <div>
                  <h2 className="font-semibold text-sm text-white">Quick Result Releases Queue</h2>
                  <p className="text-xs text-slate-400 mt-0.5">Review and publish graded evaluations directly to candidate portals.</p>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-300 bg-white/[0.04] border border-white/[0.08] px-2.5 py-1 rounded-lg">
                  {pendingResults.length} pending
                </span>
              </div>

              <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
                {resultsLoading ? (
                  <div className="text-center py-8 text-slate-400 text-xs">Loading evaluations roster...</div>
                ) : pendingResults.length === 0 ? (
                  <div className="py-10 text-center text-slate-400 text-xs">No candidates awaiting results release.</div>
                ) : (
                  <table className="w-full text-left text-xs text-slate-300">
                    <thead className="bg-[#0C0F15] border-b border-white/[0.08] text-slate-400 text-[11px] uppercase tracking-wider font-semibold">
                      <tr>
                        <th className="px-6 py-3">Candidate</th>
                        <th className="px-6 py-3">Exam</th>
                        <th className="px-6 py-3 text-right">Score</th>
                        <th className="px-6 py-3 text-right">Submitted</th>
                        <th className="px-6 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {pendingResults.map((result) => {
                        const studentName = result.students?.full_name || 'Candidate';
                        const examTitle = result.exams?.title || 'Exam';
                        const score = result.total_score !== null ? `${result.total_score}/${result.total_marks}` : 'N/A';
                        const isProcessing = publishingId === result.id;

                        return (
                          <tr key={result.id} className="hover:bg-white/[0.02] transition-colors">
                            <td className="px-6 py-3.5 font-semibold text-white">{studentName}</td>
                            <td className="px-6 py-3.5 text-slate-300">{examTitle}</td>
                            <td className="px-6 py-3.5 text-right font-mono tabular-nums font-semibold text-blue-400">{score}</td>
                            <td className="px-6 py-3.5 text-right font-mono tabular-nums text-slate-400">{result.submitted_at ? new Date(result.submitted_at).toLocaleDateString() : '—'}</td>
                            <td className="px-6 py-3.5 text-right">
                              <button
                                type="button"
                                onClick={() => handleQuickPublish(result.id, studentName)}
                                disabled={isProcessing}
                                className="aegis-btn-primary !min-h-[32px] !px-3.5 !py-1 text-xs"
                              >
                                {isProcessing ? 'Publishing...' : 'Release'}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'proctoring' && (
          <div className="space-y-6 animate-fade-in">
            {/* Exam Proctoring Status Banner */}
            <div className="bg-[#10131A] border border-white/[0.08] rounded-2xl px-6 py-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400 shrink-0">
                  <Video className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold tracking-tight text-white flex items-center gap-2">
                    <span className="inline-flex rounded-full h-2 w-2 bg-emerald-400"></span>
                    Live Proctoring Operations
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">Real-time candidate stream monitoring and examination integrity control.</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-3">
                <div className="bg-[#0C0F15] border border-white/[0.08] px-4 py-2.5 rounded-xl min-w-[110px]">
                  <p className="text-[11px] text-slate-400 font-medium">Live Candidates</p>
                  <p className="text-emerald-400 font-bold text-xl tabular-nums mt-0.5">{activeSessions.length}</p>
                </div>
                <div className="bg-[#0C0F15] border border-white/[0.08] px-4 py-2.5 rounded-xl min-w-[110px]">
                  <p className="text-[11px] text-slate-400 font-medium">Active Exams</p>
                  <p className="text-blue-400 font-bold text-xl tabular-nums mt-0.5">{exams.filter(e => e.status === 'published').length}</p>
                </div>
                <div className="bg-[#0C0F15] border border-white/[0.08] px-4 py-2.5 rounded-xl min-w-[110px]">
                  <p className="text-[11px] text-slate-400 font-medium">Alerts</p>
                  <p className="text-rose-400 font-bold text-xl tabular-nums mt-0.5">{globalViolations.length}</p>
                </div>
              </div>
            </div>

            {/* Active Exam Cards with Join Buttons */}
            {(() => {
              const displayableExams = exams.filter(e => ['published', 'active', 'live'].includes(e.status?.toLowerCase()));
              const examsToShow = displayableExams.length > 0 ? displayableExams : exams;
              if (examsToShow.length === 0) return null;

              return (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {examsToShow.map((exam) => {
                    const examSessions = activeSessions.filter(s => s.exam_id === exam.id);
                    const currentSelected = proctorSelectedExamId || activeSessions[0]?.exam_id || exams[0]?.id;
                    const isSelected = currentSelected === exam.id;
                    return (
                      <div key={exam.id} className={`bg-[#10131A] border rounded-2xl p-5 transition-colors flex flex-col justify-between ${
                        isSelected ? 'border-blue-500/40' : 'border-white/[0.08] hover:border-white/[0.15]'
                      }`}>
                        <div>
                          <div className="flex items-start justify-between gap-3 mb-4">
                            <div className="flex-1 min-w-0">
                              <h3 className="text-sm font-semibold text-white truncate">{exam.title}</h3>
                              <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">{exam.duration_minutes || '—'} min · {exam.total_marks || '—'} marks</p>
                            </div>
                            <span className={`shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-md border tabular-nums ${
                              examSessions.length > 0
                                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                                : 'bg-white/[0.04] border-white/[0.08] text-slate-400'
                            }`}>
                              {examSessions.length > 0 ? `${examSessions.length} Live` : 'Idle'}
                            </span>
                          </div>

                          {/* Candidate Mini Roster with Watch Live Feed Buttons */}
                          {examSessions.length > 0 ? (
                            <div className="mb-4">
                              <p className="text-[11px] font-medium text-slate-400 mb-2">Live Candidates ({examSessions.length})</p>
                              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto custom-scrollbar">
                                {examSessions.map((sess) => (
                                  <button
                                    key={sess.id}
                                    type="button"
                                    onClick={() => {
                                      setProctorSelectedExamId(exam.id);
                                      const gridEl = document.getElementById('livekit-proctor-grid');
                                      if (gridEl) gridEl.scrollIntoView({ behavior: 'smooth' });
                                    }}
                                    className="bg-white/[0.04] hover:bg-blue-500/15 hover:border-blue-500/30 border border-white/[0.08] text-xs text-slate-200 hover:text-white font-medium px-2.5 py-1 rounded-lg truncate max-w-[150px] transition-colors cursor-pointer flex items-center gap-1.5"
                                    title={`Watch live feed for ${sess.students?.full_name || 'Candidate'}`}
                                  >
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"></span>
                                    <span className="truncate">{sess.students?.full_name?.split(' ')[0] || 'Candidate'}</span>
                                  </button>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <p className="text-xs text-slate-500 mb-4">No candidates currently taking this exam.</p>
                          )}
                        </div>

                        {/* Dedicated Join Live Stream Button */}
                        <button
                          type="button"
                          onClick={() => {
                            if (examSessions.length === 0) return;
                            setProctorSelectedExamId(exam.id);
                            const gridEl = document.getElementById('livekit-proctor-grid');
                            if (gridEl) gridEl.scrollIntoView({ behavior: 'smooth' });
                          }}
                          disabled={examSessions.length === 0}
                          className={examSessions.length > 0
                            ? 'aegis-btn-primary w-full !min-h-[38px] text-xs'
                            : 'aegis-btn-secondary w-full !min-h-[38px] text-xs opacity-60 cursor-not-allowed'
                          }
                        >
                          {examSessions.length > 0 ? <Video className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                          <span>{examSessions.length > 0 ? `Join Live Stream (${examSessions.length})` : 'Awaiting Candidates'}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {/* Compact Security Alerts Strip */}
            {globalViolations.length > 0 && (
              <div className="bg-[#10131A] border border-rose-500/25 rounded-2xl overflow-hidden">
                <div className="px-5 py-3.5 flex items-center justify-between border-b border-rose-500/15 bg-rose-500/[0.04]">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-rose-400" />
                    <h3 className="text-xs font-semibold text-rose-300">Security Alerts ({globalViolations.length})</h3>
                  </div>
                </div>
                <div className="divide-y divide-white/[0.06] max-h-48 overflow-y-auto custom-scrollbar">
                  {globalViolations.map((violation) => (
                    <div key={violation.id} className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.02] transition-colors">
                      <div className="flex items-center gap-3 flex-1 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-400 shrink-0">
                          {violation.type === 'UNLOCK_REQUEST' ? <KeyRound className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">{violation.studentName}</p>
                          <p className="text-xs text-slate-400 truncate">{violation.reason} · <span className="font-mono tabular-nums">{new Date(violation.timestamp).toLocaleTimeString()}</span></p>
                        </div>
                      </div>
                      <div className="flex gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleGlobalApproveUnlock(violation)}
                          className="min-h-[32px] bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 px-3 py-1 rounded-lg font-medium text-xs transition-colors cursor-pointer"
                        >
                          Unlock
                        </button>
                        <button
                          type="button"
                          onClick={() => handleGlobalRejectUnlock(violation)}
                          className="min-h-[32px] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-slate-300 px-3 py-1 rounded-lg font-medium text-xs transition-colors cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Unified LiveKit Multi-Student Real-Time Proctoring Grid */}
            <div id="livekit-proctor-grid">
              <LiveKitExamProctorGrid
                exams={exams}
                activeSessions={activeSessions}
                selectedExamId={proctorSelectedExamId || activeSessions[0]?.exam_id || exams[0]?.id}
                onIssueWarning={handleSendProctorWarning}
                onLockCandidateTerminal={handleLockStudentTerminal}
              />
            </div>
          </div>
        )}

        {activeTab === 'students' && (
          <div className="space-y-6 animate-fade-in font-sans">
            <div className="bg-[#080d15]/40 border-y border-white/[0.14] overflow-hidden">
              <div className="border-b border-white/[0.12] px-4 sm:px-6 py-4 flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4">
                <div>
                  <span className="aegis-kicker">Academics / candidate accounts</span>
                  <h2 className="font-semibold text-lg text-white mt-1">Candidates roster</h2>
                  <p className="text-xs text-slate-400 mt-0.5">Browse registered students, edit records, toggle access permissions, or manage exam enrollments.</p>
                </div>
                <div className="w-full sm:w-64">
                  <input
                    type="text"
                    placeholder="Search candidates..."
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    className="aegis-input !min-h-[38px] !py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="overflow-x-auto">
                {studentsLoading ? (
                  <div className="text-center py-12 text-slate-400 text-xs font-medium">Loading candidates registry...</div>
                ) : students.length === 0 ? (
                  <div className="py-12 text-center text-slate-400 text-xs">No candidates registered yet.</div>
                ) : (
                  <table className="w-full min-w-[920px] text-left text-xs text-slate-300">
                    <caption className="sr-only">Candidate accounts with eligibility, access status, and available operations</caption>
                    <thead className="sticky top-0 z-10 bg-[#080d15] border-b border-white/[0.12] text-slate-400 uppercase font-semibold tracking-wider text-[11px]">
                      <tr>
                        <th className="px-5 py-3">Photo</th>
                        <th className="px-5 py-3">Candidate / App ID</th>
                        <th className="px-5 py-3">Credentials</th>
                        <th className="px-5 py-3">Category</th>
                        <th className="px-5 py-3">Status</th>
                        <th className="px-5 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {students
                        .filter(s => s.full_name?.toLowerCase().includes(studentSearch.toLowerCase()) || s.application_id?.toLowerCase().includes(studentSearch.toLowerCase()))
                        .map((student) => (
                          <tr key={student.id} className="hover:bg-white/[0.02] transition-colors">
                            <td className="px-5 py-3.5">
                              {student.photo_url ? (
                                <img src={student.photo_url} alt={student.full_name || 'Profile'} className="w-9 h-9 rounded-lg border border-white/[0.1] object-cover" />
                              ) : (
                                <div className="w-9 h-9 rounded-lg bg-white/[0.04] border border-white/[0.08] flex items-center justify-center text-slate-400">
                                  <User className="w-4 h-4" />
                                </div>
                              )}
                            </td>
                            <td className="px-5 py-3.5">
                              <p className="font-semibold text-white">{student.full_name || 'Student'}</p>
                              <p className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">{student.application_id || 'N/A'}</p>
                            </td>
                            <td className="px-5 py-3.5 font-mono text-[11px] text-slate-400 space-y-0.5">
                              <p className="truncate max-w-[220px]">{student.email || '—'}</p>
                              <p className="tabular-nums">DOB: {student.date_of_birth || '—'} · {student.phone || '—'}</p>
                            </td>
                            <td className="px-5 py-3.5">
                              <span className="bg-white/[0.04] border border-white/[0.08] text-slate-300 px-2 py-0.5 rounded-md text-[11px] font-medium">{student.category || 'General'}</span>
                            </td>
                            <td className="px-5 py-3.5">
                              <div className="flex gap-1.5">
                                {student.is_suspended && <span className="bg-amber-500/10 border border-amber-500/25 text-amber-300 text-[11px] font-medium px-2 py-0.5 rounded-md">Suspended</span>}
                                {student.is_banned && <span className="bg-rose-500/10 border border-rose-500/25 text-rose-300 text-[11px] font-medium px-2 py-0.5 rounded-md">Banned</span>}
                                {!student.is_suspended && !student.is_banned && <span className="bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-[11px] font-medium px-2 py-0.5 rounded-md">Active</span>}
                              </div>
                            </td>
                            <td className="px-5 py-3.5">
                              <div className="flex justify-end items-center gap-1.5 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDirectAccessStudent(student);
                                    setShowDirectAccessModal(true);
                                  }}
                                  className="min-h-[30px] bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 text-emerald-300 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap"
                                  title="Grant direct exam access without secret code or password"
                                >
                                  Direct Pass
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setStudentForBatchAssignment(student);
                                    setShowAssignBatchModal(true);
                                  }}
                                  className="min-h-[30px] bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/25 text-blue-300 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap"
                                  title="Assign candidate to batch cohort"
                                >
                                  Cohort
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAssignExamStudent(student);
                                    setShowAssignExamModal(true);
                                  }}
                                  className="min-h-[30px] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-slate-200 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  Assign Exam
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSuspendStudent(student.id, student.is_suspended)}
                                  className="min-h-[30px] bg-white/[0.04] hover:bg-amber-500/10 border border-white/[0.1] hover:border-amber-500/25 text-slate-300 hover:text-amber-300 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  {student.is_suspended ? 'Unsuspend' : 'Suspend'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleBanStudent(student.id, student.is_banned)}
                                  className="min-h-[30px] bg-white/[0.04] hover:bg-rose-500/10 border border-white/[0.1] hover:border-rose-500/25 text-slate-300 hover:text-rose-300 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  {student.is_banned ? 'Unban' : 'Ban'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setStudentToDelete(student);
                                    setShowDeleteStudentModal(true);
                                  }}
                                  className="min-h-[30px] bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'exams' && (
          <div className="space-y-6 animate-fade-in font-sans">
            <div className="bg-[#080d15]/40 border-y border-white/[0.14] overflow-hidden">
              <div className="border-b border-white/[0.12] px-4 sm:px-6 py-4 flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4">
                <div>
                  <span className="aegis-kicker">Academics / assessment lifecycle</span>
                  <h2 className="font-semibold text-lg text-white mt-1">Syllabus exams registry</h2>
                  <p className="text-xs text-slate-400 mt-0.5">Configure durations, lock or unlock attempts, publish exam visibility, or duplicate templates.</p>
                </div>
                <div className="w-full sm:w-64">
                  <input
                    type="text"
                    placeholder="Search exams..."
                    value={examSearch}
                    onChange={(e) => setExamSearch(e.target.value)}
                    className="aegis-input !min-h-[38px] !py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="overflow-x-auto">
                {examsLoading ? (
                  <div className="text-center py-12 text-slate-400 text-xs font-medium">Loading exams roster...</div>
                ) : exams.length === 0 ? (
                  <div className="py-12 text-center text-slate-400 text-xs">No exams configured yet.</div>
                ) : (
                  <table className="w-full min-w-[1080px] text-left text-xs text-slate-300">
                    <caption className="sr-only">Configured examinations with schedules, controls, status, and available operations</caption>
                    <thead className="sticky top-0 z-10 bg-[#080d15] border-b border-white/[0.12] text-slate-400 uppercase font-semibold tracking-wider text-[11px]">
                      <tr>
                        <th className="px-5 py-3">Exam / Subject</th>
                        <th className="px-5 py-3">Duration & Marks</th>
                        <th className="px-5 py-3">Testing Windows</th>
                        <th className="px-5 py-3">Lock State</th>
                        <th className="px-5 py-3">Status</th>
                        <th className="px-5 py-3">Proctoring</th>
                        <th className="px-5 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {exams
                        .filter(e => e.title?.toLowerCase().includes(examSearch.toLowerCase()) || e.subject?.toLowerCase().includes(examSearch.toLowerCase()))
                        .map((exam) => (
                          <tr key={exam.id} className="hover:bg-white/[0.02] transition-colors">
                            <td className="px-5 py-3.5">
                              <p className="font-semibold text-white">{exam.title || 'Exam'}</p>
                              <p className="text-[11px] text-slate-400 mt-0.5">{exam.subject || 'General'}</p>
                            </td>
                            <td className="px-5 py-3.5 font-mono tabular-nums">
                              <p className="font-medium text-slate-200">{exam.duration_minutes} mins</p>
                              <p className="text-[11px] text-slate-400 mt-0.5">{exam.total_marks} marks</p>
                            </td>
                            <td className="px-5 py-3.5 font-mono tabular-nums text-[11px] text-slate-400 space-y-0.5">
                              <p>Start: {(exam.start_datetime || exam.start_time) ? new Date(exam.start_datetime || exam.start_time).toLocaleString() : 'Open Access'}</p>
                              <p>End: {(exam.end_datetime || exam.end_time) ? new Date(exam.end_datetime || exam.end_time).toLocaleString() : 'No Expiry'}</p>
                            </td>
                            <td className="px-5 py-3.5">
                              {exam.is_locked ? (
                                <span className="bg-rose-500/10 border border-rose-500/25 text-rose-300 text-[11px] font-medium px-2 py-0.5 rounded-md">Locked</span>
                              ) : (
                                <span className="bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-[11px] font-medium px-2 py-0.5 rounded-md">Open</span>
                              )}
                            </td>
                            <td className="px-5 py-3.5">
                              <button
                                type="button"
                                onClick={() => toggleExamStatus(exam.id, exam.status)}
                                className={`min-h-[28px] text-[11px] font-medium capitalize px-2.5 py-0.5 rounded-md border transition-colors cursor-pointer ${
                                  exam.status === 'published'
                                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300 hover:bg-emerald-500/20'
                                    : 'bg-white/[0.04] border-white/[0.1] text-slate-300 hover:bg-white/[0.08]'
                                }`}
                              >
                                {exam.status || 'draft'}
                              </button>
                            </td>
                            <td className="px-5 py-3.5">
                              {(() => {
                                const pFlags = resolveExamProctoringFlags(exam);
                                const isAnyActive = pFlags.proctoringEnabled || pFlags.strictModeEnabled;
                                const badgeStyle = pFlags.proctoringEnabled && pFlags.aiProctoringEnabled
                                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300 hover:bg-emerald-500/20'
                                  : pFlags.proctoringEnabled
                                  ? 'bg-cyan-500/10 border-cyan-500/25 text-cyan-300 hover:bg-cyan-500/20'
                                  : pFlags.strictModeEnabled
                                  ? 'bg-amber-500/10 border-amber-500/25 text-amber-300 hover:bg-amber-500/20'
                                  : 'bg-rose-500/10 border-rose-500/25 text-rose-300 hover:bg-rose-500/20';
                                const dotStyle = pFlags.proctoringEnabled && pFlags.aiProctoringEnabled
                                  ? 'bg-emerald-400'
                                  : pFlags.proctoringEnabled
                                  ? 'bg-cyan-400'
                                  : pFlags.strictModeEnabled
                                  ? 'bg-amber-400'
                                  : 'bg-rose-400';
                                const label = pFlags.proctoringEnabled && pFlags.aiProctoringEnabled
                                  ? 'Active'
                                  : pFlags.proctoringEnabled
                                  ? 'Live Only'
                                  : pFlags.strictModeEnabled
                                  ? 'Strict CBT'
                                  : 'Off';
                                return (
                                  <button
                                    type="button"
                                    onClick={() => handleToggleExamProctoring(exam.id, isAnyActive)}
                                    className={`min-h-[28px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${badgeStyle}`}
                                    title="Click to toggle Proctoring & Strict Mode enforcement for this exam"
                                  >
                                    <span className={`w-1.5 h-1.5 rounded-full ${dotStyle}`} />
                                    <span>{label}</span>
                                  </button>
                                );
                              })()}
                            </td>
                            <td className="px-5 py-3.5">
                              <div className="flex justify-end items-center gap-1.5">
                                <Link
                                  to={`/admin/exams/${exam.id}/questions`}
                                  className="min-h-[30px] inline-flex items-center bg-white/[0.04] hover:bg-blue-500/15 border border-white/[0.1] hover:border-blue-500/30 text-slate-200 hover:text-blue-300 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors"
                                >
                                  Questions
                                </Link>
                                <button
                                  type="button"
                                  onClick={() => handleOpenEditExam(exam)}
                                  className="min-h-[30px] bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/25 text-blue-300 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDuplicateExam(exam)}
                                  className="min-h-[30px] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-slate-300 hover:text-white px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer"
                                >
                                  Duplicate
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteExam(exam.id, exam.title)}
                                  className="min-h-[30px] bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer"
                                >
                                  Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'batches' && (
          <div className="space-y-8 animate-fade-in font-sans">
            {/* Header / Actions Card */}
            <div className="bg-[#090D16]/40 border border-white/5 rounded-2xl p-6 relative overflow-hidden">
              <div className="absolute top-0 left-0 w-full h-0.5 bg-gradient-to-r from-cyan-500 via-blue-500 to-indigo-500" />
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
                <div>
                  <h2 className="font-bold uppercase tracking-wider text-sm text-white flex items-center gap-2">
                    <span>📚</span> Batches & Cohorts Management Suite
                  </h2>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Create student batches, manage Join Codes, assign existing exams to cohorts, post announcements, and upload batch study notes.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => setShowCreateBatchModal(true)}
                    className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black text-[10px] uppercase px-4 py-2 rounded-xl transition-all cursor-pointer shadow-lg flex items-center gap-1.5"
                  >
                    <span>➕</span> Create Batch
                  </button>
                  <button
                    onClick={() => setShowAssignExamBatchModal(true)}
                    className="bg-indigo-600 hover:bg-indigo-500 text-white font-black text-[10px] uppercase px-4 py-2 rounded-xl transition-all cursor-pointer shadow-lg flex items-center gap-1.5"
                  >
                    <span>🔗</span> Move Exam to Batch
                  </button>
                  <button
                    onClick={() => setShowBatchAnnouncementModal(true)}
                    className="bg-amber-600 hover:bg-amber-500 text-white font-black text-[10px] uppercase px-4 py-2 rounded-xl transition-all cursor-pointer shadow-lg flex items-center gap-1.5"
                  >
                    <span>📢</span> Post Announcement
                  </button>
                  <button
                    onClick={() => setShowBatchMaterialModal(true)}
                    className="bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[10px] uppercase px-4 py-2 rounded-xl transition-all cursor-pointer shadow-lg flex items-center gap-1.5"
                  >
                    <span>📁</span> Upload Study Material
                  </button>
                </div>
              </div>

              {/* Search Bar */}
              <div className="mb-6">
                <input
                  type="text"
                  placeholder="Search batches by title, class, or join code..."
                  value={batchSearch}
                  onChange={(e) => setBatchSearch(e.target.value)}
                  className="w-full bg-[#020205]/60 border border-white/10 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-cyan-500/80 transition-colors"
                />
              </div>

              {/* Batches Grid */}
              {batchesLoading ? (
                <div className="py-12 text-center text-slate-500 text-xs font-bold animate-pulse">Loading batches registry...</div>
              ) : batches.length === 0 ? (
                <div className="py-12 text-center text-slate-500 text-xs italic bg-black/20 rounded-xl border border-white/5">
                  No student batches configured yet. Click "+ Create Batch" to get started.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {batches
                    .filter(b => b.title?.toLowerCase().includes(batchSearch.toLowerCase()) || b.class_name?.toLowerCase().includes(batchSearch.toLowerCase()) || b.join_code?.toLowerCase().includes(batchSearch.toLowerCase()))
                    .map((batch) => (
                      <div key={batch.id} className="bg-white/[0.02] border border-white/10 hover:border-cyan-500/30 rounded-2xl p-4 flex flex-col justify-between transition-all group relative overflow-hidden">
                        <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-cyan-500 to-indigo-500" />
                        <div>
                          {/* Batch Image Banner — Resiliency Fallback Without External Stock URLs */}
                          <div className="relative min-h-[140px] max-h-[220px] w-full bg-[#0E1015] rounded-xl overflow-hidden mb-3 border border-white/[0.08] group flex items-center justify-center p-2">
                            {(batch.banner_url || batch.thumbnail_url || batch.image_url) ? (
                              <img
                                src={batch.banner_url || batch.thumbnail_url || batch.image_url}
                                alt={batch.title}
                                referrerPolicy="no-referrer"
                                className="relative z-10 max-w-full max-h-[200px] w-auto h-auto object-contain rounded-lg shadow-md"
                                onError={(e) => { e.currentTarget.style.display = 'none'; }}
                              />
                            ) : (
                              <div className="flex flex-col items-center justify-center py-6 text-slate-500">
                                <BookOpen className="w-7 h-7 text-blue-400/70 mb-1.5" />
                                <span className="text-[11px] font-medium text-slate-400">{batch.title}</span>
                              </div>
                            )}
                            <div className="absolute top-2 left-2 right-2 z-30 flex items-center justify-between pointer-events-none">
                              <span className="bg-blue-500/20 text-blue-300 border border-blue-400/30 text-[10px] font-semibold px-2 py-0.5 rounded-md">
                                {batch.badge_text || 'Cohort'}
                              </span>
                              <span className="text-[10px] text-slate-200 font-mono bg-[#0C0D10]/85 px-2 py-0.5 rounded-md border border-white/15">
                                {batch.class_name || 'All Classes'}
                              </span>
                            </div>
                          </div>
                          
                          <div className="flex items-center justify-between mt-2">
                            <h3 className="font-bold text-white text-base group-hover:text-cyan-400 transition-colors">{batch.title}</h3>
                            <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider border ${
                              batch.visibility === 'private'
                                ? 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                                : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                            }`}>
                              {batch.visibility === 'private' ? '🔒 Private' : '🌐 Public'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-1 line-clamp-2">{batch.description || 'No description provided.'}</p>
                          
                          {/* Access & Fee Box */}
                          <div className="mt-4 p-3 bg-black/40 border border-white/10 rounded-xl flex items-center justify-between gap-2">
                            {batch.access_policy === 'paid' || Number(batch.price_paise || 0) > 0 ? (
                              <>
                                <div>
                                  <span className="text-[8px] text-slate-500 font-bold uppercase tracking-wider block">Automated Payment Gated</span>
                                  <span className="font-mono font-black text-cyan-300 text-xs tracking-wider">
                                    {formatMinorCurrency(batch.price_paise || 0, batch.currency || 'INR')}
                                    {Number(batch.tax_percent || 0) > 0 ? ` (+${batch.tax_percent}% tax)` : ''}
                                  </span>
                                </div>
                                <span className="text-[9px] bg-cyan-500/10 text-cyan-300 border border-cyan-500/30 font-bold px-2.5 py-1 rounded uppercase">
                                  No Join Code
                                </span>
                              </>
                            ) : (
                              <>
                                <div>
                                  <span className="text-[8px] text-slate-500 font-bold uppercase tracking-wider block">
                                    {batch.access_policy === 'free' ? 'Open Access Batch' : batch.access_policy === 'invite_only' ? 'Admin Invite Only' : 'Student Join Code'}
                                  </span>
                                  <span className="font-mono font-black text-cyan-300 text-xs tracking-wider">{batch.join_code || 'N/A'}</span>
                                </div>
                                {batch.join_code && (
                                  <button
                                    onClick={() => {
                                      navigator.clipboard.writeText(batch.join_code);
                                      toast.success(`Join code ${batch.join_code} copied!`);
                                    }}
                                    className="text-[9px] bg-white/10 hover:bg-white/20 text-slate-200 font-bold px-2.5 py-1 rounded transition-colors cursor-pointer"
                                  >
                                    Copy Code
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </div>

                        {/* Batch Card Action Controls */}
                        <div className="mt-5 pt-4 border-t border-white/5 flex flex-wrap gap-2 items-center">
                          <button
                            onClick={() => {
                              setEditingBatch({
                                ...batch,
                                access_policy: batch.access_policy || (Number(batch.price_paise || 0) > 0 ? 'paid' : (batch.is_free ? 'free' : 'passcode')),
                                price_rupees: batch.price_paise ? (Number(batch.price_paise) / 100).toString() : '',
                                currency: batch.currency || 'INR',
                                tax_percent: String(batch.tax_percent ?? 0),
                                access_duration_days: batch.access_duration_days ? String(batch.access_duration_days) : ''
                              });
                              setShowEditBatchModal(true);
                            }}
                            className="text-[9px] bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 font-bold px-2 py-1.5 rounded-lg transition-colors cursor-pointer"
                            title="Edit Batch details"
                          >
                            ✏️ Edit
                          </button>
                          <button
                            onClick={() => handleInspectBatchStudents(batch)}
                            className="text-[9px] bg-teal-500/10 hover:bg-teal-500/20 text-teal-300 border border-teal-500/30 font-bold px-2 py-1.5 rounded-lg transition-colors cursor-pointer flex items-center gap-1"
                            title="Inspect Enrolled Students"
                          >
                            👥 Roster
                          </button>
                          <button
                            onClick={() => {
                              setSelectedBatchForEmail(batch);
                              setShowBatchEmailInviteModal(true);
                            }}
                            className="text-[9px] bg-purple-500/10 hover:bg-purple-500/20 text-purple-300 border border-purple-500/30 font-bold px-2 py-1.5 rounded-lg transition-colors cursor-pointer"
                            title="Send professional custom email invite"
                          >
                            ✉️ Send Invite
                          </button>
                          <button
                            onClick={() => {
                              setSelectedBatchForExam(batch);
                              setShowAssignExamBatchModal(true);
                            }}
                            className="text-[9px] bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-400 border border-indigo-500/30 font-bold px-2 py-1.5 rounded-lg transition-colors cursor-pointer"
                          >
                            + Exam
                          </button>
                          <button
                            onClick={() => {
                              setSelectedBatchForAnnouncement(batch);
                              setShowBatchAnnouncementModal(true);
                            }}
                            className="text-[9px] bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 font-bold px-2 py-1.5 rounded-lg transition-colors cursor-pointer"
                          >
                            + Announce
                          </button>
                          <button
                            onClick={() => {
                              setSelectedBatchForMaterial(batch);
                              setShowBatchMaterialModal(true);
                            }}
                            className="text-[9px] bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-bold px-2 py-1.5 rounded-lg transition-colors cursor-pointer"
                          >
                            + Notes
                          </button>
                          <button
                            onClick={() => handleDeleteBatch(batch.id, batch.title)}
                            className="text-[9px] bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 font-bold px-2 py-1.5 rounded-lg transition-colors cursor-pointer ml-auto"
                            title="Delete Batch"
                          >
                            🗑️
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </div>

            {/* Super-Admin Vouchers & Automated Batch Payment Ledger */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Hashed Voucher Governance */}
              <div className="lg:col-span-5 bg-[#090D16]/40 border border-white/5 rounded-2xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-bold uppercase tracking-wider text-xs text-white flex items-center gap-2">
                      <Ticket className="w-4 h-4 text-cyan-400" />
                      Hashed Discount &amp; Waiver Vouchers
                    </h3>
                    <p className="text-[10px] text-slate-400 mt-0.5">Stored as one-way HMAC-SHA256 digests with atomic DB redemption.</p>
                  </div>
                  <button
                    type="button"
                    onClick={loadVouchersAndOrders}
                    className="text-[10px] bg-white/5 hover:bg-white/10 text-slate-300 px-2.5 py-1 rounded-lg cursor-pointer"
                  >
                    Refresh
                  </button>
                </div>

                <form onSubmit={handleCreateVoucher} className="space-y-3 bg-black/30 p-4 rounded-xl border border-white/5">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Code *</label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. SCHOLAR100"
                        value={voucherForm.code}
                        onChange={(e) => setVoucherForm({ ...voucherForm, code: e.target.value.toUpperCase() })}
                        className="w-full bg-black/50 border border-white/10 rounded-lg px-3 py-1.5 text-xs font-mono text-cyan-300 uppercase focus:outline-none focus:border-cyan-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Discount Type</label>
                      <select
                        value={voucherForm.discount_type}
                        onChange={(e) => setVoucherForm({ ...voucherForm, discount_type: e.target.value })}
                        className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                      >
                        <option value="percent">Percent Off (%)</option>
                        <option value="flat_paise">Flat Amount Off</option>
                        <option value="full_waiver">100% Fee Waiver</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">
                        {voucherForm.discount_type === 'flat_paise' ? 'Amount (₹/$)' : 'Value (%)'}
                      </label>
                      <input
                        type="number"
                        min="1"
                        disabled={voucherForm.discount_type === 'full_waiver'}
                        value={voucherForm.discount_type === 'full_waiver' ? '100' : voucherForm.discount_value}
                        onChange={(e) => setVoucherForm({ ...voucherForm, discount_value: e.target.value })}
                        className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono disabled:opacity-50"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Max Uses</label>
                      <input
                        type="number"
                        min="1"
                        value={voucherForm.max_uses}
                        onChange={(e) => setVoucherForm({ ...voucherForm, max_uses: e.target.value })}
                        className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Scope Batch</label>
                      <select
                        value={voucherForm.batch_id}
                        onChange={(e) => setVoucherForm({ ...voucherForm, batch_id: e.target.value })}
                        className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white"
                      >
                        <option value="">All Batches</option>
                        {batches.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Per Student</label>
                      <input
                        type="number"
                        min="1"
                        max="100"
                        value={voucherForm.per_student_limit}
                        onChange={(e) => setVoucherForm({ ...voucherForm, per_student_limit: e.target.value })}
                        className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Min Order (₹/$ Opt)</label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        placeholder="0"
                        value={voucherForm.min_order_rupees}
                        onChange={(e) => setVoucherForm({ ...voucherForm, min_order_rupees: e.target.value })}
                        className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Expires At (Opt)</label>
                      <input
                        type="datetime-local"
                        value={voucherForm.expires_at}
                        onChange={(e) => setVoucherForm({ ...voucherForm, expires_at: e.target.value })}
                        className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={creatingVoucher}
                    className="w-full bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black text-[10px] uppercase py-2 rounded-lg transition-all cursor-pointer disabled:opacity-50"
                  >
                    {creatingVoucher ? 'Hashing & Saving...' : '+ Create Hashed Voucher'}
                  </button>
                </form>

                <div className="space-y-2 max-h-60 overflow-y-auto">
                  {vouchersLoading ? (
                    <p className="text-[11px] text-slate-500">Loading vouchers...</p>
                  ) : vouchers.length === 0 ? (
                    <p className="text-[11px] text-slate-500 italic">No vouchers configured yet.</p>
                  ) : vouchers.map((v) => (
                    <div key={v.id} className="p-2.5 rounded-xl bg-black/40 border border-white/5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-mono font-bold text-cyan-300">{v.code_preview}</p>
                        <p className="text-[10px] text-slate-400">
                          {v.discount_type === 'full_waiver'
                            ? '100% Waiver'
                            : v.discount_type === 'flat_paise'
                              ? `${formatMinorCurrency(v.discount_value, 'INR')} off`
                              : `${v.discount_value}% off`}
                          {' · '}{v.used_count}/{v.max_uses} used · {v.per_student_limit || 1}/student
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleVoucher(v.id)}
                        className={`text-[9px] font-bold px-2.5 py-1 rounded uppercase border cursor-pointer ${
                          v.is_active
                            ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                            : 'bg-slate-800 text-slate-400 border-white/10'
                        }`}
                      >
                        {v.is_active ? 'Active' : 'Paused'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Payment Orders & Receipts Ledger */}
              <div className="lg:col-span-7 bg-[#090D16]/40 border border-white/5 rounded-2xl p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-bold uppercase tracking-wider text-xs text-white flex items-center gap-2">
                      <CreditCard className="w-4 h-4 text-emerald-400" />
                      Automated Batch Payment Orders &amp; Receipts
                    </h3>
                    <p className="text-[10px] text-slate-400 mt-0.5">Server-verified Razorpay, Cashfree, Stripe, and 100% waiver settlements.</p>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <span className="text-[10px] font-mono text-slate-400 tabular-nums">{adminPaymentOrders.length} orders</span>
                    <button
                      type="button"
                      onClick={() => handleTabChange('telemetry-analytics')}
                      className="text-[10px] font-semibold bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 px-2.5 py-1 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      Webhooks &amp; Analytics →
                    </button>
                  </div>
                </div>

                <div className="space-y-2 max-h-[380px] overflow-y-auto">
                  {adminPaymentOrdersLoading ? (
                    <p className="text-[11px] text-slate-500">Loading payment ledger...</p>
                  ) : adminPaymentOrders.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500 italic bg-black/20 rounded-xl border border-white/5">
                      No payment orders recorded yet. Manual enrollment and free/passcode batches remain unaffected.
                    </div>
                  ) : adminPaymentOrders.map((ord) => (
                    <div key={ord.id} className="p-3 rounded-xl bg-black/40 border border-white/5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-white">{ord.receipt_no}</span>
                          <span className={`text-[9px] font-mono uppercase px-2 py-0.5 rounded ${
                            ord.status === 'verified'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : ord.status === 'refunded' || ord.status === 'disputed'
                                ? 'bg-rose-500/15 text-rose-300'
                                : 'bg-amber-500/15 text-amber-300'
                          }`}>
                            {ord.status}
                          </span>
                          <span className="text-[10px] font-mono text-cyan-300 uppercase">{ord.gateway}</span>
                        </div>
                        <p className="text-[11px] text-slate-300 mt-1 truncate">
                          {ord.student_snapshot?.name || 'Student'} → {ord.batch_snapshot?.title || 'Batch'} · <span className="font-mono font-semibold text-white">{formatMinorCurrency(ord.total_paise, ord.currency)}</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => printPaymentReceipt({ order: ord })}
                          className="text-[9px] bg-white/10 hover:bg-white/20 text-slate-200 font-bold px-2.5 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer"
                        >
                          <Printer className="w-3 h-3" /> Receipt
                        </button>
                        {ord.status === 'verified' && (
                          <button
                            type="button"
                            onClick={() => handleRevokePaymentOrder(ord)}
                            className="text-[9px] bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 font-bold px-2.5 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer"
                          >
                            <Ban className="w-3 h-3" /> Revoke
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================
            STUDENT APPLICATIONS REVIEW SYSTEM
            ======================================================== */}
        {activeTab === 'applications' && (
          <div className="space-y-6 animate-fade-in font-sans">
            {/* Header & Controls Card */}
            <div className="bg-[#090D16]/60 border border-white/5 rounded-2xl p-6 relative overflow-hidden shadow-2xl">
              <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-purple-500 via-pink-500 to-cyan-500" />
              <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 mb-6">
                <div>
                  <h2 className="text-xl font-black text-white tracking-tight flex items-center gap-3 uppercase">
                    <span>📋</span> Student Admissions & Applications Ledger
                  </h2>
                  <p className="text-xs text-slate-400 mt-1">
                    Review incoming student applications from the online portal, verify applicant credentials, assign cohorts, and trigger automated emails.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    onClick={() => fetchStudentApplications()}
                    disabled={applicationsLoading}
                    className="px-4 py-2 bg-white/5 hover:bg-white/10 text-purple-300 border border-purple-500/20 rounded-xl text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <span>🔄</span> Refresh Applications
                  </button>
                </div>
              </div>

              {/* Metric Counters Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
                <div className="bg-black/40 border border-white/5 rounded-xl p-3.5 flex flex-col justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">Total Applications</span>
                  <span className="text-xl font-black text-white mt-1">{studentApplications.length}</span>
                </div>
                <div className="bg-purple-950/20 border border-purple-500/20 rounded-xl p-3.5 flex flex-col justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wider text-purple-400 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-purple-400 animate-ping" />
                    Pending Review
                  </span>
                  <span className="text-xl font-black text-purple-300 mt-1">
                    {studentApplications.filter(a => a.status === 'PENDING').length}
                  </span>
                </div>
                <div className="bg-emerald-950/20 border border-emerald-500/20 rounded-xl p-3.5 flex flex-col justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wider text-emerald-400">Approved & Enrolled</span>
                  <span className="text-xl font-black text-emerald-300 mt-1">
                    {studentApplications.filter(a => a.status === 'APPROVED').length}
                  </span>
                </div>
                <div className="bg-red-950/20 border border-red-500/20 rounded-xl p-3.5 flex flex-col justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wider text-red-400">Rejected</span>
                  <span className="text-xl font-black text-red-300 mt-1">
                    {studentApplications.filter(a => a.status === 'REJECTED').length}
                  </span>
                </div>
              </div>

              {/* Filter Tabs & Search Bar */}
              <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between pt-4 border-t border-white/5">
                {/* Status Filter Pills */}
                <div className="flex flex-wrap gap-1.5 bg-black/40 p-1 rounded-xl border border-white/5">
                  {['ALL', 'PENDING', 'APPROVED', 'REJECTED'].map((st) => (
                    <button
                      key={st}
                      onClick={() => {
                        setAppStatusFilter(st);
                        fetchStudentApplications(st, appSearchQuery);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition-all cursor-pointer ${
                        appStatusFilter === st
                          ? 'bg-gradient-to-r from-purple-500 to-indigo-500 text-white shadow-md'
                          : 'text-slate-400 hover:text-white hover:bg-white/5'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>

                {/* Search Bar */}
                <div className="relative flex-1 sm:max-w-xs">
                  <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500 text-xs">🔍</span>
                  <input
                    type="text"
                    placeholder="Search candidate, app ID, email..."
                    value={appSearchQuery}
                    onChange={(e) => {
                      setAppSearchQuery(e.target.value);
                      fetchStudentApplications(appStatusFilter, e.target.value);
                    }}
                    className="w-full bg-black/40 border border-white/10 rounded-xl pl-9 pr-4 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-purple-500 transition-colors"
                  />
                </div>
              </div>
            </div>

            {/* Applications Table / Cards */}
            <div className="bg-[#090D16]/40 border border-white/5 rounded-2xl overflow-hidden shadow-2xl">
              {applicationsLoading ? (
                <div className="py-20 text-center text-purple-400 text-xs font-bold animate-pulse space-y-2">
                  <div className="text-2xl">📋</div>
                  <p>Retrieving student application dossiers from secure database...</p>
                </div>
              ) : studentApplications.length === 0 ? (
                <div className="py-20 text-center text-slate-500 space-y-3">
                  <span className="text-4xl block">📭</span>
                  <h4 className="text-base font-bold text-white">No Applications Found</h4>
                  <p className="text-xs max-w-sm mx-auto text-slate-400">
                    No student applications matching filter "{appStatusFilter}" {appSearchQuery ? `and query "${appSearchQuery}"` : ''}.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs text-slate-300">
                    <thead className="bg-white/[0.02] border-b border-white/5 text-slate-400 uppercase font-black tracking-wider text-[9px]">
                      <tr>
                        <th className="px-6 py-4">Application ID</th>
                        <th className="px-6 py-4">Candidate & Target Exam</th>
                        <th className="px-6 py-4">Contact Details</th>
                        <th className="px-6 py-4">Location</th>
                        <th className="px-6 py-4">Verification</th>
                        <th className="px-6 py-4">Status</th>
                        <th className="px-6 py-4 text-center">Decision Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {studentApplications.map((app) => {
                        const isPending = app.status === 'PENDING';
                        const isApproved = app.status === 'APPROVED';
                        const isRejected = app.status === 'REJECTED';

                        return (
                          <tr key={app.id} className="hover:bg-white/[0.01] transition-colors">
                            <td className="px-6 py-4">
                              <span className="font-mono font-bold text-purple-300 text-xs">
                                {app.application_no || 'APP-' + app.id.slice(0, 8)}
                              </span>
                              <p className="text-[10px] text-slate-500 mt-0.5 font-mono">
                                {new Date(app.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                              </p>
                            </td>

                            <td className="px-6 py-4">
                              <p className="font-bold text-white text-sm">{app.candidate_name || app.full_name || 'Candidate'}</p>
                              <div className="flex items-center gap-2 mt-0.5 text-[10px] text-slate-400">
                                <span>{app.gender || 'N/A'}</span>
                                <span>•</span>
                                <span className="text-cyan-400 font-semibold">{app.category || 'General'}</span>
                                <span>•</span>
                                <span>DOB: {app.date_of_birth || 'N/A'}</span>
                              </div>
                              {app.exam_name && (
                                <span className="inline-block mt-1 text-[9px] bg-indigo-500/10 text-indigo-300 border border-indigo-500/20 px-2 py-0.5 rounded font-medium">
                                  Exam: {app.exam_name}
                                </span>
                              )}
                            </td>

                            <td className="px-6 py-4 font-mono text-[11px] text-slate-300 space-y-0.5">
                              <p className="text-slate-300">✉️ {app.email}</p>
                              <p className="text-slate-400">📞 {app.mobile_number || app.phone || 'N/A'}</p>
                            </td>

                            <td className="px-6 py-4 text-[11px] text-slate-400">
                              <p className="text-white font-medium">{app.city || 'N/A'}</p>
                              <p className="text-[10px] text-slate-500">{app.state || ''}</p>
                            </td>

                            <td className="px-6 py-4">
                              {app.email_verified || app.otp_verified ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full">
                                  <span>✓</span> OTP Verified
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-400 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded-full">
                                  <span>⚠️</span> Unverified
                                </span>
                              )}
                            </td>

                            <td className="px-6 py-4">
                              <span className={`inline-block text-[10px] font-black uppercase px-2.5 py-1 rounded-full border ${
                                isPending
                                  ? 'bg-purple-500/10 text-purple-400 border-purple-500/30 animate-pulse'
                                  : isApproved
                                  ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                                  : 'bg-red-500/10 text-red-400 border-red-500/30'
                              }`}>
                                {app.status}
                              </span>
                            </td>

                            <td className="px-6 py-4">
                              <div className="flex items-center justify-center gap-1.5 flex-wrap">
                                <button
                                  onClick={() => setSelectedAppForDossier(app)}
                                  className="px-2.5 py-1.5 bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 rounded-lg text-[10px] font-bold uppercase transition-all cursor-pointer flex items-center gap-1"
                                  title="Inspect full candidate details"
                                >
                                  👁️ Dossier
                                </button>

                                {isPending && (
                                  <>
                                    <button
                                      disabled={processingAppId === app.id}
                                      onClick={() => setSelectedAppForApproval(app)}
                                      className="px-2.5 py-1.5 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-slate-950 font-black rounded-lg text-[10px] uppercase tracking-wider transition-all cursor-pointer shadow-md disabled:opacity-50 flex items-center gap-1"
                                      title="Approve and assign batch"
                                    >
                                      🟢 Approve
                                    </button>

                                    <button
                                      disabled={processingAppId === app.id}
                                      onClick={() => setSelectedAppForRejection(app)}
                                      className="px-2.5 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 font-bold rounded-lg text-[10px] uppercase tracking-wider transition-all cursor-pointer disabled:opacity-50 flex items-center gap-1"
                                      title="Reject with custom reason"
                                    >
                                      🔴 Reject
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'access-requests' && (
          <div className="space-y-6 animate-fade-in font-sans">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-black/40 p-6 rounded-2xl border border-white/5 shadow-2xl">
              <div>
                <h3 className="text-2xl font-black text-white tracking-tight flex items-center gap-3">
                  <span>🔑</span> Candidate Exam Access Requests
                </h3>
                <p className="text-xs text-slate-400 mt-1">Verify student identity and grant permission to give proctored examinations.</p>
              </div>
              <button
                onClick={fetchExamAccessRequests}
                className="px-4 py-2 bg-white/5 hover:bg-white/10 text-amber-400 border border-amber-500/20 rounded-xl text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer"
              >
                <span>🔄 Sync Requests</span>
              </button>
            </div>

            {loadingAccessRequests ? (
              <div className="p-12 text-center text-slate-400 text-xs font-bold animate-pulse">
                Fetching candidate requests from encrypted ledger...
              </div>
            ) : examAccessRequests.length === 0 ? (
              <div className="bg-[#090b14] border border-white/5 rounded-3xl p-16 text-center text-slate-500 space-y-3">
                <span className="text-5xl">🔑</span>
                <h4 className="text-lg font-bold text-white">No Pending Access Requests</h4>
                <p className="text-xs max-w-sm mx-auto text-slate-400">All candidate exam access requests have been verified and processed by Superadmin.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {examAccessRequests.map(req => {
                  const studentName = req.students?.full_name || 'Candidate';
                  const appId = req.students?.application_id || req.student_id;
                  const rollNo = req.students?.roll_number || 'N/A';
                  const examTitle = req.exams?.title || 'Examination';
                  const isPending = req.status === 'pending';

                  return (
                    <div
                      key={req.id}
                      className="bg-[#0b0c16] border border-white/10 hover:border-amber-500/40 rounded-2xl p-5 space-y-4 shadow-xl relative overflow-hidden group transition-all"
                    >
                      <div className="flex items-center justify-between border-b border-white/5 pb-3">
                        <div>
                          <h4 className="font-black text-white text-sm">{studentName}</h4>
                          <p className="text-[10px] text-slate-400 font-mono mt-0.5">App ID: {appId} • Roll: {rollNo}</p>
                        </div>
                        <span className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-full border ${
                          isPending ? 'bg-amber-500/10 text-amber-400 border-amber-500/20 animate-pulse' :
                          req.status === 'approved' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' :
                          'bg-red-500/10 text-red-400 border-red-500/20'
                        }`}>
                          {req.status}
                        </span>
                      </div>

                      <div className="space-y-1">
                        <p className="text-xs font-bold text-indigo-300">Target Exam: {examTitle}</p>
                        <p className="text-[11px] text-slate-400">Requested: {new Date(req.created_at).toLocaleString('en-GB')}</p>
                      </div>

                      {req.direct_access ? (
                        <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl text-emerald-400 text-xs font-bold flex items-center justify-between">
                          <span className="flex items-center gap-1.5">⚡ Direct Exam Pass Active (No Code / Password Needed)</span>
                          <span className="text-[10px] uppercase font-mono px-2 py-0.5 bg-emerald-500/20 rounded">UNRESTRICTED</span>
                        </div>
                      ) : null}

                      {isPending && (
                        <div className="space-y-2 pt-2 border-t border-white/5">
                          <div className="flex gap-2">
                            <button
                              disabled={processingAccessReqId === req.id}
                              onClick={() => handleApproveExamAccess(req)}
                              className="flex-1 py-2.5 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black text-xs uppercase tracking-wider rounded-xl transition-all shadow-md cursor-pointer disabled:opacity-50"
                            >
                              {processingAccessReqId === req.id ? 'Verifying...' : '🟢 Standard Approval'}
                            </button>

                            <button
                              disabled={processingAccessReqId === req.id}
                              onClick={() => handleRejectExamAccess(req)}
                              className="py-2.5 px-4 bg-white/5 hover:bg-red-500/20 text-red-400 border border-red-500/20 font-bold text-xs uppercase tracking-wider rounded-xl transition-all cursor-pointer disabled:opacity-50"
                            >
                              🔴 Reject
                            </button>
                          </div>

                          <button
                            disabled={processingAccessReqId === req.id || grantingDirectPass}
                            onClick={() => handleGrantDirectExamAccess({
                              studentId: req.student_id || req.students?.id,
                              examId: req.exam_id || req.exams?.id,
                              requestId: req.id
                            })}
                            className="w-full py-2.5 bg-gradient-to-r from-amber-400 via-orange-500 to-yellow-400 hover:from-amber-300 hover:to-yellow-300 text-slate-950 font-black text-xs uppercase tracking-wider rounded-xl transition-all shadow-lg cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
                          >
                            <span>⚡</span> Grant Direct Pass (No Secret Code / Password Required)
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'ai-limits' && (
          <div className="space-y-6 animate-fade-in font-sans">
            {/* Top AI Governance HUD */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
              <div className="aegis-card-interactive rounded-2xl p-5">
                <span className="text-xs font-medium text-slate-400 block">Global Default Quota</span>
                <div className="flex items-baseline gap-2 mt-2">
                  <span className="text-3xl font-bold text-white tabular-nums">{aiDefaultQuota}</span>
                  <span className="text-xs text-slate-400">queries / day</span>
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <input
                    type="number"
                    min="1"
                    max="500"
                    aria-label="Global daily AI quota"
                    defaultValue={aiDefaultQuota}
                    onBlur={(e) => handleUpdateDefaultQuota(e.target.value)}
                    className="w-20 min-h-[36px] bg-[#0E1015] border border-white/[0.12] rounded-lg px-2 py-1 text-xs text-white text-center font-mono tabular-nums font-semibold focus:outline-none focus:border-blue-400"
                  />
                  <span className="text-[11px] text-slate-500">Auto-saves on blur</span>
                </div>
              </div>

              <div className="aegis-card-interactive rounded-2xl p-5">
                <span className="text-xs font-medium text-slate-400 block">Active Quota Lockouts</span>
                <div className="flex items-baseline gap-2 mt-2">
                  <span className={`text-3xl font-bold tabular-nums ${aiLockedStudents.length > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>
                    {aiLockedStudents.length}
                  </span>
                  <span className="text-xs text-slate-400">candidates locked</span>
                </div>
                <p className="text-xs text-slate-500 mt-3">
                  {aiLockedStudents.length > 0 ? 'Quota cooldown active' : 'No active lockouts triggered'}
                </p>
              </div>

              <div className="aegis-card-interactive rounded-2xl p-5">
                <span className="text-xs font-medium text-slate-400 block">Exam Integrity Shield</span>
                <div className="flex items-center gap-2 mt-2">
                  <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
                  <span className="text-lg font-bold text-white">Active Shield</span>
                </div>
                <p className="text-xs text-emerald-400/90 mt-3">
                  AI Doubt Solver blocked during active CBT sessions.
                </p>
              </div>

              <div className="aegis-card-interactive rounded-2xl p-5">
                <span className="text-xs font-medium text-slate-400 block">Custom Overrides</span>
                <div className="flex items-baseline gap-2 mt-2">
                  <span className="text-3xl font-bold text-blue-400 tabular-nums">
                    {aiBatchOverrides.length + aiStudentOverrides.length}
                  </span>
                  <span className="text-xs text-slate-400">active rules</span>
                </div>
                <p className="text-xs text-slate-500 mt-3 tabular-nums">
                  {aiBatchOverrides.length} batch · {aiStudentOverrides.length} candidate rules
                </p>
              </div>
            </div>

            {/* Active Server Quota Lockout Ledger */}
            <div className="aurora-border-card rounded-2xl p-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
                <div>
                  <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                    <Lock className="w-4 h-4 text-amber-400" />
                    <span>Active Server Quota Lockouts</span>
                    {aiLockedStudents.length > 0 && (
                      <span className="bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[11px] font-semibold tabular-nums px-2 py-0.5 rounded-full">
                        {aiLockedStudents.length} active
                      </span>
                    )}
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Candidates who exhausted their daily limit remain locked until 12:00 AM IST unless unlocked by an operator.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={loadAIQuotaData}
                  disabled={aiQuotaLoading}
                  className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#191B22] hover:bg-[#1E222B] border border-white/[0.1] text-xs font-medium text-slate-200 cursor-pointer shrink-0 transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${aiQuotaLoading ? 'animate-spin' : ''}`} />
                  <span>{aiQuotaLoading ? 'Refreshing...' : 'Refresh Locks'}</span>
                </button>
              </div>

              {aiLockedStudents.length === 0 ? (
                <div className="py-10 text-center border border-white/[0.06] rounded-xl bg-[#0E1015]">
                  <CheckCircle2 className="w-6 h-6 text-emerald-400 mx-auto mb-2" />
                  <p className="text-sm font-semibold text-white">All Candidate AI Quotas Nominal</p>
                  <p className="text-xs text-slate-500 mt-1">No candidates are currently locked in cooldown.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-white/[0.02] text-slate-400 font-semibold border-b border-white/[0.08]">
                      <tr>
                        <th className="px-4 py-3">Candidate</th>
                        <th className="px-4 py-3">Lock Triggered</th>
                        <th className="px-4 py-3">Cooldown Remaining</th>
                        <th className="px-4 py-3">Quota</th>
                        <th className="px-4 py-3 text-right">Override</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {aiLockedStudents.map((lock, idx) => {
                        const minsLeft = Math.ceil(lock.remainingCooldownSeconds / 60);
                        return (
                          <tr key={idx} className="hover:bg-white/[0.02] transition-colors">
                            <td className="px-4 py-3 text-white font-semibold">
                              <div>{lock.studentName || lock.studentId}</div>
                              <div className="text-[11px] font-mono text-blue-400 font-normal mt-0.5">
                                {lock.applicationId || lock.studentId} {lock.rollNumber ? `· Roll ${lock.rollNumber}` : ''}
                              </div>
                            </td>
                            <td className="px-4 py-3 font-mono tabular-nums text-slate-400">
                              {new Date(lock.lockedAt).toLocaleTimeString()}
                            </td>
                            <td className="px-4 py-3">
                              <span className="inline-flex items-center gap-1.5 text-amber-300 font-mono tabular-nums font-medium">
                                <Clock className="w-3.5 h-3.5" />
                                {minsLeft > 60 ? `${Math.floor(minsLeft/60)}h ${minsLeft%60}m` : `${minsLeft} mins`}
                              </span>
                            </td>
                            <td className="px-4 py-3 font-mono tabular-nums text-slate-300">
                              {lock.limit} / day
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => handleResetStudentAILock(lock.studentId)}
                                className="min-h-[36px] bg-white hover:bg-slate-200 text-[#0C0D10] font-semibold px-3.5 py-1.5 rounded-full text-xs cursor-pointer transition-colors"
                              >
                                Reset &amp; Unlock
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Per-Batch & Per-Student Quota Overrides */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-[#141518]/95 border border-white/[0.08] rounded-2xl p-6">
                <h3 className="text-sm font-semibold text-white mb-1">Per-Batch AI Quota</h3>
                <p className="text-xs text-slate-400 mb-4 leading-relaxed">
                  Assign custom daily question limits across an entire cohort.
                </p>
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1.5">Select Cohort / Batch</label>
                    <select
                      value={selectedBatchForQuota}
                      onChange={(e) => setSelectedBatchForQuota(e.target.value)}
                      className="w-full min-h-[42px] bg-[#0E1015] border border-white/[0.1] rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-blue-400"
                    >
                      <option value="">Choose Batch</option>
                      {batches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name || b.title || `Batch ${b.id}`}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1.5">Daily Limit (Queries / Day)</label>
                    <input
                      type="number"
                      min="1"
                      max="1000"
                      value={batchQuotaValue}
                      onChange={(e) => setBatchQuotaValue(e.target.value)}
                      className="w-full min-h-[42px] bg-[#0E1015] border border-white/[0.1] rounded-xl px-4 py-2.5 text-xs text-white font-mono tabular-nums focus:outline-none focus:border-blue-400"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleSetBatchQuota}
                    className="w-full min-h-[42px] rounded-full bg-white hover:bg-slate-200 text-[#0C0D10] font-semibold text-xs cursor-pointer transition-colors"
                  >
                    Save Batch Quota Rule
                  </button>
                </div>
              </div>

              <div className="bg-[#141518]/95 border border-white/[0.08] rounded-2xl p-6">
                <h3 className="text-sm font-semibold text-white mb-1">Candidate Custom Override</h3>
                <p className="text-xs text-slate-400 mb-4 leading-relaxed">
                  Assign an individual daily quota limit by Student ID or Application ID.
                </p>
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1.5">Candidate Identifier (ID or Roll No)</label>
                    <input
                      type="text"
                      placeholder="Enter Student ID or Application ID"
                      value={overrideStudentId}
                      onChange={(e) => setOverrideStudentId(e.target.value)}
                      className="w-full min-h-[42px] bg-[#0E1015] border border-white/[0.1] rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-blue-400 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1.5">Custom Limit (Queries / Day)</label>
                    <input
                      type="number"
                      min="1"
                      max="2000"
                      value={overrideLimit}
                      onChange={(e) => setOverrideLimit(e.target.value)}
                      className="w-full min-h-[42px] bg-[#0E1015] border border-white/[0.1] rounded-xl px-4 py-2.5 text-xs text-white font-mono tabular-nums focus:outline-none focus:border-blue-400"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleSetStudentOverride}
                    className="w-full min-h-[42px] rounded-full bg-white hover:bg-slate-200 text-[#0C0D10] font-semibold text-xs cursor-pointer transition-colors"
                  >
                    Grant Candidate Override
                  </button>
                </div>
              </div>
            </div>

            {/* Active Rules Ledgers */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-[#141518]/95 border border-white/[0.08] rounded-2xl p-6">
                <div className="flex items-center justify-between mb-4">
                  <h4 className="text-sm font-semibold text-white">Active Batch Quota Rules</h4>
                  <span className="text-xs font-mono tabular-nums text-blue-300">{aiBatchOverrides.length} rules</span>
                </div>
                {aiBatchOverrides.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">No active batch quota rules configured.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-white/[0.02] text-slate-400 font-semibold border-b border-white/[0.08]">
                        <tr>
                          <th className="px-3 py-2.5">Batch</th>
                          <th className="px-3 py-2.5">Daily Quota</th>
                          <th className="px-3 py-2.5 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {aiBatchOverrides.map((b, idx) => (
                          <tr key={idx} className="hover:bg-white/[0.02]">
                            <td className="px-3 py-2.5 text-white font-semibold">{b.batchTitle || b.batchId}</td>
                            <td className="px-3 py-2.5 font-mono tabular-nums text-blue-400 font-semibold">{b.limit} / day</td>
                            <td className="px-3 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => handleRemoveBatchQuota(b.batchId)}
                                className="text-xs text-red-400 hover:text-red-300 font-medium cursor-pointer"
                              >
                                Remove
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="bg-[#141518]/95 border border-white/[0.08] rounded-2xl p-6">
                <div className="flex items-center justify-between mb-4">
                  <h4 className="text-sm font-semibold text-white">Active Candidate Overrides</h4>
                  <span className="text-xs font-mono tabular-nums text-blue-300">{aiStudentOverrides.length} overrides</span>
                </div>
                {aiStudentOverrides.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">No active candidate quota overrides.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-white/[0.02] text-slate-400 font-semibold border-b border-white/[0.08]">
                        <tr>
                          <th className="px-3 py-2.5">Candidate</th>
                          <th className="px-3 py-2.5">Daily Limit</th>
                          <th className="px-3 py-2.5 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {aiStudentOverrides.map((s, idx) => (
                          <tr key={idx} className="hover:bg-white/[0.02]">
                            <td className="px-3 py-2.5">
                              <div className="text-white font-semibold">{s.studentName}</div>
                              <div className="text-[11px] font-mono text-slate-400">{s.applicationId}</div>
                            </td>
                            <td className="px-3 py-2.5 font-mono tabular-nums text-indigo-300 font-semibold">{s.limit} / day</td>
                            <td className="px-3 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => handleRemoveStudentOverride(s.studentId)}
                                className="text-xs text-red-400 hover:text-red-300 font-medium cursor-pointer"
                              >
                                Remove
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'firewall' && (
          <div className="space-y-8 animate-fade-in font-sans">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              {/* Block IP Form */}
              <div className="bg-[#090D16]/40 border border-white/5 rounded-2xl p-6 relative overflow-hidden h-fit">
                <div className="absolute top-0 left-0 w-full h-0.5 bg-gradient-to-r from-red-500 to-rose-500" />
                <h3 className="text-sm font-black text-white uppercase tracking-wider mb-2">🔥 Add IP Block Rule</h3>
                <p className="text-[10px] text-slate-500 mb-4">Instantly blacklist an IP address and deny access to the portal.</p>
                
                <div className="space-y-4">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">IP Address</label>
                    <input
                      type="text"
                      value={blockIpInput}
                      onChange={(e) => setBlockIpInput(e.target.value)}
                      placeholder="e.g. 192.168.1.1 or 8.8.8.8"
                      className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-xs text-white focus:outline-none focus:border-red-500 transition-colors"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Reason for Block</label>
                    <textarea
                      value={blockIpReason}
                      onChange={(e) => setBlockIpReason(e.target.value)}
                      placeholder="e.g. Suspicious credential stuffing or VPN bypass attempt"
                      rows="3"
                      className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-xs text-white focus:outline-none focus:border-red-500 transition-colors resize-none font-sans"
                    />
                  </div>
                  <button
                    onClick={handleBlockIP}
                    disabled={blockingIp}
                    className="w-full bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white py-3 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer shadow-lg disabled:opacity-50"
                  >
                    {blockingIp ? 'Blocking IP...' : '🔒 Commit Block Rule'}
                  </button>
                </div>
              </div>

              {/* Blocked IPs List */}
              <div className="lg:col-span-2 bg-[#090D16]/40 border border-white/5 rounded-2xl p-6 relative overflow-hidden">
                <div className="absolute top-0 left-0 w-full h-0.5 bg-gradient-to-r from-red-500 to-rose-500" />
                
                <div className="flex justify-between items-center mb-4">
                  <div>
                    <h3 className="text-sm font-black text-white uppercase tracking-wider">🛡️ Active Firewall Ledger</h3>
                    <p className="text-[10px] text-slate-500 mt-0.5">List of blacklisted addresses enforced by the edge firewall.</p>
                  </div>
                  <input
                    type="text"
                    value={firewallSearch}
                    onChange={(e) => setFirewallSearch(e.target.value)}
                    placeholder="Search blocked IPs..."
                    className="bg-black/40 border border-white/10 rounded-xl px-3 py-1.5 text-[10px] text-white focus:outline-none focus:border-red-500"
                  />
                </div>

                <div className="bg-black/20 border border-white/5 rounded-xl overflow-hidden">
                  <div className="max-h-[400px] overflow-y-auto">
                    {firewallLoading ? (
                      <div className="py-8 text-center text-xs text-slate-500 font-bold animate-pulse">Loading firewall rules...</div>
                    ) : firewallRules.length === 0 ? (
                      <div className="py-8 text-center text-xs text-slate-500 italic">No IP block rules active. System open.</div>
                    ) : (
                      <table className="w-full text-left text-[10px] font-mono text-slate-400">
                        <thead className="bg-white/[0.02] text-slate-450 uppercase font-black sticky top-0">
                          <tr>
                            <th className="px-4 py-2">IP Address</th>
                            <th className="px-4 py-2">Location & Network</th>
                            <th className="px-4 py-2">Reason</th>
                            <th className="px-4 py-2 text-center">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                          {firewallRules
                            .filter(r => r.ip_address.toLowerCase().includes(firewallSearch.toLowerCase()) || (r.reason && r.reason.toLowerCase().includes(firewallSearch.toLowerCase())))
                            .map((rule) => (
                              <tr key={rule.id} className="hover:bg-white/[0.01] transition-colors">
                                <td className="px-4 py-3 text-white font-bold">
                                  <div className="flex flex-col">
                                    <span>{rule.ip_address}</span>
                                    {rule.is_vpn && (
                                      <span className="text-[8px] bg-red-500/10 text-red-400 border border-red-500/20 px-1 py-0.5 rounded w-fit mt-1">⚠️ VPN/Proxy</span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-4 py-3">
                                  <div className="flex flex-col text-[9px]">
                                    <span className="text-slate-300">{rule.city || 'Unknown'}, {rule.country || 'Unknown'}</span>
                                    <span className="text-slate-500 text-[8px]">{rule.isp || 'Unknown ISP'}</span>
                                  </div>
                                </td>
                                <td className="px-4 py-3 text-slate-355">
                                  <div className="flex flex-col max-w-[200px] truncate">
                                    <span>{rule.reason || 'No reason provided'}</span>
                                    <span className="text-[8px] text-slate-600 mt-0.5">By: {rule.blocked_by || 'system'}</span>
                                  </div>
                                </td>
                                <td className="px-4 py-3 text-center">
                                  <button
                                    onClick={() => handleUnblockIP(rule.ip_address)}
                                    className="bg-emerald-500/10 hover:bg-emerald-500/25 border border-emerald-500/20 text-emerald-400 px-2 py-1 rounded text-[8px] font-black uppercase tracking-wider cursor-pointer"
                                  >
                                    🔓 Unblock
                                  </button>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'mail' && (
          <div className="space-y-8 animate-fade-in font-sans">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              {/* Compose Panel */}
              <div className="lg:col-span-2 bg-[#090D16]/40 border border-white/5 rounded-2xl p-6 relative overflow-hidden">
                <div className="absolute top-0 left-0 w-full h-0.5 bg-gradient-to-r from-violet-500 to-indigo-500" />
                
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div>
                    <h3 className="text-sm font-black text-white uppercase tracking-wider">✉️ Enterprise Mail Dispatcher</h3>
                    <p className="text-[10px] text-slate-500">Send premium branded HTML emails using the authenticated HRTA Portal domain.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowMailPreview(!showMailPreview)}
                    className="bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-400 border border-indigo-500/30 px-3 py-1.5 rounded-xl text-[10px] font-bold uppercase tracking-wider transition-all cursor-pointer"
                  >
                    {showMailPreview ? '✏️ Edit Message' : '👁️ Preview Branded Email'}
                  </button>
                </div>

                {/* Quick Presets */}
                <div className="mb-4 bg-white/5 border border-white/10 p-2.5 rounded-xl flex flex-wrap items-center gap-2">
                  <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider mr-1">Quick Presets:</span>
                  <button
                    type="button"
                    onClick={() => loadMailTemplate('announcement')}
                    className="text-[9px] bg-slate-800 hover:bg-slate-700 text-white border border-white/[0.12] px-2.5 py-1 rounded-lg font-semibold cursor-pointer transition-colors"
                  >
                    📢 Announcement
                  </button>
                  <button
                    type="button"
                    onClick={() => loadMailTemplate('result')}
                    className="text-[9px] bg-slate-800 hover:bg-slate-700 text-white border border-white/[0.12] px-2.5 py-1 rounded-lg font-semibold cursor-pointer transition-colors"
                  >
                    🏆 Result Published
                  </button>
                  <button
                    type="button"
                    onClick={() => loadMailTemplate('security')}
                    className="text-[9px] bg-slate-800 hover:bg-slate-700 text-white border border-white/[0.12] px-2.5 py-1 rounded-lg font-semibold cursor-pointer transition-colors"
                  >
                    🔒 Security Alert
                  </button>
                </div>

                {showMailPreview ? (
                  <div className="space-y-4">
                    <div className="bg-[#090D16] border border-white/[0.12] rounded-xl p-4 text-xs font-sans overflow-hidden">
                      <div className="bg-[#f1f5f9] p-4 rounded-lg text-slate-800">
                        {/* Branded Header Preview */}
                        <div className="bg-gradient-to-r from-[#0f2b48] via-[#1f497d] to-[#163861] p-6 rounded-t-lg text-center text-white">
                          <div className="inline-block bg-white/15 border border-white/30 rounded-full px-4 py-1 mb-2 text-xs font-black tracking-widest uppercase">
                            ⚡ HRTA PORTAL
                          </div>
                          <h2 className="text-lg font-extrabold uppercase tracking-wide m-0">HRTA AEGIS</h2>
                          <div className="text-[10px] text-slate-300 uppercase tracking-widest mt-1">National Examination & Assessment Authority</div>
                        </div>
                        {/* Content Body Preview */}
                        <div className="bg-white p-6 rounded-b-lg border-x border-b border-slate-200 shadow-sm">
                          <h3 className="text-base font-bold text-slate-900 mb-4 pb-2 border-b border-slate-200">
                            {mailSubject || 'Subject Line Preview'}
                          </h3>
                          <div className="text-xs leading-relaxed text-slate-700 whitespace-pre-wrap">
                            {mailBody || 'Email content preview will be displayed here...'}
                          </div>
                          {/* Footer Preview */}
                          <div className="mt-8 pt-4 border-t border-slate-200 text-center text-[10px] text-slate-500">
                            <p className="font-bold text-slate-700 m-0">HRTA Central Controller of Examinations</p>
                            <p className="m-0 text-[9px]">Official Communication Dispatch • HRTA AEGIS</p>
                            <p className="mt-2 text-[9px] text-slate-400">© 2026 HRTA Testing Authority. All rights reserved.</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Recipients (one per line, comma, or semicolon)</label>
                      <textarea
                        value={mailRecipients}
                        onChange={(e) => setMailRecipients(e.target.value)}
                        placeholder="recipient1@domain.com&#10;recipient2@domain.com"
                        rows="3"
                        className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-xs text-white focus:outline-none focus:border-violet-500 transition-colors font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Subject</label>
                      <input
                        type="text"
                        value={mailSubject}
                        onChange={(e) => setMailSubject(e.target.value)}
                        placeholder="Enter subject..."
                        className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-xs text-white focus:outline-none focus:border-violet-500 transition-colors"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Email Body (HTML/Text)</label>
                      <textarea
                        value={mailBody}
                        onChange={(e) => setMailBody(e.target.value)}
                        placeholder="Write your email body here... supports plain text or HTML formatting"
                        rows="8"
                        className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-xs text-white focus:outline-none focus:border-violet-500 transition-colors font-sans"
                      />
                    </div>

                    <div className="flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center">
                      <div>
                        <input
                          type="file"
                          multiple
                          ref={mailAttachInputRef}
                          onChange={handleMailAttachment}
                          className="hidden"
                        />
                        <button
                          onClick={() => mailAttachInputRef.current?.click()}
                          className="bg-white/5 hover:bg-white/10 border border-white/10 text-white px-3 py-2 rounded-xl text-[10px] font-bold uppercase tracking-wider cursor-pointer"
                        >
                          📎 Upload Attachments
                        </button>
                        {mailAttachments.length > 0 && (
                          <div className="flex flex-wrap gap-2 mt-2">
                            {mailAttachments.map((a, i) => (
                              <span key={i} className="text-[8px] bg-violet-500/10 text-violet-400 border border-violet-500/20 px-2 py-1 rounded">
                                {a.filename} ({Math.round(a.size/1024)} KB)
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <button
                        onClick={handleSendMail}
                        disabled={sendingMail}
                        className="bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white px-6 py-3 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer shadow-lg disabled:opacity-50"
                      >
                        {sendingMail ? 'Sending Dispatch...' : '🚀 Send Dispatch'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Logs / Stats Panel */}
              <div className="bg-[#090D16]/40 border border-white/5 rounded-2xl p-6 relative overflow-hidden flex flex-col justify-between">
                <div className="absolute top-0 left-0 w-full h-0.5 bg-gradient-to-r from-violet-500 to-indigo-500" />
                <div>
                  <h3 className="text-sm font-black text-white uppercase tracking-wider mb-2">📊 Dispatch History</h3>
                  <p className="text-[10px] text-slate-500">Recent email campaigns and delivery status records.</p>
                  
                  <div className="space-y-4 mt-6">
                    <button
                      onClick={loadMailLogs}
                      className="w-full bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider cursor-pointer transition-all"
                    >
                      🔄 Refresh Mail Logs
                    </button>

                    <div className="space-y-3 max-h-[300px] overflow-y-auto pr-1">
                      {mailLogs.length === 0 ? (
                        <p className="text-[10px] text-slate-500 italic text-center py-4">No mail logs loaded.</p>
                      ) : (
                        mailLogs.map((log) => (
                          <div key={log.id} className="bg-black/20 border border-white/5 rounded-xl p-3 space-y-1.5">
                            <div className="flex justify-between items-center">
                              <span className="text-[9px] font-bold text-white max-w-[120px] truncate">{log.subject}</span>
                              <span className={`text-[8px] font-bold px-1.5 py-0.5 rounded border uppercase ${
                                log.status === 'sent' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-red-500/10 text-red-400 border-red-500/20'
                              }`}>{log.status}</span>
                            </div>
                            <p className="text-[8px] text-slate-500 truncate">{log.body_preview}</p>
                            <div className="flex justify-between text-[8px] text-slate-600 font-mono">
                              <span>To: {log.recipients?.length || 0} users</span>
                              <span>{new Date(log.created_at).toLocaleDateString()}</span>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
                
                <div className="border-t border-white/5 pt-4 mt-6">
                  <div className="flex justify-between text-xs font-mono">
                    <span className="text-slate-500">MAIL CONNECTOR:</span>
                    <span className="text-violet-400 font-bold">RESEND CLOUD</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'profile' && (
          <div className="space-y-6 animate-fade-in font-sans max-w-2xl">
            <div className="bg-[#141518]/95 border border-white/[0.08] rounded-2xl p-6">
              <div className="flex items-center gap-4 mb-6">
                <div className="w-14 h-14 rounded-2xl bg-blue-500/15 border border-blue-400/30 flex items-center justify-center font-bold text-blue-300 text-lg">
                  {operatorName.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-white truncate">{operatorName}</h3>
                  <p className="text-xs text-slate-400 font-mono truncate mt-0.5">{operatorEmail}</p>
                </div>
              </div>

              <div className="border-t border-white/[0.08] pt-4 space-y-3 text-xs">
                <div className="flex justify-between items-center">
                  <span className="text-slate-400">Assigned Role</span>
                  <span className="font-mono text-blue-400 font-semibold uppercase">{sessionStorage.getItem('role') || 'SUPER_ADMIN'}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-slate-400">Session Verification</span>
                  <span className="text-emerald-400 font-medium">Authenticated Executive Token</span>
                </div>
              </div>

              <div className="border-t border-white/[0.08] mt-5 pt-4 flex justify-end">
                <button
                  type="button"
                  onClick={handleAdminSignOut}
                  className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/25 text-xs font-semibold text-red-300 cursor-pointer transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out of Session</span>
                </button>
              </div>
            </div>
          </div>
        )}


        {activeTab === 'results' && (
          <div className="space-y-8 animate-fade-in font-sans">
            <div className="border-b border-white/[0.12] pb-4">
              <span className="aegis-kicker">Outcomes / release desk</span>
              <h2 className="text-xl font-semibold text-white mt-1">Results publishing queue</h2>
              <p className="text-xs text-slate-400 mt-1">Verify pending evaluations and manage what becomes visible to candidates.</p>
            </div>
            {/* Stat Cards Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              <StatCard 
                title="Total Submissions" 
                value={allResults.length} 
                subtext="All-time test records"
                colorClass="border-l-cyan-500 shadow-[0_0_15px_rgba(6,182,212,0.05)]"
                iconPath="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
              />
              <StatCard 
                title="Pending Release" 
                value={pendingResults.length} 
                subtext="Awaiting verification"
                colorClass="border-l-amber-500 shadow-[0_0_15px_rgba(245,158,11,0.05)]"
                iconPath="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
              />
              <StatCard 
                title="Published Results" 
                value={allResults.filter(r => r.status === 'published').length} 
                subtext="Visible to candidates"
                colorClass="border-l-emerald-500 shadow-[0_0_15px_rgba(16,185,129,0.05)]"
                iconPath="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
              />
              <StatCard 
                title="Blocked / Revoked" 
                value={allResults.filter(r => r.status === 'blocked').length} 
                subtext="Flagged violations"
                colorClass="border-l-red-500 shadow-[0_0_15px_rgba(239,68,68,0.05)]"
                iconPath="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636"
              />
            </div>

            {/* Results Releases Queue */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              <div className="lg:col-span-2 bg-[#090D16]/30 border-y border-white/[0.14] overflow-hidden relative">
                <div className="absolute top-0 left-0 w-full h-0.5 bg-gradient-to-r from-cyan-500 to-blue-600" />
                <div className="bg-transparent border-b border-white/[0.12] px-4 sm:px-6 py-5 flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4">
                  <div>
                    <span className="aegis-kicker">Queue / publication</span>
                    <h2 className="font-semibold text-lg text-white mt-1">Awaiting results release</h2>
                    <p className="text-[10px] text-slate-500 mt-1">Review evaluations, assign marks, and instantly publish scores to candidate dashboards & email portals.</p>
                  </div>
                  <span className="bg-amber-500/10 border border-amber-500/20 text-amber-400 text-[10px] font-black px-2.5 py-1 rounded-md uppercase tracking-wider">
                    {pendingResults.length} Pending
                  </span>
                </div>

                <div className="p-6">
                  {resultsLoading ? (
                    <div className="text-center py-8 text-slate-500 text-xs font-bold animate-pulse">Loading pending submissions...</div>
                  ) : pendingResults.length === 0 ? (
                    <div className="py-12 text-center text-slate-500 font-bold text-xs italic">
                      ✓ All submissions released. No pending results in queue.
                    </div>
                  ) : (
                    <div className="space-y-4 max-h-[400px] overflow-y-auto pr-1">
                      {[...pendingResults]
                        .sort((a, b) => new Date(b.submitted_at || b.started_at || 0) - new Date(a.submitted_at || a.started_at || 0))
                        .map((result) => {
                        const studentName = result.students?.full_name || 'Candidate';
                        const examTitle = result.exams?.title || 'Exam';
                        const score = result.total_score !== null && result.total_score !== undefined ? `${result.total_score}/${result.total_marks}` : 'N/A';
                        const isProcessing = publishingId === result.id;
                        const formattedTime = result.submitted_at 
                          ? new Date(result.submitted_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }) 
                          : result.started_at 
                            ? `Started ${new Date(result.started_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })}` 
                            : '-';

                        return (
                          <div key={result.id} className="bg-white/[0.02] border border-white/5 rounded-xl p-4 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 hover:border-white/10 transition-colors">
                            <div className="space-y-1">
                              <p className="font-bold text-white text-sm">{studentName}</p>
                              <p className="text-[10px] text-cyan-400 font-bold uppercase">{examTitle}</p>
                              <p className="text-[10px] text-slate-400 font-mono">Attempt #{result.attempt_number || 1} • <span className="text-amber-400 font-bold">Submitted:</span> {formattedTime}</p>
                            </div>
                            
                            <div className="flex items-center gap-3 w-full md:w-auto">
                              <div className="text-right shrink-0 hidden md:block">
                                <p className="text-xs text-slate-400">Calculated Score</p>
                                <p className="text-sm font-black text-white">{score}</p>
                              </div>
                              
                              <div className="flex flex-wrap gap-2 w-full">
                                <button
                                  onClick={() => fetchProctoringReport(result.exam_id, result.student_id)}
                                  disabled={reportLoading}
                                  className="flex-1 md:flex-initial bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 text-cyan-400 px-3 py-2 rounded-xl text-xs font-bold uppercase transition-colors cursor-pointer"
                                >
                                  🛡️ Audit
                                </button>
                                <Link to={`/admin/results/${result.id}`} className="flex-1 md:flex-initial">
                                  <button className="w-full bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 px-4 py-2 rounded-xl text-xs font-bold uppercase transition-colors cursor-pointer">
                                    Review
                                  </button>
                                </Link>
                                <button
                                  onClick={() => handleQuickPublish(result.id, studentName)}
                                  disabled={isProcessing}
                                  className="flex-1 md:flex-initial bg-emerald-500 hover:bg-emerald-450 text-slate-950 px-4 py-2 rounded-xl text-xs font-black uppercase transition-all cursor-pointer disabled:opacity-50"
                                >
                                  {isProcessing ? 'Publishing...' : '📢 Release'}
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Quick Publish Stats Sidebar */}
              <div className="bg-[#090D16]/40 border border-white/5 rounded-2xl p-6 relative overflow-hidden flex flex-col justify-between">
                <div className="absolute top-0 left-0 w-full h-0.5 bg-gradient-to-r from-emerald-500 to-teal-500" />
                <div>
                  <h3 className="text-sm font-black text-white uppercase tracking-wider">📢 Publishing Broadcast Engine</h3>
                  <p className="text-[10px] text-slate-500 mt-0.5">Automated communications and score delivery logs.</p>
                </div>
                
                <div className="space-y-4 mt-6">
                  <div className="bg-black/30 border border-white/5 rounded-xl p-4">
                    <p className="text-[10px] text-slate-500 uppercase font-bold">Email Dispatch Status</p>
                    <p className="text-xs text-white font-bold mt-1">✓ Resend API Integration Connected</p>
                    <p className="text-[10px] text-slate-400 mt-1">Automatic PDF report card is generated and transmitted on score release.</p>
                  </div>

                  <div className="bg-black/30 border border-white/5 rounded-xl p-4">
                    <p className="text-[10px] text-slate-500 uppercase font-bold">Audit Logging</p>
                    <p className="text-xs text-white font-bold mt-1">🔒 Signed Log Chain Entry</p>
                    <p className="text-[10px] text-slate-400 mt-1">Every release action writes a secure cryptographic hash trace to the logging ledger.</p>
                  </div>
                </div>
              </div>
            </div>

            {/* Results Ledger Table */}
            <div className="bg-transparent border border-white/5 rounded-2xl shadow-2xl overflow-hidden relative">
              <div className="bg-transparent border-b border-white/5 px-6 py-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div>
                  <h2 className="font-bold uppercase tracking-wider text-xs text-white">📊 Released Evaluations Ledger</h2>
                  <p className="text-[10px] text-slate-500 mt-1">Comprehensive audit trail of all finished test attempts and published score records.</p>
                </div>
                <div className="bg-white/5 border border-white/10 px-3.5 py-1.5 rounded-xl text-slate-450 text-xs font-black uppercase tracking-wider">
                  Total Records: {allResults.length}
                </div>
              </div>

              <div className="overflow-x-auto">
                {resultsLoading ? (
                  <div className="text-center py-12 text-slate-500 text-xs font-bold animate-pulse">Loading results ledger...</div>
                ) : allResults.length === 0 ? (
                  <div className="py-12 text-center text-slate-500 text-xs italic">No candidates scores released yet.</div>
                ) : (
                  <table className="w-full text-left text-xs text-slate-350">
                    <thead className="bg-white/[0.02] border-b border-white/5 text-slate-450 uppercase font-black tracking-wider text-[9px]">
                      <tr>
                        <th className="px-6 py-3">Candidate</th>
                        <th className="px-6 py-3">Exam Attempt</th>
                        <th className="px-6 py-3">Total Score</th>
                        <th className="px-6 py-3">Submitted At</th>
                        <th className="px-6 py-3">Status</th>
                        <th className="px-6 py-3 text-center">Administrative Control Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {[...allResults]
                        .sort((a, b) => new Date(b.submitted_at || b.created_at || 0) - new Date(a.submitted_at || a.created_at || 0))
                        .map((result) => {
                        const studentName = result.students?.full_name || 'Student';
                        const appId = result.students?.application_id || 'N/A';
                        const examTitle = result.exams?.title || 'Exam';
                        const isPublished = result.status === 'published';
                        const isPending = result.status === 'submitted';
                        const isBlocked = result.status === 'blocked';
                        const isUnpublished = result.status === 'reviewed';
                        const isProcessing = publishingId === result.id;
                        const submissionDate = result.submitted_at ? new Date(result.submitted_at) : result.created_at ? new Date(result.created_at) : null;

                        return (
                          <tr key={result.id} className="hover:bg-white/[0.015] transition-colors">
                            <td className="px-6 py-3.5">
                              <p className="font-bold text-cyan-400">{studentName}</p>
                              <p className="text-[10px] text-slate-500 font-mono mt-0.5">{appId}</p>
                            </td>
                            <td className="px-6 py-3.5">
                              <p className="font-bold text-white">{examTitle}</p>
                              <span className="text-[9px] bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 px-1.5 py-0.5 rounded font-black uppercase">
                                Attempt #{result.attempt_number || 1}
                              </span>
                            </td>
                            <td className="px-6 py-3.5">
                              {result.total_score !== null && result.total_score !== undefined ? (
                                <div>
                                  <p className="font-black text-white">{result.total_score} <span className="text-slate-500 font-normal">/ {result.total_marks}</span></p>
                                  <div className="w-16 bg-white/5 rounded-full h-1 mt-1">
                                    <div className="bg-gradient-to-r from-cyan-500 to-emerald-400 h-1 rounded-full" style={{ width: `${Math.min(100, Math.max(0, result.percentage || 0))}%` }} />
                                  </div>
                                  <p className="text-[10px] text-cyan-400 mt-0.5 font-bold">{result.percentage}%</p>
                                </div>
                              ) : <span className="text-slate-600">Not scored</span>}
                            </td>
                            <td className="px-6 py-3.5">
                              <p className="text-slate-200 font-semibold font-mono text-xs">
                                {submissionDate ? submissionDate.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '-'}
                              </p>
                              <p className="text-[11px] text-amber-400 font-mono font-bold">
                                {submissionDate ? submissionDate.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }) : ''}
                              </p>
                            </td>
                            <td className="px-6 py-3.5">
                              {isPublished && (
                                <span className="flex items-center gap-1.5 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[10px] font-black px-2 py-0.5 rounded w-fit uppercase">
                                  <span className="inline-flex rounded-full h-1.5 w-1.5 bg-emerald-400"></span>
                                  Live
                                </span>
                              )}
                              {isPending && <span className="bg-amber-500/10 border border-amber-500/20 text-amber-400 text-[10px] font-black px-2 py-0.5 rounded uppercase">⏳ Pending</span>}
                              {isUnpublished && <span className="bg-blue-500/10 border border-blue-500/20 text-blue-400 text-[10px] font-black px-2 py-0.5 rounded uppercase">🔒 Unpublished</span>}
                              {isBlocked && <span className="bg-red-500/10 border border-red-500/20 text-red-400 text-[10px] font-black px-2 py-0.5 rounded uppercase">🚫 Blocked</span>}
                            </td>
                            <td className="px-6 py-3.5">
                              <div className="flex items-center justify-center gap-1.5">
                                <Link to={`/admin/results/${result.id}`}>
                                  <button className="bg-white/5 hover:bg-cyan-500/15 border border-white/10 hover:border-cyan-500/25 text-slate-300 hover:text-cyan-300 px-2.5 py-1.5 rounded-lg transition-all text-[10px] font-bold uppercase tracking-wider cursor-pointer">
                                    ✏️ Review
                                  </button>
                                </Link>
                                {(isPending || isUnpublished) && (
                                  <button
                                    onClick={() => handleQuickPublish(result.id, studentName)}
                                    disabled={isProcessing}
                                    className="bg-emerald-500/10 hover:bg-emerald-500/25 border border-emerald-500/20 text-emerald-400 px-2.5 py-1.5 rounded-lg transition-all text-[10px] font-black uppercase tracking-wider cursor-pointer disabled:opacity-50"
                                  >
                                    {isProcessing ? '...' : '📢 Publish'}
                                  </button>
                                )}
                                {isPublished && (
                                  <button
                                    onClick={() => handleQuickUnpublish(result.id, studentName)}
                                    disabled={isProcessing}
                                    className="bg-orange-500/10 hover:bg-orange-500/25 border border-orange-500/20 text-orange-400 px-2.5 py-1.5 rounded-lg transition-all text-[10px] font-black uppercase tracking-wider cursor-pointer disabled:opacity-50"
                                  >
                                    {isProcessing ? '...' : '🔒 Unpublish'}
                                  </button>
                                )}
                                {isPublished && (
                                  <button
                                    onClick={() => handleResendEmail(result.id)}
                                    disabled={isProcessing}
                                    className="bg-cyan-500/10 hover:bg-cyan-500/25 border border-cyan-500/20 text-cyan-400 px-2.5 py-1.5 rounded-lg transition-all text-[10px] font-black uppercase tracking-wider cursor-pointer disabled:opacity-50"
                                  >
                                    ✉️ Email
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'sessions' && (
          <div className="space-y-8 animate-fade-in">
            {/* Zero-Trust Device Control Panel */}
            <div className="bg-transparent border border-white/5 rounded-2xl shadow-2xl overflow-hidden relative">
              <div className="h-0.5 w-full bg-gradient-to-r from-cyan-500 to-blue-600" />
              <div className="bg-transparent border-b border-white/5 px-6 py-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div>
                  <h2 className="font-bold uppercase tracking-wider text-xs text-white">Zero-Trust Active Device Roster</h2>
                  <p className="text-[10px] text-slate-500 mt-1">Real-time status of authenticated sessions. Revoked sessions are blocked instantly at backend gateways.</p>
                </div>
                <button
                  onClick={async () => {
                    const adminHeaders = await getAdminHeaders();
                    const res = await fetch(`${API_BASE_URL}/api/admin/generate-test-token`, {
                      method: 'POST',
                      credentials: 'include',
                      headers: adminHeaders
                    });
                    if (res.ok) {
                      const data = await res.json();
                      navigator.clipboard.writeText(data.token);
                      toast.success("Generated Custom JWT token and copied to clipboard!");
                    } else {
                      toast.error("Failed to generate administrative token.");
                    }
                  }}
                  className="bg-white/5 hover:bg-white/10 border border-white/10 text-cyan-400 px-3.5 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider cursor-pointer transition-all shadow-md"
                >
                  ⚡ Generate Custom Token
                </button>
              </div>

              <div className="p-0 overflow-x-auto">
                {sessionsRoster.length === 0 ? (
                  <div className="p-12 text-center text-slate-500 font-bold">No active sessions tracked.</div>
                ) : (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="border-b border-white/5 bg-white/[0.01]">
                      <tr className="text-slate-400 uppercase tracking-wider font-bold">
                        <th className="px-6 py-4">User</th>
                        <th className="px-6 py-4">Role</th>
                        <th className="px-6 py-4">IP Address & Location</th>
                        <th className="px-6 py-4">Country & ASN</th>
                        <th className="px-6 py-4">Browser / Device (User Agent)</th>
                        <th className="px-6 py-4">Last Activity</th>
                        <th className="px-6 py-4 text-center">Identity Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 font-semibold text-slate-350">
                      {sessionsRoster.map((session) => (
                        <tr key={session.id} className="hover:bg-white/[0.02] transition-colors">
                          <td className="px-6 py-4">
                            <p className="text-sm font-bold text-white">{session.display_name || 'Candidate'}</p>
                            <p className="text-[10px] text-slate-500 font-mono mt-0.5">{session.user_id}</p>
                          </td>
                          <td className="px-6 py-4 uppercase">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              session.user_role === 'super_admin' ? 'bg-red-500/10 text-red-400' :
                              session.user_role === 'admin' ? 'bg-purple-500/10 text-purple-400' :
                              'bg-cyan-500/10 text-cyan-400'
                            }`}>
                              {session.user_role}
                            </span>
                          </td>
                          <td className="px-6 py-4">
                            <p className="font-mono text-slate-300">{session.ip_address}</p>
                            <p className="text-[10px] text-slate-500">📍 {session.location || 'Unknown'}</p>
                          </td>
                          <td className="px-6 py-4 font-mono text-cyan-400 text-[10px]">
                            {session.metadata?.country || 'US'} • {session.metadata?.asn || 'AS15169'}
                          </td>
                          <td className="px-6 py-4 truncate max-w-xs text-slate-400" title={session.user_agent}>
                            {session.user_agent || 'Unknown browser'}
                          </td>
                          <td className="px-6 py-4 text-slate-400">
                            <p>{new Date(session.last_activity_at).toLocaleDateString()}</p>
                            <p className="text-[10px] mt-0.5">{new Date(session.last_activity_at).toLocaleTimeString()}</p>
                          </td>
                          <td className="px-6 py-4 text-center">
                            {session.is_revoked ? (
                              <span className="bg-red-500/10 border border-red-500/20 text-red-400 px-2 py-0.5 rounded text-[9px] font-black uppercase">Revoked</span>
                            ) : (
                              <button
                                onClick={() => handleRevokeSession(session.id)}
                                className="bg-red-500/10 hover:bg-red-500 text-red-400 hover:text-white px-2.5 py-1.5 rounded-lg border border-red-500/20 transition-all text-[10px] font-black uppercase tracking-wider cursor-pointer"
                              >
                                Revoke Session
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'intrusion' && (
          <div className="space-y-8 animate-fade-in">
            {/* Threat Alerts Log */}
            <div className="bg-transparent border border-red-500/20 rounded-2xl shadow-2xl overflow-hidden relative">
              <div className="h-0.5 w-full bg-gradient-to-r from-red-600 via-amber-500 to-red-600 animate-pulse" />
              <div className="bg-transparent border-b border-white/5 px-6 py-5">
                <h2 className="font-bold uppercase tracking-wider text-xs text-white">Real-Time Threat Detection Log</h2>
                <p className="text-[10px] text-slate-500 mt-1">Suspicious payloads, failed logins, VPN bypass indicators, and geographical travel violations flag here.</p>
              </div>

              <div className="p-0 overflow-x-auto">
                {intrusionAlerts.length === 0 ? (
                  <div className="p-12 text-center text-slate-500 font-bold">
                    <p className="text-emerald-400 text-sm mb-1">🛡️ No Intrusion Alerts Logged</p>
                    All traffic satisfies platform security policies.
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="border-b border-white/5 bg-white/[0.01]">
                      <tr className="text-slate-400 uppercase tracking-wider font-bold">
                        <th className="px-6 py-4">Threat Level</th>
                        <th className="px-6 py-4">Alert Type</th>
                        <th className="px-6 py-4">Description</th>
                        <th className="px-6 py-4">Source IP</th>
                        <th className="px-6 py-4">Logged At</th>
                        <th className="px-6 py-4 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 font-semibold text-slate-350">
                      {intrusionAlerts.map((alert) => (
                        <tr key={alert.id} className="hover:bg-white/[0.02] transition-colors">
                          <td className="px-6 py-4">
                            <span className={`px-2.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider ${
                              alert.severity === 'high' ? 'bg-red-500/15 border border-red-500/30 text-red-400' :
                              alert.severity === 'medium' ? 'bg-amber-500/15 border border-amber-500/30 text-amber-400' :
                              'bg-cyan-500/15 border border-cyan-500/30 text-cyan-400'
                            }`}>
                              {alert.severity}
                            </span>
                          </td>
                          <td className="px-6 py-4 font-bold text-white uppercase font-mono tracking-wide">{alert.alert_type}</td>
                          <td className="px-6 py-4 text-slate-300 max-w-sm leading-relaxed">{alert.description}</td>
                          <td className="px-6 py-4 font-mono text-slate-400">{alert.ip_address || 'Unknown'}</td>
                          <td className="px-6 py-4 text-slate-400">
                            <p>{new Date(alert.created_at).toLocaleDateString()}</p>
                            <p className="text-[10px] mt-0.5">{new Date(alert.created_at).toLocaleTimeString()}</p>
                          </td>
                          <td className="px-6 py-4 text-center">
                            {alert.resolved ? (
                              <span className="text-emerald-400 font-bold uppercase text-[9px]">Resolved</span>
                            ) : (
                              <button
                                onClick={async () => {
                                  // Optimistically mark as resolved immediately
                                  const originalAlerts = [...intrusionAlerts];
                                  setIntrusionAlerts(prev => prev.map(a => a.id === alert.id ? { ...a, resolved: true } : a));

                                  const adminHeaders = await getAdminHeaders();
                                  const res = await fetch(`${API_BASE_URL}/api/admin/intrusion-alerts/resolve`, {
                                    method: 'POST',
                                    credentials: 'include',
                                    headers: adminHeaders,
                                    body: JSON.stringify({ alertId: alert.id })
                                  });
                                  if (res.ok) {
                                    toast.success("Alert marked as resolved.");
                                    loadSecurityData();
                                  } else {
                                    setIntrusionAlerts(originalAlerts);
                                    toast.error("Failed to update status.");
                                  }
                                }}
                                className="bg-white/5 hover:bg-emerald-500 hover:text-slate-950 px-2 py-1 rounded text-[10px] font-black uppercase transition-all cursor-pointer"
                              >
                                Resolve
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>

            {/* CSP Violation aggregator widget */}
            <div className="bg-transparent border border-white/5 rounded-2xl shadow-2xl overflow-hidden relative">
              <div className="bg-transparent border-b border-white/5 px-6 py-5">
                <h2 className="font-bold uppercase tracking-wider text-xs text-white">CSP Violation telemetry Feed</h2>
                <p className="text-[10px] text-slate-500 mt-1">Real-time alerts showing attempts to execute inline scripts or inject external resources blocked by the Content Security Policy.</p>
              </div>

              <div className="p-6 text-center text-slate-500 font-bold">
                <p className="text-xs font-normal leading-relaxed text-slate-400">
                  Telemetry report aggregator is online. All inline XSS script injections blocked by browser enforcement are piped directly to <code>/api/csp-report</code> and written to the signed security logs.
                </p>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'audit' && (
          <div className="space-y-8 animate-fade-in">
            {/* Signed Chained logs */}
            <div className="bg-transparent border border-white/5 rounded-2xl shadow-2xl overflow-hidden relative">
              <div className="h-0.5 w-full bg-gradient-to-r from-purple-500 to-pink-500" />
              <div className="bg-transparent border-b border-white/5 px-6 py-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div>
                  <h2 className="font-bold uppercase tracking-wider text-xs text-white">Immutable Signed Audit Chain</h2>
                  <p className="text-[10px] text-slate-500 mt-1">Log entries are chained cryptographically using HMAC signatures. Database level triggers prevent updates and deletions.</p>
                </div>
                <button
                  onClick={handleVerifyChain}
                  disabled={verifyingChain}
                  className="bg-white/5 hover:bg-white/10 border border-white/10 text-cyan-400 px-3.5 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider cursor-pointer transition-all shadow-md disabled:opacity-50"
                >
                  {verifyingChain ? "⏳ Auditing signatures..." : "🔐 Verify Log Chain Integrity"}
                </button>
              </div>

              {/* Integrity status alert */}
              <div className="px-6 py-3 border-b border-white/5">
                {isLogChainValid ? (
                  <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-3 flex items-center gap-2.5 text-xs text-emerald-400 font-bold">
                    <span>✓</span>
                    <span>Crypto Signature Verified (Immutable Chain Valid)</span>
                  </div>
                ) : (
                  <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-3 flex items-center gap-2.5 text-xs text-red-400 font-black animate-pulse">
                    <span>⚠️</span>
                    <span>CRYPTOGRAPHIC CHAIN CORRUPT: Log entries have been altered or deleted directly inside the database!</span>
                  </div>
                )}
              </div>

              <div className="p-0 overflow-x-auto">
                {signedAuditLogs.length === 0 ? (
                  <div className="p-12 text-center text-slate-500 font-bold">No chained audit logs recorded yet.</div>
                ) : (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="border-b border-white/5 bg-white/[0.01]">
                      <tr className="text-slate-400 uppercase tracking-wider font-bold">
                        <th className="px-6 py-4">Event Type</th>
                        <th className="px-6 py-4">Description</th>
                        <th className="px-6 py-4">IP & Device</th>
                        <th className="px-6 py-4 font-mono">Previous Signature</th>
                        <th className="px-6 py-4 font-mono">Log Signature</th>
                        <th className="px-6 py-4">Created At</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 font-semibold text-slate-350">
                      {signedAuditLogs.map((log) => (
                        <tr key={log.id} className="hover:bg-white/[0.02] transition-colors">
                          <td className="px-6 py-4">
                            <span className="bg-white/5 border border-white/10 text-white px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider font-mono">
                              {log.event_type}
                            </span>
                          </td>
                          <td className="px-6 py-4 text-slate-200 max-w-xs truncate" title={log.description}>{log.description}</td>
                          <td className="px-6 py-4">
                            <p className="font-mono text-slate-300">{log.ip_address}</p>
                            <p className="text-[10px] text-slate-500 truncate max-w-[150px]" title={log.user_agent}>{log.user_agent}</p>
                          </td>
                          <td className="px-6 py-4 font-mono text-slate-500 text-[10px]">
                            {log.previous_signature ? log.previous_signature.substring(0, 12) + '...' : 'GENESIS'}
                          </td>
                          <td className="px-6 py-4 font-mono text-purple-400 text-[10px]">
                            {log.signature ? log.signature.substring(0, 12) + '...' : 'MISSING'}
                          </td>
                          <td className="px-6 py-4 text-slate-450">
                            <p>{new Date(log.created_at).toLocaleDateString()}</p>
                            <p className="text-[10px] mt-0.5">{new Date(log.created_at).toLocaleTimeString()}</p>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'keys' && (
          <div className="space-y-8 animate-fade-in">
            {/* Keys Status Grid */}
            <div className="bg-transparent border border-white/5 rounded-2xl shadow-2xl p-6 relative overflow-hidden">
              <div className="h-0.5 w-full bg-gradient-to-r from-amber-500 to-orange-500 absolute top-0 left-0" />
              
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
                <div>
                  <h3 className="font-extrabold text-white text-base uppercase tracking-wider">Active Cryptographic Keys Status</h3>
                  <p className="text-xs text-slate-400 mt-1">Platform data security keys derived from independent environment variables.</p>
                </div>
                <div className="bg-amber-500/10 border border-amber-500/20 px-3.5 py-1.5 rounded-xl text-amber-400 text-xs font-black uppercase tracking-wider">
                  Active version: {keyStatus?.activeVersion || 'v1'}
                </div>
              </div>

              {/* Status indicators */}
              <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                {['student', 'exam', 'payment', 'video', 'session'].map((k) => {
                  const label = k === 'student' ? 'Student Data' :
                                k === 'exam' ? 'Exam Questions' :
                                k === 'payment' ? 'Payment Gate' :
                                k === 'video' ? 'Proctor Snapshots' : 'Session Tokens';
                  const isLoaded = keyStatus?.keysConfigured?.[k];
                  const version = keyStatus?.activeVersion || 'v1';

                  return (
                    <div key={k} className="bg-white/[0.02] border border-white/5 rounded-xl p-4 flex flex-col justify-between h-28 relative">
                      <div className="flex justify-between items-center">
                        <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">{label}</span>
                        <span className={`w-2.5 h-2.5 rounded-full ${isLoaded ? 'bg-emerald-500 animate-pulse' : 'bg-red-500'}`} />
                      </div>
                      <div>
                        <p className="text-[9px] font-mono text-slate-500 mt-1 uppercase">Method: AES-256-GCM</p>
                        <p className="text-xs font-mono text-cyan-400 font-black mt-2">Key: {version}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Rotation monitoring */}
            <div className="bg-transparent border border-white/5 rounded-2xl shadow-2xl p-6 relative">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
                <div className="space-y-1">
                  <h4 className="font-bold text-white text-sm uppercase tracking-wide">Key Rotation Timeline</h4>
                  <p className="text-xs text-slate-400">The 120-day automatic scheduler checks once per day on backend start-up.</p>
                  <p className="text-[10px] text-slate-500 mt-2">Last rotated: {keyStatus?.lastRotated ? new Date(keyStatus.lastRotated).toLocaleString() : 'System Start-up'}</p>
                </div>

                <div className="flex items-center gap-4 shrink-0">
                  <div className="text-right">
                    <p className="text-2xl font-black text-amber-400 font-mono">{getDaysUntilRotation()} Days</p>
                    <p className="text-[9px] text-slate-450 uppercase tracking-widest font-bold">Until Automatic Rotation</p>
                  </div>
                  <button
                    onClick={() => setIsRotatorOpen(!isRotatorOpen)}
                    className="bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 px-5 py-3 rounded-xl font-extrabold text-xs uppercase tracking-wider cursor-pointer shadow-lg transition-all"
                  >
                    🔐 Rotate Keys Now (2FA Step-up)
                  </button>
                </div>
              </div>

              {/* Step-up 2FA manually rotate keys dialog */}
              {isRotatorOpen && (
                <div className="mt-6 border-t border-white/5 pt-6 max-w-md space-y-4 animate-slide-down">
                  <h5 className="text-xs font-black text-red-400 uppercase tracking-wider flex items-center gap-2">
                    <span>⚠️</span> Administrative Authorization Required
                  </h5>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Rotating keys generates new write keys for all categories. Old keys are archived to decrypt old database records. Never trust current login session; re-enter Superadmin Secret and Authenticator TOTP PIN.
                  </p>

                  <div className="space-y-3.5">
                    <div>
                      <label className="block text-[10px] text-slate-400 font-bold uppercase tracking-wider mb-1.5">Super Admin Secret Key</label>
                      <input
                        type="password"
                        placeholder="••••••••••••••••"
                        value={superadminSecret}
                        onChange={(e) => setSuperadminSecret(e.target.value)}
                        className="w-full bg-[#020205] border border-white/10 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-cyan-500 transition-colors font-mono"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] text-slate-400 font-bold uppercase tracking-wider mb-1.5">6-Digit Google Authenticator OTP</label>
                      <input
                        type="text"
                        placeholder="000 000"
                        maxLength={6}
                        value={mfaPin}
                        onChange={(e) => setMfaPin(e.target.value.replace(/\D/g, ''))}
                        className="w-full bg-[#020205] border border-white/10 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-cyan-500 transition-colors font-mono tracking-widest text-center"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={handleRotateKeys}
                      disabled={loadingKeys}
                      className="w-full bg-gradient-to-r from-red-600 to-rose-700 hover:from-red-500 hover:to-rose-600 text-white py-2.5 rounded-xl font-black text-xs uppercase tracking-wider transition-all disabled:opacity-50 cursor-pointer shadow-md"
                    >
                      {loadingKeys ? 'Deriving new keys...' : 'Authorize Rotation & Re-encrypt'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'soc' && (
          <div className="space-y-8 animate-fade-in font-sans">
            {/* Threat Level & Streams */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Threat Level Banner */}
              <div className="bg-[#090D16]/40 border border-white/5 rounded-2xl p-6 relative overflow-hidden flex flex-col justify-between min-h-[200px]">
                <div className="absolute top-0 left-0 w-full h-0.5 bg-gradient-to-r from-red-500 via-orange-500 to-yellow-500" />
                <div>
                  <h4 className="text-xs font-black uppercase tracking-widest text-slate-400">SOC System Status</h4>
                  <p className="text-2xl font-black text-white mt-2 uppercase tracking-wide">Threat Matrix Level</p>
                </div>
                <div>
                  {intrusionAlerts.filter(a => !a.resolved).length >= 4 ? (
                    <div className="bg-red-500/10 border border-red-500/20 text-red-500 font-extrabold text-sm uppercase px-4 py-3 rounded-xl flex items-center gap-3 animate-pulse">
                      <span className="text-xl">⚠️</span> EMERGENCY: CRITICAL THREATS ACTIVE
                    </div>
                  ) : intrusionAlerts.filter(a => !a.resolved).length > 0 ? (
                    <div className="bg-amber-500/10 border border-amber-500/20 text-amber-400 font-extrabold text-sm uppercase px-4 py-3 rounded-xl flex items-center gap-3">
                      <span className="text-xl">⚡</span> WARN: ELEVATED THREAT LEVEL
                    </div>
                  ) : (
                    <div className="bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 font-extrabold text-sm uppercase px-4 py-3 rounded-xl flex items-center gap-3">
                      <span className="text-xl">🛡️</span> SECURE: NOMINAL / SAFE
                    </div>
                  )}
                  <p className="text-[10px] text-slate-500 mt-2.5">Real-time system health evaluation determined from unresolved access alarms.</p>
                </div>
              </div>

              {/* Scrolling Incident stream console */}
              <div className="lg:col-span-2 bg-[#090D16]/40 border border-white/5 rounded-2xl p-6 flex flex-col min-h-[200px]">
                <h4 className="text-xs font-black uppercase tracking-widest text-slate-400 mb-3">Live Intrusion Stream & Access Alerts</h4>
                <div className="flex-1 bg-black/40 border border-white/5 rounded-xl p-4 font-mono text-[10px] text-slate-400 overflow-y-auto max-h-[140px] space-y-2">
                  {intrusionAlerts.length > 0 ? (
                    [...intrusionAlerts].reverse().map((alert, idx) => (
                      <div key={idx} className={`pb-2 border-b border-white/5 last:border-0 ${alert.resolved ? 'text-slate-500' : 'text-red-400'}`}>
                        <span className="text-cyan-400">[{new Date(alert.created_at || Date.now()).toLocaleTimeString()}]</span>{' '}
                        <span className="font-bold text-white uppercase">{alert.action}</span> - {alert.details?.note || 'Access attempt detected'}
                      </div>
                    ))
                  ) : (
                    <div className="text-slate-600 italic flex items-center justify-center h-full">
                      No intrusion alerts reported. Active monitors listening...
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Modules RLS and CVE scanner */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Dependency Scanner */}
              <div className="bg-[#090D16]/40 border border-white/5 rounded-2xl p-6 relative overflow-hidden">
                <div className="absolute top-0 left-0 w-full h-0.5 bg-gradient-to-r from-purple-500 to-pink-500" />
                <div className="flex justify-between items-start mb-6">
                  <div>
                    <h4 className="text-xs font-black uppercase tracking-widest text-slate-400">Module B: Package Vulnerability Scan</h4>
                    <p className="text-[11px] text-slate-500 mt-1">Triggers system level child process audit scans to assess package security.</p>
                  </div>
                  <button
                    onClick={handleRunSocScan}
                    disabled={socScanning}
                    className="bg-purple-500/10 border border-purple-500/20 hover:bg-purple-500/20 text-purple-400 px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider cursor-pointer transition-colors disabled:opacity-50"
                  >
                    {socScanning ? 'Scanning...' : 'Run Audit Scan'}
                  </button>
                </div>

                {socScanResult ? (
                  <div className="space-y-4">
                    {/* Vulnerabilities counts */}
                    <div className="grid grid-cols-4 gap-2">
                      {['critical', 'high', 'moderate', 'low'].map((vuln) => {
                        const count = socScanResult.vulnerabilities?.[vuln] || 0;
                        const color = vuln === 'critical' ? 'text-red-500 bg-red-500/5 border-red-500/10' :
                                      vuln === 'high' ? 'text-orange-500 bg-orange-500/5 border-orange-500/10' :
                                      vuln === 'moderate' ? 'text-yellow-500 bg-yellow-500/5 border-yellow-500/10' : 'text-slate-400 bg-slate-400/5 border-slate-400/10';
                        return (
                          <div key={vuln} className={`border rounded-lg p-2.5 text-center ${color}`}>
                            <p className="text-lg font-black font-mono">{count}</p>
                            <p className="text-[8px] font-bold uppercase tracking-wider">{vuln}</p>
                          </div>
                        );
                      })}
                    </div>

                    {/* Outdated Packages */}
                    <div>
                      <h5 className="text-[10px] font-black uppercase tracking-wider text-slate-400 mb-2">Outdated Library Dependencies</h5>
                      <div className="bg-black/20 border border-white/5 rounded-xl overflow-hidden max-h-[140px] overflow-y-auto">
                        <table className="w-full text-left text-[10px] font-mono text-slate-400">
                          <thead className="bg-white/[0.02] text-slate-450 uppercase font-black">
                            <tr>
                              <th className="px-4 py-2">Library</th>
                              <th className="px-4 py-2">Current</th>
                              <th className="px-4 py-2">Latest</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/5">
                            {socScanResult.outdatedPackages && socScanResult.outdatedPackages.length > 0 ? (
                              socScanResult.outdatedPackages.map((pkg, i) => (
                                <tr key={i}>
                                  <td className="px-4 py-2 text-white">{pkg.name}</td>
                                  <td className="px-4 py-2">{pkg.current || 'N/A'}</td>
                                  <td className="px-4 py-2 text-purple-400 font-bold">{pkg.latest}</td>
                                </tr>
                              ))
                            ) : (
                              <tr>
                                <td colSpan={3} className="px-4 py-3 text-center text-slate-600 italic">No outdated packages found.</td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="bg-black/10 border border-white/5 border-dashed rounded-xl p-8 text-center text-xs text-slate-500 italic">
                    Click "Run Audit Scan" to initialize deep package safety scans.
                  </div>
                )}
              </div>

              {/* RLS Integrity Auditor */}
              <div className="bg-[#090D16]/40 border border-white/5 rounded-2xl p-6 relative overflow-hidden">
                <div className="absolute top-0 left-0 w-full h-0.5 bg-gradient-to-r from-emerald-500 to-teal-500" />
                <div className="flex justify-between items-start mb-6">
                  <div>
                    <h4 className="text-xs font-black uppercase tracking-widest text-slate-400">Module C: Database RLS Auditor</h4>
                    <p className="text-[11px] text-slate-500 mt-1">Verifies that Row-Level Security policies are active on all public tables.</p>
                  </div>
                  <button
                    onClick={handleRunDbAudit}
                    disabled={dbAuditLoading}
                    className="bg-emerald-500/10 border border-emerald-500/20 hover:bg-emerald-500/20 text-emerald-400 px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider cursor-pointer transition-colors disabled:opacity-50"
                  >
                    {dbAuditLoading ? 'Auditing...' : 'Check RLS State'}
                  </button>
                </div>

                {dbAuditResult ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[220px] overflow-y-auto pr-1">
                    {dbAuditResult.map((tbl, i) => (
                      <div key={i} className="bg-black/20 border border-white/5 rounded-xl p-3 flex justify-between items-center">
                        <div>
                          <p className="text-xs font-extrabold text-white uppercase tracking-wider">{tbl.table}</p>
                          <p className="text-[9px] font-mono text-emerald-400 font-bold uppercase mt-0.5">{tbl.status}</p>
                        </div>
                        <span className="text-emerald-500 font-bold text-sm bg-emerald-500/5 px-2 py-1 rounded-lg border border-emerald-500/10">✓ Secure</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="bg-black/10 border border-white/5 border-dashed rounded-xl p-8 text-center text-xs text-slate-500 italic">
                    Click "Check RLS State" to scan active database table policies.
                  </div>
                )}
              </div>
            </div>

            {/* Cryptographic Chain Auditor */}
            <div className="bg-transparent border border-white/5 rounded-2xl shadow-2xl p-6 relative overflow-hidden">
              <div className="absolute top-0 left-0 w-full h-0.5 bg-gradient-to-r from-cyan-500 to-blue-500" />
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-6">
                <div>
                  <h4 className="font-extrabold text-white text-base uppercase tracking-wider flex items-center gap-2">
                    Module D: Cryptographic Chain Auditor
                  </h4>
                  <p className="text-xs text-slate-400 mt-1">Recalculates cryptographic HMAC signatures across the audit ledger to verify chronological chain order integrity.</p>
                </div>

                <div className="flex items-center gap-4 shrink-0 w-full sm:w-auto">
                  <button
                    onClick={handleVerifyChain}
                    disabled={verifyingChain}
                    className="w-full sm:w-auto bg-cyan-500/10 border border-cyan-500/20 hover:bg-cyan-500/20 text-cyan-400 px-5 py-3 rounded-xl font-extrabold text-xs uppercase tracking-wider cursor-pointer shadow-lg transition-all"
                  >
                    {verifyingChain ? 'Verifying Ledger Chain...' : 'Verify Cryptographic Chain'}
                  </button>
                </div>
              </div>

              {/* Integrity status report */}
              {isLogChainValid ? (
                <div className="mt-5 bg-emerald-500/5 border border-emerald-500/10 rounded-xl p-4 flex items-center gap-3">
                  <span className="text-emerald-500 text-lg">🛡️</span>
                  <div>
                    <h5 className="text-xs font-black text-emerald-400 uppercase tracking-wide">CHAIN INTEGRITY DETECTED: INTACT</h5>
                    <p className="text-[10px] text-slate-400 mt-0.5">All signed log records resolved to valid previous signatures. Zero alterations or missing records found.</p>
                  </div>
                </div>
              ) : (
                <div className="mt-5 bg-red-500/5 border border-red-500/10 rounded-xl p-4 flex items-center gap-3">
                  <span className="text-red-500 text-lg">⚠️</span>
                  <div>
                    <h5 className="text-xs font-black text-red-400 uppercase tracking-wide">CHAIN INTEGRITY DETECTED: COMPROMISED</h5>
                    <p className="text-[10px] text-slate-400 mt-0.5">Warning: A signature mismatch was detected in the log history sequence! Review recent database transactions.</p>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ========================================================
            TAB: WEBHOOK LOGS, IDEMPOTENCY REPLAYS, VOUCHER & STORAGE/API ANALYTICS
            ======================================================== */}
        {activeTab === 'telemetry-analytics' && (
          <AdminTelemetryAnalyticsConsole onGoToBatches={() => handleTabChange('batches')} />
        )}

{/* ========================================================
            TAB: DEDICATED LIVE TRACKING & GLOBAL THREAT MAP
            ======================================================== */}
        {activeTab === 'threatmap' && (
          <div className="space-y-8 animate-fade-in font-sans">
            {/* Top HUD Header Banner */}
            <div className="bg-[#05070c]/80 border border-white/10 rounded-2xl p-6 relative overflow-hidden shadow-2xl backdrop-blur-xl">
              <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-cyan-500 via-blue-500 to-emerald-500" />
              <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
                <div>
                  <div className="flex items-center gap-3">
                    <span className="text-2xl">🌐</span>
                    <h2 className="text-xl font-black text-white tracking-tight uppercase">
                      Global Sovereign Telemetry & Live Threat Map
                    </h2>
                    <span className="bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 text-[9px] font-black px-2.5 py-1 rounded-full flex items-center gap-1.5 shadow-[0_0_12px_rgba(16,185,129,0.2)]">
                      <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                      EDGE RADAR ACTIVE
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-1.5 max-w-3xl">
                    Real-time geospatial radar node topology, Cloudflare Hyperdrive edge trace streams, candidate CBT heartbeats, and Zero-Trust WAF verification matrix.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center bg-[#141518] border border-white/10 rounded-xl px-3 py-2 text-[10px] font-bold text-slate-300 gap-2">
                    <span className="w-2 h-2 rounded-full bg-cyan-400"></span>
                    <span className="text-cyan-400 font-mono">POLL: 3.5s</span>
                  </div>
                  <button
                    onClick={() => loadTelemetryMapData()}
                    disabled={telemetryLoading}
                    className="px-4 py-2 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50 shadow-[0_0_15px_rgba(6,182,212,0.1)]"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${telemetryLoading ? 'animate-spin' : ''}`} />
                    {telemetryLoading ? 'Syncing...' : 'Refresh Radar'}
                  </button>
                </div>
              </div>

              {/* Bento Metric HUD Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-6 pt-6 border-t border-white/10">
                <div className="bg-[#141518]/90 border border-white/[0.08] rounded-xl p-4 relative overflow-hidden group hover:border-cyan-500/40 transition-all">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">Live Active Visitors</span>
                    <span className="w-2.5 h-2.5 rounded-full bg-cyan-400"></span>
                  </div>
                  <div className="text-2xl font-black text-white mt-2 flex items-baseline gap-2 tabular-nums">
                    {telemetryActiveCount}
                    <span className="text-[10px] font-bold text-cyan-400">Online Now</span>
                  </div>
                  <p className="text-[10px] text-slate-400 mt-1 truncate">
                    {telemetryMetrics.studentsCount || 0} Students • {telemetryMetrics.visitorsCount || 0} Visitors • {telemetryMetrics.adminsCount || 0} Admins
                  </p>
                </div>

                <div className="bg-[#141518]/90 border border-white/[0.08] rounded-xl p-4 relative overflow-hidden group hover:border-amber-500/40 transition-all">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">Active CBT Exams</span>
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-400"></span>
                  </div>
                  <div className="text-2xl font-black text-amber-300 mt-2 flex items-baseline gap-2 tabular-nums">
                    {telemetryMetrics.inExamCount || 0}
                    <span className="text-[10px] font-bold text-amber-400">In Test Rooms</span>
                  </div>
                  <p className="text-[10px] text-slate-400 mt-1">
                    Live Anti-Cheat &amp; Proctor stream active
                  </p>
                </div>

                <div className="bg-[#141518]/90 border border-white/[0.08] rounded-xl p-4 relative overflow-hidden group hover:border-emerald-500/40 transition-all">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">Edge Geolocation Engine</span>
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  </div>
                  <div className="text-base font-black text-emerald-300 mt-2 truncate">
                    MAXMIND GEOIP + CF
                  </div>
                  <p className="text-[10px] text-slate-400 mt-1">
                    Zero-latency sub-millisecond coordinates
                  </p>
                </div>

                <div className="bg-[#141518]/90 border border-white/[0.08] rounded-xl p-4 relative overflow-hidden group hover:border-purple-500/40 transition-all">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">Heartbeat Cadence</span>
                    <Activity className="w-4 h-4 text-purple-400" />
                  </div>
                  <div className="text-xl font-black text-purple-300 mt-2 flex items-baseline gap-2 tabular-nums">
                    15s TTL <span className="text-[10px] font-bold text-slate-400">45s AUTO-EVICT</span>
                  </div>
                  <p className="text-[10px] text-slate-400 mt-1">100% Real Presence State</p>
                </div>
              </div>
            </div>

            {/* Geospatial Radar Screen & Interactive World Map Canvas */}
            <div className="bg-[#141518]/95 border border-white/[0.08] rounded-2xl overflow-hidden shadow-2xl relative backdrop-blur-2xl">
              {/* Map Screen Controls Bar */}
              <div className="px-6 py-4 bg-[#0E1015]/80 border-b border-white/[0.08] flex flex-wrap justify-between items-center gap-4">
                <div className="flex items-center gap-3">
                  <span className="w-2.5 h-2.5 rounded-full bg-cyan-400"></span>
                  <span className="text-xs font-black uppercase tracking-wider text-white">
                    Real-Time Sovereign Telemetry Map
                  </span>
                  <span className="text-[10px] font-mono text-cyan-400 bg-cyan-950/40 px-2 py-0.5 rounded border border-cyan-800/40">
                    LIVE USERS: {telemetryActiveCount}
                  </span>
                </div>

                {/* Viewport Projection Toggle */}
                <div className="flex items-center gap-2">
                  <div className="flex bg-black/60 border border-white/10 rounded-xl p-1 gap-1">
                    <button
                      onClick={() => setMapProjectionMode('world')}
                      className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase transition-all cursor-pointer ${
                        mapProjectionMode === 'world'
                          ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      🌍 Global World View
                    </button>
                    <button
                      onClick={() => setMapProjectionMode('india')}
                      className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase transition-all cursor-pointer ${
                        mapProjectionMode === 'india'
                          ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      🇮🇳 India Regional Radar
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-3 text-[10px] text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-400"></span> Student
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse"></span> In CBT Exam
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-cyan-400"></span> Public Visitor
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-purple-400"></span> SuperAdmin
                  </span>
                </div>
              </div>

              {/* Interactive SVG World Map Canvas */}
              <div className="relative w-full aspect-[16/9] min-h-[460px] max-h-[580px] bg-[#020409] overflow-hidden select-none">
                {/* Subtle Background Cyber Grid */}
                <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(6,182,212,0.06),transparent_70%)] pointer-events-none" />

                <svg className="w-full h-full" viewBox="0 0 1000 540" preserveAspectRatio="xMidYMid meet">
                  <defs>
                    <linearGradient id="mapRadarSweep" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#06b6d4" stopOpacity="0.8" />
                      <stop offset="100%" stopColor="#06b6d4" stopOpacity="0.0" />
                    </linearGradient>

                    <radialGradient id="mapSectorSweep" cx="50%" cy="50%" r="50%">
                      <stop offset="0%" stopColor="#06b6d4" stopOpacity="0.2" />
                      <stop offset="100%" stopColor="#06b6d4" stopOpacity="0.0" />
                    </radialGradient>

                    <filter id="coreGlow" x="-20%" y="-20%" width="140%" height="140%">
                      <feGaussianBlur stdDeviation="4" result="blur" />
                      <feComposite in="SourceGraphic" in2="blur" operator="over" />
                    </filter>
                  </defs>

                  {/* Graticule Latitude & Longitude Coordinate Grid */}
                  <g stroke="rgba(255,255,255,0.04)" strokeWidth="1">
                    <line x1="0" y1="90" x2="1000" y2="90" strokeDasharray="3 3" />
                    <line x1="0" y1="180" x2="1000" y2="180" strokeDasharray="3 3" />
                    <line x1="0" y1="270" x2="1000" y2="270" stroke="rgba(6,182,212,0.15)" /> {/* Equator */}
                    <line x1="0" y1="360" x2="1000" y2="360" strokeDasharray="3 3" />
                    <line x1="0" y1="450" x2="1000" y2="450" strokeDasharray="3 3" />

                    <line x1="166" y1="0" x2="166" y2="540" strokeDasharray="3 3" />
                    <line x1="333" y1="0" x2="333" y2="540" strokeDasharray="3 3" />
                    <line x1="500" y1="0" x2="500" y2="540" stroke="rgba(6,182,212,0.15)" /> {/* Prime Meridian */}
                    <line x1="666" y1="0" x2="666" y2="540" strokeDasharray="3 3" />
                    <line x1="833" y1="0" x2="833" y2="540" strokeDasharray="3 3" />
                  </g>

                  {/* Geographic Continents Vector Layer */}
                  {mapProjectionMode === 'world' ? (
                    <g fill="#0b1322" stroke="rgba(6,182,212,0.25)" strokeWidth="1">
                      {/* North America */}
                      <path d="M 80,40 L 220,35 L 280,60 L 290,120 L 260,170 L 210,210 L 190,260 L 160,250 L 140,210 L 100,180 L 60,120 L 50,70 Z" />
                      {/* Central America & Caribbean */}
                      <path d="M 190,260 L 220,280 L 250,290 L 240,310 L 210,290 Z" />
                      {/* South America */}
                      <path d="M 240,300 L 310,320 L 340,360 L 320,440 L 280,500 L 250,470 L 230,400 L 220,340 Z" />
                      {/* Europe */}
                      <path d="M 440,70 L 530,60 L 560,100 L 540,150 L 480,160 L 450,130 L 430,100 Z" />
                      {/* Africa */}
                      <path d="M 450,180 L 570,170 L 600,240 L 580,350 L 530,430 L 480,410 L 440,310 L 430,220 Z" />
                      {/* Eurasia & Asia Mainland */}
                      <path d="M 540,70 L 840,50 L 920,110 L 880,210 L 780,240 L 730,200 L 670,220 L 580,180 L 550,120 Z" />
                      {/* India Subcontinent Distinct Peninsula */}
                      <path d="M 680,210 L 730,210 L 745,260 L 725,320 L 705,320 L 685,270 Z" fill="#0d1e38" stroke="#06b6d4" strokeWidth="1.5" />
                      {/* East Asia & Japan Island Arc */}
                      <path d="M 850,150 L 880,140 L 890,200 L 860,220 Z" />
                      {/* Australia & Oceania */}
                      <path d="M 780,340 L 890,330 L 910,400 L 870,440 L 800,430 L 770,380 Z" />
                    </g>
                  ) : (
                    /* India Regional Zoom Radar View */
                    <g>
                      {/* India High-Definition Subcontinent Boundary */}
                      <path
                        d="M 280,90 L 420,70 L 520,110 L 580,160 L 660,190 L 740,210 L 820,240 L 780,290 L 690,300 L 620,330 L 570,390 L 520,460 L 470,390 L 410,320 L 330,260 L 260,200 L 230,140 Z"
                        fill="#071529"
                        stroke="#06b6d4"
                        strokeWidth="2"
                      />
                      {/* Regional State Cluster Guides */}
                      <circle cx="500" cy="270" r="140" fill="none" stroke="rgba(6,182,212,0.15)" strokeWidth="1" strokeDasharray="4 4" />
                      <circle cx="500" cy="270" r="240" fill="none" stroke="rgba(6,182,212,0.10)" strokeWidth="1" />
                      <text x="370" y="160" fill="rgba(6,182,212,0.4)" fontSize="10" fontFamily="monospace">NORTH [DELHI/NCR/PUNJAB/HARYANA]</text>
                      <text x="640" y="270" fill="rgba(6,182,212,0.4)" fontSize="10" fontFamily="monospace">EAST [KOLKATA/BIHAR]</text>
                      <text x="240" y="290" fill="rgba(6,182,212,0.4)" fontSize="10" fontFamily="monospace">WEST [MUMBAI/GUJARAT]</text>
                      <text x="440" y="440" fill="rgba(6,182,212,0.4)" fontSize="10" fontFamily="monospace">SOUTH [BENGALURU/CHENNAI]</text>
                    </g>
                  )}

                  {/* Rotating Radar Sweep Beam */}
                  <g style={{ transformOrigin: '500px 270px', animation: 'spin 8s linear infinite' }}>
                    <line x1="500" y1="270" x2="500" y2="20" stroke="url(#mapRadarSweep)" strokeWidth="2" />
                    <path d="M 500 270 L 500 20 A 250 250 0 0 1 720 130 Z" fill="url(#mapSectorSweep)" opacity="0.3" />
                  </g>

                  {/* REAL ACTIVE SESSIONS PLOTTED ON THE WORLD MAP */}
                  {telemetryEvents.map((session, idx) => {
                    const coords = projectGeoCoordinates(session.latitude, session.longitude, mapProjectionMode, 1000, 540);
                    if (!coords) return null;
                    const isCand = session.userRole === 'student' || session.isCandidate;
                    const inExam = session.route?.includes('/exam') || session.current_route?.includes('/exam');
                    const isAdmin = session.userRole === 'admin' || session.userRole === 'super_admin';
                    const isSelected = selectedTraceNode?.tracking_id === session.tracking_id || selectedTraceNode?.traceId === session.traceId;

                    const pinColor = inExam ? '#f59e0b' : isCand ? '#10b981' : isAdmin ? '#a855f7' : '#06b6d4';

                    return (
                      <g
                        key={session.tracking_id || session.traceId || idx}
                        className="cursor-pointer group"
                        onClick={() => setSelectedTraceNode(session)}
                      >
                        {/* Outer Pulse Ping */}
                        <circle
                          cx={coords.x}
                          cy={coords.y}
                          r={isSelected ? 22 : 12}
                          fill="none"
                          stroke={pinColor}
                          strokeWidth={isSelected ? 2 : 1}
                          className="animate-ping"
                          style={{ animationDuration: '2.4s' }}
                        />

                        {/* Middle Stabilizer Ring */}
                        <circle
                          cx={coords.x}
                          cy={coords.y}
                          r={isSelected ? 10 : 6}
                          fill="none"
                          stroke={pinColor}
                          strokeWidth="1.5"
                          opacity={isSelected ? 1 : 0.7}
                        />

                        {/* Core Solid GPS Pin */}
                        <circle
                          cx={coords.x}
                          cy={coords.y}
                          r={isSelected ? 5.5 : 4}
                          fill={pinColor}
                          filter="url(#coreGlow)"
                          className="transition-transform group-hover:scale-150"
                        />

                        {/* Label Overlay */}
                        <text
                          x={coords.x + (coords.x > 820 ? -10 : 10)}
                          y={coords.y - 4}
                          textAnchor={coords.x > 820 ? 'end' : 'start'}
                          fill="#ffffff"
                          fontSize="9.5"
                          fontWeight="bold"
                          fontFamily="sans-serif"
                          className="select-none drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]"
                        >
                          {session.city || 'Visitor'}
                        </text>

                        <text
                          x={coords.x + (coords.x > 820 ? -10 : 10)}
                          y={coords.y + 7}
                          textAnchor={coords.x > 820 ? 'end' : 'start'}
                          fill={pinColor}
                          fontSize="8"
                          fontWeight="bold"
                          fontFamily="monospace"
                          className="select-none"
                        >
                          {inExam ? '● IN EXAM' : isCand ? '● STUDENT' : isAdmin ? '● ADMIN' : '● VISITOR'}
                        </text>
                      </g>
                    );
                  })}
                </svg>

                {/* Empty State Banner if no active connections right this second */}
                {telemetryEvents.length === 0 && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/60 backdrop-blur-sm p-6 text-center z-10">
                    <span className="text-3xl mb-2">📡</span>
                    <h4 className="text-sm font-black uppercase text-white tracking-wider">
                      Sovereign Telemetry Receiver Online
                    </h4>
                    <p className="text-xs text-slate-400 max-w-md mt-1">
                      Zero users connected right now. As soon as a student or visitor accesses any portal page, their GPS beacon will plot here in real-time.
                    </p>
                  </div>
                )}

                {/* Floating Tactical Session Dossier Card (Active Inspection on Pin Click) */}
                {selectedTraceNode && (
                  <div className="absolute bottom-4 right-4 max-w-sm w-full bg-[#05070c]/95 border border-cyan-500/40 rounded-xl p-4 shadow-[0_0_30px_rgba(6,182,212,0.3)] backdrop-blur-2xl animate-fade-in z-30 font-sans">
                    <div className="flex justify-between items-start border-b border-white/10 pb-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-pulse"></span>
                          <h4 className="text-sm font-black text-white uppercase tracking-wider truncate max-w-[220px]">
                            {selectedTraceNode.candidateName || (selectedTraceNode.userRole === 'student' ? 'Student Candidate' : selectedTraceNode.userRole === 'admin' ? 'SuperAdmin Portal' : 'Public Web Visitor')}
                          </h4>
                        </div>
                        <p className="text-[10px] text-cyan-400 font-mono mt-0.5">
                          {selectedTraceNode.city}, {selectedTraceNode.region}, {selectedTraceNode.country} ({Number(selectedTraceNode.latitude).toFixed(4)}° N, {Number(selectedTraceNode.longitude).toFixed(4)}° E)
                        </p>
                      </div>
                      <button
                        onClick={() => setSelectedTraceNode(null)}
                        className="text-slate-400 hover:text-white text-xs px-2 py-0.5 rounded hover:bg-white/10 cursor-pointer"
                      >
                        ✕
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2 my-3 text-[10px]">
                      <div className="bg-black/50 p-2 rounded-lg border border-white/5">
                        <span className="text-slate-500 block uppercase">Tracking ID</span>
                        <span className="font-bold text-cyan-300 font-mono text-[9px] truncate block">
                          {selectedTraceNode.tracking_id || selectedTraceNode.traceId}
                        </span>
                      </div>
                      <div className="bg-black/50 p-2 rounded-lg border border-white/5">
                        <span className="text-slate-500 block uppercase">Client IP Address</span>
                        <span className="font-bold text-white font-mono text-[10px] truncate block">
                          {selectedTraceNode.ip || selectedTraceNode.ip_address}
                        </span>
                      </div>
                      <div className="bg-black/50 p-2 rounded-lg border border-white/5">
                        <span className="text-slate-500 block uppercase">Currently Exploring</span>
                        <span className="font-bold text-emerald-400 font-mono truncate block">
                          {selectedTraceNode.route || selectedTraceNode.current_route}
                        </span>
                      </div>
                      <div className="bg-black/50 p-2 rounded-lg border border-white/5">
                        <span className="text-slate-500 block uppercase">Device & Browser</span>
                        <span className="font-bold text-slate-300 truncate block">
                          {selectedTraceNode.os || 'OS'} • {selectedTraceNode.browser || 'Browser'}
                        </span>
                      </div>
                    </div>

                    <div className="flex gap-2 pt-2 border-t border-white/10">
                      <button
                        onClick={() => {
                          const id = selectedTraceNode.tracking_id || selectedTraceNode.traceId;
                          copyTraceToClipboard(id);
                        }}
                        className="flex-1 py-1.5 bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/30 rounded-lg text-[10px] font-bold uppercase transition-all cursor-pointer text-center"
                      >
                        Copy Tracking ID
                      </button>
                      <button
                        onClick={() => setTelemetrySearch(selectedTraceNode.city || '')}
                        className="px-3 py-1.5 bg-white/5 hover:bg-white/10 text-slate-300 rounded-lg text-[10px] font-bold uppercase transition-all cursor-pointer"
                      >
                        Filter City
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Live Session Trace Stream Ledger Table */}
            <div className="bg-[#05070c]/90 border border-white/10 rounded-2xl overflow-hidden shadow-2xl relative backdrop-blur-2xl">
              <div className="px-6 py-5 bg-black/60 border-b border-white/10 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <div>
                  <div className="flex items-center gap-2.5">
                    <span className="text-lg">⚡</span>
                    <h3 className="text-sm font-black text-white uppercase tracking-wider">
                      Real-Time Active Session Stream Ledger
                    </h3>
                  </div>
                  <p className="text-[10px] text-slate-400 mt-1">
                    Authentic browser navigation traces, candidate CBT sessions, and automated edge telemetry beacons.
                  </p>
                </div>

                {/* Filter and Search Controls */}
                <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
                  {/* Scope Filter Pills */}
                  <div className="flex bg-black/60 border border-white/10 rounded-xl p-1 gap-1">
                    {['ALL', 'IN EXAM', 'CANDIDATE', 'ADMIN', 'PUBLIC'].map((scope) => (
                      <button
                        key={scope}
                        onClick={() => setTelemetryFilter(scope)}
                        className={`px-2.5 py-1 rounded-lg text-[9px] font-black uppercase transition-all cursor-pointer ${
                          telemetryFilter === scope
                            ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {scope}
                      </button>
                    ))}
                  </div>

                  {/* Search Bar */}
                  <div className="relative flex-1 md:w-64">
                    <input
                      type="text"
                      placeholder="Search Trace ID, IP, Route, City..."
                      value={telemetrySearch}
                      onChange={(e) => setTelemetrySearch(e.target.value)}
                      className="w-full bg-black/60 border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500/60 transition-colors"
                    />
                    {telemetrySearch && (
                      <button
                        onClick={() => setTelemetrySearch('')}
                        className="absolute right-2 top-1.5 text-slate-400 hover:text-white text-xs cursor-pointer"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Ledger Table */}
              <div className="overflow-x-auto">
                {(() => {
                  let list = [...telemetryEvents];

                  // Apply search filtering
                  if (telemetrySearch) {
                    const q = telemetrySearch.toLowerCase();
                    list = list.filter(e =>
                      (e.tracking_id || e.traceId)?.toLowerCase().includes(q) ||
                      (e.route || e.current_route)?.toLowerCase().includes(q) ||
                      (e.ip || e.ip_address)?.toLowerCase().includes(q) ||
                      e.city?.toLowerCase().includes(q) ||
                      e.candidateName?.toLowerCase().includes(q)
                    );
                  }

                  // Apply scope filter
                  if (telemetryFilter === 'IN EXAM') {
                    list = list.filter(e => (e.route || e.current_route)?.includes('/exam'));
                  } else if (telemetryFilter === 'CANDIDATE') {
                    list = list.filter(e => e.userRole === 'student' || e.isCandidate);
                  } else if (telemetryFilter === 'ADMIN') {
                    list = list.filter(e => e.userRole === 'admin' || e.userRole === 'super_admin');
                  } else if (telemetryFilter === 'PUBLIC') {
                    list = list.filter(e => e.userRole === 'visitor');
                  }

                  if (list.length === 0) {
                    return (
                      <div className="py-12 text-center text-slate-500 text-xs italic">
                        No active sessions matching filter criteria.
                      </div>
                    );
                  }

                  return (
                    <table className="w-full text-left text-xs text-slate-300">
                      <thead className="bg-white/[0.02] border-b border-white/5 text-slate-400 uppercase font-black tracking-wider text-[9px]">
                        <tr>
                          <th className="px-6 py-3.5">Identity & Scope</th>
                          <th className="px-6 py-3.5">Tracking ID</th>
                          <th className="px-6 py-3.5">Active Route</th>
                          <th className="px-6 py-3.5">Location (Geo)</th>
                          <th className="px-6 py-3.5">Client IP & Device</th>
                          <th className="px-6 py-3.5">Online Duration</th>
                          <th className="px-6 py-3.5 text-center">Threat Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5 font-mono">
                        {list.map((item, idx) => {
                          const isCand = item.userRole === 'student' || item.isCandidate;
                          const inExam = (item.route || item.current_route)?.includes('/exam');
                          const isAdmin = item.userRole === 'admin' || item.userRole === 'super_admin';
                          const scopeLabel = inExam ? 'IN EXAM' : isCand ? 'STUDENT' : isAdmin ? 'SUPERADMIN' : 'VISITOR';
                          const scopeBadge = inExam
                            ? 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                            : isCand
                            ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                            : isAdmin
                            ? 'bg-purple-500/10 text-purple-400 border-purple-500/30'
                            : 'bg-cyan-500/10 text-cyan-400 border-cyan-500/30';

                          const traceIdVal = item.tracking_id || item.traceId;
                          const ipVal = item.ip || item.ip_address;
                          const routeVal = item.route || item.current_route;

                          return (
                            <tr key={`${traceIdVal}-${idx}`} className="hover:bg-white/[0.02] transition-colors">
                              {/* Scope & Identity */}
                              <td className="px-6 py-3.5 font-sans">
                                <div className="flex items-center gap-2">
                                  <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full border ${scopeBadge}`}>
                                    {scopeLabel}
                                  </span>
                                  <span className="text-[9px] font-black text-emerald-400 bg-emerald-950/30 px-1.5 py-0.5 rounded border border-emerald-800/40">
                                    🟢 LIVE
                                  </span>
                                </div>
                                <p className="text-[10px] text-white font-bold mt-1 truncate max-w-[150px]">
                                  {item.candidateName || (isCand ? 'Student Candidate' : isAdmin ? 'SuperAdmin' : 'Anonymous Visitor')}
                                </p>
                              </td>

                              {/* Trace ID */}
                              <td className="px-6 py-3.5 font-mono text-xs">
                                <div className="flex items-center gap-2">
                                  <span className="text-slate-200 select-all font-bold">{traceIdVal}</span>
                                  <button
                                    onClick={() => copyTraceToClipboard(traceIdVal)}
                                    className="p-1 text-slate-400 hover:text-cyan-400 hover:bg-white/5 rounded transition-colors cursor-pointer"
                                    title="Copy Tracking ID"
                                  >
                                    {copiedTraceId === traceIdVal ? (
                                      <span className="text-[10px] font-sans font-bold text-emerald-400">Copied!</span>
                                    ) : (
                                      <span className="text-xs">📋</span>
                                    )}
                                  </button>
                                </div>
                              </td>

                              {/* Route */}
                              <td className="px-6 py-3.5 font-mono text-[11px] text-cyan-300">
                                <span className="bg-cyan-950/20 px-2 py-0.5 rounded border border-cyan-800/30">
                                  {routeVal}
                                </span>
                              </td>

                              {/* Location */}
                              <td className="px-6 py-3.5 font-sans">
                                <p className="font-bold text-white text-xs">
                                  {item.city || 'Unresolved'}{item.region && item.region !== 'Unresolved' ? `, ${item.region}` : ''}{item.country && item.country !== 'Unresolved' ? `, ${item.country}` : ''}
                                </p>
                                <span className="text-[9px] font-mono text-cyan-400">
                                  {item.latitude && item.longitude ? `${Number(item.latitude).toFixed(3)}°, ${Number(item.longitude).toFixed(3)}°` : 'Coordinates Unresolved'}
                                </span>
                              </td>

                              {/* Client IP & Device */}
                              <td className="px-6 py-3.5">
                                <p className="text-xs font-mono text-slate-200">{ipVal}</p>
                                <span className="text-[9px] font-sans text-slate-400">
                                  {item.os || 'OS'} • {item.browser || 'Browser'}
                                </span>
                              </td>

                              {/* Online Duration */}
                              <td className="px-6 py-3.5 font-sans text-[11px] text-slate-300 whitespace-nowrap">
                                <span className="text-emerald-400 font-bold font-mono">
                                  {item.durationSeconds ? `${Math.floor(item.durationSeconds / 60)}m ${item.durationSeconds % 60}s` : 'Active'}
                                </span>
                                <span className="block text-[9px] text-slate-500 font-mono">
                                  Ping: {item.lastPingAgoSeconds !== undefined ? `${item.lastPingAgoSeconds}s ago` : 'Live'}
                                </span>
                              </td>

                              {/* Threat Action */}
                              <td className="px-6 py-3.5 text-center font-sans">
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    onClick={() => setSelectedTraceNode(item)}
                                    className="px-2 py-1 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 rounded-lg text-[10px] font-black uppercase transition-all cursor-pointer"
                                    title="View on Map"
                                  >
                                    🎯 Pinpoint
                                  </button>
                                  <button
                                    onClick={() => {
                                      const cleanIp = (ipVal || '').replace('.xxx', '.1');
                                      setBlockIpInput(cleanIp);
                                      setBlockIpReason(`Emergency block triggered via Live Threat Map for Trace ${traceIdVal}`);
                                      handleTabChange('firewall');
                                      toast.info(`Pre-filled ${cleanIp} in IP Firewall for immediate containment.`);
                                    }}
                                    className="px-2 py-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded-lg text-[10px] font-black uppercase transition-all cursor-pointer shadow-[0_0_8px_rgba(239,68,68,0.1)]"
                                    title="Add this IP to Firewall Blacklist immediately"
                                  >
                                    🚨 Block
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  );
                })()}
              </div>
            </div>
          </div>
        )}


      </main>


      {/* Live Proctoring Multi-Stream Monitor Modal */}
      {monitoringStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4 animate-fade-in font-sans">
          <div className="bg-[#090D16]/95 border border-cyan-500/30 rounded-2xl max-w-5xl w-full overflow-hidden shadow-[0_0_60px_rgba(6,182,212,0.2)] relative z-50 flex flex-col max-h-[92vh]">
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-cyan-950/40 via-slate-900 to-black px-6 py-4 flex flex-wrap justify-between items-center border-b border-white/10 gap-3">
              <div className="flex items-center gap-3">
                <span className="relative flex h-3 w-3">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-cyan-500"></span>
                </span>
                <div>
                  <h3 className="font-extrabold text-white text-sm uppercase tracking-wider flex items-center gap-2">
                    <span>Live Multi-Stream: {monitoringStudent.students?.full_name || 'Candidate'}</span>
                    <span className="text-[10px] font-mono font-normal text-cyan-400 px-2 py-0.5 bg-cyan-500/10 border border-cyan-500/20 rounded">
                      APP ID: {monitoringStudent.students?.application_id || 'N/A'}
                    </span>
                  </h3>
                  <div className="flex items-center gap-3 text-[10px] text-slate-400 mt-0.5 font-mono">
                    <span>EXAM: {monitoringStudent.exams?.title || 'TEST'}</span>
                    <span>•</span>
                    <span className="text-emerald-400 font-bold uppercase">STATUS: {monitorStatus}</span>
                  </div>
                </div>
              </div>

              {/* Multi-Stream Layout Selector & Actions */}
              <div className="flex items-center gap-2">
                <div className="bg-[#090D16] border border-white/[0.12] p-1 rounded-xl flex items-center gap-1 text-[10px] font-bold">
                  <button
                    type="button"
                    onClick={() => setStreamLayout('side-by-side')}
                    className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                      streamLayout === 'side-by-side' ? 'bg-cyan-500 text-slate-950 font-black' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Side-by-Side
                  </button>
                  <button
                    type="button"
                    onClick={() => setStreamLayout('screen-focus')}
                    className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                      streamLayout === 'screen-focus' ? 'bg-cyan-500 text-slate-950 font-black' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Screen Focus
                  </button>
                  <button
                    type="button"
                    onClick={() => setStreamLayout('camera-focus')}
                    className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                      streamLayout === 'camera-focus' ? 'bg-cyan-500 text-slate-950 font-black' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Camera Focus
                  </button>
                </div>

                <button
                  onClick={stopMonitoring}
                  className="text-slate-400 hover:text-white transition-colors cursor-pointer bg-white/5 hover:bg-white/10 px-3 py-2 rounded-xl text-xs font-black uppercase tracking-wider"
                >
                  ✕ Close
                </button>
              </div>
            </div>

            {/* Dedicated Remote Audio Player */}
            <audio ref={audioRef} autoPlay playsInline muted={isAudioMuted} className="hidden" />

            {/* Video Streams Canvas */}
            <div className="p-4 bg-black flex-1 overflow-y-auto">
              {/* If All Streams are Loading */}
              {!remoteStream && !remoteScreenStream && !remoteAudioStream ? (
                <div className="aspect-video bg-black rounded-2xl flex flex-col items-center justify-center p-8 text-center space-y-4 border border-white/5">
                  <div className="w-12 h-12 rounded-full border-t-2 border-cyan-500 animate-spin mx-auto"></div>
                  <p className="text-xs font-bold text-cyan-400 uppercase tracking-widest animate-pulse">
                    {monitorStatus}
                  </p>
                  <p className="text-[10px] text-slate-500 max-w-sm mx-auto leading-relaxed">
                    Deriving E2E signaling key and establishing encrypted WebRTC multi-stream pipe (Camera + Microphone + Entire Screen).
                  </p>
                </div>
              ) : (
                /* Multi-Stream Render Views */
                <div className="w-full h-full">
                  {/* Mode 1: Side-by-Side (Default) */}
                  {streamLayout === 'side-by-side' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 h-full">
                      {/* 1. Camera Video */}
                      <div className="relative bg-black rounded-xl overflow-hidden border border-white/10 aspect-video flex items-center justify-center">
                        {remoteStream ? (
                          <video
                            ref={videoRef}
                            autoPlay
                            playsInline
                            muted
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="text-center p-4 space-y-2">
                            <div className="w-8 h-8 rounded-full bg-[#090D16] border border-white/[0.12] flex items-center justify-center mx-auto text-slate-500 text-xs">📷</div>
                            <p className="text-xs font-bold text-slate-400">Webcam Not Active</p>
                            <p className="text-[10px] text-slate-600">Candidate camera stream is connecting or unavailable.</p>
                          </div>
                        )}
                        <div className="absolute top-3 left-3 bg-black/70 border border-white/10 text-cyan-400 text-[9px] font-bold px-2 py-0.5 rounded flex items-center gap-1.5 shadow-md">
                          <span className={`h-1.5 w-1.5 rounded-full ${hasLiveCamera ? 'bg-cyan-400 animate-pulse' : 'bg-slate-500'}`}></span>
                          {hasLiveCamera ? 'WEBCAM FEED • LIVE' : 'WEBCAM • OFFLINE'}
                        </div>
                      </div>

                      {/* 2. Entire Screen Video */}
                      <div className="relative bg-black rounded-xl overflow-hidden border border-white/10 aspect-video flex items-center justify-center">
                        {remoteScreenStream ? (
                          <video
                            ref={screenVideoRef}
                            autoPlay
                            playsInline
                            muted
                            className="w-full h-full object-contain bg-black"
                          />
                        ) : (
                          <div className="text-center p-4 space-y-2">
                            <div className="w-8 h-8 rounded-full bg-[#090D16] border border-white/[0.12] flex items-center justify-center mx-auto text-slate-500 text-xs">🖥️</div>
                            <p className="text-xs font-bold text-slate-400">Screen Share Not Active</p>
                            <p className="text-[10px] text-slate-600">Entire screen stream is initializing or not shared.</p>
                          </div>
                        )}
                        <div className="absolute top-3 left-3 bg-black/70 border border-white/10 text-indigo-400 text-[9px] font-bold px-2 py-0.5 rounded flex items-center gap-1.5 shadow-md">
                          <span className={`h-1.5 w-1.5 rounded-full ${hasLiveScreen ? 'bg-indigo-400 animate-pulse' : 'bg-slate-500'}`}></span>
                          {hasLiveScreen ? 'ENTIRE SCREEN • LIVE' : 'SCREEN • OFFLINE'}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Mode 2: Screen Focus (Large Screen with PiP Camera) */}
                  {streamLayout === 'screen-focus' && (
                    <div className="relative bg-black rounded-2xl overflow-hidden border border-white/10 aspect-video flex items-center justify-center">
                      {remoteScreenStream ? (
                        <video
                          ref={screenVideoRef}
                          autoPlay
                          playsInline
                          muted
                          className="w-full h-full object-contain bg-black"
                        />
                      ) : (
                        <div className="text-center p-4 space-y-2">
                          <div className="w-8 h-8 rounded-full bg-[#090D16] border border-white/[0.12] flex items-center justify-center mx-auto text-slate-500 text-xs">🖥️</div>
                          <p className="text-xs font-bold text-slate-400">Screen Share Unavailable</p>
                        </div>
                      )}
                      <div className="absolute top-4 left-4 bg-black/70 border border-white/10 text-indigo-400 text-[9px] font-bold px-2.5 py-1 rounded shadow-md">
                        ● {hasLiveScreen ? 'ENTIRE SCREEN SHARE • LIVE' : 'ENTIRE SCREEN • OFFLINE'}
                      </div>
                      {/* Camera PiP */}
                      <div className="absolute bottom-4 right-4 w-48 aspect-video bg-black rounded-xl overflow-hidden border-2 border-cyan-500 shadow-2xl z-20 flex items-center justify-center">
                        {remoteStream ? (
                          <video
                            ref={videoRef}
                            autoPlay
                            playsInline
                            muted
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-[10px] text-slate-500">Camera Offline</span>
                        )}
                        <span className="absolute bottom-1 left-1 bg-black/80 text-cyan-400 text-[8px] font-bold px-1 rounded">
                          WEBCAM
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Mode 3: Camera Focus (Large Camera with PiP Screen) */}
                  {streamLayout === 'camera-focus' && (
                    <div className="relative bg-black rounded-2xl overflow-hidden border border-white/10 aspect-video flex items-center justify-center">
                      {remoteStream ? (
                        <video
                          ref={videoRef}
                          autoPlay
                          playsInline
                          muted
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="text-center p-4 space-y-2">
                          <div className="w-8 h-8 rounded-full bg-[#090D16] border border-white/[0.12] flex items-center justify-center mx-auto text-slate-500 text-xs">📷</div>
                          <p className="text-xs font-bold text-slate-400">Webcam Unavailable</p>
                        </div>
                      )}
                      <div className="absolute top-4 left-4 bg-black/70 border border-white/10 text-cyan-400 text-[9px] font-bold px-2.5 py-1 rounded shadow-md">
                        ● {hasLiveCamera ? 'WEBCAM FEED • LIVE' : 'WEBCAM • OFFLINE'}
                      </div>
                      {/* Screen PiP */}
                      <div className="absolute bottom-4 right-4 w-56 aspect-video bg-black rounded-xl overflow-hidden border-2 border-indigo-500 shadow-2xl z-20 flex items-center justify-center">
                        {remoteScreenStream ? (
                          <video
                            ref={screenVideoRef}
                            autoPlay
                            playsInline
                            muted
                            className="w-full h-full object-contain"
                          />
                        ) : (
                          <span className="text-[10px] text-slate-500">Screen Offline</span>
                        )}
                        <span className="absolute bottom-1 left-1 bg-black/80 text-indigo-400 text-[8px] font-bold px-1 rounded">
                          SCREEN
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Modal Bottom Telemetry & Audio Control */}
            <div className="bg-black px-6 py-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-4 text-xs">
              <div className="flex items-center gap-4 text-[10px] font-mono">
                <span className={`flex items-center gap-1.5 font-bold ${hasLiveCamera ? 'text-emerald-400' : 'text-slate-500'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${hasLiveCamera ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'}`}></span>
                  CAMERA: {hasLiveCamera ? 'LIVE' : 'DISCONNECTED'}
                </span>
                <span className={`flex items-center gap-1.5 font-bold ${hasLiveAudio ? 'text-emerald-400' : 'text-slate-500'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${hasLiveAudio ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'}`}></span>
                  MIC: {hasLiveAudio ? (isAudioMuted ? 'ACTIVE (MUTED)' : 'ACTIVE (LISTENING)') : 'DISCONNECTED'}
                </span>
                <span className={`flex items-center gap-1.5 font-bold ${hasLiveScreen ? 'text-cyan-400' : 'text-slate-500'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${hasLiveScreen ? 'bg-cyan-400 animate-pulse' : 'bg-slate-600'}`}></span>
                  SCREEN: {hasLiveScreen ? 'LIVE' : 'DISCONNECTED'}
                </span>
              </div>

              {/* Audio Listen Toggle */}
              <button
                type="button"
                onClick={() => {
                  const nextMuted = !isAudioMuted;
                  if (!nextMuted) {
                    livekitRoomRef.current?.startAudio?.().catch(() => {});
                    audioRef.current?.play?.().catch(() => {});
                  }
                  setIsAudioMuted(nextMuted);
                }}
                className={`px-3 py-1.5 rounded-xl border text-[11px] font-bold uppercase tracking-wider transition-colors cursor-pointer flex items-center gap-2 ${
                  isAudioMuted
                    ? 'bg-[#090D16] border-white/[0.12] text-slate-300 hover:bg-slate-800'
                    : 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                }`}
              >
                {isAudioMuted ? '🔇 Audio Muted (Click to Listen)' : '🔊 Live Audio Active'}
              </button>
            </div>

            {/* Lockout / Violation Control Center */}
            {isStudentLocked && (
              <div className="bg-red-950/20 border-t border-red-500/30 px-6 py-4 space-y-4">
                <div className="flex items-start gap-3 flex-col sm:flex-row">
                  <div className="bg-red-500/10 p-2 rounded-lg text-red-500 self-start">
                    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m0 0v2m0-2h2m-2 0H8m11 0a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <h4 className="font-bold text-red-400 uppercase tracking-wide text-xs">
                      {pendingUnlockRequest ? "Candidate Requested Unlock" : "Candidate Interface Locked"}
                    </h4>
                    <p className="text-slate-300 text-xs mt-1 leading-relaxed">
                      Reason: <strong className="text-red-400">{lockedReason || "Violation detected / camera disabled"}</strong>
                    </p>
                  </div>
                </div>

                {/* Approve / Reject Actions */}
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleApproveUnlock}
                    className="flex-1 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-black py-2 rounded-xl text-xs uppercase tracking-wider transition-colors cursor-pointer shadow-[0_4px_12px_rgba(16,185,129,0.2)]"
                  >
                    ✓ Approve & Unlock Exam
                  </button>
                  <button
                    type="button"
                    onClick={handleRejectUnlock}
                    className="flex-1 bg-red-500 hover:bg-red-600 text-white font-black py-2 rounded-xl text-xs uppercase tracking-wider transition-colors cursor-pointer shadow-[0_4px_12px_rgba(239,68,68,0.2)]"
                  >
                    ✕ Reject & Fail Candidate
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 1. REGISTER STUDENT MODAL */}
      {showAddStudentModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-[9999] animate-fade-in">
          <div className="bg-[#090D16] border border-white/10 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl relative">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-cyan-500 to-blue-500" />
            <div className="p-6 border-b border-white/5 flex justify-between items-center bg-black/20">
              <h3 className="font-bold text-sm uppercase tracking-wider text-white">👤 Register New Candidate</h3>
              <button 
                onClick={() => setShowAddStudentModal(false)}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>
            
            <form onSubmit={handleRegisterStudent} className="p-6 space-y-4">
              <div className="flex flex-col items-center gap-3">
                <div className="w-20 h-20 rounded-full bg-white/5 border border-white/10 flex items-center justify-center overflow-hidden relative group">
                  {studentImagePreview ? (
                    <img src={studentImagePreview} alt="Preview" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-2xl text-slate-500">👤</span>
                  )}
                  <label className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex items-center justify-center text-[10px] text-white font-bold cursor-pointer transition-opacity">
                    Upload
                    <input type="file" accept="image/*" onChange={handleStudentImageChange} className="hidden" />
                  </label>
                </div>
                <span className="text-[10px] text-slate-500">Max size: 2MB</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Full Name *</label>
                  <input
                    type="text" required
                    placeholder="e.g. John Doe"
                    value={studentFormData.full_name}
                    onChange={e => setStudentFormData({...studentFormData, full_name: e.target.value})}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Email Address *</label>
                  <input
                    type="email" required
                    placeholder="e.g. john@hrta.com"
                    value={studentFormData.email}
                    onChange={e => setStudentFormData({...studentFormData, email: e.target.value})}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Date of Birth *</label>
                  <input
                    type="date" required
                    value={studentFormData.date_of_birth}
                    onChange={e => setStudentFormData({...studentFormData, date_of_birth: e.target.value})}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Phone Number *</label>
                  <input
                    type="tel" required
                    placeholder="e.g. +91 98765 43210"
                    value={studentFormData.phone}
                    onChange={e => setStudentFormData({...studentFormData, phone: e.target.value})}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Reservation Category</label>
                  <select
                    value={studentFormData.category}
                    onChange={e => setStudentFormData({...studentFormData, category: e.target.value})}
                    className="w-full bg-[#090D16] border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    <option value="General">General</option>
                    <option value="OBC">OBC</option>
                    <option value="SC">SC</option>
                    <option value="ST">ST</option>
                  </select>
                </div>
              </div>

              <div className="pt-4 border-t border-white/5 flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowAddStudentModal(false)}
                  className="flex-1 bg-white/5 hover:bg-white/10 text-slate-300 py-2 rounded-xl text-xs font-bold uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit" disabled={savingStudent}
                  className="flex-1 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 py-2 rounded-xl text-xs font-black uppercase transition-all cursor-pointer disabled:opacity-50"
                >
                  {savingStudent ? 'Registering...' : '✓ Register Candidate'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 2. DELETE STUDENT STEP-UP CONFIRMATION MODAL */}
      {showDeleteStudentModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-[9999] animate-fade-in">
          <div className="bg-[#090D16] border border-red-500/20 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl relative">
            <div className="absolute top-0 left-0 w-full h-1 bg-red-600 animate-pulse" />
            <div className="p-6 border-b border-white/5 bg-black/20 flex justify-between items-center">
              <h3 className="font-bold text-sm uppercase tracking-wider text-red-500">⚠ Step-Up Verification Required</h3>
              <button 
                onClick={() => {
                  setShowDeleteStudentModal(false);
                  setStudentToDelete(null);
                }}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleConfirmDeleteStudent} className="p-6 space-y-4">
              <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 text-xs text-red-400 font-semibold leading-relaxed">
                🚨 WARNING: You are attempting to delete candidate <strong className="text-white font-bold">{studentToDelete?.full_name}</strong>. This will permanently erase their credentials, files, logs, and scoring history.
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Superadmin Secret Password *</label>
                <input
                  type="password" required
                  placeholder="Enter superadmin password"
                  value={deleteSecret}
                  onChange={e => setDeleteSecret(e.target.value)}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-red-500"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">6-Digit Authenticator OTP Code *</label>
                <input
                  type="text" required maxLength={6}
                  placeholder="e.g. 123456"
                  value={deleteOtp}
                  onChange={e => setDeleteOtp(e.target.value)}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-red-500 tracking-widest font-mono text-center"
                />
              </div>

              <div className="pt-4 border-t border-white/5 flex gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowDeleteStudentModal(false);
                    setStudentToDelete(null);
                  }}
                  className="flex-1 bg-white/5 hover:bg-white/10 text-slate-300 py-2 rounded-xl text-xs font-bold uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 bg-red-600 hover:bg-red-500 text-white py-2 rounded-xl text-xs font-black uppercase transition-all cursor-pointer shadow-[0_4px_12px_rgba(239,68,68,0.2)]"
                >
                  Confirm Delete
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 3. ADD EXAM MODAL */}
      {showAddExamModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-[9999] animate-fade-in">
          <div className="bg-[#090D16] border border-white/10 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl relative">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-purple-500 to-indigo-500" />
            <div className="p-6 border-b border-white/5 bg-black/20 flex justify-between items-center">
              <h3 className="font-bold text-sm uppercase tracking-wider text-white">📝 Create Exam Blueprint</h3>
              <button 
                onClick={() => setShowAddExamModal(false)}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateExam} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto custom-scrollbar">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Exam Title *</label>
                  <input
                    type="text" required
                    placeholder="e.g. JEE Advanced Mock Test 1"
                    value={examFormData.title}
                    onChange={e => setExamFormData({...examFormData, title: e.target.value})}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Description & Instructions</label>
                  <textarea
                    rows={2}
                    placeholder="Instructions shown to candidates before starting..."
                    value={examFormData.description}
                    onChange={e => setExamFormData({...examFormData, description: e.target.value})}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Primary Subject *</label>
                  <select
                    value={examFormData.subject}
                    onChange={e => setExamFormData({...examFormData, subject: e.target.value})}
                    className="w-full bg-[#090D16] border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    <option value="Physics">Physics</option>
                    <option value="Chemistry">Chemistry</option>
                    <option value="Mathematics">Mathematics</option>
                    <option value="Full Syllabus (PCM)">Full Syllabus (PCM)</option>
                    <option value="General Aptitude">General Aptitude</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Duration (Minutes) *</label>
                  <input
                    type="number" required min={1}
                    value={examFormData.duration_minutes}
                    onChange={e => setExamFormData({...examFormData, duration_minutes: e.target.value})}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Total Marks (Optional)</label>
                  <input
                    type="number" min={1}
                    placeholder="Auto-calculated if blank"
                    value={examFormData.total_marks}
                    onChange={e => setExamFormData({...examFormData, total_marks: e.target.value})}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div className="bg-white/[0.02] border border-white/5 rounded-xl p-3 sm:col-span-2 grid grid-cols-3 gap-3">
                  <div className="col-span-3 text-[10px] font-bold text-cyan-400 uppercase tracking-wider">Default Grading System</div>
                  <div>
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Positive (+)</label>
                    <input type="number" required min={1} value={examFormData.correct_marks} onChange={e => setExamFormData({...examFormData, correct_marks: e.target.value})} className="w-full bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white" />
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Negative (-)</label>
                    <input type="number" required min={0} value={examFormData.negative_marks} onChange={e => setExamFormData({...examFormData, negative_marks: e.target.value})} className="w-full bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white" />
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Passing %</label>
                    <input type="number" required min={0} max={100} value={examFormData.passing_percentage} onChange={e => setExamFormData({...examFormData, passing_percentage: e.target.value})} className="w-full bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white" />
                  </div>
                </div>

                <div className="bg-blue-950/10 border border-blue-500/20 rounded-xl p-4 sm:col-span-2 space-y-3">
                  <div className="text-[10px] font-bold text-blue-400 uppercase tracking-wider">Visibility & Launch Window</div>
                  
                  <div className="flex gap-4">
                    <label className="flex items-center gap-2 text-xs font-bold text-white cursor-pointer">
                      <input type="radio" name="visibilityMode" checked={examVisibilityMode === 'lifetime'} onChange={() => setExamVisibilityMode('lifetime')} className="accent-cyan-500" />
                      Lifetime (Always Active)
                    </label>
                    <label className="flex items-center gap-2 text-xs font-bold text-white cursor-pointer">
                      <input type="radio" name="visibilityMode" checked={examVisibilityMode === 'scheduled'} onChange={() => setExamVisibilityMode('scheduled')} className="accent-cyan-500" />
                      Scheduled Window
                    </label>
                  </div>

                  {examVisibilityMode === 'scheduled' && (
                    <div className="grid grid-cols-2 gap-3 pt-2">
                      <div>
                        <label className="block text-[9px] font-bold text-slate-400 uppercase">Start Date & Time</label>
                        <input type="datetime-local" required={examVisibilityMode === 'scheduled'} value={examFormData.start_datetime} onChange={e => setExamFormData({...examFormData, start_datetime: e.target.value})} className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white" />
                      </div>
                      <div>
                        <label className="block text-[9px] font-bold text-slate-400 uppercase">End Date & Time</label>
                        <input type="datetime-local" required={examVisibilityMode === 'scheduled'} value={examFormData.end_datetime} onChange={e => setExamFormData({...examFormData, end_datetime: e.target.value})} className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white" />
                      </div>
                    </div>
                  )}
                </div>

                {/* AI Proctoring Switchboard */}
                <div className="bg-emerald-950/10 border border-emerald-500/20 rounded-xl p-4 sm:col-span-2 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-1.5">
                        <span>🛡️</span> AI Proctoring Switchboard
                      </div>
                      <p className="text-[9px] text-slate-400 mt-0.5">Toggle real-time AI security & proctoring subsystems for this examination.</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <label className="flex items-center justify-between p-2.5 rounded-xl bg-black/50 border border-white/10 cursor-pointer hover:border-cyan-400/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-all">
                      <div className="pr-2">
                        <span className="block text-[11px] font-bold text-white">Continuous AI Proctoring</span>
                        <span className="block text-[9px] text-slate-400">WebRTC Live Stream &amp; AI Detection</span>
                      </div>
                      <div className="relative inline-flex items-center shrink-0">
                        <input
                          type="checkbox"
                          checked={examFormData.enable_proctoring !== false}
                          onChange={e => setExamFormData({ ...examFormData, enable_proctoring: e.target.checked, enable_ai_proctoring: e.target.checked })}
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-[#090D16] border border-white/15 aegis-toggle-3d rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[3px] after:left-[3px] after:bg-gradient-to-b after:from-white after:to-slate-300 after:rounded-full after:h-[18px] after:w-[18px] after:transition-all after:shadow-[0_2px_6px_rgba(0,0,0,0.7)] peer-checked:bg-gradient-to-r peer-checked:from-cyan-500 peer-checked:to-emerald-500 peer-checked:border-emerald-300/60" />
                      </div>
                    </label>

                    <label className="flex items-center justify-between p-2.5 rounded-xl bg-black/50 border border-white/10 cursor-pointer hover:border-cyan-400/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-all">
                      <div className="pr-2">
                        <span className="block text-[11px] font-bold text-white">Face &amp; Vision Engine</span>
                        <span className="block text-[9px] text-slate-400">Head Pose &amp; Multi-person Alert</span>
                      </div>
                      <div className="relative inline-flex items-center shrink-0">
                        <input
                          type="checkbox"
                          checked={examFormData.enable_proctoring !== false && examFormData.enable_ai_proctoring !== false}
                          onChange={e => setExamFormData({
                            ...examFormData,
                            enable_proctoring: e.target.checked ? true : examFormData.enable_proctoring,
                            enable_ai_proctoring: e.target.checked
                          })}
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-[#090D16] border border-white/15 aegis-toggle-3d rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[3px] after:left-[3px] after:bg-gradient-to-b after:from-white after:to-slate-300 after:rounded-full after:h-[18px] after:w-[18px] after:transition-all after:shadow-[0_2px_6px_rgba(0,0,0,0.7)] peer-checked:bg-gradient-to-r peer-checked:from-cyan-500 peer-checked:to-emerald-500 peer-checked:border-emerald-300/60" />
                      </div>
                    </label>

                    <label className="flex items-center justify-between p-2.5 rounded-xl bg-black/50 border border-white/10 cursor-pointer hover:border-cyan-400/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-all sm:col-span-2">
                      <div className="pr-2">
                        <span className="block text-[11px] font-bold text-white">Strict Lock &amp; Tab Shield</span>
                        <span className="block text-[9px] text-slate-400">Enforce full-screen lockdown &amp; auto-violation tracking</span>
                      </div>
                      <div className="relative inline-flex items-center shrink-0">
                        <input
                          type="checkbox"
                          checked={examFormData.strict_mode !== false}
                          onChange={e => setExamFormData({ ...examFormData, strict_mode: e.target.checked })}
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-[#090D16] border border-white/15 aegis-toggle-3d rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[3px] after:left-[3px] after:bg-gradient-to-b after:from-white after:to-slate-300 after:rounded-full after:h-[18px] after:w-[18px] after:transition-all after:shadow-[0_2px_6px_rgba(0,0,0,0.7)] peer-checked:bg-gradient-to-r peer-checked:from-cyan-500 peer-checked:to-emerald-500 peer-checked:border-emerald-300/60" />
                      </div>
                    </label>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-white/5 flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowAddExamModal(false)}
                  className="flex-1 bg-white/5 hover:bg-white/10 text-slate-300 py-2 rounded-xl text-xs font-bold uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit" disabled={savingExam}
                  className="flex-1 bg-gradient-to-r from-purple-500 to-indigo-500 hover:from-purple-400 hover:to-indigo-400 text-white py-2 rounded-xl text-xs font-black uppercase transition-all cursor-pointer disabled:opacity-50"
                >
                  {savingExam ? 'Saving blueprint...' : '✓ Create & Add Questions ➔'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 3B. EDIT EXAM BLUEPRINT MODAL */}
      {showEditExamModal && editingExam && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-[9999] animate-fade-in">
          <div className="bg-[#090D16] border border-cyan-500/20 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl relative">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-cyan-500 to-blue-600" />
            <div className="p-6 border-b border-white/5 bg-black/20 flex justify-between items-center">
              <div className="flex items-center gap-2">
                <span className="text-cyan-400 text-base">✏️</span>
                <h3 className="font-bold text-sm uppercase tracking-wider text-white">Edit Examination Blueprint</h3>
              </div>
              <button 
                onClick={() => { setShowEditExamModal(false); setEditingExam(null); }}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleUpdateExam} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto custom-scrollbar">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Exam Title *</label>
                  <input
                    type="text" required
                    placeholder="e.g. JEE Advanced Mock Test 1"
                    value={editExamFormData.title}
                    onChange={e => setEditExamFormData({...editExamFormData, title: e.target.value})}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Description & Instructions</label>
                  <textarea
                    rows={2}
                    placeholder="Instructions shown to candidates..."
                    value={editExamFormData.description}
                    onChange={e => setEditExamFormData({...editExamFormData, description: e.target.value})}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Subject *</label>
                  <select
                    value={editExamFormData.subject}
                    onChange={e => setEditExamFormData({...editExamFormData, subject: e.target.value})}
                    className="w-full bg-[#090D16] border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    <option value="Physics">Physics</option>
                    <option value="Chemistry">Chemistry</option>
                    <option value="Mathematics">Mathematics</option>
                    <option value="Full Syllabus (PCM)">Full Syllabus (PCM)</option>
                    <option value="Biology">Biology</option>
                    <option value="General Aptitude">General Aptitude</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Duration (Minutes) *</label>
                  <input
                    type="number" required min={1} max={600}
                    value={editExamFormData.duration_minutes}
                    onChange={e => setEditExamFormData({...editExamFormData, duration_minutes: e.target.value})}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Total Marks</label>
                  <input
                    type="number" min={0}
                    value={editExamFormData.total_marks}
                    onChange={e => setEditExamFormData({...editExamFormData, total_marks: e.target.value})}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Marks per Question (Correct)</label>
                  <input
                    type="number" min={1}
                    value={editExamFormData.correct_marks}
                    onChange={e => setEditExamFormData({...editExamFormData, correct_marks: e.target.value})}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Negative Marks</label>
                  <input
                    type="number" min={0}
                    value={editExamFormData.negative_marks}
                    onChange={e => setEditExamFormData({...editExamFormData, negative_marks: e.target.value})}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Passing Percentage (%)</label>
                  <input
                    type="number" min={0} max={100}
                    value={editExamFormData.passing_percentage}
                    onChange={e => setEditExamFormData({...editExamFormData, passing_percentage: e.target.value})}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Start Date & Time</label>
                  <input
                    type="datetime-local"
                    value={editExamFormData.start_datetime}
                    onChange={e => setEditExamFormData({...editExamFormData, start_datetime: e.target.value})}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">End Date & Time</label>
                  <input
                    type="datetime-local"
                    value={editExamFormData.end_datetime}
                    onChange={e => setEditExamFormData({...editExamFormData, end_datetime: e.target.value})}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Visibility Status</label>
                  <select
                    value={editExamFormData.status}
                    onChange={e => setEditExamFormData({...editExamFormData, status: e.target.value})}
                    className="w-full bg-[#090D16] border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    <option value="draft">Draft (Hidden)</option>
                    <option value="published">Published (Live to Students)</option>
                  </select>
                </div>

                <div className="space-y-2.5 pt-3 border-t border-white/10">
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      id="edit_proctor_chk"
                      checked={editExamFormData.enable_proctoring !== false}
                      onChange={e => setEditExamFormData({
                        ...editExamFormData,
                        enable_proctoring: e.target.checked,
                        enable_ai_proctoring: e.target.checked
                      })}
                      className="rounded accent-cyan-500"
                    />
                    <span className="text-xs font-bold text-slate-200">
                      Enable Live Proctoring &amp; Face Verification (WebRTC / Camera)
                    </span>
                  </label>
                  <label className="flex items-center gap-2.5 cursor-pointer pl-5">
                    <input
                      type="checkbox"
                      checked={editExamFormData.enable_proctoring !== false && editExamFormData.enable_ai_proctoring !== false}
                      onChange={e => setEditExamFormData({
                        ...editExamFormData,
                        enable_proctoring: e.target.checked ? true : editExamFormData.enable_proctoring,
                        enable_ai_proctoring: e.target.checked
                      })}
                      className="rounded accent-emerald-500"
                    />
                    <span className="text-xs font-medium text-slate-300">
                      Enable AI Vision &amp; Acoustic Detection Engine
                    </span>
                  </label>
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editExamFormData.strict_mode !== false}
                      onChange={e => setEditExamFormData({ ...editExamFormData, strict_mode: e.target.checked })}
                      className="rounded accent-amber-500"
                    />
                    <span className="text-xs font-bold text-slate-200">
                      Strict Lock &amp; Tab Shield (Fullscreen Lockdown + UFM Alerts)
                    </span>
                  </label>
                </div>
              </div>

              <div className="pt-4 border-t border-white/5 flex gap-3">
                <button
                  type="button"
                  onClick={() => { setShowEditExamModal(false); setEditingExam(null); }}
                  className="flex-1 bg-white/5 hover:bg-white/10 text-slate-300 py-2.5 rounded-xl text-xs font-bold uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit" disabled={savingEditExam}
                  className="flex-1 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 py-2.5 rounded-xl text-xs font-black uppercase transition-all cursor-pointer disabled:opacity-50 shadow-[0_4px_12px_rgba(6,182,212,0.2)]"
                >
                  {savingEditExam ? 'Saving Updates...' : '✓ Save Exam Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 4. PERSONAL ASSIGN EXAM MODAL */}
      {showAssignExamModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-[9999] animate-fade-in">
          <div className="bg-[#090D16] border border-white/10 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl relative">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-purple-500 to-indigo-500" />
            <div className="p-6 border-b border-white/5 flex justify-between items-center bg-black/20">
              <h3 className="font-bold text-sm uppercase tracking-wider text-white">⚙️ Personal Exam Assignment</h3>
              <button 
                onClick={() => { setShowAssignExamModal(false); setAssignExamStudent(null); }}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>
            
            <div className="p-6 space-y-4">
              <div>
                <p className="text-xs text-slate-400">Assigning personally to: <span className="text-white font-extrabold">{assignExamStudent?.full_name}</span> ({assignExamStudent?.application_id})</p>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Select Exam *</label>
                <select
                  value={assignExamId}
                  onChange={(e) => setAssignExamId(e.target.value)}
                  className="w-full bg-[#090D16] border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500"
                >
                  <option value="">-- Choose Exam Blueprint --</option>
                  {exams.map(e => (
                    <option key={e.id} value={e.id}>{e.title} ({e.subject})</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-4 font-sans">
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Custom Start Window (Optional)</label>
                  <input
                    type="datetime-local"
                    value={assignExamCustomStart}
                    onChange={(e) => setAssignExamCustomStart(e.target.value)}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Custom End Window (Optional)</label>
                  <input
                    type="datetime-local"
                    value={assignExamCustomEnd}
                    onChange={(e) => setAssignExamCustomEnd(e.target.value)}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Assignment Note / Instructions</label>
                <textarea
                  value={assignExamNote}
                  onChange={(e) => setAssignExamNote(e.target.value)}
                  placeholder="e.g. Special accommodations allowed or reference number"
                  rows="3"
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500 resize-none font-sans"
                />
              </div>

              <div className="pt-4 border-t border-white/5 flex gap-3">
                <button
                  onClick={() => { setShowAssignExamModal(false); setAssignExamStudent(null); }}
                  className="flex-1 bg-white/5 hover:bg-white/10 text-slate-300 py-2 rounded-xl text-xs font-bold uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  onClick={handleAssignExam}
                  disabled={assigningExam}
                  className="flex-1 bg-gradient-to-r from-purple-500 to-indigo-500 hover:from-purple-400 hover:to-indigo-400 text-white py-2 rounded-xl text-xs font-black uppercase transition-all cursor-pointer disabled:opacity-50"
                >
                  {assigningExam ? 'Saving assignment...' : '✓ Assign Exam'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5. CREATE BATCH MODAL */}
      {showCreateBatchModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-[9999] animate-fade-in">
          <div className="bg-[#090D16] border border-white/10 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl relative">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-cyan-500 to-indigo-500" />
            <div className="p-6 border-b border-white/5 flex justify-between items-center bg-black/20">
              <h3 className="font-bold text-sm uppercase tracking-wider text-white flex items-center gap-2">
                <span>📚</span> Create Student Batch
              </h3>
              <button 
                onClick={() => setShowCreateBatchModal(false)}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>
            
            <form onSubmit={handleCreateBatch} className="p-6 space-y-4">
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Batch Title *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. JEE Target 2026 Rankers Batch"
                  value={newBatch.title}
                  onChange={(e) => setNewBatch({ ...newBatch, title: e.target.value })}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Target Class / Course Name *</label>
                  <input
                    type="text"
                    required
                    list="class-suggestions"
                    placeholder="Type or select class/course (Class 1 to 12, JEE, NEET...)"
                    value={newBatch.class_name}
                    onChange={(e) => setNewBatch({ ...newBatch, class_name: e.target.value })}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                  <datalist id="class-suggestions">
                    <option value="Class 1" />
                    <option value="Class 2" />
                    <option value="Class 3" />
                    <option value="Class 4" />
                    <option value="Class 5" />
                    <option value="Class 6" />
                    <option value="Class 7" />
                    <option value="Class 8" />
                    <option value="Class 9" />
                    <option value="Class 10" />
                    <option value="Class 11" />
                    <option value="Class 12" />
                    <option value="Class 11 JEE" />
                    <option value="Class 12 JEE" />
                    <option value="Class 11 NEET" />
                    <option value="Class 12 NEET" />
                    <option value="JEE Main & Advanced" />
                    <option value="NEET UG" />
                    <option value="JEE Dropper" />
                    <option value="NEET Dropper" />
                    <option value="Foundation Batch" />
                    <option value="Crash Course" />
                    <option value="UPSC Prep" />
                  </datalist>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Badge Tag</label>
                  <input
                    type="text"
                    placeholder="e.g. TARGET 2026"
                    value={newBatch.badge_text}
                    onChange={(e) => setNewBatch({ ...newBatch, badge_text: e.target.value })}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>
              </div>

              {/* Batch Banner / Picture Selection */}
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">Batch Banner Picture (Optional)</label>
                
                <div className="relative min-h-[140px] max-h-[240px] w-full bg-[#0E1015] rounded-xl overflow-hidden mb-2 border border-white/[0.1] flex items-center justify-center p-2">
                  {newBatch.thumbnail_url ? (
                    <img
                      src={newBatch.thumbnail_url}
                      alt="Batch Preview"
                      referrerPolicy="no-referrer"
                      className="relative z-10 max-w-full max-h-[220px] w-auto h-auto object-contain rounded-lg shadow-lg"
                      onError={(e) => { e.currentTarget.style.display = 'none'; }}
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center py-6 text-slate-500">
                      <BookOpen className="w-7 h-7 text-blue-400/70 mb-1.5" />
                      <span className="text-xs text-slate-400">Upload an image or paste a banner URL below</span>
                    </div>
                  )}
                </div>

                <div className="flex gap-2 mb-2">
                  <input
                    type="url"
                    placeholder="Paste Image URL or upload file..."
                    value={newBatch.thumbnail_url}
                    onChange={(e) => setNewBatch({ ...newBatch, thumbnail_url: e.target.value })}
                    className="flex-1 bg-[#0E1015] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-400"
                  />
                  <label className="bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 font-semibold px-3 py-2 rounded-xl text-xs cursor-pointer flex items-center shrink-0 border border-white/10 transition-colors">
                    <span>Upload</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files[0];
                        if (file) {
                          const reader = new FileReader();
                          reader.onloadend = async () => {
                            try {
                              toast.loading("Uploading banner to Cloudinary...", { id: 'banner-up' });
                              const res = await apiClient('/api/upload-batch-banner', {
                                method: 'POST',
                                body: JSON.stringify({ image: reader.result })
                              });
                              const json = await res.json();
                              if (res.ok && json.success) {
                                setNewBatch(prev => ({ ...prev, thumbnail_url: json.url }));
                                toast.success("Batch banner uploaded.", { id: 'banner-up' });
                              } else {
                                toast.error(json.error || "Upload failed.", { id: 'banner-up' });
                              }
                            } catch (err) {
                              toast.error("Upload error: " + err.message, { id: 'banner-up' });
                            }
                          };
                          reader.readAsDataURL(file);
                        }
                      }}
                    />
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Access Policy *</label>
                  <select
                    value={newBatch.access_policy || 'passcode'}
                    onChange={(e) => setNewBatch({ ...newBatch, access_policy: e.target.value })}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    <option value="passcode">🔑 Passcode Verified (Free / Manual)</option>
                    <option value="paid">💳 Paid Automated Checkout</option>
                    <option value="free">🌐 Open Access (Free)</option>
                    <option value="invite_only">🛡️ Admin Invite Only</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Batch Visibility *</label>
                  <select
                    value={newBatch.visibility || 'public'}
                    onChange={(e) => setNewBatch({ ...newBatch, visibility: e.target.value })}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    <option value="public">🌐 Public Batch (Shown to All)</option>
                    <option value="private">🔒 Private Batch (Join Code Only)</option>
                  </select>
                </div>
              </div>

              {newBatch.access_policy === 'paid' ? (
                <div className="grid grid-cols-4 gap-2.5 bg-cyan-500/5 border border-cyan-500/20 rounded-xl p-3">
                  <div>
                    <label className="block text-[9px] font-bold text-cyan-300 uppercase mb-1">Fee ({newBatch.currency}) *</label>
                    <input
                      type="number"
                      min="1"
                      step="0.01"
                      required
                      placeholder="999"
                      value={newBatch.price_rupees}
                      onChange={(e) => setNewBatch({ ...newBatch, price_rupees: e.target.value })}
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Currency</label>
                    <select
                      value={newBatch.currency}
                      onChange={(e) => setNewBatch({ ...newBatch, currency: e.target.value })}
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white"
                    >
                      <option value="INR">INR (₹)</option>
                      <option value="USD">USD ($)</option>
                      <option value="EUR">EUR (€)</option>
                      <option value="GBP">GBP (£)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Tax %</label>
                    <input
                      type="number"
                      min="0"
                      max="50"
                      step="0.5"
                      value={newBatch.tax_percent}
                      onChange={(e) => setNewBatch({ ...newBatch, tax_percent: e.target.value })}
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Days Valid</label>
                    <input
                      type="number"
                      min="1"
                      placeholder="365"
                      value={newBatch.access_duration_days}
                      onChange={(e) => setNewBatch({ ...newBatch, access_duration_days: e.target.value })}
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Custom Join Code (Optional)</label>
                  <input
                    type="text"
                    placeholder="Leave blank to auto-generate"
                    value={newBatch.join_code}
                    onChange={(e) => setNewBatch({ ...newBatch, join_code: e.target.value.toUpperCase() })}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-cyan-300 focus:outline-none focus:border-cyan-500"
                  />
                </div>
              )}

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Batch Description</label>
                <textarea
                  value={newBatch.description}
                  onChange={(e) => setNewBatch({ ...newBatch, description: e.target.value })}
                  placeholder="Detailed description of syllabus, scheduled tests, and study material"
                  rows="3"
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500 resize-none font-sans"
                />
              </div>

              <div className="pt-4 border-t border-white/5 flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowCreateBatchModal(false)}
                  className="flex-1 bg-white/5 hover:bg-white/10 text-slate-300 py-2 rounded-xl text-xs font-bold uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingBatch}
                  className="flex-1 bg-gradient-to-r from-cyan-500 to-indigo-500 hover:from-cyan-400 hover:to-indigo-400 text-slate-950 font-black py-2 rounded-xl text-xs uppercase transition-all cursor-pointer disabled:opacity-50"
                >
                  {creatingBatch ? 'Creating...' : 'Create Batch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 6. ASSIGN EXAM TO BATCH MODAL */}
      {showAssignExamBatchModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-[9999] animate-fade-in">
          <div className="bg-[#090D16] border border-white/10 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl relative">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-indigo-500 to-purple-500" />
            <div className="p-6 border-b border-white/5 flex justify-between items-center bg-black/20">
              <h3 className="font-bold text-sm uppercase tracking-wider text-white flex items-center gap-2">
                <span>🔗</span> Assign Created Exam to Batch
              </h3>
              <button 
                onClick={() => { setShowAssignExamBatchModal(false); setSelectedBatchForExam(null); }}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>
            
            <form onSubmit={handleAssignExamToBatch} className="p-6 space-y-4">
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Target Batch *</label>
                <select
                  value={selectedBatchForExam ? selectedBatchForExam.id : ''}
                  onChange={(e) => {
                    const b = batches.find(x => x.id === e.target.value);
                    setSelectedBatchForExam(b || null);
                  }}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                  required
                >
                  <option value="">-- Choose Batch --</option>
                  {batches.map(b => (
                    <option key={b.id} value={b.id}>{b.title} ({b.class_name}) - Code: {b.join_code}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Target Audience *</label>
                <select
                  value={selectedStudentForExamToAssign}
                  onChange={(e) => setSelectedStudentForExamToAssign(e.target.value)}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                >
                  <option value="">👥 All Students in Batch</option>
                  {students.map(s => (
                    <option key={s.id} value={s.id}>👤 {s.full_name} ({s.email})</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Select Exam Blueprint *</label>
                <select
                  value={selectedExamIdToAssign}
                  onChange={(e) => setSelectedExamIdToAssign(e.target.value)}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                  required
                >
                  <option value="">-- Select Exam from Library --</option>
                  {exams.map(e => (
                    <option key={e.id} value={e.id}>{e.title} ({e.subject || 'General'})</option>
                  ))}
                </select>
              </div>

              <div className="pt-4 border-t border-white/5 flex gap-3">
                <button
                  type="button"
                  onClick={() => { setShowAssignExamBatchModal(false); setSelectedBatchForExam(null); }}
                  className="flex-1 bg-white/5 hover:bg-white/10 text-slate-300 py-2 rounded-xl text-xs font-bold uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={assigningExamToBatch}
                  className="flex-1 bg-gradient-to-r from-indigo-500 to-purple-500 hover:from-indigo-400 hover:to-purple-400 text-white font-black py-2 rounded-xl text-xs uppercase transition-all cursor-pointer disabled:opacity-50"
                >
                  {assigningExamToBatch ? 'Assigning...' : 'Assign to Batch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 7. BATCH ANNOUNCEMENT MODAL */}
      {showBatchAnnouncementModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-[9999] animate-fade-in">
          <div className="bg-[#090D16] border border-white/10 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl relative">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-amber-500 to-orange-500" />
            <div className="p-6 border-b border-white/5 flex justify-between items-center bg-black/20">
              <h3 className="font-bold text-sm uppercase tracking-wider text-white flex items-center gap-2">
                <span>📢</span> Post Batch Announcement
              </h3>
              <button 
                onClick={() => { setShowBatchAnnouncementModal(false); setSelectedBatchForAnnouncement(null); }}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>
            
            <form onSubmit={handleCreateBatchAnnouncement} className="p-6 space-y-4">
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Target Batch *</label>
                <select
                  value={selectedBatchForAnnouncement ? selectedBatchForAnnouncement.id : ''}
                  onChange={(e) => {
                    const b = batches.find(x => x.id === e.target.value);
                    setSelectedBatchForAnnouncement(b || null);
                  }}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500"
                  required
                >
                  <option value="">-- Choose Batch --</option>
                  {batches.map(b => (
                    <option key={b.id} value={b.id}>{b.title} ({b.class_name})</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Announcement Title *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Schedule Update for Physics Mock Test #3"
                  value={batchAnnouncementForm.title}
                  onChange={(e) => setBatchAnnouncementForm({ ...batchAnnouncementForm, title: e.target.value })}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Announcement Content *</label>
                <textarea
                  required
                  rows="4"
                  placeholder="Type official notification message for enrolled students..."
                  value={batchAnnouncementForm.content}
                  onChange={(e) => setBatchAnnouncementForm({ ...batchAnnouncementForm, content: e.target.value })}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500 resize-none font-sans"
                />
              </div>

              <div className="pt-4 border-t border-white/5 flex gap-3">
                <button
                  type="button"
                  onClick={() => { setShowBatchAnnouncementModal(false); setSelectedBatchForAnnouncement(null); }}
                  className="flex-1 bg-white/5 hover:bg-white/10 text-slate-300 py-2 rounded-xl text-xs font-bold uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={postingBatchAnnouncement}
                  className="flex-1 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-black py-2 rounded-xl text-xs uppercase transition-all cursor-pointer disabled:opacity-50"
                >
                  {postingBatchAnnouncement ? 'Publishing...' : '📢 Publish'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 8. BATCH STUDY MATERIAL MODAL */}
      {showBatchMaterialModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-[9999] animate-fade-in">
          <div className="bg-[#090D16] border border-white/10 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl relative">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-emerald-500 to-teal-500" />
            <div className="p-6 border-b border-white/5 flex justify-between items-center bg-black/20">
              <h3 className="font-bold text-sm uppercase tracking-wider text-white flex items-center gap-2">
                <span>📁</span> Upload Batch Study Material
              </h3>
              <button 
                onClick={() => { setShowBatchMaterialModal(false); setSelectedBatchForMaterial(null); }}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>
            
            <form onSubmit={handleUploadBatchMaterial} className="p-6 space-y-4">
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Target Batch *</label>
                <select
                  value={selectedBatchForMaterial ? selectedBatchForMaterial.id : ''}
                  onChange={(e) => {
                    const b = batches.find(x => x.id === e.target.value);
                    setSelectedBatchForMaterial(b || null);
                  }}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  required
                >
                  <option value="">-- Choose Batch --</option>
                  {batches.map(b => (
                    <option key={b.id} value={b.id}>{b.title} ({b.class_name})</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Material Title *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Rotational Mechanics Complete Formula Sheet PDF"
                  value={batchMaterialForm.title}
                  onChange={(e) => setBatchMaterialForm({ ...batchMaterialForm, title: e.target.value })}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Subject Category</label>
                  <select
                    value={batchMaterialForm.subject_category}
                    onChange={(e) => setBatchMaterialForm({ ...batchMaterialForm, subject_category: e.target.value })}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="Physics">Physics</option>
                    <option value="Chemistry">Chemistry</option>
                    <option value="Mathematics">Mathematics</option>
                    <option value="General">General</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">File Type</label>
                  <select
                    value={batchMaterialForm.file_type}
                    onChange={(e) => setBatchMaterialForm({ ...batchMaterialForm, file_type: e.target.value })}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="PDF">PDF</option>
                    <option value="DOCX">DOCX</option>
                    <option value="ZIP">ZIP</option>
                    <option value="LINK">External Link</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">File URL / Download Link *</label>
                <input
                  type="url"
                  required
                  placeholder="https://drive.google.com/file/... or Cloudinary URL"
                  value={batchMaterialForm.file_url}
                  onChange={(e) => setBatchMaterialForm({ ...batchMaterialForm, file_url: e.target.value })}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="pt-4 border-t border-white/5 flex gap-3">
                <button
                  type="button"
                  onClick={() => { setShowBatchMaterialModal(false); setSelectedBatchForMaterial(null); }}
                  className="flex-1 bg-white/5 hover:bg-white/10 text-slate-300 py-2 rounded-xl text-xs font-bold uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploadingBatchMaterial}
                  className="flex-1 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black py-2 rounded-xl text-xs uppercase transition-all cursor-pointer disabled:opacity-50"
                >
                  {uploadingBatchMaterial ? 'Uploading...' : '📁 Upload Notes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 9. EDIT BATCH MODAL */}
      {showEditBatchModal && editingBatch && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-[9999] animate-fade-in">
          <div className="bg-[#090D16] border border-white/10 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl relative max-h-[90vh] flex flex-col">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-cyan-500 to-indigo-500" />
            <div className="p-6 border-b border-white/5 flex justify-between items-center bg-black/20">
              <h3 className="font-bold text-sm uppercase tracking-wider text-white flex items-center gap-2">
                <span>✏️</span> Edit Batch Details: {editingBatch.title}
              </h3>
              <button 
                onClick={() => { setShowEditBatchModal(false); setEditingBatch(null); }}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>
            
            <form onSubmit={handleEditBatch} className="p-6 space-y-4 overflow-y-auto flex-1">
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Batch Title *</label>
                <input
                  type="text"
                  required
                  value={editingBatch.title}
                  onChange={(e) => setEditingBatch({ ...editingBatch, title: e.target.value })}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Target Class / Course *</label>
                  <input
                    type="text"
                    required
                    value={editingBatch.class_name}
                    onChange={(e) => setEditingBatch({ ...editingBatch, class_name: e.target.value })}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Batch Visibility *</label>
                  <select
                    value={editingBatch.visibility || 'public'}
                    onChange={(e) => setEditingBatch({ ...editingBatch, visibility: e.target.value })}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    <option value="public">🌐 Public (Shown to All Students)</option>
                    <option value="private">🔒 Private (Join Code / Admin Only)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Access Policy *</label>
                  <select
                    value={editingBatch.access_policy || 'passcode'}
                    onChange={(e) => setEditingBatch({ ...editingBatch, access_policy: e.target.value })}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    <option value="passcode">🔑 Passcode Verified</option>
                    <option value="paid">💳 Paid Automated Checkout</option>
                    <option value="free">🌐 Open Access (Free)</option>
                    <option value="invite_only">🛡️ Admin Invite Only</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Badge Highlight</label>
                  <input
                    type="text"
                    value={editingBatch.badge_text}
                    onChange={(e) => setEditingBatch({ ...editingBatch, badge_text: e.target.value })}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>
              </div>

              {editingBatch.access_policy === 'paid' ? (
                <div className="grid grid-cols-4 gap-2.5 bg-cyan-500/5 border border-cyan-500/20 rounded-xl p-3">
                  <div>
                    <label className="block text-[9px] font-bold text-cyan-300 uppercase mb-1">Fee ({editingBatch.currency || 'INR'})</label>
                    <input
                      type="number"
                      min="1"
                      step="0.01"
                      required
                      value={editingBatch.price_rupees ?? ''}
                      onChange={(e) => setEditingBatch({ ...editingBatch, price_rupees: e.target.value })}
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Currency</label>
                    <select
                      value={editingBatch.currency || 'INR'}
                      onChange={(e) => setEditingBatch({ ...editingBatch, currency: e.target.value })}
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white"
                    >
                      <option value="INR">INR (₹)</option>
                      <option value="USD">USD ($)</option>
                      <option value="EUR">EUR (€)</option>
                      <option value="GBP">GBP (£)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Tax %</label>
                    <input
                      type="number"
                      min="0"
                      max="50"
                      step="0.5"
                      value={editingBatch.tax_percent ?? 0}
                      onChange={(e) => setEditingBatch({ ...editingBatch, tax_percent: e.target.value })}
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Days Valid</label>
                    <input
                      type="number"
                      min="1"
                      placeholder="∞"
                      value={editingBatch.access_duration_days ?? ''}
                      onChange={(e) => setEditingBatch({ ...editingBatch, access_duration_days: e.target.value })}
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Student Join Code</label>
                  <input
                    type="text"
                    value={editingBatch.join_code || ''}
                    onChange={(e) => setEditingBatch({ ...editingBatch, join_code: e.target.value.toUpperCase() })}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-cyan-300 font-mono font-bold focus:outline-none focus:border-cyan-500 uppercase"
                  />
                </div>
              )}

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Batch Banner Image URL</label>
                <input
                  type="url"
                  value={editingBatch.thumbnail_url}
                  onChange={(e) => setEditingBatch({ ...editingBatch, thumbnail_url: e.target.value })}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Description</label>
                <textarea
                  rows="3"
                  value={editingBatch.description}
                  onChange={(e) => setEditingBatch({ ...editingBatch, description: e.target.value })}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500 resize-none font-sans"
                />
              </div>

              <div className="pt-4 border-t border-white/5 flex gap-3">
                <button
                  type="button"
                  onClick={() => { setShowEditBatchModal(false); setEditingBatch(null); }}
                  className="flex-1 bg-white/5 hover:bg-white/10 text-slate-300 py-2 rounded-xl text-xs font-bold uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={updatingBatch}
                  className="flex-1 bg-gradient-to-r from-cyan-500 to-blue-500 hover:from-cyan-400 hover:to-blue-400 text-slate-950 font-black py-2 rounded-xl text-xs uppercase transition-all cursor-pointer disabled:opacity-50"
                >
                  {updatingBatch ? 'Saving...' : '💾 Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 10. BATCH EMAIL INVITE BROADCAST MODAL */}
      {showBatchEmailInviteModal && selectedBatchForEmail && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-[9999] animate-fade-in">
          <div className="bg-[#090D16] border border-white/10 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl relative max-h-[90vh] flex flex-col">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-purple-500 to-pink-500" />
            <div className="p-6 border-b border-white/5 flex justify-between items-center bg-black/20">
              <h3 className="font-bold text-sm uppercase tracking-wider text-white flex items-center gap-2">
                <span>✉️</span> Broadcast Custom Email Invite: {selectedBatchForEmail.title}
              </h3>
              <button 
                onClick={() => { setShowBatchEmailInviteModal(false); setSelectedBatchForEmail(null); }}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>
            
            <form onSubmit={handleSendBatchEmailInvite} className="p-6 space-y-4 overflow-y-auto flex-1">
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Recipients Selection *</label>
                <select
                  value={batchEmailTarget}
                  onChange={(e) => setBatchEmailTarget(e.target.value)}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500"
                >
                  <option value="all">📧 All Registered Students on HRTA Portal</option>
                  <option value="custom">✏️ Specific Student Email Addresses</option>
                </select>
              </div>

              {batchEmailTarget === 'custom' && (
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Student Emails (comma-separated)</label>
                  <textarea
                    rows="2"
                    placeholder="student1@gmail.com, student2@gmail.com..."
                    value={batchEmailRecipients}
                    onChange={(e) => setBatchEmailRecipients(e.target.value)}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500 resize-none font-mono"
                    required
                  />
                </div>
              )}

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Personalized Superadmin Message (Optional)</label>
                <textarea
                  rows="3"
                  placeholder="e.g. Dear Student, you are selected for this special JEE Advanced rank booster batch. Join before Monday!"
                  value={batchEmailCustomMsg}
                  onChange={(e) => setBatchEmailCustomMsg(e.target.value)}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500 resize-none font-sans"
                />
              </div>

              {/* Email Card Template Preview Box */}
              <div className="p-3 bg-purple-950/20 border border-purple-500/30 rounded-xl text-[10px] text-purple-200 space-y-1">
                <span className="font-bold text-purple-400 block uppercase tracking-wider">✨ Email Preview Card Highlights:</span>
                <div>• Header: HRTA HRTA AEGIS Official Banner</div>
                <div>• High-Definition Batch Banner Picture</div>
                <div>• Join Code Highlight Box: <span className="font-mono text-cyan-300 font-bold">{selectedBatchForEmail.join_code}</span></div>
                <div>• One-Click Action Button ("🚀 Join Batch on HRTA Portal")</div>
              </div>

              <div className="pt-4 border-t border-white/5 flex gap-3">
                <button
                  type="button"
                  onClick={() => { setShowBatchEmailInviteModal(false); setSelectedBatchForEmail(null); }}
                  className="flex-1 bg-white/5 hover:bg-white/10 text-slate-300 py-2 rounded-xl text-xs font-bold uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={sendingBatchEmail}
                  className="flex-1 bg-gradient-to-r from-purple-500 to-pink-500 hover:from-purple-400 hover:to-pink-400 text-white font-black py-2 rounded-xl text-xs uppercase transition-all cursor-pointer disabled:opacity-50 shadow-lg"
                >
                  {sendingBatchEmail ? 'Sending Emails...' : '✉️ Send Professional Email Invites'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* 9. PROCTORING TELEMETRY AUDIT REPORT MODAL */}
      {proctoringReportModal && (
        <div className="fixed inset-0 bg-black/85 backdrop-blur-md flex items-center justify-center p-4 z-[10000] animate-fade-in font-sans text-slate-100">
          <div className="bg-[#090D16] border border-cyan-500/30 rounded-2xl w-full max-w-4xl max-h-[90vh] overflow-hidden shadow-[0_0_60px_rgba(6,182,212,0.2)] flex flex-col">
            {/* Header */}
            <div className="bg-gradient-to-r from-cyan-950/60 via-slate-900 to-indigo-950/60 px-6 py-4 border-b border-white/10 flex justify-between items-center">
              <div>
                <h3 className="font-extrabold text-sm uppercase tracking-wider text-white flex items-center gap-2">
                  <span>🛡️ Post-Exam Proctoring & Security Audit Report</span>
                  <span className="text-[10px] font-mono text-cyan-400 px-2 py-0.5 bg-cyan-500/10 border border-cyan-500/20 rounded">
                    {proctoringReportModal.exam?.title}
                  </span>
                </h3>
                <p className="text-[10px] text-slate-400 mt-0.5">
                  Candidate: <strong className="text-white">{proctoringReportModal.student?.name}</strong> ({proctoringReportModal.student?.applicationId})
                </p>
              </div>
              <button
                onClick={() => setProctoringReportModal(null)}
                className="text-slate-400 hover:text-white text-sm font-bold p-1 cursor-pointer bg-white/5 hover:bg-white/10 px-3 py-1 rounded-lg"
              >
                ✕ Close
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-6 flex-1 text-xs">
              {/* Summary Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-[#090D16]/60 border border-white/10 rounded-xl p-4 flex flex-col justify-between">
                  <span className="text-[10px] uppercase font-bold text-slate-400">Total Telemetry Events</span>
                  <span className="text-2xl font-black text-white mt-2">{proctoringReportModal.proctoringSummary?.totalEvents || 0}</span>
                  <span className="text-[10px] text-slate-500 mt-1">Full chronological trace</span>
                </div>
                <div className="bg-[#090D16]/60 border border-white/10 rounded-xl p-4 flex flex-col justify-between">
                  <span className="text-[10px] uppercase font-bold text-slate-400">Calculated Proctoring Risk</span>
                  <div className="flex items-baseline gap-2 mt-2">
                    <span className="text-2xl font-black text-cyan-400">{proctoringReportModal.proctoringSummary?.overallRisk || 0}</span>
                    <span className="text-xs text-slate-500 font-bold">/ 100</span>
                  </div>
                  <span className={`text-[10px] font-bold uppercase mt-1 ${
                    proctoringReportModal.proctoringSummary?.riskLevel === 'CRITICAL' || proctoringReportModal.proctoringSummary?.riskLevel === 'HIGH' ? 'text-red-400' : 'text-emerald-400'
                  }`}>
                    Risk Tier: {proctoringReportModal.proctoringSummary?.riskLevel || 'LOW'}
                  </span>
                </div>
                <div className="bg-[#090D16]/60 border border-white/10 rounded-xl p-4 flex flex-col justify-between">
                  <span className="text-[10px] uppercase font-bold text-slate-400">Audit Status</span>
                  <span className={`text-base font-black uppercase mt-2 ${
                    proctoringReportModal.proctoringSummary?.status === 'REVIEW_REQUIRED' ? 'text-amber-400' : 'text-emerald-400'
                  }`}>
                    {proctoringReportModal.proctoringSummary?.status || 'VERIFIED_NORMAL'}
                  </span>
                  <span className="text-[10px] text-slate-500 mt-1">Autonomous Sensor Analysis</span>
                </div>
              </div>

              {/* AI Analytical Summary Box */}
              <div className="bg-gradient-to-r from-cyan-950/20 to-indigo-950/20 border border-cyan-500/30 rounded-xl p-4 space-y-2">
                <span className="text-[10px] font-black uppercase tracking-wider text-cyan-400 flex items-center gap-1.5">
                  ✨ AI Proctoring Analytical Summary
                </span>
                <p className="text-slate-300 leading-relaxed text-xs">
                  {proctoringReportModal.aiAnalysis?.summaryText}
                </p>
              </div>

              {/* Category Breakdown Matrix */}
              <div className="space-y-3">
                <h4 className="font-bold text-xs uppercase tracking-wider text-slate-400">Violation & Telemetry Breakdown</h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px]">
                  <div className="bg-[#090D16]/40 border border-white/5 p-2.5 rounded-lg flex justify-between">
                    <span className="text-slate-400">Multiple Persons:</span>
                    <strong className="text-white">{proctoringReportModal.proctoringSummary?.categories?.multipleFaceEvents || 0}</strong>
                  </div>
                  <div className="bg-[#090D16]/40 border border-white/5 p-2.5 rounded-lg flex justify-between">
                    <span className="text-slate-400">Prohibited Device:</span>
                    <strong className="text-white">{proctoringReportModal.proctoringSummary?.categories?.phoneEvents || 0}</strong>
                  </div>
                  <div className="bg-[#090D16]/40 border border-white/5 p-2.5 rounded-lg flex justify-between">
                    <span className="text-slate-400">Face Visibility Lost:</span>
                    <strong className="text-white">{proctoringReportModal.proctoringSummary?.categories?.faceEvents || 0}</strong>
                  </div>
                  <div className="bg-[#090D16]/40 border border-white/5 p-2.5 rounded-lg flex justify-between">
                    <span className="text-slate-400">Fullscreen Exits:</span>
                    <strong className="text-white">{proctoringReportModal.proctoringSummary?.categories?.fullscreenEvents || 0}</strong>
                  </div>
                  <div className="bg-[#090D16]/40 border border-white/5 p-2.5 rounded-lg flex justify-between">
                    <span className="text-slate-400">Tab Switching:</span>
                    <strong className="text-white">{proctoringReportModal.proctoringSummary?.categories?.focusEvents || 0}</strong>
                  </div>
                  <div className="bg-[#090D16]/40 border border-white/5 p-2.5 rounded-lg flex justify-between">
                    <span className="text-slate-400">Screen Share Interrupts:</span>
                    <strong className="text-white">{proctoringReportModal.proctoringSummary?.categories?.screenEvents || 0}</strong>
                  </div>
                  <div className="bg-[#090D16]/40 border border-white/5 p-2.5 rounded-lg flex justify-between">
                    <span className="text-slate-400">Gaze/Head Movement:</span>
                    <strong className="text-white">{proctoringReportModal.proctoringSummary?.categories?.movementEvents || 0}</strong>
                  </div>
                  <div className="bg-[#090D16]/40 border border-white/5 p-2.5 rounded-lg flex justify-between">
                    <span className="text-slate-400">Network Drops:</span>
                    <strong className="text-white">{proctoringReportModal.proctoringSummary?.categories?.networkEvents || 0}</strong>
                  </div>
                </div>
              </div>

              {/* Chronological Event Timeline */}
              <div className="space-y-3">
                <h4 className="font-bold text-xs uppercase tracking-wider text-slate-400">Detailed Telemetry Event Timeline</h4>
                {(!proctoringReportModal.timeline || proctoringReportModal.timeline.length === 0) ? (
                  <div className="py-8 text-center text-slate-500 font-mono text-xs italic bg-[#090D16]/20 rounded-xl border border-white/5">
                    No anomalous events recorded for this examination session.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {proctoringReportModal.timeline.map((evt) => (
                      <div
                        key={evt.id}
                        className={`p-3 rounded-xl border flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 transition-colors ${
                          evt.severity === 'CRITICAL'
                            ? 'bg-red-950/20 border-red-500/30 text-red-200'
                            : evt.severity === 'HIGH'
                            ? 'bg-amber-950/20 border-amber-500/30 text-amber-200'
                            : 'bg-[#090D16]/40 border-white/5 text-slate-300'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-[10px] px-2 py-0.5 rounded bg-black/40 border border-white/10 uppercase">
                              {evt.event_type}
                            </span>
                            <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded ${
                              evt.severity === 'CRITICAL' ? 'bg-red-500/20 text-red-400' : evt.severity === 'HIGH' ? 'bg-amber-500/20 text-amber-400' : 'bg-slate-800 text-slate-400'
                            }`}>
                              {evt.severity}
                            </span>
                            <span className="text-[10px] text-slate-500 font-mono">
                              Confidence: {evt.confidence}%
                            </span>
                          </div>
                          <p className="text-[10px] text-slate-400 font-mono">
                            Time: {new Date(evt.timestamp).toLocaleTimeString()} • Detector: {evt.detector} • Risk Contribution: +{evt.risk_contribution} pts
                          </p>
                        </div>

                        {/* Event Review Status Actions */}
                        <div className="flex items-center gap-2 self-end sm:self-center">
                          {evt.review_status === 'cleared' ? (
                            <span className="text-emerald-400 font-bold text-[10px]">✓ Cleared</span>
                          ) : evt.review_status === 'flagged' ? (
                            <span className="text-red-400 font-bold text-[10px]">⚠️ Flagged</span>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => handleEventReview(evt.id, 'cleared')}
                                className="px-2.5 py-1 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 rounded-lg text-[10px] font-bold uppercase transition-colors cursor-pointer"
                              >
                                Clear
                              </button>
                              <button
                                type="button"
                                onClick={() => handleEventReview(evt.id, 'flagged')}
                                className="px-2.5 py-1 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 rounded-lg text-[10px] font-bold uppercase transition-colors cursor-pointer"
                              >
                                Flag
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================
          CANDIDATE DOSSIER MODAL (APPLICATION INSPECTOR)
          ======================================================== */}
      {selectedAppForDossier && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-[9999] animate-fade-in font-sans">
          <div className="bg-[#090D16] border border-white/10 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl relative">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-purple-500 via-pink-500 to-cyan-500" />
            
            {/* Modal Header */}
            <div className="p-6 border-b border-white/5 flex justify-between items-center bg-black/30 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-lg">
                  📋
                </div>
                <div>
                  <h3 className="font-black text-base text-white uppercase tracking-wider">
                    Candidate Application Dossier
                  </h3>
                  <p className="text-xs text-purple-400 font-mono mt-0.5">
                    ID: {selectedAppForDossier.application_no || selectedAppForDossier.id}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-full border ${
                  selectedAppForDossier.status === 'PENDING' ? 'bg-purple-500/10 text-purple-400 border-purple-500/30 animate-pulse' :
                  selectedAppForDossier.status === 'APPROVED' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30' :
                  'bg-red-500/10 text-red-400 border-red-500/30'
                }`}>
                  {selectedAppForDossier.status}
                </span>
                <button
                  onClick={() => setSelectedAppForDossier(null)}
                  className="w-8 h-8 rounded-lg bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer text-sm"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-6 custom-scrollbar text-xs">
              {/* Primary Details Grid */}
              <div>
                <h4 className="text-[10px] font-black text-cyan-400 uppercase tracking-widest mb-3">1. Personal & Demographic Details</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-black/40 p-4 rounded-xl border border-white/5">
                  <div>
                    <span className="text-slate-500 block text-[10px] uppercase">Candidate Name</span>
                    <span className="text-white font-bold text-sm">{selectedAppForDossier.candidate_name || selectedAppForDossier.full_name || 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px] uppercase">Date of Birth</span>
                    <span className="text-white font-mono">{selectedAppForDossier.date_of_birth || 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px] uppercase">Gender</span>
                    <span className="text-white">{selectedAppForDossier.gender || 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px] uppercase">Category</span>
                    <span className="text-cyan-400 font-bold">{selectedAppForDossier.category || 'General'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px] uppercase">Father's / Guardian Name</span>
                    <span className="text-slate-200">{selectedAppForDossier.father_name || 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px] uppercase">Mother's Name</span>
                    <span className="text-slate-200">{selectedAppForDossier.mother_name || 'N/A'}</span>
                  </div>
                </div>
              </div>

              {/* Contact & Verification Grid */}
              <div>
                <h4 className="text-[10px] font-black text-cyan-400 uppercase tracking-widest mb-3">2. Contact & Identity Verification</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-black/40 p-4 rounded-xl border border-white/5">
                  <div>
                    <span className="text-slate-500 block text-[10px] uppercase">Email Address</span>
                    <span className="text-purple-300 font-mono font-semibold">{selectedAppForDossier.email}</span>
                    <span className="inline-block mt-1 text-[9px] text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                      {selectedAppForDossier.email_verified || selectedAppForDossier.otp_verified ? '✓ OTP Verified' : '⚠️ OTP Not Verified'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px] uppercase">Mobile Number</span>
                    <span className="text-slate-200 font-mono">{selectedAppForDossier.mobile_number || selectedAppForDossier.phone || 'N/A'}</span>
                  </div>
                  <div className="sm:col-span-2">
                    <span className="text-slate-500 block text-[10px] uppercase">Residential Address</span>
                    <span className="text-slate-200">{selectedAppForDossier.address || 'N/A'}</span>
                    <p className="text-[11px] text-slate-400 mt-1">
                      {selectedAppForDossier.city ? `${selectedAppForDossier.city}, ` : ''}
                      {selectedAppForDossier.state ? `${selectedAppForDossier.state} ` : ''}
                      {selectedAppForDossier.pincode ? `(${selectedAppForDossier.pincode})` : ''}
                    </p>
                  </div>
                </div>
              </div>

              {/* Academic & Examination Target */}
              <div>
                <h4 className="text-[10px] font-black text-cyan-400 uppercase tracking-widest mb-3">3. Academic & Examination Details</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-black/40 p-4 rounded-xl border border-white/5">
                  <div>
                    <span className="text-slate-500 block text-[10px] uppercase">School / Institution</span>
                    <span className="text-white font-medium">{selectedAppForDossier.school_name || selectedAppForDossier.institution || 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px] uppercase">Class / Stream</span>
                    <span className="text-slate-200">{selectedAppForDossier.class_level || selectedAppForDossier.stream || 'N/A'}</span>
                  </div>
                  <div className="sm:col-span-2">
                    <span className="text-slate-500 block text-[10px] uppercase">Target Examination</span>
                    <span className="text-indigo-400 font-bold text-sm">{selectedAppForDossier.exam_name || 'Central Evaluation Examination'}</span>
                  </div>
                </div>
              </div>

              {/* Submission Metadata */}
              <div className="bg-white/[0.02] border border-white/5 p-3 rounded-xl flex flex-wrap justify-between items-center text-[10px] text-slate-500 font-mono">
                <span>Submitted: {new Date(selectedAppForDossier.created_at).toLocaleString('en-GB')}</span>
                {selectedAppForDossier.reviewed_at && (
                  <span>Reviewed: {new Date(selectedAppForDossier.reviewed_at).toLocaleString('en-GB')}</span>
                )}
                {selectedAppForDossier.admin_notes && (
                  <div className="w-full mt-2 pt-2 border-t border-white/5 text-amber-300">
                    Notes: {selectedAppForDossier.admin_notes}
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer Actions */}
            <div className="p-4 border-t border-white/5 bg-black/40 flex justify-between items-center shrink-0">
              <button
                onClick={() => setSelectedAppForDossier(null)}
                className="px-4 py-2 bg-white/5 hover:bg-white/10 text-slate-300 font-bold uppercase rounded-xl text-xs transition-colors cursor-pointer"
              >
                Close Dossier
              </button>

              {selectedAppForDossier.status === 'PENDING' && (
                <div className="flex gap-2">
                  <button
                    onClick={() => {
                      const app = selectedAppForDossier;
                      setSelectedAppForDossier(null);
                      setSelectedAppForRejection(app);
                    }}
                    className="px-4 py-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 font-bold uppercase rounded-xl text-xs transition-all cursor-pointer"
                  >
                    🔴 Reject Application
                  </button>
                  <button
                    onClick={() => {
                      const app = selectedAppForDossier;
                      setSelectedAppForDossier(null);
                      setSelectedAppForApproval(app);
                    }}
                    className="px-4 py-2 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black uppercase rounded-xl text-xs transition-all cursor-pointer shadow-lg"
                  >
                    🟢 Approve Application
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================
          APPLICATION APPROVAL MODAL
          ======================================================== */}
      {selectedAppForApproval && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-[9999] animate-fade-in font-sans">
          <div className="bg-[#090D16] border border-white/10 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl relative">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-emerald-500 to-teal-500" />
            
            <div className="p-6 border-b border-white/5 flex justify-between items-center bg-black/30">
              <div>
                <h3 className="font-black text-sm uppercase tracking-wider text-white flex items-center gap-2">
                  <span>🟢</span> Approve Student Application
                </h3>
                <p className="text-[10px] text-slate-400 mt-0.5">
                  Confirm enrollment, assign batch cohort, and trigger automated welcome email.
                </p>
              </div>
              <button
                onClick={() => setSelectedAppForApproval(null)}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>

            <div className="p-6 space-y-4">
              {/* Candidate Info Summary */}
              <div className="bg-emerald-950/20 border border-emerald-500/20 rounded-xl p-4 space-y-1">
                <p className="text-xs text-white font-bold">{selectedAppForApproval.candidate_name || selectedAppForApproval.full_name}</p>
                <p className="text-[11px] text-purple-300 font-mono">App No: {selectedAppForApproval.application_no}</p>
                <p className="text-[11px] text-slate-400 font-mono">Email: {selectedAppForApproval.email}</p>
              </div>

              {/* Batch Assignment Dropdown */}
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                  Assign Batch / Cohort (Optional)
                </label>
                <select
                  value={approvalBatchId}
                  onChange={(e) => setApprovalBatchId(e.target.value)}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-emerald-500 transition-colors"
                >
                  <option value="">-- No Cohort Assigned Yet (Can be assigned later) --</option>
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title} ({b.class_name || 'General'}) • Code: {b.join_code}
                    </option>
                  ))}
                </select>
                <span className="text-[9px] text-slate-500 mt-1 block">
                  Assigning a batch will automatically grant candidate access to that cohort's syllabus and study materials.
                </span>
              </div>

              {/* Approval Notes */}
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                  Administrative Note (Optional)
                </label>
                <textarea
                  value={approvalNotes}
                  onChange={(e) => setApprovalNotes(e.target.value)}
                  placeholder="e.g. Verified 10th marksheet and fee payment confirmation."
                  rows="2"
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500 resize-none font-sans"
                />
              </div>

              {/* Automated Email Notice */}
              <div className="bg-white/[0.02] border border-white/10 rounded-xl p-3 flex items-start gap-2.5 text-[11px] text-slate-300">
                <span className="text-base">✉️</span>
                <p className="leading-relaxed">
                  <strong className="text-emerald-400 font-semibold">Automated Email Trigger:</strong> Upon clicking approve, a permanent student record will be generated with encrypted credentials, and an official verified approval email will be sent automatically to <span className="text-white font-mono">{selectedAppForApproval.email}</span>.
                </p>
              </div>

              {/* Action Buttons */}
              <div className="pt-3 border-t border-white/5 flex gap-3">
                <button
                  type="button"
                  onClick={() => setSelectedAppForApproval(null)}
                  className="flex-1 bg-white/5 hover:bg-white/10 text-slate-300 py-2.5 rounded-xl text-xs font-bold uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={processingAppId === selectedAppForApproval.id}
                  onClick={() => handleApproveApplication(selectedAppForApproval.id)}
                  className="flex-1 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer shadow-lg disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {processingAppId === selectedAppForApproval.id ? (
                    <span>Approving & Sending Email...</span>
                  ) : (
                    <span>✓ Confirm & Send Approval Email</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================
          APPLICATION REJECTION MODAL
          ======================================================== */}
      {selectedAppForRejection && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-[9999] animate-fade-in font-sans">
          <div className="bg-[#090D16] border border-white/10 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl relative">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-red-500 to-pink-500" />
            
            <div className="p-6 border-b border-white/5 flex justify-between items-center bg-black/30">
              <div>
                <h3 className="font-black text-sm uppercase tracking-wider text-white flex items-center gap-2">
                  <span>🔴</span> Reject Student Application
                </h3>
                <p className="text-[10px] text-slate-400 mt-0.5">
                  Specify formal rejection reason. An automated email notice will be dispatched.
                </p>
              </div>
              <button
                onClick={() => setSelectedAppForRejection(null)}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>

            <div className="p-6 space-y-4">
              {/* Candidate Info Summary */}
              <div className="bg-red-950/20 border border-red-500/20 rounded-xl p-4 space-y-1">
                <p className="text-xs text-white font-bold">{selectedAppForRejection.candidate_name || selectedAppForRejection.full_name}</p>
                <p className="text-[11px] text-purple-300 font-mono">App No: {selectedAppForRejection.application_no}</p>
                <p className="text-[11px] text-slate-400 font-mono">Email: {selectedAppForRejection.email}</p>
              </div>

              {/* Rejection Reason Textarea */}
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                  Rejection Reason *
                </label>
                <textarea
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  placeholder="e.g. Discrepancy in date of birth verification, or incomplete educational details."
                  rows="3"
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-red-500 resize-none font-sans"
                />
                <span className="text-[9px] text-slate-500 mt-1 block">
                  This explanation will be explicitly quoted in the candidate's formal email notification.
                </span>
              </div>

              {/* Automated Email Notice */}
              <div className="bg-white/[0.02] border border-white/10 rounded-xl p-3 flex items-start gap-2.5 text-[11px] text-slate-300">
                <span className="text-base">✉️</span>
                <p className="leading-relaxed">
                  <strong className="text-red-400 font-semibold">Automated Email Trigger:</strong> Upon confirmation, a formal rejection notice including the specified reason will be dispatched to <span className="text-white font-mono">{selectedAppForRejection.email}</span>.
                </p>
              </div>

              {/* Action Buttons */}
              <div className="pt-3 border-t border-white/5 flex gap-3">
                <button
                  type="button"
                  onClick={() => setSelectedAppForRejection(null)}
                  className="flex-1 bg-white/5 hover:bg-white/10 text-slate-300 py-2.5 rounded-xl text-xs font-bold uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={processingAppId === selectedAppForRejection.id}
                  onClick={() => handleRejectApplication(selectedAppForRejection.id)}
                  className="flex-1 bg-gradient-to-r from-red-600 to-pink-600 hover:from-red-500 hover:to-pink-500 text-white py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer shadow-lg disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {processingAppId === selectedAppForRejection.id ? (
                    <span>Rejecting & Sending Notice...</span>
                  ) : (
                    <span>Confirm Rejection & Send Notice</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================
          BATCH ENROLLED STUDENTS INSPECTOR MODAL
          ======================================================== */}
      {showBatchStudentsModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-[9999] animate-fade-in font-sans">
          <div className="bg-[#090D16] border border-white/10 rounded-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden shadow-2xl relative">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-cyan-500 to-indigo-500" />
            
            <div className="p-6 border-b border-white/5 flex justify-between items-center bg-black/30 shrink-0">
              <div>
                <h3 className="font-black text-base uppercase tracking-wider text-white flex items-center gap-2">
                  <span>👥</span> Cohort Enrolled Candidates
                </h3>
                <p className="text-xs text-cyan-400 mt-0.5">
                  Batch: {selectedBatchForStudents?.title} • Join Code: <span className="font-mono">{selectedBatchForStudents?.join_code}</span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-bold bg-white/5 border border-white/10 text-white px-2.5 py-1 rounded-lg">
                  {batchEnrolledStudents.length} Enrolled
                </span>
                <button
                  onClick={() => setShowBatchStudentsModal(false)}
                  className="w-8 h-8 rounded-lg bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer text-sm"
                >
                  ✕
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto custom-scrollbar flex-1">
              {loadingBatchStudents ? (
                <div className="py-16 text-center text-cyan-400 text-xs font-bold animate-pulse space-y-2">
                  <div className="text-2xl">📚</div>
                  <p>Loading enrolled candidate roster...</p>
                </div>
              ) : batchEnrolledStudents.length === 0 ? (
                <div className="py-16 text-center text-slate-500 space-y-3">
                  <span className="text-4xl block">👥</span>
                  <h4 className="text-sm font-bold text-white">No Students Enrolled Yet</h4>
                  <p className="text-xs text-slate-400 max-w-sm mx-auto">
                    Students can join this cohort using Join Code <span className="text-cyan-300 font-mono font-bold">{selectedBatchForStudents?.join_code}</span>, or you can assign students directly from Candidate Management.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs text-slate-300">
                    <thead className="bg-white/[0.02] border-b border-white/5 text-slate-400 uppercase font-black tracking-wider text-[9px]">
                      <tr>
                        <th className="px-4 py-3">Candidate</th>
                        <th className="px-4 py-3">Identifiers</th>
                        <th className="px-4 py-3">Contact</th>
                        <th className="px-4 py-3">Enrolled On</th>
                        <th className="px-4 py-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {batchEnrolledStudents.map((item) => {
                        const student = item.students || item;
                        return (
                          <tr key={item.id || student.id} className="hover:bg-white/[0.01] transition-colors">
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-3">
                                {student.photo_url ? (
                                  <img src={student.photo_url} alt="" className="w-8 h-8 rounded-lg object-cover border border-white/10" />
                                ) : (
                                  <div className="w-8 h-8 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center font-bold text-xs text-slate-400">
                                    👤
                                  </div>
                                )}
                                <div>
                                  <p className="font-bold text-white text-xs">{student.full_name || 'Candidate'}</p>
                                  <p className="text-[10px] text-slate-500">{student.category || 'General'}</p>
                                </div>
                              </div>
                            </td>

                            <td className="px-4 py-3 font-mono text-[10px] text-slate-400">
                              <p>App: {student.application_id || 'N/A'}</p>
                              <p>Roll: {student.roll_number || 'N/A'}</p>
                            </td>

                            <td className="px-4 py-3 text-[10px] text-slate-300">
                              <p className="font-mono">{student.email}</p>
                              <p className="text-slate-500">{student.phone || ''}</p>
                            </td>

                            <td className="px-4 py-3 font-mono text-[10px] text-slate-400">
                              {item.enrolled_at ? new Date(item.enrolled_at).toLocaleDateString('en-GB') : 'Direct'}
                            </td>

                            <td className="px-4 py-3">
                              <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                                Active
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-white/5 bg-black/40 flex justify-end">
              <button
                onClick={() => setShowBatchStudentsModal(false)}
                className="px-4 py-2 bg-white/5 hover:bg-white/10 text-slate-300 font-bold uppercase rounded-xl text-xs transition-colors cursor-pointer"
              >
                Close Roster
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================
          DIRECT EXAM ACCESS PASS MODAL (NO CODE NEEDED)
          ======================================================== */}
      {showDirectAccessModal && directAccessStudent && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-[9999] animate-fade-in font-sans">
          <div className="bg-[#090D16] border border-white/10 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl relative">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-amber-400 via-orange-500 to-yellow-400" />
            
            <div className="p-6 border-b border-white/5 flex justify-between items-center bg-black/30">
              <div>
                <h3 className="font-black text-sm uppercase tracking-wider text-white flex items-center gap-2">
                  <span>⚡</span> Grant Direct Exam Pass
                </h3>
                <p className="text-[10px] text-slate-400 mt-0.5">
                  Bypass Secret Code and Password Requirements
                </p>
              </div>
              <button
                onClick={() => { setShowDirectAccessModal(false); setDirectAccessStudent(null); }}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>

            <div className="p-6 space-y-4">
              {/* Candidate Info */}
              <div className="bg-amber-950/20 border border-amber-500/20 rounded-xl p-4 space-y-1">
                <p className="text-xs text-white font-bold">{directAccessStudent.full_name}</p>
                <p className="text-[11px] text-amber-300 font-mono">App ID: {directAccessStudent.application_id || directAccessStudent.id}</p>
                <p className="text-[11px] text-slate-400 font-mono">{directAccessStudent.email}</p>
              </div>

              {/* Exam Select */}
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                  Select Target Examination *
                </label>
                <select
                  value={directAccessExamId}
                  onChange={(e) => setDirectAccessExamId(e.target.value)}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-amber-500"
                >
                  <option value="">-- Choose Exam --</option>
                  {exams.map(e => (
                    <option key={e.id} value={e.id}>{e.title} ({e.subject || 'All Subjects'})</option>
                  ))}
                </select>
              </div>

              {/* Feature Notice Alert */}
              <div className="bg-white/[0.02] border border-amber-500/20 rounded-xl p-3 space-y-1.5 text-[11px] text-slate-300">
                <p className="text-amber-400 font-bold flex items-center gap-1.5">
                  <span>🔓</span> Zero-Code / Passwordless Direct Entry
                </p>
                <p className="text-[10px] text-slate-400 leading-relaxed">
                  When this pass is granted, the student does <strong>NOT</strong> need any secret code or DOB password. A special 1-click button <em>"🚀 Enter Examination Directly"</em> will be unlocked on their exam page.
                </p>
              </div>

              {/* Action Buttons */}
              <div className="pt-3 border-t border-white/5 flex gap-3">
                <button
                  type="button"
                  onClick={() => { setShowDirectAccessModal(false); setDirectAccessStudent(null); }}
                  className="flex-1 bg-white/5 hover:bg-white/10 text-slate-300 py-2.5 rounded-xl text-xs font-bold uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={grantingDirectPass || !directAccessExamId}
                  onClick={() => handleGrantDirectExamAccess({
                    studentId: directAccessStudent.id,
                    examId: directAccessExamId
                  })}
                  className="flex-1 bg-gradient-to-r from-amber-400 via-orange-500 to-yellow-400 hover:from-amber-300 hover:to-yellow-300 text-slate-950 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer shadow-lg disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {grantingDirectPass ? (
                    <span>Issuing Pass...</span>
                  ) : (
                    <span>⚡ Issue Direct Pass</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================
          STUDENT BATCH ASSIGNMENT MODAL
          ======================================================== */}
      {showAssignBatchModal && studentForBatchAssignment && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-[9999] animate-fade-in font-sans">
          <div className="bg-[#090D16] border border-white/10 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl relative">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-cyan-500 to-blue-500" />
            
            <div className="p-6 border-b border-white/5 flex justify-between items-center bg-black/30">
              <div>
                <h3 className="font-black text-sm uppercase tracking-wider text-white flex items-center gap-2">
                  <span>👥</span> Enroll Candidate into Cohort
                </h3>
                <p className="text-[10px] text-slate-400 mt-0.5">
                  Add student to batch cohort roster
                </p>
              </div>
              <button
                onClick={() => { setShowAssignBatchModal(false); setStudentForBatchAssignment(null); }}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="bg-cyan-950/20 border border-cyan-500/20 rounded-xl p-4 space-y-1">
                <p className="text-xs text-white font-bold">{studentForBatchAssignment.full_name}</p>
                <p className="text-[11px] text-cyan-300 font-mono">App ID: {studentForBatchAssignment.application_id || studentForBatchAssignment.id}</p>
                <p className="text-[11px] text-slate-400 font-mono">{studentForBatchAssignment.email}</p>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                  Select Target Cohort / Batch *
                </label>
                <select
                  value={batchToAssignId}
                  onChange={(e) => setBatchToAssignId(e.target.value)}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                >
                  <option value="">-- Choose Batch --</option>
                  {batches.map(b => (
                    <option key={b.id} value={b.id}>
                      {b.title} ({b.class_name || 'General'}) • Code: {b.join_code}
                    </option>
                  ))}
                </select>
              </div>

              <div className="pt-3 border-t border-white/5 flex gap-3">
                <button
                  type="button"
                  onClick={() => { setShowAssignBatchModal(false); setStudentForBatchAssignment(null); }}
                  className="aegis-btn-secondary flex-1"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={assigningStudentToBatch || !batchToAssignId}
                  onClick={() => handleAssignStudentBatch(studentForBatchAssignment.id, batchToAssignId)}
                  className="aegis-btn-primary flex-1"
                >
                  {assigningStudentToBatch ? (
                    <span>Enrolling...</span>
                  ) : (
                    <span>Enroll into Cohort</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Executive In-App Confirmation Dialog */}
      {confirmDialog && (
        <div
          className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-[9999]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="exec-confirm-title"
        >
          <div className="bg-[#10131A] border border-white/[0.1] rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                confirmDialog.tone === 'danger'
                  ? 'bg-rose-500/10 border-rose-500/25 text-rose-400'
                  : 'bg-blue-500/10 border-blue-500/25 text-blue-400'
              }`}>
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 id="exec-confirm-title" className="text-base font-bold text-white">
                  {confirmDialog.title}
                </h3>
                <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
                  {confirmDialog.message}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2.5 pt-3 border-t border-white/[0.08]">
              <button
                type="button"
                onClick={() => setConfirmDialog(null)}
                className="aegis-btn-secondary !min-h-[38px] text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const fn = confirmDialog.onConfirm;
                  setConfirmDialog(null);
                  if (fn) fn();
                }}
                className={confirmDialog.tone === 'danger'
                  ? 'min-h-[38px] px-4 py-2 rounded-[0.625rem] bg-rose-500 hover:bg-rose-400 text-white text-xs font-semibold cursor-pointer transition-colors'
                  : 'aegis-btn-primary !min-h-[38px] text-xs'
                }
              >
                {confirmDialog.confirmLabel || 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        subtitle="EXECUTIVE CONSOLE COMMANDS"
        placeholder="Jump to proctoring, exams, candidates, firewall, or keys..."
        items={navSections.flatMap((section) =>
          section.items.map((item) => ({
            id: item.id,
            label: item.label,
            group: section.label,
            badge: item.badge || undefined,
            Icon: item.Icon,
            onSelect: () => {
              handleTabChange(item.id);
              if (typeof item.onSelect === 'function') {
                item.onSelect();
              }
            },
          }))
        )}
      />
    </div>
  );
};

export default AdminDashboard;
