/**
 * AegisCBT — Live Exam-Hall Operations Service
 * Manages server-authoritative real-time invigilator actions:
 *  - Exam-wide errata/announcements (plain-text sanitized, distributed via Redis or local TTL ring)
 *  - Bounded candidate time-extension calculation (enforced server-side via accommodations)
 */

import crypto from 'crypto';
import {
  isRedisConfigured,
  distributedGetJson,
  distributedSetJson,
  BoundedTtlCache
} from './distributedStore.js';

const BROADCAST_PREFIX = 'exam_broadcasts';
const MAX_BROADCASTS_PER_EXAM = 25;
const BROADCAST_TTL_SEC = 12 * 60 * 60; // 12 hours

const localBroadcasts = new BoundedTtlCache({
  maxEntries: 1000,
  defaultTtlMs: BROADCAST_TTL_SEC * 1000
});

const ALLOWED_SEVERITIES = new Set(['info', 'warning', 'correction', 'urgent']);

export function sanitizeBroadcastMessage(raw) {
  let clean = String(raw || '');
  let prev = '';
  for (let pass = 0; pass < 10 && clean !== prev; pass += 1) {
    prev = clean;
    clean = clean.replace(/<[^>]*>/g, '');
  }
  return clean
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .trim()
    .slice(0, 400);
}

/**
 * Publishes an invigilator broadcast (e.g., exam typo correction or schedule update)
 * for all active candidates taking `examId`.
 */
export async function publishExamBroadcast({
  examId,
  message,
  severity,
  priority = 'info',
  senderName = 'Examination Invigilator',
  senderId = 'admin'
}) {
  const cleanExamId = String(examId || '').trim();
  const cleanMessage = sanitizeBroadcastMessage(message);
  if (!cleanExamId) return { ok: false, error: 'examId is required.' };
  if (!cleanMessage || cleanMessage.length < 3) {
    return { ok: false, error: 'Broadcast message must be at least 3 characters.' };
  }

  const rawLevel = String(severity || priority || 'info').toLowerCase();
  const safeLevel = ALLOWED_SEVERITIES.has(rawLevel) ? rawLevel : 'info';

  const entry = {
    id: crypto.randomUUID(),
    examId: cleanExamId,
    message: cleanMessage,
    severity: safeLevel === 'correction' ? 'warning' : safeLevel,
    priority: safeLevel,
    senderName: sanitizeBroadcastMessage(senderName).slice(0, 80) || 'Invigilator',
    senderId: String(senderId || 'admin'),
    createdAt: new Date().toISOString()
  };

  const existing = await getExamBroadcasts(cleanExamId);
  const next = [entry, ...existing].slice(0, MAX_BROADCASTS_PER_EXAM);

  localBroadcasts.set(cleanExamId, next, BROADCAST_TTL_SEC * 1000);
  if (isRedisConfigured()) {
    await distributedSetJson(`${BROADCAST_PREFIX}:${cleanExamId}`, next, BROADCAST_TTL_SEC).catch(() => {});
  }

  return { ok: true, broadcast: entry, totalActive: next.length };
}

/**
 * Fetches recent invigilator broadcasts for an exam (cross-pod aware via Redis).
 */
export async function getExamBroadcasts(examId, { sinceIso = null } = {}) {
  const cleanExamId = String(examId || '').trim();
  if (!cleanExamId) return [];

  let list = null;
  if (isRedisConfigured()) {
    list = await distributedGetJson(`${BROADCAST_PREFIX}:${cleanExamId}`).catch(() => null);
  }
  if (!Array.isArray(list)) {
    list = localBroadcasts.get(cleanExamId) || [];
  } else {
    localBroadcasts.set(cleanExamId, list, BROADCAST_TTL_SEC * 1000);
  }

  if (sinceIso) {
    const sinceMs = Date.parse(sinceIso);
    if (Number.isFinite(sinceMs)) {
      return list.filter((b) => Date.parse(b.createdAt) > sinceMs);
    }
  }
  return list;
}

/**
 * Validates a live invigilator time extension request (`+1` to `+120` min per grant,
 * max cumulative `+180` min) so no single bug or typo can grant infinite exam time.
 */
export function computeValidatedTimeExtension({ currentExtraMinutes = 0, addMinutes = 0, reason = '' }) {
  const delta = Math.round(Number(addMinutes));
  if (!Number.isFinite(delta) || delta < 1 || delta > 120) {
    return { ok: false, error: 'addMinutes must be an integer between 1 and 120 minutes.' };
  }
  const prev = Math.max(0, Math.round(Number(currentExtraMinutes) || 0));
  if (prev + delta > 180) {
    return {
      ok: false,
      error: `Extension exceeds maximum 180-minute cumulative cap (current: ${prev}m, requested: +${delta}m).`
    };
  }
  const nextExtraMinutes = prev + delta;
  const cleanReason = sanitizeBroadcastMessage(reason || 'Invigilator live time extension').slice(0, 200);
  return {
    ok: true,
    previousExtraMinutes: prev,
    addedMinutes: delta,
    grantedDelta: delta,
    newTotalExtraMinutes: nextExtraMinutes,
    nextExtraMinutes,
    reason: cleanReason,
    sanitizedReason: cleanReason
  };
}

export default {
  sanitizeBroadcastMessage,
  publishExamBroadcast,
  getExamBroadcasts,
  computeValidatedTimeExtension
};
