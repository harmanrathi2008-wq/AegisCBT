/**
 * HRTA AEGIS — Layer 1: Watch (IDS Passive Telemetry Camera)
 * Non-blocking HTTP sensor attached to request/response lifecycle.
 * Spots unauthorized probes, 401/403 spikes, 404 route enumeration, and 5xx anomalies
 * and streams structured telemetry into the IDS security event queue.
 */

import { pushSecurityEvent } from '../services/securityEventQueue.js';
import { extractRealClientIp } from './blockManager.js';
import { distributedIncrWithWindow } from '../services/distributedStore.js';
import { isInternalTelemetryOrHealthPath } from '../services/paymentTelemetryService.js';
import { normalizeCanonicalUrlPath } from '../services/securityUtils.js';

const MAX_RECENT_EVENTS = 50;
const idsStats = {
  requestsInspected: 0,
  alertsEmitted: 0,
  status401Count: 0,
  status403Count: 0,
  status404Count: 0,
  status429Count: 0,
  status5xxCount: 0,
  idsErrors: 0,
  lastError: null,
  recentSignals: []
};

function recordSignal(signal) {
  idsStats.alertsEmitted += 1;
  idsStats.recentSignals.unshift(signal);
  if (idsStats.recentSignals.length > MAX_RECENT_EVENTS) {
    idsStats.recentSignals.length = MAX_RECENT_EVENTS;
  }
}

export function idsWatcherMiddleware(req, res, next) {
  if (req.method === 'OPTIONS') return next();
  const startedAt = Date.now();

  res.on('finish', () => {
    try {
      const status = res.statusCode || 200;
      const path = normalizeCanonicalUrlPath(req.originalUrl || req.path || '/');
      if (status < 400 && isInternalTelemetryOrHealthPath(path)) return;

      idsStats.requestsInspected += 1;

      const ip = req.realIp || extractRealClientIp(req) || 'unknown';
      const userAgent = String(req.headers?.['user-agent'] || '').slice(0, 200);

      if (status === 401) idsStats.status401Count += 1;
      else if (status === 403) idsStats.status403Count += 1;
      else if (status === 404) idsStats.status404Count += 1;
      else if (status === 429) idsStats.status429Count += 1;
      else if (status >= 500) idsStats.status5xxCount += 1;

      if (status === 401 || status === 403 || status === 404 || status === 429) {
        // Skip duplicate emission if downstream IPS/WAF/Canary already emitted a specific threat event
        if (req._aegisThreatLogged) return;

        // Escalate repeated auth failures (401/403) on login/OTP/admin endpoints
        const lowerPath = path.toLowerCase();
        const isAdminAuthPath =
          lowerPath.startsWith('/api/admin') ||
          lowerPath.startsWith('/api/superadmin') ||
          lowerPath.includes('admin-otp');
        const isStudentNatAuthPath =
          lowerPath.startsWith('/api/student/') ||
          lowerPath.includes('student-otp') ||
          lowerPath === '/api/verify-otp';
        const isAuthSensitive =
          isAdminAuthPath ||
          isStudentNatAuthPath ||
          lowerPath.includes('/login') ||
          lowerPath.includes('/verify-') ||
          lowerPath.includes('/send-');

        if ((status === 401 || status === 403) && isAuthSensitive) {
          distributedIncrWithWindow(`ids:authfail:${ip}`, 300).then((win) => {
            const minThreshold = isStudentNatAuthPath ? 25 : 5;
            if (win.count >= minThreshold) {
              const evt = {
                severity: win.count >= (isStudentNatAuthPath ? 60 : 12) ? 'critical' : 'high',
                alert_type: 'AUTH_BRUTE_FORCE',
                threat_score: win.count >= (isStudentNatAuthPath ? 60 : 12) ? 90 : 80,
                description: `IDS Watch: Repeated auth/access failures (${win.count} in 5m) targeting ${path}`,
                ip_address: ip,
                // Never IP-ban an entire campus NAT router when multiple students mistype passwords; per-account lockouts handle brute-force
                metadata: {
                  path,
                  status,
                  method: req.method,
                  count5m: win.count,
                  userAgent,
                  durationMs: Date.now() - startedAt,
                  autoBanExempt: isStudentNatAuthPath
                }
              };
              pushSecurityEvent(evt);
              recordSignal({ ...evt, timestamp: new Date().toISOString() });
            }
          }).catch((err) => {
            idsStats.idsErrors += 1;
            idsStats.lastError = `authfail_counter:${err?.message || 'failed'}`;
          });
          return;
        }

        // Detect API/path 404 enumeration sweeps
        if (status === 404 && ip !== 'unknown') {
          distributedIncrWithWindow(`ids:404:${ip}`, 60).then((win) => {
            if (win.count >= 15 && win.count % 5 === 0) {
              const evt = {
                severity: 'high',
                alert_type: 'BOT_PROBING',
                threat_score: win.count >= 30 ? 85 : 72,
                description: `IDS Watch: High-rate 404 directory/API enumeration (${win.count} misses/min) at ${path}`,
                ip_address: ip,
                metadata: { path, status, method: req.method, misses1m: win.count, userAgent }
              };
              pushSecurityEvent(evt);
              recordSignal({ ...evt, timestamp: new Date().toISOString() });
            }
          }).catch((err) => {
            idsStats.idsErrors += 1;
            idsStats.lastError = `404_counter:${err?.message || 'failed'}`;
          });
        }
      }
    } catch (err) {
      idsStats.idsErrors += 1;
      idsStats.lastError = `ids_finish:${err?.message || 'failed'}`;
    }
  });

  next();
}

export function getIdsTelemetry() {
  return {
    status: 'ACTIVE',
    ...idsStats,
    recentSignals: [...idsStats.recentSignals]
  };
}
