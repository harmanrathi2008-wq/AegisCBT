#!/usr/bin/env node
/**
 * AegisCBT — Proctoring Evidence Retention Purge CLI
 * ==================================================
 * Deletes raw proctoring_events older than PROCTORING_EVIDENCE_RETENTION_DAYS (default: 30)
 * so schools and coaching institutes meet student-data minimization obligations (DPDP/GDPR/FERPA).
 *
 * Usage:
 *   npm run evidence:purge -- --dry-run
 *   npm run evidence:purge -- --days=30
 */

import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

dotenv.config();

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const daysArg = args.find((a) => a.startsWith('--days='));
const retentionDays = Math.max(
  1,
  Number(daysArg ? daysArg.split('=')[1] : process.env.PROCTORING_EVIDENCE_RETENTION_DAYS) || 30
);

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceRoleKey) {
  console.error('[evidence:purge] SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  process.exit(1);
}

const cutoffIso = new Date(Date.now() - retentionDays * 86400 * 1000).toISOString();
const db = createClient(supabaseUrl, serviceRoleKey);

async function run() {
  const { count, error: countErr } = await db
    .from('proctoring_events')
    .select('id', { count: 'exact', head: true })
    .lt('occurred_at', cutoffIso);

  if (countErr) {
    console.error('[evidence:purge] Count query failed:', countErr.message);
    process.exit(1);
  }

  console.log(`[evidence:purge] Retention policy: ${retentionDays} days (cutoff: ${cutoffIso})`);
  console.log(`[evidence:purge] Matching expired proctoring_events rows: ${count ?? 0}`);

  if (dryRun) {
    console.log('[evidence:purge] Dry-run complete. Re-run without --dry-run to delete expired rows.');
    return;
  }

  if (!count) {
    console.log('[evidence:purge] Nothing to purge.');
    return;
  }

  const { data: deleted, error: delErr } = await db
    .from('proctoring_events')
    .delete()
    .lt('occurred_at', cutoffIso)
    .select('id');

  if (delErr) {
    console.error('[evidence:purge] Delete failed:', delErr.message);
    process.exit(1);
  }

  console.log(`[evidence:purge] Purged ${Array.isArray(deleted) ? deleted.length : 0} expired proctoring_events rows.`);
}

run().catch((err) => {
  console.error('[evidence:purge] Unexpected error:', err.message);
  process.exit(1);
});
