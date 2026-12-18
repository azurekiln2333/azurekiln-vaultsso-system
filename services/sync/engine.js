'use strict';

const { SyncTransportError } = require('./transport');

const BATCH_SIZE = 200;
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 30000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
const DEFAULT_ADMIN_SETTINGS_RAW = undefined;

function noop() {}

function isNetworkError(error) {
  if (!(error instanceof SyncTransportError)) return true;
  if (error.code === 'sync_timeout' || error.code === 'sync_network_error') return true;
  return error.code === 'sync_http_error' && (!error.status || error.status >= 500);
}

/**
 * Real-time bidirectional sync engine.
 *
 * Dependencies are injected so the engine can be unit-tested standalone:
 *   { pool, config, outboxStore, transport, applyRemoteEvents, applySnapshot, hooks }
 *
 * outboxStore must implement the frozen interface (Section 4.3):
 *   getEventsAfter, getSequenceBounds, upsertPeer, listPeers, updatePeerProgress,
 *   listConflicts, pruneExpired, exportSnapshot, and optionally recordConflict.
 */
function createSyncEngine({ pool, config, outboxStore, transport, applyRemoteEvents, applySnapshot, hooks = {} } = {}) {
  if (!config) throw new Error('createSyncEngine requires config');
  if (!outboxStore) throw new Error('createSyncEngine requires outboxStore');
  if (!transport) throw new Error('createSyncEngine requires transport');

  const enabled = Boolean(config.enabled);
  const pushDebounceMs = Math.max(0, Number(config.pushDebounceMs) || 0);
  const pullIntervalMs = Math.max(1000, Number(config.pullIntervalMs) || 15000);

  const peers = new Map();
  for (const peer of config.peers || []) {
    peers.set(peer.nodeId, {
      nodeId: peer.nodeId,
      baseUrl: peer.baseUrl,
      lastPushedSeq: 0,
      lastPulledSeq: 0,
      consecutiveFailures: 0,
      lastLatencyMs: null,
      lastError: null,
      lastSeenAt: null,
      status: 'unknown',
      // runtime state
      pushInFlight: false,
      pushPending: false,
      pullInFlight: false,
      retryTimer: null,
      retryDelayMs: BASE_BACKOFF_MS,
      pushing: null,
      pulling: null
    });
  }

  let started = false;
  let stopped = false;
  let pushDebounceTimer = null;
  let pullTimer = null;
  let pruneTimer = null;
  let initialPullTimer = null;
  const activeOperations = new Set();

  function logWarn(message, error) {
    if (hooks?.onWarn) {
      try { hooks.onWarn(message, error); return; } catch { /* fall through */ }
    }
    // Never include shared secrets in logs: only message text is printed.
    console.warn(`[sync] ${message}${error?.message ? `: ${error.message}` : ''}`);
  }

  function peerOrThrow(nodeId) {
    const peer = peers.get(nodeId);
    if (!peer) throw new Error(`Unknown sync peer: ${nodeId}`);
    return peer;
  }

  // ---- Peer progress persistence (best-effort; never throws into callers) ----

  async function persistPeer(peer, patch = {}) {
    const merged = {
      last_pushed_seq: peer.lastPushedSeq,
      last_pulled_seq: peer.lastPulledSeq,
      status: peer.status,
      consecutive_failures: peer.consecutiveFailures,
      last_latency_ms: peer.lastLatencyMs,
      last_error: peer.lastError,
      last_seen_at: peer.lastSeenAt,
      ...patch
    };
    if (typeof outboxStore.updatePeerProgress !== 'function') return;
    try {
      await outboxStore.updatePeerProgress(peer.nodeId, merged);
    } catch (error) {
      logWarn(`Could not persist progress for peer ${peer.nodeId}`, error);
    }
  }

  function markSuccess(peer, latencyMs) {
    peer.consecutiveFailures = 0;
    peer.retryDelayMs = BASE_BACKOFF_MS;
    peer.status = 'healthy';
    peer.lastError = null;
    peer.lastLatencyMs = Math.max(0, Math.round(latencyMs));
    peer.lastSeenAt = new Date();
  }

  function markFailure(peer, error) {
    peer.consecutiveFailures += 1;
    peer.status = isNetworkError(error) ? 'offline' : 'error';
    peer.lastError = String(error?.message || error || 'sync error').slice(0, 500);
  }

  function nextBackoffDelay(peer) {
    // Exponential backoff with bounded jitter: 500ms -> 30s cap.
    const exponential = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, peer.consecutiveFailures - 1));
    const jitter = Math.floor(Math.random() * Math.min(200, Math.max(0, Math.floor(exponential / 4))));
    return Math.min(MAX_BACKOFF_MS, exponential + jitter);
  }

  function clearRetryTimer(peer) {
    if (peer.retryTimer) { clearTimeout(peer.retryTimer); peer.retryTimer = null; }
  }

  function scheduleRetry(peer) {
    if (!enabled || stopped) return;
    clearRetryTimer(peer);
    const delay = nextBackoffDelay(peer);
    peer.retryDelayMs = delay;
    peer.retryTimer = setTimeout(() => {
      peer.retryTimer = null;
      if (stopped) return;
      void pushToPeer(peer.nodeId).catch(noop);
    }, delay);
    if (typeof peer.retryTimer.unref === 'function') peer.retryTimer.unref();
  }

  // ---- Push ----

  async function pushOnce(peer) {
    let pushed = 0;
    let ackedSeq = peer.lastPushedSeq;
    let afterSeq = peer.lastPushedSeq;
    let lastBatchSize = 0;
    let lastBatchMaxSeq = afterSeq;

    for (;;) {
      if (stopped) break;
      const events = await outboxStore.getEventsAfter(afterSeq, { limit: BATCH_SIZE, excludeOrigin: null });
      const batch = Array.isArray(events) ? events : [];
      if (batch.length === 0) break;
      lastBatchSize = batch.length;
      const batchMaxSeq = batch.reduce((max, event) => Math.max(max, Number(event.seq) || 0), afterSeq);
      lastBatchMaxSeq = batchMaxSeq;
      const startedAt = Date.now();
      const response = await transport.pushEvents(peer, {
        sender_node_id: config.nodeId,
        events: batch.map(serializeOutboundEvent)
      });
      const latencyMs = Date.now() - startedAt;
      const serverAck = Number(response?.acked_seq) || 0;
      const advanced = serverAck > 0 ? Math.min(batchMaxSeq, serverAck) : batchMaxSeq;
      ackedSeq = Math.max(ackedSeq, advanced);
      afterSeq = ackedSeq;
      peer.lastPushedSeq = ackedSeq;
      pushed += batch.length;
      markSuccess(peer, latencyMs);
      await persistPeer(peer);
      // If the server only acked part of the batch, stop here; a later push will retry the rest.
      if (serverAck > 0 && serverAck < batchMaxSeq) break;
      if (batch.length < BATCH_SIZE) break;
    }
    return { pushed, ackedSeq, fullBatch: lastBatchSize >= BATCH_SIZE && ackedSeq >= lastBatchMaxSeq };
  }

  function serializeOutboundEvent(event) {
    return {
      seq: Number(event.seq) || 0,
      event_id: event.event_id || event.eventId,
      origin_node_id: event.origin_node_id || event.originNodeId || config.nodeId,
      hlc: event.hlc,
      tx_id: event.tx_id ?? event.txId ?? null,
      entity_type: event.entity_type || event.entityType,
      entity_key: event.entity_key || event.entityKey,
      op: event.op,
      payload: event.payload,
      created_at: event.created_at || event.createdAt || null
    };
  }

  async function drainPush(peer) {
    let totalPushed = 0;
    let ackedSeq = peer.lastPushedSeq;
    let iterations = 0;
    do {
      peer.pushPending = false;
      iterations += 1;
      try {
        const result = await pushOnce(peer);
        totalPushed += result.pushed;
        ackedSeq = Math.max(ackedSeq, result.ackedSeq);
        if (stopped) break;
        // Another local change arrived while pushing: run again immediately.
        if (peer.pushPending) continue;
        // Batch filled to capacity: keep draining until caught up.
        if (result.fullBatch) continue;
        return { pushed: totalPushed, ackedSeq };
      } catch (error) {
        markFailure(peer, error);
        await persistPeer(peer);
        scheduleRetry(peer);
        return { pushed: totalPushed, ackedSeq, error: peer.lastError };
      }
    } while (!stopped && iterations < 10000);
    return { pushed: totalPushed, ackedSeq };
  }

  function pushToPeer(nodeId) {
    const peer = peerOrThrow(nodeId);
    if (!enabled || stopped) return Promise.resolve({ pushed: 0, ackedSeq: peer.lastPushedSeq });
    if (peer.pushInFlight) {
      peer.pushPending = true;
      return peer.pushing || Promise.resolve({ pushed: 0, ackedSeq: peer.lastPushedSeq });
    }
    peer.pushInFlight = true;
    peer.pushing = drainPush(peer)
      .catch(error => ({ pushed: 0, ackedSeq: peer.lastPushedSeq, error: String(error?.message || error) }))
      .finally(() => {
        peer.pushInFlight = false;
        peer.pushing = null;
      });
    return peer.pushing;
  }

  function notifyLocalChange() {
    if (!enabled || stopped || !started) return;
    if (pushDebounceTimer) return;
    pushDebounceTimer = setTimeout(() => {
      pushDebounceTimer = null;
      if (stopped) return;
      for (const peer of peers.values()) {
        // If a push is already in flight, flag a follow-up batch; otherwise fire immediately.
        if (peer.pushInFlight) peer.pushPending = true;
        else void pushToPeer(peer.nodeId).catch(noop);
      }
    }, pushDebounceMs);
    if (typeof pushDebounceTimer.unref === 'function') pushDebounceTimer.unref();
  }

  // ---- Pull ----

  async function resyncFromPeer(nodeId) {
    const peer = peerOrThrow(nodeId);
    if (!enabled || stopped) return { resynced: false, applied: 0 };
    if (typeof transport.fetchSnapshot !== 'function') throw new Error('transport.fetchSnapshot is required for resync');
    if (typeof applySnapshot !== 'function') throw new Error('applySnapshot is required for resync');
    const startedAt = Date.now();
    try {
      const snapshot = await transport.fetchSnapshot(peer);
      const result = await applySnapshot(pool, outboxStore, snapshot, { selfNodeId: config.nodeId, hooks });
      const watermark = Number(snapshot?.watermark_seq);
      peer.lastPulledSeq = Number.isFinite(watermark) ? Math.max(peer.lastPulledSeq, watermark) : peer.lastPulledSeq;
      markSuccess(peer, Date.now() - startedAt);
      await persistPeer(peer);
      return { resynced: true, applied: Number(result?.applied) || 0, skipped: Number(result?.skipped) || 0, conflicts: Number(result?.conflicts) || 0 };
    } catch (error) {
      markFailure(peer, error);
      await persistPeer(peer);
      scheduleRetry(peer);
      throw error;
    }
  }

  async function pullOnce(peer) {
    let applied = 0;
    let skipped = 0;
    let conflicts = 0;
    let afterSeq = peer.lastPulledSeq;
    let resynced = false;
    const startedAt = Date.now();
    for (;;) {
      if (stopped) break;
      const page = await transport.pullEvents(peer, { afterSeq, limit: BATCH_SIZE, excludeOrigin: null });
      const events = Array.isArray(page.events) ? page.events : [];
      const minSeq = Number(page.min_seq) || 0;
      const latestSeq = Number(page.latest_seq) || 0;
      // Cursor gap: local cursor predates retained events -> snapshot fallback.
      if (minSeq > 0 && afterSeq < minSeq - 1) {
        const result = await resyncFromPeer(peer.nodeId);
        return { applied: applied + (result.applied || 0), skipped: skipped + (result.skipped || 0), conflicts: conflicts + (result.conflicts || 0), resynced: true, fetched: 0 };
      }
      if (events.length === 0) {
        // Nothing new to apply up to latest_seq; move the watermark forward so the cursor
        // does not sit behind an already-seen range.
        if (latestSeq > afterSeq) {
          afterSeq = latestSeq;
          peer.lastPulledSeq = afterSeq;
        }
        break;
      }
      if (typeof applyRemoteEvents !== 'function') {
        throw new Error('applyRemoteEvents is required to apply pulled events');
      }
      const result = await applyRemoteEvents(pool, outboxStore, events, { selfNodeId: config.nodeId, hooks }) || {};
      applied += Number(result.applied) || 0;
      skipped += Number(result.skipped) || 0;
      conflicts += Number(result.conflicts) || 0;
      const maxSeq = events.reduce((max, event) => Math.max(max, Number(event.seq) || 0), afterSeq);
      afterSeq = Math.max(afterSeq, maxSeq);
      // A short page means the peer has no further retained events; advance to latest_seq.
      if (events.length < BATCH_SIZE) afterSeq = Math.max(afterSeq, latestSeq);
      peer.lastPulledSeq = afterSeq;
      await persistPeer(peer);
      if (events.length < BATCH_SIZE) break;
    }
    markSuccess(peer, Date.now() - startedAt);
    await persistPeer(peer);
    return { applied, skipped, conflicts, resynced, fetched: applied + skipped };
  }

  function pullFromPeer(nodeId) {
    const peer = peerOrThrow(nodeId);
    if (!enabled || stopped) return Promise.resolve({ applied: 0, skipped: 0, conflicts: 0, resynced: false });
    if (peer.pullInFlight) return peer.pulling || Promise.resolve({ applied: 0, skipped: 0, conflicts: 0, resynced: false });
    peer.pullInFlight = true;
    peer.pulling = (async () => {
      // Cold-start detection happens in the caller before falling back to a snapshot.
      try {
        return await pullOnce(peer);
      } catch (error) {
        markFailure(peer, error);
        await persistPeer(peer);
        scheduleRetry(peer);
        return { applied: 0, skipped: 0, conflicts: 0, error: String(error?.message || error) };
      } finally {
        peer.pullInFlight = false;
        peer.pulling = null;
      }
    })();
    return peer.pulling;
  }

  // ---- Startup / timers ----

  async function seedPeers() {
    if (typeof outboxStore.upsertPeer !== 'function') return;
    let existing = [];
    try { existing = await outboxStore.listPeers() || []; } catch { existing = []; }
    const byId = new Map(existing.map(row => [row.node_id || row.nodeId, row]));
    for (const peer of peers.values()) {
      try {
        await outboxStore.upsertPeer({ nodeId: peer.nodeId, baseUrl: peer.baseUrl });
      } catch (error) {
        logWarn(`Could not seed peer ${peer.nodeId}`, error);
      }
      const row = byId.get(peer.nodeId);
      if (row) {
        peer.lastPushedSeq = Number(row.last_pushed_seq) || 0;
        peer.lastPulledSeq = Number(row.last_pulled_seq) || 0;
        peer.status = row.status || 'unknown';
        peer.consecutiveFailures = Number(row.consecutive_failures) || 0;
        peer.lastLatencyMs = row.last_latency_ms ?? null;
        peer.lastError = row.last_error ?? null;
        peer.lastSeenAt = row.last_seen_at ?? null;
      }
    }
  }

  async function initialPull() {
    for (const peer of peers.values()) {
      if (stopped) return;
      try {
        let bounds = null;
        try { bounds = await outboxStore.getSequenceBounds(); } catch { bounds = null; }
        const localLatest = Number(bounds?.latestSeq ?? bounds?.latest_seq) || 0;
        const coldStart = localLatest === 0 && peer.lastPulledSeq === 0;
        if (coldStart) {
          // Check whether remote has data before deciding to snapshot-resync.
          try {
            const status = await transport.fetchStatus(peer);
            const remoteLatest = Number(status?.latest_seq) || 0;
            if (remoteLatest > 0) {
              await resyncFromPeer(peer.nodeId);
              continue;
            }
          } catch (error) {
            markFailure(peer, error);
            await persistPeer(peer);
            scheduleRetry(peer);
            continue;
          }
        }
        await pullFromPeer(peer.nodeId);
      } catch (error) {
        logWarn(`Initial pull from peer ${peer.nodeId} failed`, error);
      }
    }
  }

  async function pruneOnce() {
    if (typeof outboxStore.pruneExpired !== 'function') return;
    try {
      await outboxStore.pruneExpired({ retentionDays: Number(config.outboxRetentionDays) || 7 });
    } catch (error) {
      logWarn('Outbox pruning failed', error);
    }
  }

  async function start() {
    if (!enabled || started || stopped) return;
    started = true;
    await seedPeers().catch(error => logWarn('Peer seeding failed', error));
    // Trigger startup catch-up asynchronously so start() is not held up by slow peers.
    initialPullTimer = setTimeout(() => {
      initialPullTimer = null;
      if (!stopped) void initialPull().catch(error => logWarn('Initial pull failed', error));
    }, 0);
    if (typeof initialPullTimer.unref === 'function') initialPullTimer.unref();

    pullTimer = setInterval(() => {
      if (stopped) return;
      for (const peer of peers.values()) {
        if (!peer.pullInFlight) void pullFromPeer(peer.nodeId).catch(noop);
      }
    }, pullIntervalMs);
    if (typeof pullTimer.unref === 'function') pullTimer.unref();

    pruneTimer = setInterval(() => {
      if (!stopped) void pruneOnce();
    }, PRUNE_INTERVAL_MS);
    if (typeof pruneTimer.unref === 'function') pruneTimer.unref();
  }

  function stop() {
    stopped = true;
    started = false;
    if (pushDebounceTimer) { clearTimeout(pushDebounceTimer); pushDebounceTimer = null; }
    if (initialPullTimer) { clearTimeout(initialPullTimer); initialPullTimer = null; }
    if (pullTimer) { clearInterval(pullTimer); pullTimer = null; }
    if (pruneTimer) { clearInterval(pruneTimer); pruneTimer = null; }
    for (const peer of peers.values()) {
      clearRetryTimer(peer);
      peer.pushPending = false;
    }
    for (const operation of activeOperations) {
      try { operation(); } catch { /* ignore */ }
    }
    activeOperations.clear();
  }

  async function getOverview() {
    let bounds = { minSeq: 0, latestSeq: 0, count: 0 };
    try { bounds = await outboxStore.getSequenceBounds() || bounds; } catch { /* report zeros */ }
    let conflicts = [];
    try {
      conflicts = await outboxStore.listConflicts({ includeResolved: false, limit: 100 }) || [];
    } catch { conflicts = []; }
    let persisted = new Map();
    try {
      const rows = await outboxStore.listPeers() || [];
      persisted = new Map(rows.map(row => [row.node_id || row.nodeId, row]));
    } catch { persisted = new Map(); }
    return {
      enabled,
      nodeId: config.nodeId || '',
      latestSeq: Number(bounds?.latestSeq ?? bounds?.latest_seq) || 0,
      minSeq: Number(bounds?.minSeq ?? bounds?.min_seq) || 0,
      outboxCount: Number(bounds?.count) || 0,
      openConflicts: Array.isArray(conflicts) ? conflicts.length : 0,
      peers: [...peers.values()].map(peer => {
        const row = persisted.get(peer.nodeId);
        return {
          node_id: peer.nodeId,
          base_url: peer.baseUrl,
          status: peer.status,
          last_pushed_seq: Number(row?.last_pushed_seq ?? peer.lastPushedSeq) || 0,
          last_pulled_seq: Number(row?.last_pulled_seq ?? peer.lastPulledSeq) || 0,
          consecutive_failures: Number(row?.consecutive_failures ?? peer.consecutiveFailures) || 0,
          last_latency_ms: row?.last_latency_ms ?? peer.lastLatencyMs ?? null,
          last_error: row?.last_error ?? peer.lastError ?? null,
          last_seen_at: row?.last_seen_at ?? peer.lastSeenAt ?? null
        };
      })
    };
  }

  async function waitForIdle() {
    const pending = [...peers.values()].flatMap(peer => [peer.pushing, peer.pulling].filter(Boolean));
    await Promise.allSettled(pending);
  }

  return {
    start,
    stop,
    notifyLocalChange,
    pushToPeer,
    pullFromPeer,
    resyncFromPeer,
    getOverview,
    // internal helpers exposed for deterministic tests
    _internal: { waitForIdle, peers, initialPull, pruneOnce }
  };
}

module.exports = {
  createSyncEngine,
  BATCH_SIZE,
  BASE_BACKOFF_MS,
  MAX_BACKOFF_MS
};
