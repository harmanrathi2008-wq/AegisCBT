/**
 * AegisCBT — Offline-Resilient Exam Draft Auto-Save Queue (IndexedDB + Fallback)
 * ==============================================================================
 * Protects candidates against mid-exam Wi-Fi dropouts in schools and coaching halls.
 * Buffers answer drafts locally with monotonic revisions and replays them cleanly
 * once connectivity returns, while respecting server-authoritative expiry (`409`).
 */

const DB_NAME = 'aegiscbt_offline_drafts_v1';
const STORE_NAME = 'pending_drafts';
const FALLBACK_PREFIX = 'aegiscbt_offline_draft:';

function hasIndexedDb() {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openDraftDb() {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

function makeDraftKey(examId, draftId) {
  return `${String(examId || '').trim()}:${String(draftId || '').trim()}`;
}

export async function enqueueOfflineDraft(arg1, arg2, arg3) {
  const opts = (arg1 && typeof arg1 === 'object')
    ? arg1
    : { ...(arg3 && typeof arg3 === 'object' ? arg3 : {}), examId: arg1, draftId: arg2 };
  const {
    examId,
    draftId,
    answers,
    currentIndex = 0,
    timeLeft = 0,
    question_statuses = {},
    revision = 1,
    clientTimestamp = Date.now()
  } = opts;
  const key = makeDraftKey(examId, draftId);
  if (!examId || !draftId) return false;

  const record = {
    key,
    examId: String(examId),
    draftId: String(draftId),
    answers: answers && typeof answers === 'object' ? answers : {},
    currentIndex,
    timeLeft,
    question_statuses: question_statuses && typeof question_statuses === 'object' ? question_statuses : {},
    revision: Number(revision) || 1,
    clientTimestamp: Number(clientTimestamp) || Date.now(),
    queuedAt: new Date().toISOString()
  };

  try {
    const db = await openDraftDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch (_) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`${FALLBACK_PREFIX}${key}`, JSON.stringify(record));
        return true;
      }
    } catch (__) {}
    return false;
  }
}

export async function getQueuedOfflineDraft(examId, draftId) {
  const key = makeDraftKey(examId, draftId);
  try {
    const db = await openDraftDb();
    const record = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (record) return record;
  } catch (_) {}

  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(`${FALLBACK_PREFIX}${key}`);
      return raw ? JSON.parse(raw) : null;
    }
  } catch (_) {}
  return null;
}

export async function clearQueuedOfflineDraft(examId, draftId) {
  const key = makeDraftKey(examId, draftId);
  try {
    const db = await openDraftDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (_) {}

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(`${FALLBACK_PREFIX}${key}`);
    }
  } catch (_) {}
}

/**
 * Attempts to flush any queued offline draft for `(examId, draftId)` using the provided
 * `syncFn(record)` callback. Clears the queue on success OR on authoritative terminal 409/404.
 */
export async function flushOfflineDraft(arg1, arg2, arg3) {
  let examId = arg1;
  let draftId = arg2;
  let syncFn = arg3;
  if (arg1 && typeof arg1 === 'object') {
    examId = arg1.examId;
    draftId = arg1.draftId;
    syncFn = arg1.syncFn || arg1.sendFn;
  }
  const queued = await getQueuedOfflineDraft(examId, draftId);
  if (!queued || typeof syncFn !== 'function') {
    return { flushed: false, hadPending: false };
  }
  try {
    const res = await syncFn(queued);
    if (res?.ok || res?.status === 409 || res?.status === 404) {
      await clearQueuedOfflineDraft(examId, draftId);
      return {
        flushed: Boolean(res?.ok),
        expiredOrClosed: res?.status === 409,
        hadPending: true,
        revision: queued.revision
      };
    }
    return { flushed: false, hadPending: true };
  } catch (_) {
    return { flushed: false, hadPending: true };
  }
}

export default {
  enqueueOfflineDraft,
  getQueuedOfflineDraft,
  clearQueuedOfflineDraft,
  flushOfflineDraft
};
