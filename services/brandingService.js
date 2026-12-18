/**
 * AegisCBT — White-Label Institutional Branding Service
 * Allows any school, university, or coaching institute to rebrand their self-hosted
 * deployment via environment variables without editing frontend source code.
 *
 * Security:
 *  - Strictly sanitizes all URLs (allows only HTTPS URLs or root-relative `/...` asset paths;
 *    blocks `javascript:`, `data:`, `vbscript:`, and protocol-relative `//` URLs).
 *  - Validates accent hex colors and clamps all display strings to safe lengths.
 */

const DEFAULT_BRANDING = {
  instituteName: 'AegisCBT Institutional Portal',
  shortName: 'AegisCBT',
  tagline: 'Self-Hostable Computer-Based Testing & Fair Invigilation',
  logoUrl: '/assets/brand/aegis-emblem.png',
  accentColor: '#14b8a6',
  supportEmail: 'support@example.org',
  websiteUrl: '',
  footerText: 'Open-Source Examination Infrastructure (AGPL-3.0-or-later · Commercial: support@hrtacbt.in)'
};

function sanitizeText(value, fallback, maxLen = 120) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return fallback;
  // Strip HTML tags iteratively, control characters, and stray angle brackets to prevent injection
  let clean = raw;
  let prev = '';
  for (let pass = 0; pass < 10 && clean !== prev; pass += 1) {
    prev = clean;
    clean = clean.replace(/<[^>]*>/g, '');
  }
  clean = clean.replace(/[\u0000-\u001F\u007F<>]/g, '').trim();
  return clean ? clean.slice(0, maxLen) : fallback;
}

export function sanitizeBrandUrl(rawUrl, fallback = '', { allowRelative = true } = {}) {
  const input = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!input) return fallback;
  if (allowRelative && /^\/(?!\/)[a-zA-Z0-9._\-\/]+$/.test(input)) {
    return input.slice(0, 256);
  }
  try {
    const parsed = new URL(input);
    if (parsed.protocol === 'https:') {
      return parsed.toString().slice(0, 512);
    }
  } catch (_) {
    // Reject invalid URLs
  }
  return fallback;
}

export function sanitizeHexColor(rawColor, fallback = DEFAULT_BRANDING.accentColor) {
  const input = typeof rawColor === 'string' ? rawColor.trim() : '';
  if (/^#[0-9a-fA-F]{6}$/.test(input)) {
    return input.toLowerCase();
  }
  return fallback;
}

export function sanitizeSupportEmail(rawEmail, fallback = DEFAULT_BRANDING.supportEmail) {
  const input = typeof rawEmail === 'string' ? rawEmail.trim() : '';
  if (/^[^\s@<>]{1,64}@[^\s@<>]{1,190}\.[^\s@<>]{2,32}$/.test(input)) {
    return input;
  }
  return fallback;
}

/**
 * Resolves sanitized public institutional branding from environment variables.
 */
export function getPublicBrandingConfig(env = process.env) {
  const instituteName = sanitizeText(
    env.INSTITUTE_NAME || env.ORG_NAME || env.VITE_ORG_NAME,
    DEFAULT_BRANDING.instituteName,
    100
  );
  const shortName = sanitizeText(
    env.INSTITUTE_SHORT_NAME || env.ORG_SHORT_NAME,
    instituteName.split(/\s+/)[0] || DEFAULT_BRANDING.shortName,
    32
  );
  const tagline = sanitizeText(
    env.INSTITUTE_TAGLINE,
    DEFAULT_BRANDING.tagline,
    160
  );
  const logoUrl = sanitizeBrandUrl(
    env.INSTITUTE_LOGO_URL,
    DEFAULT_BRANDING.logoUrl,
    { allowRelative: true }
  );
  const accentColor = sanitizeHexColor(
    env.INSTITUTE_ACCENT_COLOR,
    DEFAULT_BRANDING.accentColor
  );
  const supportEmail = sanitizeSupportEmail(
    env.INSTITUTE_SUPPORT_EMAIL || env.SUPPORT_EMAIL || env.VITE_SUPPORT_EMAIL,
    DEFAULT_BRANDING.supportEmail
  );
  const websiteUrl = sanitizeBrandUrl(
    env.INSTITUTE_WEBSITE_URL || env.FRONTEND_URL,
    DEFAULT_BRANDING.websiteUrl,
    { allowRelative: false }
  );
  const footerText = sanitizeText(
    env.INSTITUTE_FOOTER_TEXT,
    `${instituteName} • ${DEFAULT_BRANDING.footerText}`,
    180
  );

  return {
    name: instituteName,
    instituteName,
    shortName,
    tagline,
    logoUrl,
    accentColor,
    supportEmail,
    websiteUrl,
    footerText
  };
}

export default {
  sanitizeBrandUrl,
  sanitizeHexColor,
  sanitizeSupportEmail,
  getPublicBrandingConfig
};
