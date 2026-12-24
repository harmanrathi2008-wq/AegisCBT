/**
 * HRTA AEGIS — Layer 5: Predict (AI Base Behavioral & Zero-Day Anomaly Layer)
 * Two-tier predictive security architecture:
 *   Tier 5A (Behavioral Risk Scorer): Combines sliding-window velocity (with real
 *     Redis latency/failure tracking), bounded route-diversity sets, auth-failure-aware
 *     account spraying, and a payload obfuscation heuristic (Shannon entropy + encoding density).
 *   Tier 5B (Async Groq AI Deep Inspection): Inspects suspicious payloads in the
 *     background with strict JSON schema validation, hostile-data prompt isolation,
 *     and safe-regex gating (autonomous WAF activation disabled by default).
 */

import { BoundedTtlCache, distributedIncrWithWindow, isRedisConfigured } from './distributedStore.js';
import { pushSecurityEvent } from './securityEventQueue.js';
import {
  isHighSensitivityTarget,
  computePayloadObfuscationHeuristic,
  validateClassifierVerdict,
  scoreCrossSignalCorrelation,
  shouldTriggerSecondPass,
  reconcileMultiPassVerdicts
} from './aiThreatConsensus.js';

export {
  isHighSensitivityTarget,
  computePayloadObfuscationHeuristic,
  validateClassifierVerdict,
  scoreCrossSignalCorrelation,
  shouldTriggerSecondPass,
  reconcileMultiPassVerdicts
};

const MAX_DEEP_QUEUE = 100;
const MAX_ROUTES_PER_IP = 100;
const MAX_ACCOUNTS_PER_IP = 50;

const deepInspectQueue = [];
let deepWorkerRunning = false;

const ipRouteHistory = new BoundedTtlCache({ maxEntries: 15_000, defaultTtlMs: 120_000 });
const ipAccountTargets = new BoundedTtlCache({ maxEntries: 15_000, defaultTtlMs: 300_000 });
const ipAuthFailures = new BoundedTtlCache({ maxEntries: 15_000, defaultTtlMs: 300_000 });
const aiInspectDedupe = new BoundedTtlCache({ maxEntries: 2000, defaultTtlMs: 5 * 60 * 1000 });

const aiPredictorTelemetry = {
  requestsScored: 0,
  elevatedChallenges: 0,
  highRiskBlocks: 0,
  deepInspectionsRun: 0,
  zeroDaysConfirmed: 0,
  adaptiveRulesInjected: 0,
  queueDropped: 0,
  queueOverflowCount: 0,
  queueOldestAgeMs: 0,
  queueMaxObservedAgeMs: 0,
  queueFailures: 0,
  schemaValidationRejects: 0,
  multiPassEscalations: 0,
  multiPassDisagreements: 0,
  velocityCheckCalls: 0,
  velocityCheckFailures: 0,
  velocityCheckTotalLatencyMs: 0,
  velocityCheckLastLatencyMs: 0,
  velocityCheckMaxLatencyMs: 0,
  lastFailure: null,
  recentPredictions: []
};

let adaptiveRuleRegistrar = null;
let aiClassifierFn = null;
let aiSecondPassVerifierFn = null;

export function registerAiPredictorHooks({
  onAdaptiveSignature = null,
  classifyPayloadFn = null,
  verifySecondPassFn = null
} = {}) {
  adaptiveRuleRegistrar = typeof onAdaptiveSignature === 'function' ? onAdaptiveSignature : null;
  aiClassifierFn = typeof classifyPayloadFn === 'function' ? classifyPayloadFn : null;
  aiSecondPassVerifierFn = typeof verifySecondPassFn === 'function' ? verifySecondPassFn : null;
}

function recordPrediction(entry) {
  aiPredictorTelemetry.recentPredictions.unshift({
    ...entry,
    timestamp: new Date().toISOString()
  });
  if (aiPredictorTelemetry.recentPredictions.length > 40) {
    aiPredictorTelemetry.recentPredictions.length = 40;
  }
}

function addBoundedSetEntry(setObj, value, maxSize) {
  if (!setObj || !value) return;
  if (setObj.has(value)) return;
  if (setObj.size >= maxSize) {
    const oldest = setObj.values().next().value;
    if (oldest !== undefined) setObj.delete(oldest);
  }
  setObj.add(value);
}

/**
 * Records authentication attempt outcomes so account-diversity spray signals
 * correlate with actual failed logins rather than shared-NAT traffic alone.
 */
export function recordAuthOutcome({ ip, account = '', success = false } = {}) {
  const cleanIp = String(ip || '').replace(/^::ffff:/, '').trim();
  if (!cleanIp || cleanIp === 'unknown') return;
  const current = ipAuthFailures.get(cleanIp) || { failedCount: 0, failedAccounts: new Set(), lastFailedAt: 0 };
  if (!success) {
    current.failedCount += 1;
    current.lastFailedAt = Date.now();
    if (account) {
      addBoundedSetEntry(current.failedAccounts, String(account).trim().toLowerCase(), MAX_ACCOUNTS_PER_IP);
    }
    ipAuthFailures.set(cleanIp, current);
  } else if (current.failedCount > 0) {
    current.failedCount = Math.max(0, current.failedCount - 1);
    ipAuthFailures.set(cleanIp, current);
  }
}

export const computePayloadObfuscationScore = computePayloadObfuscationHeuristic;

/**
 * Tier 5A: Behavioral risk scoring (bounded memory + measured Redis velocity checks).
 */
export async function evaluateBehavioralRisk({
  ip,
  path,
  method = 'GET',
  userAgent = '',
  targetAccount = '',
  rawBodyString = '',
  skipRemoteVelocity = false
}) {
  aiPredictorTelemetry.requestsScored += 1;
  const cleanIp = String(ip || 'unknown').replace(/^::ffff:/, '').trim();
  const cleanPath = String(path || '/').split('?')[0].toLowerCase();

  let score = 0;
  const reasons = [];

  // 1. Missing/anomalous automated tool User-Agent on non-health routes
  if (!userAgent || userAgent.length < 8) {
    score += 15;
    reasons.push('MISSING_OR_MINIMAL_UA');
  }

  // 2. Track per-IP route diversity over 2m window (strictly bounded per-IP set size)
  if (cleanIp !== 'unknown') {
    const normalizedRoute = cleanPath
      .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi, '/:uuid')
      .replace(/\/[0-9a-f]{16,}(?=\/|$)/gi, '/:hash')
      .replace(/\/\d+(?=\/|$)/g, '/:id');
    const routeSet = ipRouteHistory.get(cleanIp) || new Set();
    addBoundedSetEntry(routeSet, normalizedRoute, MAX_ROUTES_PER_IP);
    ipRouteHistory.set(cleanIp, routeSet);
    if (routeSet.size >= 35) {
      score += 30;
      reasons.push(`HIGH_ROUTE_DIVERSITY(${routeSet.size})`);
    } else if (routeSet.size >= 20) {
      score += 15;
      reasons.push(`MODERATE_ROUTE_DIVERSITY(${routeSet.size})`);
    }
  }

  // 3. Auth credential-stuffing / spraying detection (correlates account diversity with failed auth outcomes)
  if (targetAccount && cleanIp !== 'unknown') {
    const accSet = ipAccountTargets.get(cleanIp) || new Set();
    addBoundedSetEntry(accSet, String(targetAccount).trim().toLowerCase(), MAX_ACCOUNTS_PER_IP);
    ipAccountTargets.set(cleanIp, accSet);

    const failureState = ipAuthFailures.get(cleanIp);
    const failedCount = failureState?.failedCount || 0;
    const failedAccountCount = failureState?.failedAccounts?.size || 0;
    const recentFailure = Boolean(failureState?.lastFailedAt && Date.now() - failureState.lastFailedAt < 120_000);

    if ((failedAccountCount >= 8 && failedCount >= 10 && recentFailure) || (accSet.size >= 25 && failedCount >= 5)) {
      score += 45;
      reasons.push(`CREDENTIAL_SPRAY(${failedAccountCount || accSet.size}_accounts,${failedCount}_fails)`);
    } else if ((failedAccountCount >= 4 && recentFailure) || (accSet.size >= 12 && failedCount >= 3)) {
      score += 20;
      reasons.push(`MULTI_ACCOUNT_PROBE(${accSet.size},${failedCount}_fails)`);
    }
  }

  // 4. Short-window burst velocity check via distributedStore (measured real latency & failures)
  // Active exam continuity routes pass skipRemoteVelocity=true to avoid Upstash HTTP latency during 100k exam bursts
  if (!skipRemoteVelocity && cleanIp !== 'unknown' && cleanIp !== '127.0.0.1' && cleanIp !== '::1') {
    const t0 = Date.now();
    aiPredictorTelemetry.velocityCheckCalls += 1;
    try {
      const win = await distributedIncrWithWindow(`ai:vel:${cleanIp}`, 10);
      const latencyMs = Date.now() - t0;
      aiPredictorTelemetry.velocityCheckTotalLatencyMs += latencyMs;
      aiPredictorTelemetry.velocityCheckLastLatencyMs = latencyMs;
      if (latencyMs > aiPredictorTelemetry.velocityCheckMaxLatencyMs) {
        aiPredictorTelemetry.velocityCheckMaxLatencyMs = latencyMs;
      }
      if (win?.backend === 'redis_unavailable') {
        aiPredictorTelemetry.velocityCheckFailures += 1;
        aiPredictorTelemetry.lastFailure = `velocity_check:${win.error || 'redis_unavailable'}`;
      }
      if (win && win.count > 200) {
        score += 35;
        reasons.push(`BURST_VELOCITY(${win.count}/10s)`);
      } else if (win && win.count > 120) {
        score += 18;
        reasons.push(`ELEVATED_VELOCITY(${win.count}/10s)`);
      }
    } catch (err) {
      aiPredictorTelemetry.velocityCheckFailures += 1;
      aiPredictorTelemetry.lastFailure = `velocity_check:${err?.message || 'error'}`;
    }
  }

  // 5-6. Payload obfuscation & cross-signal campaign/reachability correlation
  const routeCount = cleanIp !== 'unknown' ? (ipRouteHistory.get(cleanIp)?.size || 0) : 0;
  const failedCount = cleanIp !== 'unknown' ? (ipAuthFailures.get(cleanIp)?.failedCount || 0) : 0;
  const crossSignal = scoreCrossSignalCorrelation({
    cleanPath,
    rawBodyString,
    routeCount,
    failedCount,
    skipCorrelation: skipRemoteVelocity || cleanIp === 'unknown'
  });
  if (crossSignal.totalDelta > 0) {
    score += crossSignal.totalDelta;
    reasons.push(...crossSignal.reasons);
  }

  score = Math.max(0, Math.min(100, score));
  const level = score >= 75 ? 'critical' : score >= 50 ? 'elevated' : 'low';

  if (level === 'elevated') {
    aiPredictorTelemetry.elevatedChallenges += 1;
    recordPrediction({ ip: cleanIp, path: cleanPath, score, level, reasons });
  } else if (level === 'critical') {
    aiPredictorTelemetry.highRiskBlocks += 1;
    recordPrediction({ ip: cleanIp, path: cleanPath, score, level, reasons });
  }

  return { score, level, reasons };
}

/**
 * Tier 5B: Enqueues suspicious payloads for non-blocking background AI zero-day inspection.
 * Explicitly opt-in via ENABLE_AI_DEEP_INSPECTION=true so third-party LLM inspection
 * never runs silently by default on self-hosted deployments.
 */
export function enqueueAiDeepInspection({ ip, path, method, sample, reasons }) {
  if (process.env.ENABLE_AI_DEEP_INSPECTION !== 'true') return false;
  if (!sample || typeof aiClassifierFn !== 'function') return false;
  const dedupeKey = `${ip}:${path}:${sample.slice(0, 64)}`;
  if (aiInspectDedupe.has(dedupeKey)) return false;

  if (deepInspectQueue.length >= MAX_DEEP_QUEUE) {
    const dropped = deepInspectQueue.shift();
    aiPredictorTelemetry.queueDropped += 1;
    aiPredictorTelemetry.queueOverflowCount += 1;
    // Allow dropped samples to be re-queued later instead of leaving them deduplicated
    if (dropped?.dedupeKey) {
      aiInspectDedupe.delete(dropped.dedupeKey);
    }
  }

  aiInspectDedupe.set(dedupeKey, true);
  deepInspectQueue.push({
    ip,
    path,
    method,
    sample: sample.slice(0, 1500),
    reasons,
    dedupeKey,
    enqueuedAt: Date.now()
  });

  if (!deepWorkerRunning) {
    setImmediate(processDeepInspectionQueue);
  }
  return true;
}

async function processDeepInspectionQueue() {
  if (deepWorkerRunning || deepInspectQueue.length === 0 || typeof aiClassifierFn !== 'function') return;
  deepWorkerRunning = true;

  let item = null;
  try {
    item = deepInspectQueue.shift();
    if (item?.enqueuedAt) {
      const ageMs = Math.max(0, Date.now() - item.enqueuedAt);
      aiPredictorTelemetry.queueOldestAgeMs = ageMs;
      if (ageMs > aiPredictorTelemetry.queueMaxObservedAgeMs) {
        aiPredictorTelemetry.queueMaxObservedAgeMs = ageMs;
      }
    }
    aiPredictorTelemetry.deepInspectionsRun += 1;

    const rawVerdict = await aiClassifierFn(item);
    if (!rawVerdict) return;

    const pass1Verdict = validateClassifierVerdict(rawVerdict);
    if (!pass1Verdict) {
      aiPredictorTelemetry.schemaValidationRejects += 1;
      return;
    }

    let pass2Verdict = null;
    if (typeof aiSecondPassVerifierFn === 'function' && shouldTriggerSecondPass(pass1Verdict, item)) {
      aiPredictorTelemetry.multiPassEscalations += 1;
      const rawSecond = await aiSecondPassVerifierFn(item).catch(() => null);
      if (rawSecond) {
        pass2Verdict = validateClassifierVerdict(rawSecond);
        if (!pass2Verdict) {
          aiPredictorTelemetry.schemaValidationRejects += 1;
        }
      }
    }

    const reconciled = reconcileMultiPassVerdicts(pass1Verdict, pass2Verdict, item);
    if (reconciled?.disagreed) {
      aiPredictorTelemetry.multiPassDisagreements += 1;
    }

    const verdict = reconciled?.verdict || pass1Verdict;
    if (reconciled?.confirmedAttack) {
      aiPredictorTelemetry.zeroDaysConfirmed += 1;
      recordPrediction({
        ip: item.ip,
        path: item.path,
        score: Math.round(verdict.confidence * 100),
        level: 'zero_day_confirmed',
        verificationMode: reconciled.verificationMode,
        reasons: [verdict.attackType, verdict.reasoning]
      });

      // Keep autonomous LLM-generated regex activation disabled unless explicitly enabled AND safely validated
      if (
        process.env.ENABLE_AUTONOMOUS_AI_WAF === 'true' &&
        verdict.suggestedRegex &&
        typeof adaptiveRuleRegistrar === 'function'
      ) {
        const added = adaptiveRuleRegistrar(
          verdict.suggestedRegex,
          `AI Zero-Day: ${verdict.attackType}`,
          item.sample
        );
        if (added) aiPredictorTelemetry.adaptiveRulesInjected += 1;
      }

      pushSecurityEvent({
        severity: 'critical',
        alert_type: 'AI_ZERO_DAY_DETECTED',
        threat_score: 94,
        description: `AI Predict Layer confirmed ${verdict.attackType} (${Math.round(verdict.confidence * 100)}% via ${reconciled.verificationMode}) on ${item.path}`,
        ip_address: item.ip,
        metadata: {
          path: item.path,
          attackType: verdict.attackType,
          confidence: verdict.confidence,
          verificationMode: reconciled.verificationMode,
          reasoning: verdict.reasoning
        }
      });
    }
  } catch (err) {
    aiPredictorTelemetry.queueFailures += 1;
    aiPredictorTelemetry.lastFailure = `deep_inspect:${err?.message || 'error'}`;
    if (item?.dedupeKey) {
      aiInspectDedupe.delete(item.dedupeKey);
    }
  } finally {
    deepWorkerRunning = false;
    if (deepInspectQueue.length > 0) {
      setImmediate(processDeepInspectionQueue);
    }
  }
}

export function getAiPredictorTelemetry() {
  const avgLatencyMs =
    aiPredictorTelemetry.velocityCheckCalls > 0
      ? Number((aiPredictorTelemetry.velocityCheckTotalLatencyMs / aiPredictorTelemetry.velocityCheckCalls).toFixed(2))
      : 0;
  const failureRate =
    aiPredictorTelemetry.velocityCheckCalls > 0
      ? Number((aiPredictorTelemetry.velocityCheckFailures / aiPredictorTelemetry.velocityCheckCalls).toFixed(4))
      : 0;
  const headAgeMs = deepInspectQueue[0]?.enqueuedAt ? Math.max(0, Date.now() - deepInspectQueue[0].enqueuedAt) : 0;
  return {
    status: 'ACTIVE',
    autonomousWafEnabled: process.env.ENABLE_AUTONOMOUS_AI_WAF === 'true',
    distributedVelocityMode: isRedisConfigured() ? 'redis' : 'local_degraded',
    queueLength: deepInspectQueue.length,
    currentHeadQueueAgeMs: headAgeMs,
    velocityCheckAvgLatencyMs: avgLatencyMs,
    velocityCheckFailureRate: failureRate,
    ...aiPredictorTelemetry,
    recentPredictions: [...aiPredictorTelemetry.recentPredictions]
  };
}
