/**
 * HRTA Shield — Threat Scorer & MITRE ATT&CK Mapping Engine
 * ========================================================
 * Evaluates security events, calculates a quantitative 0-100 threat score,
 * and maps events to MITRE ATT&CK tactics, techniques, and categories.
 */

import crypto from 'crypto';

const MITRE_MAPPINGS = {
  SQLI: { tactic: 'TA0001', technique: 'T1190', category: 'INJECTION_ATTACK', baseScore: 92 },
  SQL_INJECTION: { tactic: 'TA0001', technique: 'T1190', category: 'INJECTION_ATTACK', baseScore: 92 },
  XSS: { tactic: 'TA0001', technique: 'T1190', category: 'XSS_ATTACK', baseScore: 80 },
  XSS_ATTACK: { tactic: 'TA0001', technique: 'T1190', category: 'XSS_ATTACK', baseScore: 80 },
  COMMAND_INJECTION: { tactic: 'TA0002', technique: 'T1059', category: 'COMMAND_EXECUTION', baseScore: 95 },
  PATH_TRAVERSAL: { tactic: 'TA0001', technique: 'T1083', category: 'RECONNAISSANCE', baseScore: 85 },
  BOT_SCANNER_ATTACK: { tactic: 'TA0043', technique: 'T1595', category: 'AUTOMATED_SCANNER', baseScore: 88 },
  CANARY_HONEYPOT_TRIGGERED: { tactic: 'TA0043', technique: 'T1595', category: 'CANARY_HONEYPOT', baseScore: 98 },
  AI_LABYRINTH_TRAP: { tactic: 'TA0043', technique: 'T1592', category: 'SCRAPER_TRAP', baseScore: 65 },
  BRUTE_FORCE: { tactic: 'TA0006', technique: 'T1110', category: 'AUTHENTICATION_ABUSE', baseScore: 80 },
  AUTH_BRUTE_FORCE: { tactic: 'TA0006', technique: 'T1110', category: 'AUTHENTICATION_ABUSE', baseScore: 82 },
  BOT_PROBING: { tactic: 'TA0043', technique: 'T1595', category: 'BOT_ACTIVITY', baseScore: 72 },
  PROBING_ATTEMPT: { tactic: 'TA0043', technique: 'T1595', category: 'BOT_ACTIVITY', baseScore: 72 },
  WAF_ALERT: { tactic: 'TA0001', technique: 'T1190', category: 'WAF_RULE_VIOLATION', baseScore: 70 },
  WAF_DYNAMIC_RULE: { tactic: 'TA0001', technique: 'T1190', category: 'WAF_RULE_VIOLATION', baseScore: 85 },
  IP_BANNED: { tactic: 'TA0005', technique: 'T1562', category: 'IP_REPUTATION_BAN', baseScore: 95 },
  BLOCKED_IP_ATTEMPT: { tactic: 'TA0001', technique: 'T1190', category: 'BANNED_IP_TRAFFIC', baseScore: 85 },
  DLP_EGRESS_BLOCK: { tactic: 'TA0010', technique: 'T1041', category: 'DATA_EXFILTRATION', baseScore: 96 },
  DLP_BULK_EXFILTRATION: { tactic: 'TA0010', technique: 'T1020', category: 'BULK_DATA_SCRAPING', baseScore: 90 },
  SESSION_HIJACK_FLAGGED: { tactic: 'TA0006', technique: 'T1539', category: 'SESSION_HIJACKING', baseScore: 92 },
  AI_ZERO_DAY_DETECTED: { tactic: 'TA0001', technique: 'T1190', category: 'AI_ZERO_DAY', baseScore: 94 },
  AI_ANOMALY_HIGH: { tactic: 'TA0043', technique: 'T1110', category: 'BEHAVIORAL_ANOMALY', baseScore: 86 },
  AI_ANOMALY_ELEVATED: { tactic: 'TA0043', technique: 'T1595', category: 'BEHAVIORAL_ANOMALY', baseScore: 65 },
  CSRF_VALIDATION_FAILED: { tactic: 'TA0001', technique: 'T1190', category: 'CSRF_ABUSE', baseScore: 75 },
  HMAC_VALIDATION_FAILED: { tactic: 'TA0001', technique: 'T1550', category: 'INTEGRITY_TAMPERING', baseScore: 82 },
  ORIGIN_VALIDATION_FAILED: { tactic: 'TA0001', technique: 'T1190', category: 'ORIGIN_SPOOFING', baseScore: 72 },
  CSP_VIOLATION_REPORTED: { tactic: 'TA0001', technique: 'T1190', category: 'CSP_VIOLATION', baseScore: 55 },
  IDS_HTTP_ANOMALY: { tactic: 'TA0043', technique: 'T1595', category: 'HTTP_RECON_ANOMALY', baseScore: 50 }
};

/**
 * Computes SHA-256 hash of an IP string for privacy-conscious indexing
 */
export function hashIpAddress(ip) {
  if (!ip) return '0000000000000000000000000000000000000000000000000000000000000000';
  const cleanIp = String(ip).replace(/^::ffff:/, '').trim();
  return crypto.createHash('sha256').update(cleanIp).digest('hex');
}

/**
 * Scores a threat event and enriches it with MITRE ATT&CK taxonomy
 */
export function scoreThreatEvent(event) {
  const alertType = String(event?.alert_type || event?.eventType || 'WAF_ALERT').toUpperCase();
  const mapping = MITRE_MAPPINGS[alertType] || MITRE_MAPPINGS.WAF_ALERT;

  let threatScore = Number.isFinite(Number(event?.threat_score)) ? Number(event.threat_score) : mapping.baseScore;

  // Clamp threat score between 0 and 100
  threatScore = Math.max(0, Math.min(100, threatScore));

  let severity = 'medium';
  if (threatScore >= 85) severity = 'critical';
  else if (threatScore >= 70) severity = 'high';
  else if (threatScore >= 40) severity = 'medium';
  else severity = 'low';

  const ip = String(event?.ip_address || event?.ip || '0.0.0.0').replace(/^::ffff:/, '').trim();

  return {
    threat_score: threatScore,
    severity,
    alert_type: alertType,
    attack_category: event?.attack_category || mapping.category,
    mitre_tactic: event?.mitre_tactic || mapping.tactic,
    mitre_technique: event?.mitre_technique || mapping.technique,
    description: event?.description || event?.message || 'Security Event Detected',
    ip_address: ip,
    ip_hash: hashIpAddress(ip),
    raw_metadata: event?.metadata || event?.raw_metadata || { path: event?.path, userAgent: event?.userAgent },
    created_at: event?.created_at || new Date().toISOString()
  };
}
