/**
 * HRTA AEGIS — Layer 5 Middleware: AI Predictive Anomaly Shield
 * Wraps Tier 5A (fast local heuristics + awaited distributed velocity check)
 * and Tier 5B (async Groq deep inspection).
 */

import { evaluateBehavioralRisk, enqueueAiDeepInspection } from '../services/aiThreatPredictor.js';
import { pushSecurityEvent } from '../services/securityEventQueue.js';
import { extractRealClientIp } from './blockManager.js';
import { normalizeCanonicalUrlPath } from '../services/securityUtils.js';

const anomalyStats = {
  allowedThroughElevatedCount: 0,
  allowedThroughCriticalCount: 0,
  blockedCount: 0,
  evaluationErrors: 0,
  lastError: null
};

const SENSITIVE_PII_KEY_RE = /(?:^|[_-])(email|mail|phone|mobile|contact|dob|date_of_birth|birth|password|passwd|pwd|otp|pin|totp|mfa|token|secret|answers|responses?|aadhaar|pan|ssn|address|guardian|parent|father|mother|full_name|imageData|faceSnapshot|pdfData|pdfBase64|audioData|fileData|croppedImage)(?:$|[_-])/i;
const SENSITIVE_SKIP_ROUTE_PREFIXES = [
  '/api/send-',
  '/api/verify-otp',
  '/api/verify-mfa',
  '/api/apply-student',
  '/api/submit-exam',
  '/api/student/profile',
  '/api/student/login',
  '/api/admin/login',
  '/api/login',
  '/api/payment',
  '/api/razorpay',
  '/api/cashfree',
  '/api/stripe',
  '/api/consent/',
  '/api/mobile-upload',
  '/api/subjective-paper/upload'
];

export function shouldSkipDeepInspectionPath(rawPath = '') {
  const clean = String(rawPath || '/').split('?')[0].toLowerCase();
  return SENSITIVE_SKIP_ROUTE_PREFIXES.some((prefix) => clean.startsWith(prefix));
}

function scrubStringPii(raw) {
  return String(raw)
    .replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_JWT]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]')
    .replace(/(?:\+?\d[\d\s\-()]{7,}\d)/g, '[REDACTED_PHONE]');
}

export function scrubPiiForInspection(value, keyName = '', depth = 0) {
  if (depth > 4) return '[MAX_DEPTH_REDACTED]';
  if (keyName && SENSITIVE_PII_KEY_RE.test(keyName)) {
    return '[REDACTED]';
  }
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.startsWith('data:image/') || value.startsWith('data:application/pdf')) {
      return '[REDACTED_MEDIA]';
    }
    return scrubStringPii(value).slice(0, 512);
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => scrubPiiForInspection(item, keyName, depth + 1));
  }
  if (typeof value === 'object') {
    const out = Object.create(null);
    let count = 0;
    for (const [k, v] of Object.entries(value)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (++count > 40) break;
      out[k] = scrubPiiForInspection(v, k, depth + 1);
    }
    return out;
  }
  return '[REDACTED]';
}

export function extractInspectableBodySnippet(body, rawPath = '') {
  if (!body || typeof body !== 'object') return '';
  if (shouldSkipDeepInspectionPath(rawPath)) return '';
  if (Buffer.isBuffer(body)) return '';
  const safeFields = new Map();
  for (const [k, v] of Object.entries(body)) {
    if (
      k === '__proto__' ||
      k === 'constructor' ||
      k === 'prototype' ||
      k === 'imageData' ||
      k === 'faceSnapshot' ||
      k === 'pdfData' ||
      k === 'pdfBase64' ||
      k === 'audioData' ||
      k === 'fileData' ||
      k === 'croppedImage'
    ) {
      continue;
    }
    if (typeof v === 'string' && (v.startsWith('data:image/') || v.startsWith('data:application/pdf'))) {
      continue;
    }
    safeFields.set(k, scrubPiiForInspection(v, k, 0));
  }
  try {
    return JSON.stringify(Object.fromEntries(safeFields)).slice(0, 4096);
  } catch (_) {
    return '';
  }
}

export async function aiAnomalyShieldMiddleware(req, res, next) {
  if (req.method === 'OPTIONS') return next();

  const path = normalizeCanonicalUrlPath(req.originalUrl || req.path || '/');
  if (
    ((req.method === 'GET' || req.method === 'HEAD') && !path.startsWith('/api/')) ||
    path === '/api/health' ||
    path === '/api/wakeup' ||
    path === '/api/keepalive' ||
    path === '/internal/system/ping'
  ) {
    return next();
  }

  try {
    const ip = req.realIp || extractRealClientIp(req) || 'unknown';
    const userAgent = String(req.headers?.['user-agent'] || '');
    const targetAccount =
      req.body?.email ||
      req.body?.applicationId ||
      req.body?.application_id ||
      req.body?.phone ||
      '';
    const rawBodyString = extractInspectableBodySnippet(req.body, path);

    const isExamContinuityPath = (
      path === '/api/exam-heartbeat' ||
      path === '/api/session-heartbeat' ||
      path === '/api/submit-exam' ||
      (path.startsWith('/api/student/exams/') && path.endsWith('/save-draft')) ||
      path === '/api/proctoring/heartbeat' ||
      path === '/api/proctoring/events'
    );

    const risk = await evaluateBehavioralRisk({
      ip,
      path,
      method: req.method,
      userAgent,
      targetAccount,
      rawBodyString,
      skipRemoteVelocity: isExamContinuityPath
    });

    req.aegisRisk = risk;

    if (risk.level === 'elevated') {
      anomalyStats.allowedThroughElevatedCount += 1;
      pushSecurityEvent({
        severity: 'medium',
        alert_type: 'AI_ANOMALY_ELEVATED',
        threat_score: Math.max(55, risk.score),
        description: `AI Predict Layer elevated risk (${risk.score}/100, allowed-through) on ${path}: ${risk.reasons.join(', ')}`,
        ip_address: ip,
        metadata: { path, method: req.method, score: risk.score, reasons: risk.reasons, action: 'DETECTED_ALLOWED_THROUGH', blocked: false }
      });

      if (
        process.env.ENABLE_AI_DEEP_INSPECTION === 'true' &&
        rawBodyString &&
        !shouldSkipDeepInspectionPath(path) &&
        risk.reasons.some((r) => r.startsWith('PAYLOAD_OBFUSCATION_HEURISTIC'))
      ) {
        enqueueAiDeepInspection({
          ip,
          path,
          method: req.method,
          sample: rawBodyString,
          reasons: risk.reasons
        });
      }
    } else if (risk.level === 'critical') {
      // Narrow bypass strictly to active candidate exam-delivery routes so high-risk
      // anomalies targeting /api/ai/* or /api/admin/* are blocked cleanly.
      const isExamDeliveryPath = (
        path.startsWith('/api/student/exams/') ||
        path === '/api/submit-exam' ||
        path === '/api/exam-heartbeat' ||
        path === '/api/session-heartbeat' ||
        path.startsWith('/api/exam-session/') ||
        path.startsWith('/api/proctoring/') ||
        path.startsWith('/api/webrtc') ||
        path.startsWith('/api/subjective-paper/')
      );
      const isStructurallyValidExamToken = (tok) => {
        const raw = String(tok || '').trim();
        if (!raw || raw.length > 512) return false;
        const parts = raw.split('.');
        if (parts.length !== 4 && parts.length !== 5) return false;
        const [eId, sId, tsStr, p4, p5] = parts;
        const nonce = parts.length === 5 ? p4 : null;
        const sig = parts.length === 5 ? p5 : p4;
        if (!eId || !sId || (parts.length === 5 && !nonce)) return false;
        if (!/^[a-f0-9]{16,128}$/i.test(sig || '')) return false;
        const ts = Number(tsStr);
        return Number.isFinite(ts) && ts > 0;
      };
      const hasActiveExamSessionToken = Boolean(
        req.user?.tokenType === 'exam_session' ||
        isStructurallyValidExamToken(req.headers['x-exam-session-token']) ||
        isStructurallyValidExamToken(req.body?.examSessionToken) ||
        isStructurallyValidExamToken(req.cookies?.hrta_exam_session_token)
      );
      const allowExamPassThrough = isExamDeliveryPath && hasActiveExamSessionToken;

      const enforcementAction = allowExamPassThrough ? 'DETECTED_ALLOWED_THROUGH' : 'BLOCKED';
      req._aegisThreatLogged = true;
      pushSecurityEvent({
        severity: 'critical',
        alert_type: 'AI_ANOMALY_HIGH',
        threat_score: Math.max(88, risk.score),
        description: `AI Predict Layer ${allowExamPassThrough ? 'detected high-risk request (allowed-through for verified exam session)' : 'blocked high-risk request'} (${risk.score}/100) on ${path}: ${risk.reasons.join(', ')}`,
        ip_address: ip,
        metadata: {
          path,
          method: req.method,
          score: risk.score,
          reasons: risk.reasons,
          action: enforcementAction,
          blocked: !allowExamPassThrough
        }
      });

      if (rawBodyString) {
        enqueueAiDeepInspection({
          ip,
          path,
          method: req.method,
          sample: rawBodyString,
          reasons: risk.reasons
        });
      }

      if (allowExamPassThrough) {
        anomalyStats.allowedThroughCriticalCount += 1;
        return next();
      }

      anomalyStats.blockedCount += 1;
      return res.status(429).json({
        error: 'Security Quarantine',
        message: 'Automated request anomaly detected by HRTA Aegis Predictive Shield.',
        code: 'HRTA_AEGIS_AI_QUARANTINE'
      });
    }
  } catch (err) {
    anomalyStats.evaluationErrors += 1;
    anomalyStats.lastError = err?.message || 'evaluation_error';
    console.warn('[AI Anomaly Shield] Non-fatal evaluation error:', anomalyStats.lastError);
  }

  return next();
}

export function getAnomalyShieldTelemetry() {
  return { ...anomalyStats };
}
