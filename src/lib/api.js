import { getAuthToken, getInMemoryExamSessionToken, getInMemoryCsrfSeed, generateDynamicCsrf } from './authToken';
import { sendSequencedProctoringEvent } from './proctoringTelemetryClient';

export const API_BASE_URL = (() => {
  const envUrl = (import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE_URL || '').trim();
  if (envUrl && !envUrl.toUpperCase().includes('YOUR_DOMAIN_HERE')) {
    return envUrl.replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return '';
})();

export const PORTAL_URL = (() => {
  const envUrl = (import.meta.env.VITE_APP_URL || '').trim();
  if (envUrl && !envUrl.toUpperCase().includes('YOUR_DOMAIN_HERE')) {
    return envUrl.replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return '';
})();

const resolveConfiguredEmail = (raw) => {
  const clean = String(raw || '').trim();
  return clean && !clean.toUpperCase().includes('YOUR_DOMAIN_HERE') ? clean : '';
};

export const SUPPORT_EMAIL = resolveConfiguredEmail(import.meta.env.VITE_SUPPORT_EMAIL);
export const ADMIN_EMAIL = resolveConfiguredEmail(import.meta.env.VITE_ADMIN_EMAIL);
export const ORG_NAME = (import.meta.env.VITE_ORG_NAME || 'HRTA AEGIS').trim();

const PUBLIC_PATHS = [
  '/api/student/login',
  '/api/send-student-otp',
  '/api/send-admin-otp',
  '/api/send-superadmin-otp',
  '/api/verify-otp',
  '/api/verify-mfa',
  '/api/verify-recaptcha',
  '/api/health',
  '/api/exam-heartbeat',
  '/api/session-heartbeat',
  '/api/public/verify-scorecard',
  '/api/public/verify-receipt',
  '/api/public/published-exams',
  '/api/public/branding',
  '/api/payments/config',
  '/api/scorecard/public-verify',
  '/api/system-status',
  '/api/verify-turnstile',
  '/api/apply-student',
  '/api/apply-student/verify-otp',
  '/api/contact'
];

async function refreshSession() {
  try {
    const token = await getAuthToken();
    return token || null;
  } catch (err) {
    console.error('API Client session refresh failed:', err);
    return null;
  }
}

export async function apiClient(endpoint, options = {}) {
  const url = endpoint.startsWith('http') ? endpoint : `${API_BASE_URL}${endpoint}`;
  const path = (() => {
    try {
      return endpoint.startsWith('http') ? new URL(endpoint).pathname : endpoint.split('?')[0];
    } catch (_) {
      return String(endpoint || '').split('?')[0];
    }
  })();
  const isPublic = PUBLIC_PATHS.some((p) => path === p || path.startsWith(`${p}/`));

  // Enable HttpOnly cookie passing for cross-origin & same-origin requests
  options.credentials = 'include';

  // Initialize headers
  const headers = options.headers instanceof Headers 
    ? new Headers(options.headers) 
    : new Headers(options.headers || {});

  // Inject Anti-CSRF header for edge WAF protection
  headers.set('X-HRTA-CSRF', '1');

  // Inject Sovereign Telemetry Trace Headers
  try {
    const traceId = sessionStorage.getItem('hrta_sovereign_tracking_id') || sessionStorage.getItem('hrta_active_trace_id') || `hrta_trk_${Date.now().toString(36)}`;
    const nowIso = new Date().toISOString();
    headers.set('X-HRTA-Trace-ID', traceId);
    headers.set('X-HRTA-Timestamp', nowIso);
    headers.set('X-HRTA-Client-Timestamp', nowIso);
    headers.set('X-HRTA-Telemetry-Active', '1');
  } catch (_) {}

  // 1. Set Content-Type if not present and body is a string (default JSON helper)
  if (options.body && typeof options.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  // 2. Resolve token via centralized helper
  let token = await getAuthToken();

  // 3. Inject Authorization & session identification headers
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let loginLogId = '';
  let studentId = '';
  let examSessionToken = getInMemoryExamSessionToken();
  let clientCsrfSeed = '';
  try {
    loginLogId = sessionStorage.getItem('loginLogId') || '';
    studentId = sessionStorage.getItem('examStudentId') || sessionStorage.getItem('userId') || '';
    clientCsrfSeed = sessionStorage.getItem('hrta_client_csrf') || '';
  } catch (_) {}

  if (loginLogId && !headers.has('X-Session-ID')) {
    headers.set('X-Session-ID', loginLogId);
  }

  if (studentId && !headers.has('x-student-id')) {
    headers.set('x-student-id', studentId);
  }

  if (examSessionToken && !headers.has('x-exam-session-token')) {
    headers.set('x-exam-session-token', examSessionToken);
  }

  // 4. Inject Canonical Dynamic CSRF Token (HRTA_CSRF_V3) & explicit custom CSRF header
  const csrfSeed = token || getInMemoryCsrfSeed() || studentId || clientCsrfSeed || 'client_anonymous';
  const dynamicCSRF = await generateDynamicCsrf(csrfSeed);
  headers.set('X-CSRF-Token', dynamicCSRF);
  if (!headers.has('X-HRTA-CSRF')) {
    headers.set('X-HRTA-CSRF', '1');
  }

  // Always include HttpOnly session/exam cookies on apiClient calls
  if (!options.credentials) {
    options.credentials = 'include';
  }
  if (!options.signal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    options.signal = AbortSignal.timeout(30_000);
  }
  options.headers = headers;

  // 5. Execute fetch
  let response = await fetch(url, options);

  // 6. Silent self-healing re-auth for 401 errors (idempotent methods or explicit Idempotency-Key only)
  const method = String(options.method || 'GET').toUpperCase();
  const canReplayAfterRefresh =
    ['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'].includes(method) ||
    headers.has('Idempotency-Key');

  if (response.status === 401 && !isPublic && canReplayAfterRefresh) {
    console.warn(`apiClient detected 401 Unauthorized for ${path}. Retrying after token refresh...`);
    const newToken = await refreshSession();
    if (newToken && newToken !== token) {
      // Retry with new token
      const retryHeaders = new Headers(options.headers);
      retryHeaders.set('Authorization', `Bearer ${newToken}`);

      const retryCsrf = await generateDynamicCsrf(newToken);
      retryHeaders.set('X-CSRF-Token', retryCsrf);

      options.headers = retryHeaders;
      response = await fetch(url, options);
    }
  }

  return response;
}

// Structured, verified API namespaces aligned 1:1 with server.js routes
export const api = {
  auth: {
    sendStudentOtp: (data) => apiClient('/api/send-student-otp', { method: 'POST', body: JSON.stringify(data) }),
    sendAdminOtp: (data) => apiClient('/api/send-admin-otp', { method: 'POST', body: JSON.stringify(data) }),
    sendSuperAdminOtp: (data) => apiClient('/api/send-superadmin-otp', { method: 'POST', body: JSON.stringify(data) }),
    verifyOtp: (data) => apiClient('/api/verify-otp', { method: 'POST', body: JSON.stringify(data) }),
    verifyMfa: (data) => apiClient('/api/verify-mfa', { method: 'POST', body: JSON.stringify(data) })
  },
  student: {
    getDashboard: () => apiClient('/api/student/dashboard-data'),
    getProfile: () => apiClient('/api/student/profile'),
    getExams: () => apiClient('/api/student/exams'),
    getExamQuestions: (examId) => apiClient(`/api/student/exams/${examId}/questions`),
    startExam: (examId) => apiClient(`/api/student/exams/${examId}/draft`, { method: 'POST' }),
    saveDraft: (examId, draftData) => apiClient(`/api/student/exams/${examId}/save-draft`, { method: 'POST', body: JSON.stringify(draftData) }),
    submitExam: (payload) => apiClient('/api/submit-exam', { method: 'POST', body: JSON.stringify(payload) }),
    getStudyMaterials: (batchId) =>
      batchId ? apiClient(`/api/batches/${batchId}/materials`) : apiClient('/api/student/materials'),
    uploadFaceSnapshot: (payload) => apiClient('/api/student/upload-face-snapshot', { method: 'POST', body: JSON.stringify(payload) }),
    getTasks: (params = '') => {
      const q = String(params || '').trim();
      return apiClient(`/api/student/tasks${q ? (q.startsWith('?') ? q : `?${q}`) : ''}`);
    },
    createTask: (taskData) => apiClient('/api/student/tasks', { method: 'POST', body: JSON.stringify(taskData) }),
    updateTask: (taskId, taskData) => apiClient(`/api/student/tasks/${taskId}`, { method: 'PUT', body: JSON.stringify(taskData) }),
    deleteTask: (taskId) => apiClient(`/api/student/tasks/${taskId}`, { method: 'DELETE' })
  },
  admin: {
    getStudents: () => apiClient('/api/admin/students'),
    getBatches: () => apiClient('/api/batches'),
    getExams: () => apiClient('/api/admin/exams'),
    getMaterials: () => apiClient('/api/admin/study-materials'),
    getAnnouncements: () => apiClient('/api/admin/announcements'),
    getSubmissions: () => apiClient('/api/admin/results'),
    composeMail: (data) => apiClient('/api/admin/mail/compose', { method: 'POST', body: JSON.stringify(data) }),
    sendScorecardEmail: (data) => apiClient('/api/send-scorecard-email', { method: 'POST', body: JSON.stringify(data) })
  },
  superadmin: {
    getDashboard: () => apiClient('/api/admin/dashboard-stats'),
    getStudents: (params = '') => {
      const q = String(params || '').trim();
      return apiClient(`/api/admin/students${q ? (q.startsWith('?') ? q : `?${q}`) : ''}`);
    },
    createStudent: (studentData) => apiClient('/api/admin/students', { method: 'POST', body: JSON.stringify(studentData) }),
    updateStudent: (studentId, data) => apiClient(`/api/admin/students/${studentId}`, { method: 'PUT', body: JSON.stringify(data) }),
    toggleStudentStatus: (studentId, active) =>
      apiClient(`/api/admin/students/${studentId}/suspend`, { method: 'POST', body: JSON.stringify({ is_suspended: !active }) }),
    getBatches: () => apiClient('/api/batches'),
    createBatch: (batchData) => apiClient('/api/batches', { method: 'POST', body: JSON.stringify(batchData) }),
    updateBatch: (batchId, data) => apiClient(`/api/batches/${batchId}`, { method: 'PUT', body: JSON.stringify(data) }),
    getBatchStudents: (batchId) => apiClient(`/api/admin/batches/${batchId}/students`),
    assignStudentToBatch: (studentId, batchId) =>
      apiClient(`/api/admin/students/${studentId}/assign-batch`, { method: 'POST', body: JSON.stringify({ batchId }) }),
    getExams: () => apiClient('/api/admin/exams'),
    createExam: (examData) => apiClient('/api/admin/exams', { method: 'POST', body: JSON.stringify(examData) }),
    publishExam: (examId, publish) =>
      apiClient(`/api/admin/exams/${examId}/status`, { method: 'PATCH', body: JSON.stringify({ status: publish ? 'published' : 'draft' }) }),
    assignExam: (examId, target) =>
      target?.batchId
        ? apiClient(`/api/batches/${target.batchId}/assign-exam`, { method: 'POST', body: JSON.stringify({ exam_id: examId, ...target }) })
        : apiClient(`/api/admin/students/${target?.studentId}/assign-exam`, { method: 'POST', body: JSON.stringify({ exam_id: examId, ...target }) }),
    getAuditLogs: (limit = 100) => apiClient(`/api/admin/audit-logs?limit=${limit}`),
    getWebhookLogs: (params = '') => {
      const q = String(params || '').trim();
      return apiClient(`/api/admin/payments/webhook-logs${q ? (q.startsWith('?') ? q : `?${q}`) : ''}`);
    },
    getVoucherAnalytics: () => apiClient('/api/admin/vouchers/analytics'),
    getStorageApiAnalytics: () => apiClient('/api/admin/system/storage-api-analytics')
  },
  ai: {
    chat: (messages) => apiClient('/api/ai/chat', { method: 'POST', body: JSON.stringify({ messages }) }),
    solveDoubt: (doubtPayload) => apiClient('/api/ai/solve-doubt', { method: 'POST', body: JSON.stringify(doubtPayload) })
  },
  proctoring: {
    getWebRtcConfig: (examId) => apiClient(`/api/webrtc-config?examId=${examId}`),
    logIncident: (payload = {}) => {
      const resolvedExamId = payload?.examId || payload?.exam_id;
      const resolvedEventType = payload?.eventType || payload?.type || payload?.event_type;
      if (resolvedExamId && resolvedEventType) {
        return sendSequencedProctoringEvent({
          examId: resolvedExamId,
          studentId: payload?.studentId || '',
          eventType: resolvedEventType,
          confidence: payload?.confidence ?? null,
          metadata: payload?.metadata || payload?.payload || {},
          duration: payload?.duration || 0,
          technical_or_behavioral: payload?.technical_or_behavioral || 'behavioral'
        });
      }
      return apiClient('/api/proctoring/log-incident', { method: 'POST', body: JSON.stringify(payload) });
    }
  }
};

export default apiClient;
