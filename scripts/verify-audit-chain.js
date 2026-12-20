#!/usr/bin/env node
/**
 * Verify a signed_audit_logs export and optional externally stored WORM checkpoints.
 * Checkpoint input is JSON: [{"body":"<exact raw webhook body>","signature":"sha256=<hex>"}].
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();
const { verifyLogChainDetailed } = await import('../services/cryptoService.js');

function readArg(name) {
  const prefix = `--${name}=`;
  const value = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return value ? value.slice(prefix.length) : '';
}

function fail(message) {
  console.error(`Audit verification FAILED: ${message}`);
  process.exitCode = 1;
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function computeMerkleRoot(values) {
  let level = values.map((value) => sha256(value));
  if (level.length === 0) return sha256('');
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const right = level[i + 1] || level[i];
      next.push(sha256(`${level[i]}:${right}`));
    }
    level = next;
  }
  return level[0];
}

function timingSafeTextEqual(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function loadJson(fileName, label) {
  const target = path.resolve(fileName);
  if (!fs.existsSync(target)) throw new Error(`${label} file not found: ${target}`);
  return JSON.parse(fs.readFileSync(target, 'utf8'));
}

function verifyWormCheckpoints(checkpointFile, logs) {
  const source = loadJson(checkpointFile, 'WORM checkpoint');
  const checkpoints = Array.isArray(source) ? source : (source.checkpoints || [source]);
  const secret = String(process.env.AUDIT_WORM_SECRET || process.env.APP_HMAC_SECRET || '').trim();
  if (!secret) throw new Error('Set AUDIT_WORM_SECRET (or APP_HMAC_SECRET) to verify WORM checkpoint signatures.');
  if (!Array.isArray(checkpoints) || checkpoints.length === 0) throw new Error('No WORM checkpoints were found.');

  const orderedLogs = [...logs].sort((a, b) => Number(a.seq_num) - Number(b.seq_num));
  for (let index = 0; index < checkpoints.length; index++) {
    const checkpoint = checkpoints[index];
    if (typeof checkpoint?.body !== 'string' || typeof checkpoint?.signature !== 'string') {
      throw new Error(`Checkpoint ${index + 1} must contain its exact raw webhook body and signature header.`);
    }
    const supplied = checkpoint.signature.replace(/^sha256=/i, '').trim();
    const expected = crypto.createHmac('sha256', secret).update(checkpoint.body).digest('hex');
    if (!timingSafeTextEqual(supplied, expected)) throw new Error(`Checkpoint ${index + 1} signature is invalid.`);

    const payload = JSON.parse(checkpoint.body);
    const firstSeq = Number(payload.first_seq_num);
    const lastSeq = Number(payload.last_seq_num);
    if (!Number.isSafeInteger(firstSeq) || firstSeq < 1 || !Number.isSafeInteger(lastSeq) || lastSeq < firstSeq) {
      throw new Error(`Checkpoint ${index + 1} has no valid sequence range; export the matching audit rows and regenerate the checkpoint with Migration 52.`);
    }
    const range = orderedLogs.filter((row) => Number(row.seq_num) >= firstSeq && Number(row.seq_num) <= lastSeq);
    if (range.length !== Number(payload.record_count) || range.length !== lastSeq - firstSeq + 1) {
      throw new Error(`Checkpoint ${index + 1} sequence range is missing or incomplete in the supplied audit export.`);
    }
    if (Number(range[0].seq_num) !== firstSeq || Number(range.at(-1).seq_num) !== lastSeq) {
      throw new Error(`Checkpoint ${index + 1} sequence bounds do not match the supplied audit rows.`);
    }
    if (range.at(-1).entry_hash !== payload.head_entry_hash || range.at(-1).signature !== payload.head_signature) {
      throw new Error(`Checkpoint ${index + 1} head does not match the supplied audit rows.`);
    }
    if (computeMerkleRoot(range.map((row) => row.entry_hash)) !== payload.merkle_root) {
      throw new Error(`Checkpoint ${index + 1} Merkle root does not match the supplied audit rows.`);
    }
  }
  return checkpoints.length;
}

try {
  const inputFile = readArg('file');
  if (!inputFile) throw new Error('Usage: node scripts/verify-audit-chain.js --file=./backups/snapshot.json [--checkpoint-file=./worm/checkpoints.json] [--hash-only] [--anchor-signature=HEX --anchor-hash=HEX]');
  const input = loadJson(inputFile, 'Audit export');
  const logs = Array.isArray(input) ? input : (input.tables?.signed_audit_logs || input.signed_audit_logs);
  if (!Array.isArray(logs) || logs.length === 0) throw new Error('The input must contain a non-empty signed_audit_logs array.');

  const hashOnly = process.argv.includes('--hash-only');
  if (!hashOnly && !process.env.AUDIT_SECRET && !process.env.SUPER_ADMIN_SECRET) {
    throw new Error('Set AUDIT_SECRET (or SUPER_ADMIN_SECRET) to verify HMAC signatures, or pass --hash-only to verify the public hash chain only.');
  }
  const result = verifyLogChainDetailed(logs, {
    verifyHmac: !hashOnly,
    expectedAnchorSignature: readArg('anchor-signature') || undefined,
    expectedAnchorHash: readArg('anchor-hash') || undefined
  });
  if (!result.isValid) {
    fail(`chain mismatch: ${result.totalRecords} rows, references=${result.refMismatches}, hashes=${result.hashMismatches}, HMAC=${result.sigMismatches}, first failure index=${result.firstFailedIndex}`);
  } else {
    console.log(`Audit chain verified: ${result.totalRecords} rows; ${result.hmacChecked ? 'HMAC and SHA-256 links checked.' : 'SHA-256 links checked; HMAC not checked.'}`);
  }

  const checkpointFile = readArg('checkpoint-file');
  if (checkpointFile) {
    const count = verifyWormCheckpoints(checkpointFile, logs);
    console.log(`WORM checkpoints verified: ${count} signed checkpoint(s), including sequence ranges and Merkle roots.`);
  }
} catch (error) {
  fail(error.message || 'Unknown verification error.');
}
