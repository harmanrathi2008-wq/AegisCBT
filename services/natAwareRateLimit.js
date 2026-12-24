/**
 * AegisCBT — Exam-Hall NAT-Aware Rate Limiting Helper
 * Real schools and coaching institutes routinely put 100–500 candidates behind a single
 * campus NAT IP. Pure IP-based rate limits lock out legitimate exam halls at exam start
 * and simultaneous auto-submission.
 *
 * Strategy:
 *  - Weight Application ID / authenticated user ID / session key tightly.
 *  - Keep IP ceilings generous enough for a shared exam-hall NAT (configurable via env),
 *    while still bounding unauthenticated volumetric abuse.
 */

import crypto from 'crypto';
import { setBoundedMapEntry } from './distributedStore.js';

function hashIdentifier(raw) {
  return crypto
    .createHash('sha256')
    .update(String(raw || '').trim().toLowerCase())
    .digest('hex')
    .slice(0, 20);
}

/**
 * Extracts a stable candidate/session identity from a request when available.
 * Prefers server-verified JWT user ID, then explicit Application ID / Roll No / Email
 * on login/OTP requests, then session header.
 */
export function extractCandidateIdentityKey(req) {
  if (!req || typeof req !== 'object') return null;

  const authUserId = req.user?.id || req.user?.sub;
  if (authUserId && String(authUserId).trim()) {
    return `uid:${hashIdentifier(authUserId)}`;
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const rawAppId =
    body.applicationId ||
    body.application_id ||
    body.rollNo ||
    body.roll_no ||
    body.identifier ||
    body.email ||
    req.headers?.['x-application-id'] ||
    '';

  if (rawAppId && String(rawAppId).trim()) {
    return `app:${hashIdentifier(rawAppId)}`;
  }

  const sessionId = req.headers?.['x-session-id'] || req.headers?.['x-exam-session-token'];
  if (sessionId && String(sessionId).trim().length >= 8) {
    return `sess:${hashIdentifier(sessionId)}`;
  }

  return null;
}

/**
 * Computes a NAT-safe express-rate-limit key.
 * When an Application ID / session identity is present, key primarily by that identity
 * so 200 students behind one school NAT router each get their own clean quota bucket.
 * Falls back to normalized client IP when no identity is supplied.
 */
export function buildIdentityWeightedRateLimitKey(req, getClientIpFn, prefix = 'rl') {
  const ip = typeof getClientIpFn === 'function' ? getClientIpFn(req) : (req?.realIp || req?.ip || '127.0.0.1');
  const cleanIp = String(ip || '127.0.0.1').replace(/^::ffff:/, '').trim();
  const identityKey = extractCandidateIdentityKey(req);

  if (identityKey) {
    // Verified server-authenticated JWT user IDs cannot be spoofed across IPs
    if (identityKey.startsWith('uid:')) {
      return `${prefix}:${identityKey}`;
    }
    // Unauthenticated app/email identifiers MUST bind to caller IP to prevent remote cross-IP victim lockout DoS
    // while keeping distinct candidate buckets behind a shared campus NAT router
    if (identityKey.startsWith('app:')) {
      return `${prefix}:${identityKey}:${hashIdentifier(cleanIp)}`;
    }
    // Never allow unverified x-session-id / x-exam-session-token headers to escape IP-bound anonymous throttling
  }
  return `${prefix}:ip:${cleanIp}`;
}

/**
 * Evaluates a dual-bucket NAT-safe decision in-memory (pure & deterministic for unit testing
 * and local fallback). Enforces:
 *  - Tight per-identity limit (`identityMax`) when identityKey is present
 *  - Generous shared-NAT IP ceiling (`ipMax`, default >= 15x identityMax)
 */
export class NatAwareDualBucketLimiter {
  constructor({
    windowMs = 60 * 1000,
    identityMax = 15,
    ipMax = 600,
    anonymousIpMax = 90,
    maxEntries = 100_000
  } = {}) {
    this.windowMs = windowMs;
    this.identityMax = identityMax;
    this.ipMax = ipMax;
    this.anonymousIpMax = anonymousIpMax;
    this.maxEntries = maxEntries;
    this.buckets = new Map();
  }

  _consume(key, limit, nowMs) {
    let rec = this.buckets.get(key);
    if (!rec || nowMs >= rec.resetAt) {
      rec = { count: 1, resetAt: nowMs + this.windowMs };
      setBoundedMapEntry(this.buckets, key, rec, this.maxEntries);
      return { allowed: true, count: 1, limit, resetAt: rec.resetAt };
    }
    rec.count += 1;
    return {
      allowed: rec.count <= limit,
      count: rec.count,
      limit,
      resetAt: rec.resetAt
    };
  }

  pruneExpired(nowMs = Date.now()) {
    let removed = 0;
    for (const [key, record] of this.buckets.entries()) {
      if (!record || nowMs >= record.resetAt) {
        this.buckets.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  check({ ip = '127.0.0.1', identityKey = null, nowMs = Date.now() }) {
    if (identityKey) {
      const idRes = this._consume(`id:${identityKey}`, this.identityMax, nowMs);
      if (!idRes.allowed) {
        return {
          allowed: false,
          limitedBy: 'identity',
          count: idRes.count,
          limit: idRes.limit,
          resetAt: idRes.resetAt
        };
      }
      const natIpRes = this._consume(`nat_ip:${ip}`, this.ipMax, nowMs);
      if (!natIpRes.allowed) {
        return {
          allowed: false,
          limitedBy: 'shared_nat_ip',
          count: natIpRes.count,
          limit: natIpRes.limit,
          resetAt: natIpRes.resetAt
        };
      }
      return {
        allowed: true,
        limitedBy: null,
        identityCount: idRes.count,
        ipCount: natIpRes.count
      };
    }

    const anonRes = this._consume(`anon_ip:${ip}`, this.anonymousIpMax, nowMs);
    return {
      allowed: anonRes.allowed,
      limitedBy: anonRes.allowed ? null : 'anonymous_ip',
      count: anonRes.count,
      limit: anonRes.limit,
      resetAt: anonRes.resetAt
    };
  }
}

export default {
  extractCandidateIdentityKey,
  buildIdentityWeightedRateLimitKey,
  NatAwareDualBucketLimiter
};
