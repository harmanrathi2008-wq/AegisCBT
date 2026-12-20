import crypto from 'crypto';

/**
 * HRTA Centralized OTP Service
 * Single-use, cryptographically secure, database-backed OTP lifecycle manager.
 * Backed by Supabase `public.persistent_otps`.
 * 
 * Rules:
 * - Cryptographically random (crypto.randomInt)
 * - Never stored in plaintext (keyed, purpose-scoped HMAC-SHA256 hashes)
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
 * Normalize recipient identifier (email or application ID).
 */
export function normalizeRecipient(recipient) {
  return String(recipient || '').trim().toLowerCase();
}

function getOtpHmacSecret() {
  return String(process.env.OTP_HMAC_SECRET || process.env.APP_HMAC_SECRET || process.env.SERVER_SECRET || '').trim();
}

function hashOtpLegacy(otp) {
  return crypto.createHash('sha256').update(String(otp).trim()).digest('hex');
}

/** Compute a domain-separated HMAC bound to the normalized recipient and purpose. */
export function hashOtp(otp, { recipient, purpose } = {}) {
  const secret = getOtpHmacSecret();
  const cleanRecipient = normalizeRecipient(recipient);
  const cleanPurpose = String(purpose || '').trim().toUpperCase();
  if (!secret) throw new Error('[OTP Service] OTP_HMAC_SECRET, APP_HMAC_SECRET, or SERVER_SECRET is required');
  if (!cleanRecipient || !cleanPurpose) throw new Error('[OTP Service] Recipient and purpose are required for OTP hashing');
  const digest = crypto.createHmac('sha256', secret)
    .update(`AegisCBT:OTP:v2\u0000${cleanPurpose}\u0000${cleanRecipient}\u0000${String(otp).trim()}`)
    .digest('hex');
  return `v2:${digest}`;
}

function safeOtpHashEqual(storedHash, candidateHash) {
  if (typeof storedHash !== 'string' || typeof candidateHash !== 'string') return false;
  const stored = Buffer.from(storedHash, 'utf8');
  const candidate = Buffer.from(candidateHash, 'utf8');
  return stored.length === candidate.length && crypto.timingSafeEqual(stored, candidate);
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
  const otpHash = hashOtp(otp, { recipient: cleanRecipient, purpose });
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
  let hashMatch = false;

  try {
    const storedHash = String(record.otp_hash || '');
    if (storedHash.startsWith('v2:')) {
      hashMatch = safeOtpHashEqual(
        storedHash,
        hashOtp(cleanOtp, { recipient: cleanRecipient, purpose })
      );
    } else {
      // Existing SHA-256 rows remain valid until their normal expiry/consumption.
      hashMatch = safeOtpHashEqual(storedHash.toLowerCase(), hashOtpLegacy(cleanOtp));
    }
  } catch (_) {
    hashMatch = false;
  }

  if (!hashMatch) {
    // The migration's row-locked RPC makes each failed attempt an atomic increment.
    // Fail closed if it is unavailable; a rolling deployment must apply migration 51 first.
    const { data: nextAttempts, error: incrementErr } = await supabase
      .rpc('increment_persistent_otp_attempts', { p_otp_id: record.id });
    if (incrementErr) {
      return {
        success: false,
        code: 'OTP_ATTEMPT_UPDATE_FAILED',
        error: 'Verification is temporarily unavailable. Please request a new code.'
      };
    }
    const attemptCount = Number(nextAttempts);
    if (!Number.isFinite(attemptCount) || attemptCount >= MAX_ATTEMPTS) {
      return {
        success: false,
        code: 'MAX_ATTEMPTS_EXCEEDED',
        error: 'Maximum verification attempts exceeded. Please request a new code.'
      };
    }

    const remaining = Math.max(0, MAX_ATTEMPTS - attemptCount);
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
