import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { PORTAL_URL } from '@/lib/api';

const PUBLIC_METADATA = {
  '/': {
    title: 'HRTA AEGIS | Institutional Examination & Learning Platform',
    description: 'HRTA AEGIS provides high-integrity institutional examination management, standardized candidate assessments, and authenticated scorecard verification.',
    canonicalPath: '/',
    isPublic: true,
  },
  '/pricing': {
    title: 'Pricing & Institutional Plans | HRTA AEGIS Platform',
    description: 'Explore transparent pricing, exam credits, candidate subscription packages, and institutional assessment plans for the HRTA examination platform.',
    canonicalPath: '/pricing',
    isPublic: true,
  },
  '/about': {
    title: 'About | HRTA AEGIS Examination Infrastructure',
    description: 'Learn about HRTA AEGIS, our mission for high-integrity academic evaluations, and our standardized institutional assessment platform.',
    canonicalPath: '/about',
    isPublic: true,
  },
  '/features': {
    title: 'Platform Features & Capabilities | HRTA',
    description: 'Discover HRTA examination platform features including structured assessment delivery, automated evaluation, and verifiable scorecards.',
    canonicalPath: '/features',
    isPublic: true,
  },
  '/security': {
    title: 'Governance & Data Protection | HRTA',
    description: 'Review the institutional governance framework, data protection principles, and compliance standards maintained across HRTA.',
    canonicalPath: '/security',
    isPublic: true,
  },
  '/how-it-works': {
    title: 'How It Works | Candidate Examination Guide | HRTA',
    description: 'Step-by-step guide for candidates taking online examinations on the HRTA testing agency platform.',
    canonicalPath: '/how-it-works',
    isPublic: true,
  },
  '/contact': {
    title: 'Contact HRTA Support & Administration',
    description: 'Get in touch with HRTA AEGIS candidate support and technical administration team.',
    canonicalPath: '/contact',
    isPublic: true,
  },
  '/verify-scorecard': {
    title: 'Public Scorecard Verification | HRTA',
    description: 'Verify the authenticity and validity of official HRTA candidate scorecards and examination certificates.',
    canonicalPath: '/verify-scorecard',
    isPublic: true,
  },
  '/scorecard/verify': {
    title: 'Scorecard Verification Portal | HRTA',
    description: 'Instant verification of official HRTA examination results, percentiles, and authenticated scorecards.',
    canonicalPath: '/scorecard/verify',
    isPublic: true,
  },
  '/apply': {
    title: 'Candidate Registration & Examination Application | HRTA',
    description: 'Apply online for scheduled HRTA entrance simulations, register candidate profile, and enroll in upcoming mock assessments.',
    canonicalPath: '/apply',
    isPublic: true,
  },
  '/privacy': {
    title: 'Privacy Policy | HRTA AEGIS',
    description: 'Official privacy policy and candidate data protection commitments of HRTA AEGIS.',
    canonicalPath: '/privacy',
    isPublic: true,
  },
  '/terms': {
    title: 'Terms of Use & Examination Policy | HRTA',
    description: 'Terms and conditions, candidate code of conduct, and examination regulations governing HRTA portal access.',
    canonicalPath: '/terms',
    isPublic: true,
  },
};

export default function SEOHead() {
  const location = useLocation();
  const path = location.pathname;

  useEffect(() => {
    const meta = PUBLIC_METADATA[path];
    const isExplicitlyPublic = Boolean(meta && meta.isPublic);

    // 1. Update Document Title
    if (meta?.title) {
      document.title = meta.title;
    } else if (path.startsWith('/admin')) {
      document.title = 'HRTA Admin Portal (Restricted Access)';
    } else if (path.startsWith('/student')) {
      document.title = 'HRTA Student Portal';
    } else if (path === '/login') {
      document.title = 'HRTA Candidate & Admin Sign In';
    }

    // Helper: update or create meta tag by name
    const setMetaTag = (name, content) => {
      let tag = document.querySelector(`meta[name="${name}"]`);
      if (!tag) {
        tag = document.createElement('meta');
        tag.setAttribute('name', name);
        document.head.appendChild(tag);
      }
      tag.setAttribute('content', content);
    };

    // 2. Update Meta Description
    if (meta?.description) {
      setMetaTag('description', meta.description);
    }

    // 3. Search Engine & AI Crawler Directives
    // On all public pages: completely allow Google, Bing, and all AI crawlers (GPTBot, ClaudeBot, PerplexityBot, etc.)
    // On private application areas (/admin, /student, /exam): strictly disallow
    if (isExplicitlyPublic) {
      const publicContent = 'index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1';
      setMetaTag('robots', publicContent);
      setMetaTag('googlebot', publicContent);
      setMetaTag('bingbot', publicContent);
      setMetaTag('google-extended', 'index, follow');
      setMetaTag('gptbot', 'index, follow');
      setMetaTag('claudebot', 'index, follow');
      setMetaTag('perplexitybot', 'index, follow');
      setMetaTag('applebot', 'index, follow');
      setMetaTag('applebot-extended', 'index, follow');
    } else {
      const privateContent = 'noindex, nofollow, noarchive, nosnippet';
      setMetaTag('robots', privateContent);
      setMetaTag('googlebot', privateContent);
      setMetaTag('bingbot', privateContent);
      setMetaTag('google-extended', 'none');
      setMetaTag('gptbot', 'none');
      setMetaTag('claudebot', 'none');
      setMetaTag('perplexitybot', 'none');
      setMetaTag('applebot', 'none');
      setMetaTag('applebot-extended', 'none');
    }

    // 4. Update Canonical Link
    const resolvedOrigin = PORTAL_URL || (typeof window !== 'undefined' ? window.location.origin : '');
    const canonicalUrl = meta?.canonicalPath && resolvedOrigin ? `${resolvedOrigin}${meta.canonicalPath}` : '';

    let canonicalTag = document.querySelector('link[rel="canonical"]');
    if (!canonicalTag) {
      canonicalTag = document.createElement('link');
      canonicalTag.setAttribute('rel', 'canonical');
      document.head.appendChild(canonicalTag);
    }
    if (canonicalUrl) {
      canonicalTag.setAttribute('href', canonicalUrl);
    } else {
      canonicalTag.removeAttribute('href');
    }

    // 5. Open Graph & Twitter Social/Crawler Meta Tags
    const setOgTag = (property, content) => {
      let og = document.querySelector(`meta[property="${property}"]`);
      if (!og) {
        og = document.createElement('meta');
        og.setAttribute('property', property);
        document.head.appendChild(og);
      }
      if (content) og.setAttribute('content', content);
    };

    if (isExplicitlyPublic) {
      const emblemUrl = resolvedOrigin ? `${resolvedOrigin}/assets/brand/aegis-orbit-logo.png` : '/assets/brand/aegis-orbit-logo.png';
      setOgTag('og:title', meta.title);
      setOgTag('og:description', meta.description);
      if (canonicalUrl) setOgTag('og:url', canonicalUrl);
      setOgTag('og:type', 'website');
      setOgTag('og:image', emblemUrl);
      setOgTag('og:site_name', 'HRTA AEGIS');
      setMetaTag('twitter:card', 'summary_large_image');
      setMetaTag('twitter:title', meta.title);
      setMetaTag('twitter:description', meta.description);
      setMetaTag('twitter:image', emblemUrl);
    }
  }, [location.pathname]);

  return null;
}
