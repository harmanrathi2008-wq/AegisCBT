/**
 * AegisCBT — Client White-Label Branding Hook & Cache
 * Fetches sanitized institutional branding from `/api/public/branding` once per session.
 */

import { useState, useEffect } from 'react';

const DEFAULT_CLIENT_BRANDING = {
  name: import.meta.env?.VITE_ORG_NAME || 'AegisCBT Institutional Portal',
  instituteName: import.meta.env?.VITE_ORG_NAME || 'AegisCBT Institutional Portal',
  shortName: (import.meta.env?.VITE_ORG_NAME || 'AegisCBT').split(/\s+/)[0],
  tagline: 'Self-Hostable Computer-Based Testing & Fair Invigilation',
  logoUrl: '/assets/brand/aegis-emblem.png',
  accentColor: '#14b8a6',
  supportEmail: import.meta.env?.VITE_SUPPORT_EMAIL || 'support@example.org',
  websiteUrl: '',
  footerText: 'Open-Source Examination Infrastructure (AGPL-3.0-or-later · Commercial: support@hrtacbt.in)'
};

let cachedBranding = null;
let inflightPromise = null;

export async function fetchPublicBranding() {
  if (cachedBranding) return cachedBranding;
  if (inflightPromise) return inflightPromise;

  const base = import.meta.env?.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : '');
  inflightPromise = fetch(`${base}/api/public/branding`, {
    headers: { 'X-HRTA-CSRF': '1' }
  })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (data?.success && data?.branding) {
        cachedBranding = { ...DEFAULT_CLIENT_BRANDING, ...data.branding };
        return cachedBranding;
      }
      return DEFAULT_CLIENT_BRANDING;
    })
    .catch(() => DEFAULT_CLIENT_BRANDING)
    .finally(() => {
      inflightPromise = null;
    });

  return inflightPromise;
}

export function useBranding() {
  const [branding, setBranding] = useState(cachedBranding || DEFAULT_CLIENT_BRANDING);

  useEffect(() => {
    let active = true;
    fetchPublicBranding().then((cfg) => {
      if (active && cfg) setBranding(cfg);
    });
    return () => {
      active = false;
    };
  }, []);

  return branding;
}

export default {
  fetchPublicBranding,
  useBranding
};
