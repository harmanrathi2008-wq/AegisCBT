import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  getIstDateString,
  getIstDayStartIso,
  getIstNextMidnightIso,
  toSqlUtcDatetime,
  formatResetMarker,
  extractResetSinceTimestamp,
  resolveEffectiveAiQuota,
  normalizeGlobalPolicyRow,
  checkAiBurstRateLimit,
  checkAiHourlyRateLimit,
  incrementInFlight,
  decrementInFlight,
  localBurstWindowCache,
  localHourlyWindowCache,
  localInFlightCache
} from '../backend/app/services/ai/aiQuotaService.js';
import {
  parseDurationToMs,
  parseRateLimitCooldownMs
} from '../backend/app/services/ai/aiService.js';
import {
  classifyChatErrorResponse,
  extractSuccessQuotaUpdate,
  formatCountdownHMS
} from '../src/components/HRTAChat/chatStateUtils.js';

test('1. IST calendar-day helpers handle UTC-vs-IST midnight boundary (18:30–23:59 UTC)', () => {
  // 2026-12-15 18:29:59 UTC == 2026-12-15 23:59:59 IST
  const beforeIstMidnight = Date.UTC(2026, 11, 15, 18, 29, 59);
  assert.equal(getIstDateString(beforeIstMidnight), '2026-12-15');
  assert.equal(getIstDayStartIso(beforeIstMidnight), '2026-12-14T18:30:00.000Z');
  assert.equal(getIstNextMidnightIso(beforeIstMidnight), '2026-12-15T18:30:00.000Z');

  // 2026-12-15 18:30:01 UTC == 2026-12-16 00:00:01 IST (already Dec 16 in India)
  const afterIstMidnight = Date.UTC(2026, 11, 15, 18, 30, 1);
  assert.equal(getIstDateString(afterIstMidnight), '2026-12-16');
  assert.equal(getIstDayStartIso(afterIstMidnight), '2026-12-15T18:30:00.000Z');
  assert.equal(getIstNextMidnightIso(afterIstMidnight), '2026-12-16T18:30:00.000Z');

  assert.equal(toSqlUtcDatetime('2026-12-15T18:30:00.000Z'), '2026-12-15 18:30:00');
});

test('2. extractResetSinceTimestamp honors same-IST-day admin reset and rejects stale/cross-day markers', () => {
  const todayIst = '2026-12-16';
  const sameDayResetIso = '2026-12-15T20:15:00.000Z'; // 2026-12-16 01:45 IST
  const prevDayResetIso = '2026-12-15T18:00:00.000Z'; // 2026-12-15 23:30 IST

  // Honors same-IST-day marker
  const extracted = extractResetSinceTimestamp(
    {
      last_reset_date: todayIst,
      lock_reason: formatResetMarker(sameDayResetIso)
    },
    todayIst,
    null
  );
  assert.equal(extracted, sameDayResetIso);

  // Rejects cross-day marker even if present on row or Redis
  const rejectedCrossDay = extractResetSinceTimestamp(
    {
      last_reset_date: todayIst,
      lock_reason: formatResetMarker(prevDayResetIso)
    },
    todayIst,
    prevDayResetIso
  );
  assert.equal(rejectedCrossDay, null);

  // Rejects marker when dbQuota last_reset_date is from an earlier IST day
  const rejectedYesterdayRow = extractResetSinceTimestamp(
    {
      last_reset_date: '2026-12-15',
      lock_reason: formatResetMarker(sameDayResetIso)
    },
    todayIst,
    null
  );
  assert.equal(rejectedYesterdayRow, null);
});

test('3. resolveEffectiveAiQuota enforces student overrides, highest-tier batch policies, hourly/minute caps, and strict denials', () => {
  const globalPolicy = normalizeGlobalPolicyRow({
    ai_chat_enabled: true,
    ai_daily_limit: 30,
    ai_hourly_limit: 12,
    ai_minute_limit: 3
  });

  // Unenrolled requested batch => strict denial
  const unenrolled = resolveEffectiveAiQuota({
    enrolledBatchIds: ['b1'],
    requestedBatchId: 'b2',
    globalPolicy
  });
  assert.equal(unenrolled.allowed, false);
  assert.equal(unenrolled.noBatchAccess, true);
  assert.equal(unenrolled.source, 'NO_BATCH_ACCESS');

  // Highest-tier batch wins when student is enrolled in multiple batches
  const multiBatch = resolveEffectiveAiQuota({
    enrolledBatchIds: ['b-norm', 'b-ultra'],
    batchMetaById: {
      'b-norm': { id: 'b-norm', batch_type: 'NORMAL' },
      'b-ultra': { id: 'b-ultra', batch_type: 'ULTRA_ADVANCED' }
    },
    batchPolicies: [
      { batch_id: 'b-norm', ai_chat_enabled: true, ai_daily_limit: 20, ai_hourly_limit: 8, ai_minute_limit: 2 },
      { batch_id: 'b-ultra', ai_chat_enabled: true, ai_daily_limit: 80, ai_hourly_limit: 25, ai_minute_limit: 5 }
    ],
    globalPolicy
  });
  assert.equal(multiBatch.allowed, true);
  assert.equal(multiBatch.limit, 80);
  assert.equal(multiBatch.hourlyLimit, 25);
  assert.equal(multiBatch.minuteLimit, 5);
  assert.equal(multiBatch.source, 'BATCH_POLICY');

  // Student override disabled beats batch policy
  const studentDisabled = resolveEffectiveAiQuota({
    studentPolicyRow: { ai_chat_enabled: false, ai_daily_limit: 50 },
    enrolledBatchIds: ['b-ultra'],
    batchPolicies: [{ batch_id: 'b-ultra', ai_chat_enabled: true, ai_daily_limit: 80 }],
    globalPolicy
  });
  assert.equal(studentDisabled.allowed, false);
  assert.equal(studentDisabled.source, 'STUDENT_OVERRIDE_DISABLED');

  // Explicit 0 daily quota override disables access strictly
  const zeroOverride = resolveEffectiveAiQuota({
    studentQuotaRow: { daily_quota: 0 },
    enrolledBatchIds: ['b-ultra'],
    globalPolicy
  });
  assert.equal(zeroOverride.allowed, false);
  assert.equal(zeroOverride.source, 'STUDENT_OVERRIDE_ZERO');

  // Student custom limit clamps hourlyLimit/minuteLimit to <= daily limit
  const smallOverride = resolveEffectiveAiQuota({
    studentQuotaRow: { daily_quota: 2 },
    enrolledBatchIds: ['b-ultra'],
    globalPolicy
  });
  assert.equal(smallOverride.allowed, true);
  assert.equal(smallOverride.limit, 2);
  assert.equal(smallOverride.hourlyLimit, 2);
  assert.equal(smallOverride.minuteLimit, 2);
  assert.equal(smallOverride.source, 'STUDENT_OVERRIDE');
});

test('4. Burst and hourly limiters never fail open when Redis is unavailable and reject once exceeded', async () => {
  const key = `test-student-${Date.now()}-${Math.random()}`;
  localBurstWindowCache.delete(key);
  localHourlyWindowCache.delete(key);
  localInFlightCache.delete(key);

  // Minute burst limit of 2: first 2 allowed, 3rd rejected
  const b1 = await checkAiBurstRateLimit(key, 2);
  const b2 = await checkAiBurstRateLimit(key, 2);
  const b3 = await checkAiBurstRateLimit(key, 2);
  assert.equal(b1.allowed, true);
  assert.equal(b2.allowed, true);
  assert.equal(b3.allowed, false);
  assert.ok(b3.retryAfter >= 1 && b3.retryAfter <= 60);

  // Hourly limit of 3: first 3 allowed, 4th rejected
  const h1 = await checkAiHourlyRateLimit(key, 3);
  const h2 = await checkAiHourlyRateLimit(key, 3);
  const h3 = await checkAiHourlyRateLimit(key, 3);
  const h4 = await checkAiHourlyRateLimit(key, 3);
  assert.equal(h1.allowed, true);
  assert.equal(h2.allowed, true);
  assert.equal(h3.allowed, true);
  assert.equal(h4.allowed, false);
  assert.ok(h4.retryAfter >= 60);

  // In-flight slot reservation increments & cleanly decrements back to 0
  const s1 = await incrementInFlight(key);
  const s2 = await incrementInFlight(key);
  assert.equal(s1, 1);
  assert.equal(s2, 2);
  await decrementInFlight(key);
  assert.equal(localInFlightCache.get(key), 1);
  await decrementInFlight(key);
  assert.equal(localInFlightCache.get(key), undefined);
});

test('5. Groq 429 cooldown parser reads Headers (.get & plain objects), multi-minute durations, and daily TPD exhaustion', () => {
  assert.equal(parseDurationToMs('14m22.5s'), 862_500);
  assert.equal(parseDurationToMs('2h30m'), 9_000_000);
  assert.equal(parseDurationToMs('1h2m3s'), 3_723_000);
  assert.equal(parseDurationToMs('500ms'), 500);
  assert.equal(parseDurationToMs('45'), 45_000);

  // Fetch Headers instance (missed by naive err.headers['retry-after'])
  const fetchHeaders = new Headers({
    'Retry-After': '180',
    'x-ratelimit-reset-requests': '4m10s'
  });
  const fromHeaders = parseRateLimitCooldownMs({
    status: 429,
    headers: fetchHeaders,
    message: 'Rate limit reached'
  });
  assert.equal(fromHeaders, 250_000); // preserves 4m10s (not clamped to 60s!)

  // Message-embedded reset duration
  const fromMessage = parseRateLimitCooldownMs({
    status: 429,
    headers: { 'x-ratelimit-reset-tokens': '2m0s' },
    message: 'Rate limit reached for model. Please try again in 14m22.5s.'
  });
  assert.equal(fromMessage, 862_500);

  // Daily TPD / RPD exhaustion holds cooldown until UTC midnight (>= 1h)
  const fixedNow = Date.UTC(2026, 11, 16, 10, 0, 0);
  const dailyTpd = parseRateLimitCooldownMs(
    {
      status: 429,
      message: 'Limit of tokens per day (TPD) exceeded for this model.'
    },
    fixedNow
  );
  assert.ok(dailyTpd >= 13 * 60 * 60 * 1000 && dailyTpd <= 24 * 60 * 60 * 1000);
});

test('6. Frontend chatStateUtils preserves hourly waits, separates burst from daily lockout, and formats HH:MM:SS cleanly', () => {
  assert.equal(formatCountdownHMS(95_000), '00:01:35');
  assert.equal(formatCountdownHMS(3_665_000), '01:01:05');

  // Hourly 429 (1800s) is NEVER clamped to 120s and NEVER triggers daily lockout
  const hourlyResp = classifyChatErrorResponse(
    429,
    {
      burstLimited: true,
      hourlyLimited: true,
      isLocked: false,
      retryAfterSeconds: 1800,
      limit: 30,
      used: 15,
      remaining: 15
    },
    { limit: 30, used: 14, remaining: 16 }
  );
  assert.equal(hourlyResp.type, 'burst_cooldown');
  assert.equal(hourlyResp.retryAfterSeconds, 1800);
  assert.equal(hourlyResp.quotaPatch.isLocked, false);

  // Genuine daily lockout preserves lockUntil and marks remaining = 0
  const lockUntil = '2026-12-16T18:30:00.000Z';
  const dailyLockResp = classifyChatErrorResponse(429, {
    quotaExceeded: true,
    isLocked: true,
    lockUntil,
    remainingCooldownSeconds: 18000,
    limit: 30,
    used: 30
  });
  assert.equal(dailyLockResp.type, 'quota_lockout');
  assert.equal(dailyLockResp.lockout.lockUntil, lockUntil);
  assert.equal(dailyLockResp.quotaPatch.isLocked, true);
  assert.equal(dailyLockResp.quotaPatch.remaining, 0);

  // Success update on final allowed question triggers lockout cleanly
  const finalSuccess = extractSuccessQuotaUpdate({
    limit: 10,
    used: 10,
    remaining: 0,
    isLocked: true,
    lockUntil
  });
  assert.equal(finalSuccess.quota.isLocked, true);
  assert.equal(finalSuccess.lockout.lockUntil, lockUntil);
});

test('7. Regression guards: no 5-hour same-day quota auto-reset, case-insensitive Turso ownership, and Redis-backed model cooldowns', () => {
  const routesSrc = fs.readFileSync(path.resolve('backend/app/routes/aiRoutes.js'), 'utf8');
  const tursoSrc = fs.readFileSync(path.resolve('backend/app/services/ai/tursoService.js'), 'utf8');
  const aiSvcSrc = fs.readFileSync(path.resolve('backend/app/services/ai/aiService.js'), 'utf8');

  // Ensure checkAndReserveQuota uses IST calendar day and never sets a 5-hour sliding lock window
  assert.match(routesSrc, /const todayDateStr = getIstDateString\(\);/);
  assert.match(routesSrc, /const lockUntil = existingValidLockUntil \|\| getIstNextMidnightIso\(now\);/);
  assert.doesNotMatch(routesSrc, /5 \* 60 \* 60 \* 1000/);

  // Ensure Turso queries normalize student_id case and use UTC datetime boundary
  assert.match(tursoSrc, /LOWER\(student_id\) IN/);
  assert.match(tursoSrc, /LOWER\(c\.student_id\) IN/);
  assert.match(tursoSrc, /toSqlUtcDatetime\(effectiveSinceIso\)/);

  // Ensure AIService syncs and persists model cooldowns across Redis
  assert.match(aiSvcSrc, /_syncModelCooldownFromStore/);
  assert.match(aiSvcSrc, /_persistModelCooldown/);
});
