#!/usr/bin/env node
/**
 * One-time / maintenance backfill for public.students.email_blind_hash.
 * Run before enforcing strict blind-hash-only lookups on databases with historical unindexed rows.
 */
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { decryptData } from '../services/cryptoService.js';
import { deriveScopedHmacKey, getPrimaryJwtSecret } from '../services/securityUtils.js';

dotenv.config();

function computeBlindHash(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) return null;
  const key = (process.env.DATA_ENCRYPTION_KEY || getPrimaryJwtSecret() || '').trim();
  if (!key) throw new Error('DATA_ENCRYPTION_KEY or JWT_SECRET is required to compute email_blind_hash');
  return crypto
    .createHmac('sha256', deriveScopedHmacKey(key, 'student_email_blind_index'))
    .update(cleanEmail)
    .digest('hex');
}

async function main() {
  const url = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) {
    throw new Error('SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY are required.');
  }
  const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const pageSize = 200;
  let updated = 0;
  let failedDecrypt = 0;
  let failedUpdate = 0;
  let lastId = null;

  while (true) {
    let q = supabase
      .from('students')
      .select('id, email, email_blind_hash')
      .is('email_blind_hash', null)
      .not('email', 'is', null)
      .order('id', { ascending: true })
      .limit(pageSize);
    if (lastId) q = q.gt('id', lastId);

    const { data: rows, error } = await q;
    if (error) throw error;
    if (!rows || rows.length === 0) break;

    for (const row of rows) {
      let plainEmail = String(row.email || '').trim();
      if (/^v\d+:/.test(plainEmail)) {
        try {
          const aad = row.id ? `students:email:${String(row.id).trim()}` : '';
          plainEmail = decryptData(plainEmail, 'student', aad ? { aad, allowLegacyPlaintext: true } : { allowLegacyPlaintext: true });
        } catch (decErr) {
          failedDecrypt += 1;
          console.error(`[backfill-email-blind-hash] Decrypt error for student ${row.id}:`, decErr?.message || 'decrypt_failed');
          continue;
        }
        if (!plainEmail) {
          failedDecrypt += 1;
          console.error(`[backfill-email-blind-hash] Empty decrypted email for student ${row.id}.`);
          continue;
        }
      }
      const blindHash = computeBlindHash(plainEmail);
      if (!blindHash) {
        failedDecrypt += 1;
        console.error(`[backfill-email-blind-hash] Invalid email format for student ${row.id}.`);
        continue;
      }
      const { error: upErr } = await supabase
        .from('students')
        .update({ email_blind_hash: blindHash })
        .eq('id', row.id);
      if (upErr) {
        failedUpdate += 1;
        console.error(`[backfill-email-blind-hash] Update error for student ${row.id}:`, upErr.message);
      } else {
        updated += 1;
      }
    }

    lastId = rows[rows.length - 1].id;
    if (rows.length < pageSize) break;
  }

  console.log(`[backfill-email-blind-hash] Backfilled ${updated} student row(s); failedDecrypt=${failedDecrypt}, failedUpdate=${failedUpdate}.`);
  if (failedDecrypt > 0 || failedUpdate > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[backfill-email-blind-hash] Failed:', err.message);
  process.exit(1);
});
