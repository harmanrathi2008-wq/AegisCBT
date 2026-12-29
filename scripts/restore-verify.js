#!/usr/bin/env node
/**
 * AegisCBT — Backup Verification & Restore Dry-Run CLI
 * Verifies a backup snapshot's SHA-256 manifest, per-table checksums, and audit log
 * hash-chain integrity, then prints an ordered foreign-key-safe restore plan.
 *
 * Usage:
 *   node scripts/restore-verify.js --file=./backups/snapshot.json
 */

import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { verifyBackupBundle, createRestorePlan } from '../services/backupExportService.js';
import { verifyLogChainDetailed } from '../services/cryptoService.js';

dotenv.config();

const args = process.argv.slice(2);
const fileArg = args.find((a) => a.startsWith('--file='));
if (!fileArg) {
  console.error('Usage: node scripts/restore-verify.js --file=./backups/snapshot.json');
  process.exit(1);
}

const targetPath = path.resolve(fileArg.slice('--file='.length));
if (!fs.existsSync(targetPath)) {
  console.error(`Error: Backup file not found at ${targetPath}`);
  process.exit(1);
}

const raw = fs.readFileSync(targetPath, 'utf8');
const bundle = JSON.parse(raw);

const plan = createRestorePlan(bundle);
if (!plan.ready) {
  console.error('Backup integrity verification FAILED:');
  for (const err of plan.verification.errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

const auditLogs = bundle.tables?.signed_audit_logs || [];
if (auditLogs.length > 0) {
  const chainResult = verifyLogChainDetailed(auditLogs, { allowEmpty: true });
  console.log(`Audit log hash-chain check: ${chainResult.isValid ? 'INTACT' : 'BROKEN'} (${chainResult.totalRecords} records, hashMismatches=${chainResult.hashMismatches}, sigMismatches=${chainResult.sigMismatches})`);
  if (!chainResult.isValid) {
    console.error('Audit log chain verification failed. Restore validation is blocked.');
    process.exit(1);
  }
}

console.log('Backup integrity verification PASSED.');
console.log(`Manifest SHA-256: ${bundle.manifest.manifestSha256}`);
console.log('Ordered Restore Plan (Dry Run):');
for (const step of plan.steps) {
  console.log(`  ${step.step}. ${step.table} (${step.rowCount} rows) -> ${step.mode}`);
}
