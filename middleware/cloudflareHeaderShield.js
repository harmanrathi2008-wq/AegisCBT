/**
 * HRTA Portal — Cloudflare Header Presence Shield (Defense-in-Depth Layer 2)
 *
 * Purpose:
 *   Validates that ALL inbound requests carry the mandatory Cloudflare-injected
 *   headers `cf-connecting-ip` and `cf-ray`. These headers are ONLY present when
 *   a request genuinely passes through Cloudflare's proxy network. Their absence
 *   indicates a direct-to-origin attack (multi-tenant CF bypass, IP enumeration,
 *   Render subdomain probe, etc.) that slipped past Layer 1 (secret token check).
 *
 * Attack vector mitigated:
 *   Cloudflare-to-Cloudflare multi-tenant routing bypass — an attacker uses their
 *   own Cloudflare account to proxy traffic to our backend custom domain, injecting
 *   a valid x-render-secret value. The cf-ray header is account-scoped and its
 *   presence alone is insufficient; however, pairing the cf-connecting-ip + cf-ray
 *   presence check with the secret token value check creates a two-factor gate
 *   that effectively eliminates this attack class.
 *
 * Exempt paths (same as cloudflareTokenValidation.js):
 *   - OPTIONS (CORS preflight — browser-generated, no CF headers expected)
 *   - /api/health, /api/wakeup, /api/keepalive, /internal/system/ping
 *     (keep-alive pings from UptimeRobot / Cron-Job.org bypass CF)
 *
 * Development / test bypass:
 *   Bypassed ONLY when NODE_ENV === 'development' or NODE_ENV === 'test'.
 *   Unset NODE_ENV and spoofable Host: localhost headers never trigger bypass.
 *
 * Position in pipeline: immediately after verifyCloudflareSecret (Layer 1).
 */

// Paths that are allowed to bypass the CF header requirement
// These are endpoints hit directly by monitoring services (UptimeRobot, cron)
// that do NOT route through Cloudflare but must always respond with 200.
import crypto from 'crypto';
import net from 'net';
import { normalizeCanonicalUrlPath, sanitizeForLog } from '../services/securityUtils.js';

const EXEMPT_PING_PATHS = [
  '/api/health',
  '/health',
  '/api/wakeup',
  '/wakeup',
  '/api/student/wakeup',
  '/api/keepalive',
  '/internal/system/ping',
  '/.well-known/security.txt',
  '/robots.txt',
  '/favicon.ico'
];

// Official Cloudflare IPv4 CIDR Ranges
const CLOUDFLARE_IPV4_BLOCKS = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22'
];

function ipToLong(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return 0;
  return ((+parts[0] << 24) | (+parts[1] << 16) | (+parts[2] << 8) | +parts[3]) >>> 0;
}

export function isCloudflareIpv4(ip) {
  if (!ip || typeof ip !== 'string') return false;
  const cleanIp = ip.startsWith('::ffff:') ? ip.replace('::ffff:', '') : ip;
  if (!net.isIPv4(cleanIp)) return false;
  const targetLong = ipToLong(cleanIp);
  for (const cidr of CLOUDFLARE_IPV4_BLOCKS) {
    const [range, bitsStr] = cidr.split('/');
    const bits = Number(bitsStr);
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) continue;
    const mask = bits === 0 ? 0 : (~((1 << (32 - bits)) - 1) >>> 0);
    if ((targetLong & mask) === (ipToLong(range) & mask)) return true;
  }
  return false;
}

export function isCloudflareIpv6(ip) {
  if (!ip || typeof ip !== 'string' || !net.isIPv6(ip)) return false;
  const lower = ip.toLowerCase();
  return (
    lower.startsWith('2400:cb00:') ||
    lower.startsWith('2606:4700:') ||
    lower.startsWith('2803:f800:') ||
    lower.startsWith('2405:b500:') ||
    lower.startsWith('2405:8100:') ||
    /^2a06:98c[0-7]:/.test(lower) ||
    lower.startsWith('2c0f:f248:')
  );
}

export function isCloudflareIp(ip) {
  return isCloudflareIpv4(ip) || isCloudflareIpv6(ip);
}

/**
 * cloudflareHeaderShield
 *
 * Express middleware that enforces the presence of both `cf-connecting-ip`
 * and `cf-ray` headers AND a valid edge secret (`CLOUDFLARE_SECRET_TOKEN`) in
 * production. Never trusts arbitrary ingress IPs, multi-tenant Cloudflare peers
 * without the shared secret, or spoofable Host headers in production.
 */
export function cloudflareHeaderShield(req, res, next) {
  // 1. CORS preflights never carry proxy headers
  if (req.method === 'OPTIONS') {
    return next();
  }

  // 2. Monitoring and health routes bypass
  const path = normalizeCanonicalUrlPath(req.originalUrl || req.path || '/');
  if (EXEMPT_PING_PATHS.includes(path)) {
    return next();
  }

  // 3. Explicit development / test environment bypass only (unset NODE_ENV fails closed)
  const isDevOrTest = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
  const peerIp = req.socket?.remoteAddress || '';
  if (isDevOrTest) {
    return next();
  }

  // 4. Production check: verify cf-connecting-ip and cf-ray presence
  const cfConnectingIp = req.headers['cf-connecting-ip'];
  const cfRay = req.headers['cf-ray'];

  if (!cfConnectingIp || !cfRay) {
    return res.status(403).json({
      error: 'Direct origin access forbidden: Mandatory Cloudflare edge headers missing.'
    });
  }

  const normalizedCfIp = String(cfConnectingIp).trim().replace(/^\[|\]$/g, '');
  const normalizedCfRay = String(cfRay).trim();
  if (normalizedCfIp.includes(',') || !net.isIP(normalizedCfIp) || normalizedCfRay.length > 128 || /[\r\n]/.test(normalizedCfRay)) {
    return res.status(403).json({
      error: 'Direct origin access forbidden: Cloudflare edge headers are invalid.'
    });
  }

  // 5. Anti-Spoofing Check: Verify Edge Secret Token or genuine Cloudflare Peer Origin
  const expectedSecret = (
    process.env.CLOUDFLARE_SECRET_TOKEN ||
    process.env.CLOUDFLARE_SECRET ||
    process.env.RENDER_SECRET_TOKEN ||
    ''
  ).trim();

  const incomingSecret = (
    req.headers['x-render-secret'] ||
    req.headers['x-hrta-edge-secret'] ||
    req.headers['x-cloudflare-secret'] ||
    ''
  ).trim();

  let hasValidSecret = false;
  if (expectedSecret && incomingSecret) {
    try {
      const a = Buffer.from(incomingSecret, 'utf8');
      const b = Buffer.from(expectedSecret, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        hasValidSecret = true;
      }
    } catch (err) {
      console.warn('[CloudflareShield] Secret comparison error:', err?.message || 'error');
    }
  }

  if (hasValidSecret) {
    // This shared secret is the trusted-proxy proof. blockManager will only trust
    // CF-Connecting-IP after verifyCloudflareSecret marks req.cfEdgeVerified.
    return next();
  }

  console.warn(`[CloudflareShield] Spoofed Cloudflare headers or direct-to-origin attempt blocked from ${sanitizeForLog(peerIp, 64)} targeting ${sanitizeForLog(path, 200)}`);
  return res.status(403).json({
    error: 'Direct origin access forbidden: Connecting client failed Cloudflare Edge verification.'
  });
}
