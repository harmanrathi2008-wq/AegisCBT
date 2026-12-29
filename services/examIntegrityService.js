/**
 * AegisCBT — Server-Authoritative Exam Integrity & Telemetry Replay Guard
 * Pure, decoupled logic for:
 *  1. Deterministic per-candidate question & option randomization from a server-side seed
 *     (so leaked screenshots are far less useful, while reloads keep identical order).
 *  2. Server-authoritative exam window & answer acceptance validation.
 *  3. Replay-protected telemetry event verification (server-issued nonce + monotonic
 *     sequence number per session + short timestamp drift window).
 *
 * Threat-model note:
 *  Signed client telemetry prevents in-transit tampering and naive replay, NOT event
 *  suppression on an untrusted candidate device. Client telemetry must always be treated
 *  as a human-reviewable risk signal, never as standalone proof or auto-disqualification.
 */

import crypto from 'crypto';

// Phrases that must remain anchored in place when shuffling MCQ options
const ANCHORED_OPTION_PATTERNS = [
  /^\s*(all|none)\s+of\s+the\s+above/i,
  /^\s*both\s+\(?[a-d]\)?\s+and\s+\(?[a-d]\)?/i,
  /^\s*cannot\s+be\s+determined/i,
  /^\s*data\s+inadequate/i
];

function extractOptionText(opt) {
  if (typeof opt === 'string') return opt;
  if (opt && typeof opt === 'object') {
    return String(opt.text ?? opt.label ?? opt.value ?? '');
  }
  return '';
}

function isAnchoredOption(opt) {
  const txt = extractOptionText(opt).trim();
  return ANCHORED_OPTION_PATTERNS.some((re) => re.test(txt));
}

let ephemeralOrderSecret = null;
let ephemeralTelemetryRoot = null;

function resolveExamOrderSecret(explicitSecret = '') {
  const candidate = String(
    explicitSecret || process.env.EXAM_SHUFFLE_SECRET || process.env.EXAM_ORDER_SECRET || process.env.SERVER_SECRET || process.env.JWT_SECRET || ''
  ).trim();
  if (candidate) return candidate;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('[CRITICAL SECURITY CONFIGURATION] EXAM_SHUFFLE_SECRET (or EXAM_ORDER_SECRET/SERVER_SECRET/JWT_SECRET) is required in production.');
  }
  if (!ephemeralOrderSecret) {
    ephemeralOrderSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralOrderSecret;
}

function resolveTelemetryEphemeralRoot(explicitSecret = '') {
  const candidate = String(
    explicitSecret || process.env.APP_HMAC_SECRET || process.env.SERVER_SECRET || process.env.JWT_SECRET || ''
  ).trim();
  if (candidate) return candidate;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('[CRITICAL SECURITY CONFIGURATION] APP_HMAC_SECRET (or SERVER_SECRET/JWT_SECRET) is required in production.');
  }
  if (!ephemeralTelemetryRoot) {
    ephemeralTelemetryRoot = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralTelemetryRoot;
}

/**
 * Derives a deterministic 32-byte server-side seed for a specific candidate's exam attempt.
 */
export function deriveCandidateExamSeed({
  examId,
  studentId,
  attemptNumber = 1,
  serverSecret = ''
}) {
  const secret = resolveExamOrderSecret(serverSecret);
  const material = `exam-order:v1:${String(examId || '').trim()}:${String(studentId || '').trim().toLowerCase()}:${Number(attemptNumber) || 1}`;
  return crypto.createHmac('sha256', secret).update(material).digest();
}

/**
 * Deterministic PRNG seeded from a 32-byte Buffer using SHA-256 counter mode.
 * Returns numbers uniformly in [0, 1).
 */
export function createSeededPrng(seedBuffer) {
  const baseSeed = Buffer.isBuffer(seedBuffer)
    ? seedBuffer
    : crypto.createHash('sha256').update(String(seedBuffer || '')).digest();
  let counter = 0;

  return function nextFloat() {
    const counterBuf = Buffer.alloc(4);
    counterBuf.writeUInt32BE(counter++, 0);
    const digest = crypto.createHash('sha256').update(baseSeed).update(counterBuf).digest();
    const uint32 = digest.readUInt32BE(0);
    return uint32 / 0x100000000;
  };
}

/**
 * Pure Fisher-Yates shuffle driven by a deterministic PRNG.
 */
export function deterministicShuffle(items, seedBuffer) {
  const arr = Array.isArray(items) ? [...items] : [];
  if (arr.length <= 1) return arr;
  const rng = createSeededPrng(seedBuffer);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Deterministically shuffles options for an MCQ question while keeping anchored
 * options ("All of the above", "None of the above", "Both A and B") at the end.
 */
export function shuffleOptionsForCandidate(question, baseSeed) {
  if (!question || !Array.isArray(question.options) || question.options.length <= 1) {
    return question;
  }

  const qType = String(question.question_type || '').toLowerCase();
  const isMcq = ['mcq_single', 'single', 'mcq_multiple', 'multiple'].includes(qType);
  if (!isMcq) {
    return question;
  }

  const movable = [];
  const anchored = [];
  for (const opt of question.options) {
    if (isAnchoredOption(opt)) {
      anchored.push(opt);
    } else {
      movable.push(opt);
    }
  }

  const qSeed = crypto
    .createHash('sha256')
    .update(baseSeed)
    .update(`:opt:${String(question.id || question.order_index || '')}`)
    .digest();

  const shuffledMovable = deterministicShuffle(movable, qSeed);
  return {
    ...question,
    options: [...shuffledMovable, ...anchored]
  };
}

/**
 * Server-authoritative per-candidate randomization of question order and MCQ options.
 * - Preserves subject/topic grouping when `shuffleWithinSections` is true (default),
 *   so multi-subject exams keep clean subject sections while randomizing every question
 *   inside each section.
 * - Attaches a non-secret `order_seed_fingerprint` (first 12 hex chars of SHA-256(seed))
 *   for auditability without leaking the server secret.
 */
export function randomizeQuestionsForCandidate(questions = [], {
  examId,
  studentId,
  attemptNumber = 1,
  serverSecret = '',
  randomizeQuestions = true,
  randomizeOptions = true,
  shuffleWithinSections = true
} = {}) {
  const list = Array.isArray(questions) ? questions.map((q) => ({ ...q })) : [];
  const seed = deriveCandidateExamSeed({ examId, studentId, attemptNumber, serverSecret });
  const orderSeedFingerprint = crypto.createHash('sha256').update(seed).digest('hex').slice(0, 12);

  if (list.length === 0) {
    return { questions: [], orderSeedFingerprint };
  }

  let ordered = list;
  if (randomizeQuestions) {
    if (shuffleWithinSections) {
      const sectionOrder = [];
      const bySection = new Map();
      for (const q of list) {
        const key = String(q.topic || q.subject || '__default__').trim();
        if (!bySection.has(key)) {
          bySection.set(key, []);
          sectionOrder.push(key);
        }
        bySection.get(key).push(q);
      }

      ordered = [];
      for (const secKey of sectionOrder) {
        const secSeed = crypto.createHash('sha256').update(seed).update(`:sec:${secKey}`).digest();
        const shuffledSec = deterministicShuffle(bySection.get(secKey), secSeed);
        ordered.push(...shuffledSec);
      }
    } else {
      ordered = deterministicShuffle(list, seed);
    }
  }

  const finalQuestions = ordered.map((q, idx) => {
    const withOptions = randomizeOptions ? shuffleOptionsForCandidate(q, seed) : q;
    return {
      ...withOptions,
      display_order: idx + 1
    };
  });

  return {
    questions: finalQuestions,
    orderSeedFingerprint
  };
}

/**
 * Server-authoritative exam timing & answer acceptance window validator.
 * Checks global exam schedule (start_datetime / end_datetime) AND individual
 * candidate attempt timer (started_at + duration_minutes + gracePeriodMs).
 */
export function validateExamAcceptanceWindow({
  exam = {},
  draft = null,
  accommodations = null,
  nowMs = Date.now(),
  hasPersonalOverride = false,
  isLateApproved = false,
  gracePeriodMs = 2 * 60 * 1000
} = {}) {
  const startMs = exam?.start_datetime ? Date.parse(exam.start_datetime) : NaN;
  const endMs = exam?.end_datetime ? Date.parse(exam.end_datetime) : NaN;
  const acc = normalizeAccommodations(accommodations || draft?.marks_adjustments?.accommodations || {});
  const hasExtraTime = acc.extraTimeMultiplier > 1 || acc.extraTimeMinutes > 0;
  const baseDurationMin = Math.max(1, parseFloat(exam?.duration_minutes) || 180);
  const effectiveDurationMin = Math.round((baseDurationMin * acc.extraTimeMultiplier + acc.extraTimeMinutes) * 100) / 100;
  const startedAtMs = draft?.started_at ? Date.parse(draft.started_at) : NaN;
  const hardDeadlineMs = Number.isFinite(startedAtMs) ? (startedAtMs + effectiveDurationMin * 60 * 1000) : NaN;
  const acceptedUntilMs = Number.isFinite(hardDeadlineMs) ? (hardDeadlineMs + Math.max(0, Number(gracePeriodMs) || 0)) : NaN;
  const allowedByAccommodationWindow = Boolean(
    hasExtraTime &&
    Number.isFinite(acceptedUntilMs) &&
    nowMs <= acceptedUntilMs
  );

  if (Number.isFinite(startMs) && nowMs < startMs && !hasPersonalOverride) {
    return {
      allowed: false,
      code: 'EXAM_NOT_STARTED',
      reason: 'Examination schedule window has not opened yet.',
      serverNowIso: new Date(nowMs).toISOString()
    };
  }

  if (
    Number.isFinite(endMs) &&
    nowMs > endMs + gracePeriodMs &&
    !hasPersonalOverride &&
    !isLateApproved &&
    !exam?.lifetime_access &&
    !allowedByAccommodationWindow
  ) {
    return {
      allowed: false,
      code: 'EXAM_SCHEDULE_CLOSED',
      reason: 'Global examination schedule window has closed.',
      serverNowIso: new Date(nowMs).toISOString()
    };
  }

  if (draft?.started_at && Number.isFinite(startedAtMs)) {
    const remainingMs = Math.max(0, hardDeadlineMs - nowMs);
    if (nowMs > acceptedUntilMs) {
      return {
        allowed: false,
        code: 'ATTEMPT_WINDOW_EXPIRED',
        reason: 'Candidate attempt timer and grace window have expired.',
        hardDeadlineIso: new Date(hardDeadlineMs).toISOString(),
        effectiveDurationMinutes: effectiveDurationMin,
        extraTimeMultiplier: acc.extraTimeMultiplier,
        extraTimeMinutes: acc.extraTimeMinutes,
        remainingMs: 0,
        serverNowIso: new Date(nowMs).toISOString()
      };
    }
    return {
      allowed: true,
      inGraceWindow: nowMs > hardDeadlineMs,
      hardDeadlineIso: new Date(hardDeadlineMs).toISOString(),
      effectiveDurationMinutes: effectiveDurationMin,
      extraTimeMultiplier: acc.extraTimeMultiplier,
      extraTimeMinutes: acc.extraTimeMinutes,
      remainingMs,
      serverNowIso: new Date(nowMs).toISOString()
    };
  }

  return {
    allowed: true,
    inGraceWindow: false,
    extraTimeMultiplier: acc.extraTimeMultiplier,
    serverNowIso: new Date(nowMs).toISOString()
  };
}

/**
 * Canonical payload hash used inside v2 replay-protected telemetry signatures.
 */
export function computeTelemetryPayloadHash({ eventType, examId, metadata = {} }) {
  const normalizedMeta = metadata && typeof metadata === 'object' ? metadata : {};
  const sortedKeys = Object.keys(normalizedMeta).sort();
  const canonicalMeta = {};
  for (const k of sortedKeys) {
    canonicalMeta[k] = normalizedMeta[k];
  }
  const canonical = JSON.stringify({
    eventType: String(eventType || '').trim().toUpperCase(),
    examId: String(examId || '').trim(),
    metadata: canonicalMeta
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

/**
 * Computes a v2 replay-protected HMAC signature binding session, nonce, monotonic sequence,
 * timestamp, and payload hash.
 */
export function signTelemetryEventV2({
  secret,
  sessionId,
  studentId,
  examId,
  nonce,
  seq,
  timestamp,
  payloadHash
}) {
  const key = String(secret || '').trim();
  if (!key) throw new Error('Telemetry signing secret is required.');
  const message = `v2:${sessionId}:${studentId}:${examId}:${nonce}:${seq}:${timestamp}:${payloadHash}`;
  return crypto.createHmac('sha256', key).update(message).digest('hex');
}

/**
 * Derives a per-session ephemeral signing key from the server master secret, sessionId, and nonce.
 * Even if extracted from a candidate's browser memory, it is scoped ONLY to that single session
 * and cannot forge events for any other candidate or exam attempt.
 */
export function deriveEphemeralSessionKey({ masterSecret = '', sessionId, nonce }) {
  const root = resolveTelemetryEphemeralRoot(masterSecret);
  const material = `ephemeral-telemetry-key:v1:${String(sessionId || '').trim()}:${String(nonce || '').trim()}`;
  return crypto.createHmac('sha256', root).update(material).digest('hex');
}

/**
 * Normalizes server-stored candidate accessibility / accommodation flags.
 */
export function normalizeAccommodations(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const extraTimeMultiplier = Math.min(3, Math.max(1, Number(src.extraTimeMultiplier ?? src.extra_time_multiplier ?? 1) || 1));
  const extraTimeMinutes = Math.min(180, Math.max(0, Math.round(Number(src.extraTimeMinutes ?? src.extra_time_minutes ?? 0) || 0)));
  return {
    extraTimeMultiplier,
    extraTimeMinutes,
    screenReader: Boolean(src.screenReader ?? src.screen_reader),
    keyboardOnly: Boolean(src.keyboardOnly ?? src.keyboard_only),
    webcamExempt: Boolean(src.webcamExempt ?? src.webcam_exempt),
    lowBandwidthAudioOnly: Boolean(src.lowBandwidthAudioOnly ?? src.low_bandwidth_audio_only),
    telemetryExempt: Boolean(src.telemetryExempt ?? src.telemetry_exempt),
    notes: typeof src.notes === 'string' ? src.notes.slice(0, 300) : ''
  };
}

/**
 * Applies false-positive grace-period debouncing and accessibility accommodations
 * so honest candidates with screen readers, dim lighting, OS notification popups,
 * or approved camera exemptions are not unfairly inflated in the review queue.
 */
export function applyAccommodationWeighting({
  eventType = '',
  baseWeight = 15,
  durationMs = 0,
  accommodations = {}
} = {}) {
  const type = String(eventType || '').trim().toUpperCase();
  const acc = normalizeAccommodations(accommodations);
  const weight = Math.max(0, Number(baseWeight) || 0);
  const dur = Math.max(0, Number(durationMs) || 0);

  if (acc.telemetryExempt) {
    return { effectiveWeight: 0, adjusted: true, reason: 'telemetry_accommodation_exempt' };
  }

  // Camera/face signals are waived when webcam exemption or low-bandwidth audio-only mode is granted
  const isVisualSignal = ['FACE_NOT_VISIBLE', 'FACE_MISSING', 'LOOKING_AWAY', 'GAZE_DEVIATION', 'CAMERA_OFF', 'CAMERA_OBSTRUCTED', 'MULTIPLE_FACE', 'MULTIPLE_PERSON_DETECTED'].includes(type);
  if (isVisualSignal && (acc.webcamExempt || acc.lowBandwidthAudioOnly)) {
    return {
      effectiveWeight: 0,
      adjusted: true,
      reason: acc.webcamExempt ? 'webcam_exempt_accommodation' : 'low_bandwidth_audio_only_accommodation'
    };
  }

  // Screen-reader / keyboard-only users routinely trigger focus/blur or shortcut events
  const isFocusOrKeySignal = ['TAB_SWITCH', 'WINDOW_BLUR', 'FULLSCREEN_EXIT', 'KEY_SHORTCUT', 'ACCESSIBILITY_FOCUS'].includes(type);
  if (isFocusOrKeySignal && (acc.screenReader || acc.keyboardOnly)) {
    return {
      effectiveWeight: Math.min(weight, 2),
      adjusted: true,
      reason: acc.screenReader ? 'screen_reader_accommodation' : 'keyboard_only_accommodation'
    };
  }

  // Brief (<2s) OS notification popups or transient focus blips get reduced debounce weight
  if (['TAB_SWITCH', 'WINDOW_BLUR'].includes(type) && dur > 0 && dur < 2000) {
    return {
      effectiveWeight: Math.max(2, Math.round(weight * 0.25)),
      adjusted: true,
      reason: 'brief_os_blur_debounce'
    };
  }

  // Brief (<3s) face dip (e.g., looking down at rough scratchpad or dim flicker) gets reduced weight
  if (['FACE_NOT_VISIBLE', 'FACE_MISSING', 'LOOKING_AWAY'].includes(type) && dur > 0 && dur < 3000) {
    return {
      effectiveWeight: Math.max(3, Math.round(weight * 0.35)),
      adjusted: true,
      reason: 'brief_face_dip_debounce'
    };
  }

  return { effectiveWeight: weight, adjusted: false, reason: 'nominal' };
}

/**
 * Replay-protected Telemetry Nonce & Monotonic Sequence Guard.
 * Prevents captured events (studentId:examId:timestamp) from being replayed by enforcing:
 *  - Server-issued per-session nonce & per-session ephemeral HMAC key (no global browser secret)
 *  - Strictly increasing monotonic sequence number (`seq > lastSeq`) + sequence-gap observation
 *  - Short timestamp drift window (default 60s)
 */
export class TelemetryReplayGuard {
  constructor({ maxDriftMs = 60 * 1000, maxSessions = 200_000, sessionTtlMs = 8 * 60 * 60 * 1000 } = {}) {
    this.maxDriftMs = maxDriftMs;
    this.maxSessions = maxSessions;
    this.sessionTtlMs = sessionTtlMs;
    this.sessions = new Map();
    this.metrics = {
      sessionsIssued: 0,
      eventsAccepted: 0,
      replaysRejected: 0,
      invalidSignaturesRejected: 0,
      missingNonceRejected: 0,
      expiredOrDriftRejected: 0,
      sequenceGapsDetected: 0,
      webhookAccepted: 0,
      webhookRejected: 0,
      webhookReplaysRejected: 0
    };
  }

  _pruneIfNeeded(nowMs) {
    if (this.sessions.size < this.maxSessions) return;
    this.pruneExpired(nowMs);
    if (this.sessions.size < this.maxSessions) return;
    if (this.sessions.size >= this.maxSessions) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey) this.sessions.delete(oldestKey);
    }
  }

  pruneExpired(nowMs = Date.now()) {
    let removed = 0;
    for (const [key, state] of this.sessions.entries()) {
      if (!state || nowMs > state.expiresAt) {
        this.sessions.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  /**
   * Issues a fresh 256-bit CSPRNG server-side nonce + per-session ephemeral HMAC key
   * for a candidate's exam session.
   */
  issueSessionNonce({ studentId, examId, sessionId = null, masterSecret = '', nowMs = Date.now() }) {
    this._pruneIfNeeded(nowMs);
    const resolvedSessionId = sessionId || crypto.randomUUID();
    const nonce = crypto.randomBytes(32).toString('hex');
    const ephemeralKey = deriveEphemeralSessionKey({ masterSecret, sessionId: resolvedSessionId, nonce });
    const key = `${String(studentId)}:${String(examId)}:${resolvedSessionId}`;
    const state = {
      sessionId: resolvedSessionId,
      studentId: String(studentId),
      examId: String(examId),
      nonce,
      ephemeralKey,
      lastSeq: 0,
      issuedAt: nowMs,
      expiresAt: nowMs + this.sessionTtlMs
    };
    this.sessions.set(key, state);
    this.metrics.sessionsIssued += 1;
    return {
      sessionId: resolvedSessionId,
      nonce,
      ephemeralKey,
      nextSeq: 1,
      issuedAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(state.expiresAt).toISOString(),
      maxDriftMs: this.maxDriftMs
    };
  }

  /**
   * Returns raw session state for distributed Redis replication across pods.
   */
  getSessionState({ studentId, examId, sessionId }) {
    const key = `${String(studentId)}:${String(examId)}:${String(sessionId)}`;
    const state = this.sessions.get(key);
    return state ? { ...state } : null;
  }

  /**
   * Hydrates a session state loaded from distributed Redis into local guard memory,
   * preserving the higher monotonic lastSeq watermark if already present locally.
   */
  hydrateSessionState(state, nowMs = Date.now()) {
    if (!state || !state.studentId || !state.examId || !state.sessionId || !state.nonce) return false;
    if (state.expiresAt && nowMs > Number(state.expiresAt)) return false;
    this._pruneIfNeeded(nowMs);
    const key = `${String(state.studentId)}:${String(state.examId)}:${String(state.sessionId)}`;
    const existing = this.sessions.get(key);
    const mergedLastSeq = Math.max(Number(existing?.lastSeq) || 0, Number(state.lastSeq) || 0);
    this.sessions.set(key, {
      sessionId: String(state.sessionId),
      studentId: String(state.studentId),
      examId: String(state.examId),
      nonce: String(state.nonce),
      ephemeralKey: String(state.ephemeralKey || ''),
      lastSeq: mergedLastSeq,
      issuedAt: Number(state.issuedAt) || nowMs,
      expiresAt: Number(state.expiresAt) || (nowMs + this.sessionTtlMs)
    });
    return true;
  }

  /**
   * Checks whether an active telemetry session has been registered for this student+exam.
   */
  hasActiveSessionForAttempt({ studentId, examId, nowMs = Date.now() }) {
    const prefix = `${String(studentId)}:${String(examId)}:`;
    for (const [key, state] of this.sessions.entries()) {
      if (key.startsWith(prefix) && nowMs <= state.expiresAt) {
        return true;
      }
    }
    return false;
  }

  recordMissingNonceRejection() {
    this.metrics.missingNonceRejected += 1;
  }

  recordWebhookResult({ accepted = false, replay = false } = {}) {
    if (accepted) {
      this.metrics.webhookAccepted += 1;
    } else if (replay) {
      this.metrics.webhookReplaysRejected += 1;
      this.metrics.webhookRejected += 1;
    } else {
      this.metrics.webhookRejected += 1;
    }
  }

  getStats() {
    return {
      activeSessions: this.sessions.size,
      ...this.metrics
    };
  }

  /**
   * Verifies a telemetry event against nonce, monotonic sequence, short timestamp window,
   * and per-session ephemeral HMAC key (falling back to provided secret only if explicitly passed).
   */
  verifyAndAdvance({
    studentId,
    examId,
    sessionId,
    nonce,
    seq,
    timestamp,
    signature = null,
    secret = null,
    eventType = '',
    metadata = {},
    requireSignature = false,
    advance = true,
    nowMs = Date.now()
  }) {
    if (!sessionId || !nonce) {
      this.metrics.missingNonceRejected += 1;
      return { valid: false, code: 'MISSING_SESSION_NONCE', reason: 'Server-issued sessionId and nonce are required.' };
    }

    const seqNum = Number(seq);
    if (!Number.isInteger(seqNum) || seqNum < 1) {
      this.metrics.replaysRejected += 1;
      return { valid: false, code: 'INVALID_SEQUENCE', reason: 'Monotonic integer sequence number (seq >= 1) is required.' };
    }

    const tsNum = Number(timestamp);
    if (!Number.isFinite(tsNum) || Math.abs(nowMs - tsNum) > this.maxDriftMs) {
      this.metrics.expiredOrDriftRejected += 1;
      return { valid: false, code: 'TIMESTAMP_OUT_OF_WINDOW', reason: 'Event timestamp outside allowed drift window.' };
    }

    const key = `${String(studentId)}:${String(examId)}:${String(sessionId)}`;
    const state = this.sessions.get(key);
    if (!state || nowMs > state.expiresAt) {
      this.metrics.expiredOrDriftRejected += 1;
      return { valid: false, code: 'UNKNOWN_OR_EXPIRED_SESSION', reason: 'Telemetry session nonce is unknown or expired.' };
    }

    // Constant-time nonce comparison
    const expectedNonceBuf = Buffer.from(state.nonce, 'utf8');
    const providedNonceBuf = Buffer.from(String(nonce), 'utf8');
    if (expectedNonceBuf.length !== providedNonceBuf.length || !crypto.timingSafeEqual(expectedNonceBuf, providedNonceBuf)) {
      this.metrics.invalidSignaturesRejected += 1;
      return { valid: false, code: 'NONCE_MISMATCH', reason: 'Telemetry session nonce mismatch.' };
    }

    if (seqNum <= state.lastSeq) {
      this.metrics.replaysRejected += 1;
      return {
        valid: false,
        code: 'REPLAY_DETECTED',
        reason: `Sequence number ${seqNum} was already consumed (last accepted: ${state.lastSeq}).`
      };
    }

    let signatureVerified = false;
    let verifiedWithEphemeralKey = false;
    if (signature || requireSignature) {
      if (!signature) {
        this.metrics.invalidSignaturesRejected += 1;
        return { valid: false, code: 'MISSING_SIGNATURE', reason: 'Event HMAC signature is missing.' };
      }
      const payloadHash = computeTelemetryPayloadHash({ eventType, examId, metadata });
      const candidateKeys = [
        { k: state.ephemeralKey, ephemeral: true },
        ...(secret ? [{ k: secret, ephemeral: false }] : [])
      ].filter((item) => Boolean(item.k));

      if (candidateKeys.length === 0) {
        this.metrics.invalidSignaturesRejected += 1;
        return { valid: false, code: 'MISSING_SIGNATURE', reason: 'No telemetry verification key available.' };
      }

      const providedBuf = Buffer.from(String(signature), 'utf8');
      for (const candidate of candidateKeys) {
        const expectedSig = signTelemetryEventV2({
          secret: candidate.k,
          sessionId,
          studentId,
          examId,
          nonce,
          seq: seqNum,
          timestamp: tsNum,
          payloadHash
        });
        const expectedBuf = Buffer.from(expectedSig, 'utf8');
        if (providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf)) {
          signatureVerified = true;
          verifiedWithEphemeralKey = candidate.ephemeral;
          break;
        }
      }

      if (!signatureVerified) {
        this.metrics.invalidSignaturesRejected += 1;
        return { valid: false, code: 'INVALID_SIGNATURE', reason: 'Invalid v2 telemetry event signature.' };
      }
    }

    const sequenceGap = Math.max(0, seqNum - state.lastSeq - 1);
    if (advance) {
      if (sequenceGap > 0) {
        this.metrics.sequenceGapsDetected += 1;
      }
      this.metrics.eventsAccepted += 1;
      // Advance monotonic sequence watermark only after all checks pass
      state.lastSeq = seqNum;
    }
    return {
      valid: true,
      sessionId: state.sessionId,
      acceptedSeq: seqNum,
      sequenceGap,
      signatureVerified,
      verifiedWithEphemeralKey
    };
  }

  /**
   * Commits an already-verified monotonic sequence watermark after external/distributed leases succeed.
   */
  commitAcceptedSequence({ studentId, examId, sessionId, acceptedSeq }) {
    const key = `${String(studentId)}:${String(examId)}:${String(sessionId)}`;
    const state = this.sessions.get(key);
    const seqNum = Number(acceptedSeq);
    if (!state || !Number.isInteger(seqNum) || seqNum <= state.lastSeq) {
      return false;
    }
    const sequenceGap = Math.max(0, seqNum - state.lastSeq - 1);
    if (sequenceGap > 0) {
      this.metrics.sequenceGapsDetected += 1;
    }
    this.metrics.eventsAccepted += 1;
    state.lastSeq = seqNum;
    return true;
  }
}

/**
 * Server-Side Dead-Man's-Switch / Telemetry Liveness & Silence Detector.
 * Makes client-side telemetry suppression visible to the server:
 * if answer auto-saves continue arriving while proctoring heartbeats stay silent beyond
 * `maxSilenceMs` (and the candidate has no webcam/telemetry exemption), emits a
 * server-observed `TELEMETRY_SILENCE_DETECTED` review signal.
 */
export class TelemetryLivenessMonitor {
  constructor({ maxSilenceMs = 45 * 1000, minCooldownBetweenAlertsMs = 90 * 1000, maxAttempts = 200_000, attemptTtlMs = 8 * 60 * 60 * 1000 } = {}) {
    this.maxSilenceMs = maxSilenceMs;
    this.minCooldownBetweenAlertsMs = minCooldownBetweenAlertsMs;
    this.maxAttempts = maxAttempts;
    this.attemptTtlMs = attemptTtlMs;
    this.attempts = new Map();
    this.metrics = {
      heartbeatsReceived: 0,
      answerSavesTracked: 0,
      silenceAlertsEmitted: 0,
      answerTimingAnomaliesDetected: 0
    };
  }

  _attemptKey(studentId, examId) {
    return `${String(studentId).trim()}:${String(examId).trim()}`;
  }

  _pruneIfNeeded(nowMs = Date.now()) {
    if (this.attempts.size < this.maxAttempts) return;
    this.pruneExpired(nowMs);
    if (this.attempts.size < this.maxAttempts) return;
    if (this.attempts.size >= this.maxAttempts) {
      const oldestKey = this.attempts.keys().next().value;
      if (oldestKey) this.attempts.delete(oldestKey);
    }
  }

  pruneExpired(nowMs = Date.now()) {
    const staleThreshold = nowMs - this.attemptTtlMs;
    let removed = 0;
    for (const [key, state] of this.attempts.entries()) {
      if (!state || (state.lastAnswerSaveAtMs || state.startedAtMs) < staleThreshold) {
        this.attempts.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  _getOrCreate(studentId, examId, nowMs) {
    this._pruneIfNeeded(nowMs);
    const key = this._attemptKey(studentId, examId);
    let state = this.attempts.get(key);
    if (!state) {
      state = {
        studentId: String(studentId),
        examId: String(examId),
        startedAtMs: nowMs,
        lastHeartbeatAtMs: null,
        lastAnswerSaveAtMs: null,
        lastSilenceAlertAtMs: 0,
        heartbeatCount: 0,
        answerSaveCount: 0,
        cameraTrackActive: null,
        accommodations: normalizeAccommodations({}),
        answerTimings: [] // bounded ring buffer of { questionId, savedAtMs }
      };
      this.attempts.set(key, state);
    }
    return state;
  }

  registerAttempt({ studentId, examId, accommodations = {}, nowMs = Date.now() }) {
    const state = this._getOrCreate(studentId, examId, nowMs);
    state.startedAtMs = nowMs;
    state.accommodations = normalizeAccommodations(accommodations);
    return state;
  }

  setAccommodations({ studentId, examId, accommodations = {}, nowMs = Date.now() }) {
    const state = this._getOrCreate(studentId, examId, nowMs);
    state.accommodations = normalizeAccommodations(accommodations);
    return state.accommodations;
  }

  recordHeartbeat({
    studentId,
    examId,
    cameraTrackActive = null,
    nowMs = Date.now()
  }) {
    const state = this._getOrCreate(studentId, examId, nowMs);
    const prevHeartbeatMs = state.lastHeartbeatAtMs;
    const gapMs = prevHeartbeatMs ? Math.max(0, nowMs - prevHeartbeatMs) : 0;
    state.lastHeartbeatAtMs = nowMs;
    state.heartbeatCount += 1;
    this.metrics.heartbeatsReceived += 1;
    if (typeof cameraTrackActive === 'boolean') {
      state.cameraTrackActive = cameraTrackActive;
    }
    return {
      heartbeatCount: state.heartbeatCount,
      gapMs,
      recoveredFromSilence: gapMs > this.maxSilenceMs
    };
  }

  recordAnswerSave({
    studentId,
    examId,
    changedQuestionIds = [],
    accommodations = null,
    nowMs = Date.now()
  }) {
    const state = this._getOrCreate(studentId, examId, nowMs);
    if (accommodations) {
      state.accommodations = normalizeAccommodations(accommodations);
    }
    state.lastAnswerSaveAtMs = nowMs;
    state.answerSaveCount += 1;
    this.metrics.answerSavesTracked += 1;

    if (Array.isArray(changedQuestionIds)) {
      for (const qId of changedQuestionIds) {
        if (!qId) continue;
        state.answerTimings.push({ questionId: String(qId), savedAtMs: nowMs });
      }
      if (state.answerTimings.length > 500) {
        state.answerTimings = state.answerTimings.slice(-500);
      }
    }

    // Do not flag silence if candidate has telemetry/webcam exemption or attempt just started (< maxSilenceMs)
    if (state.accommodations.telemetryExempt || state.accommodations.webcamExempt) {
      return { silenceDetected: false, reason: 'accommodation_exempt', silenceMs: 0 };
    }

    const referenceMs = state.lastHeartbeatAtMs ?? state.startedAtMs;
    const silenceMs = Math.max(0, nowMs - referenceMs);
    const isSilent = silenceMs >= this.maxSilenceMs && state.answerSaveCount >= 2;

    if (!isSilent) {
      return { silenceDetected: false, silenceMs };
    }

    const canAlert = (nowMs - state.lastSilenceAlertAtMs) >= this.minCooldownBetweenAlertsMs;
    if (canAlert) {
      state.lastSilenceAlertAtMs = nowMs;
      this.metrics.silenceAlertsEmitted += 1;
    }

    return {
      silenceDetected: true,
      shouldEmitSignal: canAlert,
      silenceMs,
      heartbeatsReceived: state.heartbeatCount,
      answerSavesReceived: state.answerSaveCount,
      event: {
        eventType: 'TELEMETRY_SILENCE_DETECTED',
        evidenceTrust: 'server_observed_liveness_gap',
        weight: 20,
        detail: state.heartbeatCount === 0
          ? `Answer saves (${state.answerSaveCount}) received with zero proctoring heartbeats over ${Math.round(silenceMs / 1000)}s.`
          : `Proctoring heartbeats silent for ${Math.round(silenceMs / 1000)}s while answer saves continued.`
      }
    };
  }

  recordTimingAnomalies(count = 1) {
    this.metrics.answerTimingAnomaliesDetected += Math.max(0, Number(count) || 0);
  }

  getAnswerTimings({ studentId, examId }) {
    const state = this.attempts.get(this._attemptKey(studentId, examId));
    return state ? [...state.answerTimings] : [];
  }

  clearAttempt({ studentId, examId }) {
    this.attempts.delete(this._attemptKey(studentId, examId));
  }

  getStats() {
    return {
      monitoredAttempts: this.attempts.size,
      ...this.metrics
    };
  }
}

/**
 * Server-Side Behavioral Anomaly Detector (Answer Timing).
 * Operates strictly on server-observed timestamps when answers are saved —
 * cannot be suppressed by muting browser telemetry.
 */
export function analyzeAnswerTimingAnomalies(timingEvents = [], {
  rapidWindowSeconds = 12,
  rapidMinDistinctQuestions = 5,
  idleGapSeconds = 480,
  postIdleBurstWindowSeconds = 20,
  postIdleBurstMinQuestions = 4
} = {}) {
  if (!Array.isArray(timingEvents) || timingEvents.length < 3) {
    return { signals: [], reviewScoreBonus: 0 };
  }

  const sorted = [...timingEvents]
    .filter((e) => e && e.questionId && Number.isFinite(Number(e.savedAtMs)))
    .sort((a, b) => Number(a.savedAtMs) - Number(b.savedAtMs));

  const signals = [];

  // 1. Rapid answer burst: >= N distinct questions answered inside a very short window
  let maxBurstSize = 0;
  let burstSample = null;
  for (let i = 0; i < sorted.length; i++) {
    const startMs = Number(sorted[i].savedAtMs);
    const seen = new Set([sorted[i].questionId]);
    let j = i + 1;
    while (j < sorted.length && (Number(sorted[j].savedAtMs) - startMs) <= rapidWindowSeconds * 1000) {
      seen.add(sorted[j].questionId);
      j++;
    }
    if (seen.size >= rapidMinDistinctQuestions && seen.size > maxBurstSize) {
      maxBurstSize = seen.size;
      burstSample = {
        distinctQuestions: seen.size,
        windowSeconds: Math.max(1, Math.round((Number(sorted[j - 1].savedAtMs) - startMs) / 1000))
      };
    }
  }
  if (burstSample) {
    signals.push({
      eventType: 'RAPID_ANSWER_BURST',
      evidenceTrust: 'server_observed_timing',
      weight: 18,
      detail: `${burstSample.distinctQuestions} distinct questions answered within ${burstSample.windowSeconds}s (server timestamps).`,
      metrics: burstSample
    });
  }

  // 2. Long idle period followed immediately by an instant answer burst
  for (let i = 1; i < sorted.length; i++) {
    const gapSec = (Number(sorted[i].savedAtMs) - Number(sorted[i - 1].savedAtMs)) / 1000;
    if (gapSec >= idleGapSeconds) {
      const burstStart = Number(sorted[i].savedAtMs);
      const seen = new Set([sorted[i].questionId]);
      let j = i + 1;
      while (j < sorted.length && (Number(sorted[j].savedAtMs) - burstStart) <= postIdleBurstWindowSeconds * 1000) {
        seen.add(sorted[j].questionId);
        j++;
      }
      if (seen.size >= postIdleBurstMinQuestions) {
        signals.push({
          eventType: 'IDLE_THEN_INSTANT_BURST',
          evidenceTrust: 'server_observed_timing',
          weight: 15,
          detail: `${Math.round(gapSec / 60)}m idle gap followed by ${seen.size} answers inside ${postIdleBurstWindowSeconds}s.`,
          metrics: { idleSeconds: Math.round(gapSec), burstQuestions: seen.size }
        });
        break;
      }
    }
  }

  const reviewScoreBonus = Math.min(35, signals.reduce((acc, s) => acc + s.weight, 0));
  return { signals, reviewScoreBonus };
}

/**
 * Post-Exam Server-Side Collusion Lead Detector.
 * Compares candidate pairs for shared *identical wrong answers* submitted within a close window
 * despite different server-seeded question/option orders. Output is strictly a human-review lead.
 */
export function detectPostExamCollusionPairs(submissions = [], {
  answerKeyByQuestionId = {},
  minSharedWrongAnswers = 4,
  minWrongJaccard = 0.6,
  maxSubmitDeltaSeconds = 300
} = {}) {
  const list = Array.isArray(submissions) ? submissions : [];
  if (list.length < 2) return [];

  // Extract normalized wrong-answer map per submission
  const wrongProfiles = list.map((sub) => {
    const responses = sub?.responses && typeof sub.responses === 'object' ? sub.responses : {};
    const wrongEntries = new Map();
    for (const [qId, rawAns] of Object.entries(responses)) {
      if (rawAns === null || rawAns === undefined || String(rawAns).trim() === '') continue;
      const normalizedAns = String(rawAns).trim().toLowerCase();
      const correctAns = answerKeyByQuestionId[qId];
      if (correctAns !== undefined && correctAns !== null) {
        if (normalizedAns === String(correctAns).trim().toLowerCase()) continue; // ignore correct matches
      }
      wrongEntries.set(qId, normalizedAns);
    }
    return {
      studentId: String(sub.student_id || sub.studentId || ''),
      submissionId: String(sub.id || ''),
      submittedAtMs: sub.submitted_at ? Date.parse(sub.submitted_at) : NaN,
      wrongEntries
    };
  });

  const flaggedPairs = [];
  for (let i = 0; i < wrongProfiles.length; i++) {
    for (let j = i + 1; j < wrongProfiles.length; j++) {
      const a = wrongProfiles[i];
      const b = wrongProfiles[j];
      if (!a.studentId || !b.studentId || a.studentId === b.studentId) continue;

      if (Number.isFinite(a.submittedAtMs) && Number.isFinite(b.submittedAtMs)) {
        const deltaSec = Math.abs(a.submittedAtMs - b.submittedAtMs) / 1000;
        if (deltaSec > maxSubmitDeltaSeconds) continue;
      }

      let sharedWrong = 0;
      const unionKeys = new Set([...a.wrongEntries.keys(), ...b.wrongEntries.keys()]);
      for (const [qId, ansA] of a.wrongEntries.entries()) {
        if (b.wrongEntries.has(qId) && b.wrongEntries.get(qId) === ansA) {
          sharedWrong += 1;
        }
      }

      const jaccard = unionKeys.size > 0 ? sharedWrong / unionKeys.size : 0;
      if (sharedWrong >= minSharedWrongAnswers && jaccard >= minWrongJaccard) {
        flaggedPairs.push({
          studentA: a.studentId,
          studentB: b.studentId,
          submissionA: a.submissionId,
          submissionB: b.submissionId,
          sharedWrongAnswers: sharedWrong,
          wrongSimilarity: Number(jaccard.toFixed(3)),
          submitDeltaSeconds: Number.isFinite(a.submittedAtMs) && Number.isFinite(b.submittedAtMs)
            ? Math.round(Math.abs(a.submittedAtMs - b.submittedAtMs) / 1000)
            : null,
          evidenceTrust: 'server_observed_post_exam_similarity',
          humanReviewRequired: true,
          autoDisqualified: false
        });
      }
    }
  }

  return flaggedPairs.sort((x, y) => y.sharedWrongAnswers - x.sharedWrongAnswers);
}

export const telemetryReplayGuard = new TelemetryReplayGuard();
export const telemetryLivenessMonitor = new TelemetryLivenessMonitor();
const telemetryStateCleanupTimer = setInterval(() => {
  telemetryReplayGuard.pruneExpired();
  telemetryLivenessMonitor.pruneExpired();
}, 60 * 1000);
if (typeof telemetryStateCleanupTimer.unref === 'function') telemetryStateCleanupTimer.unref();

export default {
  deriveCandidateExamSeed,
  createSeededPrng,
  deterministicShuffle,
  shuffleOptionsForCandidate,
  randomizeQuestionsForCandidate,
  validateExamAcceptanceWindow,
  computeTelemetryPayloadHash,
  signTelemetryEventV2,
  deriveEphemeralSessionKey,
  normalizeAccommodations,
  applyAccommodationWeighting,
  TelemetryReplayGuard,
  TelemetryLivenessMonitor,
  analyzeAnswerTimingAnomalies,
  detectPostExamCollusionPairs,
  telemetryReplayGuard,
  telemetryLivenessMonitor
};

