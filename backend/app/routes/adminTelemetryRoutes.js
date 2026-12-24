/**
 * AegisCBT — Super-Admin Real-Time Webhook, Voucher & Storage/API Analytics Router
 * Strictly server-authoritative & zero-mock telemetry endpoints:
 *   - GET /api/admin/payments/webhook-logs
 *   - GET /api/admin/vouchers/analytics
 *   - GET /api/admin/system/storage-api-analytics
 */

import os from 'os';
import express from 'express';
import { createModularRouterLimiter } from '../../../middleware/rateLimiters.js';
import {
  computeVoucherAnalytics,
  mergeAndFilterWebhookLogs
} from '../../../services/paymentTelemetryService.js';
import { isMissingPaymentSchemaError } from '../services/paymentFlowService.js';

const CORE_POSTGRES_TABLES = [
  'students',
  'exams',
  'batches',
  'batch_vouchers',
  'batch_voucher_redemptions',
  'batch_payment_orders',
  'payment_ledger_events',
  'payment_webhook_deliveries',
  'student_batch_enrollments',
  'audit_logs',
  'session_activity',
  'proctoring_events'
];

function withTimeout(promise, ms, label = 'Operation timed out') {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(label)), ms);
    })
  ]).finally(() => clearTimeout(timer));
}

async function collectBucketUsageRecursive(bucketApi, maxPrefixes = 250) {
  let fileCount = 0;
  let totalBytes = 0;
  let truncated = false;
  const queue = [''];
  const visited = new Set();

  while (queue.length > 0 && visited.size < maxPrefixes) {
    const prefix = queue.shift();
    if (visited.has(prefix)) continue;
    visited.add(prefix);

    let offset = 0;
    const pageLimit = 1000;
    while (true) {
      const { data: entries, error } = await withTimeout(
        bucketApi.list(prefix, { limit: pageLimit, offset }),
        3500,
        `Timeout listing prefix "${prefix}"`
      );
      if (error || !Array.isArray(entries) || entries.length === 0) break;

      for (const entry of entries) {
        if (!entry || !entry.name) continue;
        // Folders in Supabase Storage list() have id === null and metadata === null
        if (entry.id === null && entry.metadata === null) {
          const childPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (visited.size + queue.length < maxPrefixes) {
            queue.push(childPrefix);
          } else {
            truncated = true;
          }
        } else if (entry.id !== null) {
          fileCount += 1;
          totalBytes += Number(entry.metadata?.size || 0);
        }
      }

      if (entries.length < pageLimit) break;
      offset += pageLimit;
    }
  }

  if (queue.length > 0) truncated = true;
  return { fileCount, totalBytes, truncated };
}

export function createAdminTelemetryRoutes(deps) {
  const {
    supabaseAdmin,
    verifyAdminJWT,
    requireSuperAdmin,
    cloudinary,
    telemetryStore,
    paymentSecurityTelemetry,
    isRedisConfigured,
    tursoClient
  } = deps;

  const router = express.Router();
  router.use(createModularRouterLimiter('admin_telemetry_router'));

  // 1. GET /api/admin/payments/webhook-logs — Raw Server Webhook Deliveries & Idempotency Replays
  router.get('/admin/payments/webhook-logs', verifyAdminJWT, requireSuperAdmin, async (req, res) => {
    try {
      const gateway = String(req.query.gateway || 'all').trim().toLowerCase();
      const outcome = String(req.query.outcome || 'all').trim().toLowerCase();
      const duplicatesOnly = String(req.query.duplicatesOnly || '').toLowerCase() === 'true';
      const search = String(req.query.search || '').trim();
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));

      let dbDeliveries = [];
      let dbLedgerEvents = [];
      let orderRows = [];
      let schemaExtended = true;
      let ledgerSchemaMissing = false;

      let totalDeliveriesPersisted = null;
      let totalLedgerPersisted = null;

      if (supabaseAdmin && !supabaseAdmin.isStub) {
        // Query M44 raw webhook delivery log table if available (with exact row count)
        const delRes = await supabaseAdmin
          .from('payment_webhook_deliveries')
          .select('id, ledger_event_id, order_id, gateway, gateway_event_id, event_type, delivery_outcome, is_duplicate_replay, http_status, signature_valid, amount_paise, currency, raw_payload_sha256, raw_payload_redacted, headers_redacted, source_ip, error_reason, processing_ms, created_at', { count: 'exact' })
          .order('created_at', { ascending: false })
          .limit(200);

        if (delRes.error) {
          if (isMissingPaymentSchemaError(delRes.error)) {
            schemaExtended = false;
          } else {
            throw delRes.error;
          }
        } else {
          dbDeliveries = delRes.data || [];
          totalDeliveriesPersisted = typeof delRes.count === 'number' ? delRes.count : dbDeliveries.length;
        }

        // Always query M41 payment_ledger_events for authoritative deduplication state & replay counts
        let ledQuery = await supabaseAdmin
          .from('payment_ledger_events')
          .select('id, order_id, gateway, gateway_event_id, event_type, amount_paise, currency, signature_valid, raw_payload_sha256, metadata, replay_count, last_replayed_at, created_at', { count: 'exact' })
          .order('created_at', { ascending: false })
          .limit(200);

        if (ledQuery.error && isMissingPaymentSchemaError(ledQuery.error)) {
          // Retry without M44 replay_count columns on M41-only installs
          const m41Fallback = await supabaseAdmin
            .from('payment_ledger_events')
            .select('id, order_id, gateway, gateway_event_id, event_type, amount_paise, currency, signature_valid, raw_payload_sha256, metadata, created_at', { count: 'exact' })
            .order('created_at', { ascending: false })
            .limit(200);
          if (m41Fallback.error) {
            if (isMissingPaymentSchemaError(m41Fallback.error)) {
              ledgerSchemaMissing = true;
            } else {
              throw m41Fallback.error;
            }
          } else {
            dbLedgerEvents = m41Fallback.data || [];
            totalLedgerPersisted = typeof m41Fallback.count === 'number' ? m41Fallback.count : dbLedgerEvents.length;
          }
        } else if (!ledQuery.error) {
          dbLedgerEvents = ledQuery.data || [];
          totalLedgerPersisted = typeof ledQuery.count === 'number' ? ledQuery.count : dbLedgerEvents.length;
        }

        const orderIds = Array.from(new Set([
          ...dbDeliveries.map((d) => d.order_id),
          ...dbLedgerEvents.map((l) => l.order_id)
        ].filter(Boolean)));

        if (orderIds.length > 0) {
          const { data: ordData } = await supabaseAdmin
            .from('batch_payment_orders')
            .select('id, receipt_no, status, student_snapshot, batch_snapshot')
            .in('id', orderIds.slice(0, 200));
          orderRows = ordData || [];
        }
      }

      const orderMap = new Map((orderRows || []).map((o) => [String(o.id), o]));
      const runtimeDeliveries = telemetryStore ? telemetryStore.getWebhookRuntimeLogs() : [];
      const runtimeReplays = telemetryStore ? telemetryStore.getIdempotencyReplayRecords() : [];

      const logs = mergeAndFilterWebhookLogs({
        dbDeliveries,
        dbLedgerEvents,
        runtimeDeliveries,
        orderMap,
        filters: { gateway, outcome, duplicatesOnly, search, limit }
      });

      const allUnfiltered = mergeAndFilterWebhookLogs({
        dbDeliveries,
        dbLedgerEvents,
        runtimeDeliveries,
        orderMap,
        filters: { limit: 200 }
      });

      const duplicateReplayLogs = allUnfiltered.filter((l) => l.is_duplicate_replay || Number(l.replay_count || 0) > 0);

      // Build unified idempotency records combining DB replay-flagged ledger entries + duplicate deliveries + runtime lock/verify replays
      const dbLedgerReplays = (dbLedgerEvents || [])
        .filter((le) => Number(le.replay_count || 0) > 0)
        .map((le) => {
          const ord = le.order_id ? orderMap.get(String(le.order_id)) : null;
          return {
            id: `le_rep_${le.id}`,
            created_at: le.last_replayed_at || le.created_at,
            scope: 'webhook',
            gateway: le.gateway,
            idempotency_key: le.gateway_event_id,
            replay_sequence: Number(le.replay_count || 1),
            order_id: le.order_id || null,
            receipt_no: ord?.receipt_no || null,
            source_ip: le.metadata?.source_ip || null,
            reason: `Payment ledger unique key (${le.gateway}, ${le.gateway_event_id}) blocked ${le.replay_count} replay(s)`
          };
        });

      const idempotencyMap = new Map();
      for (const rec of [...runtimeReplays, ...dbLedgerReplays]) {
        const dedupeKey = `${rec.scope}:${rec.gateway}:${rec.idempotency_key}:${rec.created_at}`;
        if (!idempotencyMap.has(dedupeKey)) {
          idempotencyMap.set(dedupeKey, rec);
        }
      }

      const idempotencyRecords = Array.from(idempotencyMap.values())
        .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime())
        .slice(0, 100);

      const summary = {
        totalDeliveriesObserved: totalDeliveriesPersisted != null
          ? Math.max(totalDeliveriesPersisted, allUnfiltered.length)
          : allUnfiltered.length,
        verifiedCount: allUnfiltered.filter((l) => ['verified', 'verified_s2s', 'processed'].includes(l.outcome)).length,
        duplicateReplaysBlocked: Math.max(
          duplicateReplayLogs.length,
          Number(paymentSecurityTelemetry?.webhookDuplicatesBlocked || 0),
          dbLedgerEvents.reduce((acc, le) => acc + Number(le.replay_count || 0), 0)
        ),
        signatureFailuresBlocked: Math.max(
          allUnfiltered.filter((l) => l.outcome === 'signature_failed').length,
          Number(paymentSecurityTelemetry?.webhookSignaturesBlocked || 0)
        ),
        amountOrTamperBlocked: allUnfiltered.filter((l) => l.outcome === 'amount_mismatch').length,
        unmatchedCount: allUnfiltered.filter((l) => l.outcome === 'unmatched_order').length,
        ledgerEventsPersisted: totalLedgerPersisted != null ? totalLedgerPersisted : dbLedgerEvents.length,
        orderIdempotencyConflicts: runtimeReplays.filter((r) => r.scope !== 'webhook').length
      };

      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({
        success: true,
        checkedAt: new Date().toISOString(),
        schemaExtended,
        ledgerSchemaMissing,
        truncated: Boolean(
          (totalDeliveriesPersisted != null && totalDeliveriesPersisted > dbDeliveries.length) ||
          (totalLedgerPersisted != null && totalLedgerPersisted > dbLedgerEvents.length)
        ),
        summary,
        logs,
        idempotencyRecords
      });
    } catch (err) {
      console.error('[Admin Webhook Logs Error]:', err.message);
      return res.status(500).json({ error: 'Failed to inspect server webhook logs.' });
    }
  });

  // 2. GET /api/admin/vouchers/analytics — Real DB-Backed Voucher Performance Analytics
  router.get('/admin/vouchers/analytics', verifyAdminJWT, requireSuperAdmin, async (req, res) => {
    try {
      if (!supabaseAdmin || supabaseAdmin.isStub) {
        return res.status(200).json({
          success: true,
          checkedAt: new Date().toISOString(),
          dbConfigured: false,
          ...computeVoucherAnalytics({ vouchers: [], redemptions: [], orders: [], batches: [] })
        });
      }

      let vouchersRes = await supabaseAdmin
        .from('batch_vouchers')
        .select('id, code_preview, description, batch_id, discount_type, discount_value, max_uses, used_count, per_student_limit, min_order_paise, expires_at, is_active, created_at')
        .order('created_at', { ascending: false })
        .limit(500);

      if (vouchersRes.error && isMissingPaymentSchemaError(vouchersRes.error)) {
        vouchersRes = await supabaseAdmin
          .from('batch_vouchers')
          .select('id, code_preview, description, batch_id, discount_type, discount_value, max_uses, used_count, min_order_paise, expires_at, is_active, created_at')
          .order('created_at', { ascending: false })
          .limit(500);
      }

      if (vouchersRes.error) {
        if (isMissingPaymentSchemaError(vouchersRes.error)) {
          return res.status(200).json({
            success: true,
            checkedAt: new Date().toISOString(),
            dbConfigured: true,
            migrationRequired: true,
            ...computeVoucherAnalytics({ vouchers: [], redemptions: [], orders: [], batches: [] })
          });
        }
        throw vouchersRes.error;
      }

      const [redemptionsRes, ordersRes, batchesRes] = await Promise.all([
        supabaseAdmin
          .from('batch_voucher_redemptions')
          .select('id, voucher_id, order_id, status, created_at')
          .limit(2000),
        supabaseAdmin
          .from('batch_payment_orders')
          .select('id, voucher_id, status, subtotal_paise, discount_paise, tax_paise, total_paise, currency, created_at')
          .not('voucher_id', 'is', null)
          .limit(2000),
        supabaseAdmin
          .from('batches')
          .select('id, title, currency')
          .limit(300)
      ]);

      const redemptions = !redemptionsRes.error ? (redemptionsRes.data || []) : [];
      const orders = !ordersRes.error ? (ordersRes.data || []) : [];
      const batches = !batchesRes.error ? (batchesRes.data || []) : [];

      const analytics = computeVoucherAnalytics({
        vouchers: vouchersRes.data || [],
        redemptions,
        orders,
        batches,
        redemptionLedgerAvailable: !redemptionsRes.error
      });

      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({
        success: true,
        checkedAt: new Date().toISOString(),
        dbConfigured: true,
        migrationRequired: false,
        truncated: Boolean(
          (vouchersRes.data || []).length >= 500 ||
          redemptions.length >= 2000 ||
          orders.length >= 2000
        ),
        ...analytics
      });
    } catch (err) {
      console.error('[Admin Voucher Analytics Error]:', err.message);
      return res.status(500).json({ error: 'Failed to compute voucher analytics.' });
    }
  });

  // 3. GET /api/admin/system/storage-api-analytics — Real Storage Quotas & Live API Telemetry
  router.get('/admin/system/storage-api-analytics', verifyAdminJWT, requireSuperAdmin, async (req, res) => {
    try {
      const apiAnalytics = telemetryStore ? telemetryStore.getApiAnalyticsSnapshot() : null;

      // A. PostgreSQL Table Record Inventory + Supabase Storage Buckets
      const dbAvailable = Boolean(supabaseAdmin && !supabaseAdmin.isStub);
      let databaseTables = [];
      let storageBuckets = [];
      let supabaseBucketsError = null;

      if (dbAvailable) {
        databaseTables = await Promise.all(
          CORE_POSTGRES_TABLES.map(async (tableName) => {
            try {
              const { count, error } = await withTimeout(
                supabaseAdmin.from(tableName).select('*', { count: 'exact', head: true }),
                3500,
                `Timeout counting ${tableName}`
              );
              if (error) {
                const missing = isMissingPaymentSchemaError(error);
                return {
                  table: tableName,
                  rowCount: null,
                  exists: !missing,
                  error: missing ? 'Not migrated' : (error.message || 'Query error')
                };
              }
              return { table: tableName, rowCount: Number(count || 0), exists: true, error: null };
            } catch (e) {
              return { table: tableName, rowCount: null, exists: false, error: e.message || 'Timeout' };
            }
          })
        );

        try {
          const { data: buckets, error: bErr } = await withTimeout(
            supabaseAdmin.storage.listBuckets(),
            4000,
            'Supabase listBuckets timed out'
          );
          if (bErr) {
            supabaseBucketsError = bErr.message || 'Unable to list Supabase storage buckets';
            console.warn('[AdminTelemetry] Unable to list Supabase storage buckets:', bErr.message);
          } else {
            const safeBuckets = Array.isArray(buckets) ? buckets.slice(0, 12) : [];
            storageBuckets = await Promise.all(
              safeBuckets.map(async (b) => {
                let fileCount = 0;
                let totalBytes = 0;
                let truncated = false;
                let bucketError = null;
                try {
                  const resUsage = await collectBucketUsageRecursive(supabaseAdmin.storage.from(b.name));
                  fileCount = resUsage.fileCount;
                  totalBytes = resUsage.totalBytes;
                  truncated = resUsage.truncated;
                } catch (bucketErr) {
                  bucketError = bucketErr?.message || 'Storage bucket inspection failed';
                }
                return {
                  id: b.id || b.name,
                  name: b.name,
                  isPublic: Boolean(b.public),
                  fileCount: bucketError ? null : fileCount,
                  totalBytes: bucketError ? null : totalBytes,
                  truncated,
                  error: bucketError,
                  createdAt: b.created_at || null
                };
              })
            );
          }
        } catch (err) {
          supabaseBucketsError = err?.message || 'Storage bucket inspection failed';
          console.warn('[AdminTelemetry] Storage bucket inspection failed:', err.message);
        }
      }

      // B. Cloudinary Media Storage Usage (Admin API)
      const cloudinaryConfigured = Boolean(
        cloudinary &&
        process.env.CLOUDINARY_CLOUD_NAME &&
        process.env.CLOUDINARY_API_KEY &&
        process.env.CLOUDINARY_API_SECRET
      );
      let cloudinaryUsage = {
        configured: cloudinaryConfigured,
        cloudName: process.env.CLOUDINARY_CLOUD_NAME || null,
        plan: null,
        objects: null,
        resources: null,
        derivedResources: null,
        requests: null,
        storageBytes: null,
        storageLimitBytes: null,
        bandwidthBytes: null,
        bandwidthLimitBytes: null,
        creditsUsed: null,
        creditsLimit: null,
        error: null
      };

      if (cloudinaryConfigured) {
        try {
          const usage = await withTimeout(cloudinary.api.usage(), 4500, 'Cloudinary usage check timed out');
          cloudinaryUsage = {
            configured: true,
            cloudName: process.env.CLOUDINARY_CLOUD_NAME,
            plan: usage.plan || null,
            objects: usage.objects?.usage ?? null,
            resources: usage.resources ?? null,
            derivedResources: usage.derived_resources ?? null,
            requests: usage.requests ?? null,
            storageBytes: usage.storage?.usage ?? null,
            storageLimitBytes: usage.storage?.limit ?? null,
            bandwidthBytes: usage.bandwidth?.usage ?? null,
            bandwidthLimitBytes: usage.bandwidth?.limit ?? null,
            creditsUsed: usage.credits?.usage ?? null,
            creditsLimit: usage.credits?.limit ?? null,
            error: null
          };
        } catch (err) {
          cloudinaryUsage.error = err?.message || 'Cloudinary Admin API usage check failed';
        }
      }

      // C. Turso Edge SQLite Status (if configured)
      const tursoConfigured = Boolean(tursoClient && process.env.TURSO_DATABASE_URL && process.env.TURSO_AUTH_TOKEN);
      let tursoStats = {
        configured: tursoConfigured,
        conversationsCount: null,
        attachmentsCount: null,
        error: null
      };
      if (tursoConfigured) {
        try {
          const [cRs, aRs] = await withTimeout(
            Promise.all([
              tursoClient.execute('SELECT COUNT(*) AS cnt FROM ai_conversations'),
              tursoClient.execute('SELECT COUNT(*) AS cnt FROM ai_attachments')
            ]),
            3000,
            'Turso stats check timed out'
          );
          tursoStats.conversationsCount = Number(cRs?.rows?.[0]?.cnt || 0);
          tursoStats.attachmentsCount = Number(aRs?.rows?.[0]?.cnt || 0);
        } catch (err) {
          tursoStats.error = err?.message || 'Turso tables unavailable';
        }
      }

      // D. Node.js Process & Cache Runtime
      const mem = process.memoryUsage();
      const runtime = {
        nodeVersion: process.version,
        uptimeSeconds: Math.round(process.uptime()),
        rssBytes: mem.rss,
        heapUsedBytes: mem.heapUsed,
        heapTotalBytes: mem.heapTotal,
        externalBytes: mem.external,
        systemTotalBytes: os.totalmem(),
        systemFreeBytes: os.freemem(),
        redisConfigured: Boolean(typeof isRedisConfigured === 'function' && isRedisConfigured())
      };

      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({
        success: true,
        checkedAt: new Date().toISOString(),
        apiAnalytics,
        storage: {
          supabaseConfigured: dbAvailable,
          databaseTables,
          totalTrackedRows: databaseTables.reduce((acc, t) => acc + Number(t.rowCount || 0), 0),
          supabaseBuckets: storageBuckets,
          supabaseBucketsError,
          totalBucketBytes: storageBuckets.reduce((acc, b) => acc + Number(b.totalBytes || 0), 0),
          cloudinary: cloudinaryUsage,
          turso: tursoStats
        },
        runtime
      });
    } catch (err) {
      console.error('[Admin Storage & API Analytics Error]:', err.message);
      return res.status(500).json({ error: 'Failed to collect real-time storage and API analytics.' });
    }
  });

  return router;
}

export default createAdminTelemetryRoutes;
