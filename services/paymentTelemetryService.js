/**
 * Real-Time Payment Webhook, Idempotency Replay, Voucher & Storage/API Telemetry Engine
 * Pure aggregation functions + bounded in-memory runtime collectors.
 * Zero mock baselines: every metric starts at 0 and reflects live requests or DB state.
 */

import crypto from 'crypto';
import { normalizeCanonicalUrlPath } from './securityUtils.js';

const SENSITIVE_KEY_PATTERN = /(secret|password|passwd|token|authorization|cookie|private_?key|api_?key|webhook_?secret|webhook_?sig|signature_?hmac|code_hash|cvv|cvc|pin|card_number|pan|account_number|ifsc|routing|client_?secret|key_?secret|refresh_token|access_token|auth_token)/i;

const SECRET_STRING_PATTERNS = [
  /([?&](?:token|secret|api_key|apikey|key|signature|sig|access_token|auth|password|client_secret)=)[^&\s"'<>]+/gi,
  /\b(Bearer\s+)[A-Za-z0-9._~+/-]{12,}=*/gi,
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{12,}\b/g,
  /\bwhsec_[A-Za-z0-9]{12,}\b/g,
  /\bsbp_[a-f0-9]{16,}\b/gi,
  /\bgsk_[a-zA-Z0-9]{16,}\b/g,
  /\bre_[A-Za-z0-9_]{16,}\b/g
];

const INTERNAL_OBSERVER_OR_HEALTH_EXACT = new Set([
  '/api/health',
  '/api/wakeup',
  '/api/keepalive',
  '/api/system-status',
  '/api/admin/system-health',
  '/api/admin/system/storage-api-analytics',
  '/api/admin/payments/webhook-logs',
  '/api/admin/vouchers/analytics',
  '/api/admin/telemetry',
  '/api/admin/telemetry/active-sessions',
  '/api/admin/live-telemetry-stream',
  '/api/admin/telemetry/live',
  '/api/admin/security/stats',
  '/api/admin/security/events',
  '/api/admin/security/blocklist',
  '/api/admin/security/live-stream',
  '/api/admin/proctoring/active-sessions',
  '/api/telemetry/heartbeat',
  '/api/telemetry/beacon',
  '/api/telemetry/session/handshake',
  '/api/telemetry/disconnect',
  '/internal/system/ping',
  '/favicon.ico'
]);

export function isInternalTelemetryOrHealthPath(rawPath = '') {
  const clean = normalizeCanonicalUrlPath(rawPath);
  if (!clean) return false;
  return INTERNAL_OBSERVER_OR_HEALTH_EXACT.has(clean);
}

const ALLOWED_SAFE_HEADER_KEYS = new Set([
  'content-type',
  'content-length',
  'user-agent',
  'x-razorpay-event-id',
  'x-razorpay-signature',
  'x-webhook-signature',
  'x-webhook-timestamp',
  'stripe-signature',
  'x-forwarded-for',
  'x-real-ip',
  'cf-connecting-ip',
  'cf-ray',
  'cf-ipcountry',
  'host'
]);

const SIGNATURE_HEADER_KEYS = new Set([
  'x-razorpay-signature',
  'x-webhook-signature',
  'stripe-signature'
]);

/**
 * Redacts any credential/token/card secrets recursively from webhook payloads
 * while preserving exact structural fields for admin inspection.
 */
export function redactWebhookPayload(value, depth = 0) {
  if (depth > 8) return '[max-depth]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    let sanitized = value;
    sanitized = sanitized.replace(SECRET_STRING_PATTERNS[0], '$1[REDACTED]');
    sanitized = sanitized.replace(SECRET_STRING_PATTERNS[1], '$1[REDACTED]');
    for (let i = 2; i < SECRET_STRING_PATTERNS.length; i += 1) {
      sanitized = sanitized.replace(SECRET_STRING_PATTERNS[i], '[REDACTED]');
    }
    return sanitized.length > 2000 ? `${sanitized.slice(0, 2000)}…[truncated:${sanitized.length}]` : sanitized;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactWebhookPayload(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      Object.defineProperty(out, key, {
        value: SENSITIVE_KEY_PATTERN.test(key)
          ? (val ? '[REDACTED]' : null)
          : redactWebhookPayload(val, depth + 1),
        enumerable: true,
        writable: true,
        configurable: true
      });
    }
    return out;
  }
  return String(value);
}

/**
 * Masks signature headers (keeps non-secret signature structure/timestamp while
 * truncating raw HMAC hex digests) and omits unrelated auth/cookie headers.
 */
export function redactWebhookHeaders(headers = {}) {
  if (!headers || typeof headers !== 'object') return {};
  const out = {};
  for (const [rawKey, rawVal] of Object.entries(headers)) {
    const key = String(rawKey || '').toLowerCase().trim();
    if (!ALLOWED_SAFE_HEADER_KEYS.has(key)) continue;
    const valStr = Array.isArray(rawVal) ? rawVal.join(', ') : String(rawVal ?? '');
    if (!valStr) continue;
    if (SIGNATURE_HEADER_KEYS.has(key)) {
      if (key === 'stripe-signature') {
        const parts = valStr.split(',').map((p) => p.trim());
        const tPart = parts.find((p) => p.startsWith('t='));
        const v1Part = parts.find((p) => p.startsWith('v1='));
        const maskedV1 = v1Part ? `v1=${v1Part.slice(3, 11)}…(${Math.max(0, v1Part.length - 3)}ch)` : 'v1=missing';
        out[key] = [tPart, maskedV1].filter(Boolean).join(', ');
      } else {
        out[key] = valStr.length > 12
          ? `${valStr.slice(0, 8)}…${valStr.slice(-4)} (${valStr.length}ch)`
          : `[present:${valStr.length}ch]`;
      }
    } else {
      out[key] = valStr.slice(0, 300);
    }
  }
  return out;
}

/**
 * Normalizes dynamic Express paths (UUIDs, integers, receipt numbers) into stable route groups.
 */
export function normalizeApiRouteGroup(rawPath = '') {
  const clean = String(rawPath || '/').split('?')[0].trim() || '/';
  return clean
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi, '/:id')
    .replace(/\/HRTA-PAY-[A-Z0-9-]+(?=\/|$)/gi, '/:receipt')
    .replace(/\/(order|pay|cs_test|cs_live|pi)_[A-Za-z0-9]+(?=\/|$)/gi, '/:gwId')
    .replace(/\/\d+(?=\/|$)/g, '/:num');
}

export function classifyApiCategory(normalizedPath = '') {
  const p = String(normalizedPath || '').toLowerCase();
  if (p.startsWith('/api/payments/webhooks') || p.startsWith('/api/razorpay/webhook')) return 'payment_webhooks';
  if (p.startsWith('/api/payments') || p.startsWith('/api/admin/payments') || p.startsWith('/api/admin/vouchers')) return 'payments_vouchers';
  if (p.startsWith('/api/admin/security') || p.startsWith('/api/admin/firewall') || p.startsWith('/api/admin/intrusion')) return 'security';
  if (p.startsWith('/api/admin/system') || p === '/api/system-status' || p === '/api/health') return 'health_telemetry';
  if (p.startsWith('/api/admin') || p.startsWith('/api/superadmin')) return 'admin';
  if (p.startsWith('/api/ai')) return 'ai';
  if (p.startsWith('/api/proctor')) return 'proctoring';
  if (p.startsWith('/api/student') || p.startsWith('/api/submit-exam') || p.startsWith('/api/batches')) return 'student_academics';
  if (p.startsWith('/api/verify') || p.includes('login') || p.includes('otp') || p.includes('logout')) return 'auth';
  return 'other';
}

function computePercentile(sortedNums, p) {
  if (!sortedNums.length) return 0;
  const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.ceil((p / 100) * sortedNums.length) - 1));
  return sortedNums[idx];
}

/**
 * Pure Voucher & Discount Analytics computation from real DB records.
 * Keeps financial sums strictly partitioned by currency.
 */
export function computeVoucherAnalytics(
  { vouchers = [], redemptions = [], orders = [], batches = [], redemptionLedgerAvailable } = {},
  nowMs = Date.now()
) {
  const batchMap = new Map((batches || []).map((b) => [String(b.id), b]));

  const summary = {
    totalIssued: 0,
    activeCount: 0,
    pausedCount: 0,
    expiredCount: 0,
    exhaustedCount: 0,
    totalCapacity: 0,
    totalUsedCount: 0,
    utilizationPercent: 0,
    reservedCount: 0,
    redeemedCount: 0,
    releasedCount: 0,
    linkedOrdersCount: 0,
    verifiedOrdersCount: 0,
    pendingOrdersCount: 0,
    failedOrRefundedOrdersCount: 0,
    conversionRatePercent: 0,
    redemptionLedgerAvailable: typeof redemptionLedgerAvailable === 'boolean'
      ? redemptionLedgerAvailable
      : (Array.isArray(redemptions) && redemptions.length > 0)
  };

  for (const r of redemptions || []) {
    if (r.status === 'reserved') summary.reservedCount += 1;
    else if (r.status === 'redeemed') summary.redeemedCount += 1;
    else if (r.status === 'released') summary.releasedCount += 1;
  }

  const ordersByVoucher = new Map();
  const byCurrencyMap = new Map();
  const byDiscountType = {
    percent: { type: 'percent', count: 0, usedCount: 0, maxUses: 0, verifiedOrders: 0 },
    flat_paise: { type: 'flat_paise', count: 0, usedCount: 0, maxUses: 0, verifiedOrders: 0 },
    full_waiver: { type: 'full_waiver', count: 0, usedCount: 0, maxUses: 0, verifiedOrders: 0 }
  };

  for (const ord of orders || []) {
    if (!ord?.voucher_id) continue;
    summary.linkedOrdersCount += 1;
    const vid = String(ord.voucher_id);
    if (!ordersByVoucher.has(vid)) ordersByVoucher.set(vid, []);
    ordersByVoucher.get(vid).push(ord);

    const status = String(ord.status || '').toLowerCase();
    if (status === 'verified') {
      summary.verifiedOrdersCount += 1;
      const cur = String(ord.currency || 'INR').toUpperCase();
      if (!byCurrencyMap.has(cur)) {
        byCurrencyMap.set(cur, {
          currency: cur,
          settledOrders: 0,
          grossSubtotalPaise: 0,
          discountGrantedPaise: 0,
          taxCollectedPaise: 0,
          netCollectedPaise: 0
        });
      }
      const cAgg = byCurrencyMap.get(cur);
      cAgg.settledOrders += 1;
      cAgg.grossSubtotalPaise += Number(ord.subtotal_paise || 0);
      cAgg.discountGrantedPaise += Number(ord.discount_paise || 0);
      cAgg.taxCollectedPaise += Number(ord.tax_paise || 0);
      cAgg.netCollectedPaise += Number(ord.total_paise || 0);
    } else if (status === 'created' || status === 'pending') {
      summary.pendingOrdersCount += 1;
    } else {
      summary.failedOrRefundedOrdersCount += 1;
    }
  }

  const voucherBreakdown = [];

  for (const v of vouchers || []) {
    summary.totalIssued += 1;
    const maxUses = Math.max(0, Number(v.max_uses || 0));
    const usedCount = Math.max(0, Number(v.used_count || 0));
    summary.totalCapacity += maxUses;
    summary.totalUsedCount += usedCount;

    const expMs = v.expires_at ? new Date(v.expires_at).getTime() : null;
    const isExpired = Boolean(expMs && Number.isFinite(expMs) && expMs <= nowMs);
    const isExhausted = maxUses > 0 && usedCount >= maxUses;

    let derivedStatus = 'active';
    if (!v.is_active) {
      derivedStatus = 'paused';
      summary.pausedCount += 1;
    } else if (isExpired) {
      derivedStatus = 'expired';
      summary.expiredCount += 1;
    } else if (isExhausted) {
      derivedStatus = 'exhausted';
      summary.exhaustedCount += 1;
    } else {
      summary.activeCount += 1;
    }

    const dType = byDiscountType[v.discount_type] ? v.discount_type : 'percent';
    byDiscountType[dType].count += 1;
    byDiscountType[dType].usedCount += usedCount;
    byDiscountType[dType].maxUses += maxUses;

    const linked = ordersByVoucher.get(String(v.id)) || [];
    const settled = linked.filter((o) => String(o.status || '').toLowerCase() === 'verified');
    byDiscountType[dType].verifiedOrders += settled.length;

    let grossSubtotalPaise = 0;
    let discountGrantedPaise = 0;
    let netCollectedPaise = 0;
    let primaryCurrency = 'INR';
    let lastUsedAt = null;

    for (const o of linked) {
      if (o.created_at && (!lastUsedAt || new Date(o.created_at) > new Date(lastUsedAt))) {
        lastUsedAt = o.created_at;
      }
      if (String(o.status || '').toLowerCase() === 'verified') {
        primaryCurrency = String(o.currency || primaryCurrency).toUpperCase();
        grossSubtotalPaise += Number(o.subtotal_paise || 0);
        discountGrantedPaise += Number(o.discount_paise || 0);
        netCollectedPaise += Number(o.total_paise || 0);
      }
    }

    const batchInfo = v.batch_id ? batchMap.get(String(v.batch_id)) : null;

    voucherBreakdown.push({
      id: v.id,
      code_preview: v.code_preview,
      description: v.description || null,
      batch_id: v.batch_id || null,
      batch_title: batchInfo?.title || (v.batch_id ? 'Scoped Batch' : 'All Batches'),
      discount_type: v.discount_type,
      discount_value: Number(v.discount_value || 0),
      max_uses: maxUses,
      used_count: usedCount,
      per_student_limit: Number(v.per_student_limit || 1),
      min_order_paise: Number(v.min_order_paise || 0),
      utilization_percent: maxUses > 0 ? Math.min(100, Math.round((usedCount / maxUses) * 1000) / 10) : 0,
      status: derivedStatus,
      is_active: Boolean(v.is_active),
      expires_at: v.expires_at || null,
      created_at: v.created_at || null,
      orders_count: linked.length,
      settled_orders_count: settled.length,
      currency: batchInfo?.currency || primaryCurrency,
      gross_subtotal_paise: grossSubtotalPaise,
      discount_granted_paise: discountGrantedPaise,
      net_collected_paise: netCollectedPaise,
      last_used_at: lastUsedAt
    });
  }

  summary.utilizationPercent = summary.totalCapacity > 0
    ? Math.round((summary.totalUsedCount / summary.totalCapacity) * 1000) / 10
    : 0;
  summary.conversionRatePercent = summary.linkedOrdersCount > 0
    ? Math.round((summary.verifiedOrdersCount / summary.linkedOrdersCount) * 1000) / 10
    : 0;

  voucherBreakdown.sort((a, b) => (b.used_count - a.used_count) || (b.settled_orders_count - a.settled_orders_count));

  return {
    summary,
    byCurrency: Array.from(byCurrencyMap.values()),
    byDiscountType: Object.values(byDiscountType),
    vouchers: voucherBreakdown
  };
}

/**
 * Merges and deduplicates webhook delivery logs from payment_webhook_deliveries (M44),
 * payment_ledger_events (M41), and live in-memory telemetry ring buffer.
 */
export function mergeAndFilterWebhookLogs({
  dbDeliveries = [],
  dbLedgerEvents = [],
  runtimeDeliveries = [],
  orderMap = new Map(),
  filters = {}
} = {}) {
  const combined = new Map();

  const attachOrderInfo = (row) => {
    const ord = row.order_id ? orderMap.get(String(row.order_id)) : null;
    return {
      ...row,
      receipt_no: row.receipt_no || ord?.receipt_no || null,
      order_status: row.order_status || ord?.status || null,
      batch_title: row.batch_title || ord?.batch_snapshot?.title || null,
      student_name: row.student_name || ord?.student_snapshot?.name || null
    };
  };

  for (const d of dbDeliveries || []) {
    const key = `del:${d.id}`;
    combined.set(key, attachOrderInfo({
      id: d.id,
      created_at: d.created_at,
      gateway: d.gateway,
      gateway_event_id: d.gateway_event_id || null,
      event_type: d.event_type || 'unknown',
      outcome: d.delivery_outcome || 'processed',
      is_duplicate_replay: Boolean(d.is_duplicate_replay || d.delivery_outcome === 'duplicate_replay'),
      replay_count: Number(d.replay_count || 0),
      http_status: Number(d.http_status || 200),
      signature_valid: Boolean(d.signature_valid),
      amount_paise: d.amount_paise != null ? Number(d.amount_paise) : null,
      currency: d.currency || null,
      order_id: d.order_id || null,
      raw_payload_sha256: d.raw_payload_sha256 || '',
      raw_payload_redacted: d.raw_payload_redacted || null,
      headers_redacted: d.headers_redacted || {},
      source_ip: d.source_ip || null,
      error_reason: d.error_reason || null,
      processing_ms: d.processing_ms != null ? Number(d.processing_ms) : null,
      source: 'db_delivery'
    }));
  }

  for (const r of runtimeDeliveries || []) {
    // Skip runtime row if already persisted in dbDeliveries with matching sha + event + timestamp window
    const alreadyInDb = (dbDeliveries || []).some((d) =>
      d.raw_payload_sha256 === r.raw_payload_sha256 &&
      d.gateway === r.gateway &&
      d.delivery_outcome === r.outcome &&
      Math.abs(new Date(d.created_at).getTime() - new Date(r.created_at).getTime()) < 2000
    );
    if (alreadyInDb) continue;
    combined.set(`rt:${r.id}`, attachOrderInfo(r));
  }

  for (const le of dbLedgerEvents || []) {
    // Only backfill from payment_ledger_events if not already represented by a verified delivery row
    const represented = Array.from(combined.values()).some((item) =>
      item.gateway === le.gateway &&
      item.gateway_event_id === le.gateway_event_id &&
      !item.is_duplicate_replay
    );
    if (represented) continue;

    const meta = le.metadata && typeof le.metadata === 'object' ? le.metadata : {};
    combined.set(`led:${le.id}`, attachOrderInfo({
      id: le.id,
      created_at: le.created_at,
      gateway: le.gateway,
      gateway_event_id: le.gateway_event_id,
      event_type: le.event_type || 'unknown',
      outcome: meta.delivery_outcome || (String(le.event_type).includes('verified_s2s') ? 'verified_s2s' : 'verified'),
      is_duplicate_replay: false,
      replay_count: Number(le.replay_count || meta.replay_count || 0),
      http_status: 200,
      signature_valid: Boolean(le.signature_valid),
      amount_paise: le.amount_paise != null ? Number(le.amount_paise) : null,
      currency: le.currency || null,
      order_id: le.order_id || null,
      raw_payload_sha256: le.raw_payload_sha256 || '',
      raw_payload_redacted: meta.raw_payload_redacted || null,
      headers_redacted: meta.headers_redacted || {},
      source_ip: meta.source_ip || null,
      error_reason: null,
      processing_ms: meta.processing_ms ?? null,
      source: 'db_ledger'
    }));
  }

  let rows = Array.from(combined.values()).sort(
    (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
  );

  const gwFilter = String(filters.gateway || '').trim().toLowerCase();
  const outcomeFilter = String(filters.outcome || '').trim().toLowerCase();
  const duplicatesOnly = filters.duplicatesOnly === true || filters.duplicatesOnly === 'true';
  const search = String(filters.search || '').trim().toLowerCase();
  const limit = Math.min(200, Math.max(1, Number(filters.limit) || 100));

  if (gwFilter && gwFilter !== 'all') {
    rows = rows.filter((r) => String(r.gateway || '').toLowerCase() === gwFilter);
  }
  if (outcomeFilter && outcomeFilter !== 'all') {
    rows = rows.filter((r) => String(r.outcome || '').toLowerCase() === outcomeFilter);
  }
  if (duplicatesOnly) {
    rows = rows.filter((r) => r.is_duplicate_replay || Number(r.replay_count || 0) > 0);
  }
  if (search) {
    rows = rows.filter((r) => {
      const hay = [
        r.gateway_event_id,
        r.event_type,
        r.receipt_no,
        r.order_id,
        r.source_ip,
        r.raw_payload_sha256,
        r.error_reason
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(search);
    });
  }

  return rows.slice(0, limit);
}

/**
 * Creates a bounded real-time runtime telemetry store for API traffic,
 * webhook deliveries, and idempotency replay records.
 */
export function createRuntimeTelemetryStore({ maxWebhookLogs = 250, maxReplayRecords = 250, maxRoutes = 200 } = {}) {
  const startedAtMs = Date.now();
  const apiCounters = {
    totalRequests: 0,
    status2xx: 0,
    status3xx: 0,
    status4xx: 0,
    status5xx: 0,
    totalDurationMs: 0,
    recentLatencies: [],
    minuteBuckets: new Map(), // epochMinute -> { minuteIso, total, errors, durationSumMs }
    routeStats: new Map() // normalizedMethodPath -> { method, path, category, count, errors4xx, errors5xx, totalMs, maxMs, latencies, lastStatus, lastAt }
  };

  const webhookRingBuffer = [];
  const idempotencyReplayBuffer = [];
  const replayKeyCounts = new Map();

  function pruneOldMinutes(nowMs) {
    const currentMin = Math.floor(nowMs / 60000);
    const cutoff = currentMin - 20;
    for (const minKey of apiCounters.minuteBuckets.keys()) {
      if (minKey < cutoff) apiCounters.minuteBuckets.delete(minKey);
    }
  }

  function recordApiRequest({ method = 'GET', path = '/', statusCode = 200, durationMs = 0, nowMs = Date.now() }) {
    const normPath = normalizeApiRouteGroup(path);
    if (!normPath.startsWith('/api')) return;

    const cleanMethod = String(method || 'GET').toUpperCase();
    const code = Number(statusCode) || 200;
    // Skip normal 2xx/3xx internal polling, telemetry, and health-check traffic so idle dashboards
    // never fabricate artificial request velocity or chart bars when no application traffic occurs.
    if (isInternalTelemetryOrHealthPath(normPath) && code < 400) return;

    const ms = Math.max(0, Math.round(Number(durationMs) || 0));

    apiCounters.totalRequests += 1;
    apiCounters.totalDurationMs += ms;
    if (code >= 500) apiCounters.status5xx += 1;
    else if (code >= 400) apiCounters.status4xx += 1;
    else if (code >= 300) apiCounters.status3xx += 1;
    else apiCounters.status2xx += 1;

    apiCounters.recentLatencies.push(ms);
    if (apiCounters.recentLatencies.length > 500) apiCounters.recentLatencies.shift();

    const minKey = Math.floor(nowMs / 60000);
    let bucket = apiCounters.minuteBuckets.get(minKey);
    if (!bucket) {
      bucket = {
        epochMinute: minKey,
        minuteIso: new Date(minKey * 60000).toISOString(),
        total: 0,
        errors4xx: 0,
        errors5xx: 0,
        durationSumMs: 0
      };
      apiCounters.minuteBuckets.set(minKey, bucket);
      pruneOldMinutes(nowMs);
    }
    bucket.total += 1;
    bucket.durationSumMs += ms;
    if (code >= 500) bucket.errors5xx += 1;
    else if (code >= 400) bucket.errors4xx += 1;

    const routeKey = `${cleanMethod} ${normPath}`;
    let rs = apiCounters.routeStats.get(routeKey);
    if (!rs) {
      if (apiCounters.routeStats.size >= maxRoutes) {
        const oldestKey = apiCounters.routeStats.keys().next().value;
        apiCounters.routeStats.delete(oldestKey);
      }
      rs = {
        method: cleanMethod,
        path: normPath,
        category: classifyApiCategory(normPath),
        count: 0,
        errors4xx: 0,
        errors5xx: 0,
        totalMs: 0,
        maxMs: 0,
        latencies: [],
        lastStatus: code,
        lastAt: new Date(nowMs).toISOString()
      };
      apiCounters.routeStats.set(routeKey, rs);
    }
    rs.count += 1;
    rs.totalMs += ms;
    if (ms > rs.maxMs) rs.maxMs = ms;
    rs.lastStatus = code;
    rs.lastAt = new Date(nowMs).toISOString();
    if (code >= 500) rs.errors5xx += 1;
    else if (code >= 400) rs.errors4xx += 1;
    rs.latencies.push(ms);
    if (rs.latencies.length > 100) rs.latencies.shift();
  }

  function recordWebhookDelivery(entry) {
    const nowIso = entry.created_at || new Date().toISOString();
    const record = {
      id: entry.id || `rt_wh_${crypto.randomUUID()}`,
      created_at: nowIso,
      gateway: String(entry.gateway || 'unknown').toLowerCase(),
      gateway_event_id: entry.gateway_event_id || null,
      event_type: entry.event_type || 'unknown',
      outcome: entry.delivery_outcome || entry.outcome || 'processed',
      is_duplicate_replay: Boolean(entry.is_duplicate_replay),
      replay_count: Number(entry.replay_count || 0),
      http_status: Number(entry.http_status || 200),
      signature_valid: Boolean(entry.signature_valid),
      amount_paise: entry.amount_paise != null ? Number(entry.amount_paise) : null,
      currency: entry.currency || null,
      order_id: entry.order_id || null,
      receipt_no: entry.receipt_no || null,
      raw_payload_sha256: entry.raw_payload_sha256 || '',
      raw_payload_redacted: entry.raw_payload_redacted ?? null,
      headers_redacted: entry.headers_redacted || {},
      source_ip: entry.source_ip || null,
      error_reason: entry.error_reason || null,
      processing_ms: entry.processing_ms != null ? Number(entry.processing_ms) : null,
      source: 'runtime_buffer'
    };

    webhookRingBuffer.unshift(record);
    if (webhookRingBuffer.length > maxWebhookLogs) webhookRingBuffer.length = maxWebhookLogs;
    return record;
  }

  function recordIdempotencyReplay({
    scope = 'webhook', // 'webhook' | 'order_lock' | 'verify_payment'
    gateway = 'unknown',
    idempotencyKey = '',
    orderId = null,
    receiptNo = null,
    studentId = null,
    sourceIp = null,
    reason = 'Duplicate replay blocked cleanly',
    nowIso = new Date().toISOString()
  }) {
    const mapKey = `${scope}:${gateway}:${idempotencyKey}`;
    const nextCount = (replayKeyCounts.get(mapKey) || 0) + 1;
    replayKeyCounts.set(mapKey, nextCount);
    if (replayKeyCounts.size > 1000) {
      const oldest = replayKeyCounts.keys().next().value;
      replayKeyCounts.delete(oldest);
    }

    const rec = {
      id: `idem_${crypto.randomUUID()}`,
      created_at: nowIso,
      scope,
      gateway,
      idempotency_key: String(idempotencyKey || 'unknown'),
      replay_sequence: nextCount,
      order_id: orderId || null,
      receipt_no: receiptNo || null,
      student_id: studentId || null,
      source_ip: sourceIp || null,
      reason
    };
    idempotencyReplayBuffer.unshift(rec);
    if (idempotencyReplayBuffer.length > maxReplayRecords) idempotencyReplayBuffer.length = maxReplayRecords;
    return rec;
  }

  function getApiAnalyticsSnapshot(nowMs = Date.now()) {
    const uptimeSeconds = Math.max(1, Math.round((nowMs - startedAtMs) / 1000));
    const sortedLat = [...apiCounters.recentLatencies].sort((a, b) => a - b);
    const avgLatencyMs = apiCounters.totalRequests > 0
      ? Math.round(apiCounters.totalDurationMs / apiCounters.totalRequests)
      : 0;
    const p95LatencyMs = computePercentile(sortedLat, 95);
    const p99LatencyMs = computePercentile(sortedLat, 99);

    const currentMin = Math.floor(nowMs / 60000);
    const timeline = [];
    for (let m = currentMin - 14; m <= currentMin; m += 1) {
      const b = apiCounters.minuteBuckets.get(m);
      timeline.push({
        minuteIso: new Date(m * 60000).toISOString(),
        label: new Date(m * 60000).toISOString().slice(11, 16),
        total: b?.total || 0,
        errors4xx: b?.errors4xx || 0,
        errors5xx: b?.errors5xx || 0,
        avgLatencyMs: b && b.total > 0 ? Math.round(b.durationSumMs / b.total) : 0
      });
    }

    const categoryMap = new Map();
    const routes = [];
    for (const r of apiCounters.routeStats.values()) {
      const rSorted = [...r.latencies].sort((a, b) => a - b);
      const rAvg = r.count > 0 ? Math.round(r.totalMs / r.count) : 0;
      const rP95 = computePercentile(rSorted, 95);
      routes.push({
        method: r.method,
        path: r.path,
        category: r.category,
        count: r.count,
        errors4xx: r.errors4xx,
        errors5xx: r.errors5xx,
        avgLatencyMs: rAvg,
        p95LatencyMs: rP95,
        maxLatencyMs: r.maxMs,
        lastStatus: r.lastStatus,
        lastAt: r.lastAt
      });

      if (!categoryMap.has(r.category)) {
        categoryMap.set(r.category, { category: r.category, count: 0, errors4xx: 0, errors5xx: 0, totalMs: 0 });
      }
      const cat = categoryMap.get(r.category);
      cat.count += r.count;
      cat.errors4xx += r.errors4xx;
      cat.errors5xx += r.errors5xx;
      cat.totalMs += r.totalMs;
    }

    routes.sort((a, b) => b.count - a.count);
    const categories = Array.from(categoryMap.values())
      .map((c) => ({
        category: c.category,
        count: c.count,
        errors4xx: c.errors4xx,
        errors5xx: c.errors5xx,
        avgLatencyMs: c.count > 0 ? Math.round(c.totalMs / c.count) : 0
      }))
      .sort((a, b) => b.count - a.count);

    const lastMinuteCount = timeline[timeline.length - 1]?.total || 0;
    const errorCount = apiCounters.status4xx + apiCounters.status5xx;
    const errorRatePercent = apiCounters.totalRequests > 0
      ? Math.round((errorCount / apiCounters.totalRequests) * 1000) / 10
      : 0;

    return {
      collectingSince: new Date(startedAtMs).toISOString(),
      uptimeSeconds,
      totalRequests: apiCounters.totalRequests,
      requestsLastMinute: lastMinuteCount,
      requestsPerMinuteAvg: Math.round((apiCounters.totalRequests / Math.max(1, uptimeSeconds / 60)) * 10) / 10,
      status2xx: apiCounters.status2xx,
      status3xx: apiCounters.status3xx,
      status4xx: apiCounters.status4xx,
      status5xx: apiCounters.status5xx,
      errorRatePercent,
      avgLatencyMs,
      p95LatencyMs,
      p99LatencyMs,
      timeline,
      categories,
      topRoutes: routes.slice(0, 40)
    };
  }

  function getWebhookRuntimeLogs() {
    return [...webhookRingBuffer];
  }

  function getIdempotencyReplayRecords() {
    return [...idempotencyReplayBuffer];
  }

  return {
    recordApiRequest,
    recordWebhookDelivery,
    recordIdempotencyReplay,
    getApiAnalyticsSnapshot,
    getWebhookRuntimeLogs,
    getIdempotencyReplayRecords
  };
}
