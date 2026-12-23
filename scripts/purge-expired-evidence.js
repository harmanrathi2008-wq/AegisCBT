#!/usr/bin/env node
/**
 * AegisCBT — Proctoring Evidence Retention Purge CLI
 * Deletes raw proctoring_events older than PROCTORING_EVIDENCE_RETENTION_DAYS (default: 30)
 * so schools and coaching institutes meet student-data minimization obligations (DPDP/GDPR/FERPA).
 *
 * Usage:
 *   npm run evidence:purge -- --dry-run
 *   npm run evidence:purge -- --days=30
 */

import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { v2 as cloudinary } from 'cloudinary';
import { purgeExpiredProctoringEvidence } from '../services/evidenceRetentionService.js';

dotenv.config();

if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true
  });
}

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

const db = createClient(supabaseUrl, serviceRoleKey);

async function run() {
  const result = await purgeExpiredProctoringEvidence({
    db,
    retentionDays,
    cloudinaryClient: cloudinary,
    dryRun,
    logger: console
  });

  console.log(`[evidence:purge] Retention policy: ${result.retentionDays} days (cutoff: ${result.cutoffIso})`);
  console.log(
    `[evidence:purge] ${dryRun ? 'Matching expired' : 'Purged'} records — ` +
    `events=${result.counts.events}, evidence=${result.counts.evidence}, ` +
    `snapshots=${result.counts.snapshots}, faceSnapshots=${result.counts.faceSnapshots}, ` +
    `mediaPlanned=${result.mediaAssetsPlanned}, mediaDeleted=${result.mediaDeletedCount}`
  );
  if (dryRun) {
    console.log('[evidence:purge] Dry-run complete. Re-run without --dry-run to delete expired rows and media.');
  }
}

run().catch((err) => {
  console.error('[evidence:purge] Unexpected error:', err.message);
  process.exit(1);
});
