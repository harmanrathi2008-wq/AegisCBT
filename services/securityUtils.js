/**
 * HRTA AEGIS — Shared Zero-Trust Security Utilities
 * Pure, dependency-free helpers shared across Express routes, middlewares, and services.
 */

import crypto from 'crypto';
import path from 'path';
import { isUnsafeUriAttributeValue, runLinearTagSanitizer } from '../src/lib/htmlTagSanitizer.js';

const ADMIN_ROLES = new Set(['admin', 'super_admin', 'superadmin', 'master']);

/**
 * Escapes HTML special characters to prevent Reflected XSS and HTML injection in emails/pages.
 */
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\//g, '&#x2F;');
}

/**
 * Sanitizes an untrusted value before interpolating into a PostgREST `.or(...)` filter string.
 * Strips PostgREST logic/grouping delimiters (commas, parentheses, asterisks, control chars,
 * double quotes, backslashes) so user input can never inject additional filter predicates.
 */
export function sanitizePostgrestValue(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/[,()*"'\\;]/g, '')
    .trim();
}

/**
 * Redacts sensitive tokens, OTPs, TOTP secrets, and credentials from console/log strings.
 */
export function redactSensitiveLogString(input) {
  if (typeof input !== 'string') return input;
  return input
    .replace(/(password|otp|mfa_?secret|secret_?key|secret|token|authorization)\s*[:=]\s*['"]?([^'"\s&]+)['"]?/gi, '$1=***REDACTED***')
    .replace(/\b(OTP\s+for\s+[^:\n]+:\s*)\d{4,8}\b/gi, '$1***REDACTED***');
}

/**
 * Authoritative admin role check (rejects students, visitors, and empty roles).
 */
export function isAdminRole(role) {
  if (!role || typeof role !== 'string') return false;
  return ADMIN_ROLES.has(role.trim().toLowerCase());
}

/**
 * Resolves valid HS256 JWT signing/verification secrets exclusively from environment variables.
 * Never returns hardcoded fallback literals in production.
 */
export function getJwtCandidateSecrets(env = process.env) {
  const candidates = [
    env.JWT_SECRET,
    env.ADMIN_JWT_SECRET,
    env.SUPER_ADMIN_SECRET
  ]
    .filter((s) => typeof s === 'string' && s.trim() !== '')
    .map((s) => s.trim());

  return Array.from(new Set(candidates));
}

/**
 * Returns the primary JWT signing secret from environment variables.
 * Throws if unavailable so production never signs tokens with a hardcoded literal.
 */
export function getPrimaryJwtSecret(env = process.env) {
  const secret = (env.JWT_SECRET || env.ADMIN_JWT_SECRET || '').trim();
  if (!secret) {
    throw new Error('[SECURITY] JWT_SECRET (or ADMIN_JWT_SECRET) is required to sign session tokens.');
  }
  return secret;
}

/**
 * Constant-time string comparison using SHA-256 digests to avoid length-leak timing side channels.
 */
export function timingSafeStringEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB) && a.length === b.length;
}

/**
 * Purges an OTP entry and all of its alias lookup keys from the in-memory otpStore
 * so consuming or locking one identifier alias immediately invalidates all sibling aliases.
 */
export function purgeOtpStoreGroup(otpStore, lookupKey) {
  if (!otpStore || !lookupKey) return [];
  const entry = otpStore.get(lookupKey);
  const keysToPurge = new Set([lookupKey]);
  if (entry && Array.isArray(entry.groupKeys)) {
    for (const aliasKey of entry.groupKeys) {
      if (aliasKey) keysToPurge.add(aliasKey);
    }
  }
  for (const k of keysToPurge) {
    otpStore.delete(k);
  }
  return Array.from(keysToPurge);
}

/**
 * Verifies an in-memory OTP entry with strict purpose isolation, constant-time equality,
 * attempt tracking, max-attempt destruction, and cross-alias replay purge.
 */
export function verifyMemoryOtpEntry(
  otpStore,
  lookupKey,
  candidateOtp,
  { expectedPurpose = null, maxAttempts = 5, dbLockedOut = false } = {}
) {
  if (!otpStore || !lookupKey) {
    return { success: false, code: 'EXPIRED_OR_NOT_FOUND', purgedKeys: [] };
  }

  if (dbLockedOut) {
    const purgedKeys = purgeOtpStoreGroup(otpStore, lookupKey);
    return { success: false, code: 'MAX_ATTEMPTS_EXCEEDED', purgedKeys };
  }

  const stored = otpStore.get(lookupKey);
  if (!stored) {
    return { success: false, code: 'EXPIRED_OR_NOT_FOUND', purgedKeys: [] };
  }

  if (expectedPurpose && stored.purpose && stored.purpose !== expectedPurpose) {
    return { success: false, code: 'PURPOSE_MISMATCH', purgedKeys: [] };
  }

  if (Date.now() > stored.expiresAt) {
    const purgedKeys = purgeOtpStoreGroup(otpStore, lookupKey);
    return { success: false, code: 'EXPIRED_OR_NOT_FOUND', purgedKeys };
  }

  if ((stored.attempts || 0) >= maxAttempts) {
    const purgedKeys = purgeOtpStoreGroup(otpStore, lookupKey);
    return { success: false, code: 'MAX_ATTEMPTS_EXCEEDED', purgedKeys };
  }

  const cleanOtp = String(candidateOtp || '').trim();
  const isMatch = Boolean(cleanOtp) && timingSafeStringEqual(String(stored.otp || ''), cleanOtp);

  if (!isMatch) {
    const nextAttempts = (stored.attempts || 0) + 1;
    stored.attempts = nextAttempts;

    if (Array.isArray(stored.groupKeys)) {
      for (const aliasKey of stored.groupKeys) {
        const aliasEntry = otpStore.get(aliasKey);
        if (aliasEntry) aliasEntry.attempts = nextAttempts;
      }
    }

    if (nextAttempts >= maxAttempts) {
      const purgedKeys = purgeOtpStoreGroup(otpStore, lookupKey);
      return { success: false, code: 'MAX_ATTEMPTS_EXCEEDED', purgedKeys };
    }

    return {
      success: false,
      code: 'INVALID_CODE',
      remainingAttempts: Math.max(0, maxAttempts - nextAttempts),
      purgedKeys: []
    };
  }

  const purgedKeys = purgeOtpStoreGroup(otpStore, lookupKey);
  return { success: true, entry: stored, purgedKeys };
}

/**
 * Strict fail-closed Admin / SuperAdmin MFA gate for post-OTP verification.
 * Never leaks mfa_secret to browser, never allows browser-side MFA setup, and never
 * bypasses TOTP when Supabase lookup fails or mfa_secret is missing.
 */
export function evaluateAdminMfaGate({ adminErr = null, dbAdmin = null } = {}) {
  if (adminErr || !dbAdmin) {
    return {
      allowed: false,
      status: 503,
      code: 'MFA_VERIFICATION_UNAVAILABLE',
      error: 'Administrator MFA configuration could not be verified. Login blocked for security.'
    };
  }

  const secret = typeof dbAdmin.mfa_secret === 'string' ? dbAdmin.mfa_secret.trim() : '';
  if (!secret) {
    return {
      allowed: false,
      status: 403,
      code: 'MFA_NOT_PROVISIONED',
      error: 'Authenticator MFA is not configured in Supabase for this administrator account. Contact governance.'
    };
  }

  return {
    allowed: true,
    mfaRequired: true
  };
}

/**
 * Resolves authoritative exam login identity so candidates cannot override another
 * student's applicationId via request body or headers.
 */
export function resolveSafeExamIdentifier({ role, sessionUserId, requestedApplicationId = null }) {
  if (isAdminRole(role)) {
    return {
      targetIdentifier: requestedApplicationId || sessionUserId,
      additionalIdentifier: requestedApplicationId || null
    };
  }
  return {
    targetIdentifier: sessionUserId,
    additionalIdentifier: null
  };
}

/**
 * Strict CORS origin allowlist validator.
 * Allows Capacitor mobile origins and explicitly configured env URLs
 * (PRIMARY_DOMAIN, FRONTEND_URL, API_DOMAIN, PROCTOR_SERVICE_URL, ALLOWED_ORIGINS).
 * Also allows subdomains of PRIMARY_DOMAIN when configured.
 * Never allows wildcard third-party PaaS origins (*.pages.dev, *.vercel.app, *.netlify.app)
 * with credentials unless explicitly listed in FRONTEND_URL / API_DOMAIN / ALLOWED_ORIGINS.
 */
export function trimTrailingSlashes(value) {
  let out = String(value ?? '');
  while (out.endsWith('/')) {
    out = out.slice(0, -1);
  }
  return out;
}

export function isSafeEmailFormat(email) {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 254 || /\s/.test(trimmed)) return false;
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0 || atIdx !== trimmed.lastIndexOf('@') || atIdx === trimmed.length - 1) return false;
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  if (local.length > 64 || domain.length < 3 || domain.length > 253) return false;
  if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) return false;
  return true;
}

export function isTrustedCorsOrigin(origin, { env = process.env, isDevEnv = false } = {}) {
  if (!origin) return true; // Non-browser / same-origin requests without Origin header
  const normalizedOrigin = trimTrailingSlashes(String(origin).trim()).toLowerCase();

  const allowCapacitorOrigins = isDevEnv || String(env.ALLOW_CAPACITOR_ORIGINS || '').toLowerCase() === 'true';
  if (
    allowCapacitorOrigins &&
    (normalizedOrigin === 'capacitor://localhost' || normalizedOrigin === 'https://localhost')
  ) {
    return true;
  }

  // Explicitly configured origins via environment variables
  const configuredOrigins = [
    env.PRIMARY_DOMAIN,
    env.FRONTEND_URL,
    env.API_DOMAIN,
    env.PROCTOR_SERVICE_URL,
    ...(env.ALLOWED_ORIGINS ? String(env.ALLOWED_ORIGINS).split(',') : [])
  ]
    .filter((v) => typeof v === 'string' && v.trim() !== '' && !v.toUpperCase().includes('YOUR_DOMAIN_HERE'))
    .map((v) => trimTrailingSlashes(v.trim()).toLowerCase());

  if (configuredOrigins.includes(normalizedOrigin)) {
    return true;
  }

  // Only grant automatic expansion for apex/www of PRIMARY_DOMAIN; arbitrary wildcard subdomains require explicit opt-in.
  if (env.PRIMARY_DOMAIN && !String(env.PRIMARY_DOMAIN).toUpperCase().includes('YOUR_DOMAIN_HERE')) {
    try {
      const rootHost = new URL(String(env.PRIMARY_DOMAIN).trim()).hostname.replace(/^www\./i, '').toLowerCase();
      const originUrl = new URL(normalizedOrigin);
      const allowAllSubdomains = String(env.ALLOW_PRIMARY_DOMAIN_SUBDOMAINS || '').toLowerCase() === 'true';
      const isCanonicalHostMatch = originUrl.hostname === rootHost || originUrl.hostname === `www.${rootHost}`;
      const isSubdomainMatch = allowAllSubdomains && originUrl.hostname.endsWith(`.${rootHost}`);
      if (originUrl.protocol === 'https:' && rootHost && (isCanonicalHostMatch || isSubdomainMatch)) {
        return true;
      }
    } catch (_) {
      // Ignore malformed PRIMARY_DOMAIN
    }
  }

  // Development localhost origins allowed in non-production; *.run.app only in dev/test or when explicitly opted in
  if (isDevEnv) {
    if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalizedOrigin)) {
      return true;
    }
  }
  if (isDevEnv || String(env.ALLOW_CLOUD_RUN_PREVIEW_ORIGINS || '').toLowerCase() === 'true') {
    if (/^https:\/\/[a-z0-9.-]+\.run\.app(:\d+)?$/i.test(normalizedOrigin)) {
      return true;
    }
  }

  return false;
}

/**
 * Strips all answer keys, solutions, explanations, and option-level correctness flags
 * from an exam question before sending to a candidate.
 */
export function scrubQuestionForCandidate(q) {
  if (!q || typeof q !== 'object') return q;

  let cleanOptions = q.options;
  if (typeof cleanOptions === 'string') {
    try {
      cleanOptions = JSON.parse(cleanOptions);
    } catch (_) {}
  }

  if (Array.isArray(cleanOptions)) {
    cleanOptions = cleanOptions.map((opt) => {
      if (typeof opt === 'object' && opt !== null) {
        const {
          is_correct,
          isCorrect,
          correct,
          explanation,
          solution,
          ...safeOpt
        } = opt;
        return safeOpt;
      }
      return opt;
    });
  }

  const {
    correct_option,
    correctOption,
    correct_answer,
    correctAnswer,
    numerical_answer,
    numericalAnswer,
    solution,
    explanation,
    scoring_policy,
    image_public_id,
    ...safeQ
  } = q;

  return { ...safeQ, options: cleanOptions };
}

/**
 * Strips sensitive/admin-only exam fields before returning exam metadata to candidates.
 */
export function sanitizeExamForCandidate(exam) {
  if (!exam || typeof exam !== 'object') return exam;
  const {
    secret_code,
    secretCode,
    exam_password,
    examPassword,
    access_code,
    accessCode,
    proctor_secret,
    proctoring_secret,
    internal_notes,
    admin_notes,
    answer_key,
    solution_pdf_url,
    source_pdf_url,
    source_pdf_state,
    ...safeExam
  } = exam;
  return safeExam;
}

/**
 * Cryptographically verifies a PARTIAL exam token minted after Stage 1 (DOB / Secret Code login)
 * before allowing Stage 2 (Biometric Face Verification) to upgrade to a full examSessionToken.
 * Format: PARTIAL.<examId>.<studentId>.<timestamp>.<hmacHex>
 */
export function verifyPartialExamToken(token, expectedExamId, expectedStudentId, secret, maxAgeMs = 30 * 60 * 1000) {
  const hmacSecret = Buffer.isBuffer(secret)
    ? (secret.length > 0 ? secret : null)
    : (typeof secret === 'string' && secret.trim() ? secret.trim() : null);
  if (!token || typeof token !== 'string' || !hmacSecret) return false;
  const parts = token.trim().split('.');
  if (parts.length !== 5 || parts[0] !== 'PARTIAL') return false;

  const [, tokenExamId, tokenStudentId, timestampStr, signature] = parts;
  if (
    tokenExamId.trim() !== String(expectedExamId || '').trim() ||
    tokenStudentId.trim().toLowerCase() !== String(expectedStudentId || '').trim().toLowerCase()
  ) {
    return false;
  }

  const timestamp = Number.parseInt(timestampStr, 10);
  if (!Number.isFinite(timestamp)) return false;

  const now = Date.now();
  if (now - timestamp > maxAgeMs || timestamp > now + 5 * 60 * 1000) {
    return false;
  }

  const expectedSig = crypto
    .createHmac('sha256', hmacSecret)
    .update(`PARTIAL_STAGE_DOB:${tokenExamId}:${tokenStudentId}:${timestamp}`)
    .digest('hex');

  return timingSafeStringEqual(signature, expectedSig);
}

/**
 * Strictly validates a base64 image data URL using an allowlist of raster MIME types
 * and real binary magic-byte inspection. Blocks SVG, HTML, polyglots, empty, and oversized files.
 */
export function validateSafeImageDataUrl(imageData, { minBytes = 256, maxBytes = 5 * 1024 * 1024, allowGif = false } = {}) {
  if (!imageData || typeof imageData !== 'string') {
    return { valid: false, error: 'Image payload is required.' };
  }

  const pattern = allowGif
    ? /^data:image\/(jpeg|jpg|png|webp|gif);base64,([A-Za-z0-9+/=\r\n]+)$/i
    : /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\r\n]+)$/i;
  const match = imageData.trim().match(pattern);
  if (!match) {
    return {
      valid: false,
      error: allowGif
        ? 'Only base64-encoded JPEG, PNG, WEBP, or GIF images are accepted.'
        : 'Only base64-encoded JPEG, PNG, or WEBP camera captures are accepted.'
    };
  }

  const declared = match[1].toLowerCase();
  const base64Body = match[2].replace(/\s+/g, '');

  // Quick size bound before allocating buffer
  const approxBytes = Math.floor((base64Body.length * 3) / 4);
  if (approxBytes > maxBytes) {
    return { valid: false, error: `Image exceeds maximum size limit of ${Math.round(maxBytes / (1024 * 1024))}MB.` };
  }

  const buffer = Buffer.from(base64Body, 'base64');
  if (buffer.length < minBytes) {
    return { valid: false, error: 'Image capture is too small or corrupted.' };
  }
  if (buffer.length > maxBytes) {
    return { valid: false, error: `Image exceeds maximum size limit of ${Math.round(maxBytes / (1024 * 1024))}MB.` };
  }

  // Magic-byte inspection
  const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;
  const isWebp =
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  const gifSig = buffer.length >= 6 ? buffer.subarray(0, 6).toString('ascii') : '';
  const isGif = gifSig === 'GIF87a' || gifSig === 'GIF89a';

  if (isJpeg && (declared === 'jpeg' || declared === 'jpg')) {
    return { valid: true, ext: 'jpg', mimeType: 'image/jpeg', dataUri: `data:image/jpeg;base64,${base64Body}`, buffer };
  }
  if (isPng && declared === 'png') {
    return { valid: true, ext: 'png', mimeType: 'image/png', dataUri: `data:image/png;base64,${base64Body}`, buffer };
  }
  if (isWebp && declared === 'webp') {
    return { valid: true, ext: 'webp', mimeType: 'image/webp', dataUri: `data:image/webp;base64,${base64Body}`, buffer };
  }
  if (allowGif && isGif && declared === 'gif') {
    return { valid: true, ext: 'gif', mimeType: 'image/gif', dataUri: `data:image/gif;base64,${base64Body}`, buffer };
  }

  return { valid: false, error: 'Image binary signature does not match an allowed raster image format.' };
}

/**
 * Strictly validates a base64 PDF data URL using real `%PDF-` magic-byte inspection and bounded size checks.
 */
export function validateSafePdfDataUrl(pdfData, { minBytes = 16, maxBytes = 25 * 1024 * 1024 } = {}) {
  if (!pdfData || typeof pdfData !== 'string') {
    return { valid: false, error: 'PDF file data is required.' };
  }

  const match = pdfData.trim().match(/^data:application\/(pdf|octet-stream);base64,([A-Za-z0-9+/=\r\n]+)$/i);
  if (!match) {
    return { valid: false, error: 'Invalid PDF format. Expected base64 encoded PDF.' };
  }

  const base64Body = match[2].replace(/\s+/g, '');
  const approxBytes = Math.floor((base64Body.length * 3) / 4);
  if (approxBytes === 0 || approxBytes > maxBytes) {
    return { valid: false, error: `PDF exceeds maximum size limit of ${Math.round(maxBytes / (1024 * 1024))}MB.` };
  }

  const buffer = Buffer.from(base64Body, 'base64');
  if (buffer.length < minBytes) {
    return { valid: false, error: 'PDF file is empty or corrupted.' };
  }
  if (buffer.length > maxBytes) {
    return { valid: false, error: `PDF exceeds maximum size limit of ${Math.round(maxBytes / (1024 * 1024))}MB.` };
  }

  if (buffer.length < 5 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    return { valid: false, error: 'Invalid PDF binary signature.' };
  }

  return {
    valid: true,
    ext: 'pdf',
    mimeType: 'application/pdf',
    dataUri: `data:application/pdf;base64,${base64Body}`,
    buffer
  };
}

/**
 * Safely parses numeric exam marks without string concatenation or falsy-zero bugs.
 */
export function resolveQuestionMarks(question, exam, defaultPositive = 4, defaultNegative = 0) {
  const parseNumeric = (val) => {
    if (val === null || val === undefined || val === '') return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  };

  const pos =
    parseNumeric(question?.positive_marks) ??
    parseNumeric(exam?.correct_marks) ??
    defaultPositive;

  const neg =
    parseNumeric(question?.negative_marks) ??
    parseNumeric(exam?.negative_marks) ??
    defaultNegative;

  return { positiveMarks: pos, negativeMarks: neg };
}

/**
 * Safely decodes URI-encoded Cloudflare/proxy geo headers without throwing URIError.
 */
export function safeDecodeGeoHeader(value, fallback = 'Unknown') {
  if (!value || typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  try {
    return decodeURIComponent(trimmed);
  } catch (_) {
    return trimmed;
  }
}

/**
 * Canonical CSRF token generator & validator (unified across client and server).
 * Supports +/- 2 minute window drift to avoid false rejections across minute boundaries.
 */
export const CANONICAL_CSRF_NAMESPACE = 'HRTA_CSRF_V3';

export function computeCanonicalCsrfHash(seed, timeBucket) {
  return crypto
    .createHash('sha256')
    .update(`${String(seed || 'public_anonymous')}:${timeBucket}:${CANONICAL_CSRF_NAMESPACE}`)
    .digest('hex');
}

export function verifyCanonicalCsrfHash(candidateToken, candidateSeeds = [], nowMs = Date.now()) {
  if (!candidateToken || typeof candidateToken !== 'string') return false;
  const clean = candidateToken.trim();
  if (!/^[a-f0-9]{64}$/i.test(clean)) return false;

  const currentBucket = Math.floor(nowMs / 60000);
  const buckets = [currentBucket, currentBucket - 1, currentBucket + 1, currentBucket - 2];
  const seeds = Array.from(new Set(candidateSeeds.filter(Boolean).map(String)));
  if (seeds.length === 0) seeds.push('public_anonymous');

  for (const seed of seeds) {
    for (const bucket of buckets) {
      const expected = computeCanonicalCsrfHash(seed, bucket);
      if (timingSafeStringEqual(clean, expected)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Bounded async concurrency limiter (prevents Argon2id / heavy CPU tasks from exhausting pod RAM).
 */
export function createBoundedConcurrencyLimiter({ maxConcurrent = 8, maxQueue = 64 } = {}) {
  let active = 0;
  const queue = [];

  const next = () => {
    if (active >= maxConcurrent || queue.length === 0) return;
    active += 1;
    const job = queue.shift();
    Promise.resolve()
      .then(job.fn)
      .then(job.resolve, job.reject)
      .finally(() => {
        active -= 1;
        next();
      });
  };

  return {
    run(fn) {
      return new Promise((resolve, reject) => {
        if (active < maxConcurrent) {
          active += 1;
          Promise.resolve()
            .then(fn)
            .then(resolve, reject)
            .finally(() => {
              active -= 1;
              next();
            });
          return;
        }
        if (queue.length >= maxQueue) {
          const err = new Error('Authentication service busy. Please retry shortly.');
          err.code = 'CONCURRENCY_LIMIT_EXCEEDED';
          err.status = 503;
          reject(err);
          return;
        }
        queue.push({ fn, resolve, reject });
      });
    },
    stats() {
      return { active, queued: queue.length, maxConcurrent, maxQueue };
    }
  };
}

export const DEFAULT_MAX_OBJECT_DEPTH = 12;

export function verifyExamSessionTokenSignature(token, { env = process.env, nowMs = Date.now() } = {}) {
  if (typeof token !== 'string') return false;
  const raw = token.trim();
  if (!raw || raw.length > 512) return false;
  const parts = raw.split('.');
  if (parts.length !== 4 && parts.length !== 5) return false;
  const [eId, sId, tStamp, part4, part5] = parts;
  const nonce = parts.length === 5 ? part4 : null;
  const sig = parts.length === 5 ? part5 : part4;
  if (!eId || !sId || !tStamp || !sig || (parts.length === 5 && !nonce)) return false;
  const ts = Number.parseInt(tStamp, 10);
  const maxTtlMs = Math.min(12 * 60 * 60 * 1000, Math.max(60 * 60 * 1000, Number(env.EXAM_TOKEN_MAX_TTL_MS) || 8 * 60 * 60 * 1000));
  if (!Number.isFinite(ts) || (nowMs - ts) > maxTtlMs || ts > nowMs + 2 * 60 * 1000) return false;
  const baseSecret = String(
    env.EXAM_SESSION_SECRET ||
    env.SUPER_ADMIN_SECRET ||
    env.JWT_SECRET ||
    ''
  ).trim();
  if (!baseSecret) return false;
  const examSigningKey = deriveScopedHmacKey(baseSecret, 'exam-session');
  const expectedSig = crypto
    .createHmac('sha256', examSigningKey)
    .update(parts.length === 5 ? `${eId}:${sId}:${tStamp}:${nonce}` : `${eId}:${sId}:${tStamp}`)
    .digest('hex');
  return timingSafeStringEqual(sig, expectedSig);
}

function createPayloadGuardError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * Strips prototype-pollution, null-byte, and NoSQL operator keys (`__proto__`, `constructor`,
 * `prototype`, and `$`-prefixed keys) while enforcing a recursion depth and cycle bound and
 * preserving legitimate object keys containing dots (e.g. emails or filenames).
 */
export function sanitizeObjectKeys(
  target,
  { maxDepth = DEFAULT_MAX_OBJECT_DEPTH, _depth = 0, _ancestors = null } = {}
) {
  if (_depth > maxDepth) {
    throw createPayloadGuardError(
      `Payload nesting depth exceeded safe limit (${maxDepth}).`,
      'PAYLOAD_DEPTH_EXCEEDED'
    );
  }
  if (!target || typeof target !== 'object' || Buffer.isBuffer(target)) return target;

  const ancestors = _ancestors || new Set();
  if (ancestors.has(target)) {
    throw createPayloadGuardError('Circular object reference is not allowed.', 'CIRCULAR_PAYLOAD');
  }
  ancestors.add(target);

  try {
    if (Array.isArray(target)) {
      return target.map((item) =>
        sanitizeObjectKeys(item, { maxDepth, _depth: _depth + 1, _ancestors: ancestors })
      );
    }
    const clean = {};
    for (const [key, value] of Object.entries(target)) {
      if (
        key === '__proto__' ||
        key === 'constructor' ||
        key === 'prototype' ||
        key.startsWith('$') ||
        key.includes('\0')
      ) {
        continue;
      }
      clean[key] = sanitizeObjectKeys(value, {
        maxDepth,
        _depth: _depth + 1,
        _ancestors: ancestors
      });
    }
    return clean;
  } finally {
    ancestors.delete(target);
  }
}

/**
 * Returns true for question types that require manual/rubric grading (never auto-penalized as MCQ).
 */
export function isManualGradedQuestionType(qType) {
  const normalized = String(qType || '').trim().toLowerCase();
  return normalized === 'subjective' || normalized === 'descriptive' || normalized === 'long_answer';
}

const ALLOWED_ATTACHMENT_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
]);

/**
 * Validates base64 mail/document attachment against a strict MIME allowlist, size ceiling,
 * and binary magic-byte signatures (blocks HTML, SVG, scripts, and executables).
 */
export function validateSafeAttachmentBase64(base64Input, mimetype, { maxBytes = 10 * 1024 * 1024 } = {}) {
  if (!base64Input || typeof base64Input !== 'string') {
    return { valid: false, error: 'Attachment file data is required.' };
  }
  const normalizedMime = String(mimetype || '').trim().toLowerCase().split(';')[0];
  if (!ALLOWED_ATTACHMENT_MIMES.has(normalizedMime)) {
    return { valid: false, error: 'Unsupported attachment file type. Allowed: PDF, JPEG, PNG, WebP, TXT, CSV, DOCX, XLSX.' };
  }

  const cleanBody = base64Input.includes('base64,')
    ? base64Input.split('base64,')[1].replace(/\s+/g, '')
    : base64Input.replace(/\s+/g, '');

  if (!/^[A-Za-z0-9+/=]+$/.test(cleanBody)) {
    return { valid: false, error: 'Attachment data is not valid base64.' };
  }

  const approxBytes = Math.floor((cleanBody.length * 3) / 4);
  if (approxBytes === 0 || approxBytes > maxBytes) {
    return { valid: false, error: `Attachment size must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))}MB.` };
  }

  const buffer = Buffer.from(cleanBody, 'base64');
  if (buffer.length === 0 || buffer.length > maxBytes) {
    return { valid: false, error: `Attachment size exceeds ${Math.round(maxBytes / (1024 * 1024))}MB.` };
  }

  // Binary signature verification
  if (normalizedMime === 'application/pdf') {
    if (buffer.length < 5 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      return { valid: false, error: 'Invalid PDF file signature.' };
    }
  } else if (normalizedMime === 'image/jpeg' || normalizedMime === 'image/jpg') {
    if (!(buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)) {
      return { valid: false, error: 'Invalid JPEG file signature.' };
    }
  } else if (normalizedMime === 'image/png') {
    const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (buffer.length < 8 || !pngSig.every((b, i) => buffer[i] === b)) {
      return { valid: false, error: 'Invalid PNG file signature.' };
    }
  } else if (normalizedMime === 'image/webp') {
    if (!(buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP')) {
      return { valid: false, error: 'Invalid WebP file signature.' };
    }
  } else if (
    normalizedMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    normalizedMime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    // OOXML files are ZIP archives starting with PK\x03\x04
    if (!(buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04)) {
      return { valid: false, error: 'Invalid Office document signature.' };
    }
  } else if (normalizedMime === 'text/plain' || normalizedMime === 'text/csv') {
    // Block embedded HTML/SVG script payloads disguised as text
    const head = buffer.subarray(0, 256).toString('utf8').toLowerCase();
    if (/<(?:html|script|svg|iframe|object)\b/i.test(head)) {
      return { valid: false, error: 'Executable markup is not permitted in text attachments.' };
    }
  }

  return {
    valid: true,
    mimeType: normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime,
    dataUri: `data:${normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime};base64,${cleanBody}`,
    buffer
  };
}

/**
 * Strictly validates a Date of Birth string in DD-MM-YYYY or YYYY-MM-DD format
 * against real calendar dates (rejects impossible dates like 31-02-2005 or 99-99-9999).
 */
export function parseAndValidateDob(rawDob) {
  const cleaned = String(rawDob || '').trim();
  if (!cleaned) {
    return { valid: false, error: 'Date of birth is required.' };
  }

  let year;
  let month;
  let day;

  if (/^\d{2}-\d{2}-\d{4}$/.test(cleaned)) {
    const parts = cleaned.split('-');
    day = Number(parts[0]);
    month = Number(parts[1]);
    year = Number(parts[2]);
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) {
    const parts = cleaned.split('-');
    year = Number(parts[0]);
    month = Number(parts[1]);
    day = Number(parts[2]);
  } else {
    return { valid: false, error: 'Date of birth must be in DD-MM-YYYY or YYYY-MM-DD format.' };
  }

  const currentYear = new Date().getUTCFullYear();
  if (!Number.isInteger(year) || year < 1900 || year > currentYear) {
    return { valid: false, error: 'Please enter a valid Date of Birth year.' };
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    return { valid: false, error: 'Please enter a valid Date of Birth month.' };
  }
  if (!Number.isInteger(day) || day < 1 || day > 31) {
    return { valid: false, error: 'Please enter a valid Date of Birth day.' };
  }

  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return { valid: false, error: 'Please enter a real calendar Date of Birth.' };
  }

  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { valid: true, iso };
}

/**
 * Parses combined "City, State" address input from StudentApply without substituting
 * hardcoded fake city/state values when the applicant supplied their real location.
 */
export function parseApplicantAddress(address, city, state) {
  const cleanCity = String(city || '').trim();
  const cleanState = String(state || '').trim();
  const cleanAddress = String(address || '').trim();

  if (cleanCity || cleanState) {
    return {
      city: (cleanCity || 'Not Specified').slice(0, 100),
      state: (cleanState || 'Not Specified').slice(0, 100)
    };
  }

  if (cleanAddress) {
    const parts = cleanAddress.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      return {
        city: parts[0].slice(0, 100),
        state: parts.slice(1).join(', ').slice(0, 100)
      };
    }
    return {
      city: parts[0].slice(0, 100),
      state: 'Not Specified'
    };
  }

  return {
    city: 'Not Specified',
    state: 'Not Specified'
  };
}

/**
 * Validates that a URL uses an allowed http(s) protocol for links embedded in HTML emails.
 * Blocks javascript:, data:, vbscript:, and malformed URLs.
 */
export function sanitizeHttpUrl(rawUrl, fallback = '') {
  if (!rawUrl || typeof rawUrl !== 'string') return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString().replace(/\/$/, trimmed.endsWith('/') ? '/' : '');
    }
    if (parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return parsed.toString().replace(/\/$/, trimmed.endsWith('/') ? '/' : '');
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/**
 * Strictly validates a batch join passcode so SQL LIKE wildcards (%, _) or PostgREST
 * metacharacters cannot match arbitrary batches.
 */
export function validateJoinCodeExact(rawCode) {
  const cleaned = String(rawCode || '').trim().toUpperCase();
  if (!cleaned) {
    return { valid: false, error: 'Batch Join Passcode is required.' };
  }
  if (cleaned.length < 3 || cleaned.length > 64) {
    return { valid: false, error: 'Invalid Batch Passcode format.' };
  }
  if (!/^[A-Z0-9-]+$/.test(cleaned)) {
    return { valid: false, error: 'Invalid Batch Passcode characters.' };
  }
  return { valid: true, code: cleaned };
}

/**
 * Strips private administrative fields (such as secret join_code) from batch objects
 * returned to non-admin student sessions.
 */
export function stripSecretBatchFieldsForStudent(batch, isAdmin = false) {
  if (!batch || typeof batch !== 'object') return batch;
  if (isAdmin) return batch;
  const { join_code: _hiddenJoinCode, ...safeBatch } = batch;
  return safeBatch;
}

/**
 * Strips SQL LIKE / PostgREST wildcard and delimiter characters so identifier lookups
 * using case-insensitive `.ilike()` cannot match unintended rows with `%` or `_`.
 */
export function stripSqlLikeWildcards(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/[%_,()*"'\\;]/g, '')
    .trim();
}

/**
 * Removes sensitive credential/secret fields from a student profile before returning it to the client.
 */
export function sanitizeStudentForCandidate(student) {
  if (!student || typeof student !== 'object') return student;
  const {
    password: _pw,
    password_hash: _pwh,
    pin: _pin,
    parent_pin: _ppin,
    mfa_secret: _mfa,
    totp_secret: _totp,
    ...safeStudent
  } = student;
  return safeStudent;
}

/**
 * Returns true if an exam result status represents a finished attempt (completed, submitted, published, reviewed).
 */
export function isExamResultCompleted(status) {
  const s = String(status || '').trim().toLowerCase();
  return s === 'completed' || s === 'submitted' || s === 'published' || s === 'reviewed';
}

const ACTIVE_ENROLLMENT_STATUSES = new Set(['active', 'enrolled', 'approved', 'admitted']);

/**
 * Returns true if a batch enrollment row status grants active access (case-insensitive).
 * Rejects suspended, rejected, revoked, pending, or cancelled enrollments.
 */
export function isActiveEnrollmentStatus(status) {
  if (!status) return true;
  return ACTIVE_ENROLLMENT_STATUSES.has(String(status).trim().toLowerCase());
}

/**
 * Scrubs credential fields and private contact/PII fields from a student profile
 * when served via an unauthenticated shareable HMAC review link.
 */
export function sanitizeStudentForPublicReview(student) {
  if (!student || typeof student !== 'object') return student;
  const withoutSecrets = sanitizeStudentForCandidate(student);
  const {
    id: _id,
    email: _email,
    phone: _phone,
    mobile: _mobile,
    date_of_birth: _dob,
    dob: _dob2,
    father_name: _fname,
    mother_name: _mname,
    address: _addr,
    parent_phone: _pphone,
    parent_email: _pemail,
    user_id: _uid,
    photo_url: _photoUrl,
    avatar_url: _avatarUrl,
    profile_photo_url: _profilePhotoUrl,
    passport_photo_url: _passportPhotoUrl,
    snapshot_url: _snapshotUrl,
    id_card_url: _idCardUrl,
    roll_no: _rollNo,
    category: _category,
    ...publicSafe
  } = withoutSecrets;
  return publicSafe;
}

/**
 * Strips executable HTML vectors (<script>, <iframe>, <object>, <embed>, event handlers,
 * javascript:/vbscript:/data: URLs) from admin-composed email HTML while keeping rich formatting.
 */
const EMAIL_FORBIDDEN_CONTAINER_TAGS = new Set([
  'script', 'iframe', 'object', 'embed', 'applet', 'base', 'meta', 'link', 'form', 'svg', 'style'
]);
const EMAIL_URL_ATTRS = new Set(['href', 'src', 'action', 'background']);

export function sanitizeForLog(value, maxLen = 200) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  let out = '';
  const limit = Math.max(1, Math.min(2000, Number(maxLen) || 200));
  for (let i = 0; i < str.length && out.length < limit; i += 1) {
    const code = str.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      continue;
    }
    out += str[i];
  }
  return out;
}

export function sanitizeEmailHtmlBody(html) {
  if (!html || typeof html !== 'string') return '';
  return runLinearTagSanitizer(html, {
    containerTags: EMAIL_FORBIDDEN_CONTAINER_TAGS,
    allowLeadingWhitespace: true,
    transformAttributes: (_tagName, attrs) => {
      const safe = [];
      for (const attr of attrs) {
        if (/^on[a-z]+$/i.test(attr.lowerName)) {
          continue;
        }
        if (EMAIL_URL_ATTRS.has(attr.lowerName) && isUnsafeUriAttributeValue(attr.rawVal, { allowProtocolRelative: true })) {
          safe.push({ ...attr, hasValue: true, quote: '"', rawVal: '#' });
          continue;
        }
        safe.push(attr);
      }
      return safe;
    }
  });
}

/**
 * Derives a domain-separated cryptographic key using HKDF-SHA256.
 */
export function deriveScopedHmacKey(masterSecret, purposeTag) {
  return Buffer.from(
    crypto.hkdfSync(
      'sha256',
      Buffer.from(String(masterSecret || ''), 'utf8'),
      Buffer.from('HRTA_AEGIS_KDF_SALT_V1', 'utf8'),
      Buffer.from(`aegis:${String(purposeTag || 'DEFAULT')}:v1`, 'utf8'),
      32
    )
  );
}

export function signScorecardAccessToken(resultId, masterSecret, ttlSeconds = 1800) {
  if (!resultId || !masterSecret) return '';
  const safeTtl = Math.min(Math.max(Number(ttlSeconds) || 1800, 60), 3600);
  const expMs = Date.now() + safeTtl * 1000;
  const subKey = deriveScopedHmacKey(masterSecret, 'SCORECARD_TOKEN_V3');
  const sig = crypto
    .createHmac('sha256', subKey)
    .update(`SCORECARD_V3:${String(resultId).trim()}:${expMs}`)
    .digest('hex');
  return `v3.${expMs}.${sig}`;
}

export function verifyScorecardAccessToken(token, resultId, masterSecret, { nowMs = Date.now() } = {}) {
  if (!token || typeof token !== 'string' || !resultId || !masterSecret) return false;
  const trimmed = token.trim();
  const match = /^v3\.(\d{10,16})\.([a-f0-9]{64})$/i.exec(trimmed);
  if (!match) return false;
  const expMs = Number(match[1]);
  const providedSig = match[2].toLowerCase();
  if (!Number.isSafeInteger(expMs) || expMs <= nowMs) {
    return false;
  }
  const subKey = deriveScopedHmacKey(masterSecret, 'SCORECARD_TOKEN_V3');
  const expectedSig = crypto
    .createHmac('sha256', subKey)
    .update(`SCORECARD_V3:${String(resultId).trim()}:${expMs}`)
    .digest('hex');
  return timingSafeStringEqual(providedSig, expectedSig);
}

/**
 * Strict Host header allowlist validator.
 * Rejects empty Host in production and blocks wildcard third-party PaaS subdomain spoofing.
 */
export function isTrustedServerHost(host, { env = process.env, isDevEnv = false } = {}) {
  const isProd = env.NODE_ENV === 'production' || (!isDevEnv && env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test');
  if (!host || typeof host !== 'string' || !host.trim()) {
    return !isProd;
  }
  const cleanHost = String(host).split(',')[0].split(':')[0].toLowerCase().trim();
  if (!cleanHost) return !isProd;

  if (!isProd && (cleanHost === 'localhost' || cleanHost === '127.0.0.1')) {
    return true;
  }

  const configuredHostUrls = [
    env.PRIMARY_DOMAIN,
    env.FRONTEND_URL,
    env.API_DOMAIN,
    env.PROCTOR_SERVICE_URL,
    env.RENDER_EXTERNAL_HOSTNAME,
    ...(env.ALLOWED_ORIGINS ? String(env.ALLOWED_ORIGINS).split(',') : [])
  ]
    .filter((v) => typeof v === 'string' && v.trim() !== '' && !v.toUpperCase().includes('YOUR_DOMAIN_HERE'))
    .map((v) => v.trim().replace(/^https?:\/\//i, '').split('/')[0].split(':')[0].toLowerCase())
    .filter(Boolean);

  if (configuredHostUrls.includes(cleanHost)) {
    return true;
  }

  // Allow subdomains of configured PRIMARY_DOMAIN
  if (env.PRIMARY_DOMAIN && !String(env.PRIMARY_DOMAIN).toUpperCase().includes('YOUR_DOMAIN_HERE')) {
    const rootHost = String(env.PRIMARY_DOMAIN).trim().replace(/^https?:\/\//i, '').split('/')[0].split(':')[0].replace(/^www\./i, '').toLowerCase();
    if (rootHost && (cleanHost === rootHost || cleanHost.endsWith(`.${rootHost}`))) {
      return true;
    }
  }

  const hasCustomDomain = Boolean(env.PRIMARY_DOMAIN && !String(env.PRIMARY_DOMAIN).toUpperCase().includes('YOUR_DOMAIN_HERE'));
  const allowCloudRunPreview = String(env.ALLOW_CLOUD_RUN_PREVIEW_ORIGINS || '').toLowerCase() === 'true';
  if ((!isProd || !hasCustomDomain) && (cleanHost === 'localhost' || cleanHost === '127.0.0.1')) {
    return true;
  }
  if ((env.NODE_ENV === 'development' || env.NODE_ENV === 'test' || allowCloudRunPreview) && cleanHost.endsWith('.run.app')) {
    return true;
  }

  return false;
}

/**
 * Strictly masks an email address for Network-tab safe display.
 * Exposes at most 1 character of the local part (0 if length <= 1) and masks domain labels
 * (e.g. "student@example.com" -> "s***@e***.com", "ab@xy.in" -> "a***@x***.in").
 */
export function maskEmailStrict(email) {
  if (!email || typeof email !== 'string') return '***@***.***';
  const trimmed = email.trim().toLowerCase();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0 || atIdx === trimmed.length - 1) return '***@***.***';

  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  if (!domain) return '***@***.***';

  const maskedLocal = local.length <= 1 ? '*' : `${local[0]}***`;
  const domainParts = domain.split('.').filter(Boolean);
  let maskedDomain;
  if (domainParts.length >= 2) {
    const tld = domainParts[domainParts.length - 1];
    const maskedLabels = domainParts.slice(0, -1).map((label) => (
      label.length <= 1 ? '*' : `${label[0]}***`
    ));
    maskedDomain = `${maskedLabels.join('.')}.${tld}`;
  } else {
    maskedDomain = domain.length <= 1 ? '*' : `${domain[0]}***`;
  }

  return `${maskedLocal}@${maskedDomain}`;
}

/**
 * Returns true only for exact 6-digit numeric OTP strings after whitespace trimming.
 */
export function isStrictSixDigitOtp(otp) {
  if (otp === null || otp === undefined) return false;
  return /^\d{6}$/.test(String(otp).trim());
}

/**
 * Strips internal reconnect tokens from exam_sessions rows returned on verification/restore endpoints.
 */
export function sanitizeExamSessionForCandidate(session) {
  if (!session || typeof session !== 'object') return session;
  const { reconnect_token: _hiddenReconnect, ...safeSession } = session;
  return safeSession;
}

function decodeBoundedUrl(str) {
  try {
    return decodeURIComponent(str);
  } catch {
    // Fallback decodes dot/slash/percent sequences even if an unrelated malformed %ZZ token is appended
    return str.replace(/%(?:2[ef]|5c|25)/gi, (hex) => {
      try {
        return decodeURIComponent(hex);
      } catch {
        return hex;
      }
    });
  }
}

/**
 * Canonicalizes request URLs across pre-parser security gates to neutralize double-slashes,
 * backslash tricks, percent-encoded dot-segments, and null-byte path evasion.
 */
export function normalizeCanonicalUrlPath(rawUrl) {
  let cleaned = String(rawUrl || '/')
    .split('#')[0]
    .split('?')[0]
    .replace(/\0/g, '')
    .replace(/\\/g, '/');

  for (let pass = 0; pass < 2 && /%[0-9a-f]{2}/i.test(cleaned); pass++) {
    const decoded = decodeBoundedUrl(cleaned);
    if (decoded === cleaned) break;
    cleaned = decoded;
  }

  cleaned = cleaned.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (!cleaned.startsWith('/')) {
    cleaned = `/${cleaned}`;
  }
  return path.posix.normalize(cleaned).replace(/\/{2,}/g, '/').toLowerCase();
}

export const CANARY_TRAP_PATHS = [
  '/.env',
  '/.env.local',
  '/.env.production',
  '/.git',
  '/.git/config',
  '/.git/HEAD',
  '/secret-admin',
  '/backup.zip',
  '/backup.sql',
  '/database.sql',
  '/db_dump.sql',
  '/admin-login.php',
  '/wp-login.php',
  '/wp-login',
  '/wp-admin',
  '/wp-config',
  '/phpmyadmin',
  '/config.json',
  '/server-status',
  '/api/v1/admin/dump',
  '/actuator',
  '/actuator/env',
  '/swagger-ui.html',
  '/console'
];

export const PROBING_PATHS = [
  '/.env',
  '/.git',
  '/.aws',
  '/config',
  '/phpmyadmin',
  '/wp-admin',
  '/wp-login',
  '/wp-config',
  '/xmlrpc.php',
  '/actuator',
  '/swagger',
  '/v2/',
  '/api/test',
  '/random',
  '/shell',
  '/eval',
  '/console',
  '/server-status',
  '/database',
  '/db',
  '/index.php',
  '/setup.php',
  '/.htaccess'
];

/**
 * Shared canonical security path matcher used across canary, probing, and stealth shields.
 */
export function matchSecurityPathPrefix(rawUrl, targets) {
  const canonical = normalizeCanonicalUrlPath(rawUrl);
  for (const rawTarget of targets) {
    const target = String(rawTarget).toLowerCase();
    if (target.endsWith('/')) {
      if (canonical.startsWith(target)) return rawTarget;
    } else if (canonical === target || canonical.startsWith(`${target}/`)) {
      return rawTarget;
    }
  }
  return null;
}

export function matchCanaryTrapPath(rawUrl) {
  const canonical = normalizeCanonicalUrlPath(rawUrl);
  if (canonical.startsWith('/.env.')) return '/.env';
  return matchSecurityPathPrefix(canonical, CANARY_TRAP_PATHS);
}

export function isProbingAttemptPath(rawUrl) {
  const canonical = normalizeCanonicalUrlPath(rawUrl);
  return canonical.startsWith('/.env.') || matchSecurityPathPrefix(canonical, PROBING_PATHS) !== null;
}
