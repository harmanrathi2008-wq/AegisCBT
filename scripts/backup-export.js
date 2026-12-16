#!/usr/bin/env node
/**
 * AegisCBT — Institutional Backup & Export CLI
 * ============================================
 * Exports a verified JSON snapshot (with SHA-256 table checksums + manifest hash)
 * and optional RFC-4180 CSV exam result sheets from Supabase.
 *
 * Usage:
 *   node scripts/backup-export.js --out=./backups/snapshot.json
 *   node scripts/backup-export.js --out=./backups/snapshot.json --include-pii
 */

import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { buildInstitutionalBackupBundle } from '../services/backupExportService.js';

dotenv.config();

const args = process.argv.slice(2);
const outArg = args.find((a) => a.startsWith('--out='));
const includePii = args.includes('--include-pii');
const outPath = path.resolve(
  outArg ? outArg.slice('--out='.length) : `backups/aegiscbt-backup-${new Date().toISOString().slice(0, 10)}.json`
);

const supabaseUrl = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceRoleKey) {
  console.error('Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env to run backup-export.');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceRoleKey);

const TABLES = [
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

async function run() {
  const tables = {};
  for (const table of TABLES) {
    const { data, error } = await supabase.from(table).select('*').limit(50000);
    if (error) {
      console.warn(`[backup-export] Skipping ${table}: ${error.message}`);
      tables[table] = [];
    } else {
      tables[table] = data || [];
    }
  }

  const bundle = buildInstitutionalBackupBundle({
    orgName: process.env.ORG_NAME || 'AegisCBT',
    exportedBy: 'cli-backup-export',
    includePii,
    tables
  });

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(bundle, null, 2), 'utf8');

  console.log(`Backup written to: ${outPath}`);
  console.log(`Manifest SHA-256:  ${bundle.manifest.manifestSha256}`);
  console.log(`Tables exported:   ${Object.keys(bundle.tables).length}`);
  console.log(`PII included:      ${includePii ? 'yes' : 'no (redacted)'}`);
}

run().catch((err) => {
  console.error('[backup-export] Fatal error:', err.message);
  process.exit(1);
});
