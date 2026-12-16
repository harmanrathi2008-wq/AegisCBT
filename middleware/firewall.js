/**
 * HRTA Portal — Enterprise IP Firewall Middleware (Unified Blocklist)
 * ====================================================================
 * Blocks requests from banned IPs using the unified blockManager RAM cache.
 * Eliminates the previous dual-blocklist gap (was 60s lag; now instant via
 * blockManager's 30-second sync cycle).
 *
 * Firewall rule source of truth: blockManager.js → Security DB (30s sync)
 * This file no longer queries Supabase independently — uses isIpBlocked() for
 * sub-millisecond (~0.01ms) lookups from the shared RAM cache.
 */

import { isIpBlocked, extractRealClientIp, syncBlocklistFromDatabase } from './blockManager.js';

const firewallStats = {
  delegatedPassThroughCount: 0,
  fallbackEvaluatedCount: 0,
  fallbackBlockedCount: 0
};

function escapeHtml(str) {
  if (typeof str !== 'string') return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// HTML block page shown to blocked IPs
function buildBlockPage(ip) {
  const safeIp = escapeHtml(ip);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Access Blocked — HRTA Portal</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    background: #020205;
    color: #e2e8f0;
    font-family: 'Segoe UI', system-ui, sans-serif;
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-direction: column;
    gap: 24px;
    text-align: center;
    padding: 24px;
  }
  .shield {
    font-size: 80px;
    filter: drop-shadow(0 0 30px rgba(239,68,68,0.5));
    animation: pulse 2s infinite;
  }
  @keyframes pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.6; }
  }
  h1 {
    font-size: 28px;
    font-weight: 900;
    color: #ef4444;
    text-transform: uppercase;
    letter-spacing: 3px;
  }
  .box {
    background: rgba(239,68,68,0.05);
    border: 1px solid rgba(239,68,68,0.2);
    border-radius: 16px;
    padding: 32px 40px;
    max-width: 500px;
    width: 100%;
  }
  p { color: #94a3b8; font-size: 14px; line-height: 1.6; }
  .ip-badge {
    background: rgba(239,68,68,0.1);
    border: 1px solid rgba(239,68,68,0.3);
    border-radius: 8px;
    padding: 10px 20px;
    font-family: monospace;
    font-size: 16px;
    color: #fca5a5;
    font-weight: bold;
    margin: 16px 0;
    word-break: break-all;
  }
  .reason {
    font-size: 11px;
    color: #64748b;
    margin-top: 20px;
    text-transform: uppercase;
    letter-spacing: 2px;
  }
  .logo {
    font-size: 11px;
    color: #334155;
    margin-top: 8px;
    letter-spacing: 4px;
    text-transform: uppercase;
    font-weight: 700;
  }
</style>
</head>
<body>
  <div class="shield">🛡️</div>
  <h1>Access Blocked</h1>
  <div class="box">
    <p>Your IP address has been blocked from accessing the <strong>HRTA Portal</strong>. This restriction was applied by a system administrator.</p>
    <div class="ip-badge">Your IP: ${safeIp}</div>
    <p>If you believe this is an error, please contact the administrator to request access restoration.</p>
    <p class="reason">Error Code: HRTA-FW-403 — IP Blacklisted</p>
  </div>
  <p class="logo">HRTA PORTAL · SECURITY FIREWALL</p>
</body>
</html>`;
}

/**
 * Express middleware — defensive fallback & break-glass gate backed by blockManager RAM cache.
 * Authoritative IP blocking is enforced upstream by `hrtaShieldBlockMiddleware` (which sets
 * `req._hrtaBlockChecked = true`). When upstream enforcement already ran, this middleware
 * passes through without claiming a second independent check.
 * Bypass paths: /api/admin/firewall/* (loopback or HRTA_ADMIN_BREAKGLASS_IPS only).
 */
export async function firewallMiddleware(req, res, next) {
  if (req.method === 'OPTIONS') {
    return next();
  }

  if (req._hrtaBlockChecked && req.realIp) {
    firewallStats.delegatedPassThroughCount += 1;
    req._firewallRole = 'delegated_to_hrtaShieldBlockMiddleware';
    return next();
  }

  firewallStats.fallbackEvaluatedCount += 1;
  req._firewallRole = 'fallback_enforcement';
  const ip = req.realIp || extractRealClientIp(req) || 'unknown';
  const rawSocketIp = String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '').trim();

  // Prevent admin lockout on /api/admin/firewall/* ONLY for verified loopback TCP peer
  // or explicit break-glass IPs (never via spoofed cf-connecting-ip: 127.0.0.1).
  if (req.path && req.path.startsWith('/api/admin/firewall/')) {
    const breakGlassIps = new Set(
      String(process.env.HRTA_ADMIN_BREAKGLASS_IPS || '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
    );
    const isGenuineLoopback = rawSocketIp === '127.0.0.1' || rawSocketIp === '::1';
    if (isGenuineLoopback || breakGlassIps.has(ip)) {
      req.realIp = ip;
      return next();
    }
  }

  // Unified RAM cache lookup via blockManager (instant, 0.01ms)
  const blockStatus = isIpBlocked(ip);

  if (blockStatus.isBlocked) {
    firewallStats.fallbackBlockedCount += 1;
    res.status(403).send(buildBlockPage(ip));
    return;
  }

  // Attach real IP to request for downstream logging
  req.realIp = ip;
  next();
}

export function getFirewallStats() {
  return {
    authoritativeLayer: 'hrtaShieldBlockMiddleware',
    ...firewallStats
  };
}

/**
 * Triggers immediate RAM cache refresh from Dedicated Security DB.
 */
export async function invalidateFirewallCache() {
  return await syncBlocklistFromDatabase();
}
