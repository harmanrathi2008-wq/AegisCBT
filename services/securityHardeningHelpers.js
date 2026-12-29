/**
 * HRTA AEGIS — Pure Security Hardening, Asset Isolation & Exam Evaluation Helpers
 * Decoupled pure functions so core security invariants and scoring math are
 * deterministic, shared across routes, and directly unit-testable.
 */

import { resolveQuestionMarks, isManualGradedQuestionType } from './securityUtils.js';

const SAFE_CLOUDINARY_PATH_RE = /^\/[a-zA-Z0-9_-]+\/(?:image|raw|video)\/(?:upload|authenticated|private)\/(?:s--[a-zA-Z0-9_-]+--\/)?(?:v\d+\/)?[a-zA-Z0-9_./-]+$/;
const POSTGREST_UNSAFE_RE = /[,()*"'\\\x00-\x1f]/;

/**
 * Validates that a Cloudinary URL has a strictly safe pathname with zero
 * PostgREST filter delimiters (commas, parentheses, quotes) or path traversal.
 */
export function validateSafeCloudinaryUrl(rawUrl, configuredCloud = '') {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valid: false, reason: 'missing_url' };
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (_) {
    return { valid: false, reason: 'invalid_url' };
  }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'res.cloudinary.com') {
    return { valid: false, reason: 'untrusted_host' };
  }
  const pathname = parsed.pathname || '';
  if (
    pathname.includes('..') ||
    pathname.includes('//') ||
    POSTGREST_UNSAFE_RE.test(pathname) ||
    !SAFE_CLOUDINARY_PATH_RE.test(pathname)
  ) {
    return { valid: false, reason: 'unsafe_pathname' };
  }
  if (configuredCloud && !pathname.startsWith(`/${configuredCloud}/`)) {
    return { valid: false, reason: 'wrong_cloud_account' };
  }
  return {
    valid: true,
    cleanUrl: `${parsed.origin}${pathname}`,
    pathname
  };
}

/**
 * Sanitizes a student ID into a strict alphanumeric/dash/underscore folder slug.
 */
export function sanitizeStudentAssetSlug(studentId) {
  return String(studentId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
}

/**
 * Validates that a Cloudinary public_id belongs exclusively to the caller's
 * AI doubt upload namespace (preventing cross-student read/sign or deletion of
 * arbitrary HRTA Cloudinary assets like exam papers or face snapshots).
 */
export function isOwnedAiAttachmentPublicId(publicId, studentIds = []) {
  if (!publicId || typeof publicId !== 'string') return false;
  const trimmed = publicId.trim();
  if (
    !trimmed ||
    trimmed.length > 260 ||
    trimmed.includes('..') ||
    trimmed.startsWith('/') ||
    !/^[a-zA-Z0-9_/-]+$/.test(trimmed)
  ) {
    return false;
  }
  const slugs = (Array.isArray(studentIds) ? studentIds : [studentIds])
    .map(sanitizeStudentAssetSlug)
    .filter((s) => s.length >= 4);

  if (slugs.length === 0) return false;
  return slugs.some((slug) => trimmed.startsWith(`hrta_student_doubts/${slug}/`));
}

/**
 * Deep-merges incoming exam answers with authoritative DB answers so that
 * desktop submission/autosave NEVER overwrites or erases mobile-uploaded
 * handwritten subjective answer sheets.
 */
const UNSAFE_PROP_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function mergeExamAnswersPreservingSubjective(dbAnswers = {}, incomingAnswers = {}) {
  const safeDb = dbAnswers && typeof dbAnswers === 'object' ? dbAnswers : {};
  const safeIncoming = incomingAnswers && typeof incomingAnswers === 'object' ? incomingAnswers : {};
  const mergedMap = new Map();
  for (const [dbKey, dbVal] of Object.entries(safeDb)) {
    if (!dbKey || UNSAFE_PROP_KEYS.has(dbKey)) continue;
    mergedMap.set(dbKey, dbVal);
  }

  for (const [qid, incomingVal] of Object.entries(safeIncoming)) {
    if (
      !qid ||
      qid.startsWith('_') ||
      UNSAFE_PROP_KEYS.has(qid)
    ) {
      continue; // Never allow client to overwrite internal server metadata keys or prototype chain
    }
    const existingVal = Object.prototype.hasOwnProperty.call(safeDb, qid) ? safeDb[qid] : undefined;

    const isExistingSubj =
      existingVal &&
      typeof existingVal === 'object' &&
      !Array.isArray(existingVal) &&
      (existingVal.type === 'subjective' || Array.isArray(existingVal.images));

    const isIncomingSubj =
      incomingVal &&
      typeof incomingVal === 'object' &&
      !Array.isArray(incomingVal) &&
      (incomingVal.type === 'subjective' || Array.isArray(incomingVal.images));

    if (isExistingSubj || isIncomingSubj) {
      const existingImages = Array.isArray(existingVal?.images) ? existingVal.images : [];
      const incomingText = typeof incomingVal?.text === 'string'
        ? incomingVal.text
        : (typeof incomingVal === 'string' ? incomingVal : (existingVal?.text || ''));

      // Authoritative server-side uploaded images ONLY — never accept arbitrary image URLs from draft/submit JSON
      mergedMap.set(qid, {
        ...(isExistingSubj ? existingVal : {}),
        ...(isIncomingSubj ? incomingVal : {}),
        type: 'subjective',
        text: incomingText,
        images: existingImages
      });
    } else {
      mergedMap.set(qid, incomingVal);
    }
  }

  return Object.fromEntries(mergedMap);
}

/**
 * Parses a numerical range string supporting decimals, negative numbers, and
 * both hyphen and "to" delimiters (e.g., "-5 to -2", "-3.5--1.5", "10.2-10.8").
 */
export function parseNumericalRangeSafe(rawAnswer) {
  if (rawAnswer === null || rawAnswer === undefined) return null;
  const str = String(rawAnswer).trim();
  if (!str) return null;

  // Match "A to B" (case-insensitive)
  const toMatch = str.match(/^(-?\d+(?:\.\d+)?)\s+to\s+(-?\d+(?:\.\d+)?)$/i);
  if (toMatch) {
    const a = parseFloat(toMatch[1]);
    const b = parseFloat(toMatch[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return { min: Math.min(a, b), max: Math.max(a, b) };
    }
  }

  // Match "A - B" or "A-B" (handling leading negative numbers like "-5--2" or "-5 - -2")
  const dashMatch = str.match(/^(-?\d+(?:\.\d+)?)\s*[-–—]\s*(-?\d+(?:\.\d+)?)$/);
  if (dashMatch) {
    const a = parseFloat(dashMatch[1]);
    const b = parseFloat(dashMatch[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return { min: Math.min(a, b), max: Math.max(a, b) };
    }
  }

  return null;
}

/**
 * Computes JEE-Advanced proportional partial score for mcq_multiple questions
 * scaled accurately to `posMarks` (not hardcoded to 4 marks).
 */
export function computeMcqMultiplePartialScore(numSelectedCorrect, numTotalCorrect, posMarks) {
  const maxMarks = Number(posMarks) || 4;
  if (numTotalCorrect <= 0 || numSelectedCorrect <= 0) return 0;
  if (numSelectedCorrect >= numTotalCorrect) return maxMarks;

  // Exact standard JEE Advanced 4-mark scheme when posMarks === 4, proportional otherwise
  if (maxMarks === 4) {
    if (numTotalCorrect === 2 && numSelectedCorrect === 1) return 2;
    if (numTotalCorrect === 3) return numSelectedCorrect;
    if (numTotalCorrect === 4) return numSelectedCorrect;
  }
  return Math.round(((numSelectedCorrect / numTotalCorrect) * maxMarks) * 100) / 100;
}

/**
 * Preserves signed rawTotalScore for official totals and cohort ranking while
 * clamping only display percentage cleanly to [0, 100].
 */
export function computeClampedScoreSummary(rawTotalScore, finalTotalMarks) {
  const signedRaw = Number.isFinite(rawTotalScore) ? rawTotalScore : 0;
  const roundedScore = Math.round(signedRaw * 100) / 100;
  const nonNegativeForDisplay = Math.max(0, roundedScore);
  const maxMarks = Number(finalTotalMarks) || 0;
  const percentage = maxMarks > 0 ? Math.min(100, Math.max(0, Math.round((nonNegativeForDisplay / maxMarks) * 100))) : 0;
  return {
    totalScore: roundedScore,
    rawTotalScore: roundedScore,
    clampedScore: roundedScore,
    percentage
  };
}

/**
 * Lightweight photographic buffer entropy check for Stage 2 face snapshots.
 * Rejects tiny solid-color / blank synthetic images (e.g., 1x1 blank PNGs)
 * without introducing external native dependencies or false-rejecting real webcams.
 */
export function hasMinimumPhotographicComplexity(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 2048) {
    return false;
  }
  const sampleLen = Math.min(buffer.length, 4096);
  const offset = Math.min(128, Math.max(0, buffer.length - sampleLen));
  const seen = new Set();
  for (let i = offset; i < offset + sampleLen; i++) {
    seen.add(buffer[i]);
    if (seen.size >= 48) return true;
  }
  return false;
}

/**
 * Determines whether a student account is administratively blocked from login/OTP.
 */
export function isStudentAccountBlocked(student) {
  if (!student || typeof student !== 'object') return false;
  const status = String(student.status || '').trim().toLowerCase();
  if (status === 'disabled' || status === 'suspended' || status === 'banned') {
    return true;
  }
  return Boolean(student.is_suspended || student.is_banned);
}

export const GLOBAL_POLICY_ALLOWED_FIELDS = Object.freeze([
  'ai_chat_enabled',
  'ai_daily_limit',
  'ai_hourly_limit',
  'ai_minute_limit',
  'exams_enabled',
  'assignments_enabled',
  'study_materials_enabled',
  'proctoring_strictness'
]);

export const STUDENT_POLICY_ALLOWED_FIELDS = Object.freeze([
  'ai_chat_enabled',
  'ai_daily_limit',
  'ai_hourly_limit',
  'ai_minute_limit',
  'exams_enabled',
  'assignments_enabled',
  'study_materials_enabled',
  'advanced_access',
  'proctoring_strictness',
  'notes'
]);

/**
 * Extracts only allowlisted policy fields from an incoming request body.
 */
export function filterPolicyFields(body = {}, allowedFields = GLOBAL_POLICY_ALLOWED_FIELDS) {
  const src = body && typeof body === 'object' ? body : {};
  const filtered = {};
  for (const field of allowedFields) {
    if (src[field] !== undefined) {
      filtered[field] = src[field];
    }
  }
  return filtered;
}

/**
 * Accepts both camelCase (`batchId`) and snake_case (`batch_id`) for batch assignment payloads.
 */
export function extractAssignBatchId(body = {}) {
  if (!body || typeof body !== 'object') return '';
  const raw = body.batchId ?? body.batch_id ?? '';
  return typeof raw === 'string' ? raw.trim() : String(raw || '').trim();
}

/**
 * Accepts both snake_case (`exam_id`) and camelCase (`examId`) for exam assignment payloads.
 */
export function extractAssignExamId(body = {}) {
  if (!body || typeof body !== 'object') return '';
  const raw = body.exam_id ?? body.examId ?? '';
  return typeof raw === 'string' ? raw.trim() : String(raw || '').trim();
}

/**
 * Validates that a Stripe checkout redirect URL uses HTTPS and points exclusively
 * to an official Stripe Checkout host before client navigation.
 */
export function isSafeStripeCheckoutUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch (_) {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = (parsed.hostname || '').toLowerCase();
  return host === 'checkout.stripe.com' || (host.endsWith('.stripe.com') && host.length > '.stripe.com'.length);
}

const ALLOWED_RESULT_STATUSES = new Set([
  'in_progress',
  'submitted',
  'completed',
  'reviewed',
  'published',
  'blocked'
]);

const RESULT_NUMERIC_BOUNDS = {
  total_score: { min: -10000, max: 100000 },
  total_marks: { min: 0, max: 100000 },
  percentage: { min: 0, max: 100 },
  correct_count: { min: 0, max: 10000, integer: true },
  wrong_count: { min: 0, max: 10000, integer: true },
  unattempted_count: { min: 0, max: 10000, integer: true }
};

/**
 * Validates and sanitizes admin overrides on exam_results before writing to DB.
 */
export function sanitizeExamResultUpdatePayload(updates = {}, { forcePublish = false } = {}) {
  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
    return { valid: false, error: 'Request body must be a JSON object.' };
  }

  const sanitized = {};
  if (!forcePublish && updates.status !== undefined) {
    const cleanStatus = String(updates.status || '').trim().toLowerCase();
    if (!ALLOWED_RESULT_STATUSES.has(cleanStatus)) {
      return { valid: false, error: 'Invalid result status value.' };
    }
    sanitized.status = cleanStatus;
  }

  for (const [field, bounds] of Object.entries(RESULT_NUMERIC_BOUNDS)) {
    if (updates[field] === undefined || updates[field] === null) continue;
    const num = Number(updates[field]);
    if (!Number.isFinite(num) || num < bounds.min || num > bounds.max) {
      return { valid: false, error: `Invalid numeric value for ${field}.` };
    }
    sanitized[field] = bounds.integer ? Math.trunc(num) : Math.round(num * 100) / 100;
  }

const RESERVED_MARKS_ADJUSTMENT_KEYS = new Set([
  'ai_risk_score',
  'server_behavioral_signals',
  'submission_sha256',
  'accuracy',
  'subject_breakdown',
  'accommodations',
  'integrity_flags'
]);

  if (updates.marks_adjustments !== undefined) {
    if (
      updates.marks_adjustments !== null &&
      (typeof updates.marks_adjustments !== 'object' || Array.isArray(updates.marks_adjustments))
    ) {
      return { valid: false, error: 'marks_adjustments must be an object.' };
    }
    if (updates.marks_adjustments === null) {
      sanitized.marks_adjustments = null;
    } else {
      const safeAdjMap = new Map();
      for (const [k, v] of Object.entries(updates.marks_adjustments)) {
        if (!k || k.length > 128 || UNSAFE_PROP_KEYS.has(k) || RESERVED_MARKS_ADJUSTMENT_KEYS.has(k)) continue;
        if (v === undefined || v === null || v === '') {
          safeAdjMap.set(k, null);
          continue;
        }
        const num = Number(v);
        if (!Number.isFinite(num) || num < -1000 || num > 1000) {
          return { valid: false, error: `Invalid numeric adjustment for ${k}.` };
        }
        safeAdjMap.set(k, Math.round(num * 100) / 100);
      }
      sanitized.marks_adjustments = Object.fromEntries(safeAdjMap);
    }
  }

  if (updates.subjective_scores !== undefined) {
    if (
      updates.subjective_scores !== null &&
      (typeof updates.subjective_scores !== 'object' || Array.isArray(updates.subjective_scores))
    ) {
      return { valid: false, error: 'subjective_scores must be an object.' };
    }
    if (updates.subjective_scores === null) {
      sanitized.subjective_scores = null;
    } else {
      const cleanSubjMap = new Map();
      for (const [qKey, rawScore] of Object.entries(updates.subjective_scores)) {
        if (!qKey || qKey.length > 128 || UNSAFE_PROP_KEYS.has(qKey)) continue;
        if (rawScore === undefined || rawScore === null || rawScore === '') continue;
        const num = Number(rawScore);
        if (!Number.isFinite(num) || num < -1000 || num > 1000) {
          return { valid: false, error: `Invalid subjective score for question ${qKey}.` };
        }
        cleanSubjMap.set(qKey, Math.round(num * 100) / 100);
      }
      sanitized.subjective_scores = Object.fromEntries(cleanSubjMap);
    }
  }

  if (!forcePublish && updates.published_at !== undefined) {
    if (updates.published_at === null || updates.published_at === '') {
      sanitized.published_at = null;
    } else {
      const parsedMs = Date.parse(String(updates.published_at));
      if (!Number.isFinite(parsedMs)) {
        return { valid: false, error: 'Invalid published_at timestamp.' };
      }
      sanitized.published_at = new Date(parsedMs).toISOString();
    }
  }

  return { valid: true, payload: sanitized };
}

const ALLOWED_BATCH_POLICY_FIELDS = [
  'ai_chat_enabled',
  'ai_daily_limit',
  'ai_hourly_limit',
  'ai_minute_limit',
  'exams_enabled',
  'assignments_enabled',
  'study_materials_enabled',
  'advanced_access',
  'proctoring_strictness'
];

const BOOLEAN_POLICY_KEYS = new Set([
  'ai_chat_enabled',
  'exams_enabled',
  'assignments_enabled',
  'study_materials_enabled',
  'advanced_access'
]);

const INT_LIMIT_POLICY_KEYS = new Set(['ai_daily_limit', 'ai_hourly_limit', 'ai_minute_limit']);
const VALID_STRICTNESS_VALUES = new Set(['lenient', 'low', 'standard', 'balanced', 'strict', 'high']);

/**
 * Coerces and bounds-checks batch policy fields and optional batchType.
 */
export function sanitizeBatchPolicyPayload(rawBody = {}) {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return { valid: false, error: 'Request body must be a JSON object.' };
  }

  let cleanBatchType = null;
  if (rawBody.batchType !== undefined && rawBody.batchType !== null && rawBody.batchType !== '') {
    const t = String(rawBody.batchType).trim().toLowerCase();
    if (!/^[a-z0-9_-]{2,40}$/.test(t)) {
      return { valid: false, error: 'Invalid batchType identifier.' };
    }
    cleanBatchType = t;
  }

  const filteredPolicy = {};
  for (const field of ALLOWED_BATCH_POLICY_FIELDS) {
    if (rawBody[field] === undefined) continue;
    const val = rawBody[field];
    if (BOOLEAN_POLICY_KEYS.has(field)) {
      if (typeof val !== 'boolean') {
        return { valid: false, error: `${field} must be a boolean.` };
      }
      filteredPolicy[field] = val;
    } else if (INT_LIMIT_POLICY_KEYS.has(field)) {
      if (val === null) {
        filteredPolicy[field] = null;
      } else {
        const num = Number(val);
        if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0 || num > 100000) {
          return { valid: false, error: `${field} must be an integer between 0 and 100000.` };
        }
        filteredPolicy[field] = num;
      }
    } else if (field === 'proctoring_strictness') {
      const s = String(val || '').trim().toLowerCase();
      if (!VALID_STRICTNESS_VALUES.has(s)) {
        return { valid: false, error: 'Invalid proctoring_strictness setting.' };
      }
      filteredPolicy[field] = s;
    }
  }

  return { valid: true, batchType: cleanBatchType, filteredPolicy };
}

/**
 * Normalizes a serialized or plain question option string for authoritative answer comparison.
 */
export function normalizeOptionForComparison(opt) {
  if (opt === null || opt === undefined) return '';
  if (typeof opt !== 'string') {
    if (typeof opt === 'object') {
      const val = String(opt.text || opt.image_url || '').trim();
      return val.toLowerCase();
    }
    return String(opt).trim().toLowerCase();
  }
  const trimmed = opt.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const p = JSON.parse(trimmed);
      if (p && typeof p === 'object') {
        return String(p.text || p.image_url || '').trim().toLowerCase();
      }
    } catch (_) {}
  }
  return trimmed.toLowerCase();
}

/**
 * Unified server-authoritative exam evaluator used identically by live exam submission
 * and post-submission review endpoints so official totals and per-question marks never drift.
 */
export function evaluateExamQuestions({
  questions = [],
  exam = {},
  answers = {},
  subjectiveScores = {},
  marksAdjustments = {},
  questionStatuses = {}
} = {}) {
  const safeAnswers = answers && typeof answers === 'object' ? answers : {};
  const safeSubjScores = subjectiveScores && typeof subjectiveScores === 'object' ? subjectiveScores : {};
  const safeAdjustments = marksAdjustments && typeof marksAdjustments === 'object' ? marksAdjustments : {};
  const safeStatuses = questionStatuses && typeof questionStatuses === 'object' ? questionStatuses : {};

  let totalScore = 0;
  let totalMarks = 0;
  let correctCount = 0;
  let partialCount = 0;
  let wrongCount = 0;
  let unattemptedCount = 0;
  const subjectBreakdown = {};

  const resolveSubject = (q) => {
    const raw = String(q?.topic || exam?.subject || 'General').trim();
    if (!raw) return 'General';
    const lower = raw.toLowerCase();
    if (lower.includes('phys')) return 'Physics';
    if (lower.includes('chem')) return 'Chemistry';
    if (lower.includes('math')) return 'Mathematics';
    if (lower.includes('bio')) return 'Biology';
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  };

  const evaluatedQuestions = (Array.isArray(questions) ? questions : []).map((q, idx) => {
    const qStatus = q?.status;
    const isDropped = qStatus === 'dropped' || Boolean(q?.is_dropped);
    const { positiveMarks: posMarks, negativeMarks: negMarks } = resolveQuestionMarks(q, exam, 4, 0);
    const subjectName = resolveSubject(q);
    if (!subjectBreakdown[subjectName]) {
      subjectBreakdown[subjectName] = {
        total_marks: 0,
        gained_marks: 0,
        correct: 0,
        incorrect: 0,
        unattempted: 0,
        partial: 0,
        time_spent: 0
      };
    }

    if (!isDropped) {
      totalMarks += posMarks;
      subjectBreakdown[subjectName].total_marks += posMarks;
    }

    const studentAnswer = safeAnswers[q.id];
    const hasAnswered = (() => {
      if (studentAnswer === undefined || studentAnswer === null || studentAnswer === '') return false;
      if (typeof studentAnswer === 'string') return studentAnswer.trim().length > 0;
      if (Array.isArray(studentAnswer)) {
        return studentAnswer.some((item) => normalizeOptionForComparison(item).length > 0);
      }
      if (typeof studentAnswer === 'object') {
        if (Array.isArray(studentAnswer.images) && studentAnswer.images.length > 0) return true;
        return normalizeOptionForComparison(studentAnswer).length > 0;
      }
      return true;
    })();

    const timeSpentSec = parseInt(safeStatuses[q.id], 10) || 0;
    subjectBreakdown[subjectName].time_spent += timeSpentSec;
    const qType = q?.question_type || q?.type || 'mcq_single';
    const rawOverride = q?.id !== undefined && q?.id !== null && Object.prototype.hasOwnProperty.call(safeAdjustments, q.id)
      ? safeAdjustments[q.id]
      : undefined;
    const hasNumericOverride = rawOverride !== undefined && rawOverride !== null && rawOverride !== '' && Number.isFinite(Number(rawOverride));
    const numericOverrideVal = hasNumericOverride ? Number(rawOverride) : 0;

    let isCorrect = false;
    let isPartial = false;
    let marksAwarded = 0;

    if (!isDropped && hasNumericOverride && !isManualGradedQuestionType(qType)) {
      const minAllowedOverride = negMarks > 0 ? -negMarks : 0;
      marksAwarded = Math.min(posMarks, Math.max(minAllowedOverride, numericOverrideVal));
      isCorrect = marksAwarded > 0;
      totalScore += marksAwarded;
      subjectBreakdown[subjectName].gained_marks += marksAwarded;
      if (!hasAnswered) {
        unattemptedCount++;
        subjectBreakdown[subjectName].unattempted++;
      } else if (isCorrect) {
        correctCount++;
        subjectBreakdown[subjectName].correct++;
      } else {
        wrongCount++;
        subjectBreakdown[subjectName].incorrect++;
      }
    } else if (!hasAnswered) {
      unattemptedCount++;
      subjectBreakdown[subjectName].unattempted++;
      if (!isDropped && isManualGradedQuestionType(qType)) {
        const directSubj = safeSubjScores[q.id];
        const manualScore = (directSubj !== undefined && directSubj !== null && directSubj !== '')
          ? directSubj
          : (hasNumericOverride ? numericOverrideVal : undefined);
        if (manualScore !== undefined && manualScore !== null && manualScore !== '') {
          const parsedManual = parseFloat(manualScore);
          marksAwarded = Number.isFinite(parsedManual) ? parsedManual : 0;
          isCorrect = marksAwarded > 0;
          totalScore += marksAwarded;
          subjectBreakdown[subjectName].gained_marks += marksAwarded;
        }
      } else {
        marksAwarded = 0;
      }
    } else if (!isDropped) {
      if (isManualGradedQuestionType(qType)) {
        const directSubj = safeSubjScores[q.id];
        const manualScore = (directSubj !== undefined && directSubj !== null && directSubj !== '')
          ? directSubj
          : (hasNumericOverride ? numericOverrideVal : undefined);
        if (manualScore !== undefined && manualScore !== null && manualScore !== '') {
          const parsedManual = parseFloat(manualScore);
          marksAwarded = Number.isFinite(parsedManual) ? parsedManual : 0;
          isCorrect = marksAwarded > 0;
          totalScore += marksAwarded;
          if (isCorrect) {
            correctCount++;
            subjectBreakdown[subjectName].correct++;
          } else {
            wrongCount++;
            subjectBreakdown[subjectName].incorrect++;
          }
          subjectBreakdown[subjectName].gained_marks += marksAwarded;
        } else {
          marksAwarded = 0;
          isCorrect = false;
        }
      } else {
        let correctList = [];
        if (Array.isArray(q.correct_answer)) {
          correctList = q.correct_answer;
        } else if (q.correct_answer !== null && q.correct_answer !== undefined && q.correct_answer !== '') {
          try {
            const parsed = JSON.parse(q.correct_answer);
            correctList = Array.isArray(parsed) ? parsed : [parsed];
          } catch (_) {
            correctList = [q.correct_answer];
          }
        }
        correctList = Array.from(new Set(correctList.map((item) => normalizeOptionForComparison(item)).filter(Boolean)));

        let selectedList = [];
        if (Array.isArray(studentAnswer)) {
          selectedList = Array.from(new Set(studentAnswer.map((item) => normalizeOptionForComparison(item)).filter(Boolean)));
        } else {
          const singleNorm = normalizeOptionForComparison(studentAnswer);
          selectedList = singleNorm ? [singleNorm] : [];
        }

        if (qType === 'numerical_integer' || qType === 'numerical_decimal' || qType === 'numerical') {
          const STRICT_NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
          const STRICT_INT_RE = /^[+-]?\d+$/;
          const trimmedAns = typeof studentAnswer === 'object' ? '' : String(studentAnswer ?? '').trim();
          const parsedRange = parseNumericalRangeSafe(q.correct_answer);
          const isValidSyntax = (qType === 'numerical_integer' && !parsedRange)
            ? STRICT_INT_RE.test(trimmedAns)
            : STRICT_NUMBER_RE.test(trimmedAns);
          const sNum = isValidSyntax ? Number(trimmedAns) : Number.NaN;
          if (!Number.isFinite(sNum)) {
            wrongCount++;
            subjectBreakdown[subjectName].incorrect++;
            marksAwarded = negMarks > 0 ? -negMarks : 0;
            totalScore -= negMarks;
            subjectBreakdown[subjectName].gained_marks -= negMarks;
          } else {
            let correctMatch = false;
            if (parsedRange) {
              const eps = 1e-9;
              correctMatch = sNum >= parsedRange.min - eps && sNum <= parsedRange.max + eps;
            } else {
              const cTrim = String(q.correct_answer ?? '').trim();
              const cNum = STRICT_NUMBER_RE.test(cTrim) ? Number(cTrim) : Number.NaN;
              correctMatch = Number.isFinite(cNum) && (qType === 'numerical_integer'
                ? sNum === cNum
                : Math.abs(sNum - cNum) < 0.0101);
            }
            if (correctMatch) {
              isCorrect = true;
              correctCount++;
              subjectBreakdown[subjectName].correct++;
              marksAwarded = posMarks;
              totalScore += posMarks;
              subjectBreakdown[subjectName].gained_marks += posMarks;
            } else {
              wrongCount++;
              subjectBreakdown[subjectName].incorrect++;
              marksAwarded = negMarks > 0 ? -negMarks : 0;
              totalScore -= negMarks;
              subjectBreakdown[subjectName].gained_marks -= negMarks;
            }
          }
        } else if (qType === 'mcq_multiple' || qType === 'multiple') {
          if (selectedList.length === 0) {
            unattemptedCount++;
            subjectBreakdown[subjectName].unattempted++;
            marksAwarded = 0;
          } else {
            const hasIncorrect = selectedList.some((item) => !correctList.includes(item));
            if (hasIncorrect) {
              wrongCount++;
              subjectBreakdown[subjectName].incorrect++;
              marksAwarded = negMarks > 0 ? -negMarks : 0;
              totalScore -= negMarks;
              subjectBreakdown[subjectName].gained_marks -= negMarks;
            } else if (selectedList.length === correctList.length && correctList.length > 0) {
              isCorrect = true;
              correctCount++;
              subjectBreakdown[subjectName].correct++;
              marksAwarded = posMarks;
              totalScore += posMarks;
              subjectBreakdown[subjectName].gained_marks += posMarks;
            } else if (selectedList.length > 0 && correctList.length > 0) {
              isPartial = true;
              partialCount++;
              subjectBreakdown[subjectName].partial++;
              marksAwarded = computeMcqMultiplePartialScore(selectedList.length, correctList.length, posMarks);
              totalScore += marksAwarded;
              subjectBreakdown[subjectName].gained_marks += marksAwarded;
            }
          }
        } else {
          // mcq_single, true_false, single: require strictly 1 selected option
          if (selectedList.length === 1 && correctList.includes(selectedList[0])) {
            isCorrect = true;
            correctCount++;
            subjectBreakdown[subjectName].correct++;
            marksAwarded = posMarks;
            totalScore += posMarks;
            subjectBreakdown[subjectName].gained_marks += posMarks;
          } else {
            wrongCount++;
            subjectBreakdown[subjectName].incorrect++;
            marksAwarded = negMarks > 0 ? -negMarks : 0;
            totalScore -= negMarks;
            subjectBreakdown[subjectName].gained_marks -= negMarks;
          }
        }
      }
    }

    return {
      ...q,
      display_order: idx + 1,
      student_answer: studentAnswer !== undefined ? studentAnswer : null,
      is_attempted: hasAnswered,
      is_correct: isCorrect,
      is_partial: isPartial,
      is_dropped: isDropped,
      marks_awarded: marksAwarded,
      time_spent_seconds: timeSpentSec,
      positive_marks_effective: posMarks,
      negative_marks_effective: negMarks
    };
  });

  const finalTotalMarks = exam?.total_marks ? parseFloat(exam.total_marks) : totalMarks;
  const { rawTotalScore, clampedScore, percentage } = computeClampedScoreSummary(totalScore, finalTotalMarks);
  const attemptedTotal = correctCount + partialCount + wrongCount;
  const accuracy = attemptedTotal > 0 ? Math.round((correctCount / attemptedTotal) * 1000) / 10 : null;

  return {
    totalScore,
    rawTotalScore,
    totalMarks,
    finalTotalMarks,
    clampedScore,
    percentage,
    accuracy,
    correctCount,
    partialCount,
    wrongCount,
    unattemptedCount,
    subjectBreakdown,
    evaluatedQuestions
  };
}

/**
 * Resolves a session token from an Express request with strict Authorization: Bearer
 * precedence over cookies so a forged or dummy Bearer header can never silently fall back
 * to authenticating via browser cookies, and stale cookies never shadow fresh Bearer tokens.
 */
export function extractRequestAuthToken(req, { isExamAuthorizedRoute = false } = {}) {
  const headers = req?.headers || {};
  const cookies = req?.cookies || {};
  const authHeader = headers.authorization || headers.Authorization || '';

  if (typeof authHeader === 'string' && /^Bearer\s+/i.test(authHeader.trim())) {
    const bearer = authHeader.trim().slice(7).trim();
    return { token: bearer, source: 'bearer', explicitBearer: true };
  }

  const cookieToken = String(
    cookies.hrta_session_token ||
    cookies.adminToken ||
    cookies.admin_token ||
    cookies.sessionToken ||
    cookies.studentSessionToken ||
    cookies.token ||
    ''
  ).trim();
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie', explicitBearer: false };
  }

  const headerToken = String(
    (isExamAuthorizedRoute ? headers['x-exam-session-token'] : '') ||
    headers['x-session-token'] ||
    headers['x-admin-token'] ||
    headers['x-student-session-token'] ||
    ''
  ).trim();

  return {
    token: headerToken,
    source: headerToken ? 'header' : 'none',
    explicitBearer: false
  };
}

/**
 * Validates whether an Authorization: Bearer header is structurally well-formed enough
 * to waive cookie-CSRF checks (prevents dummy `Bearer x` headers from waiving CSRF).
 */
export function hasCsrfExemptBearerToken(req) {
  const headers = req?.headers || {};
  const cookies = req?.cookies || {};
  const authHeader = headers.authorization || headers.Authorization || '';
  if (typeof authHeader !== 'string' || !/^Bearer\s+/i.test(authHeader.trim())) {
    return false;
  }
  const bearer = authHeader.trim().slice(7).trim();
  if (!bearer || bearer.length < 24) {
    return false;
  }
  const hasAuthCookies = Boolean(
    cookies.hrta_session_token ||
    cookies.adminToken ||
    cookies.admin_token ||
    cookies.sessionToken ||
    cookies.studentSessionToken ||
    cookies.token
  );
  const looksStructured =
    /^[\w-]+\.[\w-]+\.[\w-]+$/.test(bearer) ||
    /^[\w-]+\.[\w-]+\.\d+\.[a-f0-9]{32,}$/i.test(bearer) ||
    /^[a-f0-9]{32,}$/i.test(bearer);

  return looksStructured;
}

/**
 * Masks full date of birth down to birth year for public verification links so
 * shared QR badges never expose the candidate's full login DOB secret.
 */
export function maskDobForPublicVerification(rawDob) {
  if (!rawDob) return null;
  const text = String(rawDob).trim();
  if (!text) return null;

  let year = null;
  const isoMatch = text.match(/^((?:19|20)\d{2})[-/]\d{1,2}[-/]\d{1,2}(?:[T\s].*)?$/);
  if (isoMatch) {
    year = isoMatch[1];
  } else {
    const dmyMatch = text.match(/^\d{1,2}[-/]\d{1,2}[-/]((?:19|20)\d{2})$/);
    if (dmyMatch) {
      year = dmyMatch[1];
    } else {
      const yearFallback = text.match(/\b((?:19|20)\d{2})\b/);
      if (yearFallback) {
        year = yearFallback[1];
      }
    }
  }

  return year ? `**/**/${year}` : null;
}

/**
 * Evaluates row-level student access for global/optional-scoped study_materials
 * while staying compatible with minimal legacy table schemas.
 */
export function evaluateStudyMaterialRowAccess({
  row,
  hasBatchAccess = false,
  matchesTargetStudent = false
} = {}) {
  if (!row || typeof row !== 'object') return false;

  if (row.status != null && String(row.status).trim() !== '') {
    const statusNorm = String(row.status).trim().toLowerCase();
    if (!['published', 'active', 'public'].includes(statusNorm)) {
      return false;
    }
  }

  if (row.target_student_id != null && String(row.target_student_id).trim() !== '') {
    return Boolean(matchesTargetStudent);
  }

  if (row.batch_id != null && String(row.batch_id).trim() !== '' && row.is_public !== true) {
    return Boolean(hasBatchAccess);
  }

  return true;
}

/**
 * Evaluates row-level student access for batch_study_materials including
 * per-student target_student_id isolation inside shared batches.
 */
export function evaluateBatchStudyMaterialRowAccess({
  row,
  hasBatchAccess = false,
  matchesTargetStudent = false
} = {}) {
  if (!row || typeof row !== 'object') return false;

  if (row.target_student_id != null && String(row.target_student_id).trim() !== '') {
    if (!matchesTargetStudent) return false;
  }

  if (!row.batch_id || !hasBatchAccess) {
    return false;
  }

  return true;
}

/**
 * Centralized ownership & enrollment check for Cloudinary assets referenced by
 * /api/sign-url and /api/assets/secure-stream.
 */
export async function isStudentAuthorizedForCloudinaryAsset({
  callerId,
  role,
  cleanUrl,
  publicIdWithExt,
  isAdminRoleFn,
  supabaseAdmin,
  stripSqlLikeWildcardsFn,
  isStudentAuthorizedForExamFn,
  hasStudentBatchAccessFn,
  areStudentIdentitiesMatchingFn
} = {}) {
  if (typeof isAdminRoleFn === 'function' && isAdminRoleFn(role)) {
    return true;
  }

  const safeCallerId = String(callerId || '').trim();
  if (!safeCallerId) {
    return false;
  }

  if (safeCallerId.length >= 8 && publicIdWithExt) {
    const escapedCallerId = safeCallerId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|[/_-])${escapedCallerId}(?:[/_.-]|$)`).test(publicIdWithExt)) {
      return true;
    }
  }

  if (!supabaseAdmin) {
    return false;
  }

  const safePublicId = typeof stripSqlLikeWildcardsFn === 'function'
    ? stripSqlLikeWildcardsFn(publicIdWithExt || cleanUrl)
    : String(publicIdWithExt || cleanUrl || '').replace(/[%_\\]/g, '').trim();

  if (safePublicId) {
    try {
      const { data: subjRow } = await supabaseAdmin
        .from('subjective_uploads')
        .select('id, student_id')
        .eq('student_id', safeCallerId)
        .ilike('image_url', `%${safePublicId}%`)
        .limit(1)
        .maybeSingle();
      if (subjRow) return true;
    } catch (_) {}
  }

  try {
    const [photoMatch, idCardMatch] = await Promise.all([
      supabaseAdmin.from('students').select('id').eq('id', safeCallerId).eq('photo_url', cleanUrl).limit(1).maybeSingle(),
      supabaseAdmin.from('students').select('id').eq('id', safeCallerId).eq('id_card_url', cleanUrl).limit(1).maybeSingle()
    ]);
    if (photoMatch?.data || idCardMatch?.data) return true;
  } catch (_) {}

  try {
    const { data: qRows } = await supabaseAdmin
      .from('questions')
      .select('exam_id')
      .eq('image_url', cleanUrl)
      .limit(20);
    const examIds = [...new Set((qRows || []).map((r) => r?.exam_id).filter(Boolean))];
    for (const examId of examIds) {
      if (typeof isStudentAuthorizedForExamFn === 'function' && await isStudentAuthorizedForExamFn(safeCallerId, examId, role)) {
        return true;
      }
    }
  } catch (_) {}

  try {
    const { data: matRows } = await supabaseAdmin
      .from('study_materials')
      .select('*')
      .eq('file_url', cleanUrl)
      .limit(20);
    for (const row of matRows || []) {
      const matchesTargetStudent = row?.target_student_id
        ? (typeof areStudentIdentitiesMatchingFn === 'function'
          ? await areStudentIdentitiesMatchingFn(safeCallerId, row.target_student_id)
          : String(safeCallerId) === String(row.target_student_id))
        : false;
      const hasBatchAccess = row?.batch_id && row?.is_public !== true && typeof hasStudentBatchAccessFn === 'function'
        ? await hasStudentBatchAccessFn(safeCallerId, row.batch_id)
        : false;
      if (evaluateStudyMaterialRowAccess({ row, hasBatchAccess, matchesTargetStudent })) {
        return true;
      }
    }
  } catch (_) {}

  try {
    const { data: bMatRows } = await supabaseAdmin
      .from('batch_study_materials')
      .select('id, batch_id, target_student_id')
      .eq('file_url', cleanUrl)
      .limit(20);
    for (const row of bMatRows || []) {
      const matchesTargetStudent = row?.target_student_id
        ? (typeof areStudentIdentitiesMatchingFn === 'function'
          ? await areStudentIdentitiesMatchingFn(safeCallerId, row.target_student_id)
          : String(safeCallerId) === String(row.target_student_id))
        : false;
      if (row?.target_student_id && !matchesTargetStudent) {
        continue;
      }
      const hasBatchAccess = row?.batch_id && typeof hasStudentBatchAccessFn === 'function'
        ? await hasStudentBatchAccessFn(safeCallerId, row.batch_id)
        : false;
      if (evaluateBatchStudyMaterialRowAccess({ row, hasBatchAccess, matchesTargetStudent })) {
        return true;
      }
    }
  } catch (_) {}

  try {
    const { data: mainBatchRow } = await supabaseAdmin
      .from('batches')
      .select('id, status')
      .eq('thumbnail_url', cleanUrl)
      .limit(1)
      .maybeSingle();
    if (mainBatchRow && String(mainBatchRow.status || 'active').toLowerCase() === 'active') {
      return true;
    }
  } catch (_) {}

  try {
    const { data: batchRow } = await supabaseAdmin
      .from('course_batches')
      .select('id')
      .eq('banner_url', cleanUrl)
      .limit(1)
      .maybeSingle();
    if (batchRow) return true;
  } catch (_) {}

  return false;
}

export function parseCloudinaryAssetPath(rawUrl, configuredCloud = '') {
  const urlCheck = validateSafeCloudinaryUrl(rawUrl, configuredCloud);
  if (!urlCheck.valid) return null;
  const parts = urlCheck.pathname.split('/').filter(Boolean);
  const idx = parts.findIndex((seg) => ['upload', 'authenticated', 'private'].includes(seg));
  if (idx === -1) return null;
  const cloudName = parts[0] || '';
  const pathResourceType = parts[idx - 1];
  let deliveryType = parts[idx] || 'upload';
  let remaining = parts.slice(idx + 1);
  if (remaining.length > 0 && /^s--[a-zA-Z0-9_-]+--$/.test(remaining[0])) {
    remaining = remaining.slice(1);
  }
  const versionToken = (remaining.length > 0 && /^v\d+$/.test(remaining[0])) ? remaining[0] : null;
  if (versionToken) {
    remaining = remaining.slice(1);
  }
  const publicIdWithExt = remaining.join('/');
  if (!publicIdWithExt) return null;
  const ext = (publicIdWithExt.split('.').pop() || '').toLowerCase();
  const resourceType = ['image', 'raw', 'video'].includes(pathResourceType)
    ? pathResourceType
    : (['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)
      ? 'image'
      : (['mp4', 'mkv', 'avi', 'mov', 'webm'].includes(ext) ? 'video' : 'raw'));
  const canonicalPrefix = [cloudName, resourceType, deliveryType, versionToken].filter(Boolean).join('/');
  return {
    cloudName,
    resourceType,
    deliveryType,
    publicIdWithExt,
    canonicalUrl: `https://res.cloudinary.com/${canonicalPrefix}/${publicIdWithExt}`
  };
}

export function signCloudinaryAssetUrl(rawUrl, {
  cloudinaryClient = null,
  cloudName = '',
  ttlSeconds = 900,
  onlyPrivateTypes = false
} = {}) {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
  const resolvedCloud = String(cloudName || '').trim();
  const parsedAsset = parseCloudinaryAssetPath(rawUrl, resolvedCloud);
  if (!parsedAsset || !cloudinaryClient || typeof cloudinaryClient.url !== 'function') {
    return rawUrl;
  }
  if (onlyPrivateTypes && parsedAsset.deliveryType === 'upload') {
    return rawUrl;
  }
  try {
    return cloudinaryClient.url(parsedAsset.publicIdWithExt, {
      sign_url: true,
      type: parsedAsset.deliveryType,
      expires_at: Math.floor(Date.now() / 1000) + Math.max(60, Number(ttlSeconds) || 900),
      secure: true,
      resource_type: parsedAsset.resourceType
    });
  } catch (_) {
    return rawUrl;
  }
}

export async function resolvePrivateMediaUrl(rawUrl, {
  cloudinaryClient = null,
  supabaseAdmin = null,
  cloudName = '',
  ttlSeconds = 1800,
  onlyPrivateCloudinary = true
} = {}) {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
  const trimmed = rawUrl.trim();
  if (!trimmed) return rawUrl;

  if (trimmed.startsWith('storage://')) {
    const rest = trimmed.slice('storage://'.length);
    const slashIdx = rest.indexOf('/');
    if (slashIdx > 0 && supabaseAdmin?.storage) {
      const bucket = rest.slice(0, slashIdx);
      const objectPath = rest.slice(slashIdx + 1);
      try {
        const { data, error } = await supabaseAdmin.storage.from(bucket).createSignedUrl(objectPath, Math.max(60, Number(ttlSeconds) || 1800));
        if (!error && data?.signedUrl) {
          return data.signedUrl;
        }
      } catch (_) {}
    }
    return '';
  }

  try {
    const parsed = new URL(trimmed);
    const storageMatch = parsed.pathname.match(/^\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/);
    if (storageMatch && supabaseAdmin?.storage) {
      const [, bucket, encodedPath] = storageMatch;
      const objectPath = decodeURIComponent(encodedPath);
      try {
        const { data, error } = await supabaseAdmin.storage.from(bucket).createSignedUrl(objectPath, Math.max(60, Number(ttlSeconds) || 1800));
        if (!error && data?.signedUrl) {
          return data.signedUrl;
        }
      } catch (_) {}
    }
  } catch (_) {}

  if (isCloudinaryAssetUrl(trimmed)) {
    return signCloudinaryAssetUrl(trimmed, {
      cloudinaryClient,
      cloudName,
      ttlSeconds,
      onlyPrivateTypes: onlyPrivateCloudinary
    });
  }

  return trimmed;
}

export function isCloudinaryAssetUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.hostname.toLowerCase() === 'res.cloudinary.com';
  } catch (_) {
    return false;
  }
}

export async function signSubjectiveAnswersMedia(answers, signOpts = {}) {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return answers;
  let mutated = false;
  const cloned = { ...answers };
  for (const [qKey, val] of Object.entries(answers)) {
    if (!qKey || UNSAFE_PROP_KEYS.has(qKey)) continue;
    if (!val || typeof val !== 'object' || !Array.isArray(val.images) || val.images.length === 0) continue;
    const signedImages = await Promise.all(
      val.images.map(async (img) => {
        if (!img || typeof img !== 'object' || !img.secure_url) return img;
        const signedUrl = await resolvePrivateMediaUrl(img.secure_url, {
          ...signOpts,
          onlyPrivateCloudinary: true
        });
        if (signedUrl && signedUrl !== img.secure_url) {
          mutated = true;
          return { ...img, secure_url: signedUrl };
        }
        return img;
      })
    );
    cloned[qKey] = { ...val, images: signedImages };
  }
  return mutated ? cloned : answers;
}

export {
  toNullableBoolean,
  resolveExamProctoringFlags,
  normalizeExamProctoringWriteFields
} from '../src/lib/proctoringPolicy.js';

