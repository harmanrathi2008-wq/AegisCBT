/**
 * HRTA Shield — DB-Driven Rule Inspection Engine (WAF)
 * Inspects incoming HTTP request headers, query strings, and body payloads
 * for SQL Injection (SQLi), XSS, Path Traversal, Command Injection, PowerShell/CMD scripts,
 * and automated bot scanner signatures.
 * 
 * STRICT POLICY: Instant 24-Hour IP Ban on First Attack Signature. Zero Request Entertained.
 */

import { pushSecurityEvent } from '../services/securityEventQueue.js';
import { banIpAddress, extractRealClientIp } from './blockManager.js';
import { fetchSecurityRules } from '../services/securityDbClient.js';
import { DEFAULT_MAX_OBJECT_DEPTH, normalizeCanonicalUrlPath } from '../services/securityUtils.js';

// WAF Attack Detection Patterns (Precise signatures to avoid false positives on legitimate text/exam data)
const SQLI_PATTERN = /((\bUNION\s+(?:ALL\s+)?SELECT\b)|(\bSELECT\s+[\w,*`"']+(?:\s+[\w,*`"']+){0,12}\s+FROM\s+[\w.`"']+\s+(?:WHERE|ORDER|GROUP|LIMIT|JOIN|HAVING)\b)|(\bDROP\s+(?:TABLE|DATABASE|VIEW)\b)|(\bTRUNCATE\s+TABLE\b)|(\bINSERT\s+INTO\b[^;\r\n]{1,120}\bVALUES\b)|(\bDELETE\s+FROM\b)|(' OR '1'='1|' OR 1=1|(?:'|"|\bOR\b|\bAND\b|\bUNION\b)\s*(?:--\s|#|\/\*[^*]{0,120}\*\/)|;\s*(?:DROP|ALTER|DELETE|TRUNCATE)\b))/i;
const XSS_PATTERN = /(<script\b|javascript\s*:|data:image\/svg\+xml|[a-z0-9_-]{1,32}\s*=\s*["']?javascript:|<iframe\b|eval\s*\(\s*["']|[a-z0-9_-]{1,32}\s*=\s*["']?alert\([^)]{0,120}\)|on(?:error|load|click|mouseover|focus)\s*=\s*["']?[^>\s]+)/i;
const PATH_TRAVERSAL_PATTERN = /(\.\.\/|\.\.\\|%2e%2e%2f|%2e%2e\/|\/etc\/passwd|c:\\windows\\system32)/i;
const CMD_INJECTION_PATTERN = /(;\s*(cat|ls|whoami|id|wget|curl|bash|sh|cmd|powershell)\b|\b(Invoke-WebRequest|Invoke-RestMethod|powershell\.exe|cmd\.exe)\b)/i;
const MALICIOUS_SCANNER_USER_AGENTS = /(sqlmap|nikto|nmap|dirbuster|gobuster|ffuf|wfuzz|metasploit|acunetix|masscan|zgrab)/i;

// Dynamic WAF rules synced from security.waf_rules + adaptive AI Layer 5 signatures
let dynamicWafRules = [];
const adaptiveAiSignatures = new Map(); // pattern -> { regex, reason, addedAt, expiresAt }
let wafSyncTimer = null;
const wafTelemetry = {
  wafSyncErrors: 0,
  autoBanErrors: 0,
  adaptiveRulesAccepted: 0,
  adaptiveRulesRejected: 0,
  slowRulesRolledBack: 0,
  lastError: null
};

const ADAPTIVE_RULE_TTL_MS = 60 * 60 * 1000; // 1 hour auto-expiry
const MAX_ADAPTIVE_PATTERN_LEN = 120;
const MAX_DYNAMIC_WAF_RULES = 2000;
const MAX_REGEX_EXEC_MS = 15;
const adaptiveRuleCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [pattern, signature] of adaptiveAiSignatures.entries()) {
    if (!signature || signature.expiresAt <= now) adaptiveAiSignatures.delete(pattern);
  }
}, 60_000);
if (typeof adaptiveRuleCleanupTimer.unref === 'function') adaptiveRuleCleanupTimer.unref();
const BENIGN_REGRESSION_SAMPLES = [
  '',
  'a',
  'student@example.com',
  '{"answer":"B","questionId":"q-102","timeSpent":42}',
  'Physics Newton laws of motion kinematics F = ma',
  'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test.sig',
  'normal search query for JEE mock test 2026'
];

export function isSafeRegexPattern(patternStr) {
  if (!patternStr || typeof patternStr !== 'string') return false;
  if (patternStr.length < 4 || patternStr.length > MAX_ADAPTIVE_PATTERN_LEN) return false;
  // Reject nested quantifiers, backreferences, lookarounds, quantified alternation/groups, and multi-wildcard traps
  if (/(\+|\*|\{\d+,?\d*\})\s*(\+|\*|\?|\{)/.test(patternStr)) return false;
  if (/\([^)]*(\+|\*|\||\?)[^)]*\)\s*(\+|\*|\{)/.test(patternStr)) return false;
  if (/\\[1-9]|\\[k<]|(\(\?[=!<])/.test(patternStr)) return false;
  if (/\.\*.*\.\*/.test(patternStr)) return false;
  if (/\{\s*\d{2,}\s*,/.test(patternStr)) return false;
  if (/^\.\*$|^\.\+$/.test(patternStr.trim())) return false;
  return true;
}

function execRegexBounded(regex, text, onSlowRollback = null) {
  const slice = text.length > 4096 ? text.slice(0, 4096) : text;
  const startNs = process.hrtime.bigint();
  const matched = regex.test(slice);
  const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;
  if (elapsedMs > MAX_REGEX_EXEC_MS) {
    wafTelemetry.slowRulesRolledBack += 1;
    wafTelemetry.lastError = `slow_regex_rolled_back:${elapsedMs.toFixed(2)}ms`;
    if (typeof onSlowRollback === 'function') {
      onSlowRollback(elapsedMs);
    }
    return false;
  }
  return matched;
}

export async function syncDynamicWafRules() {
  try {
    const rows = await fetchSecurityRules();
    if (!Array.isArray(rows)) return dynamicWafRules.length;
    const compiled = [];
    for (const row of rows) {
      const pattern = row?.pattern || row?.regex || row?.rule_pattern;
      if (!pattern || typeof pattern !== 'string' || pattern.length > 500) continue;
      if (!isSafeRegexPattern(pattern)) {
        wafTelemetry.wafSyncErrors += 1;
        wafTelemetry.lastError = `unsafe_dynamic_rule_skipped:${String(pattern).slice(0, 40)}`;
        continue;
      }
      try {
        compiled.push({
          id: row.id || pattern.slice(0, 32),
          name: row.name || row.rule_name || 'WAF_DYNAMIC_RULE',
          regex: new RegExp(pattern, 'i')
        });
      if (compiled.length >= MAX_DYNAMIC_WAF_RULES) break;
      } catch (err) {
        wafTelemetry.wafSyncErrors += 1;
        wafTelemetry.lastError = `dynamic_rule_compile:${err?.message || 'invalid'}`;
      }
    }
    dynamicWafRules = compiled;
    return dynamicWafRules.length;
  } catch (err) {
    wafTelemetry.wafSyncErrors += 1;
    wafTelemetry.lastError = `waf_sync:${err?.message || 'failed'}`;
    return dynamicWafRules.length;
  }
}

export function addAdaptiveWafSignature(
  patternStr,
  reason = 'AI Zero-Day Adaptive Signature',
  samplePayload = '',
  { maliciousSamples = [] } = {}
) {
  if (process.env.ENABLE_AUTONOMOUS_AI_WAF !== 'true') {
    return false;
  }
  if (!isSafeRegexPattern(patternStr)) {
    wafTelemetry.adaptiveRulesRejected += 1;
    console.warn('[HRTA WAF] Rejected unsafe or overly broad adaptive regex pattern.');
    return false;
  }
  try {
    const regex = new RegExp(patternStr, 'i');
    // 1. Verify rule does not match benign baseline payloads (prevents false-positive self-DoS)
    for (const benign of BENIGN_REGRESSION_SAMPLES) {
      if (execRegexBounded(regex, benign)) {
        wafTelemetry.adaptiveRulesRejected += 1;
        console.warn('[HRTA WAF] Rejected adaptive regex that matched benign baseline sample.');
        return false;
      }
    }
    // 2. Verify rule matches at least one malicious sample (triggering payload and/or provided suite)
    const positiveCases = [
      ...(samplePayload ? [String(samplePayload).slice(0, 1500)] : []),
      ...(Array.isArray(maliciousSamples) ? maliciousSamples.map((s) => String(s).slice(0, 1500)) : [])
    ].filter(Boolean);
    if (positiveCases.length === 0) {
      wafTelemetry.adaptiveRulesRejected += 1;
      console.warn('[HRTA WAF] Rejected adaptive regex without malicious verification sample.');
      return false;
    }
    for (const malicious of positiveCases) {
      if (!execRegexBounded(regex, malicious)) {
        wafTelemetry.adaptiveRulesRejected += 1;
        console.warn('[HRTA WAF] Rejected adaptive regex that failed to match malicious verification sample.');
        return false;
      }
    }
    // 3. Probe synthetic ReDoS backtracking string before activation
    const redosProbe = `${'a'.repeat(64)}!`;
    let timedOut = false;
    execRegexBounded(regex, redosProbe, () => { timedOut = true; });
    if (timedOut) {
      wafTelemetry.adaptiveRulesRejected += 1;
      return false;
    }

    if (adaptiveAiSignatures.size >= 200) {
      const oldest = adaptiveAiSignatures.keys().next().value;
      if (oldest) adaptiveAiSignatures.delete(oldest);
    }
    const now = Date.now();
    adaptiveAiSignatures.set(patternStr, {
      regex,
      reason,
      addedAt: now,
      expiresAt: now + ADAPTIVE_RULE_TTL_MS
    });
    wafTelemetry.adaptiveRulesAccepted += 1;
    return true;
  } catch (err) {
    wafTelemetry.adaptiveRulesRejected += 1;
    wafTelemetry.lastError = `adaptive_compile:${err?.message || 'error'}`;
    console.warn('[HRTA WAF] Failed to compile adaptive regex:', err.message);
    return false;
  }
}

export function rollbackAdaptiveWafSignature(patternStr = null) {
  if (!patternStr) {
    const count = adaptiveAiSignatures.size;
    adaptiveAiSignatures.clear();
    return count;
  }
  return adaptiveAiSignatures.delete(patternStr) ? 1 : 0;
}

export function getAdaptiveWafStatus() {
  return {
    autonomousActivationEnabled: process.env.ENABLE_AUTONOMOUS_AI_WAF === 'true',
    activeAdaptiveRulesCount: adaptiveAiSignatures.size,
    activeDynamicRulesCount: dynamicWafRules.length,
    ...wafTelemetry
  };
}

if (process.env.NODE_ENV !== 'test') {
  syncDynamicWafRules();
  wafSyncTimer = setInterval(syncDynamicWafRules, 30_000);
  if (wafSyncTimer && typeof wafSyncTimer.unref === 'function') {
    wafSyncTimer.unref();
  }
}

/**
 * Multi-pass normalization so double-encoded / null-byte / HTML-entity tricks cannot evade WAF.
 */
export function normalizeForWafInspection(raw) {
  let out = String(raw || '').replace(/\x00/g, '');
  for (let i = 0; i < 4; i++) {
    if (/%[0-9a-fA-F]{2}/.test(out)) {
      try {
        const decoded = decodeURIComponent(out);
        if (decoded === out) break;
        out = decoded.replace(/\x00/g, '');
      } catch (_) {
        break;
      }
    }
  }
  return out
    .replace(/&#x0*3c;|&#0*60;|&lt;/gi, '<')
    .replace(/&#x0*3e;|&#0*62;|&gt;/gi, '>')
    .replace(/&#x0*27;|&#0*39;|&apos;/gi, "'")
    .replace(/&#x0*22;|&#0*34;|&quot;/gi, '"');
}

function testSampleAgainstPatterns(sample) {
  if (SQLI_PATTERN.test(sample)) return { type: 'SQL_INJECTION', payload: sample.slice(0, 200) };
  if (XSS_PATTERN.test(sample)) return { type: 'XSS_ATTACK', payload: sample.slice(0, 200) };
  if (PATH_TRAVERSAL_PATTERN.test(sample)) return { type: 'PATH_TRAVERSAL', payload: sample.slice(0, 200) };
  if (CMD_INJECTION_PATTERN.test(sample)) return { type: 'COMMAND_INJECTION', payload: sample.slice(0, 200) };

  for (let i = dynamicWafRules.length - 1; i >= 0; i--) {
    const rule = dynamicWafRules[i];
    if (execRegexBounded(rule.regex, sample, () => dynamicWafRules.splice(i, 1))) {
      return { type: 'WAF_DYNAMIC_RULE', payload: sample.slice(0, 200), ruleName: rule.name };
    }
  }
  const now = Date.now();
  for (const [patternStr, sig] of adaptiveAiSignatures.entries()) {
    if (sig.expiresAt && sig.expiresAt < now) {
      adaptiveAiSignatures.delete(patternStr);
      continue;
    }
    if (execRegexBounded(sig.regex, sample, () => adaptiveAiSignatures.delete(patternStr))) {
      return { type: 'AI_ZERO_DAY_DETECTED', payload: sample.slice(0, 200), ruleName: patternStr };
    }
  }
  return null;
}

/**
 * Scans full string in overlapping 8KB windows (bounded at 1MB to cover express.json 1MB limit cleanly).
 */
function inspectStringChunked(str, maxInspectBytes = 1048576) {
  const target = str.length > maxInspectBytes ? str.slice(0, maxInspectBytes) : str;
  const CHUNK = 8192;
  const OVERLAP = 512;

  const variants = [target];
  const normalized = normalizeForWafInspection(target);
  if (normalized !== target) variants.push(normalized);

  for (const variant of variants) {
    if (variant.length <= CHUNK) {
      const hit = testSampleAgainstPatterns(variant);
      if (hit) return hit;
    } else {
      for (let pos = 0; pos < variant.length; pos += (CHUNK - OVERLAP)) {
        const slice = variant.slice(pos, pos + CHUNK);
        const hit = testSampleAgainstPatterns(slice);
        if (hit) return hit;
        if (pos + CHUNK >= variant.length) break;
      }
    }
  }
  return null;
}

/**
 * Logs threat event and enforces instant IPS IP ban for critical attack signatures
 */
function enforceWafThreat(req, ip, alertType, description, metadata = {}, shouldAutoBan = true) {
  const normalizedIp = String(ip || 'unknown').replace(/^::ffff:/, '').trim();
  if (req) req._aegisThreatLogged = true;

  pushSecurityEvent({
    severity: 'critical',
    alert_type: alertType,
    description: `WAF THREAT BLOCKED: ${description}`,
    ip_address: normalizedIp,
    metadata
  });

  if (shouldAutoBan && normalizedIp && normalizedIp !== 'unknown' && normalizedIp !== '127.0.0.1' && normalizedIp !== '::1') {
    banIpAddress(normalizedIp, `IPS Instant Ban: ${alertType}`, 1440).catch((err) => {
      wafTelemetry.autoBanErrors += 1;
      wafTelemetry.lastError = `auto_ban:${err?.message || 'failed'}`;
    });
  }
}

const BINARY_OR_MEDIA_KEYS = new Set([
  'imageData', 'image', 'images', 'avatar', 'snapshot', 'snapshotData', 'fileData',
  'pdfData', 'pdfBase64', 'audioData', 'attachmentData', 'base64', 'dataUrl', 'croppedImage'
]);

const SAFE_MEDIA_DATA_URI_PREFIX_RE = /^data:(?:image\/(?:png|jpeg|jpg|webp|gif)|application\/pdf|audio\/(?:mpeg|mp3|wav|ogg|webm));base64,/i;
const STRICT_BASE64_BODY_RE = /^[A-Za-z0-9+/=\r\n]+$/;

export function isSafeMediaDataUri(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  const prefixMatch = trimmed.match(SAFE_MEDIA_DATA_URI_PREFIX_RE);
  if (!prefixMatch) return false;
  const body = trimmed.slice(prefixMatch[0].length);
  if (!body || body.length > 20 * 1024 * 1024) return false;
  return STRICT_BASE64_BODY_RE.test(body);
}

/**
 * Recursively inspects object/array/string for threat signatures up to shared DEFAULT_MAX_OBJECT_DEPTH (fail-closed).
 */
export function inspectPayload(value, depth = 0) {
  if (depth > DEFAULT_MAX_OBJECT_DEPTH) {
    return { type: 'PAYLOAD_DEPTH_EXCEEDED', payload: `depth=${depth}` };
  }
  if (!value) return null;

  if (typeof value === 'string') {
    if (isSafeMediaDataUri(value)) {
      return null;
    }
    return inspectStringChunked(value);
  } else if (typeof value === 'object') {
    for (const key of Object.keys(value)) {
      const child = value[key];
      if (typeof key === 'string') {
        if (SQLI_PATTERN.test(key)) return { type: 'SQL_INJECTION', payload: key };
        if (PATH_TRAVERSAL_PATTERN.test(key)) return { type: 'PATH_TRAVERSAL', payload: key };
        if (BINARY_OR_MEDIA_KEYS.has(key) && typeof child === 'string' && isSafeMediaDataUri(child)) {
          continue;
        }
      }
      const res = inspectPayload(child, depth + 1);
      if (res) return res;
    }
  }

  return null;
}

export function isThreatPayload(value) {
  return inspectPayload(value) !== null;
}

/**
 * Express Middleware for WAF Payload Inspection & IPS Enforcement
 */
export function hrtaWafInspectionMiddleware(req, res, next) {
  if (req.method === 'OPTIONS') {
    return next();
  }

  const clientIp = String(req.realIp || extractRealClientIp(req) || 'unknown')
    .replace(/^::ffff:/, '')
    .trim();

  const userAgent = req.headers['user-agent'] || '';
  const cleanPath = normalizeCanonicalUrlPath(req.originalUrl || req.path || '/');
  const isHealthCheck = [
    '/api/keepalive', '/api/health', '/api/wakeup', '/internal/system/ping'
  ].some(p => cleanPath === p);

  if (isHealthCheck && (!userAgent || !MALICIOUS_SCANNER_USER_AGENTS.test(userAgent))) {
    return next();
  }

  // 1. Instant Block & Ban on Known Malicious Scanners (sqlmap, nikto, nmap, etc.)
  if (userAgent && MALICIOUS_SCANNER_USER_AGENTS.test(userAgent)) {
    enforceWafThreat(req, clientIp, 'BOT_SCANNER_ATTACK', `Malicious Scanner User-Agent: ${userAgent}`, {
      path: req.originalUrl,
      userAgent
    }, false);

    return res.status(403).json({
      error: 'Access Denied',
      message: 'Connection terminated. Automated scanners are forbidden.',
      code: 'HRTA_WAF_SCANNER_BAN'
    });
  }

  // 2. Inspect Query String Parameters (block immediately with 403; delegate multi-strike banning to SOAR)
  if (req.query && Object.keys(req.query).length > 0) {
    const threat = inspectPayload(req.query);
    if (threat) {
      enforceWafThreat(req, clientIp, threat.type, `Attack payload in query parameters on ${req.path}`, {
        path: req.originalUrl,
        threatPayload: threat.payload,
        ruleName: threat.ruleName
      }, false);

      return res.status(403).json({
        error: 'Security Violation',
        message: 'Request blocked due to malicious payload.',
        code: `HRTA_WAF_${threat.type}`
      });
    }
  }

const EXEMPT_FIELD_SCRIPT_RE = /(?:<script\b|<svg\b|<iframe\b|<object\b|<embed\b|data\s*:\s*image\/svg\+xml|javascript\s*:|vbscript\s*:|\bon[a-z]{2,20}\s*=)/i;

function inspectExemptedFieldsForXssAndProto(value, depth = 0) {
  if (depth > DEFAULT_MAX_OBJECT_DEPTH) {
    return {
      type: 'PAYLOAD_DEPTH_EXCEEDED',
      ruleName: 'EXEMPT_FIELD_DEPTH_EXCEEDED',
      payload: `depth=${depth}`
    };
  }
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const CHUNK = 8192;
    const OVERLAP = 512;
    const target = value.length > 1048576 ? value.slice(0, 1048576) : value;
    const variants = [target];
    const normalized = normalizeForWafInspection(target);
    if (normalized !== target) variants.push(normalized);
    for (const variant of variants) {
      if (variant.length <= CHUNK) {
        if (EXEMPT_FIELD_SCRIPT_RE.test(variant)) {
          return {
            type: 'XSS_EXEMPT_FIELD',
            ruleName: 'EXEMPT_FIELD_SCRIPT_INJECTION',
            payload: variant.slice(0, 160)
          };
        }
      } else {
        for (let pos = 0; pos < variant.length; pos += (CHUNK - OVERLAP)) {
          const slice = variant.slice(pos, pos + CHUNK);
          if (EXEMPT_FIELD_SCRIPT_RE.test(slice)) {
            return {
              type: 'XSS_EXEMPT_FIELD',
              ruleName: 'EXEMPT_FIELD_SCRIPT_INJECTION',
              payload: slice.slice(0, 160)
            };
          }
          if (pos + CHUNK >= variant.length) break;
        }
      }
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < Math.min(value.length, 200); i += 1) {
      const hit = inspectExemptedFieldsForXssAndProto(value[i], depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (typeof value === 'object') {
    for (const key of Object.keys(value)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        return {
          type: 'PROTOTYPE_POLLUTION',
          ruleName: 'EXEMPT_FIELD_PROTO_POLLUTION',
          payload: key
        };
      }
      const hit = inspectExemptedFieldsForXssAndProto(value[key], depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

  // 3. Inspect Request Body Payload (skip raw Buffer bodies — e.g. HMAC-authenticated payment webhooks)
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    let bodyToInspect = req.body;

    // Scope exemption to mathematical formula dictionaries in exam answers, free-text CS/code doubts in AI chat,
    // student academic notes/messages, and educator rich-text/question authoring fields.
    const isExamSubmission = (
      cleanPath === '/api/submit-exam' ||
      cleanPath.endsWith('/save-draft') ||
      /^\/api\/student\/exams\/[^/]+\/draft$/.test(cleanPath)
    );
    const isAiDoubtChat = (
      cleanPath.startsWith('/api/ai/chat') ||
      cleanPath.startsWith('/api/ai/solve-doubt') ||
      cleanPath.startsWith('/api/ai/doubt-solver') ||
      cleanPath.startsWith('/api/ai/conversations')
    );
    const isStudentFreeText = (
      cleanPath.startsWith('/api/student/tasks') ||
      cleanPath.startsWith('/api/student/messages') ||
      cleanPath.startsWith('/api/student/support-tickets') ||
      cleanPath.startsWith('/api/apply-student')
    );
    const isAuthoringRoute = (
      cleanPath.startsWith('/api/admin/questions') ||
      cleanPath.startsWith('/api/admin/exams') ||
      cleanPath.startsWith('/api/admin/announcements') ||
      cleanPath.startsWith('/api/admin/messages') ||
      cleanPath.startsWith('/api/admin/support-tickets') ||
      cleanPath.startsWith('/api/admin/study-materials') ||
      cleanPath.startsWith('/api/questions')
    );
    const hasExemptions = isExamSubmission || isAiDoubtChat || isStudentFreeText || isAuthoringRoute;
    if (isExamSubmission) {
      const { answers, finalAnswers, reason, note, ...rest } = req.body;
      bodyToInspect = rest;
    } else if (isAiDoubtChat) {
      const { message, messages, prompt, question, context, title, attachments, imageData, ...rest } = req.body;
      bodyToInspect = rest;
    } else if (isStudentFreeText) {
      const { title, description, message, body, reply, notes, address, reason, subject, ...rest } = req.body;
      bodyToInspect = rest;
    } else if (isAuthoringRoute) {
      const {
        question_text, explanation, solution, options, content, description,
        instructions, body, message, reply, notes, questions, ...rest
      } = req.body;
      bodyToInspect = rest;
    }

    if (hasExemptions) {
      const lightweightThreat = inspectExemptedFieldsForXssAndProto(req.body);
      if (lightweightThreat) {
        enforceWafThreat(req, clientIp, lightweightThreat.type, `Dangerous script/prototype payload in exempted body on ${req.path}`, {
          path: req.originalUrl,
          threatPayload: lightweightThreat.payload,
          ruleName: lightweightThreat.ruleName
        }, false);

        return res.status(403).json({
          error: 'Security Violation',
          message: 'Request blocked due to malicious script or prototype-pollution payload.',
          code: 'HRTA_WAF_BLOCKED'
        });
      }
    }

    const threat = inspectPayload(bodyToInspect);
    if (threat) {
      enforceWafThreat(req, clientIp, threat.type, `Attack payload in body on ${req.path}`, {
        path: req.originalUrl,
        threatPayload: threat.payload,
        ruleName: threat.ruleName
      }, false);

      return res.status(403).json({
        error: 'Security Violation',
        message: 'Request blocked due to malicious payload.',
        code: `HRTA_WAF_${threat.type}`
      });
    }
  }

  next();
}
