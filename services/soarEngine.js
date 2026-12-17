/**
 * HRTA AEGIS — Layer 4: Manage (Autonomous SOC / SOAR Playbook Engine)
 * Central Security Orchestration, Automation & Response dispatcher.
 * Tracks dispatched actions separately from verified completions (bans,
 * session revocations, durable audit persistence, and alert deliveries)
 * and marks degraded multi-instance state when Redis is unavailable.
 */

import { scoreThreatEvent } from './threatScorer.js';
import { BoundedTtlCache, distributedIncrWithWindow, isRedisConfigured } from './distributedStore.js';
import { escapeHtml } from './securityUtils.js';
import { isPrivateOrReservedIp, validateWebhookUrl, verifyWebhookDnsSafety } from './outboundWebhookService.js';

const MAX_RECENT_PLAYBOOKS = 40;
const alertCooldownCache = new BoundedTtlCache({ maxEntries: 5000, defaultTtlMs: 10 * 60 * 1000 });
const strikeFallbackCache = new BoundedTtlCache({ maxEntries: 10_000, defaultTtlMs: 10 * 60 * 1000 });

const soarTelemetry = {
  eventsEvaluated: 0,
  playbooksTriggered: 0,
  autoBansDispatched: 0,
  autoBansSucceeded: 0,
  autoBansFailed: 0,
  sessionRevocationsDispatched: 0,
  sessionsRevoked: 0,
  sessionRevocationsFailed: 0,
  auditEntriesDispatched: 0,
  auditEntriesPersisted: 0,
  auditEntriesFailed: 0,
  alertsDispatched: 0,
  alertsDelivered: 0,
  alertsFailed: 0,
  webhookAlertsSent: 0,
  webhookAlertsFailed: 0,
  multiStrikeEscalations: 0,
  degradedMultiInstanceFallback: false,
  playbookErrors: 0,
  lastError: null,
  recentPlaybooks: []
};

let soarHooks = {
  banIpFn: null,
  revokeUserSessionFn: null,
  auditLogFn: null,
  sendAlertFn: null
};

export function registerSoarActionHooks(hooks = {}) {
  soarHooks = {
    ...soarHooks,
    ...hooks
  };
}

function recordPlaybookExecution(entry) {
  soarTelemetry.playbooksTriggered += 1;
  soarTelemetry.recentPlaybooks.unshift({
    ...entry,
    executedAt: new Date().toISOString()
  });
  if (soarTelemetry.recentPlaybooks.length > MAX_RECENT_PLAYBOOKS) {
    soarTelemetry.recentPlaybooks.length = MAX_RECENT_PLAYBOOKS;
  }
}

function isProtectedLocalIp(ip) {
  if (!ip) return true;
  const clean = String(ip).replace(/^\[|\]$/g, '').replace(/^::ffff:/i, '').trim();
  if (!clean || clean.toLowerCase() === 'unknown') return true;
  return isPrivateOrReservedIp(clean);
}

async function dispatchWebhookAlert(scored) {
  const webhookUrl = String(process.env.SOAR_ALERT_WEBHOOK_URL || '').trim();
  if (!webhookUrl) return false;

  const urlCheck = validateWebhookUrl(webhookUrl);
  if (!urlCheck.valid) {
    soarTelemetry.webhookAlertsFailed += 1;
    soarTelemetry.lastError = `webhook_ssrf:${urlCheck.reason}`;
    return false;
  }

  const dnsSafe = await verifyWebhookDnsSafety(urlCheck.hostname);
  if (!dnsSafe) {
    soarTelemetry.webhookAlertsFailed += 1;
    soarTelemetry.lastError = 'webhook_ssrf:private_or_unresolvable_dns';
    return false;
  }

  const dedupeKey = `webhook:${scored.alert_type}:${scored.ip_address}`;
  if (alertCooldownCache.has(dedupeKey)) return false;
  alertCooldownCache.set(dedupeKey, true);

  try {
    const resp = await fetch(urlCheck.normalizedUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'HRTA_AEGIS_SOAR',
        severity: scored.severity,
        threat_score: scored.threat_score,
        alert_type: scored.alert_type,
        mitre: `${scored.mitre_tactic}/${scored.mitre_technique}`,
        ip_address: scored.ip_address,
        description: scored.description,
        timestamp: scored.created_at
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(4000)
    });
    if (resp && resp.ok) {
      soarTelemetry.webhookAlertsSent += 1;
      return true;
    }
    soarTelemetry.webhookAlertsFailed += 1;
    soarTelemetry.lastError = `webhook_http_${resp?.status || 'err'}`;
    return false;
  } catch (err) {
    soarTelemetry.webhookAlertsFailed += 1;
    soarTelemetry.lastError = `webhook:${err?.message || 'failed'}`;
    return false;
  }
}

function dispatchBanAction(banIpFn, ip, reason, durationMinutes) {
  soarTelemetry.autoBansDispatched += 1;
  Promise.resolve(banIpFn(ip, reason, durationMinutes))
    .then((ok) => {
      if (ok === true) {
        soarTelemetry.autoBansSucceeded += 1;
      } else {
        soarTelemetry.autoBansFailed += 1;
        soarTelemetry.lastError = 'banIpFn_returned_false';
      }
    })
    .catch((err) => {
      soarTelemetry.autoBansFailed += 1;
      soarTelemetry.lastError = `ban:${err?.message || 'failed'}`;
    });
}

/**
 * Evaluates a raw security event against autonomous SOAR playbooks immediately.
 * Safe to invoke inside pushSecurityEvent() (never throws or blocks request path).
 */
export async function evaluateSoarPlaybook(rawEvent, hooksOverride = null) {
  if (!rawEvent || rawEvent._soarHandled) return null;

  const activeHooks = hooksOverride ? { ...soarHooks, ...hooksOverride } : soarHooks;
  const scored = scoreThreatEvent(rawEvent);
  soarTelemetry.eventsEvaluated += 1;

  const actionsTaken = [];
  const ip = scored.ip_address;
  const meta = rawEvent.metadata || scored.raw_metadata || {};
  const eventPath = String(meta?.path || rawEvent?.endpoint || '').split('?')[0].toLowerCase();
  // Protect shared school/coaching NAT exam halls from collateral IP bans caused by single-student anomalies
  const isExamOrStudentNatSafePath = (
    eventPath.startsWith('/api/student/exams/') ||
    eventPath === '/api/submit-exam' ||
    eventPath === '/api/exam-heartbeat' ||
    eventPath === '/api/session-heartbeat' ||
    eventPath.startsWith('/api/proctoring/') ||
    eventPath.startsWith('/api/subjective-paper/') ||
    eventPath === '/api/student/login' ||
    eventPath === '/api/send-student-otp' ||
    eventPath === '/api/verify-otp'
  );
  const ipAutoBanExempt = Boolean(meta?.autoBanExempt || isExamOrStudentNatSafePath);

  try {
    // Playbook 1: Instant Edge Containment (Critical Score >= 85 for explicit attacks / canary / zero-day)
    const isCriticalContainment =
      scored.threat_score >= 85 &&
      !ipAutoBanExempt &&
      scored.alert_type !== 'IP_BANNED' &&
      scored.alert_type !== 'BLOCKED_IP_ATTEMPT' &&
      scored.alert_type !== 'DLP_EGRESS_BLOCK' &&
      scored.alert_type !== 'AI_ANOMALY_HIGH' &&
      scored.alert_type !== 'AI_ANOMALY_ELEVATED';

    if (isCriticalContainment && !isProtectedLocalIp(ip) && typeof activeHooks.banIpFn === 'function') {
      actionsTaken.push('AUTO_BAN_IP');
      dispatchBanAction(
        activeHooks.banIpFn,
        ip,
        `SOAR Auto-Contain [${scored.alert_type} score=${scored.threat_score}]`,
        1440
      );
    }

    // Playbook 2: Session Token Neutralization (Session Hijack / Bulk Exfiltration only)
    const shouldRevokeSession =
      scored.alert_type === 'SESSION_HIJACK_FLAGGED' ||
      scored.alert_type === 'DLP_BULK_EXFILTRATION';

    if (shouldRevokeSession && typeof activeHooks.revokeUserSessionFn === 'function') {
      actionsTaken.push('REVOKE_SESSION_TOKEN');
      soarTelemetry.sessionRevocationsDispatched += 1;
      Promise.resolve(
        activeHooks.revokeUserSessionFn({
          userId: meta?.userId || rawEvent.userId || null,
          tokenHash: meta?.tokenHash || null,
          reason: `SOAR Containment: ${scored.alert_type}`
        })
      )
        .then((result) => {
          if (result === true || result?.ok === true) {
            soarTelemetry.sessionsRevoked += 1;
          } else {
            soarTelemetry.sessionRevocationsFailed += 1;
            soarTelemetry.lastError = result?.error || 'session_revocation_incomplete';
          }
        })
        .catch((err) => {
          soarTelemetry.sessionRevocationsFailed += 1;
          soarTelemetry.lastError = `session_revoke:${err?.message || 'failed'}`;
        });
    }

    // Playbook 3: Multi-Strike Correlation Escalation (5+ medium/high attack alerts in 10m -> Auto-Ban)
    if (
      !actionsTaken.includes('AUTO_BAN_IP') &&
      !isProtectedLocalIp(ip) &&
      !ipAutoBanExempt &&
      scored.threat_score >= 50 &&
      scored.alert_type !== 'BLOCKED_IP_ATTEMPT' &&
      scored.alert_type !== 'IP_BANNED' &&
      scored.alert_type !== 'DLP_EGRESS_BLOCK' &&
      scored.alert_type !== 'AI_ANOMALY_ELEVATED' &&
      scored.alert_type !== 'AI_ANOMALY_HIGH'
    ) {
      let strikeWin = null;
      if (isRedisConfigured()) {
        strikeWin = await distributedIncrWithWindow(`soar:strikes:${ip}`, 600).catch((err) => {
          soarTelemetry.degradedMultiInstanceFallback = true;
          soarTelemetry.lastError = `redis_strikes:${err?.message || 'failed'}`;
          return null;
        });
      } else {
        soarTelemetry.degradedMultiInstanceFallback = true;
      }

      const localCount = (strikeFallbackCache.get(ip) || 0) + 1;
      strikeFallbackCache.set(ip, localCount);
      const isGlobalCount = Boolean(strikeWin && strikeWin.backend === 'redis');
      if (!isGlobalCount) {
        soarTelemetry.degradedMultiInstanceFallback = true;
      }
      const strikeCount = strikeWin?.count || localCount;

      if (strikeCount >= 5 && typeof activeHooks.banIpFn === 'function') {
        actionsTaken.push(isGlobalCount ? 'MULTI_STRIKE_ESCALATION_BAN' : 'MULTI_STRIKE_LOCAL_FALLBACK_BAN');
        soarTelemetry.multiStrikeEscalations += 1;
        dispatchBanAction(
          activeHooks.banIpFn,
          ip,
          `SOAR Multi-Strike Escalation (${strikeCount} alerts in 10m, scope=${isGlobalCount ? 'global' : 'local_degraded'})`,
          720
        );
      }
    }

    // Playbook 4: Tamper-Evident Audit Log + Deduplicated Incident Dispatch for High/Critical
    if (scored.threat_score >= 70) {
      if (typeof activeHooks.auditLogFn === 'function') {
        actionsTaken.push('SIGNED_AUDIT_ENTRY');
        soarTelemetry.auditEntriesDispatched += 1;
        Promise.resolve(
          activeHooks.auditLogFn(`SOAR_${scored.alert_type}`, scored.description, meta?.userId || null, ip)
        )
          .then((ok) => {
            if (ok !== false) {
              soarTelemetry.auditEntriesPersisted += 1;
            } else {
              soarTelemetry.auditEntriesFailed += 1;
              soarTelemetry.lastError = 'audit_persist_returned_false';
            }
          })
          .catch((err) => {
            soarTelemetry.auditEntriesFailed += 1;
            soarTelemetry.lastError = `audit:${err?.message || 'failed'}`;
          });
      }

      if (scored.threat_score >= 85) {
        const alertDedupeKey = `alert:${scored.alert_type}:${ip}`;
        if (!alertCooldownCache.has(alertDedupeKey)) {
          alertCooldownCache.set(alertDedupeKey, true);
          dispatchWebhookAlert(scored);
          if (typeof activeHooks.sendAlertFn === 'function') {
            actionsTaken.push('DISPATCH_ADMIN_ALERT');
            soarTelemetry.alertsDispatched += 1;
            Promise.resolve(
              activeHooks.sendAlertFn({
                title: `${scored.alert_type} (Score ${scored.threat_score})`,
                description: escapeHtml(`${scored.description} | Source IP: ${ip} | MITRE: ${scored.mitre_tactic}/${scored.mitre_technique}`)
              })
            )
              .then((ok) => {
                if (ok !== false) {
                  soarTelemetry.alertsDelivered += 1;
                } else {
                  soarTelemetry.alertsFailed += 1;
                  soarTelemetry.lastError = 'alert_delivery_returned_false';
                }
              })
              .catch((err) => {
                soarTelemetry.alertsFailed += 1;
                soarTelemetry.lastError = `alert:${err?.message || 'failed'}`;
              });
          }
        }
      }
    }

    if (actionsTaken.length > 0) {
      recordPlaybookExecution({
        alert_type: scored.alert_type,
        severity: scored.severity,
        threat_score: scored.threat_score,
        ip_address: ip,
        mitre: `${scored.mitre_tactic}/${scored.mitre_technique}`,
        actions: actionsTaken
      });
    }
  } catch (err) {
    soarTelemetry.playbookErrors += 1;
    soarTelemetry.lastError = `playbook:${err?.message || 'failed'}`;
  }

  return { scored, actionsTaken };
}

export function getSoarTelemetry() {
  return {
    status: soarTelemetry.degradedMultiInstanceFallback ? 'DEGRADED_LOCAL_CORRELATION' : 'ACTIVE',
    ...soarTelemetry,
    recentPlaybooks: [...soarTelemetry.recentPlaybooks]
  };
}
