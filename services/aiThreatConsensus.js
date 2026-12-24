/**
 * HRTA AEGIS — Pure AI Threat Consensus & Cross-Signal Risk Helpers
 * Zero-dependency deterministic functions shared by Layer 5 runtime predictors
 * and automated offline security verification suites.
 */

export const ALLOWED_ATTACK_TYPES = new Set([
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

const HIGH_SENSITIVITY_PATH_PREFIXES = [
  '/api/admin',
  '/api/superadmin',
  '/api/payments',
  '/api/verify-mfa',
  '/api/verify-otp',
  '/api/setup-mfa',
  '/api/proctoring'
];

export function isHighSensitivityTarget(cleanPath) {
  const normalized = String(cleanPath || '').toLowerCase();
  return HIGH_SENSITIVITY_PATH_PREFIXES.some((prefix) => normalized.startsWith(prefix));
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
  if (/\$\{[^}]{1,120}\}|\{\{[^}]{1,120}\}\}|__import__|eval\(|Function\(|fromCharCode/i.test(sample)) score += 30;
  return Math.min(75, score);
}

/**
 * Validates the JSON object returned by any AI classifier pass against strict schema bounds.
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
 * Evaluates cross-signal correlation across obfuscation, route diversity, auth failures,
 * and endpoint privilege reachability (skipped on exam continuity traffic to protect NAT students).
 */
export function scoreCrossSignalCorrelation({
  cleanPath,
  rawBodyString = '',
  routeCount = 0,
  failedCount = 0,
  skipCorrelation = false
}) {
  const obfuscationScore = computePayloadObfuscationHeuristic(rawBodyString);
  let correlationBoost = 0;
  const reasons = [];

  if (obfuscationScore > 0) {
    reasons.push(`PAYLOAD_OBFUSCATION_HEURISTIC(${obfuscationScore})`);
  }

  if (!skipCorrelation) {
    if ((failedCount >= 3 && routeCount >= 10) || (failedCount >= 2 && obfuscationScore >= 20)) {
      correlationBoost += 15;
      reasons.push('COMPOUND_CAMPAIGN_CORRELATION');
    }

    if (isHighSensitivityTarget(cleanPath) && (obfuscationScore >= 15 || failedCount >= 3 || routeCount >= 20)) {
      correlationBoost += 12;
      reasons.push('HIGH_SENSITIVITY_TARGET_CORRELATION');
    }
  }

  return {
    obfuscationScore,
    correlationBoost,
    totalDelta: obfuscationScore + correlationBoost,
    reasons
  };
}

/**
 * Decides whether a Tier 5B Pass-1 verdict warrants frontier second-pass verification.
 */
export function shouldTriggerSecondPass(pass1Verdict, item = {}) {
  if (!pass1Verdict) return false;
  if (pass1Verdict.isAttack && pass1Verdict.confidence >= 0.55 && pass1Verdict.confidence < 0.85) {
    return true;
  }
  if (pass1Verdict.isAttack && (isHighSensitivityTarget(item.path) || Boolean(pass1Verdict.suggestedRegex))) {
    return true;
  }
  const hasHighRiskSignal = Array.isArray(item.reasons) && item.reasons.some((r) =>
    String(r).includes('PAYLOAD_OBFUSCATION_HEURISTIC') || String(r).includes('COMPOUND_CAMPAIGN_CORRELATION')
  );
  if (!pass1Verdict.isAttack && pass1Verdict.confidence < 0.75 && hasHighRiskSignal) {
    return true;
  }
  return false;
}

/**
 * Combines fast Pass-1 and frontier Pass-2 classifier verdicts into a fail-safe decision.
 */
export function reconcileMultiPassVerdicts(pass1, pass2, item = {}) {
  if (!pass1) return null;
  if (!pass2) {
    return {
      confirmedAttack: pass1.isAttack && pass1.confidence >= 0.85,
      disagreed: false,
      verificationMode: 'single_pass',
      verdict: pass1
    };
  }

  if (pass1.isAttack && pass2.isAttack) {
    const avgConfidence = Number(((pass1.confidence + pass2.confidence) / 2).toFixed(3));
    return {
      confirmedAttack: pass2.confidence >= 0.85 || avgConfidence >= 0.82,
      disagreed: false,
      verificationMode: 'multi_pass_consensus',
      verdict: {
        isAttack: true,
        confidence: Math.max(pass2.confidence, avgConfidence),
        attackType: pass2.attackType !== 'UNKNOWN' ? pass2.attackType : pass1.attackType,
        reasoning: `[Pass2] ${pass2.reasoning}`.slice(0, 240),
        suggestedRegex: pass2.suggestedRegex || pass1.suggestedRegex
      }
    };
  }

  if (!pass1.isAttack && pass2.isAttack) {
    return {
      confirmedAttack: pass2.confidence >= 0.88,
      disagreed: true,
      verificationMode: 'multi_pass_frontier_catch',
      verdict: pass2
    };
  }

  if (pass1.isAttack && !pass2.isAttack) {
    return {
      confirmedAttack: false,
      disagreed: true,
      verificationMode: 'multi_pass_veto',
      verdict: {
        ...pass2,
        reasoning: `[Vetoed Pass1 ${pass1.attackType}] ${pass2.reasoning}`.slice(0, 240),
        suggestedRegex: ''
      }
    };
  }

  return {
    confirmedAttack: false,
    disagreed: false,
    verificationMode: 'multi_pass_benign',
    verdict: pass2
  };
}
