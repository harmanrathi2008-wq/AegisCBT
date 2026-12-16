/**
 * Pure domain helpers for real-time System Status & API Health Monitoring.
 * Decoupled from React/DOM so latency classification, health aggregation,
 * and rolling history logic can be thoroughly unit-tested.
 */

export const CORE_SERVICE_IDS = ['supabase', 'livekit', 'turnstile'];

export const DEFAULT_CORE_SERVICES = [
  {
    id: 'supabase',
    name: 'Supabase Database & Auth',
    category: 'Core Database',
    status: 'checking',
    configured: false,
    latencyMs: null,
    message: 'Waiting for initial connectivity probe...'
  },
  {
    id: 'livekit',
    name: 'LiveKit WebRTC SFU',
    category: 'Live Proctoring',
    status: 'checking',
    configured: false,
    latencyMs: null,
    message: 'Waiting for initial connectivity probe...'
  },
  {
    id: 'turnstile',
    name: 'Cloudflare Turnstile',
    category: 'Bot Protection',
    status: 'checking',
    configured: false,
    latencyMs: null,
    message: 'Waiting for initial connectivity probe...'
  }
];

/**
 * Classifies measured round-trip latency into a deterministic quality band.
 */
export function classifyLatency(latencyMs) {
  if (typeof latencyMs !== 'number' || !Number.isFinite(latencyMs) || latencyMs < 0) {
    return { band: 'none', label: 'N/A' };
  }
  if (latencyMs <= 300) return { band: 'fast', label: 'Optimal' };
  if (latencyMs <= 1200) return { band: 'moderate', label: 'Elevated' };
  return { band: 'slow', label: 'High Latency' };
}

/**
 * Computes overall health summary from normalized service list.
 * Core services (Supabase, LiveKit, Turnstile) drive overall severity.
 */
export function computeOverallHealth(services = []) {
  if (!Array.isArray(services) || services.length === 0) {
    return {
      status: 'checking',
      operationalCount: 0,
      degradedCount: 0,
      outageCount: 0,
      unconfiguredCount: 0,
      totalCount: 0,
      summaryText: 'Running live connectivity diagnostics...'
    };
  }

  let operationalCount = 0;
  let degradedCount = 0;
  let outageCount = 0;
  let unconfiguredCount = 0;
  let checkingCount = 0;

  for (const svc of services) {
    const st = String(svc?.status || 'checking').toLowerCase();
    if (st === 'operational') operationalCount += 1;
    else if (st === 'degraded') degradedCount += 1;
    else if (st === 'outage') outageCount += 1;
    else if (st === 'unconfigured') unconfiguredCount += 1;
    else checkingCount += 1;
  }

  const coreServices = services.filter((s) => CORE_SERVICE_IDS.includes(s.id));
  const evaluated = coreServices.length > 0 ? coreServices : services;
  const evalStatuses = evaluated.map((s) => String(s?.status || 'checking').toLowerCase());

  let status = 'operational';
  let summaryText = 'All core APIs (Supabase, LiveKit, Cloudflare Turnstile) are operational.';

  if (evalStatuses.every((s) => s === 'checking')) {
    status = 'checking';
    summaryText = 'Probing Supabase, LiveKit, and Cloudflare Turnstile endpoints...';
  } else if (evalStatuses.includes('outage')) {
    status = 'outage';
    const downNames = evaluated
      .filter((s) => String(s.status).toLowerCase() === 'outage')
      .map((s) => s.name)
      .join(', ');
    summaryText = `Service disruption detected: ${downNames}.`;
  } else if (evalStatuses.includes('degraded') || evalStatuses.includes('unconfigured')) {
    status = 'degraded';
    const warnNames = evaluated
      .filter((s) => ['degraded', 'unconfigured'].includes(String(s.status).toLowerCase()))
      .map((s) => s.name)
      .join(', ');
    summaryText = `Partial degradation or missing configuration: ${warnNames}.`;
  } else if (checkingCount > 0) {
    status = 'checking';
    summaryText = 'Refreshing live service telemetry...';
  }

  return {
    status,
    operationalCount,
    degradedCount,
    outageCount,
    unconfiguredCount,
    totalCount: services.length,
    summaryText
  };
}

/**
 * Immutably appends latest probe sample per service into bounded rolling history.
 */
export function appendHealthHistory(prevHistory = {}, services = [], maxPoints = 16, timestamp = Date.now()) {
  const next = { ...prevHistory };
  const cap = Math.max(1, Number(maxPoints) || 16);

  for (const svc of services) {
    if (!svc || !svc.id) continue;
    const prevSeries = Array.isArray(next[svc.id]) ? next[svc.id] : [];
    const point = {
      ts: timestamp,
      latencyMs: typeof svc.latencyMs === 'number' && Number.isFinite(svc.latencyMs) ? Math.round(svc.latencyMs) : null,
      status: String(svc.status || 'checking').toLowerCase()
    };
    const combined = [...prevSeries, point];
    next[svc.id] = combined.length > cap ? combined.slice(combined.length - cap) : combined;
  }

  return next;
}

/**
 * Formats server process uptime seconds into concise human-readable duration.
 */
export function formatUptime(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
    return '—';
  }
  const s = Math.floor(seconds);
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

/**
 * Normalizes backend health payload and guarantees core trio ordering.
 */
export function normalizeHealthPayload(rawPayload) {
  const rawServices = Array.isArray(rawPayload?.services) ? rawPayload.services : [];
  const byId = new Map();
  for (const svc of rawServices) {
    if (svc && typeof svc.id === 'string') {
      byId.set(svc.id, {
        ...svc,
        status: String(svc.status || 'unconfigured').toLowerCase(),
        latencyMs: typeof svc.latencyMs === 'number' && Number.isFinite(svc.latencyMs)
          ? Math.max(0, Math.round(svc.latencyMs))
          : null
      });
    }
  }

  const ordered = [];
  for (const fallback of DEFAULT_CORE_SERVICES) {
    ordered.push(byId.get(fallback.id) || { ...fallback, status: 'unconfigured', message: 'No probe data returned.' });
    byId.delete(fallback.id);
  }
  for (const extra of byId.values()) {
    ordered.push(extra);
  }

  return {
    checkedAt: rawPayload?.checkedAt || new Date().toISOString(),
    probeDurationMs: typeof rawPayload?.probeDurationMs === 'number' ? rawPayload.probeDurationMs : null,
    apiGateway: rawPayload?.apiGateway || null,
    services: ordered
  };
}

/**
 * Actionable diagnostic remediation guidance per service status.
 */
export function getServiceRemediationHint(service) {
  const id = String(service?.id || '').toLowerCase();
  const status = String(service?.status || '').toLowerCase();

  if (status === 'operational') {
    return 'Endpoint responded within expected SLA bounds. No operator action required.';
  }

  const hints = {
    supabase: {
      unconfigured: 'Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the backend environment.',
      degraded: 'High PostgreSQL/PostgREST latency detected. Inspect active connections and slow queries in Supabase Dashboard.',
      outage: 'Verify Supabase project health, service role key validity, and outbound TLS connectivity from the API server.'
    },
    livekit: {
      unconfigured: 'Configure LIVEKIT_URL (wss://...), LIVEKIT_API_KEY, and LIVEKIT_API_SECRET for live WebRTC proctoring.',
      degraded: 'SFU signaling response exceeded 1200ms. Check LiveKit Cloud region proximity or TURN relay load.',
      outage: 'LiveKit SFU did not respond over HTTPS/TLS. Verify LIVEKIT_URL host reachability and firewall egress rules.'
    },
    turnstile: {
      unconfigured: 'Configure TURNSTILE_SECRET_KEY on the server and VITE_TURNSTILE_SITE_KEY in the frontend build.',
      degraded: 'Verify TURNSTILE_SECRET_KEY is configured and monitor Cloudflare edge latency on challenges.cloudflare.com.',
      outage: 'Cloudflare Turnstile edge script was unreachable. Check DNS resolution and outbound HTTPS egress.'
    },
    redis: {
      unconfigured: 'Configure UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN to enable multi-instance rate limiting.',
      degraded: 'Elevated Upstash Redis REST latency. Review region affinity between API instances and Redis.',
      outage: 'Redis PING failed; system has fallen back to local bounded memory caches.'
    },
    turso: {
      unconfigured: 'Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN to persist AI Doubt Solver history across restarts.',
      degraded: 'Turso edge query latency is elevated. Check Turso region status.',
      outage: 'Turso libSQL query failed. Verify auth token expiration and database URL.'
    },
    cloudinary: {
      unconfigured: 'Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET for exam media storage.',
      degraded: 'Cloudinary ping latency is elevated. Monitor image upload queue times.',
      outage: 'Cloudinary Admin API ping failed. Verify API credentials and account quota.'
    }
  };

  return hints[id]?.[status] || 'Re-run live diagnostics or inspect server logs for connectivity details.';
}
