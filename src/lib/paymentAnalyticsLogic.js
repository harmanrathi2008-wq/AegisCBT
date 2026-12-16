/**
 * Pure frontend helpers for Admin Webhook Logs, Voucher Analytics, and Storage/API Telemetry.
 * Keeps formatting, filtering, and safe CSV export strictly decoupled and testable.
 */

export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined || !Number.isFinite(Number(bytes))) return '—';
  const n = Math.max(0, Number(bytes));
  if (n === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  const val = n / (1024 ** idx);
  return `${val >= 100 ? Math.round(val) : val.toFixed(val >= 10 ? 1 : 2)} ${units[idx]}`;
}

export function formatMinorCurrency(minorUnits, currency = 'INR') {
  const cur = String(currency || 'INR').toUpperCase();
  const amount = Number(minorUnits || 0) / 100;
  try {
    return new Intl.NumberFormat(cur === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency',
      currency: cur,
      minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2
    }).format(amount);
  } catch (_) {
    return `${cur} ${amount.toFixed(2)}`;
  }
}

export function formatRelativeTimestamp(isoString) {
  if (!isoString) return '—';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

/**
 * Neutralizes spreadsheet formula triggers (=, +, -, @, tab, CR) and safely quotes CSV cells.
 */
export function escapeSafeCsvCell(rawValue) {
  let str = rawValue === null || rawValue === undefined ? '' : String(rawValue);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function buildWebhookLogsCsv(logs = []) {
  const headers = [
    'Timestamp',
    'Gateway',
    'Event ID',
    'Event Type',
    'Outcome',
    'Duplicate Replay',
    'Replay Count',
    'HTTP Status',
    'Signature Valid',
    'Receipt No',
    'Amount Minor',
    'Currency',
    'Source IP',
    'Payload SHA-256',
    'Error Reason'
  ];
  const lines = [headers.map(escapeSafeCsvCell).join(',')];
  for (const row of logs || []) {
    lines.push([
      row.created_at || '',
      row.gateway || '',
      row.gateway_event_id || '',
      row.event_type || '',
      row.outcome || '',
      row.is_duplicate_replay ? 'YES' : 'NO',
      row.replay_count ?? 0,
      row.http_status ?? '',
      row.signature_valid ? 'VALID' : 'INVALID',
      row.receipt_no || '',
      row.amount_paise ?? '',
      row.currency || '',
      row.source_ip || '',
      row.raw_payload_sha256 || '',
      row.error_reason || ''
    ].map(escapeSafeCsvCell).join(','));
  }
  return lines.join('\n');
}

export function describeWebhookOutcome(outcome) {
  const key = String(outcome || 'processed').toLowerCase();
  const map = {
    verified: { label: 'Verified & Settled', tone: 'emerald' },
    verified_s2s: { label: 'S2S Verified', tone: 'emerald' },
    processed: { label: 'Processed', tone: 'emerald' },
    revoked: { label: 'Revoked / Refunded', tone: 'amber' },
    failed_order: { label: 'Failed Order Released', tone: 'amber' },
    duplicate_replay: { label: 'Duplicate Replay Blocked', tone: 'cyan' },
    unmatched_order: { label: 'Unmatched Order', tone: 'slate' },
    signature_failed: { label: 'Signature Rejected', tone: 'rose' },
    malformed_json: { label: 'Malformed Payload', tone: 'rose' },
    amount_mismatch: { label: 'Amount Mismatch Blocked', tone: 'rose' },
    ignored: { label: 'Ignored / Logged', tone: 'slate' },
    error: { label: 'Handler Error', tone: 'rose' }
  };
  return map[key] || { label: key.replace(/_/g, ' '), tone: 'slate' };
}
