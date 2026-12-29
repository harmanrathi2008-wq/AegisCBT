/**
 * HRTA Shield — Serialized Cryptographic Audit Log Queue
 * Strictly serializes audit log writes to ensure linear, monotonic
 * blockchain signature chaining without race conditions or parent hash forking.
 */
import crypto from 'crypto';
import { signLogEntry, computeAuditEntryHash } from './cryptoService.js';
import { acquireDistributedLease, releaseDistributedLease, isRedisConfigured } from './distributedStore.js';
import { sendPinnedWebhookJson } from './outboundWebhookService.js';
import { sanitizeForLog } from './securityUtils.js';

const MAX_AUDIT_QUEUE_SIZE = 50_000;
const MAX_AUDIT_BATCH_SIZE = 50;
const AUDIT_CHAIN_LOCK_KEY = 'audit_log_chain_lock';
const WORM_QUEUE_LIMIT = 100;
const MAX_WORM_PENDING_RECORDS = 5000;

function computeMerkleRoot(values = []) {
  let level = values.map((value) => crypto.createHash('sha256').update(String(value || '')).digest('hex'));
  if (level.length === 0) return crypto.createHash('sha256').update('').digest('hex');
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = level[i + 1] || left;
      next.push(crypto.createHash('sha256').update(`${left}:${right}`).digest('hex'));
    }
    level = next;
  }
  return level[0];
}

class AuditLogQueue {
  constructor() {
    this.queue = [];
    this.isProcessing = false;
    this.latestSignature = null;
    this.latestHash = null;
    this.lastAssignedTimestampMs = 0;
    this.supabaseClient = null;
    this.totalLogsProcessed = 0;
    this.droppedCount = 0;
    this.wormPending = [];
    this.wormDeliveryTail = Promise.resolve();
    this.wormQueueDepth = 0;
    this.wormFailedCount = 0;
    this.wormMissingSecretWarned = false;
  }

  setClient(client) {
    this.supabaseClient = client;
  }

  async getLatestHeadFromDb() {
    if (!this.supabaseClient) {
      throw new Error('Supabase client not initialized in AuditLogQueue.');
    }
    const { data: lastLog, error } = await this.supabaseClient
      .from('signed_audit_logs')
      .select('signature, entry_hash, created_at, seq_num')
      .order('seq_num', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!error) {
      return {
        signature: lastLog?.signature || '',
        entryHash: lastLog?.entry_hash || '',
        createdAt: lastLog?.created_at || ''
      };
    }

    const errCode = String(error.code || '');
    const errMsg = String(error.message || '');
    const isMissingColumnSchema = errCode === '42703' || errCode === 'PGRST204' || /column .* does not exist/i.test(errMsg);
    if (!isMissingColumnSchema) {
      throw new Error(`Failed to query latest audit chain head from DB: ${errMsg || errCode || 'unknown error'}`);
    }

    // Compatibility fallback ONLY for pre-Migration-39 DBs lacking seq_num/entry_hash
    const { data: legacyLog, error: legacyErr } = await this.supabaseClient
      .from('signed_audit_logs')
      .select('signature, created_at')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (legacyErr) {
      throw new Error(`Failed to query legacy audit chain head from DB: ${legacyErr.message || legacyErr.code || 'unknown error'}`);
    }
    return {
      signature: legacyLog?.signature || '',
      entryHash: '',
      createdAt: legacyLog?.created_at || ''
    };
  }

  async _acquireChainLock(maxWaitMs = 2500, ownerId = `audit:${crypto.randomUUID()}`) {
    if (!isRedisConfigured()) return { acquired: false, ownerId: null };
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
      const acquired = await acquireDistributedLease(AUDIT_CHAIN_LOCK_KEY, 15, ownerId);
      if (acquired) return { acquired: true, ownerId };
      await new Promise((r) => setTimeout(r, 40));
    }
    return { acquired: false, ownerId: null };
  }

  enqueue(eventData, client = null) {
    if (client) this.supabaseClient = client;
    if (this.queue.length >= MAX_AUDIT_QUEUE_SIZE) {
      this.droppedCount++;
      return Promise.reject(new Error('AuditLogQueue capacity reached; shedding excess telemetry load.'));
    }
    return new Promise((resolve, reject) => {
      this.queue.push({ eventData, resolve, reject });
      this.processQueue();
    });
  }

  async _emitExternalWormCheckpoint(record) {
    if (!String(process.env.AUDIT_WORM_WEBHOOK_URL || '').trim()) return;
    if (!String(process.env.AUDIT_WORM_SECRET || '').trim()) {
      if (this.wormPending.length >= MAX_WORM_PENDING_RECORDS) {
        this.wormPending.shift();
        this.wormFailedCount++;
      }
      this.wormPending.push({
        id: record.id || null,
        seq_num: record.seq_num || null,
        entry_hash: record.entry_hash || '',
        signature: record.signature || '',
        created_at: record.created_at || ''
      });
      if (!this.wormMissingSecretWarned) {
        this.wormMissingSecretWarned = true;
        console.error('[Audit WORM] Dedicated AUDIT_WORM_SECRET is required when AUDIT_WORM_WEBHOOK_URL is set; checkpoints are retained in the bounded in-memory queue.');
      }
      return;
    }
    this.wormPending.push({
      id: record.id || null,
      seq_num: record.seq_num || null,
      entry_hash: record.entry_hash || '',
      signature: record.signature || '',
      created_at: record.created_at || ''
    });
    const interval = Math.min(500, Math.max(1, Number(process.env.AUDIT_WORM_CHECKPOINT_INTERVAL) || 100));
    if (this.wormPending.length >= interval) await this._queueWormCheckpoint();
  }

  async _queueWormCheckpoint() {
    if (this.wormPending.length === 0) return;
    this.wormPending.sort((a, b) => {
      const aSeq = Number(a?.seq_num);
      const bSeq = Number(b?.seq_num);
      if (Number.isFinite(aSeq) && Number.isFinite(bSeq)) return aSeq - bSeq;
      return 0;
    });
    const records = this.wormPending.splice(0, Math.min(this.wormPending.length, 500));
    const payload = {
      source: 'aegiscbt-audit-chain',
      version: 1,
      record_count: records.length,
      first_seq_num: records[0]?.seq_num || null,
      last_seq_num: records.at(-1)?.seq_num || null,
      head_entry_hash: records.at(-1)?.entry_hash || '',
      head_signature: records.at(-1)?.signature || '',
      merkle_root: computeMerkleRoot(records.map((record) => record.entry_hash)),
      created_at: new Date().toISOString()
    };
    const wormUrl = String(process.env.AUDIT_WORM_WEBHOOK_URL || '').trim();
    const secret = String(process.env.AUDIT_WORM_SECRET || '').trim();
    if (!secret) {
      this.wormFailedCount++;
      const room = Math.max(0, MAX_WORM_PENDING_RECORDS - this.wormPending.length);
      this.wormPending.unshift(...records.slice(0, room));
      return;
    }
    const body = JSON.stringify(payload);
    const signature = crypto.createHmac('sha256', secret).update(body).digest('hex');
    const deliver = async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await sendPinnedWebhookJson(wormUrl, body, {
            'X-Aegis-Worm-Signature': `sha256=${signature}`
          }, { timeoutMs: 4000 });
          return;
        } catch (err) {
          if (attempt === 2) {
            this.wormFailedCount++;
            console.error('[Audit WORM] Checkpoint delivery failed after retries:', sanitizeForLog(err?.message, 300));
            const room = Math.max(0, MAX_WORM_PENDING_RECORDS - this.wormPending.length);
            this.wormPending.unshift(...records.slice(0, room));
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 250 * (2 ** attempt)));
        }
      }
    };
    if (this.wormQueueDepth >= WORM_QUEUE_LIMIT) {
      this.wormFailedCount++;
      console.error('[Audit WORM] Bounded delivery queue is full; checkpoint could not be queued.');
      const room = Math.max(0, MAX_WORM_PENDING_RECORDS - this.wormPending.length);
      this.wormPending.unshift(...records.slice(0, room));
      return;
    }
    this.wormQueueDepth++;
    this.wormDeliveryTail = this.wormDeliveryTail.then(deliver).catch(() => {}).finally(() => {
      this.wormQueueDepth = Math.max(0, this.wormQueueDepth - 1);
    });
  }

  async processQueue() {
    if (this.isProcessing || this.queue.length === 0) return;
    this.isProcessing = true;

    const batch = this.queue.splice(0, MAX_AUDIT_BATCH_SIZE);
    let heldDistributedLock = false;
    let distributedLockOwner = null;

    try {
      if (!this.supabaseClient) {
        throw new Error('Supabase client not initialized in AuditLogQueue.');
      }

      const distributedMode = isRedisConfigured();
      let headCreatedAtMs = 0;
      if (distributedMode) {
        const lockState = await this._acquireChainLock(2500);
        heldDistributedLock = lockState.acquired;
        distributedLockOwner = lockState.ownerId;
        if (!heldDistributedLock) {
          throw new Error('Audit log distributed chain lock contention timeout; refusing unserialized hash append.');
        }
        const head = await this.getLatestHeadFromDb();
        this.latestSignature = head.signature;
        this.latestHash = head.entryHash;
      }
      let appendSucceeded = false;
      let appendError = null;
      for (let attempt = 0; attempt < 8 && !appendSucceeded; attempt++) {
        const head = await this.getLatestHeadFromDb();
        this.latestSignature = head.signature;
        this.latestHash = head.entryHash;
        headCreatedAtMs = head.createdAt ? Date.parse(head.createdAt) || 0 : 0;
        let runningSig = head.signature || '';
        let runningHash = head.entryHash || '';
        const baseTimeMs = Math.max(Date.now(), this.lastAssignedTimestampMs + 1, headCreatedAtMs + 1);
        this.lastAssignedTimestampMs = baseTimeMs + batch.length - 1;
        const payloadsWithHash = [];

        for (let i = 0; i < batch.length; i++) {
          const { eventData } = batch[i];
          const createdAt = new Date(baseTimeMs + i).toISOString();
          const logContent = {
            event_type: eventData.eventType || 'UNKNOWN',
            description: eventData.description || '',
            user_id: eventData.userId || null,
            ip_address: eventData.ip || 'Unknown',
            user_agent: eventData.userAgent || 'Unknown',
            created_at: createdAt
          };
          const signature = signLogEntry(logContent, runningSig);
          const entryHash = computeAuditEntryHash(logContent, runningHash);
          payloadsWithHash.push({
            ...logContent,
            previous_signature: runningSig,
            signature,
            prev_hash: runningHash,
            entry_hash: entryHash,
            hash_version: 2
          });
          runningSig = signature;
          runningHash = entryHash;
        }

        if (typeof this.supabaseClient.rpc !== 'function') {
          appendError = new Error('Atomic audit append RPC is required; apply Migration 52 before enabling audit writes.');
          break;
        }
        const { data, error } = await this.supabaseClient.rpc('append_signed_audit_batch', { p_records: payloadsWithHash });
        if (error) {
          appendError = error;
          if (!/AUDIT_CHAIN_HEAD_CHANGED|40001/i.test(String(error.message || error.code || ''))) break;
          await new Promise((resolve) => setTimeout(resolve, Math.min(200, 20 * (attempt + 1))));
          continue;
        }

        appendSucceeded = true;
        this.latestSignature = runningSig;
        this.latestHash = runningHash;
        this.totalLogsProcessed += batch.length;
        for (let i = 0; i < payloadsWithHash.length; i++) {
          const row = payloadsWithHash[i];
          const assignedSeq = Array.isArray(data?.seq_nums) ? Number(data.seq_nums[i]) : NaN;
          if (Number.isSafeInteger(assignedSeq) && assignedSeq > 0) row.seq_num = assignedSeq;
          this._emitExternalWormCheckpoint(row).catch(() => {});
          batch[i].resolve(row);
        }
      }
      if (!appendSucceeded) {
        this.latestSignature = null;
        this.latestHash = null;
        const error = appendError || new Error('Atomic audit append did not complete.');
        console.error('[Audit Log Queue] Atomic batch append error:', error.message);
        for (const item of batch) item.reject(error);
      }
    } catch (err) {
      this.latestSignature = null;
      this.latestHash = null;
      console.error('[Audit Log Queue] Processing exception:', err.message);
      for (const item of batch) {
        item.reject(err);
      }
    } finally {
      if (heldDistributedLock && distributedLockOwner) {
        await releaseDistributedLease(AUDIT_CHAIN_LOCK_KEY, distributedLockOwner).catch(() => {});
      }
      this.isProcessing = false;
      if (this.queue.length > 0) {
        setImmediate(() => this.processQueue());
      }
    }
  }

  async drain(timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    while ((this.isProcessing || this.queue.length > 0) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
    if (this.wormPending.length > 0) await this._queueWormCheckpoint();
    let timeout;
    await Promise.race([
      this.wormDeliveryTail,
      new Promise((resolve) => { timeout = setTimeout(resolve, 1000); })
    ]);
    clearTimeout(timeout);
  }

  resetCache() {
    this.latestSignature = null;
    this.latestHash = null;
  }

  getStats() {
    return {
      pendingQueueLength: this.queue.length,
      maxCapacity: MAX_AUDIT_QUEUE_SIZE,
      droppedCount: this.droppedCount,
      wormFailedCount: this.wormFailedCount,
      isProcessing: this.isProcessing,
      hasCachedSignature: this.latestSignature !== null,
      hasCachedHash: this.latestHash !== null,
      totalLogsProcessed: this.totalLogsProcessed
    };
  }
}

export const auditLogQueue = new AuditLogQueue();
export default auditLogQueue;
