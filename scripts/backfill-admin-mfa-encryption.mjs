#!/usr/bin/env node
/**
 * Encrypts legacy plaintext Base32 secrets in public.admins.mfa_secret using
 * AES-256-GCM AAD binding (`admins:mfa_secret:<id>`).
 *
 * Defaults to --dry-run. Run with --apply BEFORE setting
 * ALLOW_LEGACY_PLAINTEXT_DECRYPT=false in production.
 */
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { encryptData } from '../services/cryptoService.js';

dotenv.config();

const ENCRYPTED_MFA_RE = /^(?:v2:[a-z0-9_-]+|v\d+):[^:]+:[^:]*:[^:]+$/i;

async function main() {
  const apply = process.argv.includes('--apply');
  const url = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) {
    throw new Error('SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY are required.');
  }

  const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: rows, error } = await supabase
    .from('admins')
    .select('id, mfa_secret')
    .not('mfa_secret', 'is', null)
    .order('id', { ascending: true });

  if (error) {
    throw new Error(`Failed to fetch admins.mfa_secret: ${error.message}`);
  }

  let scanned = 0;
  let skippedEncrypted = 0;
  let encryptedCount = 0;
  let failed = 0;

  for (const row of rows || []) {
    scanned += 1;
    const raw = typeof row?.mfa_secret === 'string' ? row.mfa_secret.trim() : '';
    if (!raw || ENCRYPTED_MFA_RE.test(raw)) {
      skippedEncrypted += 1;
      continue;
    }

    const ciphertext = encryptData(raw, 'session', { aad: `admins:mfa_secret:${String(row.id).trim()}` });
    if (!apply) {
      encryptedCount += 1;
      continue;
    }

    const { error: updErr } = await supabase
      .from('admins')
      .update({ mfa_secret: ciphertext })
      .eq('id', row.id);

    if (updErr) {
      failed += 1;
      console.error(`[backfill-admin-mfa] Failed updating admin ${row.id}: ${updErr.message}`);
    } else {
      encryptedCount += 1;
    }
  }

  console.log(
    `[backfill-admin-mfa] mode=${apply ? 'APPLY' : 'DRY_RUN'} scanned=${scanned} ` +
    `skipped_encrypted=${skippedEncrypted} ${apply ? 'encrypted' : 'pending_encryption'}=${encryptedCount} failed=${failed}`
  );
  console.log(
    '[backfill-admin-mfa] IMPORTANT: Run with --apply and confirm failed=0 BEFORE setting ALLOW_LEGACY_PLAINTEXT_DECRYPT=false in production.'
  );

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[backfill-admin-mfa] Fatal error:', err.message);
  process.exit(1);
});
