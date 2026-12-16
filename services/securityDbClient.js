/**
 * HRTA Shield — Dedicated Security Database Client Module
 * =======================================================
 * Manages connections to the isolated HRTA Shield Security Database (`security` schema).
 * Interacts exclusively via service_role to ensure zero REST exposure to public clients.
 */

import { createClient } from '@supabase/supabase-js';
import { scoreThreatEvent, hashIpAddress } from './threatScorer.js';

let securityClientInstance = null;
let isIsolatedDatabase = false;
let securityDbBackoffUntil = 0;
let lastBackoffLogAt = 0;
const SECURITY_DB_BACKOFF_MS = 5 * 60 * 1000;

function isValidHttpUrl(raw) {
  if (!raw || /your_|placeholder|YOUR_DOMAIN_HERE/i.test(raw)) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function isSecurityDbInBackoff() {
  return Date.now() < securityDbBackoffUntil;
}

function recordSecurityDbNetworkFailure(context, err) {
  const msg = String(err?.message || err || '');
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network/i.test(msg)) {
    securityDbBackoffUntil = Date.now() + SECURITY_DB_BACKOFF_MS;
    if (Date.now() - lastBackoffLogAt > SECURITY_DB_BACKOFF_MS - 1000) {
      lastBackoffLogAt = Date.now();
      console.warn(`[HRTA Shield DB] ${context} unreachable (${msg}); using local rules and backing off for 5m.`);
    }
    return true;
  }
  return false;
}

/**
 * Initializes and retrieves the dedicated HRTA Shield Security Database client.
 */
export function getSecurityDbClient() {
  if (securityClientInstance) {
    return { client: securityClientInstance, isIsolated: isIsolatedDatabase };
  }

  const url = (
    process.env.SECURITY_SUPABASE_URL ||
    process.env.SUPABASE_SHIELD_URL ||
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_SHIELD_URL ||
    process.env.VITE_SUPABASE_URL ||
    ''
  ).trim();

  const serviceKey = (
    process.env.SUPABASE_SHIELD_SERVICE_ROLE_KEY ||
    process.env.SECURITY_SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();

  if (!isValidHttpUrl(url) || !serviceKey) {
    return { client: null, isIsolated: false };
  }

  const shieldUrl = (
    process.env.SECURITY_SUPABASE_URL ||
    process.env.SUPABASE_SHIELD_URL ||
    process.env.VITE_SUPABASE_SHIELD_URL ||
    ''
  ).trim();
  const mainUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();

  isIsolatedDatabase = Boolean(shieldUrl && shieldUrl !== mainUrl);

  try {
    securityClientInstance = createClient(url, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
      db: {
        schema: 'security'
      }
    });

    console.log(`[HRTA Shield DB] Initialized (${isIsolatedDatabase ? 'DEDICATED SECURITY DB ISOLATED' : 'PRIMARY DB SECURITY SCHEMA'})`);
  } catch (err) {
    console.error('[HRTA Shield DB] Initialization Error:', err.message);
  }

  return { client: securityClientInstance, isIsolated: isIsolatedDatabase };
}

/**
 * Fetches active blocklist entries directly from security.firewall_rules
 */
export async function fetchSecurityBlocklist() {
  if (isSecurityDbInBackoff()) return [];
  const { client } = getSecurityDbClient();
  if (!client) return [];

  try {
    const { data, error } = await client
      .schema('security')
      .from('firewall_rules')
      .select('ip_address, ip_hash, country_code, asn, is_blocked, reason, expires_at')
      .eq('is_blocked', true);

    if (error) {
      if (!recordSecurityDbNetworkFailure('security.firewall_rules', error)) {
        console.warn('[HRTA Shield DB] Failed to query security.firewall_rules:', error.message);
      }
      return [];
    }

    securityDbBackoffUntil = 0;
    return data || [];
  } catch (err) {
    if (!recordSecurityDbNetworkFailure('security.firewall_rules', err)) {
      console.warn('[HRTA Shield DB] Failed to fetch blocklist:', err.message);
    }
    return [];
  }
}

/**
 * Fetches dynamic WAF rules from security.waf_rules
 */
export async function fetchSecurityRules() {
  if (isSecurityDbInBackoff()) return [];
  const { client } = getSecurityDbClient();
  if (!client) return [];

  try {
    const { data, error } = await client
      .schema('security')
      .from('waf_rules')
      .select('*')
      .eq('is_enabled', true);

    if (error) {
      if (!recordSecurityDbNetworkFailure('security.waf_rules', error)) {
        console.warn('[HRTA Shield DB] Failed to query security.waf_rules:', error.message);
      }
      return [];
    }

    securityDbBackoffUntil = 0;
    if (Array.isArray(data)) {
      return data;
    }
  } catch (err) {
    if (!recordSecurityDbNetworkFailure('security.waf_rules', err)) {
      console.warn('[HRTA Shield DB] Failed to fetch security rules:', err.message);
    }
  }
  return [];
}

/**
 * Persists an IP block entry to security.firewall_rules
 */
export async function insertSecurityBlock(ip, reason = 'Automated WAF Block', durationMinutes = 1440) {
  const { client } = getSecurityDbClient();
  if (!client) return false;

  const normalizedIp = ip.replace(/^::ffff:/, '').trim();
  const ipHash = hashIpAddress(normalizedIp);
  const expiresAt = new Date(Date.now() + durationMinutes * 60 * 1000).toISOString();

  try {
    const { error } = await client
      .schema('security')
      .from('firewall_rules')
      .upsert({
        ip_address: normalizedIp,
        ip_hash: ipHash,
        is_blocked: true,
        reason: reason,
        expires_at: expiresAt,
        created_at: new Date().toISOString()
      }, { onConflict: 'ip_address' });

    if (error) {
      console.error('[HRTA Shield DB] Failed to persist block in security.firewall_rules:', error.message);
      return false;
    }

    return true;
  } catch (err) {
    console.error('[HRTA Shield DB] Failed to insert block:', err.message);
    return false;
  }
}

/**
 * Removes an IP block entry from security.firewall_rules
 */
export async function removeSecurityBlock(ip) {
  const { client } = getSecurityDbClient();
  if (!client) return false;

  const normalizedIp = ip.replace(/^::ffff:/, '').trim();

  try {
    const { error } = await client.schema('security').from('firewall_rules').delete().eq('ip_address', normalizedIp);
    if (error) {
      console.error('[HRTA Shield DB] Failed to delete block from security.firewall_rules:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[HRTA Shield DB] Failed to remove block:', err.message);
    return false;
  }
}

/**
 * Flushes a batch of security threat events to security.intrusion_alerts with threat scoring
 */
export async function flushSecurityEventBatch(events) {
  if (!events || events.length === 0) return true;

  const { client } = getSecurityDbClient();
  if (!client) return false;

  try {
    const scoredEvents = events.map(evt => scoreThreatEvent(evt));

    const { error } = await client
      .schema('security')
      .from('intrusion_alerts')
      .insert(scoredEvents);

    if (error) {
      console.error('[HRTA Shield DB] Failed to insert events into security.intrusion_alerts:', error.message);
      return false;
    }

    return true;
  } catch (err) {
    console.error('[HRTA Shield DB] Failed to flush event batch:', err.message);
    return false;
  }
}

/**
 * Verifies cryptographic chain integrity on security.intrusion_alerts.
 * Fails closed when the security database is unavailable or verification RPC errors.
 */
export async function verifyLogChainIntegrity() {
  const { client } = getSecurityDbClient();
  if (!client) {
    return {
      is_valid: false,
      verified: false,
      total_records: 0,
      error: 'Security database client is not configured'
    };
  }

  try {
    const { data, error } = await client
      .schema('security')
      .rpc('verify_log_chain_integrity');

    if (error) {
      console.error('[HRTA Shield DB] Log chain integrity RPC failed:', error.message);
      return {
        is_valid: false,
        verified: false,
        total_records: 0,
        error: error.message
      };
    }

    if (Array.isArray(data) && data.length > 0) {
      const result = data[0];
      const valid = result.is_valid === true;
      if (!valid) {
        console.error(`[HRTA Shield Security Alert] CRITICAL: Log chain tampered! Corrupted ID: ${result.corrupted_record_id}`);
      }
      return { ...result, is_valid: valid, verified: true };
    }

    return {
      is_valid: false,
      verified: false,
      total_records: 0,
      error: 'Integrity verification RPC returned no records'
    };
  } catch (err) {
    console.error('[HRTA Shield DB] Integrity check failed:', err.message);
    return {
      is_valid: false,
      verified: false,
      total_records: 0,
      error: err.message
    };
  }
}
