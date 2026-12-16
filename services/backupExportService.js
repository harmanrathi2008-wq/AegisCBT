/**
 * AegisCBT — Institutional Backup, Export & Restore Verification Service
 * ======================================================================
 * Provides schools and coaching institutes with:
 *  - Deterministic JSON backup snapshots with SHA-256 integrity manifests
 *  - Safe CSV export for exam results & proctoring review summaries (with formula-injection neutralization)
 *  - Offline backup integrity verification and restore dry-run validation
 */

import crypto from 'crypto';

const CSV_FORMULA_PREFIXES = ['=', '+', '-', '@', '\t', '\r'];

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
  tables = {}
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

  return {
    manifest: {
      ...manifestCore,
      manifestSha256
    },
    tables: normalizedTables
  };
}

/**
 * Verifies a backup bundle's manifest hash and every table's SHA-256 checksum
 * before allowing a restore operation.
 */
export function verifyBackupBundle(bundle) {
  if (!bundle || typeof bundle !== 'object' || !bundle.manifest || !bundle.tables) {
    return { valid: false, errors: ['Missing manifest or tables object in backup bundle.'] };
  }

  const errors = [];
  const { manifest, tables } = bundle;
  const { manifestSha256, ...manifestCore } = manifest;

  const expectedManifestHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(manifestCore))
    .digest('hex');

  if (manifestSha256 !== expectedManifestHash) {
    errors.push('Manifest SHA-256 mismatch — backup metadata may have been modified.');
  }

  const expectedChecksums = manifest.tableChecksums || {};
  const expectedCounts = manifest.rowCounts || {};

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
    if (actualHash !== expectedHash) {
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
const RESTORE_TABLE_ORDER = [
  'admins',
  'students',
  'batches',
  'student_batch_enrollments',
  'exams',
  'questions',
  'exam_batch_access',
  'personal_assignments',
  'exam_results',
  'proctoring_events',
  'proctor_locks',
  'signed_audit_logs'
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
