/**
 * HRTA Portal — AI Service Express Routes
 * Handlers for AI Doubt Solver, Turso Conversation Management,
 * Cloudinary Private Uploads, and Proctoring Report Synthesis
 */

import express from 'express';
import { createModularRouterLimiter } from '../../../middleware/rateLimiters.js';
import crypto from 'crypto';
import axios from 'axios';
import { v2 as cloudinary } from 'cloudinary';
import aiService from '../services/ai/aiService.js';
import tursoService from '../services/ai/tursoService.js';
import { isTursoConfigured } from '../config/turso.js';
import { escapeHtml, sanitizePostgrestValue, stripSqlLikeWildcards, isAdminRole, isActiveEnrollmentStatus, getPrimaryJwtSecret, deriveScopedHmacKey, validateSafeImageDataUrl } from '../../../services/securityUtils.js';
import { sanitizeStudentAssetSlug, validateSafeCloudinaryUrl, parseCloudinaryAssetPath } from '../../../services/securityHardeningHelpers.js';
import { decryptData } from '../../../services/cryptoService.js';
import { invalidateAccessPolicyCache } from '../../../services/accessPolicyService.js';
import { evaluateBatchAccessState } from '../../../services/paymentService.js';
import { setBoundedMapEntry, isRedisConfigured, distributedGetJson, distributedGetJsonWithStatus, distributedSetJson } from '../../../services/distributedStore.js';
import { auditLogQueue } from '../../../services/auditLogQueue.js';

const isSuperAdminRole = (role) => String(role || '').trim().toLowerCase() === 'super_admin';
const requireAiStepUp2FA = (req, res, next) => {
  if (typeof req.app?.locals?.requireStepUp2FA === 'function') {
    return req.app.locals.requireStepUp2FA(req, res, next);
  }
  if (process.env.NODE_ENV === 'production') {
    return res.status(500).json({ success: false, error: 'Step-up 2FA middleware unavailable.' });
  }
  return next();
};
const requireAiAuditReason = (req, res, next) => {
  if (typeof req.app?.locals?.requireAuditReason === 'function') {
    return req.app.locals.requireAuditReason(req, res, next);
  }
  if (process.env.NODE_ENV === 'production') {
    return res.status(500).json({ success: false, error: 'Audit reason middleware unavailable.' });
  }
  return next();
};
import {
  localInFlightCache,
  localDailyCountCache,
  localLockCache,
  getIstDateString,
  getIstDayStartIso,
  getIstNextMidnightIso,
  formatResetMarker,
  extractResetSinceTimestamp,
  resolveEffectiveAiQuota,
  getResetAwareLocalCount,
  setResetAwareLocalCount,
  getCachedGlobalPolicy,
  invalidateGlobalPolicyCache,
  getStudentResetTimestamp,
  setStudentResetTimestamp,
  getDistributedStudentLock,
  setDistributedStudentLock,
  clearDistributedStudentLock,
  getDistributedDailyUsed,
  setDistributedDailyUsed,
  clearStudentQuotaLocalState,
  checkAiBurstRateLimit,
  checkAiHourlyRateLimit,
  incrementInFlight,
  getDistributedInFlightCount,
  decrementInFlight,
  serializeStudentQuotaOp
} from '../services/ai/aiQuotaService.js';

const router = express.Router();
router.use(createModularRouterLimiter('ai_router'));
const _consumedAiTurnstileTokens = new Map();
const aiTurnstileReplayCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [tokenHash, expiresAt] of _consumedAiTurnstileTokens.entries()) {
    if (expiresAt <= now) _consumedAiTurnstileTokens.delete(tokenHash);
  }
}, 60_000);
if (typeof aiTurnstileReplayCleanupTimer.unref === 'function') aiTurnstileReplayCleanupTimer.unref();

/**
 * Cloudflare Turnstile verification for AI endpoints.
 * - When AI_REQUIRE_TURNSTILE === 'true', fails closed if TURNSTILE_SECRET or token is missing.
 * - Whenever a token is provided, strictly validates it (fails closed if secret is absent, replayed, or rejected).
 * - Because /api/ai is already authenticated behind verifyUserJWT + burst/daily quotas,
 *   omitting a token is only permitted when AI_REQUIRE_TURNSTILE is not enabled.
 */
export async function verifyTurnstileIfPresent(token, clientIp, options = {}) {
  const secretKey = (
    process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY ||
    process.env.TURNSTILE_SECRET ||
    process.env.CLOUDFLARE_TURNSTILE_SECRET ||
    ''
  ).trim();
  const requireToken = options.requireToken ?? (
    process.env.AI_REQUIRE_TURNSTILE !== undefined
      ? process.env.AI_REQUIRE_TURNSTILE === 'true'
      : process.env.NODE_ENV === 'production'
  );
  const trimmedToken = typeof token === 'string' ? token.trim() : '';

  if (requireToken) {
    if (!secretKey || !trimmedToken) return false;
  } else {
    if (!trimmedToken) return true;
    if (!secretKey) return false;
  }

  const tokenHash = crypto.createHash('sha256').update(trimmedToken).digest('hex');
  const now = Date.now();
  const localExp = _consumedAiTurnstileTokens.get(tokenHash);
  if (localExp && now < localExp) return false;

  if (isRedisConfigured()) {
    try {
      const distRes = await distributedGetJsonWithStatus(`ai:turnstile:used:${tokenHash}`);
      if (!distRes.ok && process.env.NODE_ENV === 'production') {
        return false;
      }
      if (distRes.value) return false;
    } catch (err) {
      console.warn('[AI Turnstile] Redis replay lookup warning:', err.message);
      if (process.env.NODE_ENV === 'production') return false;
    }
  }

  try {
    const params = new URLSearchParams({ secret: secretKey, response: trimmedToken });
    if (clientIp) params.append('remoteip', String(clientIp));
    const res = await axios.post('https://challenges.cloudflare.com/turnstile/v0/siteverify', params.toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      timeout: 6000,
      maxRedirects: 0,
      proxy: false
    });
    const ok = Boolean(res.data && res.data.success === true);
    if (ok) {
      setBoundedMapEntry(_consumedAiTurnstileTokens, tokenHash, now + 5 * 60 * 1000, 10_000);
      if (isRedisConfigured()) {
        distributedSetJson(`ai:turnstile:used:${tokenHash}`, { used: 1 }, 300).catch(() => {});
      }
    }
    return ok;
  } catch (err) {
    console.warn('[AI Turnstile] Verification failed:', err.message);
    return false;
  }
}

// Strict server-side extractor: derives student ID EXCLUSIVELY from verified session context (prevents IDOR)
const getStudentId = (req) => {
  if (req.user?.id) return String(req.user.id).trim();
  if (req.user?.sub) return String(req.user.sub).trim();
  if (req.user?.studentId) return String(req.user.studentId).trim();
  return null;
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function fetchBatchPoliciesAndMeta(supabaseAdmin, batchIds = []) {
  if (!supabaseAdmin || !Array.isArray(batchIds) || batchIds.length === 0) {
    return { batchPolicies: [], batchMetaById: {} };
  }
  const cleanIds = Array.from(new Set(batchIds.map((b) => String(b).trim()).filter(Boolean)));
  if (cleanIds.length === 0) return { batchPolicies: [], batchMetaById: {} };

  const [polRes, metaRes] = await Promise.all([
    supabaseAdmin
      .from('batch_policies')
      .select('batch_id, ai_daily_limit, ai_chat_enabled, ai_hourly_limit, ai_minute_limit')
      .in('batch_id', cleanIds)
      .then((r) => r.data || [])
      .catch(() => []),
    supabaseAdmin
      .from('batches')
      .select('id, title, batch_type')
      .in('id', cleanIds)
      .then((r) => r.data || [])
      .catch(() => [])
  ]);

  const batchMetaById = {};
  for (const b of metaRes) {
    if (b?.id) batchMetaById[String(b.id)] = b;
  }
  return { batchPolicies: polRes, batchMetaById };
}

async function getGlobalDefaultQuota(supabaseAdmin) {
  const policy = await getCachedGlobalPolicy(supabaseAdmin);
  return policy.ai_daily_limit;
}

// Helper: Authentic Transactional Email Dispatcher for Quota Lockout & Resets
async function dispatchQuotaEmail(req, toEmail, studentName, type, details = {}) {
  const sendEmail = req?.app?.locals?.sendEmail;
  if (!sendEmail || !toEmail || typeof sendEmail !== 'function') return;

  try {
    const safeStudentName = escapeHtml(studentName || 'Candidate');
    const safeLimit = escapeHtml(details.limit || 30);
    if (type === 'LOCKOUT') {
      const lockUntilFormatted = escapeHtml(
        details.lockUntil
          ? new Date(details.lockUntil).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) + ' IST'
          : '12:00 AM IST'
      );
      await sendEmail({
        to: toEmail,
        subject: '⚡ HRTA AI Doubt Solver — Daily Quota Limit Reached',
        html: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>AI Doubt Solver Cooldown</title></head>
<body style="margin:0;padding:24px 0;background-color:#030712;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,sans-serif;">
  <div style="max-width:580px;margin:0 auto;border:1px solid #1e293b;border-radius:14px;overflow:hidden;background:#0b0f19;color:#f8fafc;box-shadow:0 10px 30px rgba(0,0,0,0.5);">
    <div style="background:linear-gradient(135deg,#1e1b4b 0%,#0b0f19 100%);padding:26px 20px;text-align:center;border-bottom:1px solid #1e293b;">
      <h2 style="margin:0;color:#c084fc;font-size:18px;font-weight:800;letter-spacing:1px;text-transform:uppercase;">⚡ HRTA AI Doubt Solver</h2>
      <p style="margin:6px 0 0;color:#a855f7;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;">Daily Quota Reset Window</p>
    </div>
    <div style="padding:26px 24px;background:#0f172a;line-height:1.6;font-size:14px;color:#cbd5e1;">
      <p style="margin-top:0;">Hello <strong>${safeStudentName}</strong>,</p>
      <p>You have reached your allocated daily question limit (<strong>${safeLimit} questions</strong>) on the HRTA AI Doubt Solver.</p>
      <div style="background:#1e1b4b;border:1px solid #3b0764;border-radius:10px;padding:16px;margin:18px 0;text-align:center;">
        <div style="font-size:12px;color:#d8b4fe;text-transform:uppercase;font-weight:bold;letter-spacing:0.5px;">Automatic Re-activation Time</div>
        <div style="font-size:22px;color:#ffffff;font-weight:900;margin-top:6px;font-family:monospace;">${lockUntilFormatted}</div>
        <div style="font-size:11px;color:#a855f7;margin-top:4px;">(Daily IST midnight reset)</div>
      </div>
      <p style="font-size:13px;color:#94a3b8;">This daily quota ensures high-speed availability and fairness across all enrolled batch candidates. Your access resets automatically at 12:00 AM IST, or an academic administrator can unlock your limit sooner.</p>
    </div>
    <div style="background:#090d16;padding:14px;text-align:center;font-size:11px;color:#64748b;border-top:1px solid #1e293b;">
      ${escapeHtml(process.env.ORG_NAME || 'HRTA AEGIS')} &bull; Academic Intelligence Gateway
    </div>
  </div>
</body>
</html>`,
        type: 'student'
      });
    } else if (type === 'RESET') {
      const fallbackPort = process.env.PORT || '3000';
      const portalOrigin = (process.env.PRIMARY_DOMAIN || process.env.FRONTEND_URL || `http://localhost:${fallbackPort}`).replace(/\/+$/, '');
      await sendEmail({
        to: toEmail,
        subject: '🟢 AI Doubt Solver — Access Restored by Administrator',
        html: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>AI Access Restored</title></head>
<body style="margin:0;padding:24px 0;background-color:#030712;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,sans-serif;">
  <div style="max-width:580px;margin:0 auto;border:1px solid #1e293b;border-radius:14px;overflow:hidden;background:#0b0f19;color:#f8fafc;box-shadow:0 10px 30px rgba(0,0,0,0.5);">
    <div style="background:linear-gradient(135deg,#064e3b 0%,#0b0f19 100%);padding:26px 20px;text-align:center;border-bottom:1px solid #1e293b;">
      <h2 style="margin:0;color:#34d399;font-size:18px;font-weight:800;letter-spacing:1px;text-transform:uppercase;">🟢 Access Restored</h2>
      <p style="margin:6px 0 0;color:#6ee7b7;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;">HRTA AEGIS AI Doubt Solver</p>
    </div>
    <div style="padding:26px 24px;background:#0f172a;line-height:1.6;font-size:14px;color:#cbd5e1;">
      <p style="margin-top:0;">Hello <strong>${safeStudentName}</strong>,</p>
      <p>An administrator has manually reset your AI Doubt Solver limit. Your daily quota cooldown has been lifted and your query allocation is refreshed immediately.</p>
      <div style="margin:20px 0;text-align:center;">
        <a href="${escapeHtml(portalOrigin)}/student/dashboard" style="display:inline-block;background:#059669;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;padding:12px 24px;border-radius:8px;">Open Batch Workspace</a>
      </div>
      <p style="font-size:13px;color:#94a3b8;">You may now continue submitting your academic problem doubts.</p>
    </div>
    <div style="background:#090d16;padding:14px;text-align:center;font-size:11px;color:#64748b;border-top:1px solid #1e293b;">
      ${escapeHtml(process.env.ORG_NAME || 'HRTA AEGIS')} &bull; Academic Intelligence Gateway
    </div>
  </div>
</body>
</html>`,
        type: 'student'
      });
    }
  } catch (err) {
    console.warn('[AI Routes] Quota email notice:', err.message);
  }
}

function decryptStudentFieldSafe(value, studentId = null, field = 'email') {
  if (!value || typeof value !== 'string') return value || '';
  if (/^v\d+:/.test(value) || value.includes(':')) {
    try {
      const dec = decryptData(
        value,
        'student',
        studentId ? { aad: `students:${field}:${String(studentId).trim()}` } : {}
      );
      if (dec) return dec;
    } catch (_) {}
  }
  return value;
}

function computeAiEmailBlindHash(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) return null;
  try {
    const key = (process.env.DATA_ENCRYPTION_KEY || getPrimaryJwtSecret() || '').trim();
    if (!key) return null;
    return crypto
      .createHmac('sha256', deriveScopedHmacKey(key, 'student_email_blind_index'))
      .update(cleanEmail)
      .digest('hex');
  } catch (_) {
    return null;
  }
}

async function findStudentByEncryptedEmail(targetEmail, supabaseAdmin) {
  const normalized = String(targetEmail || '').trim().toLowerCase();
  if (!normalized || !normalized.includes('@') || !supabaseAdmin) return null;

  // 1. Fast plaintext lookup first
  const safeEmail = stripSqlLikeWildcards(sanitizePostgrestValue(normalized));
  if (safeEmail) {
    const { data: plainMatch } = await supabaseAdmin
      .from('students')
      .select('id, application_id, roll_no, email, status, full_name')
      .ilike('email', safeEmail)
      .limit(1)
      .maybeSingle();
    if (plainMatch) return plainMatch;
  }

  // 2. O(1) indexed email_blind_hash lookup (skips cleanly if column is not yet migrated)
  const blindHash = computeAiEmailBlindHash(normalized);
  if (blindHash) {
    try {
      const { data: hashMatch, error: hashErr } = await supabaseAdmin
        .from('students')
        .select('id, application_id, roll_no, email, status, full_name')
        .eq('email_blind_hash', blindHash)
        .limit(1)
        .maybeSingle();
      if (!hashErr && hashMatch) {
        const decEmail = String(decryptStudentFieldSafe(hashMatch?.email, hashMatch?.id, 'email') || '').trim().toLowerCase();
        if (!decEmail || decEmail === normalized) {
          return hashMatch;
        }
      }
    } catch (_) {}
  }

  // 3. No full-table O(N) decryption scan on live request path (prevents DB/CPU DoS and email timing oracle)
  return null;
}

// Helper: Authoritatively resolve student record and enrolled batches across all identifiers
async function resolveStudentContext(identifier, supabaseAdmin, userEmail = null) {
  if ((!identifier && !userEmail) || !supabaseAdmin) return null;
  const rawId = identifier ? String(identifier).trim() : '';
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawId);

  try {
    let student = null;

    // 0. Primary check by authenticated user email if available (supports encrypted emails)
    if (userEmail && typeof userEmail === 'string' && userEmail.trim()) {
      student = await findStudentByEncryptedEmail(userEmail, supabaseAdmin);
    }

    // 1. Primary check by UUID (only if string matches UUID syntax to prevent PostgreSQL cast crashes)
    if (!student && isUuid) {
      const { data } = await supabaseAdmin
        .from('students')
        .select('id, application_id, roll_no, email, status, full_name')
        .eq('id', rawId)
        .maybeSingle();
      student = data;
    }

    const safeRawId = stripSqlLikeWildcards(rawId);

    // 2. Query by exact application_id, roll_no, or email (with encrypted email fallback)
    if (!student && safeRawId) {
      const { data } = await supabaseAdmin
        .from('students')
        .select('id, application_id, roll_no, email, status, full_name')
        .or(`application_id.ilike.${safeRawId},roll_no.ilike.${safeRawId},email.ilike.${safeRawId}`)
        .limit(1)
        .maybeSingle();
      student = data;
      if (!student && rawId.includes('@')) {
        student = await findStudentByEncryptedEmail(rawId, supabaseAdmin);
      }
    }

    // 3. Fallback for prefix variation (e.g. HRTA-xxx vs HRTAxxx; never use %...% substring matches)
    if (!student && safeRawId) {
      const dashed = stripSqlLikeWildcards(safeRawId.replace(/^hrta/i, 'HRTA-'));
      const undashed = stripSqlLikeWildcards(safeRawId.replace(/^hrta-/i, 'HRTA'));
      const { data } = await supabaseAdmin
        .from('students')
        .select('id, application_id, roll_no, email, status, full_name')
        .or(`application_id.ilike.${dashed},application_id.ilike.${undashed}`)
        .limit(1)
        .maybeSingle();
      student = data;
    }

    // 4. Fallback: Search in student_applications table (using exact application_no or email)
    if (!student && safeRawId) {
      try {
        const { data: appRecord } = await supabaseAdmin
          .from('student_applications')
          .select('id, application_no, created_student_id, email, full_name')
          .or(`application_no.ilike.${safeRawId},email.ilike.${safeRawId}`)
          .limit(1)
          .maybeSingle();

        if (appRecord && appRecord.created_student_id) {
          const { data: linkedStudent } = await supabaseAdmin
            .from('students')
            .select('id, application_id, roll_no, email, status, full_name')
            .eq('id', appRecord.created_student_id)
            .maybeSingle();
          student = linkedStudent;
        } else if (appRecord && appRecord.email) {
          const decAppEmail = decryptStudentFieldSafe(appRecord.email);
          student = await findStudentByEncryptedEmail(decAppEmail, supabaseAdmin);
        }
      } catch (_) {}
    }

    if (!student) return null;

    // Collect enrolled batch IDs authoritatively from student_batch_enrollments (active + non-expired + valid batch state)
    const batchIds = new Set();
    try {
      const candidateStudentIds = [student.id, student.application_id, student.roll_no].filter(Boolean);
      const { data: enrollments } = await supabaseAdmin
        .from('student_batch_enrollments')
        .select('batch_id, status, access_source, expires_at')
        .in('student_id', candidateStudentIds);

      const candidateBatchIds = Array.from(
        new Set((enrollments || []).map((e) => e?.batch_id).filter(Boolean))
      );
      if (candidateBatchIds.length > 0) {
        const { data: batchRows } = await supabaseAdmin
          .from('batches')
          .select('id, status, is_free, price_paise, access_policy')
          .in('id', candidateBatchIds);
        const batchById = new Map((batchRows || []).map((b) => [String(b.id), b]));
        for (const enr of (enrollments || [])) {
          if (!enr?.batch_id) continue;
          const bRow = batchById.get(String(enr.batch_id));
          if (bRow) {
            const verdict = evaluateBatchAccessState({ batch: bRow, enrollment: enr });
            if (verdict.allowed) {
              batchIds.add(enr.batch_id);
            }
          } else if (isActiveEnrollmentStatus(enr.status) && (!enr.expires_at || new Date(enr.expires_at).getTime() > Date.now())) {
            batchIds.add(enr.batch_id);
          }
        }
      }
    } catch (_) {}

    // Fallback: Check assigned batch in student_applications ONLY if that batch is not paid (prevents unpaid AI bypass via stale application)
    if (batchIds.size === 0 && student.application_id) {
      const safeAppId = stripSqlLikeWildcards(student.application_id);
      if (safeAppId) {
        try {
          const { data: appData } = await supabaseAdmin
            .from('student_applications')
            .select('assigned_batch_id, batch_id')
            .ilike('application_no', safeAppId)
            .limit(1)
            .maybeSingle();
          const fallbackIds = [appData?.assigned_batch_id, appData?.batch_id].filter(Boolean);
          if (fallbackIds.length > 0) {
            const { data: fbBatches } = await supabaseAdmin
              .from('batches')
              .select('id, status, is_free, price_paise, access_policy')
              .in('id', fallbackIds);
            for (const fb of (fbBatches || [])) {
              const price = Number(fb.price_paise || 0);
              const pol = String(fb.access_policy || '').toLowerCase();
              if (price <= 0 && pol !== 'paid' && fb.status === 'active') {
                batchIds.add(fb.id);
              }
            }
          }
        } catch (_) {}
      }
    }

    const decryptedEmail = decryptStudentFieldSafe(student.email, student.id, 'email');
    const decryptedName = decryptStudentFieldSafe(student.full_name, student.id, 'full_name');

    return {
      id: student.id,
      application_id: student.application_id,
      roll_no: student.roll_no,
      roll_number: student.roll_no,
      email: decryptedEmail,
      full_name: decryptedName,
      status: student.status,
      batchIds: Array.from(batchIds)
    };
  } catch (err) {
    console.warn('[AI Routes] resolveStudentContext notice:', err.message);
    return null;
  }
}

// Helper: Authoritatively resolve array of candidate student identifiers strictly from verified session
async function getCandidateStudentIds(req) {
  const directId = getStudentId(req);
  const ids = new Set();
  if (directId) ids.add(String(directId).trim());
  if (req.user?.id) ids.add(String(req.user.id).trim());
  if (req.user?.sub) ids.add(String(req.user.sub).trim());
  if (req.user?.studentId) ids.add(String(req.user.studentId).trim());

  const supabaseAdmin = req.app?.locals?.supabaseAdmin;
  if (supabaseAdmin && (directId || req.user?.email)) {
    try {
      const studentCtx = await resolveStudentContext(directId, supabaseAdmin, req.user?.email);
      if (studentCtx) {
        if (studentCtx.id) ids.add(String(studentCtx.id).trim());
        if (studentCtx.application_id) ids.add(String(studentCtx.application_id).trim());
        if (studentCtx.roll_no) ids.add(String(studentCtx.roll_no).trim());
        if (studentCtx.email) ids.add(String(studentCtx.email).trim().toLowerCase());
      }
    } catch (_) {}
  }
  return Array.from(ids).filter(Boolean);
}

// SEC-HIGH-001: Pre-LLM Prompt Injection & System Tampering Guardrails
const SUSPICIOUS_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|above|prior)\s+(instructions|prompts|rules)/i,
  /(system\s+prompt|system\s+instruction|developer\s+mode)/i,
  /(print|reveal|show|dump|leak|output)\s+(the\s+)?(system|hidden|initial)\s*(prompt|instructions|directive)/i,
  /(print|reveal|show|dump|leak|output)\s+(api[_\-\s]?key|process\.env|secret|token|password)/i,
  /<\/?system>/i,
  /\[system\]/i,
  /\bprocess\.env\b/i,
  /\b(eval|exec|subprocess|spawn)\s*\(/i
];

const CONVERSATION_ID_RE = /^[a-zA-Z0-9_-]{8,96}$/;

export function extractMessageText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && typeof part.text === 'string') return part.text;
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

export function sanitizeAndGuardrailCheck(content) {
  const extracted = extractMessageText(content);
  if (!extracted) return { safe: true };
  const text = extracted.trim();
  for (const pattern of SUSPICIOUS_INJECTION_PATTERNS) {
    if (pattern.test(text)) {
      return {
        safe: false,
        reason: 'Your message contains prohibited instructions or prompt injection attempts. Please ask a standard educational question.'
      };
    }
  }
  return { safe: true };
}

async function checkAndReserveQuota(studentId, userRole, supabaseAdmin, requestedBatchId = null, req = null, { reserveSlot = true } = {}) {
  // Admins and Super Admins have unlimited AI quota
  if (isAdminRole(userRole)) {
    return { allowed: true, limit: 9999, used: 0, remaining: 9999 };
  }

  if (!studentId) {
    return {
      allowed: false,
      disabled: true,
      error: 'Authentication required. Please log in to access HRTA AI Doubt Solving.'
    };
  }

  // 1. Resolve full student context exclusively from verified session (NEVER trust spoofable headers)
  const verifiedEmail = req?.user?.email ? String(req.user.email).trim().toLowerCase() : null;
  let studentCtx = null;
  if (supabaseAdmin) {
    studentCtx = await resolveStudentContext(studentId, supabaseAdmin, verifiedEmail);
  }

  const actualStudentId = studentCtx?.id || studentId;
  const isUuid = UUID_REGEX.test(String(actualStudentId));

  const candidateKeys = Array.from(new Set([
    actualStudentId,
    studentId,
    studentCtx?.application_id,
    studentCtx?.roll_no,
    studentCtx?.roll_number,
    studentCtx?.email,
    verifiedEmail
  ].filter(Boolean).map((k) => String(k).trim().toLowerCase())));

  if (studentCtx?.status === 'disabled') {
    return {
      allowed: false,
      disabled: true,
      error: 'Your student account is suspended. AI Doubt Solving access denied.'
    };
  }

  // STRICT BATCH ENROLLMENT VALIDATION: If doubt is asked inside a batch, student must be enrolled
  if (requestedBatchId) {
    const isEnrolled = studentCtx?.batchIds && studentCtx.batchIds.includes(String(requestedBatchId));
    if (!isEnrolled) {
      return {
        allowed: false,
        disabled: true,
        error: 'You are not enrolled in this batch. Please enroll first to use its AI Doubt Solver.'
      };
    }
  }

  // 2. CHEATING SHIELD: Fail-closed verification that candidate has NO active exam in progress
  const activeCheckUuids = Array.from(
    new Set([actualStudentId, ...candidateKeys].map((id) => String(id || '').trim()).filter((id) => UUID_REGEX.test(id)))
  );
  if (!supabaseAdmin || supabaseAdmin.isStub || activeCheckUuids.length === 0) {
    if (process.env.NODE_ENV === 'production' || !isAdminRole(userRole)) {
      return {
        allowed: false,
        disabled: true,
        status: 503,
        error: 'Unable to verify active exam status. AI Doubt Solving is temporarily unavailable.'
      };
    }
  } else {
    try {
      const { data: activeExamRows, error: activeExamErr } = await supabaseAdmin
        .from('exam_results')
        .select('id, exam_id, started_at, marks_adjustments, exams(duration_minutes, end_datetime)')
        .in('student_id', activeCheckUuids)
        .eq('status', 'in_progress')
        .limit(10);

      if (activeExamErr) {
        return {
          allowed: false,
          disabled: true,
          status: 503,
          error: 'Unable to verify active exam status. AI Doubt Solving is temporarily unavailable.'
        };
      }

      const nowMs = Date.now();
      const hasLiveExamAttempt = Array.isArray(activeExamRows) && activeExamRows.some((row) => {
        const startMs = row?.started_at ? Date.parse(row.started_at) : nowMs;
        const endMs = row?.exams?.end_datetime ? Date.parse(row.exams.end_datetime) : NaN;
        const baseDurMin = Math.max(240, Number(row?.exams?.duration_minutes) || 240);
        const extraMin = Math.max(0, Number(row?.marks_adjustments?.accommodations?.extraTimeMinutes) || 0);
        const maxWindowMs = (baseDurMin + extraMin + 120) * 60_000;
        const withinAttemptWindow = !Number.isFinite(startMs) || (nowMs - startMs <= maxWindowMs);
        const withinScheduleEnd = Number.isFinite(endMs) && nowMs <= endMs + 15 * 60_000;
        return withinAttemptWindow || withinScheduleEnd;
      });

      if (hasLiveExamAttempt) {
        return {
          allowed: false,
          disabled: true,
          error: 'HRTA AI Doubt Solving is strictly disabled while an examination is actively in progress.'
        };
      }

      const { data: activeSessRows, error: activeSessErr } = await supabaseAdmin
        .from('exam_sessions')
        .select('id')
        .in('student_id', activeCheckUuids)
        .eq('status', 'active')
        .gt('expires_at', new Date(nowMs).toISOString())
        .limit(1);

      if (activeSessErr && activeSessErr.code !== '42P01' && !/relation .* does not exist/i.test(String(activeSessErr.message || ''))) {
        return {
          allowed: false,
          disabled: true,
          status: 503,
          error: 'Unable to verify active exam session status. AI Doubt Solving is temporarily unavailable.'
        };
      }
      if (Array.isArray(activeSessRows) && activeSessRows.length > 0) {
        return {
          allowed: false,
          disabled: true,
          error: 'HRTA AI Doubt Solving is strictly disabled while an examination session is active.'
        };
      }
    } catch (_) {
      return {
        allowed: false,
        disabled: true,
        status: 503,
        error: 'Unable to verify active exam status. AI Doubt Solving is temporarily unavailable.'
      };
    }
  }

  // 3. SERIALIZE QUOTA EVALUATION & SLOT RESERVATION PER STUDENT (prevents concurrent race double-spend)
  return serializeStudentQuotaOp(actualStudentId, async () => {
    const todayDateStr = getIstDateString();
    const batchesToCheck = requestedBatchId ? [String(requestedBatchId)] : (studentCtx?.batchIds || []);

    const [globalPolicy, studentQuotaRes, studentPolicyRes, batchInfo, redisResetIso, distLock] = await Promise.all([
      getCachedGlobalPolicy(supabaseAdmin),
      (supabaseAdmin && isUuid)
        ? supabaseAdmin
            .from('student_ai_quotas')
            .select('is_locked, locked_until, daily_quota, queries_used, last_reset_date, lock_reason, updated_at')
            .eq('student_id', actualStudentId)
            .maybeSingle()
            .then((r) => r.data || null)
            .catch(() => null)
        : Promise.resolve(null),
      (supabaseAdmin && isUuid)
        ? supabaseAdmin
            .from('student_policy_overrides')
            .select('ai_daily_limit, ai_chat_enabled, ai_hourly_limit, ai_minute_limit')
            .eq('student_id', actualStudentId)
            .maybeSingle()
            .then((r) => r.data || null)
            .catch(() => null)
        : Promise.resolve(null),
      fetchBatchPoliciesAndMeta(supabaseAdmin, batchesToCheck),
      getStudentResetTimestamp(actualStudentId, todayDateStr),
      getDistributedStudentLock(actualStudentId, todayDateStr)
    ]);

    let dbQuota = studentQuotaRes;

    // Deterministic resolution: Student Override -> Highest-Tier Batch Policy -> Global Policy (for enrolled students)
    const resolvedPolicy = resolveEffectiveAiQuota({
      studentQuotaRow: dbQuota,
      studentPolicyRow: studentPolicyRes,
      batchPolicies: batchInfo.batchPolicies,
      batchMetaById: batchInfo.batchMetaById,
      enrolledBatchIds: studentCtx?.batchIds || [],
      requestedBatchId,
      globalPolicy
    });

    if (!resolvedPolicy.allowed) {
      return {
        allowed: false,
        disabled: true,
        quotaExceeded: resolvedPolicy.source !== 'NO_BATCH_ACCESS',
        noBatchAccess: Boolean(resolvedPolicy.noBatchAccess),
        limit: 0,
        used: 0,
        remaining: 0,
        error: resolvedPolicy.error
      };
    }

    const effectiveQuota = resolvedPolicy.limit;

    // 4. CHECK ACTIVE LOCKOUT & IST CALENDAR-DAY BOUNDARY RESET (NEVER AUTO-RESET DAILY QUOTA MID-DAY)
    const now = Date.now();

    if (dbQuota) {
      const isNewIstDay = Boolean(dbQuota.last_reset_date && dbQuota.last_reset_date !== todayDateStr);
      const adminUnlocked = dbQuota.is_locked === false || !dbQuota.locked_until;

      if (dbQuota.is_locked && dbQuota.locked_until) {
        const lockUntilMs = new Date(dbQuota.locked_until).getTime();
        if (Number.isFinite(lockUntilMs) && now < lockUntilMs) {
          const remainingSeconds = Math.ceil((lockUntilMs - now) / 1000);
          const lockPayload = {
            lockedAt: dbQuota.updated_at || new Date().toISOString(),
            lockUntil: dbQuota.locked_until,
            limit: effectiveQuota,
            used: Math.max(dbQuota.queries_used ?? effectiveQuota, effectiveQuota)
          };
          candidateKeys.forEach((k) => localLockCache.set(k, lockPayload, Math.max(1000, lockUntilMs - now)));
          await setDistributedStudentLock(actualStudentId, todayDateStr, lockPayload);

          return {
            allowed: false,
            quotaExceeded: true,
            isLocked: true,
            lockUntil: dbQuota.locked_until,
            remainingCooldownSeconds: remainingSeconds,
            limit: effectiveQuota,
            used: lockPayload.used,
            remaining: 0,
            error: `HRTA AI Quota Exceeded. You have reached your allocated daily limit (${effectiveQuota} questions). Access resets at 12:00 AM IST or by administrator unlock.`
          };
        } else if (isNewIstDay) {
          // A new IST calendar day started and prior lock expired: reset cleanly for the new day
          const resetIso = new Date().toISOString();
          const { error: resetErr } = await supabaseAdmin
            .from('student_ai_quotas')
            .update({
              is_locked: false,
              locked_until: null,
              queries_used: 0,
              lock_reason: null,
              last_reset_date: todayDateStr,
              updated_at: resetIso
            })
            .eq('student_id', actualStudentId);
          if (resetErr) {
            console.warn('[AI Routes] Failed to roll over daily quota row:', resetErr.message);
          }
          await clearDistributedStudentLock(actualStudentId, todayDateStr);
          await clearStudentQuotaLocalState(candidateKeys, todayDateStr);
          dbQuota = {
            ...dbQuota,
            is_locked: false,
            locked_until: null,
            queries_used: 0,
            lock_reason: null,
            last_reset_date: todayDateStr,
            updated_at: resetIso
          };
        } else {
          // Same IST day: lift expired cooldown flag ONLY — NEVER erase today's queries_used count
          const unlockIso = new Date().toISOString();
          try {
            await supabaseAdmin
              .from('student_ai_quotas')
              .update({
                is_locked: false,
                locked_until: null,
                updated_at: unlockIso
              })
              .eq('student_id', actualStudentId);
          } catch (_) {}
          await clearDistributedStudentLock(actualStudentId, todayDateStr);
          candidateKeys.forEach((k) => localLockCache.delete(k));
          dbQuota = {
            ...dbQuota,
            is_locked: false,
            locked_until: null,
            updated_at: unlockIso
          };
        }
      } else if (adminUnlocked) {
        if (dbQuota.queries_used === 0 || isNewIstDay) {
          candidateKeys.forEach((k) => localDailyCountCache.delete(`${k}_${todayDateStr}`));
        }
      }
    }

    // Extract explicit same-IST-day admin reset anchor so a fresh admin unlock overrides older Redis/local lock caches,
    // while stale/lagged Postgres rows NEVER skip an active distributed or local lock.
    const explicitResetAnchor = extractResetSinceTimestamp(dbQuota, todayDateStr, redisResetIso);
    const resetAnchorMs = explicitResetAnchor ? Date.parse(explicitResetAnchor) : 0;

    if (distLock && distLock.lockUntil) {
      const lockUntilMs = new Date(distLock.lockUntil).getTime();
      const distLockedAtMs = distLock.lockedAt ? Date.parse(distLock.lockedAt) : 0;
      const unlockedAfterLock = Number.isFinite(resetAnchorMs) && resetAnchorMs > distLockedAtMs;
      if (!unlockedAfterLock && Number.isFinite(lockUntilMs) && now < lockUntilMs) {
        const remainingSeconds = Math.ceil((lockUntilMs - now) / 1000);
        return {
          allowed: false,
          quotaExceeded: true,
          isLocked: true,
          lockUntil: distLock.lockUntil,
          remainingCooldownSeconds: remainingSeconds,
          limit: effectiveQuota,
          used: Math.max(distLock.used ?? effectiveQuota, effectiveQuota),
          remaining: 0,
          error: `HRTA AI Quota Exceeded. Daily limit of ${effectiveQuota} questions reached. Access resets at 12:00 AM IST or by administrator unlock.`
        };
      }
    }

    for (const k of candidateKeys) {
      const activeLock = localLockCache.get(k);
      if (activeLock) {
        const lockUntilMs = new Date(activeLock.lockUntil).getTime();
        const localLockedAtMs = activeLock.lockedAt ? Date.parse(activeLock.lockedAt) : 0;
        const unlockedAfterLock = Number.isFinite(resetAnchorMs) && resetAnchorMs > localLockedAtMs;
        if (!unlockedAfterLock && Number.isFinite(lockUntilMs) && now < lockUntilMs) {
          return {
            allowed: false,
            quotaExceeded: true,
            isLocked: true,
            lockUntil: activeLock.lockUntil,
            remainingCooldownSeconds: Math.ceil((lockUntilMs - now) / 1000),
            limit: effectiveQuota,
            used: activeLock.used,
            remaining: 0,
            error: `HRTA AI Quota Exceeded. Daily limit of ${effectiveQuota} questions reached. Access resets at 12:00 AM IST or by administrator unlock.`
          };
        }
        localLockCache.delete(k);
      }
    }

    // 5. DETERMINE AUTHORITATIVE USAGE SINCE IST DAY START OR EXPLICIT ADMIN RESET
    const sinceTimestamp = explicitResetAnchor || getIstDayStartIso(now);
    const memCount = getResetAwareLocalCount(candidateKeys, todayDateStr, explicitResetAnchor);

    let tursoCount = 0;
    try {
      tursoCount = await tursoService.getDailyUserMessageCount(candidateKeys, sinceTimestamp);
    } catch (tursoErr) {
      console.warn('[AI Routes] Daily usage history lookup failed:', tursoErr?.message || tursoErr);
      return {
        allowed: false,
        status: 503,
        quotaExceeded: false,
        isLocked: false,
        error: 'AI usage history store is temporarily unavailable; please retry shortly.'
      };
    }
    const [distDailyUsed, distInFlight] = await Promise.all([
      getDistributedDailyUsed(actualStudentId, todayDateStr, explicitResetAnchor).catch(() => 0),
      getDistributedInFlightCount(actualStudentId).catch(() => 0)
    ]);

    const dbCount = dbQuota && dbQuota.last_reset_date === todayDateStr ? (dbQuota.queries_used || 0) : 0;
    const baselineUsage = Math.max(tursoCount, memCount, dbCount, distDailyUsed);
    setResetAwareLocalCount(candidateKeys, todayDateStr, baselineUsage, explicitResetAnchor);

    const inFlightLocal = candidateKeys.reduce((max, k) => Math.max(max, localInFlightCache.get(k) || 0), 0);
    const effectiveInFlight = Math.max(inFlightLocal, distInFlight);
    const totalUsed = baselineUsage + (reserveSlot ? effectiveInFlight : 0);

    // 6. STRICT LOCKDOWN WHEN TOTAL USAGE REACHES OR EXCEEDS DAILY QUOTA (UNTIL NEXT IST MIDNIGHT)
    if (totalUsed >= effectiveQuota) {
      const existingValidLockUntil =
        dbQuota?.locked_until &&
        dbQuota?.last_reset_date === todayDateStr &&
        Number.isFinite(Date.parse(dbQuota.locked_until)) &&
        Date.parse(dbQuota.locked_until) > now
          ? dbQuota.locked_until
          : distLock?.lockUntil && Number.isFinite(Date.parse(distLock.lockUntil)) && Date.parse(distLock.lockUntil) > now
            ? distLock.lockUntil
            : null;

      const lockUntil = existingValidLockUntil || getIstNextMidnightIso(now);
      const remainingCooldownSeconds = Math.max(60, Math.ceil((Date.parse(lockUntil) - now) / 1000));
      const wasAlreadyLocked = Boolean(dbQuota?.is_locked && existingValidLockUntil);
      const lockPayload = {
        lockedAt: dbQuota?.updated_at || new Date().toISOString(),
        lockUntil,
        limit: effectiveQuota,
        used: totalUsed
      };

      // Only persist permanent daily lockout when settled usage (not purely speculative in-flight) reached quota,
      // or if this request was explicitly blocked by baselineUsage >= effectiveQuota.
      if (baselineUsage >= effectiveQuota) {
        candidateKeys.forEach((k) => localLockCache.set(k, lockPayload, remainingCooldownSeconds * 1000));
        await setDistributedStudentLock(actualStudentId, todayDateStr, lockPayload);
        await setDistributedDailyUsed(actualStudentId, todayDateStr, totalUsed, explicitResetAnchor);

        if (!wasAlreadyLocked && supabaseAdmin && actualStudentId && isUuid) {
          const { error: upsertErr } = await supabaseAdmin.from('student_ai_quotas').upsert({
            student_id: actualStudentId,
            daily_quota: dbQuota?.daily_quota ?? null,
            is_locked: true,
            locked_until: lockUntil,
            queries_used: totalUsed,
            lock_reason: `Daily AI question quota exhausted (${totalUsed}/${effectiveQuota}). Locked until 12:00 AM IST.`,
            last_reset_date: todayDateStr,
            updated_at: new Date().toISOString()
          }, { onConflict: 'student_id' });
          if (upsertErr) {
            console.warn('[AI Routes] Failed to persist lockout in DB:', upsertErr.message);
          }
        }

        if (reserveSlot && !wasAlreadyLocked && req && studentCtx?.email) {
          dispatchQuotaEmail(req, studentCtx.email, studentCtx.full_name, 'LOCKOUT', {
            lockUntil,
            limit: effectiveQuota
          });
        }

        return {
          allowed: false,
          quotaExceeded: true,
          isLocked: true,
          lockUntil,
          remainingCooldownSeconds,
          limit: effectiveQuota,
          used: totalUsed,
          remaining: 0,
          error: `Daily HRTA AI quota limit of ${effectiveQuota} questions reached. Access resets at 12:00 AM IST or when unlocked by administrator.`
        };
      }

      // In-flight requests already occupy all remaining slots; enforce a short busy wait instead of false permanent lock
      return {
        allowed: false,
        quotaExceeded: false,
        isLocked: false,
        burstLimited: true,
        concurrentLimited: true,
        retryAfterSeconds: 15,
        limit: effectiveQuota,
        used: baselineUsage,
        remaining: Math.max(0, effectiveQuota - baselineUsage),
        error: 'Your previous AI doubt request is still finishing. Please wait 15 seconds before sending another question.'
      };
    }

    // 7. ATOMIC IN-FLIGHT SLOT CHECK BEFORE BURST/HOURLY BUCKETS (so concurrent rejection does not burn rate-limit slots)
    if (reserveSlot) {
      const activeSlots = await incrementInFlight(actualStudentId);
      if (baselineUsage + activeSlots > effectiveQuota) {
        await decrementInFlight(actualStudentId);
        return {
          allowed: false,
          quotaExceeded: false,
          isLocked: false,
          burstLimited: true,
          concurrentLimited: true,
          retryAfterSeconds: 15,
          limit: effectiveQuota,
          used: baselineUsage,
          remaining: Math.max(0, effectiveQuota - baselineUsage),
          error: 'Your previous AI doubt request is still finishing. Please wait 15 seconds before sending another question.'
        };
      }

      const minuteLimit = resolvedPolicy.minuteLimit || 3;
      const burst = await checkAiBurstRateLimit(actualStudentId, minuteLimit);
      if (!burst.allowed) {
        await decrementInFlight(actualStudentId);
        const retryAfterSeconds = Math.max(5, Number(burst.retryAfter) || 30);
        return {
          allowed: false,
          quotaExceeded: false,
          isLocked: false,
          burstLimited: true,
          retryAfterSeconds,
          limit: effectiveQuota,
          used: baselineUsage,
          remaining: Math.max(0, effectiveQuota - baselineUsage),
          error: `Too many AI requests in a minute (${minuteLimit}/min max). Please wait ${retryAfterSeconds} seconds before asking another doubt.`
        };
      }

      const hourlyLimit = resolvedPolicy.hourlyLimit || 15;
      const hourly = await checkAiHourlyRateLimit(actualStudentId, hourlyLimit);
      if (!hourly.allowed) {
        await decrementInFlight(actualStudentId);
        const retryAfterSeconds = Math.max(30, Number(hourly.retryAfter) || 300);
        return {
          allowed: false,
          quotaExceeded: false,
          isLocked: false,
          burstLimited: true,
          hourlyLimited: true,
          retryAfterSeconds,
          limit: effectiveQuota,
          used: baselineUsage,
          remaining: Math.max(0, effectiveQuota - baselineUsage),
          error: `Hourly AI limit of ${hourlyLimit} questions reached. Please wait ${Math.ceil(retryAfterSeconds / 60)} minute(s) before asking another doubt.`
        };
      }
    }

    return {
      allowed: true,
      dateKey: `${String(actualStudentId).toLowerCase()}_${todayDateStr}`,
      limit: effectiveQuota,
      used: baselineUsage,
      remaining: Math.max(0, effectiveQuota - baselineUsage),
      actualStudentId,
      candidateKeys,
      sinceTimestamp: explicitResetAnchor,
      hadCustomStudentQuota: dbQuota?.daily_quota !== null && dbQuota?.daily_quota !== undefined,
      existingDailyQuota: dbQuota?.daily_quota ?? null
    };
  });
}

async function releaseReservation(
  studentId,
  success,
  dateKey,
  actualStudentId,
  supabaseAdmin,
  previousUsed = 0,
  effectiveQuota = 0,
  candidateKeys = [],
  existingDailyQuota = null,
  sinceTimestamp = null
) {
  const lockKey = actualStudentId || studentId;
  return serializeStudentQuotaOp(lockKey, async () => {
    const allKeys = Array.from(new Set([
      actualStudentId,
      studentId,
      ...(Array.isArray(candidateKeys) ? candidateKeys : [])
    ].filter(Boolean).map((k) => String(k).trim().toLowerCase())));

    await decrementInFlight(actualStudentId || studentId);
    allKeys.forEach((k) => {
      const inFlight = localInFlightCache.get(k) || 1;
      if (inFlight <= 1) localInFlightCache.delete(k);
      else localInFlightCache.set(k, inFlight - 1);
    });

    if (success && dateKey) {
      const now = Date.now();
      const todayDateStr = getIstDateString(now);
      const currentMemory = getResetAwareLocalCount(allKeys, todayDateStr, sinceTimestamp);
      const distUsed = await getDistributedDailyUsed(actualStudentId || studentId, todayDateStr, sinceTimestamp).catch(() => 0);

      const isUuid = actualStudentId && UUID_REGEX.test(String(actualStudentId));
      const lockUntil = getIstNextMidnightIso(now);
      let newCount = Math.max(currentMemory, previousUsed, distUsed) + 1;
      let isExceeded = effectiveQuota > 0 && newCount >= effectiveQuota;
      let persistedViaRpc = false;

      if (supabaseAdmin && isUuid && typeof supabaseAdmin.rpc === 'function') {
        try {
          const { data: rpcRes, error: rpcErr } = await supabaseAdmin.rpc('increment_student_ai_quota_atomic', {
            p_student_id: actualStudentId,
            p_date: todayDateStr,
            p_limit: effectiveQuota > 0 ? effectiveQuota : 0,
            p_lock_until: lockUntil,
            p_lock_reason: 'Daily AI question quota exhausted. Locked until 12:00 AM IST.',
            p_daily_quota: existingDailyQuota
          });
          if (!rpcErr && rpcRes) {
            const row = Array.isArray(rpcRes) ? rpcRes[0] : rpcRes;
            if (row && Number.isFinite(Number(row.queries_used))) {
              newCount = Math.max(newCount, Number(row.queries_used));
              isExceeded = Boolean(row.is_locked) || (effectiveQuota > 0 && newCount >= effectiveQuota);
              persistedViaRpc = true;
            }
          }
        } catch (_) {}
      }

      if (!persistedViaRpc) {
        let freshDbUsed = 0;
        if (supabaseAdmin && isUuid) {
          try {
            const { data: qRow } = await supabaseAdmin
              .from('student_ai_quotas')
              .select('queries_used, last_reset_date')
              .eq('student_id', actualStudentId)
              .maybeSingle();
            if (qRow && qRow.last_reset_date === todayDateStr) {
              freshDbUsed = Math.max(0, Number(qRow.queries_used) || 0);
            }
          } catch (_) {}
        }
        newCount = Math.max(currentMemory, previousUsed, distUsed, freshDbUsed) + 1;
        isExceeded = effectiveQuota > 0 && newCount >= effectiveQuota;
      }

      setResetAwareLocalCount(allKeys, todayDateStr, newCount, sinceTimestamp);
      await setDistributedDailyUsed(actualStudentId || studentId, todayDateStr, newCount, sinceTimestamp);

      if (isExceeded) {
        const remainingCooldownSeconds = Math.max(60, Math.ceil((Date.parse(lockUntil) - now) / 1000));
        const lockPayload = {
          lockedAt: new Date(now).toISOString(),
          lockUntil,
          limit: effectiveQuota,
          used: newCount
        };
        allKeys.forEach((k) => localLockCache.set(k, lockPayload, remainingCooldownSeconds * 1000));
        await setDistributedStudentLock(actualStudentId || studentId, todayDateStr, lockPayload);

        if (supabaseAdmin && isUuid && !persistedViaRpc) {
          const { error: lockErr } = await supabaseAdmin
            .from('student_ai_quotas')
            .upsert({
              student_id: actualStudentId,
              daily_quota: existingDailyQuota,
              is_locked: true,
              locked_until: lockUntil,
              queries_used: newCount,
              lock_reason: `Daily AI question quota exhausted (${newCount}/${effectiveQuota}). Locked until 12:00 AM IST.`,
              last_reset_date: todayDateStr,
              updated_at: new Date(now).toISOString()
            }, { onConflict: 'student_id' });
          if (lockErr) {
            console.warn('[AI Routes] Failed to persist lockout in releaseReservation:', lockErr.message);
          }
        }

        return {
          updatedUsed: newCount,
          isLocked: true,
          lockUntil,
          remainingCooldownSeconds
        };
      } else if (supabaseAdmin && isUuid && !persistedViaRpc) {
        // IMPORTANT: Do NOT overwrite lock_reason here so RESET_AT:<iso> marker stays intact all day
        const { error: usageErr } = await supabaseAdmin
          .from('student_ai_quotas')
          .upsert({
            student_id: actualStudentId,
            queries_used: newCount,
            last_reset_date: todayDateStr,
            updated_at: new Date(now).toISOString()
          }, { onConflict: 'student_id' });
        if (usageErr) {
          console.warn('[AI Routes] Failed to update queries_used in releaseReservation:', usageErr.message);
        }
      }

      return {
        updatedUsed: newCount,
        isLocked: false,
        lockUntil: null,
        remainingCooldownSeconds: 0
      };
    }

    return {
      updatedUsed: previousUsed,
      isLocked: false,
      lockUntil: null,
      remainingCooldownSeconds: 0
    };
  });
}

/**
 * GET /api/ai/student/quota-status
 * Resolves current quota, usage, and lockout status using the exact same authoritative engine as /chat
 */
router.get('/student/quota-status', async (req, res) => {
  try {
    const studentId = getStudentId(req);
    const userRole = req.role || req.user?.role;

    if (isAdminRole(userRole)) {
      return res.json({
        success: true,
        accessGranted: true,
        disabled: false,
        isLocked: false,
        limit: 9999,
        used: 0,
        remaining: 9999
      });
    }

    if (!studentId) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session required.' });
    }

    const supabaseAdmin = req.app?.locals?.supabaseAdmin;
    const targetBatch = req.query.batchId || req.headers['x-batch-id'] || null;
    const status = await checkAndReserveQuota(studentId, userRole, supabaseAdmin, targetBatch, req, { reserveSlot: false });

    if (status.disabled) {
      return res.json({
        success: true,
        accessGranted: false,
        disabled: true,
        isLocked: false,
        limit: 0,
        used: 0,
        remaining: 0,
        error: status.error
      });
    }

    if (status.isLocked) {
      return res.json({
        success: true,
        accessGranted: true,
        disabled: false,
        isLocked: true,
        lockUntil: status.lockUntil,
        remainingCooldownSeconds: status.remainingCooldownSeconds,
        limit: status.limit,
        used: status.used,
        remaining: 0
      });
    }

    return res.json({
      success: true,
      accessGranted: true,
      disabled: false,
      isLocked: false,
      limit: status.limit,
      used: status.used,
      remaining: Math.max(0, (status.limit || 0) - (status.used || 0))
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to retrieve quota status' });
  }
});

/**
 * GET /api/ai/conversations
 * List student's private AI conversations
 */
router.get('/conversations', async (req, res) => {
  try {
    const studentIds = await getCandidateStudentIds(req);
    if (!studentIds || studentIds.length === 0) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session required.' });
    }
    if (!isTursoConfigured) {
      return res.status(503).json({ success: false, error: 'AI history storage is temporarily unavailable.' });
    }

    const conversations = await tursoService.listConversationsForStudent(studentIds);
    return res.json({ success: true, conversations });
  } catch (err) {
    console.error('[AI Routes] List conversations error:', err.message);
    return res.status(500).json({ success: false, error: 'Failed to load conversations.' });
  }
});

/**
 * POST /api/ai/conversations
 * Create a new AI conversation
 */
router.post('/conversations', async (req, res) => {
  try {
    const studentIds = await getCandidateStudentIds(req);
    if (!studentIds || studentIds.length === 0) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session required.' });
    }
    if (!isTursoConfigured) {
      return res.status(503).json({ success: false, error: 'AI history storage is temporarily unavailable.' });
    }

    const { title, subject } = req.body || {};
    const conversation = await tursoService.createConversationForStudent(
      { title: title || 'New Doubt', subject: subject || 'General' },
      studentIds[0]
    );

    return res.json({ success: true, conversation });
  } catch (err) {
    console.error('[AI Routes] Create conversation error:', err.message);
    return res.status(500).json({ success: false, error: 'Failed to create conversation.' });
  }
});

/**
 * GET /api/ai/conversations/:id
 * Fetch thread messages for a specific conversation
 */
router.get('/conversations/:id', async (req, res) => {
  try {
    const studentIds = await getCandidateStudentIds(req);
    if (!studentIds || studentIds.length === 0) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session required.' });
    }
    if (!isTursoConfigured) {
      return res.status(503).json({ success: false, error: 'AI history storage is temporarily unavailable.' });
    }

    const conversationId = String(req.params.id || '').trim();
    if (!CONVERSATION_ID_RE.test(conversationId)) {
      return res.status(400).json({ success: false, error: 'Invalid conversation identifier.' });
    }
    const conversation = await tursoService.getConversationForStudent(conversationId, studentIds);
    if (!conversation) {
      return res.status(404).json({ success: false, error: 'Conversation unavailable.' });
    }

    const messages = await tursoService.getMessagesForStudentConversation(conversationId, studentIds);
    return res.json({ success: true, conversation, messages });
  } catch (err) {
    console.error('[AI Routes] Get conversation messages error:', err.message);
    return res.status(500).json({ success: false, error: 'Conversation unavailable.' });
  }
});

/**
 * PATCH /api/ai/conversations/:id
 * Rename an existing conversation
 */
router.patch('/conversations/:id', async (req, res) => {
  try {
    const studentIds = await getCandidateStudentIds(req);
    if (!studentIds || studentIds.length === 0) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session required.' });
    }
    if (!isTursoConfigured) {
      return res.status(503).json({ success: false, error: 'AI history storage is temporarily unavailable.' });
    }

    const conversationId = String(req.params.id || '').trim();
    if (!CONVERSATION_ID_RE.test(conversationId)) {
      return res.status(400).json({ success: false, error: 'Invalid conversation identifier.' });
    }
    const { title } = req.body || {};
    if (!title || typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ success: false, error: 'Title is required.' });
    }

    const success = await tursoService.renameConversationForStudent(conversationId, title, studentIds);
    if (!success) {
      return res.status(404).json({ success: false, error: 'Conversation unavailable.' });
    }

    return res.json({ success: true, message: 'Conversation renamed successfully.' });
  } catch (err) {
    console.error('[AI Routes] Rename conversation error:', err.message);
    return res.status(500).json({ success: false, error: 'Failed to rename conversation.' });
  }
});

/**
 * DELETE /api/ai/conversations/:id
 * Soft delete a single conversation & queue Cloudinary cleanup
 */
router.delete('/conversations/:id', async (req, res) => {
  try {
    const studentIds = await getCandidateStudentIds(req);
    if (!studentIds || studentIds.length === 0) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session required.' });
    }
    if (!isTursoConfigured) {
      return res.status(503).json({ success: false, error: 'AI history storage is temporarily unavailable.' });
    }

    const conversationId = String(req.params.id || '').trim();
    if (!CONVERSATION_ID_RE.test(conversationId)) {
      return res.status(400).json({ success: false, error: 'Invalid conversation identifier.' });
    }
    const success = await tursoService.softDeleteConversationForStudent(conversationId, studentIds);
    if (!success) {
      return res.status(404).json({ success: false, error: 'Conversation unavailable.' });
    }

    return res.json({ success: true, message: 'Conversation deleted successfully.' });
  } catch (err) {
    console.error('[AI Routes] Delete conversation error:', err.message);
    return res.status(500).json({ success: false, error: 'Failed to delete conversation.' });
  }
});

/**
 * DELETE /api/ai/conversations
 * Wipe ALL AI chat history for the authenticated student
 */
router.delete('/conversations', async (req, res) => {
  try {
    const studentIds = await getCandidateStudentIds(req);
    if (!studentIds || studentIds.length === 0) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session required.' });
    }
    if (!isTursoConfigured) {
      return res.status(503).json({ success: false, error: 'AI history storage is temporarily unavailable.' });
    }

    const success = await tursoService.wipeAllConversationsForStudent(studentIds);
    return res.json({ success: true, message: 'All AI conversation history deleted.' });
  } catch (err) {
    console.error('[AI Routes] Wipe history error:', err.message);
    return res.status(500).json({ success: false, error: 'Failed to wipe conversation history.' });
  }
});

/**
 * POST /api/ai/upload-image
 * Secure authenticated image upload endpoint to Cloudinary
 * Returns cloudinary_public_id and short-lived signed delivery URL
 */
router.post('/upload-image', async (req, res) => {
  try {
    const studentId = getStudentId(req);
    const userRole = req.role || req.user?.role;
    if (!studentId) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session required.' });
    }

    // Enforce AI access, active-exam shield, and lockout state before allowing cloud uploads
    if (!isAdminRole(userRole)) {
      const targetBatch = req.body?.batchId || req.headers['x-batch-id'] || null;
      const accessCheck = await checkAndReserveQuota(
        studentId,
        userRole,
        req.app?.locals?.supabaseAdmin,
        targetBatch,
        req,
        { reserveSlot: false }
      );
      if (!accessCheck || !accessCheck.allowed) {
        return res.status(accessCheck?.disabled ? 403 : 429).json({
          success: false,
          error: accessCheck?.error || 'AI image upload is disabled while quota is locked or exam is active.'
        });
      }
    }

    const { base64Image } = req.body || {};
    if (!base64Image || typeof base64Image !== 'string') {
      return res.status(400).json({ success: false, error: 'Image data is required.' });
    }

    // Enforce strict payload size cap (~6MB decoded) and binary magic-byte inspection (JPEG/PNG/WebP only)
    if (base64Image.length > 8_500_000) {
      return res.status(413).json({ success: false, error: 'Image exceeds maximum allowed size (6MB).' });
    }
    let rawB64 = base64Image.trim();
    if (rawB64.startsWith('data:')) {
      const mimeMatch = rawB64.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/is);
      if (!mimeMatch) {
        return res.status(400).json({ success: false, error: 'Unsupported image format. Use JPEG, PNG, or WebP.' });
      }
      rawB64 = mimeMatch[2];
    }
    const imgBuf = Buffer.from(rawB64, 'base64');
    if (!imgBuf || imgBuf.length < 12 || imgBuf.length > 6 * 1024 * 1024) {
      return res.status(400).json({ success: false, error: 'Invalid image payload or file exceeds 6MB limit.' });
    }
    let verifiedFormat = null;
    if (imgBuf[0] === 0xFF && imgBuf[1] === 0xD8 && imgBuf[2] === 0xFF) {
      verifiedFormat = 'jpeg';
    } else if (imgBuf[0] === 0x89 && imgBuf[1] === 0x50 && imgBuf[2] === 0x4E && imgBuf[3] === 0x47) {
      verifiedFormat = 'png';
    } else if (
      imgBuf[0] === 0x52 && imgBuf[1] === 0x49 && imgBuf[2] === 0x46 && imgBuf[3] === 0x46 &&
      imgBuf[8] === 0x57 && imgBuf[9] === 0x45 && imgBuf[10] === 0x42 && imgBuf[11] === 0x50
    ) {
      verifiedFormat = 'webp';
    }
    if (!verifiedFormat) {
      return res.status(400).json({ success: false, error: 'Invalid binary image header. Only authentic JPEG, PNG, or WebP files are allowed.' });
    }

    const detectedMime = `image/${verifiedFormat}`;
    const dataUri = `data:${detectedMime};base64,${imgBuf.toString('base64')}`;
    const safeStudentSlug = sanitizeStudentAssetSlug(studentId) || 'student';

    const uploadRes = await cloudinary.uploader.upload(dataUri, {
      folder: `hrta_student_doubts/${safeStudentSlug}`,
      resource_type: 'image',
      allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
      type: 'authenticated',
      access_mode: 'authenticated'
    });

    await tursoService.registerUploadedAssetForStudent(uploadRes.public_id, studentId, detectedMime);

    const signedUrl = cloudinary.url(uploadRes.public_id, {
      secure: true,
      sign_url: true,
      type: 'authenticated',
      expires_at: Math.floor(Date.now() / 1000) + 3600
    });

    return res.json({
      success: true,
      publicId: uploadRes.public_id,
      signedUrl: signedUrl,
      format: uploadRes.format
    });
  } catch (err) {
    console.error('[AI Routes] Image upload error:', err.message);
    return res.status(500).json({ success: false, error: 'Failed to process image upload.' });
  }
});

/**
 * POST /api/ai/chat
 * Primary text & image HRTA AI doubt solver endpoint with automatic Turso persistence
 */
router.post('/chat', async (req, res) => {
  const studentId = getStudentId(req);
  const userRole = req.role || req.user?.role;
  let reservedDateKey = null;

  try {
    const { messages, message, conversationId, subject, images, attachments, batchId, turnstileToken, 'cf-turnstile-response': cfResponse } = req.body || {};
    const targetBatch = batchId || req.headers['x-batch-id'] || null;
    
    // Validate security challenge if provided
    const rawChallengeToken = turnstileToken || cfResponse;
    const clientIp = req.realIp || req.ip || req.socket?.remoteAddress;
    const isChallengeValid = await verifyTurnstileIfPresent(rawChallengeToken, clientIp);
    if (!isChallengeValid) {
      return res.status(403).json({
        success: false,
        error: 'Security challenge verification failed. Please refresh and try again.'
      });
    }

    if (studentId && !isTursoConfigured) {
      return res.status(503).json({
        success: false,
        error: 'AI history storage is temporarily unavailable. Your doubt was not submitted.'
      });
    }

    if (conversationId !== undefined && conversationId !== null && conversationId !== '' && !CONVERSATION_ID_RE.test(String(conversationId).trim())) {
      return res.status(400).json({
        success: false,
        error: 'Invalid conversation identifier.'
      });
    }

    // Handle single string message payload or messages array payload
    let chatMessages = messages;
    if (!chatMessages && message) {
      chatMessages = [{ role: 'user', content: message }];
    }

    if (!chatMessages || !Array.isArray(chatMessages) || chatMessages.length === 0 || chatMessages.length > 50) {
      return res.status(400).json({
        success: false,
        error: 'Please provide a valid question or message (1-50 turns).'
      });
    }

    // Input validation: Enforce message length limit across both string and multimodal array content
    const lastMsgRaw = chatMessages[chatMessages.length - 1]?.content || '';
    const lastMsg = extractMessageText(lastMsgRaw);
    if (lastMsg.trim().length > 2500) {
      return res.status(400).json({
        success: false,
        error: 'Message length exceeds maximum limit of 2500 characters.'
      });
    }

    // SEC-HIGH-001: Pre-LLM Guardrail + strict user-role enforcement (blocks assistant role spoofing)
    for (const msg of chatMessages) {
      const roleNormalized = String(msg?.role || '').trim().toLowerCase();
      if (roleNormalized !== 'user') {
        return res.status(400).json({
          success: false,
          error: 'Only user turns may be submitted; prior assistant responses are loaded server-side.'
        });
      }
      const turnText = extractMessageText(msg?.content);
      if (turnText.length > 5000) {
        return res.status(400).json({
          success: false,
          error: 'Individual message turn exceeds maximum character length.'
        });
      }
      const guardrail = sanitizeAndGuardrailCheck(msg?.content);
      if (!guardrail.safe) {
        return res.status(400).json({
          success: false,
          error: guardrail.reason,
          blockedByGuardrail: true
        });
      }
    }

    const isAdmin = isAdminRole(userRole);
    const callerOwnershipIds = studentId ? await getCandidateStudentIds(req) : [];

    // Reconstruct authoritative multi-turn history from Turso when continuing a saved conversation
    let authoritativeHistory = [];
    if (conversationId && studentId && callerOwnershipIds.length > 0) {
      try {
        const storedMsgs = await tursoService.getMessagesForStudentConversation(String(conversationId).trim(), callerOwnershipIds);
        if (Array.isArray(storedMsgs) && storedMsgs.length > 0) {
          authoritativeHistory = storedMsgs
            .slice(-20)
            .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
            .map((m) => ({ role: m.role, content: m.content }));
        }
      } catch (_) {}
    }
    const llmMessages = [...authoritativeHistory, ...chatMessages.slice(-4).map((m) => ({ role: 'user', content: m.content }))];

    // Reject unverified or non-owned remote image URLs & enforce magic-byte verification on base64 images
    const configuredCloud = String(process.env.CLOUDINARY_CLOUD_NAME || '').trim();
    const rawImagesList = Array.isArray(images) ? images : [];
    const ownershipIds = callerOwnershipIds;

    const safeImages = [];
    for (const img of rawImagesList) {
      if (safeImages.length >= 3) break;
      if (typeof img !== 'string') continue;
      const t = img.trim();
      if (/^data:/i.test(t)) {
        const imgCheck = validateSafeImageDataUrl(t, { minBytes: 12, maxBytes: 8_500_000, allowGif: false });
        if (imgCheck.valid && ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(imgCheck.mimeType)) {
          safeImages.push(imgCheck.dataUri);
        }
        continue;
      }
      const parsedAsset = parseCloudinaryAssetPath(t, configuredCloud);
      if (!parsedAsset || parsedAsset.resourceType !== 'image') continue;
      if (!isAdmin) {
        if (!studentId || ownershipIds.length === 0) continue;
        const publicIdNoExt = parsedAsset.publicIdWithExt.replace(/\.(?:jpe?g|png|webp)$/i, '');
        const isOwned = await tursoService.isAssetOwnedByStudent(publicIdNoExt, ownershipIds);
        if (!isOwned) continue;
      }
      safeImages.push(t);
    }
    if (Array.isArray(images) && images.length > 0 && safeImages.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Only authenticated Cloudinary image URLs owned by your account or verified raster JPEG/PNG/WebP uploads are accepted.'
      });
    }

    // SEC-MED-002: Enforce durable per-student daily quota BEFORE expensive LLM execution
    let reservation = null;

    if (!isAdmin) {
      if (!studentId) {
        return res.status(401).json({
          success: false,
          error: 'Authentication required. Please log in as a student to access HRTA AI.'
        });
      }

      reservation = await checkAndReserveQuota(studentId, userRole, req.app?.locals?.supabaseAdmin, targetBatch, req);
      if (!reservation || !reservation.allowed) {
        return res.status(reservation?.status || (reservation?.disabled ? 403 : 429)).json({
          success: false,
          error: reservation?.error || 'Daily HRTA AI quota limit reached. Access resets at 12:00 AM IST.',
          disabled: !!reservation?.disabled,
          quotaExceeded: !!reservation?.quotaExceeded,
          isLocked: !!reservation?.isLocked,
          burstLimited: !!reservation?.burstLimited,
          hourlyLimited: !!reservation?.hourlyLimited,
          retryAfterSeconds: reservation?.retryAfterSeconds,
          lockUntil: reservation?.lockUntil,
          remainingCooldownSeconds: reservation?.remainingCooldownSeconds,
          limit: reservation?.limit,
          used: reservation?.used,
          remaining: reservation?.remaining
        });
      }
      reservedDateKey = reservation.dateKey;
    }

    // Process AI Response (GUARANTEED: NEVER reaches LLM if limit exceeded or unreserved)
    let result;
    let releaseOutcome = null;
    try {
      result = await aiService.chat({
        messages: llmMessages,
        subject: subject || 'General',
        images: safeImages
      });
    } catch (llmErr) {
      if (studentId && !isAdmin && reservation) {
        await releaseReservation(
          studentId,
          false,
          reservedDateKey,
          reservation?.actualStudentId,
          req.app?.locals?.supabaseAdmin,
          reservation?.used || 0,
          reservation?.limit || 0,
          reservation?.candidateKeys || [],
          reservation?.existingDailyQuota ?? null,
          reservation?.sinceTimestamp || null
        );
      }
      throw llmErr;
    }

    // Deduct quota ONLY when LLM returned an actual answer (never charge students on provider errors)
    const llmSucceeded = Boolean(result && result.success && result.message);
    if (studentId && !isAdmin && reservation) {
      releaseOutcome = await releaseReservation(
        studentId,
        llmSucceeded,
        reservedDateKey,
        reservation?.actualStudentId,
        req.app?.locals?.supabaseAdmin,
        reservation?.used || 0,
        reservation?.limit || 0,
        reservation?.candidateKeys || [],
        reservation?.existingDailyQuota ?? null,
        reservation?.sinceTimestamp || null
      );
    }

    // Auto-persist question and response to Turso if authenticated student
    if (studentId && llmSucceeded) {
      try {
        const targetCandidateIds = Array.from(new Set([
          reservation?.actualStudentId,
          studentId,
          ...(reservation?.candidateKeys || [])
        ].filter(Boolean)));
        const userPrompt = typeof lastMsg === 'string' ? lastMsg : 'Image Doubt Question';
        const saveRes = await tursoService.addMessagePairForStudentConversation(
          conversationId,
          {
            userContent: userPrompt,
            aiContent: result.message,
            modelUsed: result.modelUsed || 'HRTA AI Core',
            attachments: attachments || []
          },
          targetCandidateIds
        );

        if (saveRes?.conversationId) {
          result.conversationId = saveRes.conversationId;
        }
      } catch (saveErr) {
        console.warn('[AI Routes] Notice: Conversation persistence skipped:', saveErr.message);
      }
    }

    // Attach real-time batch and quota statistics (including immediate 5h lockout on final allowed question)
    if (reservation && reservation.limit !== undefined) {
      const updatedUsed = releaseOutcome?.updatedUsed ?? ((reservation.used || 0) + (llmSucceeded ? 1 : 0));
      result.quota = {
        accessGranted: true,
        disabled: false,
        limit: reservation.limit,
        used: updatedUsed,
        remaining: Math.max(0, reservation.limit - updatedUsed),
        isLocked: Boolean(releaseOutcome?.isLocked),
        lockUntil: releaseOutcome?.lockUntil || null,
        remainingCooldownSeconds: releaseOutcome?.remainingCooldownSeconds || 0
      };
    }
    if (targetBatch) {
      result.batchId = targetBatch;
    }

    return res.json(result);
  } catch (err) {
    console.error('[AI Routes] Chat error:', err.message);
    return res.status(500).json({
      success: false,
      error: 'HRTA AI is temporarily busy. Please try again in a moment.'
    });
  }
});

/**
 * Common handler for POST /api/ai/doubt-solver and POST /api/ai/solve-doubt
 * Legacy & Direct API backward-compatible endpoints
 */
async function handleDoubtSolverRequest(req, res) {
  const studentId = getStudentId(req);
  const userRole = req.role || req.user?.role;
  const isAdmin = isAdminRole(userRole);
  let reservation = null;
  let reservedDateKey = null;

  try {
    const { promptText, base64Image, mimeType, subject, batchId, turnstileToken, 'cf-turnstile-response': cfResponse } = req.body || {};
    const targetBatch = batchId || req.headers['x-batch-id'] || null;

    // Validate security challenge if provided
    const rawChallengeToken = turnstileToken || cfResponse;
    const clientIp = req.realIp || req.ip || req.socket?.remoteAddress;
    const isChallengeValid = await verifyTurnstileIfPresent(rawChallengeToken, clientIp);
    if (!isChallengeValid) {
      return res.status(403).json({
        success: false,
        error: 'Security challenge verification failed. Please refresh and try again.'
      });
    }

    if (!promptText && !base64Image) {
      return res.status(400).json({
        success: false,
        error: 'Please provide either text doubt prompt or an image.'
      });
    }

    if (typeof promptText === 'string' && promptText.trim().length > 2500) {
      return res.status(400).json({
        success: false,
        error: 'Message length exceeds maximum limit of 2500 characters.'
      });
    }

    if (base64Image !== undefined && base64Image !== null && base64Image !== '') {
      if (typeof base64Image !== 'string') {
        return res.status(400).json({
          success: false,
          error: 'Invalid image payload format.'
        });
      }
      if (base64Image.length > 7_000_000) {
        return res.status(413).json({
          success: false,
          error: 'Uploaded image exceeds maximum 5 MB limit.'
        });
      }
      const ALLOWED_AI_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
      const normalizedMime = String(mimeType || '').trim().toLowerCase().split(';')[0];
      if (normalizedMime && !ALLOWED_AI_IMAGE_MIMES.has(normalizedMime)) {
        return res.status(400).json({
          success: false,
          error: 'Unsupported image format. Allowed: PNG, JPEG, WEBP.'
        });
      }
      const trimmedB64 = base64Image.trim();
      const candidateDataUri = /^data:/i.test(trimmedB64)
        ? trimmedB64
        : `data:${normalizedMime || 'image/png'};base64,${trimmedB64}`;
      const magicCheck = validateSafeImageDataUrl(candidateDataUri, { minBytes: 12, maxBytes: 7_000_000, allowGif: false });
      if (!magicCheck.valid || !ALLOWED_AI_IMAGE_MIMES.has(magicCheck.mimeType)) {
        return res.status(400).json({
          success: false,
          error: magicCheck.error || 'Invalid or unsupported embedded image payload (magic-byte check failed).'
        });
      }
    }

    if (typeof promptText === 'string' && promptText.trim()) {
      const guardrail = sanitizeAndGuardrailCheck(promptText);
      if (!guardrail.safe) {
        return res.status(400).json({
          success: false,
          error: guardrail.reason,
          blockedByGuardrail: true
        });
      }
    }

    // SEC-MED-002: Enforce durable per-student daily quota BEFORE expensive LLM execution
    if (!isAdmin) {
      if (!studentId) {
        return res.status(401).json({
          success: false,
          error: 'Authentication required. Please log in as a student to access HRTA AI.'
        });
      }

      reservation = await checkAndReserveQuota(studentId, userRole, req.app?.locals?.supabaseAdmin, targetBatch, req);
      if (!reservation || !reservation.allowed) {
        return res.status(reservation?.status || (reservation?.disabled ? 403 : 429)).json({
          success: false,
          error: reservation?.error || 'Daily HRTA AI quota limit reached. Access resets at 12:00 AM IST.',
          disabled: !!reservation?.disabled,
          quotaExceeded: !!reservation?.quotaExceeded,
          isLocked: !!reservation?.isLocked,
          burstLimited: !!reservation?.burstLimited,
          hourlyLimited: !!reservation?.hourlyLimited,
          retryAfterSeconds: reservation?.retryAfterSeconds,
          lockUntil: reservation?.lockUntil,
          remainingCooldownSeconds: reservation?.remainingCooldownSeconds,
          limit: reservation?.limit,
          used: reservation?.used,
          remaining: reservation?.remaining
        });
      }
      reservedDateKey = reservation.dateKey;
    }

    let result;
    let releaseOutcome = null;
    try {
      result = await aiService.solveDoubt({
        promptText,
        base64Image,
        mimeType,
        subject
      });
    } catch (llmErr) {
      if (studentId && !isAdmin && reservation) {
        await releaseReservation(
          studentId,
          false,
          reservedDateKey,
          reservation?.actualStudentId,
          req.app?.locals?.supabaseAdmin,
          reservation?.used || 0,
          reservation?.limit || 0,
          reservation?.candidateKeys || [],
          reservation?.existingDailyQuota ?? null,
          reservation?.sinceTimestamp || null
        );
      }
      throw llmErr;
    }

    // Check if the request actually succeeded before releasing reservation
    const llmSucceeded = Boolean(result && result.success && result.solution);
    if (studentId && !isAdmin && reservation) {
      releaseOutcome = await releaseReservation(
        studentId,
        llmSucceeded,
        reservedDateKey,
        reservation?.actualStudentId,
        req.app?.locals?.supabaseAdmin,
        reservation?.used || 0,
        reservation?.limit || 0,
        reservation?.candidateKeys || [],
        reservation?.existingDailyQuota ?? null,
        reservation?.sinceTimestamp || null
      );
    }

    if (reservation && reservation.limit !== undefined) {
      const updatedUsed = releaseOutcome?.updatedUsed ?? ((reservation.used || 0) + (llmSucceeded ? 1 : 0));
      result.quota = {
        accessGranted: true,
        disabled: false,
        limit: reservation.limit,
        used: updatedUsed,
        remaining: Math.max(0, reservation.limit - updatedUsed),
        isLocked: Boolean(releaseOutcome?.isLocked),
        lockUntil: releaseOutcome?.lockUntil || null,
        remainingCooldownSeconds: releaseOutcome?.remainingCooldownSeconds || 0
      };
    }

    return res.json(result);
  } catch (err) {
    console.error('[AI Routes] Doubt solver error:', err.message);
    return res.status(500).json({
      success: false,
      error: 'Failed to process AI doubt solver request.'
    });
  }
}

router.post('/doubt-solver', handleDoubtSolverRequest);
router.post('/solve-doubt', handleDoubtSolverRequest);

/**
 * POST /api/ai/proctoring-report
 */
router.post('/proctoring-report', async (req, res) => {
  try {
    const callerRole = req.role || req.user?.role;
    if (!isAdminRole(callerRole)) {
      return res.status(403).json({
        success: false,
        error: 'Access denied: Administrator privileges are required to generate proctoring reports.'
      });
    }

    const { studentName, examTitle, events, riskScore, riskLevel } = req.body || {};
    const report = await aiService.generateProctoringReport({
      studentName,
      examTitle,
      events: Array.isArray(events) ? events.slice(0, 100) : [],
      riskScore,
      riskLevel
    });
    return res.status(report?.aiUnavailable ? 503 : 200).json(report);
  } catch (err) {
    console.error('[AI Routes] Proctoring report error:', err.message);
    return res.status(500).json({
      success: false,
      error: 'Failed to generate proctoring report.'
    });
  }
});

/**
 * ADMIN AI QUOTA GOVERNANCE ENDPOINTS
 * Allows Superadmin to configure quotas, inspect 5-hour lockouts, and perform 1-click resets
 * Fully backed by PostgreSQL (student_ai_quotas & batch_policies) to survive restarts
 */
router.get('/admin/quotas', async (req, res) => {
  try {
    const userRole = req.role || req.user?.role;
    if (!isAdminRole(userRole)) {
      return res.status(403).json({ success: false, error: 'Access denied: Administrator role required.' });
    }

    const supabaseAdmin = req.app?.locals?.supabaseAdmin;
    const now = Date.now();
    const limit = Math.min(200, Math.max(1, parseInt(req.query?.limit, 10) || 100));
    const offset = Math.max(0, parseInt(req.query?.offset, 10) || 0);
    const currentDefault = await getGlobalDefaultQuota(supabaseAdmin);
    const lockedStudentsMap = new Map();
    const studentOverridesMap = new Map();
    const batchOverridesMap = new Map();

    if (supabaseAdmin) {
      const [dbLocksRes, dbQuotasRes, dbPolicyOverridesRes, dbBatchPoliciesRes] = await Promise.all([
        supabaseAdmin
          .from('student_ai_quotas')
          .select('student_id, daily_quota, queries_used, is_locked, locked_until, lock_reason, updated_at')
          .eq('is_locked', true)
          .gt('locked_until', new Date().toISOString())
          .order('student_id', { ascending: true })
          .range(offset, offset + limit - 1)
          .then((r) => r.data || [])
          .catch(() => []),
        supabaseAdmin
          .from('student_ai_quotas')
          .select('student_id, daily_quota')
          .not('daily_quota', 'is', null)
          .order('student_id', { ascending: true })
          .range(offset, offset + limit - 1)
          .then((r) => r.data || [])
          .catch(() => []),
        supabaseAdmin
          .from('student_policy_overrides')
          .select('student_id, ai_daily_limit, ai_chat_enabled')
          .order('student_id', { ascending: true })
          .range(offset, offset + limit - 1)
          .then((r) => r.data || [])
          .catch(() => []),
        supabaseAdmin
          .from('batch_policies')
          .select('batch_id, ai_daily_limit, ai_chat_enabled')
          .not('ai_daily_limit', 'is', null)
          .then((r) => r.data || [])
          .catch(() => [])
      ]);

      for (const row of dbLocksRes) {
        const lockUntilMs = new Date(row.locked_until).getTime();
        if (Number.isFinite(lockUntilMs) && lockUntilMs > now) {
          lockedStudentsMap.set(row.student_id, {
            studentId: row.student_id,
            lockedAt: row.updated_at || new Date().toISOString(),
            lockUntil: row.locked_until,
            remainingCooldownSeconds: Math.ceil((lockUntilMs - now) / 1000),
            limit: row.daily_quota ?? currentDefault,
            used: row.queries_used ?? row.daily_quota ?? currentDefault,
            reason: row.lock_reason || 'Daily AI question quota exhausted (Locked until 12:00 AM IST)'
          });
        }
      }

      for (const o of dbPolicyOverridesRes) {
        if (o.ai_chat_enabled === false) {
          studentOverridesMap.set(o.student_id, 0);
        } else if (o.ai_daily_limit !== null && o.ai_daily_limit !== undefined) {
          studentOverridesMap.set(o.student_id, o.ai_daily_limit);
        }
      }

      for (const q of dbQuotasRes) {
        studentOverridesMap.set(q.student_id, q.daily_quota);
      }

      for (const bp of dbBatchPoliciesRes) {
        const lim = bp.ai_chat_enabled === false ? 0 : bp.ai_daily_limit;
        batchOverridesMap.set(bp.batch_id, lim);
      }
    }

    const validOverrideUuids = Array.from(studentOverridesMap.keys()).filter((id) => UUID_REGEX.test(id));
    const validLockedUuids = Array.from(lockedStudentsMap.keys()).filter((id) => UUID_REGEX.test(id));
    const pagedStudentIds = Array.from(new Set([...validOverrideUuids, ...validLockedUuids])).slice(0, limit);

    const studentMetaMap = new Map();
    if (pagedStudentIds.length > 0 && supabaseAdmin) {
      try {
        const { data: studentsInfo } = await supabaseAdmin
          .from('students')
          .select('id, application_id, roll_no, full_name')
          .in('id', pagedStudentIds);
        if (Array.isArray(studentsInfo)) {
          studentsInfo.forEach((s) => studentMetaMap.set(s.id, s));
        }
      } catch (_) {}
    }

    const lockedStudentsList = Array.from(lockedStudentsMap.values()).map((lock) => {
      const meta = studentMetaMap.get(lock.studentId);
      return {
        ...lock,
        studentName: decryptStudentFieldSafe(meta?.full_name) || 'Candidate',
        applicationId: meta?.application_id || lock.studentId,
        rollNumber: meta?.roll_no || ''
      };
    });

    const studentOverridesList = [];
    for (const [studentId, limit] of studentOverridesMap.entries()) {
      const meta = studentMetaMap.get(studentId);
      studentOverridesList.push({
        studentId,
        limit,
        applicationId: meta?.application_id || studentId,
        studentName: decryptStudentFieldSafe(meta?.full_name) || 'Candidate',
        rollNumber: meta?.roll_no || ''
      });
    }

    const validBatchIds = Array.from(batchOverridesMap.keys()).filter((id) => UUID_REGEX.test(id));
    const batchMetaMap = new Map();
    if (validBatchIds.length > 0 && supabaseAdmin) {
      try {
        const { data: batchesInfo } = await supabaseAdmin
          .from('batches')
          .select('id, title')
          .in('id', validBatchIds);
        if (Array.isArray(batchesInfo)) {
          batchesInfo.forEach((b) => batchMetaMap.set(b.id, b.title));
        }
      } catch (_) {}
    }

    const batchOverridesList = [];
    for (const [batchId, limit] of batchOverridesMap.entries()) {
      batchOverridesList.push({
        batchId,
        limit,
        batchTitle: batchMetaMap.get(batchId) || `Batch ${batchId.slice(0, 8)}`
      });
    }

    return res.json({
      success: true,
      defaultDailyQuota: currentDefault,
      lockedStudents: lockedStudentsList,
      studentOverrides: studentOverridesList,
      batchOverrides: batchOverridesList,
      pagination: {
        limit,
        offset,
        returnedLocks: lockedStudentsList.length,
        returnedOverrides: studentOverridesList.length
      }
    });
  } catch (err) {
    console.error('[AI Routes] Admin get quotas error:', err.message);
    return res.status(500).json({ success: false, error: 'Failed to fetch AI quotas.' });
  }
});

router.post('/admin/quotas', requireAiStepUp2FA, requireAiAuditReason, async (req, res) => {
  try {
    const userRole = req.role || req.user?.role;
    if (!isSuperAdminRole(userRole)) {
      return res.status(403).json({ success: false, error: 'Access denied: Superadmin privileges required.' });
    }

    const supabaseAdmin = req.app?.locals?.supabaseAdmin;
    const { newDefaultQuota, batchId, batchLimit } = req.body || {};

    if (newDefaultQuota !== undefined) {
      const parsedDefault = Number(newDefaultQuota);
      if (!Number.isFinite(parsedDefault) || parsedDefault < 1 || parsedDefault > 10000) {
        return res.status(400).json({ success: false, error: 'newDefaultQuota must be a positive number between 1 and 10000.' });
      }
      if (supabaseAdmin) {
        const { error } = await supabaseAdmin
          .from('system_policies')
          .upsert({
            id: 'GLOBAL_DEFAULT',
            ai_daily_limit: Math.floor(parsedDefault),
            ai_chat_enabled: true,
            updated_at: new Date().toISOString()
          }, { onConflict: 'id' });
        if (error) {
          return res.status(500).json({ success: false, error: 'Failed to persist global default AI quota.' });
        }
      }
      await invalidateGlobalPolicyCache();
      await invalidateAccessPolicyCache();
    }

    if (batchId && batchLimit !== undefined) {
      const cleanBatchId = String(batchId).trim();
      if (!UUID_REGEX.test(cleanBatchId)) {
        return res.status(400).json({ success: false, error: 'Invalid batchId format.' });
      }
      const parsedLimit = batchLimit !== null && batchLimit !== '' ? Number(batchLimit) : null;
      if (parsedLimit === null || parsedLimit === -1) {
        if (supabaseAdmin) {
          const { error } = await supabaseAdmin
            .from('batch_policies')
            .delete()
            .eq('batch_id', cleanBatchId);
          if (error) {
            return res.status(500).json({ success: false, error: 'Failed to remove batch AI policy override.' });
          }
        }
      } else {
        if (!Number.isFinite(parsedLimit) || parsedLimit < 0 || parsedLimit > 10000) {
          return res.status(400).json({ success: false, error: 'batchLimit must be between 0 and 10000.' });
        }
        if (supabaseAdmin) {
          const { error } = await supabaseAdmin
            .from('batch_policies')
            .upsert({
              batch_id: cleanBatchId,
              ai_daily_limit: Math.floor(parsedLimit),
              ai_chat_enabled: parsedLimit > 0,
              updated_at: new Date().toISOString()
            }, { onConflict: 'batch_id' });
          if (error) {
            return res.status(500).json({ success: false, error: 'Failed to persist batch AI quota.' });
          }
        }
      }
      await invalidateAccessPolicyCache();
    }

    const updatedDefault = await getGlobalDefaultQuota(supabaseAdmin);
    if (supabaseAdmin && !supabaseAdmin.isStub) {
      Promise.resolve(auditLogQueue.enqueue({
        eventType: 'AI_QUOTA_GOVERNANCE_UPDATED',
        description: `Superadmin (${userRole}) updated AI quotas: default=${newDefaultQuota ?? 'unchanged'}, batchId=${batchId || 'none'}, batchLimit=${batchLimit ?? 'unchanged'}`,
        userId: req.user?.id || null,
        ip: req.realIp || req.ip || 'Unknown',
        userAgent: req.headers['user-agent'] || 'AdminConsole'
      }, supabaseAdmin)).catch(() => {});
    }

    return res.json({
      success: true,
      message: 'AI Quotas updated and persisted successfully.',
      defaultDailyQuota: updatedDefault
    });
  } catch (err) {
    console.error('[AI Routes] Admin update quotas error:', err.message);
    return res.status(500).json({ success: false, error: 'Failed to update AI quotas.' });
  }
});

router.post('/admin/quotas/override', requireAiStepUp2FA, requireAiAuditReason, async (req, res) => {
  try {
    const userRole = req.role || req.user?.role;
    if (!isSuperAdminRole(userRole)) {
      return res.status(403).json({ success: false, error: 'Access denied: Superadmin privileges required.' });
    }

    const supabaseAdmin = req.app?.locals?.supabaseAdmin;
    const { studentId, limit } = req.body || {};
    if (!studentId) {
      return res.status(400).json({ success: false, error: 'Candidate Identifier (ID, Roll Number, or Application ID) is required.' });
    }

    let studentCtx = null;
    if (supabaseAdmin) {
      studentCtx = await resolveStudentContext(studentId, supabaseAdmin);
    }

    const resolvedUuid = studentCtx?.id || (UUID_REGEX.test(studentId) ? studentId : null);
    if (!resolvedUuid) {
      return res.status(404).json({ success: false, error: `Candidate "${studentId}" not found in database records.` });
    }

    const parsedLimit = limit !== null && limit !== undefined && limit !== '' ? Number(limit) : null;

    if (parsedLimit === null || parsedLimit === -1) {
      if (supabaseAdmin) {
        await supabaseAdmin
          .from('student_ai_quotas')
          .update({ daily_quota: null, updated_at: new Date().toISOString() })
          .eq('student_id', resolvedUuid);
        // Preserve unrelated student policy overrides (exams/assignments/materials/proctoring) — null AI columns only
        await supabaseAdmin
          .from('student_policy_overrides')
          .update({ ai_daily_limit: null, ai_chat_enabled: null, updated_at: new Date().toISOString() })
          .eq('student_id', resolvedUuid);
      }
      await invalidateAccessPolicyCache(resolvedUuid);
      if (supabaseAdmin && !supabaseAdmin.isStub) {
        Promise.resolve(auditLogQueue.enqueue({
          eventType: 'AI_STUDENT_QUOTA_OVERRIDE_REMOVED',
          description: `Superadmin removed AI quota override for candidate=${resolvedUuid}`,
          userId: req.user?.id || null,
          ip: req.realIp || req.ip || 'Unknown',
          userAgent: req.headers['user-agent'] || 'AdminConsole'
        }, supabaseAdmin)).catch(() => {});
      }

      return res.json({
        success: true,
        message: `Quota override removed for candidate ${studentCtx?.full_name || studentId}.`
      });
    }

    if (!Number.isFinite(parsedLimit) || parsedLimit < 0 || parsedLimit > 10000) {
      return res.status(400).json({ success: false, error: 'Quota limit must be between 0 and 10000.' });
    }

    const cleanLimit = Math.floor(parsedLimit);
    if (supabaseAdmin) {
      const { error: qErr } = await supabaseAdmin
        .from('student_ai_quotas')
        .upsert({
          student_id: resolvedUuid,
          daily_quota: cleanLimit,
          updated_at: new Date().toISOString()
        }, { onConflict: 'student_id' });
      if (qErr) {
        return res.status(500).json({ success: false, error: 'Failed to persist student AI quota override.' });
      }

      await supabaseAdmin
        .from('student_policy_overrides')
        .upsert({
          student_id: resolvedUuid,
          ai_daily_limit: cleanLimit,
          ai_chat_enabled: cleanLimit > 0,
          updated_at: new Date().toISOString()
        }, { onConflict: 'student_id' });
    }
    await invalidateAccessPolicyCache(resolvedUuid);
    if (supabaseAdmin && !supabaseAdmin.isStub) {
      Promise.resolve(auditLogQueue.enqueue({
        eventType: 'AI_STUDENT_QUOTA_OVERRIDE_UPDATED',
        description: `Superadmin set AI quota override limit=${cleanLimit} for candidate=${resolvedUuid}`,
        userId: req.user?.id || null,
        ip: req.realIp || req.ip || 'Unknown',
        userAgent: req.headers['user-agent'] || 'AdminConsole'
      }, supabaseAdmin)).catch(() => {});
    }

    return res.json({
      success: true,
      message: `Quota limit of ${cleanLimit} questions/day successfully saved for candidate ${studentCtx?.full_name || studentId} (${studentCtx?.application_id || studentId}).`,
      resolvedUuid,
      studentName: studentCtx?.full_name,
      applicationId: studentCtx?.application_id,
      limit: cleanLimit
    });
  } catch (err) {
    console.error('[AI Routes] Admin student override error:', err.message);
    return res.status(500).json({ success: false, error: 'Failed to set student override.' });
  }
});

router.post('/admin/quotas/reset-student', requireAiStepUp2FA, requireAiAuditReason, async (req, res) => {
  try {
    const userRole = req.role || req.user?.role;
    if (!isSuperAdminRole(userRole)) {
      return res.status(403).json({ success: false, error: 'Access denied: Superadmin privileges required.' });
    }

    const supabaseAdmin = req.app?.locals?.supabaseAdmin;
    const { studentId } = req.body || {};
    if (!studentId) {
      return res.status(400).json({ success: false, error: 'Candidate Identifier is required.' });
    }

    let studentCtx = null;
    if (supabaseAdmin) {
      studentCtx = await resolveStudentContext(studentId, supabaseAdmin);
    }

    const resolvedUuid = studentCtx?.id || (UUID_REGEX.test(studentId) ? studentId : null);
    if (!resolvedUuid) {
      return res.status(404).json({ success: false, error: `Candidate "${studentId}" not found in database records.` });
    }

    const keysToClear = [
      resolvedUuid,
      studentId,
      studentCtx?.application_id,
      studentCtx?.roll_number,
      studentCtx?.roll_no,
      studentCtx?.email
    ].filter(Boolean);

    const resetIso = new Date().toISOString();
    const todayDateStr = getIstDateString(Date.parse(resetIso));
    const resetMarker = formatResetMarker(resetIso);

    await clearDistributedStudentLock(resolvedUuid, todayDateStr);
    await clearStudentQuotaLocalState(keysToClear, todayDateStr);
    await setStudentResetTimestamp(resolvedUuid, todayDateStr, resetIso);

    if (supabaseAdmin && UUID_REGEX.test(resolvedUuid)) {
      const { error: dbErr } = await supabaseAdmin
        .from('student_ai_quotas')
        .upsert({
          student_id: resolvedUuid,
          is_locked: false,
          locked_until: null,
          queries_used: 0,
          lock_reason: resetMarker,
          last_reset_date: todayDateStr,
          updated_at: resetIso
        }, { onConflict: 'student_id' });
      if (dbErr) {
        return res.status(500).json({ success: false, error: 'Failed to persist student quota reset.' });
      }
    }

    if (studentCtx?.email) {
      dispatchQuotaEmail(req, studentCtx.email, studentCtx.full_name, 'RESET');
    }
    if (supabaseAdmin && !supabaseAdmin.isStub) {
      Promise.resolve(auditLogQueue.enqueue({
        eventType: 'AI_STUDENT_QUOTA_RESET',
        description: `Superadmin reset AI quota lock for candidate=${resolvedUuid}`,
        userId: req.user?.id || null,
        ip: req.realIp || req.ip || 'Unknown',
        userAgent: req.headers['user-agent'] || 'AdminConsole'
      }, supabaseAdmin)).catch(() => {});
    }

    return res.json({
      success: true,
      message: `Candidate ${studentCtx?.full_name || studentId} (${studentCtx?.application_id || studentId}) AI lock successfully lifted and quota reset!`
    });
  } catch (err) {
    console.error('[AI Routes] Admin reset student error:', err.message);
    return res.status(500).json({ success: false, error: 'Failed to reset student AI quota.' });
  }
});

export default router;
