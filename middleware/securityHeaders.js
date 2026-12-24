import helmet from 'helmet';
import crypto from 'crypto';
import { normalizeCanonicalUrlPath } from '../services/securityUtils.js';

function getConfiguredConnectSources() {
  const urls = [
    process.env.PRIMARY_DOMAIN,
    process.env.FRONTEND_URL,
    process.env.API_DOMAIN,
    process.env.VITE_API_URL,
    process.env.PROCTOR_SERVICE_URL,
    process.env.TURN_SERVER_URL,
    process.env.WEBRTC_TURN_URL,
    process.env.LIVEKIT_URL,
    process.env.VITE_LIVEKIT_URL,
    process.env.SUPABASE_URL,
    process.env.VITE_SUPABASE_URL,
    process.env.SECURITY_SUPABASE_URL,
    process.env.VITE_SUPABASE_SHIELD_URL,
    ...(process.env.ALLOWED_ORIGINS ? String(process.env.ALLOWED_ORIGINS).split(',') : []),
    ...(process.env.CORS_ALLOWED_ORIGINS ? String(process.env.CORS_ALLOWED_ORIGINS).split(',') : [])
  ].filter(Boolean);
  const sources = new Set();
  for (const raw of urls) {
    try {
      const normalized = String(raw)
        .trim()
        .replace(/^turn:/i, 'https://')
        .replace(/^turns:/i, 'https://')
        .replace(/^stun:/i, 'https://')
        .replace(/^wss:\/\//i, 'https://')
        .replace(/^ws:\/\//i, 'http://');
      const withScheme = /^https?:\/\//i.test(normalized) ? normalized : `https://${normalized}`;
      const parsed = new URL(withScheme);
      if (parsed.hostname && !parsed.hostname.toUpperCase().includes('YOUR_DOMAIN_HERE')) {
        if (parsed.protocol === 'https:') {
          sources.add(`https://${parsed.host}`);
          sources.add(`wss://${parsed.host}`);
        } else if (parsed.protocol === 'http:' && process.env.NODE_ENV !== 'production') {
          sources.add(`http://${parsed.host}`);
          sources.add(`ws://${parsed.host}`);
        }
      }
    } catch {
      // Ignore malformed env values
    }
  }
  return Array.from(sources);
}

// Configure Helmet with robust Content Security Policy and security headers
const helmetMiddleware = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: [
        "'self'",
        (_req, res) => (res?.locals?.nonce ? `'nonce-${res.locals.nonce}'` : "'self'"),
        "https://challenges.cloudflare.com",
        "https://static.cloudflareinsights.com",
        "https://checkout.razorpay.com",
        "https://sdk.cashfree.com",
        "https://js.stripe.com"
      ],
      scriptSrcElem: [
        "'self'",
        (_req, res) => (res?.locals?.nonce ? `'nonce-${res.locals.nonce}'` : "'self'"),
        "https://challenges.cloudflare.com",
        "https://static.cloudflareinsights.com",
        "https://checkout.razorpay.com",
        "https://sdk.cashfree.com",
        "https://js.stripe.com"
      ],
      scriptSrcAttr: ["'none'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      styleSrcElem: ["'self'", "'unsafe-inline'"],
      imgSrc: [
        "'self'",
        "data:",
        "blob:",
        "https://res.cloudinary.com",
        "https://*.supabase.co",
        "https://challenges.cloudflare.com",
        "https://images.unsplash.com"
      ],
      connectSrc: [
        "'self'",
        ...getConfiguredConnectSources(),
        "https://challenges.cloudflare.com",
        "https://static.cloudflareinsights.com",
        "https://api.cloudinary.com",
        "https://res.cloudinary.com",
        "https://api.razorpay.com",
        "https://lumberjack.razorpay.com",
        "https://api.cashfree.com",
        "https://sdk.cashfree.com",
        "https://api.stripe.com",
        "https://checkout.stripe.com",
        ...(process.env.CSP_EXTRA_CONNECT_SRC
          ? String(process.env.CSP_EXTRA_CONNECT_SRC).split(',').map((s) => s.trim()).filter(Boolean)
          : []),
        ...(process.env.NODE_ENV !== 'production' ? ["ws://localhost:*", "http://localhost:*", "ws://127.0.0.1:*", "http://127.0.0.1:*"] : [])
      ],
      fontSrc: ["'self'", "data:"],
      frameSrc: [
        "'self'",
        "https://challenges.cloudflare.com",
        "https://api.razorpay.com",
        "https://checkout.razorpay.com",
        "https://sdk.cashfree.com",
        "https://payments.cashfree.com",
        "https://js.stripe.com",
        "https://checkout.stripe.com"
      ],
      childSrc: [
        "'self'",
        "blob:",
        "https://challenges.cloudflare.com",
        "https://api.razorpay.com",
        "https://checkout.razorpay.com",
        "https://sdk.cashfree.com",
        "https://js.stripe.com"
      ],
      mediaSrc: ["'self'", "blob:", "data:"],
      workerSrc: ["'self'", "blob:"],
      manifestSrc: ["'self'"],
      frameAncestors: ["'self'"],
      baseUri: ["'self'"],
      formAction: ["'self'", "https://api.razorpay.com", "https://checkout.razorpay.com", "https://payments.cashfree.com", "https://checkout.stripe.com"],
      objectSrc: ["'none'"],
      reportUri: ["/api/csp-report"],
      reportTo: ["csp-endpoint"],
      upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null
    },
  },
  // COEP: unsafe-none — HRTA loads cross-origin resources from Cloudinary, TF Hub,
  // Cloudflare, Supabase etc. require-corp/credentialless would break these.
  // CSP connect-src and COOP same-origin provide the necessary isolation instead.
  crossOriginEmbedderPolicy: false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  frameguard: { action: 'sameorigin' },
  hsts: {
    maxAge: 31536000, // 1 year
    includeSubDomains: true,
    preload: true  // Submitted to HSTS preload list for max protection
  }
});

export const syncEdgeVerificationHeaders = (req, res) => {
  if (!res || res.headersSent) return;
  const isProd = process.env.NODE_ENV === 'production';
  if (req?.cfEdgeVerified === true) {
    if (!isProd) {
      res.setHeader('X-HRTA-Edge-Node', 'CLOUDFLARE_EDGE');
    } else {
      try { res.removeHeader('X-HRTA-Edge-Node'); } catch (_) {}
    }
    res.setHeader('Server', 'cloudflare');
  } else {
    if (!isProd) {
      res.setHeader('X-HRTA-Edge-Node', 'ORIGIN_DIRECT');
    } else {
      try { res.removeHeader('X-HRTA-Edge-Node'); } catch (_) {}
    }
    res.removeHeader('Server');
  }
};

export const markCloudflareEdgeHeaders = (req, res, next) => {
  syncEdgeVerificationHeaders(req, res);
  next();
};

// Custom middleware to set Permissions-Policy and clean headers
export const configureSecurityHeaders = (req, res, next) => {
  // Generate unique, high-entropy 128-bit cryptographic nonce for every incoming HTTP request
  // Kept strictly in res.locals (never leaked via HTTP response headers)
  res.locals = res.locals || {};
  res.locals.nonce = crypto.randomBytes(16).toString('base64');
  if (process.env.NODE_ENV !== 'production') {
    res.setHeader('X-HRTA-Security-Level', 'DEFENSE_IN_DEPTH');
  } else {
    try { res.removeHeader('X-HRTA-Security-Level'); } catch (_) {}
  }
  if (req.headers['x-hrta-trace-id']) {
    const safeTraceId = String(req.headers['x-hrta-trace-id']).replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 64);
    if (safeTraceId) {
      res.setHeader('X-HRTA-Trace-ID', safeTraceId);
    }
  }

  // Apply Helmet security headers
  helmetMiddleware(req, res, (err) => {
    if (err) return next(err);

    // Set Ultra Permissions-Policy:
    // Allow essential proctoring/CBT capabilities (camera, mic, display-capture, fullscreen, screen-wake-lock)
    // Strictly disable all untrusted hardware sensors & capabilities to prevent browser fingerprinting/side-channels
    res.setHeader(
      'Permissions-Policy',
      'camera=(self), microphone=(self), display-capture=(self), fullscreen=(self), screen-wake-lock=(self), ' +
      'geolocation=(), payment=(self "https://checkout.razorpay.com" "https://js.stripe.com" "https://sdk.cashfree.com"), usb=(), accelerometer=(), gyroscope=(), magnetometer=(), midi=(), identity-credentials-get=()'
    );

    // Cross-Origin Isolation Headers
    // COOP: same-origin-allow-popups — compatible with iframe preview & auth popups
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    // COEP: unsafe-none — HRTA loads from Cloudinary, TF Hub, Cloudflare, Supabase.
    res.setHeader('Cross-Origin-Embedder-Policy', 'unsafe-none');
    // CORP: same-site in production, cross-origin in non-production preview iframes
    res.setHeader('Cross-Origin-Resource-Policy', process.env.NODE_ENV === 'production' ? 'same-site' : 'cross-origin');

    // Anti-DNS Exfiltration (disables background speculative DNS resolution)
    res.setHeader('X-DNS-Prefetch-Control', 'off');

    // Anti-Cross-Domain Policy Exploitation (disables crossdomain.xml loading)
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');

    // Anti-Download Execution for legacy clients
    res.setHeader('X-Download-Options', 'noopen');

    // Strict MIME-Sniffing Defense
    res.setHeader('X-Content-Type-Options', 'nosniff');

    // Ultra Anti-Disk Caching Shield: Forces zero disk/history caching on all API & sensitive endpoints
    // Preserves static asset caching for lightning-fast page delivery
    if (normalizeCanonicalUrlPath(req.originalUrl || req.path || '/').startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.setHeader('Surrogate-Control', 'no-store');
    }

    // Clean headers to prevent server technology fingerprinting (edge tag synced post-verifyCloudflareSecret)
    res.removeHeader('X-Powered-By');
    syncEdgeVerificationHeaders(req, res);
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Vary', 'Origin');

    // Prevent search engine crawlers from indexing API responses
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');

    // Strict Edge & Origin Secret Leakage Shield:
    // Ensures internal Cloudflare -> Origin authentication tokens are NEVER leaked in HTTP response headers.
    const SENSITIVE_SECRET_HEADERS = [
      'x-hrta-edge-secret',
      'x-hrta-cloudflare-secret',
      'x-render-secret',
      'x-cloudflare-secret',
      'x-stepup-secret'
    ];

    res.setHeader('Reporting-Endpoints', 'csp-endpoint="/api/csp-report"');

    for (const h of SENSITIVE_SECRET_HEADERS) {
      res.removeHeader(h);
    }

    // Intercept res.setHeader to prevent any downstream middleware, route, or error handler
    // from attaching internal edge tokens to outgoing HTTP responses
    const originalSetHeader = res.setHeader.bind(res);
    res.setHeader = function (name, value) {
      if (name && typeof name === 'string') {
        const lowerName = name.toLowerCase();
        if (SENSITIVE_SECRET_HEADERS.includes(lowerName)) {
          return this; // Silently drop sensitive secret response header
        }
      }
      return originalSetHeader(name, value);
    };

    // Intercept res.writeHead to sanitize headers for all status codes (2xx, 3xx redirects, 4xx, 5xx)
    const originalWriteHead = res.writeHead.bind(res);
    res.writeHead = function (statusCode, ...args) {
      res.setHeader('Reporting-Endpoints', 'csp-endpoint="/api/csp-report"');

    for (const h of SENSITIVE_SECRET_HEADERS) {
        try { res.removeHeader(h); } catch (_) {}
      }
      try {
        const isProd = process.env.NODE_ENV === 'production';
        if (req?.cfEdgeVerified === true) {
          if (!isProd) {
            originalSetHeader('X-HRTA-Edge-Node', 'CLOUDFLARE_EDGE');
          } else {
            try { res.removeHeader('X-HRTA-Edge-Node'); } catch (_) {}
          }
          originalSetHeader('Server', 'cloudflare');
        } else {
          if (!isProd) {
            originalSetHeader('X-HRTA-Edge-Node', 'ORIGIN_DIRECT');
          } else {
            try { res.removeHeader('X-HRTA-Edge-Node'); } catch (_) {}
          }
          try { res.removeHeader('Server'); } catch (_) {}
        }
      } catch (_) {}
      return originalWriteHead(statusCode, ...args);
    };

    next();
  });
};

