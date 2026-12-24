/**
 * HRTA AEGIS — Layer 3: Protect Data (DLP Egress "Exit Bag Check" Shield)
 * Outbound response interceptor enforcing zero-bypass Data Loss Prevention:
 *  1. Secret & Credential Leak Prevention (env keys, PEM private keys, DB URIs)
 *  2. Sensitive DB Field Stripping (mfa_secret, password_hash, otp_hash, refresh_token_hash)
 *  3. Unintended Raw Encrypted Envelope Guard (v1:iv:tag:cipher leakage prevention)
 *  4. Stack Trace / Internal Infrastructure Leak Redaction on 5xx errors
 *  5. Bulk PII Exfiltration Velocity Guard (stops automated scraping of student/applicant rows)
 *  6. CSV Formula Injection Neutralization (=, +, -, @, \t, \r prefixes)
 */

import { pushSecurityEvent } from '../services/securityEventQueue.js';
import { distributedIncrWithWindow } from '../services/distributedStore.js';
import { extractRealClientIp } from './blockManager.js';
import { DEFAULT_MAX_OBJECT_DEPTH, isAdminRole, normalizeCanonicalUrlPath } from '../services/securityUtils.js';

const SENSITIVE_FIELD_KEYS = new Set([
  'mfa_secret',
  'totp_secret',
  'totp_uri',
  'otpauth_url',
  'mfa_uri',
  'password_hash',
  'password',
  '_initialpassword',
  'initialpassword',
  'salt',
  'otp',
  'otp_hash',
  'otp_code',
  'otpcode',
  'debug_otp',
  'debugotp',
  'demo_otp',
  'demootp',
  'dev_otp',
  'devotp',
  'test_otp',
  'testotp',
  'verification_code',
  'verificationcode',
  'email_otp',
  'login_otp',
  'secret_key',
  'secretkey',
  'private_key',
  'privatekey',
  'smtp_pass',
  'app_password',
  'resend_api_key',
  'refresh_token_hash',
  'reconnect_token',
  'service_role_key',
  'supabase_service_role_key',
  'super_admin_secret',
  'jwt_secret',
  'audit_secret',
  'server_secret',
  'app_hmac_secret',
  'cloudflare_secret_token',
  'cloudflare_api_token',
  'groq_api_key',
  'cloudinary_api_secret',
  'livekit_api_secret',
  'razorpay_key_secret',
  'razorpay_webhook_secret',
  'cashfree_secret_key',
  'cashfree_webhook_secret',
  'stripe_secret_key',
  'stripe_webhook_secret',
  'webrtc_turn_secret',
  'database_url'
]);

const PRIVATE_KEY_OR_URI_PATTERNS = [
  /-----BEGIN\s+(?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/i,
  /postgres(?:ql)?:\/\/[^:\s"']+:[^@\s"']+@/i,
  /\bsbp_[a-f0-9]{20,}\b/i,
  /\bgsk_[a-zA-Z0-9]{20,}\b/i,
  /\bre_[A-Za-z0-9_]{20,}\b/,
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/,
  /\bwhsec_[A-Za-z0-9]{16,}\b/
];

const CIPHERTEXT_ENVELOPE_RE = /^v\d+:[0-9a-fA-F]{16,}:[0-9a-fA-F]{16,}:[0-9a-fA-F]{8,}$/;
const INTERNAL_ERROR_DIAGNOSTIC_RE = /(?:\bSQLSTATE\b|\bPostgrestException\b|\bPGRST\d{3}\b|\bsyntax error at or near\b|\bpermission denied for (?:table|relation|schema)\b|\b(?:relation|column|schema|table|function)\s+["'`]?[^\s"'`,;]+["'`]?\s+does not exist\b|\bviolates (?:foreign key|unique|check|not-null) constraint\b|\bquery failed\b)/i;
const STACK_TRACE_RE = /\n\s+at\s+(?:async\s+)?[\w$.<>]+\s+\((?:\/|[A-Za-z]:\\|file:\/\/)/;

const dlpStats = {
  responsesChecked: 0,
  secretsBlocked: 0,
  fieldsStripped: 0,
  bulkExfilThrottled: 0,
  csvCellsSanitized: 0,
  dlpErrors: 0,
  lastError: null
};

function getLiveSecretValues(env = process.env) {
  const keys = [
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_SHIELD_SERVICE_ROLE_KEY',
    'SECURITY_SUPABASE_SERVICE_ROLE_KEY',
    'SUPER_ADMIN_SECRET',
    'JWT_SECRET',
    'ADMIN_JWT_SECRET',
    'SERVER_SECRET',
    'AUDIT_SECRET',
    'APP_HMAC_SECRET',
    'GROQ_API_KEY',
    'GEMINI_API_KEY',
    'OPENROUTER_API_KEY',
    'CLOUDINARY_API_SECRET',
    'CLOUDFLARE_SECRET_TOKEN',
    'CLOUDFLARE_API_TOKEN',
    'RAZORPAY_KEY_SECRET',
    'RAZORPAY_WEBHOOK_SECRET',
    'CASHFREE_SECRET_KEY',
    'CASHFREE_WEBHOOK_SECRET',
    'STRIPE_SECRET_KEY',
    'STRIPE_WEBHOOK_SECRET',
    'RESEND_API_KEY',
    'RESEND_API_KEY_OTP',
    'RESEND_API_KEY_SCORECARD',
    'RESEND_API_KEY_RESULT',
    'RESEND_API_KEY_NOTIFICATION',
    'RESEND_API_KEY_ADMIN',
    'RESEND_API_KEY_STUDENT',
    'RESEND_MAIL_API_KEY',
    'RESEND_OTP_API_KEY',
    'LIVEKIT_API_KEY',
    'LIVEKIT_API_SECRET',
    'TURSO_AUTH_TOKEN',
    'TURN_CREDENTIAL',
    'WEBRTC_TURN_CREDENTIAL',
    'WEBRTC_TURN_SECRET',
    'STUDENT_DATA_ENCRYPTION_KEY',
    'STUDENT_DATA_KEY',
    'EXAM_KEY',
    'PAYMENT_KEY',
    'VIDEO_KEY',
    'SESSION_KEY',
    'EXAM_SESSION_SECRET',
    'DATA_ENCRYPTION_KEY',
    'ENCRYPTION_KEY',
    'AEGIS_SECURITY_SALT'
  ];
  return keys
    .map((k) => env[k])
    .filter((v) => typeof v === 'string' && v.trim().length >= 16)
    .map((v) => v.trim());
}

export function sanitizeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/^[\t\r ]*[=+\-@]/.test(str) || /^[\t\r]/.test(str)) {
    dlpStats.csvCellsSanitized += 1;
    return `'${str}`;
  }
  return str;
}

function splitCsvRowRespectingQuotes(line) {
  const cells = [];
  let current = '';
  let inQuotes = false;
  let atFieldStart = true;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
      atFieldStart = false;
    } else if (ch === '"' && atFieldStart) {
      inQuotes = true;
      atFieldStart = false;
    } else if (ch === ',') {
      cells.push(current);
      current = '';
      atFieldStart = true;
    } else {
      current += ch;
      atFieldStart = false;
    }
  }
  cells.push(current);
  return cells;
}

function formatCsvCell(rawValue) {
  const safeVal = rawValue === null || rawValue === undefined ? '' : String(rawValue);
  if (/[",\r\n]/.test(safeVal)) {
    return `"${safeVal.replace(/"/g, '""')}"`;
  }
  return safeVal;
}

export function sanitizeCsvText(csvString) {
  if (typeof csvString !== 'string' || !csvString) return csvString;
  return csvString
    .split(/\r?\n/)
    .map((line, idx) => {
      if (idx === 0 || !line) return line;
      const cells = splitCsvRowRespectingQuotes(line);
      return cells
        .map((cell) => {
          const sanitized = sanitizeCsvCell(cell);
          return formatCsvCell(sanitized);
        })
        .join(',');
    })
    .join('\n');
}

export function countPiiRecords(payload, depth = 0) {
  if (!payload || typeof payload !== 'object' || depth > 5) return 0;
  if (Array.isArray(payload)) {
    let count = 0;
    for (const item of payload) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        if (
          'email' in item ||
          'phone' in item ||
          'aadhaar' in item ||
          'application_number' in item ||
          'application_id' in item ||
          'roll_number' in item ||
          'dob' in item ||
          'date_of_birth' in item ||
          'candidate_name' in item
        ) {
          count += 1;
        }
      }
    }
    return count;
  }
  let total = 0;
  for (const val of Object.values(payload)) {
    if (val && typeof val === 'object') {
      total += countPiiRecords(val, depth + 1);
    }
  }
  return total;
}

/**
 * Inspects & redacts outbound JSON/string payloads before leaving the server.
 * Mutates nothing in-place; returns { sanitized, findings, secretLeakDetected, strippedCount }.
 */
export function inspectAndRedactOutboundPayload(
  payload,
  {
    env = process.env,
    allowRawCiphertext = false,
    isErrorResponse = false,
    depth = 0,
    seen = new WeakSet()
  } = {}
) {
  const liveSecrets = depth === 0 ? getLiveSecretValues(env) : [];
  const findings = [];
  let secretLeakDetected = false;
  let strippedCount = 0;

  const inspectString = (str) => {
    let out = str;
    for (const sec of liveSecrets) {
      if (out.includes(sec)) {
        out = out.split(sec).join('[REDACTED_SECRET]');
        secretLeakDetected = true;
        findings.push('LIVE_SERVER_SECRET_LEAK');
      }
    }
    for (const re of PRIVATE_KEY_OR_URI_PATTERNS) {
      if (re.test(out)) {
        out = out.replace(new RegExp(re.source, 'gi'), '[REDACTED_CREDENTIAL]');
        secretLeakDetected = true;
        findings.push('CREDENTIAL_PATTERN_LEAK');
      }
    }
    if (!allowRawCiphertext && CIPHERTEXT_ENVELOPE_RE.test(out)) {
      out = '[REDACTED_ENCRYPTED_FIELD]';
      strippedCount += 1;
      findings.push('RAW_CIPHERTEXT_EGRESS');
    }
    if (isErrorResponse && STACK_TRACE_RE.test(out)) {
      out = 'An internal error occurred.';
      strippedCount += 1;
      findings.push('STACK_TRACE_REDACTED');
    }
    if (isErrorResponse && INTERNAL_ERROR_DIAGNOSTIC_RE.test(out)) {
      out = 'An internal error occurred.';
      strippedCount += 1;
      findings.push('DATABASE_DIAGNOSTIC_REDACTED');
    }
    return out;
  };

  const walk = (node, currentDepth) => {
    if (node === null || node === undefined) return node;
    if (typeof node === 'string') return inspectString(node);
    if (typeof node !== 'object') return node;
    if (Buffer.isBuffer(node) || node instanceof Date) return node;
    if (currentDepth > DEFAULT_MAX_OBJECT_DEPTH) {
      strippedCount += 1;
      findings.push('MAX_DEPTH_REDACTION');
      return '[REDACTED_DEPTH]';
    }
    if (seen.has(node)) return '[Circular]';
    seen.add(node);

    if (Array.isArray(node)) {
      return node.map((item) => walk(item, currentDepth + 1));
    }

    const cleaned = {};
    for (const [k, v] of Object.entries(node)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
        continue;
      }
      const lowerK = String(k).toLowerCase();
      if (SENSITIVE_FIELD_KEYS.has(lowerK)) {
        strippedCount += 1;
        findings.push(`SENSITIVE_FIELD_${lowerK.toUpperCase()}`);
        continue;
      }
      Object.defineProperty(cleaned, k, {
        value: walk(v, currentDepth + 1),
        enumerable: true,
        writable: true,
        configurable: true
      });
    }
    return cleaned;
  };

  const sanitized = walk(payload, depth);
  return {
    sanitized,
    findings: Array.from(new Set(findings)),
    secretLeakDetected,
    strippedCount
  };
}

export function dlpEgressShieldMiddleware(req, res, next) {
  if (req.method === 'OPTIONS' || req.path === '/api/health' || req.path === '/api/wakeup') {
    return next();
  }

  const reqPath = normalizeCanonicalUrlPath(req.originalUrl || req.path || '/');
  const isCryptoDiagnostic = reqPath.startsWith('/api/admin/security/') || reqPath.startsWith('/api/admin/rotate-keys');
  const origJson = res.json.bind(res);
  const origSend = res.send.bind(res);

  let egressProcessed = false;

  res.json = function dlpWrappedJson(body) {
    if (egressProcessed) return origJson(body);
    egressProcessed = true;
    dlpStats.responsesChecked += 1;

    try {
      const piiCount = countPiiRecords(body);
      const isSuperAdmin = req.role === 'super_admin' || req.role === 'superadmin';
      const maxRecordsPerMin = isSuperAdmin ? 4000 : isAdminRole(req.role) ? 1500 : 350;

      // Asynchronous bulk scraping telemetry + immediate threshold check for large payloads
      if (piiCount >= 25) {
        const actor = req.user?.id || req.realIp || extractRealClientIp(req) || 'anonymous';
        distributedIncrWithWindow(`dlp:pii:${actor}`, 60).then((win) => {
          // Track cumulative count weighted roughly by large pages
          if (win.count * 25 > maxRecordsPerMin) {
            dlpStats.bulkExfilThrottled += 1;
            pushSecurityEvent({
              severity: 'critical',
              alert_type: 'DLP_BULK_EXFILTRATION',
              description: `DLP Egress Alert: High-velocity PII export (${piiCount} rows/req, burst #${win.count}) by ${actor} at ${reqPath}`,
              ip_address: req.realIp || extractRealClientIp(req) || 'unknown',
              metadata: { path: reqPath, piiCount, burstHits: win.count, role: req.role || 'anon', userId: req.user?.id || null }
            });
          }
        }).catch((err) => {
          dlpStats.dlpErrors += 1;
          dlpStats.lastError = `pii_velocity:${err?.message || 'failed'}`;
        });

        if (!isAdminRole(req.role) && piiCount > 350) {
          dlpStats.bulkExfilThrottled += 1;
          req._aegisThreatLogged = true;
          pushSecurityEvent({
            severity: 'critical',
            alert_type: 'DLP_BULK_EXFILTRATION',
            description: `DLP Blocked unauthorized bulk PII egress (${piiCount} records) at ${reqPath}`,
            ip_address: req.realIp || extractRealClientIp(req) || 'unknown',
            metadata: { path: reqPath, piiCount, role: req.role || 'anon', userId: req.user?.id || null }
          });
          res.status(429);
          return origJson({
            error: 'DLP Policy Violation: Bulk data export exceeds authorized threshold.',
            code: 'HRTA_DLP_BULK_BLOCK'
          });
        }
      }

      const { sanitized, findings, secretLeakDetected, strippedCount } = inspectAndRedactOutboundPayload(body, {
        allowRawCiphertext: isCryptoDiagnostic,
        isErrorResponse: res.statusCode >= 400
      });

      if (secretLeakDetected || strippedCount > 0) {
        if (secretLeakDetected) dlpStats.secretsBlocked += 1;
        if (strippedCount > 0) dlpStats.fieldsStripped += strippedCount;

        pushSecurityEvent({
          severity: secretLeakDetected ? 'critical' : 'high',
          alert_type: 'DLP_EGRESS_BLOCK',
          description: `DLP Redacted outbound leak at ${reqPath}: ${findings.join(', ')}`,
          ip_address: req.realIp || extractRealClientIp(req) || 'unknown',
          metadata: {
            path: reqPath,
            findings,
            role: req.role || 'anon',
            userId: req.user?.id || null,
            autoBanExempt: true
          }
        });
      }

      return origJson(sanitized);
    } catch (err) {
      dlpStats.dlpErrors += 1;
      dlpStats.lastError = `json_egress:${err?.message || 'failed'}`;
      dlpStats.secretsBlocked += 1;
      res.status(500);
      return origJson({
        error: 'Internal security egress check failed.',
        code: 'HRTA_DLP_FAILSAFE'
      });
    }
  };

  res.send = function dlpWrappedSend(body) {
    if (egressProcessed) return origSend(body);
    const contentType = String(typeof res.getHeader === 'function' ? (res.getHeader('content-type') || '') : '').toLowerCase();
    const isBinaryMedia = /^(?:image|video|audio|font)\//i.test(contentType) ||
      contentType.includes('application/pdf') ||
      contentType.includes('application/octet-stream') ||
      contentType.includes('application/zip');

    if (Buffer.isBuffer(body) && isBinaryMedia) {
      return origSend(body);
    }

    const effectiveBody = Buffer.isBuffer(body) ? body.toString('utf8') : body;
    const isJsonPayload = contentType.includes('application/json');
    egressProcessed = true;

    try {
      if (typeof effectiveBody === 'string') {
        if (isJsonPayload) {
          try {
            const parsed = JSON.parse(effectiveBody);
            const { sanitized, findings, secretLeakDetected, strippedCount } = inspectAndRedactOutboundPayload(parsed, {
              allowRawCiphertext: isCryptoDiagnostic,
              isErrorResponse: res.statusCode >= 400
            });
            if (secretLeakDetected || strippedCount > 0) {
              if (secretLeakDetected) dlpStats.secretsBlocked += 1;
              if (strippedCount > 0) dlpStats.fieldsStripped += strippedCount;
            }
            const serialized = JSON.stringify(sanitized);
            return origSend(Buffer.isBuffer(body) ? Buffer.from(serialized, 'utf8') : serialized);
          } catch (_) {
            // Fall through to string inspection if body is non-JSON text
          }
        }
        if (contentType.includes('text/csv') || (reqPath.includes('csv') && !contentType.includes('html'))) {
          const csvSafe = sanitizeCsvText(effectiveBody);
          const { sanitized, findings, secretLeakDetected } = inspectAndRedactOutboundPayload(csvSafe, {
            allowRawCiphertext: true,
            isErrorResponse: res.statusCode >= 400
          });
          if (secretLeakDetected) {
            dlpStats.secretsBlocked += 1;
            pushSecurityEvent({
              severity: 'critical',
              alert_type: 'DLP_EGRESS_BLOCK',
              description: `DLP Redacted secret in CSV stream at ${reqPath}: ${findings.join(', ')}`,
              ip_address: req.realIp || extractRealClientIp(req) || 'unknown',
              metadata: { path: reqPath, findings }
            });
          }
          return origSend(Buffer.isBuffer(body) ? Buffer.from(String(sanitized), 'utf8') : sanitized);
        }

        if (reqPath.startsWith('/api/') || Buffer.isBuffer(body)) {
          const { sanitized, findings, secretLeakDetected, strippedCount } = inspectAndRedactOutboundPayload(effectiveBody, {
            allowRawCiphertext: isCryptoDiagnostic,
            isErrorResponse: res.statusCode >= 400
          });
          if (secretLeakDetected || strippedCount > 0) {
            if (secretLeakDetected) dlpStats.secretsBlocked += 1;
            if (strippedCount > 0) dlpStats.fieldsStripped += strippedCount;
            pushSecurityEvent({
              severity: secretLeakDetected ? 'critical' : 'high',
              alert_type: 'DLP_EGRESS_BLOCK',
              description: `DLP Redacted outbound API string leak at ${reqPath}: ${findings.join(', ')}`,
              ip_address: req.realIp || extractRealClientIp(req) || 'unknown',
              metadata: { path: reqPath, findings, autoBanExempt: true }
            });
          }
          return origSend(Buffer.isBuffer(body) ? Buffer.from(String(sanitized), 'utf8') : sanitized);
        }
      }
    } catch (err) {
      dlpStats.dlpErrors += 1;
      dlpStats.lastError = `send_egress:${err?.message || 'failed'}`;
      if (reqPath.startsWith('/api/')) {
        res.status(500);
        return origSend('Internal security egress check failed.');
      }
    }

    return origSend(body);
  };

  next();
}

export function getDlpTelemetry() {
  return {
    status: 'ACTIVE',
    ...dlpStats
  };
}
