/**
 * HRTA Shield — Canary Trap System (Honeypot Middleware)
 * ======================================================
 * Decoy endpoints that trap automated scanners and malicious reconnaissance.
 * Any request to these honeypot paths triggers an instant IP ban and critical threat alert.
 *
 * AI Labyrinth: Hidden decoy paths serve fake infinite-loop content to unwanted AI scrapers,
 * wasting their resources while the real site remains unaffected.
 */

import { pushSecurityEvent } from '../services/securityEventQueue.js';
import { banIpAddress, extractRealClientIp } from './blockManager.js';
import { buildForbiddenHtmlPage } from './errorTemplates.js';

// Decoy Honeypot Routes — trigger instant ban
const CANARY_TRAP_PATHS = [
  '/.env',
  '/.env.local',
  '/.env.production',
  '/.git',
  '/.git/config',
  '/.git/HEAD',
  '/secret-admin',
  '/backup.zip',
  '/backup.sql',
  '/database.sql',
  '/db_dump.sql',
  '/admin-login.php',
  '/wp-login.php',
  '/wp-login',
  '/wp-admin',
  '/wp-config',
  '/phpmyadmin',
  '/config.json',
  '/server-status',
  '/api/v1/admin/dump',
  '/actuator',
  '/actuator/env',
  '/swagger-ui.html',
  '/console'
];

// AI Labyrinth — fake content maze for unwanted AI scrapers/crawlers.
// These URLs are hidden (not linked publicly). Only bots blindly following
// links or scanning all paths will hit them. Responds with fake, infinite
// AI-generated-looking content to waste the scraper's compute/bandwidth.
const AI_LABYRINTH_PATHS = [
  '/ai-data/index',
  '/ai-data/content',
  '/ai-data/articles',
  '/ai-data/pages',
  '/ai-data/posts',
  '/ai-data/feed',
  '/data-export/all',
  '/data-export/users',
  '/hidden/content',
  '/hidden/data',
  '/internal/export',
  '/ml-training-data',
  '/llm-data/corpus',
  '/llm-data/training',
  '/scrape-me',
  '/raw-data'
];

// Known GOOD AI crawlers to exempt from the labyrinth (they respect robots.txt)
const GOOD_CRAWLER_PATTERNS = /googlebot|google-extended|bingbot|slurp|duckduckbot|baiduspider|yandexbot|gptbot|chatgpt|oai-searchbot|claudebot|anthropic|perplexitybot|applebot|ccbot|cohere|diffbot|bytespider|facebookbot|amazonbot/i;

// Rogue / unlisted AI scrapers that should be caught in the labyrinth
const ROGUE_SCRAPER_PATTERNS = /scrapy|wget|curl\/|python-requests|go-http-client|okhttp|libwww|java\/|axios\/|node-fetch|puppeteer|headless|phantomjs|selenium|playwright|zgrab|masscan|nmap|nikto|sqlmap|dirbuster|gobuster|nuclei|openai-assistants|bytedance|tiktok-crawler|petal|petalbot|semrush|ahrefs|majestic|mj12bot|dotbot|rogerbot|seznambot|gigabot|exabot|ia_archiver/i;

/**
 * Generates a fake AI-labyrinth page with random fake "data" to waste scraper resources.
 */
function buildLabyrinthPage(req) {
  const fakeLinks = AI_LABYRINTH_PATHS
    .map(p => `<li><a href="${p}/${Math.random().toString(36).slice(2)}">${p.slice(1)}-${Date.now()}</a></li>`)
    .join('\n');

  const fakeParagraphs = Array.from({ length: 12 }, (_, i) =>
    `<p>Section ${i + 1}: ${Array.from({ length: 30 }, () =>
      Math.random().toString(36).slice(2)).join(' ')}</p>`
  ).join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta name="robots" content="noindex, nofollow">
  <meta name="ai-training" content="disallowed">
  <title>HRTA Data Archive — Page ${Math.floor(Math.random() * 9999)}</title>
</head>
<body>
  <h1>HRTA Content Repository</h1>
  ${fakeParagraphs}
  <h2>Related Resources</h2>
  <ul>${fakeLinks}</ul>
  <!-- Generated: ${new Date().toISOString()} | Request: ${Math.random().toString(36).slice(2, 10)} -->
</body>
</html>`;
}

/**
 * Express Middleware for Canary Honeypot + AI Labyrinth Enforcement
 */
export function hrtaCanaryTrapMiddleware(req, res, next) {
  if (req.method === 'OPTIONS') {
    return next();
  }

  const reqPath = (req.originalUrl || req.url || '').toLowerCase().split('?')[0];
  const ua = req.headers['user-agent'] || '';

  // ── 1. Canary Trap: Instant ban for scanner honeypot routes ──────────────────
  const matchedCanary = CANARY_TRAP_PATHS.find(path => reqPath === path || reqPath.startsWith(path + '/'));

  if (matchedCanary) {
    const clientIp = req.realIp || extractRealClientIp(req) || 'unknown';

    console.warn(`[HRTA Shield Canary Trap] Honeypot hit! IP: ${clientIp} Path: ${reqPath}`);

    pushSecurityEvent({
      severity: 'critical',
      alert_type: 'CANARY_HONEYPOT_TRIGGERED',
      description: `Automated scanner triggered decoy canary route: ${reqPath}`,
      ip_address: clientIp,
      metadata: { path: reqPath, matchedCanary, userAgent: ua, method: req.method }
    });

    // Enforce instant 24-hour IPS ban (RAM + Redis + Security DB + optional Cloudflare Edge)
    if (clientIp && clientIp !== 'unknown') {
      banIpAddress(clientIp, `Canary Honeypot Triggered (${matchedCanary})`, 1440).catch((err) => {
        console.warn('[HRTA Shield Canary Trap] Auto-ban failed:', err?.message || 'error');
      });
    }

    const acceptsHtml = (req.headers['accept'] || '').toLowerCase().includes('text/html');
    if (acceptsHtml) {
      return res.status(403).send(buildForbiddenHtmlPage(req, 'Security Gateway Policy Violation — Honeypot Probing Blocked'));
    }
    return res.status(403).json({ error: 'Access Denied', requestId: `HRTA-${Math.random().toString(36).substring(2, 8).toUpperCase()}` });
  }

  // ── 2. AI Labyrinth: Serve fake maze content to rogue scrapers ───────────────
  const isLabyrinthPath = AI_LABYRINTH_PATHS.some(p => reqPath === p || reqPath.startsWith(p + '/'));

  if (isLabyrinthPath) {
    // Exempt known good crawlers that respect robots.txt
    if (GOOD_CRAWLER_PATTERNS.test(ua)) {
      return res.status(404).send('Not Found');
    }

    const clientIp = req.realIp || extractRealClientIp(req) || 'unknown';
    const isRogue = ROGUE_SCRAPER_PATTERNS.test(ua) || !ua;

    if (isRogue) {
      console.warn(`[HRTA AI Labyrinth] Rogue scraper trapped! IP: ${clientIp} UA: ${ua.slice(0, 80)}`);
      pushSecurityEvent({
        severity: 'medium',
        alert_type: 'AI_LABYRINTH_TRAP',
        description: `Rogue AI scraper entered labyrinth: ${reqPath}`,
        ip_address: clientIp,
        metadata: { path: reqPath, userAgent: ua, method: req.method }
      });
    }

    // Serve fake labyrinth content — wastes scraper resources
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(buildLabyrinthPage(req));
  }

  next();
}
