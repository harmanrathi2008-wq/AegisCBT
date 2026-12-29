/**
 * AegisCBT — SSRF-Safe Signed Outbound Webhook Engine
 * Enables schools and coaching institutes to integrate AegisCBT with Moodle/LMS,
 * ERP/SIS, Slack, or custom notification pipelines via HMAC-SHA256 signed webhooks.
 *
 * Security Controls:
 *  - Strict SSRF Prevention: Requires `https:`, blocks loopback (`127.0.0.0/8`, `::1`),
 *    RFC1918 private networks (`10/8`, `172.16/12`, `192.168/16`), link-local / cloud
 *    metadata (`169.254.0.0/16`, `fe80::/10`), IPv6 ULA (`fc00::/7`), CGNAT (`100.64/10`),
 *    IPv4-mapped IPv6, and internal hostnames (`.local`, `.internal`, `localhost`, `metadata.google.internal`).
 *  - Cryptographic Signing: Signs every payload with `HMAC-SHA256` (`X-Aegis-Signature: t=<unix>,v1=<hex>`).
 *  - Bounded Delivery: 5-second hard timeout, max 2 retries with backoff, bounded registry & delivery log.
 */

import crypto from 'crypto';
import dns from 'dns/promises';
import https from 'node:https';
import net from 'net';

export const ALLOWED_WEBHOOK_EVENTS = [
  'exam.submitted',
  'result.published',
  'proctor.review_required',
  'exam.broadcast_sent',
  'exam.time_extended',
  'bulk.imported',
  'payment.captured',
  'payment.refunded',
  'webhook.test'
];

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data',
  '169.254.169.254'
]);

/**
 * Checks whether an IPv4 or IPv6 literal belongs to a private, loopback, link-local,
 * carrier-grade NAT, or multicast range that must NEVER be contacted by outbound webhooks.
 */
export function isPrivateOrReservedIp(ip) {
  const raw = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!raw) return true;

  // Handle IPv4-mapped IPv6 (e.g., ::ffff:127.0.0.1 or ::ffff:169.254.169.254)
  if (raw.startsWith('::ffff:')) {
    return isPrivateOrReservedIp(raw.slice(7));
  }

  const version = net.isIP(raw);
  if (version === 4) {
    const parts = raw.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true;                          // 0.0.0.0/8
    if (a === 10) return true;                         // 10.0.0.0/8
    if (a === 127) return true;                        // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true;           // 169.254.0.0/16 cloud metadata / link-local
    if (a === 172 && b >= 16 && b <= 31) return true;  // 172.16.0.0/12
    if (a === 192 && b === 168) return true;           // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true;                         // Multicast / reserved
    return false;
  }

  if (version === 6) {
    // Expand zero-compressed groups to catch long loopback/unspecified forms (e.g. 0:0:0:0:0:0:0:1)
    const parts = raw.split('::');
    if (parts.length > 2) return true;
    let groups = [];
    if (parts.length === 2) {
      const left = parts[0] ? parts[0].split(':') : [];
      const right = parts[1] ? parts[1].split(':') : [];
      const last = right[right.length - 1] || '';
      const hasV4Tail = last.includes('.');
      const targetGroups = hasV4Tail ? 7 : 8;
      const missing = targetGroups - (left.length + right.length);
      if (missing < 0) return true;
      groups = [...left, ...Array(missing).fill('0'), ...right];
    } else {
      groups = raw.split(':');
    }
    const normalized = groups.map((g) => (g.includes('.') ? g : g.padStart(4, '0'))).join(':');
    if (normalized === '0000:0000:0000:0000:0000:0000:0000:0001') return true; // ::1 loopback
    if (normalized === '0000:0000:0000:0000:0000:0000:0000:0000') return true; // :: unspecified
    // IPv4-mapped (::ffff:aabb:ccdd or ::ffff:a.b.c.d) & IPv4-compatible (::aabb:ccdd)
    if (/^0000:0000:0000:0000:0000:(?:ffff|0000):([0-9a-f]{4}):([0-9a-f]{4})$/.test(normalized)) {
      const m = normalized.match(/([0-9a-f]{4}):([0-9a-f]{4})$/);
      const hi = parseInt(m[1], 16);
      const lo = parseInt(m[2], 16);
      return isPrivateOrReservedIp(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
    }
    if (normalized.startsWith('0064:ff9b:')) return true; // 64:ff9b::/96 NAT64
    if (normalized.startsWith('0100:0000:')) return true; // 100::/64 Discard-Only
    if (normalized.startsWith('2001:0000:')) return true; // Teredo
    if (normalized.startsWith('2002:')) return true;      // 6to4 (can wrap private IPv4)
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
    if (/^fe[89ab]/.test(normalized)) return true; // Link-local fe80::/10
    if (normalized.startsWith('ff')) return true;  // Multicast ff00::/8
    return false;
  }

  return true;
}

/**
 * Validates an outbound webhook URL synchronously against SSRF rules.
 */
export function validateWebhookUrl(rawUrl) {
  const input = String(rawUrl || '').trim();
  if (!input || input.length > 512) {
    return { valid: false, reason: 'Webhook URL must be a non-empty HTTPS URL under 512 characters.' };
  }

  let parsed;
  try {
    parsed = new URL(input);
  } catch (_) {
    return { valid: false, reason: 'Malformed webhook URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Only HTTPS webhook endpoints are permitted.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'Embedded credentials in webhook URLs are forbidden.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || BLOCKED_HOSTNAMES.has(host)) {
    return { valid: false, reason: 'Blocked internal or loopback hostname.' };
  }
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost') || !host.includes('.')) {
    return { valid: false, reason: 'Internal or non-FQDN hostnames are forbidden.' };
  }

  if (net.isIP(host) && isPrivateOrReservedIp(host)) {
    return { valid: false, reason: 'Private, loopback, or metadata IP addresses are forbidden.' };
  }

  return { valid: true, normalizedUrl: parsed.toString(), hostname: host };
}

/**
 * Resolves a hostname once and returns only a complete set of public addresses.
 * Callers that make an outbound request should pin that request to these records
 * so a second DNS lookup cannot rebind the hostname after validation.
 */
export async function resolveSafePublicDnsRecords(hostname, lookupFn = dns.lookup) {
  const normalizedHost = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!normalizedHost) return null;

  const literalFamily = net.isIP(normalizedHost);
  if (literalFamily) {
    return isPrivateOrReservedIp(normalizedHost)
      ? null
      : [{ address: normalizedHost, family: literalFamily }];
  }

  try {
    const records = await lookupFn(normalizedHost, { all: true, verbatim: true });
    if (!Array.isArray(records) || records.length === 0) return null;
    const normalizedRecords = records.map((record) => ({
      address: String(record?.address || '').trim(),
      family: Number(record?.family) || net.isIP(String(record?.address || '').trim())
    }));
    if (normalizedRecords.some((record) =>
      !record.family || !net.isIP(record.address) || isPrivateOrReservedIp(record.address)
    )) return null;
    return normalizedRecords;
  } catch (_) {
    return null;
  }
}

/** Builds a Node lookup callback that pins a request to already-validated DNS answers. */
export function createPinnedDnsLookup(hostname, records, { allowPrivate = false } = {}) {
  const approvedHost = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  const safeRecords = Array.isArray(records) ? records.map((record) => ({
    address: String(record?.address || '').trim(),
    family: Number(record?.family) || net.isIP(String(record?.address || '').trim())
  })) : [];
  if (!approvedHost || safeRecords.length === 0 || safeRecords.some((record) =>
    !record.family || !net.isIP(record.address) || (!allowPrivate && isPrivateOrReservedIp(record.address))
  )) {
    throw new Error('Cannot pin outbound request to invalid or unsafe DNS records.');
  }

  return (requestedHostname, options, callback) => {
    if (typeof options === 'function') {
      callback = options;
      options = {};
    }
    const requestedHost = String(requestedHostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    if (requestedHost !== approvedHost) {
      callback(new Error('Unapproved outbound hostname'));
      return;
    }
    const familyRecords = options?.family
      ? safeRecords.filter((record) => record.family === options.family)
      : safeRecords;
    if (familyRecords.length === 0) {
      callback(new Error('No validated address for requested IP family'));
      return;
    }
    if (options?.all) {
      callback(null, familyRecords.map(({ address, family }) => ({ address, family })));
      return;
    }
    callback(null, familyRecords[0].address, familyRecords[0].family);
  };
}

/** Resolves DNS for a validated webhook hostname and blocks private or reserved IPs. */
export async function verifyWebhookDnsSafety(hostname, lookupFn = dns.lookup) {
  return (await resolveSafePublicDnsRecords(hostname, lookupFn)) !== null;
}

function sendPinnedHttpsRequest(url, requestOptions, dnsRecords) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') {
      reject(new Error('Outbound webhooks require HTTPS.'));
      return;
    }
    const agent = new https.Agent({
      lookup: createPinnedDnsLookup(parsed.hostname, dnsRecords),
      keepAlive: false
    });
    let settled = false;
    const cleanup = () => agent.destroy();
    const fail = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const req = https.request(parsed, {
      method: requestOptions.method,
      headers: requestOptions.headers,
      agent,
      signal: requestOptions.signal
    }, (response) => {
      const status = response.statusCode || 0;
      response.once('error', fail);
      response.once('aborted', () => fail(new Error('Outbound webhook response was aborted.')));
      response.once('close', () => {
        if (!response.complete) fail(new Error('Outbound webhook response ended unexpectedly.'));
      });
      response.once('end', () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({ status, ok: status >= 200 && status < 300 });
      });
      response.resume();
    });
    req.setTimeout(5000, () => req.destroy(new Error('Outbound webhook request timed out.')));
    req.once('error', fail);
    req.end(requestOptions.body);
  });
}

/** Sends one bounded JSON webhook request after resolving and pinning all DNS answers. */
export async function sendPinnedWebhookJson(rawUrl, payload, headers = {}, { timeoutMs = 4000 } = {}) {
  const check = validateWebhookUrl(rawUrl);
  if (!check.valid) throw new Error(check.reason);
  const dnsRecords = await resolveSafePublicDnsRecords(check.hostname);
  if (!dnsRecords) throw new Error('Webhook hostname resolved to a private or reserved address.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error('Webhook request timed out.')), timeoutMs);
  if (typeof timeout.unref === 'function') timeout.unref();
  try {
    const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
    const result = await sendPinnedHttpsRequest(check.normalizedUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body,
      signal: controller.signal
    }, dnsRecords);
    if (!result.ok) throw new Error(`Webhook returned HTTP ${result.status}.`);
    return result;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Computes `X-Aegis-Signature: t=<timestampSec>,v1=<hmacHex>` for a JSON payload body.
 */
export function signWebhookPayload(payloadString, secret, timestampSec = Math.floor(Date.now() / 1000)) {
  const key = String(secret || '').trim();
  if (!key) throw new Error('Webhook signing secret is required.');
  const mac = crypto
    .createHmac('sha256', key)
    .update(`${timestampSec}.${payloadString}`)
    .digest('hex');
  return `t=${timestampSec},v1=${mac}`;
}

/**
 * Verifies an `X-Aegis-Signature` header in constant time with replay drift window check.
 */
export function verifyWebhookSignature(payloadString, signatureHeader, secret, { maxDriftSeconds = 300, nowSec = Math.floor(Date.now() / 1000) } = {}) {
  if (!signatureHeader || !secret) return false;
  const parts = Object.fromEntries(
    String(signatureHeader)
      .split(',')
      .map((pair) => pair.trim().split('='))
      .filter((kv) => kv.length === 2)
  );
  const ts = Number(parts.t);
  const v1 = String(parts.v1 || '');
  if (!Number.isFinite(ts) || !v1 || Math.abs(nowSec - ts) > maxDriftSeconds) {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', String(secret).trim())
    .update(`${ts}.${payloadString}`)
    .digest('hex');
  const a = Buffer.from(v1, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export class OutboundWebhookManager {
  constructor({ maxEndpoints = 25, maxRecentDeliveries = 100, persistenceAdapter = null } = {}) {
    this.maxEndpoints = maxEndpoints;
    this.maxRecentDeliveries = maxRecentDeliveries;
    this.persistenceAdapter = persistenceAdapter;
    this.endpoints = new Map();
    this.recentDeliveries = [];
    this.metrics = {
      dispatched: 0,
      succeeded: 0,
      failed: 0,
      ssrfBlocked: 0
    };
  }

  setPersistenceAdapter(adapter) {
    this.persistenceAdapter = adapter && typeof adapter === 'object' ? adapter : null;
  }

  async hydrateFromPersistence() {
    if (!this.persistenceAdapter || typeof this.persistenceAdapter.loadAll !== 'function') {
      return 0;
    }
    try {
      const rows = await this.persistenceAdapter.loadAll();
      if (!Array.isArray(rows)) return 0;
      let loaded = 0;
      for (const row of rows) {
        try {
          if (!row?.id || !row?.url || !row?.secret) continue;
          const check = validateWebhookUrl(row.url);
          if (!check.valid) continue;
          const filteredEvents = (Array.isArray(row.events) ? row.events : [])
            .map((e) => String(e).trim())
            .filter((e) => ALLOWED_WEBHOOK_EVENTS.includes(e));
          if (filteredEvents.length === 0) continue;
          this.endpoints.set(String(row.id), {
            id: String(row.id),
            name: String(row.name || 'Institutional Webhook').trim().slice(0, 80),
            url: check.normalizedUrl,
            hostname: check.hostname,
            events: filteredEvents,
            secret: String(row.secret),
            enabled: row.enabled !== false,
            createdAt: row.createdAt || new Date().toISOString()
          });
          loaded += 1;
          if (this.endpoints.size >= this.maxEndpoints) break;
        } catch (rowErr) {
          console.warn('[OutboundWebhookManager] Skipping corrupted webhook row:', row?.id || 'unknown', rowErr?.message || rowErr);
        }
      }
      return loaded;
    } catch (err) {
      console.warn('[OutboundWebhookManager] Persistence hydration skipped:', err?.message || err);
      return 0;
    }
  }

  async registerEndpointPersistent(params) {
    const result = this.registerEndpoint(params);
    if (!result.ok) return result;
    const storedRecord = this.endpoints.get(result.endpoint.id);
    if (this.persistenceAdapter && typeof this.persistenceAdapter.upsert === 'function' && storedRecord) {
      try {
        await this.persistenceAdapter.upsert(storedRecord, params?.createdBy || null);
      } catch (err) {
        this.endpoints.delete(result.endpoint.id);
        return { ok: false, error: err?.message || 'Failed to persist webhook endpoint.' };
      }
    }
    return result;
  }

  async removeEndpointPersistent(id) {
    const cleanId = String(id || '').trim();
    const removed = this.removeEndpoint(cleanId);
    if (!removed) return false;
    if (this.persistenceAdapter && typeof this.persistenceAdapter.remove === 'function') {
      try {
        await this.persistenceAdapter.remove(cleanId);
      } catch (err) {
        console.warn('[OutboundWebhookManager] Persistence delete warning:', err?.message || err);
      }
    }
    return true;
  }

  registerEndpoint({ id = null, name = 'Institutional Webhook', url, events = ['exam.submitted'], secret = '', enabled = true }) {
    const check = validateWebhookUrl(url);
    if (!check.valid) {
      this.metrics.ssrfBlocked += 1;
      return { ok: false, error: check.reason };
    }

    const filteredEvents = (Array.isArray(events) ? events : [])
      .map((e) => String(e).trim())
      .filter((e) => ALLOWED_WEBHOOK_EVENTS.includes(e));
    if (filteredEvents.length === 0) {
      return { ok: false, error: `At least one valid event is required (${ALLOWED_WEBHOOK_EVENTS.join(', ')}).` };
    }

    if (!id && this.endpoints.size >= this.maxEndpoints) {
      return { ok: false, error: `Maximum ${this.maxEndpoints} webhook endpoints reached.` };
    }

    const providedSecret = typeof secret === 'string' ? secret.trim() : '';
    if (providedSecret && providedSecret.length < 32) {
      return { ok: false, error: 'Webhook signing secret must be at least 32 characters when explicitly supplied.' };
    }
    const resolvedId = id || crypto.randomUUID();
    const resolvedSecret = providedSecret || crypto.randomBytes(24).toString('hex');
    const record = {
      id: resolvedId,
      name: String(name || 'Institutional Webhook').trim().slice(0, 80),
      url: check.normalizedUrl,
      hostname: check.hostname,
      events: filteredEvents,
      secret: resolvedSecret,
      enabled: Boolean(enabled),
      createdAt: new Date().toISOString()
    };
    this.endpoints.set(resolvedId, record);

    return {
      ok: true,
      endpoint: this._redact(record),
      signingSecret: resolvedSecret // returned once on creation
    };
  }

  removeEndpoint(id) {
    return this.endpoints.delete(String(id || ''));
  }

  listEndpoints() {
    return Array.from(this.endpoints.values()).map((ep) => this._redact(ep));
  }

  _redact(ep) {
    return {
      id: ep.id,
      name: ep.name,
      url: ep.url,
      events: ep.events,
      enabled: ep.enabled,
      secretPreview: ep.secret ? `whsec_...${ep.secret.slice(-4)}` : null,
      createdAt: ep.createdAt
    };
  }

  _recordDelivery(entry) {
    this.recentDeliveries.unshift(entry);
    if (this.recentDeliveries.length > this.maxRecentDeliveries) {
      this.recentDeliveries.length = this.maxRecentDeliveries;
    }
  }

  async deliverToEndpoint(endpoint, eventType, data = {}, { fetchImpl, lookupFn = dns.lookup } = {}) {
    const check = validateWebhookUrl(endpoint.url);
    if (!check.valid) {
      this.metrics.ssrfBlocked += 1;
      return { ok: false, error: check.reason };
    }

    const dnsRecords = await resolveSafePublicDnsRecords(check.hostname, lookupFn);
    if (!dnsRecords) {
      this.metrics.ssrfBlocked += 1;
      this._recordDelivery({
        deliveryId: crypto.randomUUID(),
        endpointId: endpoint.id,
        eventType,
        ok: false,
        status: 0,
        error: 'SSRF_DNS_BLOCKED',
        timestamp: new Date().toISOString()
      });
      return { ok: false, error: 'Webhook DNS resolved to a private or reserved IP address.' };
    }

    const deliveryId = crypto.randomUUID();
    const payloadObj = {
      id: deliveryId,
      event: eventType,
      timestamp: new Date().toISOString(),
      data
    };
    const payloadStr = JSON.stringify(payloadObj);
    const sigHeader = signWebhookPayload(payloadStr, endpoint.secret);
    this.metrics.dispatched += 1;

    let lastStatus = 0;
    let lastError = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const requestOptions = {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'AegisCBT-Webhooks/1.0',
            'X-Aegis-Event': eventType,
            'X-Aegis-Delivery-Id': deliveryId,
            'X-Aegis-Signature': sigHeader
          },
          body: payloadStr,
          signal: AbortSignal.timeout(5000)
        };
        // Use the injectable fetch in callers/tests, and pin the production
        // HTTPS socket to the DNS answers checked above.
        const res = fetchImpl
          ? await fetchImpl(check.normalizedUrl, { ...requestOptions, redirect: 'error' })
          : await sendPinnedHttpsRequest(check.normalizedUrl, requestOptions, dnsRecords);
        lastStatus = res.status;
        if (res.ok) {
          this.metrics.succeeded += 1;
          this._recordDelivery({
            deliveryId,
            endpointId: endpoint.id,
            eventType,
            ok: true,
            status: res.status,
            timestamp: new Date().toISOString()
          });
          return { ok: true, deliveryId, status: res.status };
        }
        lastError = `HTTP ${res.status}`;
      } catch (err) {
        lastError = err?.message || 'network_error';
      }
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 300));
      }
    }

    this.metrics.failed += 1;
    this._recordDelivery({
      deliveryId,
      endpointId: endpoint.id,
      eventType,
      ok: false,
      status: lastStatus,
      error: lastError,
      timestamp: new Date().toISOString()
    });
    return { ok: false, deliveryId, status: lastStatus, error: lastError };
  }

  async emit(eventType, data = {}, opts = {}) {
    const targets = Array.from(this.endpoints.values()).filter(
      (ep) => ep.enabled && ep.events.includes(eventType)
    );
    if (targets.length === 0) return [];
    return Promise.all(targets.map((ep) => this.deliverToEndpoint(ep, eventType, data, opts)));
  }

  getStats() {
    return {
      registeredEndpoints: this.endpoints.size,
      ...this.metrics,
      recentDeliveries: this.recentDeliveries.slice(0, 20)
    };
  }
}

export const outboundWebhookManager = new OutboundWebhookManager();

export default {
  ALLOWED_WEBHOOK_EVENTS,
  isPrivateOrReservedIp,
  validateWebhookUrl,
  resolveSafePublicDnsRecords,
  createPinnedDnsLookup,
  verifyWebhookDnsSafety,
  signWebhookPayload,
  sendPinnedWebhookJson,
  verifyWebhookSignature,
  OutboundWebhookManager,
  outboundWebhookManager
};
