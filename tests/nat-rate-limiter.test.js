/**
 * Automated Unit Tests — Exam-Hall NAT-Aware Rate Limiting
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractCandidateIdentityKey,
  buildIdentityWeightedRateLimitKey,
  NatAwareDualBucketLimiter
} from '../services/natAwareRateLimit.js';

test('200 candidates behind a single school NAT IP can all authenticate without tripping IP limit', () => {
  const limiter = new NatAwareDualBucketLimiter({
    windowMs: 60_000,
    identityMax: 15,
    ipMax: 600,
    anonymousIpMax: 90
  });
  const schoolNatIp = '203.0.113.42';
  const now = 1_750_000_000_000;

  for (let i = 1; i <= 200; i++) {
    const idKey = extractCandidateIdentityKey({ body: { applicationId: `APP-2026-${String(i).padStart(4, '0')}` } });
    assert.ok(idKey && idKey.startsWith('app:'));
    const res = limiter.check({ ip: schoolNatIp, identityKey: idKey, nowMs: now });
    assert.equal(res.allowed, true, `Candidate ${i} should not be blocked on shared school NAT`);
  }
});

test('brute-forcing a single Application ID is tightly blocked without blocking other students on same NAT', () => {
  const limiter = new NatAwareDualBucketLimiter({
    windowMs: 60_000,
    identityMax: 5,
    ipMax: 600
  });
  const schoolNatIp = '203.0.113.42';
  const now = 1_750_000_000_000;

  const targetKey = extractCandidateIdentityKey({ body: { applicationId: 'APP-TARGET-001' } });
  const innocentKey = extractCandidateIdentityKey({ body: { applicationId: 'APP-INNOCENT-002' } });

  for (let i = 0; i < 5; i++) {
    assert.equal(limiter.check({ ip: schoolNatIp, identityKey: targetKey, nowMs: now }).allowed, true);
  }
  const blocked = limiter.check({ ip: schoolNatIp, identityKey: targetKey, nowMs: now });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.limitedBy, 'identity');

  // Innocent student behind the same NAT IP is completely unaffected
  const innocentRes = limiter.check({ ip: schoolNatIp, identityKey: innocentKey, nowMs: now });
  assert.equal(innocentRes.allowed, true);
});

test('buildIdentityWeightedRateLimitKey falls back to IP only when no identity exists', () => {
  const keyWithApp = buildIdentityWeightedRateLimitKey(
    { body: { applicationId: 'APP-99' } },
    () => '198.51.100.7',
    'auth'
  );
  assert.ok(keyWithApp.startsWith('auth:app:'));

  const keyAnon = buildIdentityWeightedRateLimitKey(
    { body: {} },
    () => '198.51.100.7',
    'auth'
  );
  assert.equal(keyAnon, 'auth:ip:198.51.100.7');
});
