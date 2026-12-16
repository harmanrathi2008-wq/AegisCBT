import crypto from 'crypto';

/**
 * HRTA Centralized OTP Service
 * Single-use, cryptographically secure, database-backed OTP lifecycle manager.
 * Backed by Supabase `public.persistent_otps`.
 * 
 * Rules:
 * - Cryptographically random (crypto.randomInt)
 * - Never stored in plaintext (SHA-256 hashed before DB storage)
 * - Single-use: consumed/deleted immediately on successful verification
 * - Brute-force protected: max 5 attempts before destruction
 * - Replay & enumeration protected
 * - Purpose isolated: STUDENT_LOGIN, STUDENT_APPLICATION, ADMIN_LOGIN, ADMIN_SECURITY
 * - Zero raw OTP logging
 */

export const OTP_PURPOSES = {
  STUDENT_LOGIN: 'STUDENT_LOGIN',
  STUDENT_APPLICATION: 'STUDENT_APPLICATION',
  ADMIN_LOGIN: 'ADMIN_LOGIN',
  ADMIN_SECURITY: 'ADMIN_SECURITY'
};

const MAX_ATTEMPTS = 5;

/**
 * Generate a 6-digit cryptographically secure OTP string.
 */
export function generateSecureOtp() {
  return crypto.randomInt(100000, 1000000).toString();
}

/**
 * Compute SHA-256 hash of an OTP.
 */
export function hashOtp(otp) {
  return crypto.createHash('sha256').update(String(otp).trim()).digest('hex');
}

/**
 * Normalize recipient identifier (email or application ID).
 */
export function normalizeRecipient(recipient) {
  return String(recipient || '').trim().toLowerCase();
}

/**
 * Store an OTP for a given recipient and purpose in persistent_otps.
 * Any previous active OTPs for this recipient+purpose are purged first.
 */
export async function storeOtp({
  supabase,
  recipient,
  purpose = OTP_PURPOSES.STUDENT_LOGIN,
  otp,
  expiresInMinutes = 10
}) {
  if (!supabase) throw new Error('[OTP Service] Supabase client is required');
  if (!recipient) throw new Error('[OTP Service] Recipient is required');
  if (!otp) throw new Error('[OTP Service] OTP is required');

  const cleanRecipient = normalizeRecipient(recipient);
  const otpHash = hashOtp(otp);
  const expiresAt = new Date(Date.now() + expiresInMinutes * 60 * 1000).toISOString();

  // Purge any existing OTPs for this recipient and purpose to enforce single active OTP
  try {
    await supabase
      .from('persistent_otps')
      .delete()
      .eq('email', cleanRecipient)
      .eq('purpose', purpose);
  } catch (err) {
    // Non-fatal if table clean fails, insert will proceed
  }

  // Insert new hashed OTP record
  const { data, error } = await supabase
    .from('persistent_otps')
    .insert({
      email: cleanRecipient,
      otp_hash: otpHash,
      expires_at: expiresAt,
      attempts: 0,
      purpose,
      resend_count: 0
    })
    .select('id, expires_at')
    .single();

  if (error) {
    throw new Error(`[OTP Service] Failed to store OTP: ${error.message}`);
  }

  return {
    success: true,
    expiresAt: data.expires_at
  };
}

/**
 * Atomically verify and consume an OTP.
 * On success, the OTP record is destroyed (single-use).
 * On mismatch, attempts counter is incremented.
 * If attempts exceed MAX_ATTEMPTS, the OTP is destroyed immediately.
 */
export async function verifyOtp({
  supabase,
  recipient,
  purpose = OTP_PURPOSES.STUDENT_LOGIN,
  otp
}) {
  if (!supabase) throw new Error('[OTP Service] Supabase client is required');
  if (!recipient || !otp) {
    return { success: false, code: 'MISSING_FIELDS', error: 'Recipient and verification code are required.' };
  }

  const cleanRecipient = normalizeRecipient(recipient);
  const cleanOtp = String(otp).trim();

  // Fetch active OTP record
  const { data: record, error: fetchErr } = await supabase
    .from('persistent_otps')
    .select('*')
    .eq('email', cleanRecipient)
    .eq('purpose', purpose)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (fetchErr || !record) {
    return {
      success: false,
      code: 'EXPIRED_OR_NOT_FOUND',
      error: 'Verification code is invalid or has expired. Please request a new one.'
    };
  }

  // Check attempt exhaustion
  if (record.attempts >= MAX_ATTEMPTS) {
    await supabase.from('persistent_otps').delete().eq('id', record.id);
    return {
      success: false,
      code: 'MAX_ATTEMPTS_EXCEEDED',
      error: 'Maximum verification attempts exceeded. Please request a new code.'
    };
  }

  // Timing-safe constant-time hash comparison
  const inputHash = hashOtp(cleanOtp);
  let hashMatch = false;

  try {
    const a = Buffer.from(record.otp_hash, 'hex');
    const b = Buffer.from(inputHash, 'hex');
    if (a.length === b.length) {
      hashMatch = crypto.timingSafeEqual(a, b);
    }
  } catch (_) {
    hashMatch = false;
  }

  if (!hashMatch) {
    const currentAttempts = record.attempts || 0;
    const newAttempts = currentAttempts + 1;
    if (newAttempts >= MAX_ATTEMPTS) {
      // Destroy immediately on 5th failure
      await supabase.from('persistent_otps').delete().eq('id', record.id);
      return {
        success: false,
        code: 'MAX_ATTEMPTS_EXCEEDED',
        error: 'Maximum verification attempts exceeded. Please request a new code.'
      };
    }

    // Conditional optimistic increment: prevents concurrent requests from bypassing MAX_ATTEMPTS
    const { data: updatedRows } = await supabase
      .from('persistent_otps')
      .update({ attempts: newAttempts })
      .eq('id', record.id)
      .eq('attempts', currentAttempts)
      .select('id');

    if (!updatedRows || updatedRows.length === 0) {
      // Concurrent attempt raced; re-check remaining budget and destroy if exhausted
      const { data: latest } = await supabase
        .from('persistent_otps')
        .select('id, attempts')
        .eq('id', record.id)
        .maybeSingle();

      if (!latest || (latest.attempts || 0) + 1 >= MAX_ATTEMPTS) {
        await supabase.from('persistent_otps').delete().eq('id', record.id);
        return {
          success: false,
          code: 'MAX_ATTEMPTS_EXCEEDED',
          error: 'Maximum verification attempts exceeded. Please request a new code.'
        };
      }
      await supabase
        .from('persistent_otps')
        .update({ attempts: (latest.attempts || 0) + 1 })
        .eq('id', record.id);
    }

    const remaining = Math.max(0, MAX_ATTEMPTS - newAttempts);
    return {
      success: false,
      code: 'INVALID_CODE',
      error: `Invalid verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
      remainingAttempts: remaining
    };
  }

  // Successful verification — atomically consume OTP row; only the winner succeeds (blocks concurrent replay)
  const { data: consumedRows, error: consumeErr } = await supabase
    .from('persistent_otps')
    .delete()
    .eq('id', record.id)
    .eq('otp_hash', record.otp_hash)
    .select('id');

  if (consumeErr || !consumedRows || consumedRows.length === 0) {
    return {
      success: false,
      code: 'EXPIRED_OR_NOT_FOUND',
      error: 'Verification code is invalid or has already been used. Please request a new one.'
    };
  }

  return {
    success: true,
    message: 'OTP verified successfully.'
  };
}

/**
 * Invalidate all OTPs for a given recipient and purpose.
 */
export async function invalidateOtp({ supabase, recipient, purpose }) {
  if (!supabase || !recipient) return;
  const cleanRecipient = normalizeRecipient(recipient);
  await supabase
    .from('persistent_otps')
    .delete()
    .eq('email', cleanRecipient)
    .eq('purpose', purpose);
}
