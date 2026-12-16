/**
 * HRTA Shield — Serialized Cryptographic Audit Log Queue
 * =======================================================
 * Strictly serializes audit log writes to ensure linear, monotonic
 * blockchain signature chaining without race conditions or parent hash forking.
 */
import { signLogEntry, computeAuditEntryHash } from './cryptoService.js';
import { acquireDistributedLease, distributedDel, isRedisConfigured } from './distributedStore.js';

const MAX_AUDIT_QUEUE_SIZE = 5000;
const AUDIT_CHAIN_LOCK_KEY = 'audit_log_chain_lock';

class AuditLogQueue {
  constructor() {
    this.queue = [];
    this.isProcessing = false;
    this.latestSignature = null;
    this.latestHash = null;
    this.supabaseClient = null;
    this.totalLogsProcessed = 0;
    this.droppedCount = 0;
  }

  setClient(client) {
    this.supabaseClient = client;
  }

  async getLatestHeadFromDb() {
    if (!this.supabaseClient) return { signature: '', entryHash: '' };
    try {
      const { data: lastLog, error } = await this.supabaseClient
        .from('signed_audit_logs')
        .select('signature, entry_hash')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!error && lastLog) {
        return {
          signature: lastLog.signature || '',
          entryHash: lastLog.entry_hash || ''
        };
      }
      // Compatibility fallback for DBs that have not yet run Migration 39
      const { data: legacyLog } = await this.supabaseClient
        .from('signed_audit_logs')
        .select('signature')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      return {
        signature: legacyLog?.signature || '',
        entryHash: ''
      };
    } catch (err) {
      console.warn('[Audit Log Queue] Failed to query latest head from DB:', err.message);
    }
    return { signature: '', entryHash: '' };
  }

  async _acquireChainLock(maxWaitMs = 2500) {
    if (!isRedisConfigured()) return false;
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
      const acquired = await acquireDistributedLease(AUDIT_CHAIN_LOCK_KEY, 5);
      if (acquired) return true;
      await new Promise((r) => setTimeout(r, 40));
    }
    return false;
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

    const { eventData, resolve, reject } = this.queue.shift();
    let heldDistributedLock = false;

    try {
      if (!this.supabaseClient) {
        throw new Error('Supabase client not initialized in AuditLogQueue.');
      }

      const distributedMode = isRedisConfigured();
      if (distributedMode) {
        heldDistributedLock = await this._acquireChainLock(2500);
        const head = await this.getLatestHeadFromDb();
        this.latestSignature = head.signature;
        this.latestHash = head.entryHash;
      } else if (this.latestSignature === null) {
        const head = await this.getLatestHeadFromDb();
        this.latestSignature = head.signature;
        this.latestHash = head.entryHash;
      }

      const previousSignature = this.latestSignature || '';
      const prevHash = this.latestHash || '';
      const logContent = {
        event_type: eventData.eventType || 'UNKNOWN',
        description: eventData.description || '',
        user_id: eventData.userId || null,
        ip_address: eventData.ip || 'Unknown',
        user_agent: eventData.userAgent || 'Unknown'
      };

      const signature = signLogEntry(logContent, previousSignature);
      const entryHash = computeAuditEntryHash(logContent, prevHash);
      const createdAt = new Date().toISOString();

      const payloadWithHash = {
        event_type: logContent.event_type,
        description: logContent.description,
        user_id: logContent.user_id,
        ip_address: logContent.ip_address,
        user_agent: logContent.user_agent,
        previous_signature: previousSignature,
        signature,
        prev_hash: prevHash,
        entry_hash: entryHash,
        created_at: createdAt
      };

      let { data, error } = await this.supabaseClient
        .from('signed_audit_logs')
        .insert(payloadWithHash)
        .select()
        .single();

      // Graceful compatibility if Migration 39 columns have not been applied yet
      if (error && /column .* does not exist/i.test(error.message || '')) {
        const legacyPayload = {
          event_type: logContent.event_type,
          description: logContent.description,
          user_id: logContent.user_id,
          ip_address: logContent.ip_address,
          user_agent: logContent.user_agent,
          previous_signature: previousSignature,
          signature,
          created_at: createdAt
        };
        const retry = await this.supabaseClient
          .from('signed_audit_logs')
          .insert(legacyPayload)
          .select()
          .single();
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        this.latestSignature = null;
        this.latestHash = null;
        console.error('[Audit Log Queue] Insert error:', error.message);
        reject(error);
      } else {
        this.latestSignature = signature;
        this.latestHash = entryHash;
        this.totalLogsProcessed++;
        this._emitExternalWormCheckpoint(data || payloadWithHash).catch(() => {});
        resolve(data);
      }
    } catch (err) {
      this.latestSignature = null;
      this.latestHash = null;
      console.error('[Audit Log Queue] Processing exception:', err.message);
      reject(err);
    } finally {
      if (heldDistributedLock) {
        await distributedDel(`lease:${AUDIT_CHAIN_LOCK_KEY}`).catch(() => {});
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
