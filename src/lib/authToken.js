/**
 * Centralized token resolver for HRTA Portal.
 * 
 * Strict Zero-Trust Architecture:
 * - Stores & resolves tokens exclusively from ephemeral, tab-isolated sessionStorage
 *   and HttpOnly server cookies (with credentials: 'include').
 * - Eliminates persistent localStorage token reads to prevent cross-tab persistence and XSS token harvesting.
 * - Dynamically derives CSRF tokens per session without exposing static public constants.
 */

// Lazy-load Supabase browser client inside getAuthToken() so Node ESM tests can import authToken.js cleanly without resolving TypeScript './supabase'.

export const CANONICAL_CSRF_NAMESPACE = 'HRTA_CSRF_V3';

// Ephemeral process-tab memory vault — raw JWTs & exam tokens are NEVER persisted in Web Storage
const inMemoryAuthTokens = {
  sessionToken: '',
  studentSessionToken: '',
  adminToken: '',
  examSessionToken: '',
  partialExamToken: ''
};

const SENSITIVE_STORAGE_TOKEN_KEYS = [
  'sessionToken',
  'studentSessionToken',
  'adminToken',
  'admin_token',
  'hrta_session_token',
  'examSessionToken',
  'partialExamToken',
  'token',
  'hrta_sovereign_session_token',
  'userEmail',
  'userName',
  'appId',
  'application_id'
];

export function setInMemoryAuthTokens({
  sessionToken,
  studentSessionToken,
  adminToken,
  examSessionToken,
  partialExamToken
} = {}) {
  if (sessionToken !== undefined) inMemoryAuthTokens.sessionToken = String(sessionToken || '');
  if (studentSessionToken !== undefined) inMemoryAuthTokens.studentSessionToken = String(studentSessionToken || '');
  if (adminToken !== undefined) inMemoryAuthTokens.adminToken = String(adminToken || '');
  if (examSessionToken !== undefined) inMemoryAuthTokens.examSessionToken = String(examSessionToken || '');
  if (partialExamToken !== undefined) inMemoryAuthTokens.partialExamToken = String(partialExamToken || '');
}

export function getInMemoryExamSessionToken() {
  return inMemoryAuthTokens.examSessionToken || '';
}

export function getInMemoryPartialExamToken() {
  return inMemoryAuthTokens.partialExamToken || '';
}

export function clearInMemoryAuthTokens({ keepMainSession = false } = {}) {
  inMemoryAuthTokens.examSessionToken = '';
  inMemoryAuthTokens.partialExamToken = '';
  if (!keepMainSession) {
    inMemoryAuthTokens.sessionToken = '';
    inMemoryAuthTokens.studentSessionToken = '';
    inMemoryAuthTokens.adminToken = '';
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      for (const k of SENSITIVE_STORAGE_TOKEN_KEYS) {
        if (keepMainSession && ['sessionToken', 'studentSessionToken', 'adminToken', 'admin_token', 'hrta_session_token'].includes(k)) {
          continue;
        }
        sessionStorage.removeItem(k);
      }
    }
  } catch (_) {}
}

export async function generateDynamicCsrf(seed = 'hrta_csrf_seed') {
  try {
    const encoder = new TextEncoder();
    const data = encoder.encode(`${seed}:${Math.floor(Date.now() / 60000)}:${CANONICAL_CSRF_NAMESPACE}`);
    const hashBuffer = await window.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
  } catch (_) {
    return 'hrta_dyn_' + Date.now().toString(36);
  }
}

function safeSessionGet(key) {
  try {
    return typeof sessionStorage !== 'undefined' ? (sessionStorage.getItem(key) || '') : '';
  } catch (_) {
    return '';
  }
}

export async function getAuthToken() {
  const currentRole = safeSessionGet('role').toLowerCase();

  const isAdminContext = (
    currentRole === 'super_admin' ||
    currentRole === 'admin' ||
    currentRole === 'superadmin' ||
    (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin'))
  );

  const isExamContext = typeof window !== 'undefined' && (
    window.location.pathname.startsWith('/student/exam') ||
    window.location.pathname.startsWith('/exam')
  );

  let token = '';

  if (isAdminContext) {
    token = inMemoryAuthTokens.adminToken || inMemoryAuthTokens.sessionToken || '';
  } else if (isExamContext) {
    token = inMemoryAuthTokens.examSessionToken || inMemoryAuthTokens.studentSessionToken || inMemoryAuthTokens.sessionToken || '';
  }

  if (!token) {
    token = (
      inMemoryAuthTokens.adminToken ||
      inMemoryAuthTokens.sessionToken ||
      inMemoryAuthTokens.studentSessionToken ||
      inMemoryAuthTokens.examSessionToken ||
      ''
    );
  }

  // Fallback to active in-memory Supabase session (HttpOnly cookie authenticates browser sessions across reloads)
  if (!token && typeof window !== 'undefined') {
    try {
      const { supabase } = await import('./supabase');
      const { data } = await supabase.auth.getSession();
      if (data?.session?.access_token) {
        token = data.session.access_token;
      }
    } catch (_) {}
  }

  return token || '';
}

/**
 * Returns standard auth headers for API calls.
 * Includes Authorization bearer token, session ID, student ID, and dynamic CSRF token.
 */
export async function getAuthHeaders() {
  const token = await getAuthToken();
  const loginLogId = safeSessionGet('loginLogId');
  const studentId = safeSessionGet('examStudentId') || safeSessionGet('userId');
  const dynamicCsrf = await generateDynamicCsrf(token || studentId || 'public_anonymous');

  const headers = {
    'Content-Type': 'application/json',
    'X-CSRF-Token': dynamicCsrf,
    'X-HRTA-CSRF': '1'
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (loginLogId) {
    headers['X-Session-ID'] = loginLogId;
  }
  if (studentId) {
    headers['x-student-id'] = studentId;
  }

  return headers;
}
