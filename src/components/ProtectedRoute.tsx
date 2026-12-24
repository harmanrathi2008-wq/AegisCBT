import React, { useState, useEffect } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { apiClient } from '../lib/api';
import { clearInMemoryAuthTokens } from '../lib/authToken';

const SESSION_CLEAR_KEYS = [
  'role',
  'userId',
  'userEmail',
  'userName',
  'loginLogId',
  'adminToken',
  'admin_token',
  'sessionToken',
  'studentSessionToken',
  'hrta_session_token',
  'examSessionToken',
  'examStudentId',
  'loginTime',
  'token'
];

function purgeClientAuthStorage() {
  clearInMemoryAuthTokens();
  try {
    SESSION_CLEAR_KEYS.forEach((k) => sessionStorage.removeItem(k));
  } catch (_) {}
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
  try {
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (segment.length % 4)) % 4);
    const parsed = JSON.parse(atob(padded));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch (_) {
    return null;
  }
}

function normalizeRoleName(role: unknown): string {
  const norm = String(role || '').toLowerCase().trim();
  if (norm === 'superadmin') return 'super_admin';
  return norm;
}

function isAdminRoleName(role: string): boolean {
  return role === 'admin' || role === 'super_admin' || role === 'master';
}

function isRoleAllowed(role: string, allowedRoles: string[]): boolean {
  if (!role) return false;
  if (allowedRoles.length === 0) return true;
  const admin = isAdminRoleName(role);
  return allowedRoles.some((r) => {
    const normR = normalizeRoleName(r);
    if (normR === role) return true;
    if (isAdminRoleName(normR) && admin) return true;
    return false;
  });
}

function validateTokenStructureAndClaims(token: string, rawStorageRole: string): { valid: boolean; derivedRole: string } {
  if (!token || token.startsWith('PARTIAL.')) {
    return { valid: false, derivedRole: '' };
  }

  // 1. Standard 3-part JWT format
  if (token.includes('.')) {
    const parts = token.split('.');
    if (parts.length === 3) {
      const header = decodeBase64UrlJson(parts[0]);
      const payload = decodeBase64UrlJson(parts[1]);
      if (!header || typeof header.alg !== 'string' || !payload || !parts[2] || parts[2].length < 8) {
        return { valid: false, derivedRole: '' };
      }
      const exp = Number(payload.exp);
      if (!exp || Number.isNaN(exp) || exp * 1000 < Date.now()) {
        return { valid: false, derivedRole: '' };
      }
      const subjectId = payload.id || payload.userId || payload.sub;
      if (!subjectId) {
        return { valid: false, derivedRole: '' };
      }
      const jwtRole = normalizeRoleName(payload.role || (payload.isAdmin ? 'admin' : (payload.email ? 'student' : '')));
      const storageRole = normalizeRoleName(rawStorageRole);
      if (jwtRole && storageRole && jwtRole !== storageRole && !(isAdminRoleName(jwtRole) && isAdminRoleName(storageRole) && jwtRole === 'super_admin' && storageRole === 'admin')) {
        return { valid: false, derivedRole: '' };
      }
      return { valid: Boolean(jwtRole), derivedRole: jwtRole };
    }

    // 2. HRTA 4-part or 5-part exam session token: examId.studentId.timestamp[.nonce].hmacHex
    if (parts.length === 4 || parts.length === 5) {
      const [examId, studentId, ts, part4, part5] = parts;
      const sig = parts.length === 5 ? part5 : part4;
      const parsedTs = Number(ts);
      const isHexSig = /^[a-f0-9]{64}$/i.test(sig || '');
      if (!examId || !studentId || Number.isNaN(parsedTs) || Date.now() - parsedTs >= 48 * 60 * 60 * 1000 || !isHexSig || (parts.length === 5 && !part4)) {
        return { valid: false, derivedRole: '' };
      }
      return { valid: true, derivedRole: 'student' };
    }

    return { valid: false, derivedRole: '' };
  }

  // 3. 64-char CSPRNG hex token (from /api/student/login)
  if (/^[a-f0-9]{64}$/i.test(token)) {
    const storageRole = normalizeRoleName(rawStorageRole);
    return { valid: storageRole === 'student', derivedRole: 'student' };
  }

  return { valid: false, derivedRole: '' };
}

export default function ProtectedRoute({ allowedRoles = [] }: { allowedRoles?: string[] }) {
  const [isVerifying, setIsVerifying] = useState(true);
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [redirectPath, setRedirectPath] = useState('/login');
  const allowedKey = allowedRoles.join(',');

  useEffect(() => {
    let isMounted = true;

    async function verifyAuthAndRoles() {
      try {
        let rawRole = '';
        let adminToken = '';
        let studentToken = '';
        try {
          rawRole = sessionStorage.getItem('role') || '';
          adminToken = sessionStorage.getItem('adminToken') || sessionStorage.getItem('admin_token') || '';
          studentToken = sessionStorage.getItem('studentSessionToken') || sessionStorage.getItem('token') || '';
        } catch (_) {}
        const activeToken = adminToken || studentToken;

        let effectiveRole;

        if (activeToken) {
          const check = validateTokenStructureAndClaims(activeToken, rawRole);
          if (!check.valid) {
            purgeClientAuthStorage();
            if (isMounted) {
              setIsAuthorized(false);
              setRedirectPath('/login');
              setIsVerifying(false);
            }
            return;
          }
          effectiveRole = check.derivedRole;
        } else {
          effectiveRole = normalizeRoleName(rawRole) || 'student';
        }

        // Authoritative backend session verification (strict fail-closed: defeats forged local tokens & offline bypass)
        let backendVerified = false;
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 6000);
          const sessionRes = await apiClient('/api/auth/session', { method: 'GET', signal: controller.signal });
          clearTimeout(timer);

          if (sessionRes.status === 401 || sessionRes.status === 403 || !sessionRes.ok) {
            purgeClientAuthStorage();
            if (isMounted) {
              setIsAuthorized(false);
              setRedirectPath('/login');
              setIsVerifying(false);
            }
            return;
          }

          const sessionData = await sessionRes.json();
          if (!sessionData?.authenticated || !sessionData?.role) {
            purgeClientAuthStorage();
            if (isMounted) {
              setIsAuthorized(false);
              setRedirectPath('/login');
              setIsVerifying(false);
            }
            return;
          }
          effectiveRole = normalizeRoleName(sessionData.role);
          try {
            if (effectiveRole) sessionStorage.setItem('role', effectiveRole);
            if (sessionData.userId) sessionStorage.setItem('userId', String(sessionData.userId));
            const { setInMemoryAuthTokens } = await import('../lib/authToken');
            if (sessionData.csrfSeed) setInMemoryAuthTokens({ csrfSeed: sessionData.csrfSeed });
          } catch (_) {}
          backendVerified = true;
        } catch (_) {
          // Strict fail-closed: never grant route access when authoritative session check cannot complete
          purgeClientAuthStorage();
          if (isMounted) {
            setIsAuthorized(false);
            setRedirectPath('/login');
            setIsVerifying(false);
          }
          return;
        }

        if (!isRoleAllowed(effectiveRole, allowedRoles)) {
          if (isMounted) {
            setIsAuthorized(false);
            setRedirectPath(
              effectiveRole
                ? (isAdminRoleName(effectiveRole) ? '/admin/dashboard' : '/student/dashboard')
                : '/login'
            );
            setIsVerifying(false);
          }
          return;
        }

        if (isMounted) {
          setIsAuthorized(true);
          setIsVerifying(false);
        }
      } catch (_) {
        purgeClientAuthStorage();
        if (isMounted) {
          setIsAuthorized(false);
          setRedirectPath('/login');
          setIsVerifying(false);
        }
      }
    }

    verifyAuthAndRoles();

    return () => {
      isMounted = false;
    };
  }, [allowedKey]);

  if (isVerifying) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="min-h-screen bg-[#07090F] text-slate-200 flex flex-col items-center justify-center gap-4 px-4"
      >
        <div className="relative flex items-center justify-center">
          <div className="h-11 w-11 rounded-full border-2 border-cyan-500/20 border-t-cyan-400 animate-spin" />
          <span className="absolute h-2 w-2 rounded-full bg-cyan-400" />
        </div>
        <p className="text-xs font-mono tracking-[0.2em] uppercase text-slate-400">
          Verifying Session Integrity...
        </p>
      </div>
    );
  }

  if (!isAuthorized) {
    return <Navigate to={redirectPath} replace />;
  }

  return <Outlet />;
}
