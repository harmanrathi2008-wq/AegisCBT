import { getInMemoryDraftKeyMaterial, getInMemoryExamSessionToken } from './authToken.js';

/**
 * Encrypted, session-bound offline exam drafts.
 * Answer data is encrypted with WebCrypto before it reaches IndexedDB. There is
 * deliberately no plaintext localStorage fallback.
 */
const DB_NAME = 'aegiscbt_offline_drafts_v1';
const STORE_NAME = 'pending_drafts';
const RECEIPT_STORE_NAME = 'expired_recovery_receipts';
const volatileRecords = new Map();
const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
const textDecoder = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;

function webCrypto() {
  const cryptoApi = globalThis.crypto;
  return cryptoApi?.subtle && typeof cryptoApi.getRandomValues === 'function' ? cryptoApi : null;
}

function hasIndexedDb() {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function clearLegacyPlaintextFallback() {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return;
    const keys = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && key.startsWith('aegiscbt_offline_draft:')) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch (_) {}
}

function openDraftDb() {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) return reject(new Error('IndexedDB unavailable'));
    const req = window.indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const transaction = req.transaction;
      const pending = db.objectStoreNames.contains(STORE_NAME)
        ? transaction.objectStore(STORE_NAME)
        : db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(RECEIPT_STORE_NAME)) {
        db.createObjectStore(RECEIPT_STORE_NAME, { keyPath: 'key' });
      }
      // Remove plaintext records from the v1 schema during its one-time upgrade.
      if (event.oldVersion < 2 && db.objectStoreNames.contains(STORE_NAME)) {
        const cursorReq = pending.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return;
          if (!cursor.value?.encryptedPayload || cursor.value?.answers) cursor.delete();
          cursor.continue();
        };
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

function makeDraftKey(examId, draftId) {
  return `${String(examId || '').trim()}:${String(draftId || '').trim()}`;
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function base64ToBytes(value) {
  const binary = atob(String(value || ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function getExamSessionToken(explicitToken = '') {
  if (explicitToken) return String(explicitToken);
  const draftKey = getInMemoryDraftKeyMaterial();
  if (draftKey) return draftKey;
  const memToken = getInMemoryExamSessionToken();
  if (memToken) return memToken;
  try {
    const storage = globalThis.sessionStorage;
    return storage?.getItem('examSessionToken')
      || storage?.getItem('studentSessionToken')
      || storage?.getItem('sessionToken')
      || '';
  } catch (_) {
    return '';
  }
}

async function deriveDraftKey(token, examId, draftId) {
  const cryptoApi = webCrypto();
  if (!cryptoApi || !textEncoder) throw new Error('WebCrypto unavailable; refusing unsafe offline persistence.');
  if (!token || token.length < 24) throw new Error('Active exam session token is unavailable.');
  const material = await cryptoApi.subtle.importKey('raw', textEncoder.encode(token), 'HKDF', false, ['deriveKey']);
  return cryptoApi.subtle.deriveKey({
    name: 'HKDF',
    hash: 'SHA-256',
    salt: textEncoder.encode(`AegisCBT:offline-draft:${String(examId)}`),
    info: textEncoder.encode(`draft:${String(draftId)}:v2`)
  }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function encryptDraft(record, token) {
  const cryptoApi = webCrypto();
  if (!cryptoApi || !textEncoder) throw new Error('WebCrypto unavailable; refusing unsafe offline persistence.');
  const key = await deriveDraftKey(token, record.examId, record.draftId);
  const iv = cryptoApi.getRandomValues(new Uint8Array(12));
  const additionalData = textEncoder.encode(`${record.examId}:${record.draftId}:v2`);
  const plaintext = textEncoder.encode(JSON.stringify(record));
  const encrypted = await cryptoApi.subtle.encrypt({ name: 'AES-GCM', iv, additionalData, tagLength: 128 }, key, plaintext);
  const encryptedBytes = new Uint8Array(encrypted);
  const payloadSha256 = bytesToHex(new Uint8Array(await cryptoApi.subtle.digest('SHA-256', encryptedBytes)));
  return {
    key: makeDraftKey(record.examId, record.draftId),
    examId: record.examId,
    draftId: record.draftId,
    revision: record.revision,
    clientTimestamp: record.clientTimestamp,
    queuedAt: record.queuedAt,
    version: 2,
    iv: bytesToBase64(iv),
    encryptedPayload: bytesToBase64(encryptedBytes),
    payloadSha256
  };
}

async function decryptDraft(envelope, token) {
  const cryptoApi = webCrypto();
  if (!cryptoApi || !textDecoder) throw new Error('WebCrypto unavailable.');
  if (!envelope?.encryptedPayload || envelope.version !== 2) throw new Error('Unsupported or unencrypted draft record.');
  const key = await deriveDraftKey(token, envelope.examId, envelope.draftId);
  const plaintext = await cryptoApi.subtle.decrypt({
    name: 'AES-GCM',
    iv: base64ToBytes(envelope.iv),
    additionalData: textEncoder.encode(`${envelope.examId}:${envelope.draftId}:v2`),
    tagLength: 128
  }, key, base64ToBytes(envelope.encryptedPayload));
  try {
    return JSON.parse(textDecoder.decode(plaintext));
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
}

async function putRecord(storeName, record) {
  clearLegacyPlaintextFallback();
  if (!hasIndexedDb()) {
    volatileRecords.set(`${storeName}:${record.key}`, record);
    return true;
  }
  const db = await openDraftDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted'));
    });
    return true;
  } finally {
    db.close();
  }
}

async function getRecord(storeName, key) {
  clearLegacyPlaintextFallback();
  if (!hasIndexedDb()) return volatileRecords.get(`${storeName}:${key}`) || null;
  const db = await openDraftDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error('IndexedDB read failed'));
    });
  } finally {
    db.close();
  }
}

async function deleteRecord(storeName, key) {
  volatileRecords.delete(`${storeName}:${key}`);
  if (!hasIndexedDb()) return;
  const db = await openDraftDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('IndexedDB delete failed'));
    });
  } finally {
    db.close();
  }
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
    clientTimestamp = Date.now(),
    sessionToken = ''
  } = opts;
  if (!examId || !draftId) return false;
  const token = getExamSessionToken(sessionToken);
  const record = {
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
    await putRecord(STORE_NAME, await encryptDraft(record, token));
    return true;
  } catch (_) {
    return false;
  }
}

export async function getQueuedOfflineDraft(examId, draftId) {
  try {
    const envelope = await getRecord(STORE_NAME, makeDraftKey(examId, draftId));
    if (!envelope) return null;
    return await decryptDraft(envelope, getExamSessionToken());
  } catch (_) {
    return null;
  }
}

export async function clearQueuedOfflineDraft(examId, draftId) {
  try { await deleteRecord(STORE_NAME, makeDraftKey(examId, draftId)); } catch (_) {}
}

export async function preserveQueuedOfflineDraftAsReceipt(examId, draftId) {
  const key = makeDraftKey(examId, draftId);
  try {
    const envelope = await getRecord(STORE_NAME, key);
    if (!envelope?.encryptedPayload || !envelope.payloadSha256) return null;
    const timestampPart = Math.floor(Date.parse(envelope.queuedAt) / 1000).toString(36).slice(-5).toUpperCase();
    const receiptCode = `AEGIS-${envelope.payloadSha256.slice(0, 8).toUpperCase()}-${timestampPart}`;
    const receipt = {
      ...envelope,
      key: `${key}:${Date.now()}`,
      sourceKey: key,
      receiptCode,
      expiredAt: new Date().toISOString()
    };
    if (hasIndexedDb()) {
      const db = await openDraftDb();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction([STORE_NAME, RECEIPT_STORE_NAME], 'readwrite');
          tx.objectStore(RECEIPT_STORE_NAME).put(receipt);
          tx.objectStore(STORE_NAME).delete(key);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error || new Error('Recovery receipt could not be saved'));
          tx.onabort = () => reject(tx.error || new Error('Recovery receipt transaction aborted'));
        });
      } finally {
        db.close();
      }
    } else {
      volatileRecords.set(`${RECEIPT_STORE_NAME}:${receipt.key}`, receipt);
      volatileRecords.delete(`${STORE_NAME}:${key}`);
    }
    return receiptCode;
  } catch (_) {
    return null;
  }
}

export async function getExpiredRecoveryReceipts(examId = null) {
  try {
    if (!hasIndexedDb()) {
      return Array.from(volatileRecords.values())
        .filter((record) => record.receiptCode && (!examId || record.examId === String(examId)))
        .map(({ examId: id, draftId, revision, clientTimestamp, payloadSha256, receiptCode, expiredAt }) => ({
          examId: id, draftId, revision, clientTimestamp, payloadSha256, receiptCode, expiredAt
        }));
    }
    const db = await openDraftDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(RECEIPT_STORE_NAME, 'readonly');
        const req = tx.objectStore(RECEIPT_STORE_NAME).getAll();
        req.onsuccess = () => resolve((req.result || [])
          .filter((record) => !examId || record.examId === String(examId))
          .map(({ examId: id, draftId, revision, clientTimestamp, payloadSha256, receiptCode, expiredAt }) => ({
            examId: id, draftId, revision, clientTimestamp, payloadSha256, receiptCode, expiredAt
          })));
        req.onerror = () => reject(req.error || new Error('Recovery receipt read failed'));
      });
    } finally {
      db.close();
    }
  } catch (_) {
    return [];
  }
}

/**
 * Flushes one encrypted queue entry. Expired 409 responses preserve the encrypted
 * payload in this browser and return a local reference code instead of deleting it.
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
  if (!queued || typeof syncFn !== 'function') return { flushed: false, hadPending: false };
  try {
    const res = await syncFn(queued);
    if (res?.ok) {
      await clearQueuedOfflineDraft(examId, draftId);
      return { flushed: true, hadPending: true, revision: queued.revision };
    }
    if (res?.status === 409) {
      const receiptCode = await preserveQueuedOfflineDraftAsReceipt(examId, draftId);
      return { flushed: false, expiredOrClosed: true, hadPending: true, revision: queued.revision, receiptCode };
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
  preserveQueuedOfflineDraftAsReceipt,
  getExpiredRecoveryReceipts,
  flushOfflineDraft
};
