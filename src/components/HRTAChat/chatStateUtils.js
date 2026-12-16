/**
 * Pure state helpers for HRTA AI Doubt Solver.
 * Decouples quota/lockout/burst classification and display formatting
 * from React rendering so edge cases are 100% deterministic and unit-tested.
 */

export const ACADEMIC_SUBJECTS = [
  'General',
  'Physics',
  'Chemistry',
  'Mathematics',
  'Biology'
];

export const STARTER_PROMPTS = [
  {
    id: 'physics-derivation',
    subject: 'Physics',
    icon: 'book',
    label: 'Derive minimum speed at the bottom of a vertical loop',
    prompt: 'Explain the minimum speed needed at the lowest point of a vertical circular loop so a particle completes the circle without slackening the string, step by step.'
  },
  {
    id: 'chemistry-mechanism',
    subject: 'Chemistry',
    icon: 'flask',
    label: 'Compare SN1 and SN2 reaction mechanisms clearly',
    prompt: 'Compare SN1 and SN2 nucleophilic substitution mechanisms with stereochemistry, solvent effects, and reactivity order.'
  },
  {
    id: 'math-calculus',
    subject: 'Mathematics',
    icon: 'sigma',
    label: 'Walk through definite integration strategies with an example',
    prompt: 'How do I choose between substitution, integration by parts, and King’s property for definite integrals? Walk through one solved example.'
  }
];

/**
 * Resolves the student's greeting name and avatar initial without hardcoded personal fallbacks.
 */
export function resolveStudentIdentity(student) {
  const rawFull = typeof student?.full_name === 'string' && student.full_name.trim()
    ? student.full_name.trim()
    : typeof student?.name === 'string' && student.name.trim()
      ? student.name.trim()
      : '';

  if (!rawFull) {
    return {
      fullName: 'Student',
      firstName: 'Student',
      initial: 'S'
    };
  }

  const firstName = rawFull.split(/\s+/)[0] || 'Student';
  return {
    fullName: rawFull,
    firstName,
    initial: firstName.charAt(0).toUpperCase() || 'S'
  };
}

/**
 * Formats remaining milliseconds into tabular HH:MM:SS.
 */
export function formatCountdownHMS(remainingMs) {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return '00:00:00';
  const totalSec = Math.ceil(remainingMs / 1000);
  const hours = String(Math.floor(totalSec / 3600)).padStart(2, '0');
  const mins = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
  const secs = String(totalSec % 60).padStart(2, '0');
  return `${hours}:${mins}:${secs}`;
}

/**
 * Classifies non-success responses from POST /api/ai/chat.
 * Critically separates short per-minute burst cooldowns (isLocked === false)
 * from genuine 5-hour daily quota lockouts (isLocked === true) so legitimate
 * students are NEVER falsely locked for 5 hours.
 */
export function classifyChatErrorResponse(status, data = {}, prevQuota = null) {
  const payload = data && typeof data === 'object' ? data : {};

  // 1. Admin / Exam / Enrollment Access Denied (403 or explicit disabled flag)
  if (status === 403 || payload.accessDenied || payload.disabled) {
    return {
      type: 'access_denied',
      error: payload.error || 'AI Doubt Solving access is currently disabled for your account or batch.',
      quotaPatch: {
        ...(prevQuota || {}),
        accessGranted: false,
        disabled: true,
        isLocked: false,
        error: payload.error || 'AI Doubt Solving access is currently disabled for your account or batch.'
      }
    };
  }

  // 2. Genuine Daily Quota Lockout (ONLY when server explicitly confirms isLocked or lockUntil)
  const isGenuineDailyLock =
    payload.isLocked === true ||
    (payload.quotaExceeded === true && Boolean(payload.lockUntil));

  if (isGenuineDailyLock) {
    const remainingSec = Math.max(60, Number(payload.remainingCooldownSeconds) || 3600);
    const lockUntil = payload.lockUntil || new Date(Date.now() + remainingSec * 1000).toISOString();
    const realLimit = Number.isFinite(Number(payload.limit))
      ? Number(payload.limit)
      : Number.isFinite(Number(prevQuota?.limit))
        ? Number(prevQuota.limit)
        : 0;
    const realUsed = Number.isFinite(Number(payload.used))
      ? Number(payload.used)
      : realLimit;

    return {
      type: 'quota_lockout',
      error: payload.error || 'Daily AI question limit reached. Access resets at 12:00 AM IST.',
      lockout: {
        lockUntil,
        remainingCooldownSeconds: remainingSec,
        limit: realLimit,
        used: realUsed,
        error: payload.error || 'Daily AI question limit reached. Access resets at 12:00 AM IST.'
      },
      quotaPatch: {
        ...(prevQuota || {}),
        accessGranted: true,
        disabled: false,
        isLocked: true,
        lockUntil,
        limit: realLimit,
        used: realUsed,
        remaining: 0
      }
    };
  }

  // 3. Per-Minute / Per-Hour Cooldown (429 with isLocked: false — bounded wait, NEVER truncated to 120s on hourly caps)
  if (status === 429 || payload.burstLimited === true || payload.hourlyLimited === true) {
    const retryAfterSeconds = Math.max(
      5,
      Math.min(3600, Number(payload.retryAfterSeconds) || Number(payload.retryAfter) || 30)
    );
    const hasValidLimit = Number.isFinite(Number(payload.limit)) && Number(payload.limit) > 0;
    const hasValidUsed = Number.isFinite(Number(payload.used)) && Number(payload.used) >= 0;

    return {
      type: 'burst_cooldown',
      retryAfterSeconds,
      error: payload.error || `Please wait ${retryAfterSeconds} seconds before sending another doubt.`,
      quotaPatch: hasValidLimit
        ? {
            ...(prevQuota || {}),
            accessGranted: true,
            disabled: false,
            isLocked: false,
            limit: Number(payload.limit),
            used: hasValidUsed ? Number(payload.used) : (prevQuota?.used ?? 0),
            remaining: Number.isFinite(Number(payload.remaining))
              ? Number(payload.remaining)
              : Math.max(0, Number(payload.limit) - (hasValidUsed ? Number(payload.used) : (prevQuota?.used ?? 0)))
          }
        : null
    };
  }

  // 4. Generic validation / guardrail / temporary server error
  return {
    type: 'general_error',
    error: payload.error || 'HRTA AI is temporarily busy. Please try again in a moment.',
    quotaPatch: null
  };
}

/**
 * Normalizes quota state returned on a successful POST /api/ai/chat response,
 * including activating the 5-hour lockout banner immediately after the final
 * allowed question completes.
 */
export function extractSuccessQuotaUpdate(quotaPayload, prevQuota = null) {
  if (!quotaPayload || typeof quotaPayload !== 'object') {
    return { quota: prevQuota, lockout: null };
  }

  const limit = Number.isFinite(Number(quotaPayload.limit))
    ? Number(quotaPayload.limit)
    : (prevQuota?.limit ?? 0);
  const used = Number.isFinite(Number(quotaPayload.used))
    ? Number(quotaPayload.used)
    : (prevQuota?.used ?? 0);
  const remaining = Number.isFinite(Number(quotaPayload.remaining))
    ? Number(quotaPayload.remaining)
    : Math.max(0, limit - used);
  const isLocked = Boolean(quotaPayload.isLocked && quotaPayload.lockUntil);

  const nextQuota = {
    ...(prevQuota || {}),
    accessGranted: quotaPayload.accessGranted !== false,
    disabled: Boolean(quotaPayload.disabled),
    limit,
    used,
    remaining,
    isLocked,
    lockUntil: isLocked ? quotaPayload.lockUntil : null
  };

  const lockout = isLocked
    ? {
        lockUntil: quotaPayload.lockUntil,
        remainingCooldownSeconds: Number(quotaPayload.remainingCooldownSeconds) || 3600,
        limit,
        used,
        error: `Daily limit of ${limit} questions reached. Access resets at 12:00 AM IST or immediately when unlocked by an administrator.`
      }
    : null;

  return { quota: nextQuota, lockout };
}
