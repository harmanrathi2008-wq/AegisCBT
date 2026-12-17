/**
 * Sanitizes external resource / document links for safe React rendering.
 * Rejects javascript:, vbscript:, data:, file:, and obfuscated control-char schemes.
 */
export function sanitizeHrefUrl(rawUrl, { fallback = '', allowRelative = false, defaultHttps = false } = {}) {
  const cleaned = String(rawUrl ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim();
  if (!cleaned) return fallback;

  if (allowRelative && (cleaned.startsWith('/') || cleaned.startsWith('#')) && !cleaned.startsWith('//')) {
    return cleaned;
  }

  // Reject any explicit scheme before optional https:// normalization so "javascript:..." never slips through
  const schemeMatch = cleaned.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
      return fallback;
    }
  }

  const candidate = schemeMatch ? cleaned : (defaultHttps ? `https://${cleaned.replace(/^\/+/, '')}` : '');
  if (!candidate) return fallback;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return fallback;
    }
    return parsed.toString();
  } catch (_) {
    return fallback;
  }
}

export function safeMarkdownUrlTransform(url) {
  const cleaned = String(url ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!cleaned) return '';
  if (cleaned.startsWith('#') || (cleaned.startsWith('/') && !cleaned.startsWith('//'))) {
    return cleaned;
  }
  const lower = cleaned.toLowerCase();
  if (lower.startsWith('mailto:')) {
    return /^mailto:[^\s?]+(?:\?.*)?$/i.test(cleaned) ? cleaned : '';
  }
  return sanitizeHrefUrl(cleaned, { fallback: '', allowRelative: true, defaultHttps: false });
}
