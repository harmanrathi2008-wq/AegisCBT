/**
 * Resolves a real, persistent per-session client terminal node identifier from
 * authenticated/session state instead of fabricating random Cxxx labels on mount.
 */
export function resolveSessionTerminalNodeId() {
  try {
    const appId = sessionStorage.getItem('appId') || sessionStorage.getItem('application_id');
    if (appId && appId.trim()) {
      const clean = appId.trim().replace(/[^a-zA-Z0-9_-]/g, '').toUpperCase();
      if (clean) return `TERM-${clean.slice(-8)}`;
    }
    const existing = sessionStorage.getItem('hrta_client_node_id');
    if (existing) return existing;

    const traceId = sessionStorage.getItem('hrta_telemetry_tid');
    let derived = '';
    if (traceId) {
      derived = `NODE-${traceId.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase()}`;
    } else if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      derived = `NODE-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    } else {
      derived = 'WEB-SESSION';
    }
    sessionStorage.setItem('hrta_client_node_id', derived);
    return derived;
  } catch (_) {
    return 'WEB-SESSION';
  }
}
