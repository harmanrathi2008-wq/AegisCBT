import { sanitizeObjectKeys, DEFAULT_MAX_OBJECT_DEPTH } from '../services/securityUtils.js';
import { runLinearTagSanitizer } from '../src/lib/htmlTagSanitizer.js';

const INPUT_FORBIDDEN_CONTAINER_TAGS = new Set(['script', 'iframe', 'object', 'embed', 'applet', 'base']);

/**
 * Input Sanitizer & Protocol Smuggling Guard (ES Module)
 * Depth-bounded, fail-closed request sanitization against XSS, prototype pollution,
 * deeply nested JSON DoS, HTTP parameter pollution, and method/URL override spoofing.
 */

export const MAX_PAYLOAD_DEPTH = DEFAULT_MAX_OBJECT_DEPTH;

const SAFE_BINARY_DATA_URI_RE = /^data:(?:image\/(?:png|jpeg|jpg|webp|gif)|application\/pdf|audio\/(?:mpeg|mp3|wav|ogg|webm));base64,[A-Za-z0-9+/=\r\n\t ]+$/i;
const BINARY_PAYLOAD_KEYS = new Set([
  'imageData',
  'faceSnapshot',
  'file',
  'signature',
  'pdfBase64',
  'audioData',
  'croppedImage'
]);
const DANGEROUS_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ACTIVE_SCRIPT_SCHEME_RE = /javascript\s*:|vbscript\s*:|data\s*:\s*(?:text\/html|image\/svg\+xml)|\bon[a-z]{2,20}\s*=/i;
const OVERRIDE_SPOOF_HEADERS = [
  'x-http-method-override',
  'x-method-override',
  'x-original-url',
  'x-rewrite-url'
];

function createDepthOrCycleError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

export function sanitizeString(str, key = '') {
  if (typeof str !== 'string') return str;

  const clean = str.includes('\0') ? str.replace(/\0/g, '') : str;

  // Skip verified binary data URIs and validated raw Base64 raster media payloads only
  if (
    SAFE_BINARY_DATA_URI_RE.test(clean) ||
    (BINARY_PAYLOAD_KEYS.has(key) && /^[A-Za-z0-9+/=_\s-]+$/.test(clean) && !/(?:javascript|vbscript|data)\s*:/i.test(clean))
  ) {
    return clean;
  }

  // Prevent ReDoS on long benign exam notes lacking HTML markup or active script vectors
  if (clean.length > 2048 && !/[<>]/.test(clean) && !ACTIVE_SCRIPT_SCHEME_RE.test(clean)) {
    return clean;
  }

  // Neutralize active HTML embeds, script tags, event handlers, and executable URI schemes
  // using an O(N) linear tag scanner + fixed-point scheme loop while preserving math like "x < y".
  let out = runLinearTagSanitizer(clean, {
    containerTags: INPUT_FORBIDDEN_CONTAINER_TAGS,
    allowLeadingWhitespace: false
  });
  let prev = '';
  let passes = 0;
  do {
    prev = out;
    out = out
      .replace(/(^|[^a-z-])on([a-z]{2,20})\s*=/gi, '$1data-blocked-on$2=')
      .replace(/(^|(?<![a-z-]))javascript\s*:/gi, 'no-javascript:')
      .replace(/(^|(?<![a-z-]))vbscript\s*:/gi, 'no-vbscript:')
      .replace(/data\s*:\s*(?:text\/html|image\/svg\+xml)/gi, 'data:text/plain');
    passes += 1;
  } while (out !== prev && passes < 32);
  return out;
}

export function sanitizeObject(
  obj,
  { maxDepth = MAX_PAYLOAD_DEPTH, _depth = 0, _ancestors = null } = {}
) {
  if (_depth > maxDepth) {
    throw createDepthOrCycleError(
      `Payload nesting depth exceeded safe limit (${maxDepth}).`,
      'PAYLOAD_DEPTH_EXCEEDED'
    );
  }
  if (!obj || typeof obj !== 'object' || Buffer.isBuffer(obj)) return obj;

  const ancestors = _ancestors || new Set();
  if (ancestors.has(obj)) {
    throw createDepthOrCycleError('Circular object reference is not allowed.', 'CIRCULAR_PAYLOAD');
  }
  ancestors.add(obj);

  try {
    if (Array.isArray(obj)) {
      return obj.map((item) =>
        typeof item === 'string'
          ? sanitizeString(item)
          : sanitizeObject(item, { maxDepth, _depth: _depth + 1, _ancestors: ancestors })
      );
    }

    const sanitized = {};
    for (const [key, value] of Object.entries(obj)) {
      if (DANGEROUS_OBJECT_KEYS.has(key) || key.includes('\0')) {
        continue;
      }
      if (typeof value === 'string') {
        sanitized[key] = sanitizeString(value, key);
      } else if (typeof value === 'object' && value !== null) {
        sanitized[key] = sanitizeObject(value, {
          maxDepth,
          _depth: _depth + 1,
          _ancestors: ancestors
        });
      } else {
        sanitized[key] = value;
      }
    }
    return sanitized;
  } finally {
    ancestors.delete(obj);
  }
}

function applyContainerPass(req, res, next, { sanitizeValues }) {
  try {
    for (const containerKey of ['body', 'query', 'params']) {
      const container = req[containerKey];
      if (!container || typeof container !== 'object') continue;
      req[containerKey] = sanitizeValues
        ? sanitizeObject(container)
        : sanitizeObjectKeys(container);
    }
    return next();
  } catch (err) {
    console.warn(`[Sanitizer Blocked] Rejected payload (${err?.code || 'INVALID_PAYLOAD'}):`, err?.message || 'error');
    return res.status(400).json({
      error: 'Malformed or excessively nested request payload.',
      code: err?.code || 'INVALID_PAYLOAD'
    });
  }
}

export function sanitizeObjectKeysMiddleware(req, res, next) {
  return applyContainerPass(req, res, next, { sanitizeValues: false });
}

export function sanitizeInputPayload(req, res, next) {
  return applyContainerPass(req, res, next, { sanitizeValues: true });
}

/**
 * Neutralizes HTTP Method/URL override header smuggling and collapses duplicated scalar
 * query-string arrays (HTTP Parameter Pollution) so downstream handlers always see deterministic values.
 */
export function protocolSmugglingGuardMiddleware(req, res, next) {
  const headers = req?.headers || {};
  for (const headerName of OVERRIDE_SPOOF_HEADERS) {
    if (headers[headerName] !== undefined) {
      return res.status(403).json({
        error: 'Method or URL override headers are prohibited.',
        code: 'HEADER_OVERRIDE_BLOCKED'
      });
    }
  }

  if (req?.query && typeof req.query === 'object') {
    for (const [k, v] of Object.entries(req.query)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
        delete req.query[k];
        continue;
      }
      if (Array.isArray(v)) {
        const lastScalar = [...v].reverse().find((item) => item !== undefined && item !== null);
        Object.defineProperty(req.query, k, {
          value: lastScalar !== undefined ? lastScalar : '',
          enumerable: true,
          writable: true,
          configurable: true
        });
      }
    }
  }

  return next();
}
