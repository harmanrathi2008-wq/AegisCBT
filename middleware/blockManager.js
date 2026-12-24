/**
 * HRTA Shield — High-Speed Block Manager & RAM Cache Middleware
 * Provides sub-millisecond (~0.01ms) IP block enforcement using an in-memory
 * RAM Cache synchronized automatically every 30 seconds with the Dedicated Security Database.
 */

import net from 'net';
import proxyaddr from 'proxy-addr';
import { fetchSecurityBlocklist, insertSecurityBlock, removeSecurityBlock } from '../services/securityDbClient.js';
import { pushSecurityEvent } from '../services/securityEventQueue.js';
import { escapeHtml, normalizeCanonicalUrlPath } from '../services/securityUtils.js';
import { isPrivateOrReservedIp } from '../services/outboundWebhookService.js';
import {
  setBoundedMapEntry,
  isRedisConfigured,
  distributedSetJson,
  distributedDel,
  distributedGetJsonWithStatus
} from '../services/distributedStore.js';

const MAX_RAM_BLOCKLIST_ENTRIES = 50_000;
const MAX_NEGATIVE_ALLOW_ENTRIES = 50_000;
const DISTRIBUTED_ALLOW_TTL_MS = 5_000;

// High-performance bounded RAM cache for zero-latency IP lookups
const ramBlocklistCache = new Map(); // Key: IP, Value: { reason, expiresAt }
const ramDistributedAllowCache = new Map(); // Key: IP, Value: expiresAtMs (prevents Redis flood on clean traffic)
const blockCacheCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [ip, record] of ramBlocklistCache.entries()) {
    if (record?.expiresAt && record.expiresAt <= now) ramBlocklistCache.delete(ip);
  }
  for (const [ip, expiresAt] of ramDistributedAllowCache.entries()) {
    if (!Number.isFinite(expiresAt) || expiresAt <= now) ramDistributedAllowCache.delete(ip);
  }
}, 60_000);
if (typeof blockCacheCleanupTimer.unref === 'function') blockCacheCleanupTimer.unref();
let lastSyncTimestamp = 0;
let syncTimer = null;
let totalBlockedRequests = 0;
let totalAutoBansIssued = 0;
let redisLookupErrors = 0;
let redisWriteErrors = 0;
let edgeSyncErrors = 0;
let lastRedisLookupError = null;
let lastBlockManagerError = null;
let edgeBanHook = null;
let edgeUnbanHook = null;
const SYNC_INTERVAL_MS = 30 * 1000; // 30 seconds auto-sync loop
const trustedProxyCidrs = String(process.env.TRUSTED_PROXY_CIDRS || '')
  .split(',').map((value) => value.trim()).filter(Boolean);
const trustedProxyMatcher = trustedProxyCidrs.length ? proxyaddr.compile(trustedProxyCidrs) : null;

export function registerEdgeBanHooks({ onBan = null, onUnban = null } = {}) {
  edgeBanHook = typeof onBan === 'function' ? onBan : null;
  edgeUnbanHook = typeof onUnban === 'function' ? onUnban : null;
}

function normalizeCandidateIp(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw.split(',')[0].replace(/^::ffff:/i, '').trim();
  return net.isIP(cleaned) ? cleaned : '';
}

function isLoopbackOrPrivateIp(ip) {
  if (!ip || typeof ip !== 'string') return false;
  return Boolean(net.isIP(ip) && isPrivateOrReservedIp(ip));
}

function extractForwardedForIp(rawHeader) {
  if (!rawHeader || typeof rawHeader !== 'string') return '';
  const hops = rawHeader
    .split(',')
    .map((part) => normalizeCandidateIp(part))
    .filter(Boolean);
  if (hops.length === 0) return '';
  const trustedProxyHops = Math.max(1, parseInt(process.env.TRUSTED_PROXY_HOPS || '1', 10) || 1);
  const idx = Math.max(0, hops.length - trustedProxyHops);
  return hops[idx] || hops[0];
}

export function extractRealClientIp(req) {
  const socketIp = normalizeCandidateIp(req?.socket?.remoteAddress || req?.ip || '');
  const isDevOrTest = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';

  // Prefer Cloudflare edge-verified CF-Connecting-IP when edge verification succeeded
  // so reverse proxies in TRUSTED_PROXY_CIDRS do not mask the real client with a CF POP IP.
  const canTrustProxyHeaders = isDevOrTest || req?.cfEdgeVerified === true;
  if (canTrustProxyHeaders) {
    const cfIp = normalizeCandidateIp(req?.headers?.['cf-connecting-ip']);
    const realIp = normalizeCandidateIp(req?.headers?.['x-real-ip']);
    const xffIp = extractForwardedForIp(req?.headers?.['x-forwarded-for']);
    const candidates = isDevOrTest ? [cfIp, realIp, xffIp] : [cfIp, xffIp || realIp];

    for (const candidate of candidates) {
      if (!candidate) continue;
      // Reject forged loopback/RFC1918 proxy headers coming from public TCP peers
      if (!isDevOrTest && isLoopbackOrPrivateIp(candidate) && !isLoopbackOrPrivateIp(socketIp)) {
        continue;
      }
      return candidate;
    }
  }

  // Fallback for direct non-Cloudflare reverse proxies / load balancers in TRUSTED_PROXY_CIDRS
  const socketIsTrustedProxy = Boolean(trustedProxyMatcher && socketIp && trustedProxyMatcher(socketIp, 0));
  if (socketIsTrustedProxy) {
    try {
      const forwarded = normalizeCandidateIp(proxyaddr(req, trustedProxyMatcher));
      if (forwarded) return forwarded;
    } catch (_) {}
  }

  return socketIp || String(req?.socket?.remoteAddress || req?.ip || '').replace(/^::ffff:/, '').trim();
}

/**
 * Loads blocklist entries from Dedicated Security Database into RAM Cache
 */
export async function syncBlocklistFromDatabase() {
  try {
    const records = await fetchSecurityBlocklist();
    if (!Array.isArray(records)) {
      return;
    }
    const now = Date.now();
    const newCache = new Map();

    for (const record of records) {
        if (!record.ip_address) continue;

        // Skip expired temporary blocks
        if (record.expires_at && new Date(record.expires_at).getTime() < now) {
          continue;
        }

        if (!newCache.has(record.ip_address) && newCache.size >= MAX_RAM_BLOCKLIST_ENTRIES) {
          continue;
        }

        newCache.set(record.ip_address, {
          reason: record.reason || 'Automated Security Ban',
          expiresAt: record.expires_at ? new Date(record.expires_at).getTime() : null,
          addedAt: Date.now()
        });
      }

    // Replace cache atomically
    ramBlocklistCache.clear();
    for (const [ip, meta] of newCache.entries()) {
      ramBlocklistCache.set(ip, meta);
    }

    lastSyncTimestamp = Date.now();
  } catch (err) {
    lastBlockManagerError = err?.message || String(err);
    console.warn('[HRTA Shield BlockManager] Sync failed:', lastBlockManagerError);
  }
}

/**
 * Evaluates whether an IP address is blocked (~0.01ms lookup time)
 */
export function isIpBlocked(ip) {
  if (!ip) return { isBlocked: false };

  // Sanitize IPv4 mapped IPv6 addresses (e.g. ::ffff:192.168.1.1)
  const normalizedIp = ip.replace(/^::ffff:/, '').trim();

  const record = ramBlocklistCache.get(normalizedIp);
  if (!record) return { isBlocked: false };

  // Check expiration if block is temporary
  if (record.expiresAt && record.expiresAt < Date.now()) {
    ramBlocklistCache.delete(normalizedIp);
    return { isBlocked: false };
  }

  return {
    isBlocked: true,
    reason: record.reason,
    expiresAt: record.expiresAt
  };
}

/**
 * Dynamically bans an IP address: updates RAM cache instantly, propagates to Redis, and persists to Security DB
 */
export async function banIpAddress(ip, reason = 'Automated Security Ban', durationMinutes = 1440) {
  if (!ip) return false;

  const normalizedIp = normalizeCandidateIp(String(ip)) || String(ip).replace(/^::ffff:/, '').trim();
  if (!normalizedIp || normalizedIp === 'unknown') return false;

  const ttlSeconds = Math.max(60, Math.floor((durationMinutes || 1440) * 60));
  const expiresAt = Date.now() + ttlSeconds * 1000;

  // 1. Instant Bounded RAM Cache Ban (0.01ms)
  const record = {
    reason,
    expiresAt,
    addedAt: Date.now()
  };
  setBoundedMapEntry(ramBlocklistCache, normalizedIp, record, MAX_RAM_BLOCKLIST_ENTRIES);
  ramDistributedAllowCache.delete(normalizedIp);
  totalAutoBansIssued += 1;

  // 1b. Cross-pod instant propagation via Redis (when configured)
  if (isRedisConfigured()) {
    distributedSetJson(`blocklist:ip:${normalizedIp}`, record, ttlSeconds)
      .then((ok) => {
        if (!ok) {
          redisWriteErrors += 1;
          lastBlockManagerError = 'redis_ban_write_failed';
        }
      })
      .catch((err) => {
        redisWriteErrors += 1;
        lastBlockManagerError = `redis_ban_write:${err?.message || 'failed'}`;
      });
  }

  // 2. Queue Threat Event (mark pre-escalated to prevent infinite SOAR re-ban recursion)
  pushSecurityEvent({
    severity: 'critical',
    alert_type: 'IP_BANNED',
    description: `IP ${normalizedIp} banned. Reason: ${reason}`,
    ip_address: normalizedIp,
    metadata: { reason, durationMinutes },
    _soarHandled: true
  });

  // 2b. Optional CDN-Edge Sync (Cloudflare IP Access Rules API)
  if (typeof edgeBanHook === 'function') {
    Promise.resolve(edgeBanHook(normalizedIp, reason, durationMinutes)).catch((err) => {
      edgeSyncErrors += 1;
      lastBlockManagerError = `edge_ban:${err?.message || 'failed'}`;
    });
  }

  // 3. Persist to Dedicated Security DB
  return await insertSecurityBlock(normalizedIp, reason, durationMinutes);
}

/**
 * Unbans an IP address: updates RAM cache instantly, removes from Redis, Cloudflare Edge, and Security DB
 */
export async function unbanIpAddress(ip) {
  if (!ip) return false;
  const normalizedIp = normalizeCandidateIp(String(ip)) || String(ip).replace(/^::ffff:/, '').trim();

  ramBlocklistCache.delete(normalizedIp);
  if (isRedisConfigured()) {
    distributedDel(`blocklist:ip:${normalizedIp}`)
      .then((ok) => {
        if (!ok) {
          redisWriteErrors += 1;
          lastBlockManagerError = 'redis_unban_delete_failed';
        }
      })
      .catch((err) => {
        redisWriteErrors += 1;
        lastBlockManagerError = `redis_unban_delete:${err?.message || 'failed'}`;
      });
  }
  if (typeof edgeUnbanHook === 'function') {
    Promise.resolve(edgeUnbanHook(normalizedIp)).catch((err) => {
      edgeSyncErrors += 1;
      lastBlockManagerError = `edge_unban:${err?.message || 'failed'}`;
    });
  }
  return await removeSecurityBlock(normalizedIp);
}

/**
 * Distributed IP block lookup (RAM fast path + Redis fallback for newly banned IPs on sibling pods)
 */
export async function isIpBlockedDistributed(ip) {
  const local = isIpBlocked(ip);
  if (local.isBlocked || !ip || !isRedisConfigured()) return local;

  const normalizedIp = ip.replace(/^::ffff:/, '').trim();
  const allowUntil = ramDistributedAllowCache.get(normalizedIp);
  if (allowUntil && allowUntil > Date.now()) {
    return { isBlocked: false };
  }

  const lookup = await distributedGetJsonWithStatus(`blocklist:ip:${normalizedIp}`);
  if (!lookup.ok) {
    throw new Error(lookup.error || 'Distributed blocklist Redis lookup failed');
  }
  const remote = lookup.value;
  if (remote && (!remote.expiresAt || remote.expiresAt > Date.now())) {
    setBoundedMapEntry(ramBlocklistCache, normalizedIp, remote, MAX_RAM_BLOCKLIST_ENTRIES);
    ramDistributedAllowCache.delete(normalizedIp);
    return { isBlocked: true, reason: remote.reason, expiresAt: remote.expiresAt };
  }
  setBoundedMapEntry(ramDistributedAllowCache, normalizedIp, Date.now() + DISTRIBUTED_ALLOW_TTL_MS, MAX_NEGATIVE_ALLOW_ENTRIES);
  return { isBlocked: false };
}

/**
 * HTML response page rendered to blocked traffic
 */
function buildBlockResponseHtml(ip, reason) {
  const safeIp = escapeHtml(ip || 'Unknown');
  const safeReason = escapeHtml(reason || 'Security Violation');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Access Denied — HRTA Shield WAF</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0a0a0c; color: #e2e8f0; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; }
  .card { background: #141419; border: 1px solid #272730; border-radius: 16px; padding: 40px; max-width: 480px; width: 100%; text-align: center; box-shadow: 0 25px 50px -12px rgba(0,0,0,0.5); }
  .shield-icon { font-size: 56px; margin-bottom: 16px; }
  h1 { color: #f87171; font-size: 24px; margin-bottom: 8px; }
  p { color: #94a3b8; font-size: 14px; margin-bottom: 24px; line-height: 1.5; }
  .info-box { background: #1c1c24; border: 1px solid #2e2e38; border-radius: 8px; padding: 12px; font-family: monospace; font-size: 12px; color: #a1a1aa; text-align: left; margin-bottom: 24px; }
  .btn { background: #3b82f6; color: white; border: none; padding: 12px 24px; border-radius: 8px; font-weight: 600; text-decoration: none; display: inline-block; cursor: pointer; }
</style>
</head>
<body>
<div class="card">
  <div class="shield-icon">🛡️</div>
  <h1>Access Blocked by HRTA Shield WAF</h1>
  <p>Your request was flagged and blocked by automated enterprise security filters.</p>
  <div class="info-box">
    <div>IP: ${safeIp}</div>
    <div>Reason: ${safeReason}</div>
    <div>Timestamp: ${new Date().toUTCString()}</div>
  </div>
  <a href="/" class="btn">Return to Home</a>
</div>
</body>
</html>`;
}

/**
 * High-performance Express Middleware for edge IP enforcement
 */
export async function hrtaShieldBlockMiddleware(req, res, next) {
  if (req.method === 'OPTIONS') {
    return next();
  }

  const clientIp = req.realIp || extractRealClientIp(req);
  req.realIp = clientIp;

  // Exempt internal monitoring / keepalive endpoints; allow /api/admin/firewall/* break-glass
  // ONLY for verified loopback TCP peer or explicitly configured HRTA_ADMIN_BREAKGLASS_IPS.
  const cleanUrl = normalizeCanonicalUrlPath(req.originalUrl || req.url || '/');
  const rawSocketIp = String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '').trim();
  const breakGlassIps = new Set(
    String(process.env.HRTA_ADMIN_BREAKGLASS_IPS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  const isBreakGlassAllowed =
    cleanUrl.startsWith('/api/admin/firewall/') &&
    (rawSocketIp === '127.0.0.1' || rawSocketIp === '::1' || breakGlassIps.has(clientIp));

  if (
    cleanUrl === '/api/health' ||
    cleanUrl === '/api/keepalive' ||
    cleanUrl === '/api/wakeup' ||
    cleanUrl === '/internal/system/ping' ||
    isBreakGlassAllowed
  ) {
    return next();
  }

  req._hrtaBlockChecked = true;

function shouldFailClosedOnRedisBlocklistError(cleanUrl) {
  const policy = String(process.env.BLOCKLIST_FAIL_CLOSED || 'sensitive').trim().toLowerCase();
  if (policy === 'true' || policy === 'strict') return true;
  if (policy === 'false' || policy === 'open') return false;
  // Default 'sensitive': fail closed on high-privilege admin/auth verification routes,
  // while failing open to local RAM cache on active exam delivery & public routes.
  return (
    cleanUrl.startsWith('/api/admin/') ||
    cleanUrl.startsWith('/api/superadmin/') ||
    cleanUrl === '/api/verify-otp' ||
    cleanUrl === '/api/verify-mfa' ||
    cleanUrl === '/api/setup-mfa' ||
    cleanUrl === '/api/student/login' ||
    cleanUrl === '/api/send-admin-otp' ||
    cleanUrl === '/api/send-superadmin-otp' ||
    cleanUrl === '/api/send-student-otp'
  );
}

  let blockStatus = isIpBlocked(clientIp);
  if (!blockStatus.isBlocked && isRedisConfigured()) {
    try {
      blockStatus = await isIpBlockedDistributed(clientIp);
    } catch (err) {
      redisLookupErrors += 1;
      lastRedisLookupError = err?.message || 'Redis lookup failed';
      lastBlockManagerError = `redis_lookup:${lastRedisLookupError}`;
      if (shouldFailClosedOnRedisBlocklistError(cleanUrl)) {
        return res.status(503).json({
          error: 'Security Policy Verification Unavailable',
          code: 'HRTA_BLOCKLIST_FAIL_CLOSED'
        });
      }
      blockStatus = { isBlocked: false, degraded: true };
    }
  }

  if (blockStatus.isBlocked) {
    totalBlockedRequests += 1;
    req._aegisThreatLogged = true;
    pushSecurityEvent({
      severity: 'high',
      alert_type: 'BLOCKED_IP_ATTEMPT',
      description: `Blocked IP ${clientIp} attempted request to ${req.originalUrl || req.url}`,
      ip_address: clientIp,
      metadata: { path: req.originalUrl, method: req.method, userAgent: req.headers['user-agent'] },
      _soarHandled: true
    });

    if (req.accepts && req.accepts('html')) {
      return res.status(403).send(buildBlockResponseHtml(clientIp, blockStatus.reason));
    }

    return res.status(403).json({
      error: 'Access Denied',
      message: 'Your IP has been blocked by HRTA Shield WAF.',
      code: 'HRTA_SHIELD_IP_BANNED'
    });
  }

  next();
}

/**
 * Returns blocklist telemetry stats
 */
export function getBlockManagerStats() {
  const policy = String(process.env.BLOCKLIST_FAIL_CLOSED || 'sensitive').trim().toLowerCase();
  return {
    cachedBlockCount: ramBlocklistCache.size,
    lastSyncTimestamp,
    totalBlockedRequests,
    totalAutoBansIssued,
    redisLookupErrors,
    redisWriteErrors,
    edgeSyncErrors,
    lastRedisLookupError,
    lastError: lastBlockManagerError,
    redisFailurePolicy:
      policy === 'true' || policy === 'strict'
        ? 'fail_closed_strict'
        : policy === 'false' || policy === 'open'
          ? 'fail_open_ram_fallback'
          : 'sensitive_fail_closed_exam_fail_open',
    activeBlockedSampleTruncated: ramBlocklistCache.size > 250,
    activeBlockedIps: Array.from(ramBlocklistCache.keys()).slice(0, 250)
  };
}

export function stopBlocklistSync() {
  if (syncTimer) {
    clearInterval(syncTimer);
    syncTimer = null;
  }
}

// Initial Sync & Background jittered 30s-40s Loop in runtime environments (prevents lockstep pod DB storms)
if (process.env.NODE_ENV !== 'test') {
  syncBlocklistFromDatabase();
  const jitterMs = Math.floor(Math.random() * 10_000);
  syncTimer = setInterval(syncBlocklistFromDatabase, SYNC_INTERVAL_MS + jitterMs);
  if (syncTimer && typeof syncTimer.unref === 'function') {
    syncTimer.unref();
  }
}
