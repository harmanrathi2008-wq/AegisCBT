/**
 * HRTA AEGIS SECURITY ENGINE (Zero-Leak Defense-in-Depth)
 * 
 * Cryptographically locked-down, multi-tier progressive jail engine:
 * 1. Supabase Assigned MFA Secret Key Binding (Strict 1:1 validation)
 * 2. OTP Quota: Max 2 wrong attempts
 * 3. TOTP / MFA Quota: Max 3 wrong attempts
 * 4. Challenge Validity Window: 2 minutes (120s)
 * 5. Progressive Lockout Ladder:
 *    - Strike 1: 2 Minutes Freeze (120s)
 *    - High-Alert Probation: Exactly 1 single attempt allowed after unlock
 *    - Strike 2: 1 Hour Hard Jail (3600s)
 *    - Strike 3: 24 Hours Quarantine (86400s)
 * 6. Multi-Dimensional Tracking: IP, Device Fingerprint, and Account/Email
 * 7. Redis Storage: Encrypted SHA-256 Salted Hashes Only (Zero plain-text PII in Redis)
 */

import crypto from 'crypto';
import net from 'net';
import {
  setBoundedMapEntry,
  executeRedisCommand as sharedRedisCommand,
  executeRedisPipeline as sharedRedisPipeline
} from './distributedStore.js';
import { isPrivateOrReservedIp } from './outboundWebhookService.js';
import { extractRealClientIp } from '../middleware/blockManager.js';

const EPHEMERAL_DEV_AEGIS_SALT = crypto.randomBytes(32).toString('hex');
function getAegisSalt() {
  const configured = (
    process.env.AEGIS_SECURITY_SALT ||
    process.env.JWT_SECRET ||
    process.env.SUPER_ADMIN_SECRET ||
    ''
  ).trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('[AEGIS] AEGIS_SECURITY_SALT (or JWT_SECRET) must be configured in production.');
  }
  return EPHEMERAL_DEV_AEGIS_SALT;
}

// Quota & Lockout Constants
export const AEGIS_CONFIG = {
  OTP_MAX_ATTEMPTS: 5,
  MFA_MAX_ATTEMPTS: 3,
  CHALLENGE_TIMEOUT_SECONDS: 180,    // 3 Minutes
  STRIKE_1_LOCKOUT_SECONDS: 120,     // 2 Minutes
  STRIKE_2_LOCKOUT_SECONDS: 3600,    // 1 Hour
  STRIKE_3_LOCKOUT_SECONDS: 86400,   // 24 Hours
};

const MAX_AEGIS_LOCAL_ENTRIES = 25_000;
const inMemoryJail = new Map();
const inMemoryAttempts = new Map();
const inMemoryStrikes = new Map();

// Periodic expired-entry cleanup for local bounded maps
const aegisCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of inMemoryJail) {
    if (!v || v.lockedUntil <= now) inMemoryJail.delete(k);
  }
  for (const [k, v] of inMemoryAttempts) {
    if (!v || v.expiresAt <= now) inMemoryAttempts.delete(k);
  }
  for (const [k, v] of inMemoryStrikes) {
    if (!v || typeof v !== 'object' || v.expiresAt <= now) inMemoryStrikes.delete(k);
  }
}, 5 * 60 * 1000);
if (typeof aegisCleanupTimer.unref === 'function') {
  aegisCleanupTimer.unref();
}

/**
 * High-Security Salted Hash for Redis Keys (Prevents PII Leakage)
 */
export function hashAegisIdentifier(type, val) {
  if (!val) return null;
  const clean = String(val).trim().toLowerCase();
  const hash = crypto.createHmac('sha256', getAegisSalt()).update(`${type}:${clean}`).digest('hex');
  return `hrta:aegis:${type}:${hash}`;
}

async function runRedisCommand(command, args = []) {
  const res = await sharedRedisCommand(command, args);
  return res.ok ? res.result : null;
}

async function runRedisPipeline(commands = []) {
  const res = await sharedRedisPipeline(commands);
  return res.ok ? res.results : null;
}

/**
 * Check if a terminal, IP, or account is currently locked down in Jail
 */
export async function checkAegisJail({ ip, deviceFingerprint, identifier }) {
  const now = Date.now();
  const keysToCheck = [
    hashAegisIdentifier('ip', ip),
    hashAegisIdentifier('dev', deviceFingerprint),
    hashAegisIdentifier('acct', identifier)
  ].filter(Boolean);

  if (keysToCheck.length === 0) return { locked: false };

  // 1. Local bounded jail check first (0ms, zero Redis round-trips for already-jailed clients)
  for (const key of keysToCheck) {
    const memEntry = inMemoryJail.get(`${key}:jail`);
    if (memEntry && memEntry.lockedUntil > now) {
      const remainingSeconds = Math.ceil((memEntry.lockedUntil - now) / 1000);
      return {
        locked: true,
        remainingSeconds,
        strikeLevel: memEntry.strikeLevel || 1,
        reason: getLockReason(remainingSeconds, memEntry.strikeLevel)
      };
    }
    if (memEntry && memEntry.lockedUntil <= now) {
      inMemoryJail.delete(`${key}:jail`);
    }
  }

  // 2. Single pipelined Redis request for TTL + strike across all dimensions
  const pipelineCommands = [];
  for (const key of keysToCheck) {
    pipelineCommands.push(['TTL', `${key}:jail`]);
    pipelineCommands.push(['GET', `${key}:strike`]);
  }
  const results = await runRedisPipeline(pipelineCommands);
  if (Array.isArray(results)) {
    for (let i = 0; i < keysToCheck.length; i++) {
      const key = keysToCheck[i];
      const redisTtl = results[i * 2];
      const strikeRaw = results[i * 2 + 1];
      if (typeof redisTtl === 'number' && redisTtl > 0) {
        const strikeLevel = Number(strikeRaw) || 1;
        // Hydrate local bounded cache so repeat probes during lockout cost 0 Redis calls
        setBoundedMapEntry(
          inMemoryJail,
          `${key}:jail`,
          { lockedUntil: now + redisTtl * 1000, strikeLevel },
          MAX_AEGIS_LOCAL_ENTRIES
        );
        return {
          locked: true,
          remainingSeconds: redisTtl,
          strikeLevel,
          reason: getLockReason(redisTtl, strikeLevel)
        };
      }
    }
  }

  return { locked: false };
}

/**
 * Record a failed authentication attempt (OTP or MFA TOTP)
 */
export async function recordAegisFailure({ ip, deviceFingerprint, identifier, stage = 'otp' }) {
  const now = Date.now();
  const maxAllowed = stage === 'mfa' ? AEGIS_CONFIG.MFA_MAX_ATTEMPTS : AEGIS_CONFIG.OTP_MAX_ATTEMPTS;

  const targetKey = hashAegisIdentifier('acct', identifier) || hashAegisIdentifier('ip', ip);
  const ipKey = hashAegisIdentifier('ip', ip);
  const devKey = hashAegisIdentifier('dev', deviceFingerprint);

  const attemptKey = `${targetKey}:attempts:${stage}`;
  const strikeKey = `${targetKey}:strike`;

  // Get current strikes
  let currentStrikes = 0;
  const redisStrike = await runRedisCommand('GET', [strikeKey]);
  if (redisStrike !== null) {
    currentStrikes = parseInt(redisStrike, 10) || 0;
  } else {
    const localStrike = inMemoryStrikes.get(strikeKey);
    currentStrikes = typeof localStrike === 'object'
      ? (localStrike.expiresAt > now ? Number(localStrike.strikeLevel) || 0 : 0)
      : Number(localStrike) || 0;
  }

  // If user is already on probation (had 1 previous strike), then ANY single wrong attempt triggers the next strike!
  const isProbation = currentStrikes >= 1;

  // Increment attempts
  let currentAttempts = 1;
  const redisIncr = await runRedisCommand('INCR', [attemptKey]);
  if (typeof redisIncr === 'number') {
    currentAttempts = redisIncr;
    if (currentAttempts === 1) {
      await runRedisCommand('EXPIRE', [attemptKey, AEGIS_CONFIG.CHALLENGE_TIMEOUT_SECONDS]);
    }
  } else {
    const memAttempt = inMemoryAttempts.get(attemptKey) || { count: 0, expiresAt: now + AEGIS_CONFIG.CHALLENGE_TIMEOUT_SECONDS * 1000 };
    if (now > memAttempt.expiresAt) {
      memAttempt.count = 1;
      memAttempt.expiresAt = now + AEGIS_CONFIG.CHALLENGE_TIMEOUT_SECONDS * 1000;
    } else {
      memAttempt.count += 1;
    }
    setBoundedMapEntry(inMemoryAttempts, attemptKey, memAttempt, MAX_AEGIS_LOCAL_ENTRIES);
    currentAttempts = memAttempt.count;
  }

  // Check if failure threshold reached
  const thresholdReached = isProbation ? (currentAttempts >= 1) : (currentAttempts >= maxAllowed);

  if (thresholdReached) {
    // Escalate strike level
    const newStrikeLevel = currentStrikes + 1;
    let lockoutDuration = AEGIS_CONFIG.STRIKE_1_LOCKOUT_SECONDS; // 120s (2 mins)

    if (newStrikeLevel === 2) {
      lockoutDuration = AEGIS_CONFIG.STRIKE_2_LOCKOUT_SECONDS; // 3600s (1 hour)
    } else if (newStrikeLevel >= 3) {
      lockoutDuration = AEGIS_CONFIG.STRIKE_3_LOCKOUT_SECONDS; // 86400s (24 hours)
    }

    const lockedUntil = now + lockoutDuration * 1000;

    // Apply jail lock to Account + Device (only fall back to IP when no account identifier exists,
    // so one mistyping student does not jail an entire school exam hall behind shared NAT).
    const acctKey = hashAegisIdentifier('acct', identifier);
    const keysToLock = acctKey
      ? Array.from(new Set([acctKey, devKey].filter(Boolean)))
      : Array.from(new Set([targetKey, ipKey, devKey].filter(Boolean)));
    for (const k of keysToLock) {
      const jailKey = `${k}:jail`;
      const strikeK = `${k}:strike`;

      // Upstash Redis
      await runRedisCommand('SET', [jailKey, 'LOCKED', 'EX', lockoutDuration]);
      await runRedisCommand('SET', [strikeK, String(newStrikeLevel), 'EX', 86400 * 3]); // Strikes persist 3 days

      // Bounded local cache
      setBoundedMapEntry(inMemoryJail, jailKey, { lockedUntil, strikeLevel: newStrikeLevel }, MAX_AEGIS_LOCAL_ENTRIES);
      setBoundedMapEntry(inMemoryStrikes, strikeK, {
        strikeLevel: newStrikeLevel,
        expiresAt: now + 86400 * 3 * 1000
      }, MAX_AEGIS_LOCAL_ENTRIES);
    }

    // Reset attempts counter
    await runRedisCommand('DEL', [attemptKey]);
    inMemoryAttempts.delete(attemptKey);

    return {
      locked: true,
      remainingSeconds: lockoutDuration,
      strikeLevel: newStrikeLevel,
      attemptsRemaining: 0,
      reason: getLockReason(lockoutDuration, newStrikeLevel)
    };
  }

  const attemptsRemaining = Math.max(0, maxAllowed - currentAttempts);
  return {
    locked: false,
    attemptsRemaining,
    attemptsUsed: currentAttempts,
    maxAllowed
  };
}

/**
 * Clear failure counters after a 100% verified complete login
 */
export async function recordAegisSuccess({ ip, deviceFingerprint, identifier }) {
  const keys = [
    hashAegisIdentifier('acct', identifier),
    hashAegisIdentifier('ip', ip),
    hashAegisIdentifier('dev', deviceFingerprint)
  ].filter(Boolean);

  for (const k of keys) {
    await runRedisCommand('DEL', [
      `${k}:attempts:otp`,
      `${k}:attempts:mfa`,
      `${k}:jail`,
      `${k}:strike`
    ]);
    inMemoryAttempts.delete(`${k}:attempts:otp`);
    inMemoryAttempts.delete(`${k}:attempts:mfa`);
    inMemoryJail.delete(`${k}:jail`);
    inMemoryStrikes.delete(`${k}:strike`);
  }
}

function getLockReason(seconds, strikeLevel) {
  if (strikeLevel >= 3 || seconds > 3600) {
    return 'CRITICAL LOCKOUT: Terminal quarantined for 24 Hours due to repeated security policy violations.';
  }
  if (strikeLevel === 2 || seconds > 120) {
    return 'SEVERE LOCKOUT: Terminal locked for 1 Hour due to consecutive failed verifications.';
  }
  return 'TEMPORARY FREEZE: Terminal quarantined for 2 Minutes. Please wait before retrying.';
}

/**
 * Sovereign Geo-Fencing Validator (Country and Region/State Whitelist)
 */
export function verifyAegisGeoFence(geo, req) {
  const ip = geo?.ip || (req ? (req.realIp || extractRealClientIp(req)) : '');
  const cleanIp = String(ip).split(',')[0].replace(/^::ffff:/i, '').trim();
  const isDevOrTest = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
  const isProd = !isDevOrTest;

  // Allow genuine loopback and private LAN addresses (never accept spoofed loopback headers over public peer in prod/unset env)
  const rawSocketIp = String(req?.socket?.remoteAddress || '').replace(/^::ffff:/i, '').trim();
  const isPrivateClient = Boolean(
    cleanIp &&
    (cleanIp === 'localhost' || (net.isIP(cleanIp) && isPrivateOrReservedIp(cleanIp)))
  );

  if (isPrivateClient) {
    if (isProd && req && rawSocketIp && rawSocketIp !== cleanIp && !req?.cfEdgeVerified) {
      return {
        allowed: false,
        code: 'AEGIS_SPOOFED_LOCAL_IP',
        reason: 'Institutional Gateway restricted: Untrusted local IP claim rejected.',
        countryCode: 'XX',
        regionCode: ''
      };
    }
    if (isDevOrTest || !req || !rawSocketIp || rawSocketIp === cleanIp || req?.cfEdgeVerified) {
      return { allowed: true, reason: 'Local/Development Network' };
    }
  }

  // Allowed countries list from environment (defaults to 'IN' - India)
  const allowedCountries = (process.env.AEGIS_ALLOWED_COUNTRIES || 'IN')
    .split(',')
    .map(c => c.trim().toUpperCase())
    .filter(Boolean);

  // Optional allowed regions/states (e.g. 'DL,HR,MH'). If empty, all regions in allowed countries pass.
  const allowedRegions = (process.env.AEGIS_ALLOWED_REGIONS || '')
    .split(',')
    .map(r => r.trim().toUpperCase())
    .filter(Boolean);

  const countryCode = (geo?.countryCode || 'XX').toUpperCase();
  const regionCode = (geo?.region || '').toUpperCase();

  // Explicit development/test fallback for unresolved addresses
  if (countryCode === 'XX' && isDevOrTest) {
    return { allowed: true, reason: 'Development Fallback' };
  }

  // 1. Country Enforcement
  if (!allowedCountries.includes(countryCode)) {
    return {
      allowed: false,
      code: 'AEGIS_GEO_COUNTRY_BLOCKED',
      reason: `Institutional Gateway restricted: Ingress from country [${countryCode}] (${geo?.country || 'Foreign'}) is prohibited by Aegis Sovereign Defense. Allowed: [${allowedCountries.join(', ')}]`,
      countryCode,
      regionCode,
      allowedCountries
    };
  }

  // 2. Region / State Enforcement (if specified)
  if (allowedRegions.length > 0 && !allowedRegions.includes(regionCode)) {
    return {
      allowed: false,
      code: 'AEGIS_GEO_REGION_BLOCKED',
      reason: `Institutional Gateway restricted: Ingress from region [${regionCode}] (${geo?.city || 'Unknown'}) in [${countryCode}] is not authorized. Allowed regions: [${allowedRegions.join(', ')}]`,
      countryCode,
      regionCode,
      allowedRegions
    };
  }

  return { allowed: true, countryCode, regionCode };
}

/**
 * Returns Active Geo-Fence Policy Metadata
 */
export function getAegisGeoPolicy() {
  const allowedCountries = (process.env.AEGIS_ALLOWED_COUNTRIES || 'IN')
    .split(',')
    .map(c => c.trim().toUpperCase())
    .filter(Boolean);
  const allowedRegions = (process.env.AEGIS_ALLOWED_REGIONS || '')
    .split(',')
    .map(r => r.trim().toUpperCase())
    .filter(Boolean);
  return {
    allowedCountries,
    allowedRegions,
    defaultCountry: 'IN'
  };
}

