/**
 * AegisCBT — Institutional Backup, Export & Restore Verification Service
 * Provides schools and coaching institutes with:
 *  - Deterministic JSON backup snapshots with SHA-256 integrity manifests
 *  - Safe CSV export for exam results & proctoring review summaries (with formula-injection neutralization)
 *  - Offline backup integrity verification and restore dry-run validation
 */

import crypto from 'crypto';

const CSV_FORMULA_PREFIXES = ['=', '+', '-', '@', '\t', '\r'];

function getBackupSigningSecret(explicitSecret = undefined) {
  if (explicitSecret !== undefined) return String(explicitSecret || '').trim();
  if (process.env.NODE_ENV === 'production') {
    return String(process.env.BACKUP_SIGNING_SECRET || '').trim();
  }
  return String(
    process.env.BACKUP_SIGNING_SECRET ||
    process.env.APP_HMAC_SECRET ||
    process.env.SERVER_SECRET ||
    ''
  ).trim();
}

function computeManifestHmac(manifestCore, secret) {
  return `v1:${crypto.createHmac('sha256', secret).update(JSON.stringify(manifestCore)).digest('hex')}`;
}

function safeDigestEqual(actualHex, expectedHex) {
  if (typeof actualHex !== 'string' || typeof expectedHex !== 'string' || !/^[a-f0-9]{64}$/i.test(actualHex) || !/^[a-f0-9]{64}$/i.test(expectedHex)) {
    return false;
  }
  const actual = Buffer.from(actualHex, 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/**
 * Neutralizes spreadsheet formula injection (CSV Injection / DDE) and applies RFC-4180 quoting.
 */
export function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  let str = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (str.length > 0 && CSV_FORMULA_PREFIXES.includes(str[0])) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Converts an array of row objects into a safe RFC-4180 CSV string.
 */
export function serializeRowsToCsv(rows = [], columns = null) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const headers = Array.isArray(columns) && columns.length > 0
    ? columns
    : (safeRows.length > 0 ? Object.keys(safeRows[0]) : []);

  if (headers.length === 0) return '';

  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of safeRows) {
    const line = headers.map((col) => escapeCsvCell(row?.[col])).join(',');
    lines.push(line);
  }
  return lines.join('\r\n');
}

/**
 * Computes a deterministic SHA-256 digest of a JSON-serializable table dataset.
 */
export function computeTableChecksum(rows = []) {
  const canonical = JSON.stringify(Array.isArray(rows) ? rows : []);
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

/**
 * Builds a verifiable institutional backup bundle with per-table SHA-256 checksums
 * and an overall manifest hash.
 */
export function buildInstitutionalBackupBundle({
  orgName = 'AegisCBT',
  exportedBy = 'system',
  exportedAt = new Date().toISOString(),
  includePii = false,
  tables = {},
  signingSecret = undefined
} = {}) {
  const normalizedTables = {};
  const tableChecksums = {};
  const rowCounts = {};

  const sortedTableNames = Object.keys(tables).sort();
  for (const tableName of sortedTableNames) {
    let rows = Array.isArray(tables[tableName]) ? tables[tableName] : [];
    if (!includePii && tableName === 'students') {
      rows = rows.map((row) => ({
        id: row.id,
        application_id: row.application_id,
        roll_no: row.roll_no,
        status: row.status,
        created_at: row.created_at,
        pii_redacted: true
      }));
    }
    if (!includePii && tableName === 'questions') {
      rows = rows.map((row) => {
        const { correct_answer: _ca, explanation: _exp, ...safeQuestion } = row || {};
        return {
          ...safeQuestion,
          answer_redacted: true
        };
      });
    }
    if (tableName === 'admins') {
      const secretFields = new Set(['mfa_secret', 'totp_secret', 'password_hash', 'password', 'refresh_token_hash']);
      rows = rows.map((row) => Object.fromEntries(
        Object.entries(row || {}).filter(([key]) => !secretFields.has(key.toLowerCase()))
      ));
    }
    normalizedTables[tableName] = rows;
    rowCounts[tableName] = rows.length;
    tableChecksums[tableName] = computeTableChecksum(rows);
  }

  const manifestCore = {
    schemaVersion: '1.0.0',
    orgName,
    exportedBy,
    exportedAt,
    includePii: Boolean(includePii),
    rowCounts,
    tableChecksums
  };

  const manifestSha256 = crypto
    .createHash('sha256')
    .update(JSON.stringify(manifestCore))
    .digest('hex');

  const secret = getBackupSigningSecret(signingSecret);

  return {
    manifest: {
      ...manifestCore,
      manifestSha256,
      ...(secret ? { manifestHmac: computeManifestHmac(manifestCore, secret) } : {})
    },
    tables: normalizedTables
  };
}

/**
 * Verifies a backup bundle's manifest hash and every table's SHA-256 checksum
 * before allowing a restore operation.
 */
export function verifyBackupBundle(bundle) {
  if (!bundle || typeof bundle !== 'object' || !bundle.manifest || typeof bundle.manifest !== 'object' || !bundle.tables || typeof bundle.tables !== 'object' || Array.isArray(bundle.tables)) {
    return { valid: false, errors: ['Missing manifest or tables object in backup bundle.'] };
  }

  const errors = [];
  const { manifest, tables } = bundle;
  const { manifestSha256, manifestHmac, ...manifestCore } = manifest;

  const expectedManifestHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(manifestCore))
    .digest('hex');

  if (!safeDigestEqual(manifestSha256, expectedManifestHash)) {
    errors.push('Manifest SHA-256 mismatch — backup metadata may have been modified.');
  }

  const signingSecret = getBackupSigningSecret();
  if (signingSecret) {
    const expectedHmac = computeManifestHmac(manifestCore, signingSecret);
    const [version, actualHex] = String(manifestHmac || '').split(':', 2);
    const expectedHex = expectedHmac.slice('v1:'.length);
    if (version !== 'v1' || !safeDigestEqual(actualHex, expectedHex)) {
      errors.push('Manifest HMAC is missing or invalid.');
    }
  } else if (process.env.NODE_ENV === 'production') {
    errors.push('Backup signing secret is required in production to verify bundle authenticity.');
  } else if (manifestHmac) {
    errors.push('Manifest HMAC cannot be verified because no backup signing secret is configured.');
  }

  const expectedChecksums = manifest.tableChecksums || {};
  const expectedCounts = manifest.rowCounts || {};

  for (const tableName of Object.keys(tables)) {
    if (!Object.prototype.hasOwnProperty.call(expectedChecksums, tableName)) {
      errors.push(`Unverified table "${tableName}" is present without a manifest checksum.`);
    }
  }

  for (const [tableName, expectedHash] of Object.entries(expectedChecksums)) {
    const rows = tables[tableName];
    if (!Array.isArray(rows)) {
      errors.push(`Table "${tableName}" is missing or not an array.`);
      continue;
    }
    if (expectedCounts[tableName] !== undefined && rows.length !== expectedCounts[tableName]) {
      errors.push(`Table "${tableName}" row count mismatch (expected ${expectedCounts[tableName]}, found ${rows.length}).`);
    }
    const actualHash = computeTableChecksum(rows);
    if (!safeDigestEqual(actualHash, expectedHash)) {
      errors.push(`Table "${tableName}" SHA-256 checksum mismatch.`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    tableSummary: Object.entries(tables).map(([name, rows]) => ({
      table: name,
      rows: Array.isArray(rows) ? rows.length : 0
    }))
  };
}

/**
 * Generates an ordered, foreign-key-safe restore plan (dry-run) from a verified backup bundle.
 */
export const RESTORE_TABLE_ORDER = [
  'plans',
  'institutes',
  'teachers',
  'admins',
  'students',
  'batches',
  'batch_vouchers',
  'batch_payment_orders',
  'batch_voucher_redemptions',
  'payment_ledger_events',
  'payment_webhook_deliveries',
  'student_batch_enrollments',
  'batch_students',
  'batch_policies',
  'student_ai_quotas',
  'student_policy_overrides',
  'student_applications',
  'student_attendance',
  'batch_announcements',
  'batch_study_materials',
  'batch_doubts',
  'batch_certificates',
  'study_materials',
  'announcements',
  'system_policies',
  'exams',
  'exam_sections',
  'questions',
  'question_options',
  'exam_assignments',
  'exam_batch_access',
  'personal_assignments',
  'exam_late_requests',
  'exam_outage_events',
  'exam_proctoring_settings',
  'proctoring_policies',
  'exam_results',
  'exam_draft_versions',
  'scorecard_tokens',
  'certificates',
  'exam_sessions',
  'webrtc_signaling_state',
  'proctoring_sessions',
  'proctoring_events',
  'proctoring_evidence',
  'proctoring_incidents',
  'proctoring_reviews',
  'proctor_locks',
  'proctor_snapshots',
  'proctor_face_snapshots',
  'candidate_consents',
  'outbound_webhook_endpoints',
  'forensic_watermarks',
  'forensic_leak_incidents',
  'tasks',
  'support_tickets',
  'notification_outbox',
  'signed_audit_logs',
  'signed_audit_checkpoints'
];

export function createRestorePlan(bundle) {
  const verification = verifyBackupBundle(bundle);
  if (!verification.valid) {
    return { ready: false, verification, steps: [] };
  }

  const presentTables = Object.keys(bundle.tables || {});
  const ordered = [
    ...RESTORE_TABLE_ORDER.filter((t) => presentTables.includes(t)),
    ...presentTables.filter((t) => !RESTORE_TABLE_ORDER.includes(t)).sort()
  ];

  const steps = ordered.map((table, idx) => ({
    step: idx + 1,
    table,
    rowCount: Array.isArray(bundle.tables[table]) ? bundle.tables[table].length : 0,
    mode: table === 'signed_audit_logs' ? 'append_only_verify_chain' : 'upsert_by_id'
  }));

  return {
    ready: true,
    verification,
    steps
  };
}

export default {
  escapeCsvCell,
  serializeRowsToCsv,
  computeTableChecksum,
  buildInstitutionalBackupBundle,
  verifyBackupBundle,
  createRestorePlan
};
