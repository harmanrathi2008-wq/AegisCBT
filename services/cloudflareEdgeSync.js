/**
 * HRTA AEGIS — Cloudflare Edge Firewall Sync (True CDN-Edge Blocking)
 * ====================================================================
 * Synchronizes critical SOAR / IPS IP bans directly to Cloudflare's global edge
 * via IP Access Rules API when CLOUDFLARE_API_TOKEN & CLOUDFLARE_ZONE_ID are set.
 * Fails gracefully when unconfigured so local/dev environments work seamlessly.
 */

import net from 'net';
import { BoundedTtlCache } from './distributedStore.js';

const syncedBanCache = new BoundedTtlCache({ maxEntries: 5000, defaultTtlMs: 60 * 60 * 1000 });
const edgeSyncStats = {
  syncedBlocks: 0,
  syncedUnblocks: 0,
  failures: 0,
  lastSyncedAt: null,
  lastError: null
};

export function isCloudflareEdgeSyncConfigured(env = process.env) {
  const token = String(env.CLOUDFLARE_API_TOKEN || '').trim();
  const zoneId = String(env.CLOUDFLARE_ZONE_ID || '').trim();
  return Boolean(token && zoneId);
}

function resolveTargetType(ip) {
  if (net.isIPv6(ip)) return 'ip6';
  return 'ip';
}

function isPublicRoutableIp(ip) {
  if (!ip || !net.isIP(ip)) return false;
  if (ip === '127.0.0.1' || ip === '::1') return false;
  if (/^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(ip)) return false;
  return true;
}

export async function pushCloudflareEdgeBan(ip, reason = 'HRTA Aegis SOAR Automated Block', { fetchImpl = fetch, env = process.env } = {}) {
  if (!isCloudflareEdgeSyncConfigured(env)) {
    return { ok: false, skipped: true, reason: 'Cloudflare API credentials not configured' };
  }
  const cleanIp = String(ip || '').replace(/^::ffff:/, '').trim();
  if (!isPublicRoutableIp(cleanIp)) {
    return { ok: false, skipped: true, reason: 'Non-public or invalid IP skipped' };
  }
  if (syncedBanCache.has(cleanIp)) {
    return { ok: true, cached: true };
  }

  const token = String(env.CLOUDFLARE_API_TOKEN).trim();
  const zoneId = String(env.CLOUDFLARE_ZONE_ID).trim();

  try {
    const res = await fetchImpl(`https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/firewall/access_rules/rules`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        mode: 'block',
        configuration: {
          target: resolveTargetType(cleanIp),
          value: cleanIp
        },
        notes: `HRTA_AEGIS_AUTO_BAN: ${String(reason || '').slice(0, 120)}`
      }),
      signal: AbortSignal.timeout(5000)
    });

    const data = await res.json().catch(() => ({}));
    // Treat duplicate rule error (code 10009) as already enforced at Cloudflare Edge
    const alreadyExists = Array.isArray(data?.errors) && data.errors.some((e) => Number(e?.code) === 10009);
    if (!res.ok && !alreadyExists) {
      const errMsg = data?.errors?.[0]?.message || `HTTP ${res.status}`;
      edgeSyncStats.failures += 1;
      edgeSyncStats.lastError = errMsg;
      return { ok: false, error: errMsg };
    }

    const ruleId = data?.result?.id || 'existing';
    syncedBanCache.set(cleanIp, ruleId);
    edgeSyncStats.syncedBlocks += 1;
    edgeSyncStats.lastSyncedAt = new Date().toISOString();
    edgeSyncStats.lastError = null;
    return { ok: true, ruleId };
  } catch (err) {
    edgeSyncStats.failures += 1;
    edgeSyncStats.lastError = err.message;
    return { ok: false, error: err.message };
  }
}

export async function removeCloudflareEdgeBan(ip, { fetchImpl = fetch, env = process.env } = {}) {
  if (!isCloudflareEdgeSyncConfigured(env)) {
    return { ok: false, skipped: true };
  }
  const cleanIp = String(ip || '').replace(/^::ffff:/, '').trim();
  if (!isPublicRoutableIp(cleanIp)) {
    return { ok: false, skipped: true };
  }
  syncedBanCache.delete(cleanIp);

  const token = String(env.CLOUDFLARE_API_TOKEN).trim();
  const zoneId = String(env.CLOUDFLARE_ZONE_ID).trim();

  try {
    const listUrl = `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/firewall/access_rules/rules?configuration.value=${encodeURIComponent(cleanIp)}&mode=block`;
    const listRes = await fetchImpl(listUrl, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000)
    });
    const listData = await listRes.json().catch(() => ({}));
    const rules = Array.isArray(listData?.result) ? listData.result : [];
    for (const rule of rules) {
      if (!rule?.id) continue;
      if (!String(rule.notes || '').startsWith('HRTA_AEGIS_AUTO_BAN')) continue;
      await fetchImpl(`https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/firewall/access_rules/rules/${encodeURIComponent(rule.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000)
      });
    }
    edgeSyncStats.syncedUnblocks += 1;
    edgeSyncStats.lastSyncedAt = new Date().toISOString();
    return { ok: true };
  } catch (err) {
    edgeSyncStats.failures += 1;
    edgeSyncStats.lastError = err.message;
    return { ok: false, error: err.message };
  }
}

export function getCloudflareEdgeSyncStats(env = process.env) {
  return {
    configured: isCloudflareEdgeSyncConfigured(env),
    ...edgeSyncStats
  };
}
