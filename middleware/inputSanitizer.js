/**
 * Input Sanitizer Middleware (ES Module)
 * Recursively cleans user input strings across body, query, and params
 * to prevent XSS script tag injection and malicious payload execution.
 */

const SAFE_BINARY_DATA_URI_RE = /^data:(?:image\/(?:png|jpeg|jpg|webp|gif)|application\/pdf|audio\/(?:mpeg|mp3|wav|ogg|webm));base64,/i;

export function sanitizeString(str, key = '') {
  if (typeof str !== 'string') return str;
  
  // Skip verified binary data URIs and raw raster media payloads to prevent corruption
  if (
    SAFE_BINARY_DATA_URI_RE.test(str) ||
    ((key === 'imageData' || key === 'faceSnapshot' || key === 'file' || key === 'signature') && !/[<>]/.test(str) && !/javascript\s*:/i.test(str))
  ) {
    return str;
  }

  // Prevent ReDoS on long base64/benign strings lacking HTML markup or active script vectors
  if (str.length > 2048 && !/[<>]/.test(str) && !/javascript\s*:|\bon[a-z]{2,20}\s*=/i.test(str)) {
    return str;
  }
  
  // Neutralize dangerous script tags, bounded event handlers, and javascript URIs
  return str
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/\bon([a-z]{2,20})\s*=/gi, 'data-blocked-on$1=')
    .replace(/javascript\s*:/gi, 'no-javascript:');
}

export function sanitizeObject(obj) {
  if (!obj || typeof obj !== 'object' || Buffer.isBuffer(obj)) return obj;
  
  if (Array.isArray(obj)) {
    return obj.map(item => (typeof item === 'string' ? sanitizeString(item) : sanitizeObject(item)));
  }
  
  const sanitized = {};
  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === 'string') {
      sanitized[key] = sanitizeString(value, key);
    } else if (typeof value === 'object' && value !== null) {
      sanitized[key] = sanitizeObject(value);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

export function sanitizeInputPayload(req, res, next) {
  try {
    if (req.body && typeof req.body === 'object') {
      req.body = sanitizeObject(req.body);
    }
    if (req.query && typeof req.query === 'object') {
      req.query = sanitizeObject(req.query);
    }
    if (req.params && typeof req.params === 'object') {
      req.params = sanitizeObject(req.params);
    }
  } catch (err) {
    console.error('[Sanitizer Error]', err.message);
  }
  next();
}
