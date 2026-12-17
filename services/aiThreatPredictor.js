/**
 * HRTA AEGIS — Layer 5: Predict (AI Base Behavioral & Zero-Day Anomaly Layer)
 * ============================================================================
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

const MAX_DEEP_QUEUE = 100;
const MAX_ROUTES_PER_IP = 100;
const MAX_ACCOUNTS_PER_IP = 50;
const ALLOWED_ATTACK_TYPES = new Set([
  'SQL_INJECTION',
  'XSS',
  'COMMAND_INJECTION',
  'PATH_TRAVERSAL',
  'SSRF',
  'TEMPLATE_INJECTION',
  'PROTOTYPE_POLLUTION',
  'CREDENTIAL_STUFFING',
  'BOT_ABUSE',
  'ZERO_DAY_EXPLOIT',
  'BENIGN',
  'UNKNOWN'
]);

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

export function registerAiPredictorHooks({ onAdaptiveSignature = null, classifyPayloadFn = null } = {}) {
  adaptiveRuleRegistrar = typeof onAdaptiveSignature === 'function' ? onAdaptiveSignature : null;
  aiClassifierFn = typeof classifyPayloadFn === 'function' ? classifyPayloadFn : null;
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

function computeShannonEntropy(str) {
  if (!str || str.length === 0) return 0;
  const freq = new Map();
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    freq.set(ch, (freq.get(ch) || 0) + 1);
  }
  let entropy = 0;
  const len = str.length;
  for (const count of freq.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

/**
 * Heuristic payload obfuscation scorer (combines special-char density, encoding escapes,
 * template/eval markers, and Shannon entropy).
 */
export function computePayloadObfuscationHeuristic(payloadStr) {
  if (!payloadStr || typeof payloadStr !== 'string' || payloadStr.length < 20) return 0;
  const sample = payloadStr.slice(0, 4096);
  let specialCount = 0;
  let encodedHits = 0;

  // Exclude normal JSON structural punctuation ({}[]"[:,]) so exam answers and API JSON never false-positive
  for (let i = 0; i < sample.length; i++) {
    const ch = sample[i];
    if ("<>'`;$\\|%".includes(ch)) specialCount += 1;
  }

  const pctMatches = sample.match(/%[0-9a-fA-F]{2}|\\u[0-9a-fA-F]{4}|\\x[0-9a-fA-F]{2}/g);
  if (pctMatches) encodedHits = pctMatches.length;

  const specialRatio = specialCount / sample.length;
  const entropy = computeShannonEntropy(sample);
  let score = 0;
  if (specialRatio > 0.25 && sample.length > 60) score += 25;
  if (encodedHits >= 8) score += 20;
  if (entropy > 5.4 && sample.length > 120) score += 15;
  if (/(\$\{.*\}|\{\{.*\}\}|__import__|eval\(|Function\(|fromCharCode)/i.test(sample)) score += 30;
  return Math.min(75, score);
}

export const computePayloadObfuscationScore = computePayloadObfuscationHeuristic;

/**
 * Validates the JSON object returned by the AI classifier against strict schema bounds.
 */
export function validateClassifierVerdict(rawVerdict) {
  if (!rawVerdict || typeof rawVerdict !== 'object' || Array.isArray(rawVerdict)) {
    return null;
  }
  if (typeof rawVerdict.isAttack !== 'boolean') return null;

  const confidence = Number(rawVerdict.confidence);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) return null;

  const normalizedType = String(rawVerdict.attackType || 'UNKNOWN').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
  const attackType = ALLOWED_ATTACK_TYPES.has(normalizedType) ? normalizedType : 'UNKNOWN';
  const reasoning = typeof rawVerdict.reasoning === 'string' ? rawVerdict.reasoning.slice(0, 240) : 'AI classifier verdict';
  const rawSuggestedRegex = typeof rawVerdict.suggestedRegex === 'string' ? rawVerdict.suggestedRegex.trim().slice(0, 120) : '';
  const suggestedRegex = (!rawVerdict.isAttack || attackType === 'BENIGN') ? '' : rawSuggestedRegex;

  return {
    isAttack: rawVerdict.isAttack,
    confidence,
    attackType,
    reasoning,
    suggestedRegex
  };
}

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

  // 5. Payload obfuscation heuristic
  const obfuscationScore = computePayloadObfuscationHeuristic(rawBodyString);
  if (obfuscationScore > 0) {
    score += obfuscationScore;
    reasons.push(`PAYLOAD_OBFUSCATION_HEURISTIC(${obfuscationScore})`);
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
 */
export function enqueueAiDeepInspection({ ip, path, method, sample, reasons }) {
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

    const verdict = validateClassifierVerdict(rawVerdict);
    if (!verdict) {
      aiPredictorTelemetry.schemaValidationRejects += 1;
      return;
    }

    if (verdict.isAttack && verdict.confidence >= 0.85) {
      aiPredictorTelemetry.zeroDaysConfirmed += 1;
      recordPrediction({
        ip: item.ip,
        path: item.path,
        score: Math.round(verdict.confidence * 100),
        level: 'zero_day_confirmed',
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
        description: `AI Predict Layer confirmed ${verdict.attackType} (${Math.round(verdict.confidence * 100)}% confidence) on ${item.path}`,
        ip_address: item.ip,
        metadata: {
          path: item.path,
          attackType: verdict.attackType,
          confidence: verdict.confidence,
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
