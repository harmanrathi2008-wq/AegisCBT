/**
 * Automated Unit Tests — Audit Log SHA-256 Hash Chain & Institutional Backup/Export
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAuditEntryHash,
  signLogEntry,
  verifyLogChainDetailed
} from '../services/cryptoService.js';
import {
  escapeCsvCell,
  serializeRowsToCsv,
  buildInstitutionalBackupBundle,
  verifyBackupBundle,
  createRestorePlan
} from '../services/backupExportService.js';

function buildValidChain(count = 4, secret = 'unit-test-audit-secret') {
  const logs = [];
  let prevSig = '';
  let prevHash = '';
  for (let i = 1; i <= count; i++) {
    const content = {
      event_type: `EVENT_${i}`,
      description: `Audit entry #${i}`,
      user_id: `00000000-0000-4000-8000-00000000000${i}`,
      ip_address: '198.51.100.10',
      user_agent: 'AegisTest/1.0'
    };
    const signature = signLogEntry(content, prevSig, secret);
    const entryHash = computeAuditEntryHash(content, prevHash);
    logs.push({
      id: `log-${i}`,
      seq_num: i,
      ...content,
      previous_signature: prevSig,
      signature,
      prev_hash: prevHash,
      entry_hash: entryHash,
      created_at: new Date(1_750_000_000_000 + i * 1000).toISOString()
    });
    prevSig = signature;
    prevHash = entryHash;
  }
  return logs;
}

test('audit log hash chain + HMAC signature verifies cleanly and catches mid-chain tampering', () => {
  const secret = 'unit-test-audit-secret';
  const chain = buildValidChain(4, secret);

  const validRes = verifyLogChainDetailed(chain, { secret });
  assert.equal(validRes.isValid, true);
  assert.equal(validRes.hashMismatches, 0);
  assert.equal(validRes.sigMismatches, 0);
  assert.equal(validRes.refMismatches, 0);

  // Tamper with description of record #2
  const tampered = structuredClone(chain);
  tampered[1].description = 'Altered score history';
  const tamperedRes = verifyLogChainDetailed(tampered, { secret });
  assert.equal(tamperedRes.isValid, false);
  assert.ok(tamperedRes.hashMismatches >= 1);
  assert.ok(tamperedRes.sigMismatches >= 1);
  assert.equal(tamperedRes.firstFailedIndex, 1);

  // Deleting record #2 breaks prev_hash and previous_signature continuity at record #3
  const deleted = [chain[0], chain[2], chain[3]];
  const deletedRes = verifyLogChainDetailed(deleted, { secret });
  assert.equal(deletedRes.isValid, false);
  assert.ok(deletedRes.refMismatches >= 1);
  assert.ok(deletedRes.hashMismatches >= 1);
});

test('audit v2 binds created_at and rejects a truncated prefix unless an external anchor is supplied', () => {
  const secret = 'unit-test-audit-v2-secret';
  const rows = [];
  let prevSignature = '';
  let prevHash = '';
  for (let i = 0; i < 3; i++) {
    const content = {
      event_type: `V2_EVENT_${i}`,
      description: `v2 audit entry ${i}`,
      user_id: null,
      ip_address: '198.51.100.11',
      user_agent: 'AegisTest/2.0',
      created_at: new Date(1_760_000_000_000 + i * 1000).toISOString()
    };
    const signature = signLogEntry(content, prevSignature, secret);
    const entryHash = computeAuditEntryHash(content, prevHash);
    rows.push({
      id: `v2-${i}`,
      seq_num: i + 1,
      ...content,
      hash_version: 2,
      previous_signature: prevSignature,
      signature,
      prev_hash: prevHash,
      entry_hash: entryHash
    });
    prevSignature = signature;
    prevHash = entryHash;
  }

  assert.equal(verifyLogChainDetailed(rows, { secret }).isValid, true);
  const backdated = structuredClone(rows);
  backdated[1].created_at = new Date(1_750_000_000_000).toISOString();
  assert.equal(verifyLogChainDetailed(backdated, { secret }).isValid, false);

  const suffix = rows.slice(1);
  assert.equal(verifyLogChainDetailed(suffix, { secret }).isValid, false);
  const anchored = verifyLogChainDetailed(suffix, {
    secret,
    expectedAnchorSignature: rows[0].signature,
    expectedAnchorHash: rows[0].entry_hash
  });
  assert.equal(anchored.isValid, true);
});

test('CSV export neutralizes spreadsheet formula injection (CSV injection)', () => {
  assert.equal(escapeCsvCell('=CMD|\' /C calc\'!A0'), "'=CMD|' /C calc'!A0");
  assert.equal(escapeCsvCell('+2+3'), "'+2+3");
  assert.equal(escapeCsvCell('@SUM(A1:A5)'), "'@SUM(A1:A5)");
  assert.equal(escapeCsvCell('Sharma, Aarav'), '"Sharma, Aarav"');

  const csv = serializeRowsToCsv([
    { name: '=HYPERLINK("http://evil")', score: 88 }
  ]);
  assert.ok(csv.includes("'=HYPERLINK("));
});

test('institutional backup bundle verifies SHA-256 manifest, redacts PII by default, and detects tampering', () => {
  const bundle = buildInstitutionalBackupBundle({
    orgName: 'Demo Academy',
    exportedBy: 'admin@demo.edu',
    includePii: false,
    tables: {
      exams: [{ id: 'ex-1', title: 'Physics Mock' }],
      students: [{ id: 'st-1', application_id: 'APP-1', roll_no: 'R1', full_name: 'Secret Name', email: 'pii@example.edu', status: 'active' }],
      exam_results: [{ id: 'res-1', exam_id: 'ex-1', student_id: 'st-1', total_score: 76 }]
    }
  });

  // PII redacted by default
  assert.equal(bundle.tables.students[0].email, undefined);
  assert.equal(bundle.tables.students[0].full_name, undefined);
  assert.equal(bundle.tables.students[0].pii_redacted, true);

  // Verify passes & restore plan is FK-ordered
  const plan = createRestorePlan(bundle);
  assert.equal(plan.ready, true);
  assert.deepEqual(plan.steps.map((s) => s.table), ['students', 'exams', 'exam_results']);

  // Tampering a score breaks checksum verification
  const tampered = structuredClone(bundle);
  tampered.tables.exam_results[0].total_score = 100;
  const check = verifyBackupBundle(tampered);
  assert.equal(check.valid, false);
  assert.ok(check.errors.some((e) => e.includes('exam_results')));
});
