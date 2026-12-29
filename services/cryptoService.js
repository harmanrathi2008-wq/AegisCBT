import crypto from 'crypto';
import argon2 from 'argon2';
import { createBoundedConcurrencyLimiter } from './securityUtils.js';

const isProduction = process.env.NODE_ENV === 'production';
// Limit concurrent Argon2id hashes (64MB each) to prevent pod OOM during login spikes
const argon2ConcurrencyLimiter = createBoundedConcurrencyLimiter({
  maxConcurrent: Math.max(2, Number(process.env.ARGON2_MAX_CONCURRENT) || 8),
  maxQueue: Math.max(16, Number(process.env.ARGON2_MAX_QUEUE) || 64)
});

const ephemeralProcessSecrets = new Map();
function getEphemeralProcessSecret(slot) {
  if (!ephemeralProcessSecrets.has(slot)) {
    ephemeralProcessSecrets.set(slot, crypto.randomBytes(32).toString('hex'));
  }
  return ephemeralProcessSecrets.get(slot);
}

const KEY_HKDF_SALT = Buffer.from('AegisCBT:FieldEncryptionKey:v2', 'utf8');

function timingSafeHexEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  if (a.length !== b.length) {
    crypto.timingSafeEqual(a, a);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

// Derive 256-bit domain-separated encryption keys via HKDF-SHA256
const deriveKey = (rawKey, envVarName) => {
  const explicit = rawKey && typeof rawKey === 'string' && rawKey.trim() !== ''
    ? rawKey.trim()
    : (process.env[envVarName] && process.env[envVarName].trim() !== '' ? process.env[envVarName].trim() : '');
  if (explicit) {
    return Buffer.from(
      crypto.hkdfSync(
        'sha256',
        Buffer.from(explicit, 'utf8'),
        KEY_HKDF_SALT,
        Buffer.from(`hrta:hkdf:field:${envVarName}`, 'utf8'),
        32
      )
    );
  }
  const masterFallback = (process.env.STUDENT_DATA_ENCRYPTION_KEY || process.env.DATA_ENCRYPTION_KEY || '').trim();
  if (masterFallback.length >= 16) {
    return Buffer.from(
      crypto.hkdfSync(
        'sha256',
        Buffer.from(masterFallback, 'utf8'),
        KEY_HKDF_SALT,
        Buffer.from(`hrta:domain:${envVarName}`, 'utf8'),
        32
      )
    );
  }
  if (isProduction) {
    throw new Error(`[CRITICAL SECURITY CONFIGURATION] Mandatory production key ${envVarName} (or STUDENT_DATA_ENCRYPTION_KEY) is missing.`);
  }
  // In development/test mode only: use SUPER_ADMIN_SECRET or per-process CSPRNG seed (never a static hardcoded string)
  const devSeed = (process.env.SUPER_ADMIN_SECRET || '').trim() || getEphemeralProcessSecret(`key:${envVarName}`);
  return Buffer.from(
    crypto.hkdfSync(
      'sha256',
      Buffer.from(devSeed, 'utf8'),
      KEY_HKDF_SALT,
      Buffer.from(`hrta:dev:${envVarName}`, 'utf8'),
      32
    )
  );
};

// Legacy SHA-256 derivation read-only lookup for backward decryption of historical pre-HKDF v1 ciphertexts
function deriveLegacySha256Key(envVarName) {
  const explicit = process.env[envVarName] && process.env[envVarName].trim() !== ''
    ? process.env[envVarName].trim()
    : '';
  if (explicit) {
    return crypto.createHash('sha256').update(explicit).digest();
  }
  const masterFallback = (process.env.STUDENT_DATA_ENCRYPTION_KEY || process.env.DATA_ENCRYPTION_KEY || '').trim();
  if (masterFallback.length >= 16) {
    return crypto.createHmac('sha256', masterFallback).update(`hrta:domain:${envVarName}`).digest();
  }
  return null;
}

const legacySha256V1Keys = {
  student: deriveLegacySha256Key('STUDENT_DATA_KEY'),
  exam: deriveLegacySha256Key('EXAM_KEY'),
  payment: deriveLegacySha256Key('PAYMENT_KEY'),
  video: deriveLegacySha256Key('VIDEO_KEY'),
  session: deriveLegacySha256Key('SESSION_KEY'),
};

export function validateProductionSecrets(env = process.env) {
  if (String(env?.NODE_ENV || '').trim() !== 'production') return { valid: true };

  const mandatory = [
    'SUPER_ADMIN_SECRET',
    'JWT_SECRET',
    'SUPABASE_SERVICE_ROLE_KEY',
    'SERVER_SECRET',
    'AUDIT_SECRET',
    'APP_HMAC_SECRET',
    'EXAM_SESSION_SECRET',
    'OTP_HMAC_SECRET',
    ...(String(env.REQUIRE_CLOUDFLARE_ORIGIN_LOCK || '').toLowerCase() === 'true'
      ? ['CLOUDFLARE_SECRET_TOKEN']
      : [])
  ];
  const missing = mandatory.filter((k) => !env[k] || String(env[k]).trim() === '');
  const dataEncKey = String(env.DATA_ENCRYPTION_KEY || env.STUDENT_DATA_ENCRYPTION_KEY || '').trim();
  if (!dataEncKey) {
    missing.push('DATA_ENCRYPTION_KEY');
  }
  if (missing.length > 0) {
    throw new Error(`[CRITICAL SECURITY CONFIGURATION] Server failed to start. Mandatory production secrets missing: ${missing.join(', ')}`);
  }

  const isWeak = (val) => {
    const trimmed = String(val || '').trim();
    const lower = trimmed.toLowerCase();
    return (
      trimmed.length < 32 ||
      trimmed === 'hrta_dev_super_admin_secret_2026' ||
      lower.startsWith('hrta_dev_') ||
      lower.startsWith('your_') ||
      lower.startsWith('changeme') ||
      lower.startsWith('test_') ||
      lower.startsWith('default_') ||
      lower.includes('placeholder')
    );
  };

  const cryptoNames = [
    'SUPER_ADMIN_SECRET',
    'JWT_SECRET',
    'SERVER_SECRET',
    'AUDIT_SECRET',
    'APP_HMAC_SECRET',
    'EXAM_SESSION_SECRET',
    'OTP_HMAC_SECRET'
  ];
  for (const name of cryptoNames) {
    if (isWeak(env[name])) {
      throw new Error(`[CRITICAL SECURITY CONFIGURATION] ${name} in production must be a high-entropy secret (>=32 chars) and cannot use development placeholders.`);
    }
  }
  if (isWeak(dataEncKey)) {
    throw new Error('[CRITICAL SECURITY CONFIGURATION] DATA_ENCRYPTION_KEY in production must be a high-entropy secret (>=32 chars) and cannot use development placeholders.');
  }

  const distinctValues = [
    ...cryptoNames.map((k) => String(env[k]).trim()),
    dataEncKey
  ];
  if (new Set(distinctValues).size !== distinctValues.length) {
    throw new Error('[CRITICAL SECURITY CONFIGURATION] Production cryptographic secrets (SUPER_ADMIN_SECRET, JWT_SECRET, SERVER_SECRET, AUDIT_SECRET, APP_HMAC_SECRET, EXAM_SESSION_SECRET, OTP_HMAC_SECRET, DATA_ENCRYPTION_KEY) must all be distinct.');
  }

  return { valid: true };
}

// We support 5 separate encryption keys for different data domains
const keys = {
  v1: {
    student: deriveKey(process.env.STUDENT_DATA_KEY, 'STUDENT_DATA_KEY'),
    exam: deriveKey(process.env.EXAM_KEY, 'EXAM_KEY'),
    payment: deriveKey(process.env.PAYMENT_KEY, 'PAYMENT_KEY'),
    video: deriveKey(process.env.VIDEO_KEY, 'VIDEO_KEY'),
    session: deriveKey(process.env.SESSION_KEY, 'SESSION_KEY'),
  }
};

// Load pepper and audit secret with strict production validation
export const getSecret = (envVar, devSlot = 'default') => {
  const inProd = process.env.NODE_ENV === 'production';
  const explicitVal = process.env[envVar] && process.env[envVar].trim() !== '' ? process.env[envVar].trim() : '';
  if (explicitVal) {
    if (
      inProd &&
      envVar === 'AUDIT_SECRET' &&
      process.env.SUPER_ADMIN_SECRET &&
      explicitVal === process.env.SUPER_ADMIN_SECRET.trim()
    ) {
      throw new Error('[CRITICAL SECURITY CONFIGURATION] AUDIT_SECRET must be distinct from SUPER_ADMIN_SECRET in production.');
    }
    return explicitVal;
  }
  if (inProd) {
    throw new Error(`[CRITICAL SECURITY CONFIGURATION] Mandatory production secret ${envVar} is missing.`);
  }
  if (envVar === 'AUDIT_SECRET' && process.env.SUPER_ADMIN_SECRET && process.env.SUPER_ADMIN_SECRET.trim() !== '') {
    return process.env.SUPER_ADMIN_SECRET.trim();
  }
  const saSecret = (process.env.SUPER_ADMIN_SECRET || '').trim();
  return saSecret || getEphemeralProcessSecret(`secret:${envVar}:${devSlot}`);
};

export const getAuditSecret = () => {
  return getSecret('AUDIT_SECRET', 'audit_secret');
};

const getServerPepper = () => getSecret('SERVER_SECRET', 'server_secret');

// In-memory key rotation version mapping
let activeVersion = 'v1';

// Load active rotation metadata strictly from environment / KMS (never from disk files)
try {
  let data = null;
  if (process.env.ENCRYPTION_KEY_ROTATION_STATE) {
    try {
      data = JSON.parse(process.env.ENCRYPTION_KEY_ROTATION_STATE);
    } catch (_) {}
  }
  if (data) {
    if (data.activeVersion) {
      activeVersion = data.activeVersion;
    }
    if (data.versions && typeof data.versions === 'object') {
      for (const [ver, verKeys] of Object.entries(data.versions)) {
        if (!keys[ver]) {
          keys[ver] = {
            student: deriveKey(verKeys.student, 'STUDENT_DATA_KEY'),
            exam: deriveKey(verKeys.exam, 'EXAM_KEY'),
            payment: deriveKey(verKeys.payment, 'PAYMENT_KEY'),
            video: deriveKey(verKeys.video, 'VIDEO_KEY'),
            session: deriveKey(verKeys.session, 'SESSION_KEY'),
          };
        }
      }
    }
  }
} catch (err) {
  console.warn("Warning: Could not read key rotation state:", err.message);
}

// 1. Password Hashing (Argon2id + Server Secret Pepper, bounded concurrency to prevent RAM OOM)
export async function hashPassword(password) {
  const pepperedPassword = password + getServerPepper();
  return argon2ConcurrencyLimiter.run(() =>
    argon2.hash(pepperedPassword, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 4
    })
  );
}

export async function verifyPassword(hashedPassword, password) {
  const pepperedPassword = password + getServerPepper();
  try {
    return await argon2ConcurrencyLimiter.run(() => argon2.verify(hashedPassword, pepperedPassword));
  } catch (err) {
    if (err?.code === 'CONCURRENCY_LIMIT_EXCEEDED') throw err;
    return false;
  }
}

// 2. Multi-Key AES-256-GCM Encryption (supports v2 AAD context binding)
export function encryptData(text, category, opts = {}) {
  if (!text) return '';
  const keyMap = keys[activeVersion];
  if (!keyMap || !keyMap[category]) {
    throw new Error(`Invalid encryption category or key version: ${category}`);
  }

  const key = keyMap[category];
  const iv = crypto.randomBytes(12); // 12-byte initialization vector
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const aad = typeof opts === 'string' ? opts : (opts?.aad ? String(opts.aad) : '');
  if (aad) {
    cipher.setAAD(Buffer.from(aad, 'utf8'));
  }

  let encrypted = cipher.update(String(text), 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');

  if (aad) {
    // Format: v2:<keyVersion>:<iv_hex>:<ciphertext_hex>:<auth_tag_hex>
    return `v2:${activeVersion}:${iv.toString('hex')}:${encrypted}:${authTag}`;
  }
  // Legacy format without AAD: <keyVersion>:<iv_hex>:<ciphertext_hex>:<auth_tag_hex>
  return `${activeVersion}:${iv.toString('hex')}:${encrypted}:${authTag}`;
}

export function decryptData(encryptedData, category, opts = {}) {
  if (!encryptedData) return '';
  if (typeof encryptedData !== 'string') {
    throw new Error('Decryption failed: expected string payload.');
  }

  // Require full 4-part (<ver>:<iv>:<ct>:<tag>) or 5-part (v2:<ver>:<iv>:<ct>:<tag>) versioned envelope shape
  const rawParts = encryptedData.split(':');
  const candidateVer = rawParts.length === 5 && rawParts[0] === 'v2' ? rawParts[1] : rawParts[0];
  const hasKnownVer = /^v\d+$/.test(candidateVer) || (candidateVer !== '' && Boolean(keys[candidateVer]));
  const looksEncrypted = hasKnownVer && (
    (rawParts.length === 5 && rawParts[0] === 'v2' && Boolean(rawParts[2]) && Boolean(rawParts[4])) ||
    (rawParts.length === 4 && rawParts[0] !== 'v2' && Boolean(rawParts[1]) && Boolean(rawParts[3]))
  );
  if (!looksEncrypted) {
    const allowLegacyPlaintext = opts?.allowLegacyPlaintext !== undefined
      ? Boolean(opts.allowLegacyPlaintext)
      : (process.env.ALLOW_LEGACY_PLAINTEXT_DECRYPT !== undefined
          ? String(process.env.ALLOW_LEGACY_PLAINTEXT_DECRYPT).toLowerCase() === 'true'
          : process.env.NODE_ENV !== 'production');
    if (!allowLegacyPlaintext) {
      throw new Error('Decryption failed: unencrypted plaintext payload rejected (legacy plaintext passthrough is disabled).');
    }
    return encryptedData;
  }

  const parts = encryptedData.split(':');
  if (parts.length === 5 && parts[0] === 'v2') {
    const [, keyVer, ivHex, ciphertextHex, authTagHex] = parts;
    const keyMap = keys[keyVer];
    if (!keyMap || !keyMap[category]) {
      throw new Error(`Decryption failed: unknown key version "${keyVer}" or invalid category "${category}".`);
    }
    const aad = typeof opts === 'string' ? opts : (opts?.aad ? String(opts.aad) : '');
    if (!aad) {
      throw new Error('Decryption failed: AAD context is required for v2 encrypted payload.');
    }
    return decryptRaw(ciphertextHex, keyMap[category], ivHex, authTagHex, aad);
  }

  if (parts.length !== 4 || !parts[1] || !parts[3]) {
    throw new Error('Decryption failed: malformed encrypted payload.');
  }

  const [version, ivHex, ciphertextHex, authTagHex] = parts;
  const keyMap = keys[version];
  if (!keyMap || !keyMap[category]) {
    throw new Error(`Decryption failed: unknown key version "${version}" or invalid category "${category}".`);
  }

  try {
    return decryptRaw(ciphertextHex, keyMap[category], ivHex, authTagHex, '');
  } catch (err) {
    if (version === 'v1' && legacySha256V1Keys[category]) {
      return decryptRaw(ciphertextHex, legacySha256V1Keys[category], ivHex, authTagHex, '');
    }
    throw err;
  }
}

function decryptRaw(ciphertextHex, key, ivHex, authTagHex, aad = '') {
  const iv = Buffer.from(String(ivHex || ''), 'hex');
  const authTag = Buffer.from(String(authTagHex || ''), 'hex');
  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error('Malformed AES-GCM envelope: invalid IV or auth tag length');
  }
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    if (aad) {
      decipher.setAAD(Buffer.from(String(aad), 'utf8'));
    }
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(ciphertextHex, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch (err) {
    console.error("AES-256-GCM Decryption failure:", err.message);
    throw new Error("Decryption failed. Invalid key or corrupted data.");
  }
}

// 3. Cryptographically Signed & Hash-Chained Audit Logs (Tamper-Evident Append-Only Chain)
export function computeAuditEntryHash(logContent, previousHash = '') {
  // Secret-independent deterministic SHA-256 hash chain so third-party auditors can verify
  // chain continuity even without possessing AUDIT_SECRET.
  const canonical = JSON.stringify({
    event_type: logContent?.event_type ?? '',
    description: logContent?.description ?? '',
    user_id: logContent?.user_id ?? null,
    ip_address: logContent?.ip_address ?? '',
    user_agent: logContent?.user_agent ?? '',
    ...(logContent && Object.prototype.hasOwnProperty.call(logContent, 'created_at')
      ? { created_at: normalizeAuditTimestamp(logContent.created_at) }
      : {}),
    prev_hash: previousHash || ''
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function normalizeAuditTimestamp(value) {
  const timestamp = value instanceof Date ? value : new Date(value);
  return Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : '';
}

export function signLogEntry(logContent, previousSignature = '', customSecret = null) {
  // Signature = HMAC-SHA256(LogContent + PreviousSignature, AUDIT_SECRET)
  const secret = customSecret || getAuditSecret();
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(JSON.stringify(logContent) + (previousSignature || ''));
  return hmac.digest('hex');
}

export function verifyLogChain(logs, options = {}) {
  const result = verifyLogChainDetailed(logs, options);
  return result.isValid;
}

export function verifyLogChainDetailed(logs, options = {}) {
  if (!Array.isArray(logs) || logs.length === 0) {
    return {
      isValid: options.allowEmpty === true,
      empty: true,
      totalRecords: 0,
      refMismatches: 0,
      sigMismatches: 0,
      hashMismatches: 0,
      firstFailedIndex: -1,
      failureDetails: []
    };
  }

  // Sort logs by seq_num if present, else created_at ascending (secondary sort by id)
  const sortedLogs = [...logs].sort((a, b) => {
    if (Number.isFinite(Number(a.seq_num)) && Number.isFinite(Number(b.seq_num))) {
      return Number(a.seq_num) - Number(b.seq_num);
    }
    const diff = new Date(a.created_at) - new Date(b.created_at);
    if (diff !== 0) return diff;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });

  const verifyHmac = options.verifyHmac !== false;
  const activeSecret = verifyHmac ? (options.secret || getAuditSecret()) : null;
  const previousSecret = verifyHmac
    ? (options.previousSecret || process.env.PREVIOUS_AUDIT_SECRET || process.env.PREVIOUS_SUPER_ADMIN_SECRET || null)
    : null;

  let expectedPrevSignature = options.expectedAnchorSignature ?? sortedLogs[0].previous_signature ?? '';
  let expectedPrevHash = options.expectedAnchorHash ?? sortedLogs[0].prev_hash ?? '';
  let refMismatches = 0;
  let sigMismatches = 0;
  let hashMismatches = 0;
  let firstFailedIndex = -1;
  const failureDetails = [];

  // A valid suffix is not proof of a complete chain. Require a genesis link by
  // default, or let an auditor supply a trusted external checkpoint as anchor.
  const firstLog = sortedLogs[0];
  if (options.requireGenesis !== false) {
    const signatureGenesisMismatch = options.expectedAnchorSignature !== undefined
      ? !timingSafeHexEqual(firstLog.previous_signature || '', String(options.expectedAnchorSignature || ''))
      : (firstLog.previous_signature || '') !== '';
    const hashGenesisMismatch = (Boolean(firstLog.entry_hash) || !verifyHmac) && (
      options.expectedAnchorHash !== undefined
        ? !timingSafeHexEqual(firstLog.prev_hash || '', String(options.expectedAnchorHash || ''))
        : (firstLog.prev_hash || '') !== ''
    );
    if (signatureGenesisMismatch) {
      refMismatches++;
      firstFailedIndex = 0;
    }
    if (hashGenesisMismatch) {
      hashMismatches++;
      if (firstFailedIndex === -1) firstFailedIndex = 0;
    }
  }

  for (let i = 0; i < sortedLogs.length; i++) {
    const log = sortedLogs[i];
    const logContent = {
      event_type: log.event_type,
      description: log.description,
      user_id: log.user_id,
      ip_address: log.ip_address,
      user_agent: log.user_agent
    };
    const hashVersion = Number(log.hash_version) || 1;
    if (hashVersion >= 2) {
      logContent.created_at = normalizeAuditTimestamp(log.created_at);
    }

    let logRefOk = true;
    let logSigOk = true;
    let logHashOk = true;

    // 1. Verify previous_signature and contiguous seq_num
    if (i > 0 && !timingSafeHexEqual(String(log.previous_signature || ''), String(expectedPrevSignature || ''))) {
      refMismatches++;
      logRefOk = false;
      if (firstFailedIndex === -1) firstFailedIndex = i;
    }
    if (
      i > 0 &&
      log.seq_num !== undefined &&
      log.seq_num !== null &&
      sortedLogs[i - 1].seq_num !== undefined &&
      sortedLogs[i - 1].seq_num !== null
    ) {
      const currSeq = Number(log.seq_num);
      const prevSeq = Number(sortedLogs[i - 1].seq_num);
      if (!Number.isSafeInteger(currSeq) || !Number.isSafeInteger(prevSeq) || currSeq !== prevSeq + 1) {
        refMismatches++;
        logRefOk = false;
        if (firstFailedIndex === -1) firstFailedIndex = i;
      }
    }

    // 2. Verify secret-independent SHA-256 hash chain (mandatory in --hash-only mode)
    const entryHashStr = typeof log.entry_hash === 'string' ? log.entry_hash.trim() : '';
    const hasValidHashFormat = /^[a-f0-9]{64}$/i.test(entryHashStr);
    if (!verifyHmac && !hasValidHashFormat) {
      hashMismatches++;
      logHashOk = false;
      if (firstFailedIndex === -1) firstFailedIndex = i;
    } else if (log.entry_hash) {
      if (i > 0 && !timingSafeHexEqual(String(log.prev_hash || ''), String(expectedPrevHash || ''))) {
        hashMismatches++;
        logHashOk = false;
        if (firstFailedIndex === -1) firstFailedIndex = i;
      }
      const computedHash = computeAuditEntryHash(logContent, log.prev_hash || '');
      if (!timingSafeHexEqual(entryHashStr, computedHash)) {
        hashMismatches++;
        logHashOk = false;
        if (firstFailedIndex === -1) firstFailedIndex = i;
      }
    }

    // 3. Verify HMAC signature matches computed signature using constant-time comparison
    const computedSignature = verifyHmac ? signLogEntry(logContent, log.previous_signature || '', activeSecret) : null;
    if (verifyHmac && !timingSafeHexEqual(String(log.signature || ''), String(computedSignature || ''))) {
      let matchesHistorical = false;
      if (previousSecret) {
        const histSignature = signLogEntry(logContent, log.previous_signature || '', previousSecret);
        if (timingSafeHexEqual(String(log.signature || ''), histSignature)) {
          matchesHistorical = true;
        }
      }

      if (!matchesHistorical) {
        sigMismatches++;
        logSigOk = false;
        if (firstFailedIndex === -1) firstFailedIndex = i;
      }
    }

    if (!logRefOk || !logSigOk || !logHashOk) {
      if (failureDetails.length < 5) {
        failureDetails.push({
          index: i,
          id: log.id,
          expectedPrev: expectedPrevSignature,
          actualPrev: log.previous_signature,
          refMismatch: !logRefOk,
          sigMismatch: !logSigOk,
          hashMismatch: !logHashOk
        });
      }
    }

    expectedPrevSignature = log.signature;
    expectedPrevHash = log.entry_hash || expectedPrevHash;
  }

  const isValid = (refMismatches === 0 && sigMismatches === 0 && hashMismatches === 0);

  if (!isValid && (options.verbose || process.env.DEBUG_AUDIT === 'true')) {
    console.warn(`[Audit Log Chain Warning] Chain integrity check failed: ${sigMismatches} signature mismatch(es), ${hashMismatches} hash-chain mismatch(es), and ${refMismatches} chain reference mismatch(es) across ${sortedLogs.length} records (first failure at index ${firstFailedIndex}).`);
  } else if (isValid && options.verbose) {
    console.log(`[Audit Log Chain] Verified ${sortedLogs.length} audit log entries successfully. Hash chain & HMAC signatures are 100% intact.`);
  }

  return {
    isValid,
    hmacChecked: verifyHmac,
    totalRecords: sortedLogs.length,
    refMismatches,
    sigMismatches,
    hashMismatches,
    firstFailedIndex,
    failureDetails
  };
}

// 4. Key Rotation Functionality (in-memory only; production persistence requires KMS/secrets manager)
export function rotateEncryptionKeys(newVersion, newKeys) {
  const ephemeralRotationOptIn = (
    process.env.ALLOW_EPHEMERAL_KEY_ROTATION === 'true' ||
    process.env.ENCRYPTION_KEY_ROTATION_PERSISTED === 'true'
  );
  if (isProduction && !ephemeralRotationOptIn) {
    const err = new Error(
      'In-process ephemeral key rotation is disabled in production to prevent permanent data loss across container restarts and horizontal replicas. Rotate versioned keys via ENCRYPTION_KEY_ROTATION_STATE in your secrets manager/KMS.'
    );
    err.code = 'KMS_ROTATION_REQUIRED';
    err.status = 409;
    throw err;
  }

  // Dynamically load new keys into memory without writing plaintext keys to local disk
  keys[newVersion] = {
    student: deriveKey(newKeys?.student, 'STUDENT_DATA_KEY'),
    exam: deriveKey(newKeys?.exam, 'EXAM_KEY'),
    payment: deriveKey(newKeys?.payment, 'PAYMENT_KEY'),
    video: deriveKey(newKeys?.video, 'VIDEO_KEY'),
    session: deriveKey(newKeys?.session, 'SESSION_KEY'),
  };

  activeVersion = newVersion;
}

export function getActiveKeyVersion() {
  return activeVersion;
}

export function checkAutoKeyRotation() {
  // Automated filesystem-backed key rotation is retired in favor of external KMS / ENCRYPTION_KEY_ROTATION_STATE.
  return;
}
