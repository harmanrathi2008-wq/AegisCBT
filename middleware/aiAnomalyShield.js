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

function extractInspectableBodySnippet(body) {
  if (!body || typeof body !== 'object') return '';
  if (Buffer.isBuffer(body)) return body.toString('utf8').slice(0, 4096);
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
    safeFields.set(k, v);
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
    const rawBodyString = extractInspectableBodySnippet(req.body);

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

      if (rawBodyString && risk.reasons.some((r) => r.startsWith('PAYLOAD_OBFUSCATION_HEURISTIC'))) {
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
