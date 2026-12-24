import crypto from 'crypto';
import argon2 from 'argon2';
import fs from 'fs';
import path from 'path';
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

// Load or derive encryption keys safely (ensure exactly 256 bits / 32 bytes via SHA-256)
const deriveKey = (rawKey, envVarName) => {
  if (rawKey && typeof rawKey === 'string' && rawKey.trim() !== '') {
    return crypto.createHash('sha256').update(rawKey.trim()).digest();
  }
  if (process.env[envVarName] && process.env[envVarName].trim() !== '') {
    return crypto.createHash('sha256').update(process.env[envVarName].trim()).digest();
  }
  const masterFallback = (process.env.STUDENT_DATA_ENCRYPTION_KEY || process.env.DATA_ENCRYPTION_KEY || '').trim();
  if (masterFallback.length >= 16) {
    return crypto.createHmac('sha256', masterFallback).update(`hrta:domain:${envVarName}`).digest();
  }
  if (isProduction) {
    throw new Error(`[CRITICAL SECURITY CONFIGURATION] Mandatory production key ${envVarName} (or STUDENT_DATA_ENCRYPTION_KEY) is missing.`);
  }
  // In development/test mode only: use SUPER_ADMIN_SECRET or per-process CSPRNG seed (never a static hardcoded string)
  const devSeed = (process.env.SUPER_ADMIN_SECRET || '').trim() || getEphemeralProcessSecret(`key:${envVarName}`);
  return crypto.createHash('sha256').update(devSeed).digest();
};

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

// Load persistent rotation state from environment / secrets manager or local storage (SEC-11)
const rotationStatePath = path.resolve('scratch/key_rotation.json');
try {
  let data = null;
  if (process.env.ENCRYPTION_KEY_ROTATION_STATE) {
    try {
      data = JSON.parse(process.env.ENCRYPTION_KEY_ROTATION_STATE);
    } catch (_) {}
  }
  if (!data && fs.existsSync(rotationStatePath)) {
    data = JSON.parse(fs.readFileSync(rotationStatePath, 'utf8'));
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

// 2. Multi-Key AES-256-GCM Encryption
export function encryptData(text, category) {
  if (!text) return '';
  const keyMap = keys[activeVersion];
  if (!keyMap || !keyMap[category]) {
    throw new Error(`Invalid encryption category or key version: ${category}`);
  }

  const key = keyMap[category];
  const iv = crypto.randomBytes(12); // 12-byte initialization vector
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  
  // Format: v<version>:<iv_hex>:<ciphertext_hex>:<auth_tag_hex>
  return `${activeVersion}:${iv.toString('hex')}:${encrypted}:${authTag}`;
}

export function decryptData(encryptedData, category) {
  if (!encryptedData) return '';
  if (typeof encryptedData !== 'string') {
    throw new Error('Decryption failed: expected string payload.');
  }

  // Encrypted envelopes start with "v<digits>:" or any registered rotated key version prefix
  const colonIdx = encryptedData.indexOf(':');
  const candidateVer = colonIdx > 0 ? encryptedData.slice(0, colonIdx) : '';
  const looksEncrypted = /^v\d+$/.test(candidateVer) || (candidateVer !== '' && Boolean(keys[candidateVer]));
  if (!looksEncrypted) {
    // Legacy plaintext compatibility (historical unencrypted columns)
    return encryptedData;
  }

  const parts = encryptedData.split(':');
  if (parts.length !== 4 || !parts[1] || !parts[3]) {
    throw new Error('Decryption failed: malformed encrypted payload.');
  }

  const [version, ivHex, ciphertextHex, authTagHex] = parts;
  const keyMap = keys[version];
  if (!keyMap || !keyMap[category]) {
    throw new Error(`Decryption failed: unknown key version "${version}" or invalid category "${category}".`);
  }

  return decryptRaw(ciphertextHex, keyMap[category], ivHex, authTagHex);
}

function decryptRaw(ciphertextHex, key, ivHex, authTagHex) {
  try {
    const iv = Buffer.from(String(ivHex || ''), 'hex');
    const authTag = Buffer.from(String(authTagHex || ''), 'hex');
    if (iv.length !== 12 || authTag.length !== 16) {
      return null;
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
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
      ? (firstLog.previous_signature || '') !== options.expectedAnchorSignature
      : (firstLog.previous_signature || '') !== '';
    const hashGenesisMismatch = Boolean(firstLog.entry_hash) && (
      options.expectedAnchorHash !== undefined
        ? (firstLog.prev_hash || '') !== options.expectedAnchorHash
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

    // 1. Verify previous_signature matches expected previous signature
    if (i > 0 && log.previous_signature !== expectedPrevSignature) {
      refMismatches++;
      logRefOk = false;
      if (firstFailedIndex === -1) firstFailedIndex = i;
    }

    // 2. Verify secret-independent SHA-256 hash chain when entry_hash is present
    if (log.entry_hash) {
      if (i > 0 && (log.prev_hash || '') !== expectedPrevHash) {
        hashMismatches++;
        logHashOk = false;
        if (firstFailedIndex === -1) firstFailedIndex = i;
      }
      const computedHash = computeAuditEntryHash(logContent, log.prev_hash || '');
      if (log.entry_hash !== computedHash) {
        hashMismatches++;
        logHashOk = false;
        if (firstFailedIndex === -1) firstFailedIndex = i;
      }
    }

    // 3. Verify HMAC signature matches computed signature using active secret
    const computedSignature = verifyHmac ? signLogEntry(logContent, log.previous_signature || '', activeSecret) : null;
    if (verifyHmac && log.signature !== computedSignature) {
      let matchesHistorical = false;
      if (previousSecret) {
        const histSignature = signLogEntry(logContent, log.previous_signature || '', previousSecret);
        if (log.signature === histSignature) {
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

// 4. Key Rotation Functionality
export function rotateEncryptionKeys(newVersion, newKeys, { persistToDisk = !isProduction } = {}) {
  if (isProduction && process.env.ALLOW_EPHEMERAL_KEY_ROTATION !== 'true') {
    const err = new Error(
      'In-process ephemeral key rotation is disabled in production to prevent permanent data loss across container restarts and horizontal replicas. Rotate versioned keys via ENCRYPTION_KEY_ROTATION_STATE in your secrets manager/KMS.'
    );
    err.code = 'KMS_ROTATION_REQUIRED';
    err.status = 409;
    throw err;
  }

  // Dynamically load new keys into memory
  keys[newVersion] = {
    student: deriveKey(newKeys?.student, 'STUDENT_DATA_KEY'),
    exam: deriveKey(newKeys?.exam, 'EXAM_KEY'),
    payment: deriveKey(newKeys?.payment, 'PAYMENT_KEY'),
    video: deriveKey(newKeys?.video, 'VIDEO_KEY'),
    session: deriveKey(newKeys?.session, 'SESSION_KEY'),
  };

  activeVersion = newVersion;

  if (persistToDisk) {
    try {
      let existingVersions = {};
      if (fs.existsSync(rotationStatePath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(rotationStatePath, 'utf8'));
          existingVersions = parsed.versions || {};
        } catch (_) {}
      }
      existingVersions[newVersion] = newKeys;
      const dir = path.dirname(rotationStatePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmpPath = `${rotationStatePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      fs.writeFileSync(
        tmpPath,
        JSON.stringify({ activeVersion, lastRotated: Date.now(), versions: existingVersions }, null, 2),
        { encoding: 'utf8', mode: 0o600 }
      );
      fs.renameSync(tmpPath, rotationStatePath);
    } catch (err) {
      console.error("Failed to write updated key rotation state:", err);
    }
  }
}

export function getActiveKeyVersion() {
  return activeVersion;
}

export function checkAutoKeyRotation() {
  try {
    if (isProduction && !process.env.ENCRYPTION_KEY_ROTATION_STATE) {
      // In containerized cloud deployments, scratch/ is ephemeral.
      // Automated key rotation requires persistent secrets management to prevent data loss.
      return;
    }
    if (!fs.existsSync(rotationStatePath)) return;
    const data = JSON.parse(fs.readFileSync(rotationStatePath, 'utf8'));
    const daysElapsed = (Date.now() - data.lastRotated) / (1000 * 60 * 60 * 24);
    
    if (daysElapsed >= 120) {
      console.log(`[Auto Key Rotation] Key rotation window reached (${Math.floor(daysElapsed)} days elapsed). Performing automatic rotation.`);
      
      const newVersion = `v${parseInt(activeVersion.replace('v', '')) + 1}`;
      // Generate new keys dynamically from random bytes
      const randomSeed = () => crypto.randomBytes(32).toString('hex');
      
      rotateEncryptionKeys(newVersion, {
        student: randomSeed(),
        exam: randomSeed(),
        payment: randomSeed(),
        video: randomSeed(),
        session: randomSeed()
      });
      
      console.log(`[Auto Key Rotation] Keys successfully rotated to version ${newVersion}`);
    }
  } catch (err) {
    console.error("Error during automatic key rotation check:", err);
  }
}
