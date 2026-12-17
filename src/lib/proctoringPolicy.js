/**
 * Canonical Proctoring Activation & Mode Resolver
 * Shared 1:1 across Admin UI, Express Backend, Student Entry Gates, and Exam Terminal
 * so exam proctoring flags never drift or disable each other unintentionally.
 */

export function toNullableBoolean(value) {
  if (value === true) return true;
  if (value === false) return false;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }
  return null;
}

/**
 * Resolves authoritative per-exam proctoring behavior:
 *  - proctoringEnabled: master proctoring (Face verification gate, SystemCheckGate, camera/mic, LiveKit/WebRTC)
 *  - aiProctoringEnabled: vision & acoustic AI heuristics / cloud ML inspection (only active when proctoringEnabled is true)
 *  - strictModeEnabled: fullscreen lock, tab-switch UFM, focus loss & restricted shortcuts
 *
 * Crucially, disabling AI Vision (enable_ai_proctoring: false) while keeping master proctoring
 * active (enable_proctoring: true) preserves live webcam/mic/screen proctoring instead of turning
 * off the entire proctoring stack. Meanwhile, disabling enable_proctoring turns off both camera
 * proctoring and AI vision while allowing strict_mode to remain independently controllable.
 */
export function resolveExamProctoringFlags(exam) {
  if (!exam || typeof exam !== 'object') {
    return {
      proctoringEnabled: false,
      aiProctoringEnabled: false,
      strictModeEnabled: false
    };
  }

  const ep = toNullableBoolean(exam.enable_proctoring);
  const ai = toNullableBoolean(exam.enable_ai_proctoring);
  const legacy = toNullableBoolean(
    exam.is_proctored ?? exam.proctored ?? exam.proctoring_enabled
  );
  const strict = toNullableBoolean(exam.strict_mode);

  let proctoringEnabled;
  if (ep === false) {
    proctoringEnabled = false;
  } else if (ep === true) {
    proctoringEnabled = true;
  } else if (legacy !== null) {
    proctoringEnabled = legacy;
  } else if (ai !== null) {
    proctoringEnabled = ai;
  } else {
    proctoringEnabled = true;
  }

  const aiProctoringEnabled = proctoringEnabled
    ? (ai === null ? true : ai)
    : false;

  const strictModeEnabled = strict === null ? proctoringEnabled : strict;

  return {
    proctoringEnabled,
    aiProctoringEnabled,
    strictModeEnabled
  };
}

/**
 * Normalizes outgoing Admin create/update/toggle exam payloads using ONLY real
 * database columns on public.exams (`enable_proctoring`, `enable_ai_proctoring`, `strict_mode`)
 * so partial/full writes never drift out of sync or emit nonexistent columns.
 */
export function normalizeExamProctoringWriteFields(input = {}, { applyDefaults = false } = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const epIn = toNullableBoolean(src.enable_proctoring);
  const aiIn = toNullableBoolean(src.enable_ai_proctoring);
  const legacyIn = toNullableBoolean(src.is_proctored);
  const strictIn = toNullableBoolean(src.strict_mode);

  const hasAnyProctorInput = epIn !== null || aiIn !== null || legacyIn !== null;
  const result = {};

  if (hasAnyProctorInput || applyDefaults) {
    let ep;
    if (epIn !== null) {
      ep = epIn;
    } else if (legacyIn !== null) {
      ep = legacyIn;
    } else if (aiIn !== null) {
      ep = aiIn;
    } else {
      ep = true;
    }

    // AI vision cannot run without camera/media proctoring active; if caller explicitly
    // disables enable_proctoring, keep enable_ai_proctoring synchronized to false.
    let ai;
    if (!ep) {
      ai = false;
    } else if (aiIn !== null) {
      ai = aiIn;
    } else if (epIn !== null) {
      // Preserve existing/caller preference when not supplied on partial PUT unless applyDefaults
      if (applyDefaults) ai = true;
    }

    result.enable_proctoring = ep;
    if (ai !== undefined) {
      result.enable_ai_proctoring = ai;
    }
  }

  if (strictIn !== null) {
    result.strict_mode = strictIn;
  } else if (applyDefaults && result.enable_proctoring !== undefined) {
    result.strict_mode = result.enable_proctoring;
  }

  return result;
}
