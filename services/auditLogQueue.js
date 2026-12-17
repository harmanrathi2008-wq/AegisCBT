/**
 * HRTA Shield — Serialized Cryptographic Audit Log Queue
 * Strictly serializes audit log writes to ensure linear, monotonic
 * blockchain signature chaining without race conditions or parent hash forking.
 */
import crypto from 'crypto';
import { signLogEntry, computeAuditEntryHash } from './cryptoService.js';
import { acquireDistributedLease, releaseDistributedLease, isRedisConfigured } from './distributedStore.js';

const MAX_AUDIT_QUEUE_SIZE = 50_000;
const MAX_AUDIT_BATCH_SIZE = 50;
const AUDIT_CHAIN_LOCK_KEY = 'audit_log_chain_lock';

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
  }

  setClient(client) {
    this.supabaseClient = client;
  }

  async getLatestHeadFromDb() {
    if (!this.supabaseClient) return { signature: '', entryHash: '', createdAt: '' };
    try {
      const { data: lastLog, error } = await this.supabaseClient
        .from('signed_audit_logs')
        .select('signature, entry_hash, created_at')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!error && lastLog) {
        return {
          signature: lastLog.signature || '',
          entryHash: lastLog.entry_hash || '',
          createdAt: lastLog.created_at || ''
        };
      }
      // Compatibility fallback for DBs that have not yet run Migration 39
      const { data: legacyLog } = await this.supabaseClient
        .from('signed_audit_logs')
        .select('signature, created_at')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      return {
        signature: legacyLog?.signature || '',
        entryHash: '',
        createdAt: legacyLog?.created_at || ''
      };
    } catch (err) {
      console.warn('[Audit Log Queue] Failed to query latest head from DB:', err.message);
    }
    return { signature: '', entryHash: '', createdAt: '' };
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
    const wormUrl = String(process.env.AUDIT_WORM_WEBHOOK_URL || '').trim();
    if (!wormUrl) return;
    try {
      const parsed = new URL(wormUrl);
      if (parsed.protocol !== 'https:') return;
      await fetch(wormUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'aegiscbt-audit-chain',
          id: record.id,
          event_type: record.event_type,
          prev_hash: record.prev_hash || '',
          entry_hash: record.entry_hash || '',
          signature: record.signature,
          created_at: record.created_at
        })
      });
    } catch (_) {
      // Non-fatal external WORM mirror notification
    }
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
        headCreatedAtMs = head.createdAt ? Date.parse(head.createdAt) || 0 : 0;
      } else if (this.latestSignature === null) {
        const head = await this.getLatestHeadFromDb();
        this.latestSignature = head.signature;
        this.latestHash = head.entryHash;
        headCreatedAtMs = head.createdAt ? Date.parse(head.createdAt) || 0 : 0;
      }

      let runningSig = this.latestSignature || '';
      let runningHash = this.latestHash || '';
      const baseTimeMs = Math.max(Date.now(), this.lastAssignedTimestampMs + 1, headCreatedAtMs + 1);
      this.lastAssignedTimestampMs = baseTimeMs + batch.length - 1;
      const payloadsWithHash = [];
      const legacyPayloads = [];

      for (let i = 0; i < batch.length; i++) {
        const { eventData } = batch[i];
        const logContent = {
          event_type: eventData.eventType || 'UNKNOWN',
          description: eventData.description || '',
          user_id: eventData.userId || null,
          ip_address: eventData.ip || 'Unknown',
          user_agent: eventData.userAgent || 'Unknown'
        };

        const signature = signLogEntry(logContent, runningSig);
        const entryHash = computeAuditEntryHash(logContent, runningHash);
        const createdAt = new Date(baseTimeMs + i).toISOString();

        payloadsWithHash.push({
          event_type: logContent.event_type,
          description: logContent.description,
          user_id: logContent.user_id,
          ip_address: logContent.ip_address,
          user_agent: logContent.user_agent,
          previous_signature: runningSig,
          signature,
          prev_hash: runningHash,
          entry_hash: entryHash,
          created_at: createdAt
        });

        legacyPayloads.push({
          event_type: logContent.event_type,
          description: logContent.description,
          user_id: logContent.user_id,
          ip_address: logContent.ip_address,
          user_agent: logContent.user_agent,
          previous_signature: runningSig,
          signature,
          created_at: createdAt
        });

        runningSig = signature;
        runningHash = entryHash;
      }

      let { data, error } = await this.supabaseClient
        .from('signed_audit_logs')
        .insert(payloadsWithHash)
        .select();

      // Graceful compatibility if Migration 39 columns have not been applied yet
      if (error && /column .* does not exist/i.test(error.message || '')) {
        const retry = await this.supabaseClient
          .from('signed_audit_logs')
          .insert(legacyPayloads)
          .select();
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        this.latestSignature = null;
        this.latestHash = null;
        console.error('[Audit Log Queue] Batch insert error:', error.message);
        for (const item of batch) {
          item.reject(error);
        }
      } else {
        this.latestSignature = runningSig;
        this.latestHash = runningHash;
        this.totalLogsProcessed += batch.length;
        const insertedRows = Array.isArray(data) ? data : [];
        for (let i = 0; i < batch.length; i++) {
          const row = insertedRows[i] || payloadsWithHash[i];
          this._emitExternalWormCheckpoint(row).catch(() => {});
          batch[i].resolve(row);
        }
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
      isProcessing: this.isProcessing,
      hasCachedSignature: this.latestSignature !== null,
      hasCachedHash: this.latestHash !== null,
      totalLogsProcessed: this.totalLogsProcessed
    };
  }
}

export const auditLogQueue = new AuditLogQueue();
export default auditLogQueue;
