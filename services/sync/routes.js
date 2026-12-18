'use strict';

/**
 * Internal node-to-node sync router (/internal/sync) and admin control router
 * (/api/admin/sync). Frozen contract: 12-17-multi-node-sync/design.md §4.10.
 *
 * Wave 2 wiring (server.js): pass `pool` (or `hooks.pool`) alongside
 * `applyRemoteEvents` from services/sync/entities.js, and mount this router
 * BEFORE the global express.json parser so `req.rawBody` is the exact signed
 * bytes.
 */

const express = require('express');

const MAX_BATCH_EVENTS = 500;
const DEFAULT_LIST_LIMIT = 200;
const MAX_LIST_LIMIT = 500;
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const VALID_RESOLUTIONS = new Set(['keep_local', 'dismissed']);

function noStore(res) {
  res.set('Cache-Control', 'no-store');
}

function sendError(res, status, code, description) {
  return res.status(status).json({ ok: false, error: code, error_description: description });
}

function parseIntParam(raw, { min, max, fallback }) {
  if (raw === undefined || raw === null || raw === '') return { value: fallback, valid: true };
  const text = String(raw).trim();
  if (!/^-?\d+$/.test(text)) return { value: fallback, valid: false };
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return { value: fallback, valid: false };
  return { value: parsed, valid: true };
}

function safeAsync(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(error => {
      if (res.headersSent) return next(error);
      const status = Number(error?.status) || 500;
      const code = status < 500 ? (error.code || 'bad_request') : 'server_error';
      const description = status < 500
        ? (error.message || 'Request failed')
        : 'Internal sync error';
      if (status >= 500) console.error('Sync route error:', error?.message || error);
      return sendError(res, status, code, description);
    });
  };
}

function createInternalSyncRouter({
  config,
  outboxStore,
  engine,
  applyRemoteEvents,
  hooks = {},
  authMiddleware,
  schemaVersion = 9,
  pool = null
} = {}) {
  if (!outboxStore) throw new Error('createInternalSyncRouter requires outboxStore');

  const router = express.Router();

  // Capture the exact raw body bytes for HMAC verification BEFORE authMiddleware.
  // NOTE (Wave 2 / server.js): mount this router (or its json parser) before the
  // global express.json parser so the body stream is not consumed first.
  const rawJson = express.json({
    limit: MAX_BODY_BYTES,
    verify: (req, _res, buf) => { req.rawBody = buf; }
  });

  router.use((req, res, next) => {
    noStore(res);
    next();
  });

  const authenticate = typeof authMiddleware === 'function'
    ? authMiddleware
    : (req, res, next) => next();

  // ---- POST /internal/sync/events ----
  router.post('/events', rawJson, authenticate, safeAsync(async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return sendError(res, 400, 'invalid_request', 'Request body must be a JSON object');
    }
    const events = body.events;
    if (!Array.isArray(events)) {
      return sendError(res, 400, 'invalid_request', 'events must be an array');
    }
    if (events.length > MAX_BATCH_EVENTS) {
      return sendError(res, 400, 'invalid_request', `events exceeds maximum batch size of ${MAX_BATCH_EVENTS}`);
    }
    if (events.some(event => !event || typeof event !== 'object' || Array.isArray(event)
        || typeof event.entity_type !== 'string' || typeof event.event_id !== 'string' || !event.event_id)) {
      return sendError(res, 400, 'invalid_request', 'Each event must include event_id and entity_type');
    }
    const senderNodeId = String(body.sender_node_id || '').trim();
    if (!senderNodeId) {
      return sendError(res, 400, 'invalid_request', 'sender_node_id is required');
    }
    if (config && config.nodeId && senderNodeId === config.nodeId) {
      return sendError(res, 400, 'invalid_request', 'sender_node_id must not equal this node id');
    }
    const enriched = events.map(event => ({
      ...event,
      origin_node_id: event.origin_node_id || senderNodeId
    }));
    // Wave 2 may pass either the raw entities.applyRemoteEvents plus `pool`, or a closure bound to
    // the pool (which ignores this first argument).
    const database = pool || hooks.pool || outboxStore.pool || null;
    let result;
    try {
      result = await applyRemoteEvents(database, outboxStore, enriched, {
        selfNodeId: config?.nodeId || null,
        hooks
      });
    } catch (error) {
      if (error && error.code === 'ER_DUP_ENTRY') {
        return sendError(res, 409, 'conflict', 'Event conflicts with an existing unique constraint');
      }
      throw error;
    }
    // Replay runs inside runAsReplicator() (see entities.applyRemoteEvents), so capture is inert
    // and never echoes remote writes back into this node's outbox. No push notification is scheduled.
    // acked_seq = the sender's highest contiguous outbox position from THIS request, so the pusher
    // can advance last_pushed_seq without skipping un-pushed rows. `seq` is always the sender's own
    // local outbox sequence (even for rows re-relayed from another origin); `origin_seq` is only a
    // valid fallback for direct same-origin pushes.
    let ackedSeq = 0;
    for (const event of enriched) {
      const origin = event.origin_node_id || senderNodeId;
      const raw = event.seq ?? (origin === senderNodeId ? event.origin_seq : undefined);
      const seq = Number(raw ?? 0);
      if (Number.isFinite(seq) && seq > ackedSeq) ackedSeq = seq;
    }
    return res.json({
      ok: true,
      applied: Number(result?.applied || 0),
      skipped: Number(result?.skipped || 0),
      conflicts: Number(result?.conflicts || 0),
      acked_seq: ackedSeq
    });
  }));

  // ---- GET /internal/sync/events ----
  router.get('/events', authenticate, safeAsync(async (req, res) => {
    const afterSeq = parseIntParam(req.query.after_seq, { min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 0 });
    if (!afterSeq.valid) return sendError(res, 400, 'invalid_request', 'after_seq must be a non-negative integer');
    const limit = parseIntParam(req.query.limit, { min: 1, max: MAX_LIST_LIMIT, fallback: DEFAULT_LIST_LIMIT });
    if (!limit.valid) return sendError(res, 400, 'invalid_request', `limit must be an integer between 1 and ${MAX_LIST_LIMIT}`);
    const excludeOrigin = req.query.exclude_origin ? String(req.query.exclude_origin).trim() : '';
    const bounds = await outboxStore.getSequenceBounds();
    const events = await outboxStore.getEventsAfter(afterSeq.value, {
      limit: limit.value,
      excludeOrigin: excludeOrigin || null
    });
    const hasMore = events.length === limit.value;
    return res.json({
      node_id: config?.nodeId || null,
      min_seq: bounds.minSeq,
      latest_seq: bounds.latestSeq,
      has_more: hasMore,
      events
    });
  }));

  // ---- GET /internal/sync/snapshot ----
  router.get('/snapshot', authenticate, safeAsync(async (req, res) => {
    const snapshot = await outboxStore.exportSnapshot({
      includeRateLimits: Boolean(config?.includeRateLimits),
      readAdminSettingsRaw: hooks.readAdminSettingsRaw
    });
    return res.json({
      node_id: config?.nodeId || snapshot?.node_id || null,
      schema_version: Number(schemaVersion) || 9,
      watermark_seq: snapshot?.watermark_seq ?? 0,
      generated_at: snapshot?.generated_at || new Date().toISOString(),
      tables: snapshot?.tables || {},
      admin_settings: snapshot?.admin_settings ?? null
    });
  }));

  // ---- GET /internal/sync/status ----
  router.get('/status', authenticate, safeAsync(async (req, res) => {
    const bounds = await outboxStore.getSequenceBounds();
    let openConflicts = 0;
    if (typeof outboxStore.listConflicts === 'function') {
      const conflicts = await outboxStore.listConflicts({ includeResolved: false, limit: 500 });
      openConflicts = Array.isArray(conflicts) ? conflicts.length : 0;
    }
    return res.json({
      node_id: config?.nodeId || null,
      schema_version: Number(schemaVersion) || 9,
      min_seq: bounds.minSeq,
      latest_seq: bounds.latestSeq,
      outbox_count: bounds.count,
      open_conflicts: openConflicts,
      server_time: new Date().toISOString()
    });
  }));

  // Convert malformed/oversized JSON bodies into JSON errors (never HTML stack traces).
  router.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error && (error.type === 'entity.parse.failed' || error instanceof SyntaxError)) {
      return sendError(res, 400, 'invalid_request', 'Request body is not valid JSON');
    }
    if (error && error.type === 'entity.too.large') {
      return sendError(res, 413, 'payload_too_large', `Request body exceeds ${MAX_BODY_BYTES} bytes`);
    }
    return next(error);
  });

  return router;
}

function createAdminSyncRouter({ engine, outboxStore, requireAdmin, requireCsrf } = {}) {
  if (!outboxStore) throw new Error('createAdminSyncRouter requires outboxStore');
  const router = express.Router();
  const adminGuard = typeof requireAdmin === 'function' ? requireAdmin : (req, res, next) => next();
  const csrfGuard = typeof requireCsrf === 'function' ? requireCsrf : (req, res, next) => next();

  router.use(express.json());
  router.use((req, res, next) => {
    noStore(res);
    next();
  });

  // ---- GET /overview ----
  router.get('/overview', adminGuard, safeAsync(async (req, res) => {
    const overview = engine && typeof engine.getOverview === 'function'
      ? await engine.getOverview()
      : {};
    return res.json({
      enabled: false,
      ...(overview && typeof overview === 'object' ? overview : {})
    });
  }));

  function peerAction(action) {
    return safeAsync(async (req, res) => {
      const nodeId = String(req.params.nodeId || '').trim();
      if (!nodeId) return sendError(res, 400, 'invalid_request', 'nodeId is required');
      if (!engine) return sendError(res, 409, 'sync_disabled', 'Multi-node sync is disabled');
      let enabled = null;
      let overview = null;
      if (typeof engine.getOverview === 'function') {
        overview = await engine.getOverview();
        enabled = overview?.enabled === true;
      } else if (engine.config) {
        enabled = engine.config.enabled === true;
      }
      if (enabled !== true) {
        return sendError(res, 409, 'sync_disabled', 'Multi-node sync is disabled');
      }
      const peers = typeof outboxStore.listPeers === 'function' ? await outboxStore.listPeers() : [];
      const known = Array.isArray(peers) && peers.some(peer => (peer.node_id || peer.nodeId) === nodeId);
      const overviewPeer = Array.isArray(overview?.peers) && overview.peers.some(peer => (peer.node_id || peer.nodeId) === nodeId);
      const configured = Array.isArray(engine.config?.peers) && engine.config.peers.some(peer => (peer.nodeId || peer.id) === nodeId);
      if (!known && !overviewPeer && !configured) {
        return sendError(res, 404, 'peer_not_found', `Unknown sync peer ${nodeId}`);
      }
      const method = action === 'push' ? 'pushToPeer' : action === 'pull' ? 'pullFromPeer' : 'resyncFromPeer';
      if (typeof engine[method] !== 'function') {
        return sendError(res, 501, 'not_supported', `Engine does not implement ${method}`);
      }
      const result = await engine[method](nodeId);
      return res.json({ ok: true, node_id: nodeId, action, result: result ?? null });
    });
  }

  router.post('/peers/:nodeId/push', adminGuard, csrfGuard, peerAction('push'));
  router.post('/peers/:nodeId/pull', adminGuard, csrfGuard, peerAction('pull'));
  router.post('/peers/:nodeId/resync', adminGuard, csrfGuard, peerAction('resync'));

  // ---- Conflicts ----
  router.get('/conflicts', adminGuard, safeAsync(async (req, res) => {
    const includeResolved = String(req.query.include_resolved || '').toLowerCase() === 'true'
      || String(req.query.include_resolved || '') === '1';
    const limit = parseIntParam(req.query.limit, { min: 1, max: 500, fallback: 100 });
    if (!limit.valid) return sendError(res, 400, 'invalid_request', 'limit must be an integer between 1 and 500');
    const conflicts = typeof outboxStore.listConflicts === 'function'
      ? await outboxStore.listConflicts({ includeResolved, limit: limit.value })
      : [];
    return res.json({ ok: true, conflicts });
  }));

  router.post('/conflicts/:id/resolve', adminGuard, csrfGuard, safeAsync(async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!id) return sendError(res, 400, 'invalid_request', 'Conflict id is required');
    const resolution = String(req.body?.resolution || '').trim();
    if (!VALID_RESOLUTIONS.has(resolution)) {
      return sendError(res, 400, 'invalid_request', 'resolution must be keep_local or dismissed');
    }
    const conflicts = typeof outboxStore.listConflicts === 'function'
      ? await outboxStore.listConflicts({ includeResolved: true, limit: 500 })
      : [];
    const target = Array.isArray(conflicts) ? conflicts.find(conflict => conflict.id === id) : null;
    if (!target) return sendError(res, 404, 'conflict_not_found', `Unknown conflict ${id}`);
    const updated = await outboxStore.resolveConflict(id, resolution);
    return res.json({ ok: true, conflict: updated ?? target });
  }));

  return router;
}

module.exports = {
  createInternalSyncRouter,
  createAdminSyncRouter,
  MAX_BATCH_EVENTS,
  MAX_LIST_LIMIT,
  MAX_BODY_BYTES
};
