/**
 * Unified Replay-Protected Proctoring Telemetry Client
 * - Never embeds a global shared HMAC key in the browser bundle.
 * - Requests a server-issued per-session `{ sessionId, nonce, ephemeralKey }` from
 *   `POST /api/proctoring/session-nonce` scoped strictly to one student attempt.
 * - Maintains a single monotonic `seq` counter shared across both `POST /api/proctoring/events`
 *   and periodic dead-man's-switch liveness heartbeats (`POST /api/proctoring/heartbeat`).
 *
 * Trust-model reminder:
 *  Client signatures bind events to a live session and prevent naive replay or in-transit
 *  tampering. They never prove an untrusted device reported every event; silent blocking is
 *  surfaced server-side via the liveness heartbeat gap detector.
 */

import { apiClient } from './api';

const sessionsByExam = new Map();
const heartbeatTimers = new Map();

function bytesToHex(buf) {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateEventNonce() {
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    return bytesToHex(bytes);
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}${Math.random().toString(36).slice(2, 10)}`;
}

async function sha256Hex(str) {
  if (typeof window === 'undefined' || !window.crypto?.subtle) return '';
  const data = new TextEncoder().encode(str);
  const digest = await window.crypto.subtle.digest('SHA-256', data);
  return bytesToHex(digest);
}

async function hmacSha256Hex(keyString, message) {
  if (!keyString || typeof window === 'undefined' || !window.crypto?.subtle) return null;
  try {
    const enc = new TextEncoder();
    const cryptoKey = await window.crypto.subtle.importKey(
      'raw',
      enc.encode(keyString),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const sigBuf = await window.crypto.subtle.sign('HMAC', cryptoKey, enc.encode(message));
    return bytesToHex(sigBuf);
  } catch (_) {
    return null;
  }
}

function canonicalPayloadString({ eventType, examId, metadata = {} }) {
  const normalizedMeta = metadata && typeof metadata === 'object' ? metadata : {};
  const sortedKeys = Object.keys(normalizedMeta).sort();
  const canonicalMeta = {};
  for (const k of sortedKeys) {
    canonicalMeta[k] = normalizedMeta[k];
  }
  return JSON.stringify({
    eventType: String(eventType || '').trim().toUpperCase(),
    examId: String(examId || '').trim(),
    metadata: canonicalMeta
  });
}

async function signWithEphemeralKey({ ephemeralKey, sessionId, studentId, examId, nonce, seq, timestamp, eventType, metadata }) {
  if (!ephemeralKey || !studentId) return null;
  const payloadHash = await sha256Hex(canonicalPayloadString({ eventType, examId, metadata }));
  if (!payloadHash) return null;
  const message = `v2:${sessionId}:${studentId}:${examId}:${nonce}:${seq}:${timestamp}:${payloadHash}`;
  return hmacSha256Hex(ephemeralKey, message);
}

export function hydrateTelemetrySession(examId, {
  sessionId,
  nonce,
  ephemeralKey = null,
  nextSeq = 1,
  studentId = '',
  heartbeatIntervalMs = 25000,
  accommodations = {}
} = {}) {
  const key = String(examId || '').trim();
  if (!key || !sessionId || !nonce) return null;
  const resolvedStudentId =
    String(studentId || '') ||
    (typeof sessionStorage !== 'undefined'
      ? (sessionStorage.getItem('examStudentId') || sessionStorage.getItem('userId') || '')
      : '');
  const state = {
    examId: key,
    studentId: resolvedStudentId,
    sessionId: String(sessionId),
    nonce: String(nonce),
    ephemeralKey: ephemeralKey || null,
    seq: Math.max(0, Number(nextSeq || 1) - 1),
    heartbeatIntervalMs: Number(heartbeatIntervalMs) || 25000,
    accommodations: accommodations || {}
  };
  sessionsByExam.set(key, state);
  return state;
}

export async function ensureTelemetrySession(examId, studentId = '') {
  const key = String(examId || '').trim();
  if (!key) return null;

  const existing = sessionsByExam.get(key);
  if (existing && existing.nonce && existing.sessionId) {
    if (studentId && !existing.studentId) existing.studentId = String(studentId);
    return existing;
  }

  if (existing?.pendingPromise) {
    return existing.pendingPromise;
  }

  const pendingPromise = (async () => {
    try {
      const resp = await apiClient('/api/proctoring/session-nonce', {
        method: 'POST',
        body: JSON.stringify({ examId: key })
      });
      const data = resp && typeof resp.json === 'function' ? await resp.json().catch(() => ({})) : resp;
      if ((resp?.ok !== false) && data?.sessionId && data?.nonce) {
        const resolvedStudentId =
          String(studentId || '') ||
          (typeof sessionStorage !== 'undefined'
            ? (sessionStorage.getItem('examStudentId') || sessionStorage.getItem('userId') || '')
            : '');
        const state = {
          examId: key,
          studentId: resolvedStudentId,
          sessionId: data.sessionId,
          nonce: data.nonce,
          ephemeralKey: data.ephemeralKey || null,
          seq: Math.max(0, Number(data.nextSeq || 1) - 1),
          heartbeatIntervalMs: Number(data.heartbeatIntervalMs) || 25000,
          accommodations: data.accommodations || {}
        };
        sessionsByExam.set(key, state);
        return state;
      }
    } catch (_) {
      // Non-fatal; caller retries on next event
    }
    sessionsByExam.delete(key);
    return null;
  })();

  sessionsByExam.set(key, { pendingPromise });
  return pendingPromise;
}

export async function sendSequencedProctoringEvent({
  examId,
  studentId = '',
  eventType,
  confidence = null,
  metadata = {},
  duration = 0,
  technical_or_behavioral = 'behavioral'
}) {
  const key = String(examId || '').trim();
  if (!key || !eventType) return null;

  const session = await ensureTelemetrySession(key, studentId);
  const nowMs = Date.now();
  const normalizedEventType = String(eventType).trim().toUpperCase();
  const safeMeta = metadata && typeof metadata === 'object' ? metadata : {};

  let seqPayload = {};
  const nonceHeaders = {};
  if (session?.sessionId && session?.nonce) {
    session.seq += 1;
    const seq = session.seq;
    const eventNonce = generateEventNonce();
    const resolvedStudentId = studentId || session.studentId || '';
    const signature = await signWithEphemeralKey({
      ephemeralKey: session.ephemeralKey,
      sessionId: session.sessionId,
      studentId: resolvedStudentId,
      examId: key,
      nonce: session.nonce,
      seq,
      timestamp: nowMs,
      eventType: normalizedEventType,
      metadata: safeMeta
    });
    seqPayload = {
      sessionId: session.sessionId,
      nonce: session.nonce,
      seq,
      eventNonce,
      ...(signature ? { signature } : {})
    };
    nonceHeaders['X-Proctoring-Session-Id'] = session.sessionId;
    nonceHeaders['X-Proctoring-Nonce'] = session.nonce;
    nonceHeaders['X-Proctoring-Seq'] = String(seq);
    nonceHeaders['X-Proctoring-Timestamp'] = String(nowMs);
    nonceHeaders['X-Proctoring-Event-Nonce'] = eventNonce;
    if (signature) nonceHeaders['X-Proctoring-Signature'] = signature;
  }

  return apiClient('/api/proctoring/events', {
    method: 'POST',
    headers: nonceHeaders,
    body: JSON.stringify({
      exam_id: key,
      examId: key,
      eventType: normalizedEventType,
      confidence,
      metadata: safeMeta,
      payload: safeMeta,
      duration,
      technical_or_behavioral,
      timestamp: nowMs,
      ...seqPayload
    })
  });
}

export async function sendProctoringHeartbeat({
  examId,
  studentId = '',
  cameraTrackActive = true,
  audioTrackActive = true
}) {
  const key = String(examId || '').trim();
  if (!key) return null;

  const session = await ensureTelemetrySession(key, studentId);
  if (!session?.sessionId || !session?.nonce) return null;

  session.seq += 1;
  const seq = session.seq;
  const nowMs = Date.now();
  const eventNonce = generateEventNonce();
  const visibilityState = typeof document !== 'undefined' ? document.visibilityState : 'visible';
  const meta = {
    cameraTrackActive: Boolean(cameraTrackActive),
    audioTrackActive: Boolean(audioTrackActive),
    visibilityState
  };
  const signature = await signWithEphemeralKey({
    ephemeralKey: session.ephemeralKey,
    sessionId: session.sessionId,
    studentId: studentId || session.studentId || '',
    examId: key,
    nonce: session.nonce,
    seq,
    timestamp: nowMs,
    eventType: 'TELEMETRY_HEARTBEAT',
    metadata: meta
  });

  const nonceHeaders = {
    'X-Proctoring-Session-Id': session.sessionId,
    'X-Proctoring-Nonce': session.nonce,
    'X-Proctoring-Seq': String(seq),
    'X-Proctoring-Timestamp': String(nowMs),
    'X-Proctoring-Event-Nonce': eventNonce,
    ...(signature ? { 'X-Proctoring-Signature': signature } : {})
  };

  return apiClient('/api/proctoring/heartbeat', {
    method: 'POST',
    headers: nonceHeaders,
    body: JSON.stringify({
      examId: key,
      sessionId: session.sessionId,
      nonce: session.nonce,
      seq,
      eventNonce,
      timestamp: nowMs,
      cameraTrackActive: meta.cameraTrackActive,
      audioTrackActive: meta.audioTrackActive,
      visibilityState,
      ...(signature ? { signature } : {})
    })
  });
}

export function startTelemetryHeartbeat({
  examId,
  studentId = '',
  getTrackState = () => ({ cameraTrackActive: true, audioTrackActive: true }),
  intervalMs = 25000
}) {
  const key = String(examId || '').trim();
  if (!key) return () => {};

  stopTelemetryHeartbeat(key);

  const baseInterval = Math.max(10000, Number(intervalMs) || 25000);
  const ctrl = { timerId: null, stopped: false };
  heartbeatTimers.set(key, ctrl);

  const scheduleNext = (delayMs) => {
    if (ctrl.stopped) return;
    ctrl.timerId = window.setTimeout(runHeartbeat, delayMs);
  };

  const runHeartbeat = async () => {
    if (ctrl.stopped) return;
    try {
      const state = typeof getTrackState === 'function' ? getTrackState() : {};
      await sendProctoringHeartbeat({
        examId: key,
        studentId,
        cameraTrackActive: state?.cameraTrackActive ?? true,
        audioTrackActive: state?.audioTrackActive ?? true
      });
    } catch (_) {
      // Transient network drops are tolerated; server only flags prolonged silence during active saves
    }
    const jittered = Math.max(10000, baseInterval + Math.floor(Math.random() * 4000 - 2000));
    scheduleNext(jittered);
  };

  // Jitter initial liveness ping so 100k simultaneous exam launches distribute smoothly
  scheduleNext(800 + Math.floor(Math.random() * 3200));

  return () => stopTelemetryHeartbeat(key);
}

export function stopTelemetryHeartbeat(examId) {
  const key = String(examId || '').trim();
  const entry = heartbeatTimers.get(key);
  if (entry) {
    entry.stopped = true;
    if (entry.timerId) {
      window.clearTimeout(entry.timerId);
    }
    heartbeatTimers.delete(key);
  }
}

export function clearTelemetrySession(examId) {
  const key = String(examId || '').trim();
  stopTelemetryHeartbeat(key);
  sessionsByExam.delete(key);
}
