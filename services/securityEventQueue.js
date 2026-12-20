/**
 * HRTA Shield — Asynchronous Threat Event Batch Queue
 * Collects security threat events and flushes them to the Dedicated Security Database
 * asynchronously in background batches without blocking active web/API traffic.
 */

import { flushSecurityEventBatch } from './securityDbClient.js';
import { evaluateSoarPlaybook } from './soarEngine.js';

let eventQueue = [];
const BATCH_FLUSH_INTERVAL_MS = 2000; // Flush every 2 seconds
const MAX_BATCH_SIZE = 25;
const MAX_QUEUE_CAPACITY = 5000; // Memory safety cap

let isFlushing = false;
let flushTimer = null;
let totalEventsProcessed = 0;
let overflowDrops = 0;
let soarDispatchErrors = 0;
let lastQueueError = null;

function requeueRetryableEvents(retryable) {
  if (!Array.isArray(retryable) || retryable.length === 0) return;
  const overflow = Math.max(0, eventQueue.length + retryable.length - MAX_QUEUE_CAPACITY);
  if (overflow > 0) {
    eventQueue.splice(Math.max(0, eventQueue.length - overflow), overflow);
    overflowDrops += overflow;
  }
  eventQueue.unshift(...retryable);
}

/**
 * Pushes a new security event into the asynchronous queue AND triggers immediate SOAR evaluation
 */
export function pushSecurityEvent(event) {
  if (!event) return;

  // Trigger real-time SOAR playbook evaluation immediately (never waits for 2s DB batch flush)
  if (!event._soarHandled) {
    Promise.resolve(evaluateSoarPlaybook(event)).catch((err) => {
      soarDispatchErrors += 1;
      lastQueueError = `soar_dispatch:${err?.message || 'failed'}`;
    });
  }

  // Prevent memory bloat during persistent outages
  if (eventQueue.length >= MAX_QUEUE_CAPACITY) {
    eventQueue.shift(); // Drop oldest event
    overflowDrops += 1;
  }

  const { _soarHandled, ...cleanEvent } = event;
  const enrichedEvent = {
    ...cleanEvent,
    timestamp: cleanEvent.timestamp || new Date().toISOString(),
  };

  eventQueue.push(enrichedEvent);

  // Trigger instant flush if batch threshold is reached
  if (eventQueue.length >= MAX_BATCH_SIZE && !isFlushing) {
    setImmediate(flushQueue);
  }
}

/**
 * Flushes pending queued events to the Dedicated Security Database
 */
export async function flushQueue() {
  if (isFlushing || eventQueue.length === 0) return;

  isFlushing = true;
  const batch = eventQueue.splice(0, MAX_BATCH_SIZE);

  try {
    const success = await flushSecurityEventBatch(batch);
    if (success) {
      totalEventsProcessed += batch.length;
    } else {
      // Increment retry counter and re-queue only if retry count <= 3
      const retryable = batch
        .map(item => ({ ...item, retryCount: (item.retryCount || 0) + 1 }))
        .filter(item => item.retryCount <= 3);
      requeueRetryableEvents(retryable);
    }
  } catch (err) {
    console.error('[HRTA Shield Queue] Event flush error:', err.message);
    const retryable = batch
      .map(item => ({ ...item, retryCount: (item.retryCount || 0) + 1 }))
      .filter(item => item.retryCount <= 3);
    requeueRetryableEvents(retryable);
  } finally {
    isFlushing = false;
  }
}

/**
 * Starts the automatic background flush loop
 */
export function startEventQueueLoop() {
  if (flushTimer) clearInterval(flushTimer);

  flushTimer = setInterval(() => {
    if (eventQueue.length > 0) {
      flushQueue();
    }
  }, BATCH_FLUSH_INTERVAL_MS);

  if (flushTimer && typeof flushTimer.unref === 'function') {
    flushTimer.unref();
  }

  console.log('[HRTA Shield Queue] Async Event Batch Loop Started (Interval: 2s)');
}

export function stopEventQueueLoop() {
  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
}

/**
 * Drains queued security events during graceful pod shutdown.
 */
export async function drainSecurityEventQueue(timeoutMs = 4000) {
  stopEventQueueLoop();
  const deadline = Date.now() + timeoutMs;
  while (eventQueue.length > 0 && Date.now() < deadline) {
    await flushQueue();
    if (isFlushing) {
      await new Promise((r) => setTimeout(r, 50));
    }
  }
}

/**
 * Returns current queue telemetry
 */
export function getQueueStats() {
  const oldestTs = eventQueue[0]?.timestamp ? Date.parse(eventQueue[0].timestamp) : 0;
  return {
    queueLength: eventQueue.length,
    totalProcessed: totalEventsProcessed,
    overflowDrops,
    soarDispatchErrors,
    oldestQueuedAgeMs: oldestTs ? Math.max(0, Date.now() - oldestTs) : 0,
    lastError: lastQueueError,
    maxCapacity: MAX_QUEUE_CAPACITY
  };
}

// Auto-start background flush loop in runtime environments
if (process.env.NODE_ENV !== 'test') {
  startEventQueueLoop();
}
