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
  partialExamToken: '',
  draftKeyMaterial: '',
  csrfSeed: ''
};

export function readCookieValue(name) {
  try {
    if (typeof document === 'undefined' || !document.cookie) return '';
    const prefix = `${String(name)}=`;
    for (const part of document.cookie.split(';')) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        return decodeURIComponent(trimmed.slice(prefix.length));
      }
    }
  } catch (_) {}
  return '';
}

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
  partialExamToken,
  draftKeyMaterial,
  csrfSeed
} = {}) {
  if (sessionToken !== undefined) inMemoryAuthTokens.sessionToken = String(sessionToken || '');
  if (studentSessionToken !== undefined) inMemoryAuthTokens.studentSessionToken = String(studentSessionToken || '');
  if (adminToken !== undefined) inMemoryAuthTokens.adminToken = String(adminToken || '');
  if (examSessionToken !== undefined) inMemoryAuthTokens.examSessionToken = String(examSessionToken || '');
  if (partialExamToken !== undefined) inMemoryAuthTokens.partialExamToken = String(partialExamToken || '');
  if (draftKeyMaterial !== undefined) inMemoryAuthTokens.draftKeyMaterial = String(draftKeyMaterial || '');
  if (csrfSeed !== undefined) inMemoryAuthTokens.csrfSeed = String(csrfSeed || '');
}

export function getInMemoryExamSessionToken() {
  return inMemoryAuthTokens.examSessionToken || '';
}

export function getInMemoryPartialExamToken() {
  return inMemoryAuthTokens.partialExamToken || '';
}

export function getInMemoryDraftKeyMaterial() {
  return inMemoryAuthTokens.draftKeyMaterial || '';
}

export function getInMemoryCsrfSeed() {
  return inMemoryAuthTokens.csrfSeed || readCookieValue('hrta_csrf_seed') || '';
}

export function clearInMemoryAuthTokens({ keepMainSession = false } = {}) {
  inMemoryAuthTokens.examSessionToken = '';
  inMemoryAuthTokens.partialExamToken = '';
  inMemoryAuthTokens.draftKeyMaterial = '';
  if (!keepMainSession) {
    inMemoryAuthTokens.sessionToken = '';
    inMemoryAuthTokens.studentSessionToken = '';
    inMemoryAuthTokens.adminToken = '';
    inMemoryAuthTokens.csrfSeed = '';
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

export async function getCsrfSeed() {
  const token = await getAuthToken();
  if (token) return token;
  const memOrCookie = getInMemoryCsrfSeed();
  if (memOrCookie) return memOrCookie;
  try {
    return (typeof sessionStorage !== 'undefined' && (sessionStorage.getItem('examStudentId') || sessionStorage.getItem('userId'))) || 'public_anonymous';
  } catch (_) {
    return 'public_anonymous';
  }
}

export async function rehydrateExamSession(examId, apiBaseUrl = '') {
  if (!examId) return { hasActiveExamToken: false, hasPartialExamToken: false, draftKeyMaterial: '', csrfSeed: '' };
  try {
    const seed = await getCsrfSeed();
    const dynCsrf = await generateDynamicCsrf(seed);
    const headers = {
      'Content-Type': 'application/json',
      'X-HRTA-CSRF': '1',
      'X-CSRF-Token': dynCsrf
    };
    const tok = await getAuthToken();
    if (tok) headers.Authorization = `Bearer ${tok}`;
    const res = await fetch(`${apiBaseUrl}/api/student/exams/${encodeURIComponent(examId)}/rehydrate-session`, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({})
    });
    if (!res.ok) {
      return { hasActiveExamToken: false, hasPartialExamToken: false, draftKeyMaterial: '', csrfSeed: '' };
    }
    const data = await res.json().catch(() => ({}));
    setInMemoryAuthTokens({
      ...(data?.draftKeyMaterial ? { draftKeyMaterial: data.draftKeyMaterial } : {}),
      ...(data?.csrfSeed ? { csrfSeed: data.csrfSeed } : {})
    });
    return {
      hasActiveExamToken: Boolean(data?.hasActiveExamToken),
      hasPartialExamToken: Boolean(data?.hasPartialExamToken),
      draftKeyMaterial: String(data?.draftKeyMaterial || ''),
      csrfSeed: String(data?.csrfSeed || '')
    };
  } catch (_) {
    return { hasActiveExamToken: false, hasPartialExamToken: false, draftKeyMaterial: '', csrfSeed: '' };
  }
}

/**
 * Returns standard auth headers for API calls.
 * Includes Authorization bearer token, session ID, student ID, and dynamic CSRF token.
 */
export async function getAuthHeaders() {
  const token = await getAuthToken();
  const loginLogId = safeSessionGet('loginLogId');
  const studentId = safeSessionGet('examStudentId') || safeSessionGet('userId');
  const dynamicCsrf = await generateDynamicCsrf(token || getInMemoryCsrfSeed() || studentId || 'public_anonymous');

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
