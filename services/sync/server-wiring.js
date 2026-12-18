'use strict';

/**
 * Multi-node sync integration helper for server.js (Wave 2 single-owner wiring).
 *
 * Keeps server.js changes small and reviewable: server.js calls
 * `attachSync(...)` before the global JSON parser is registered and
 * `start()`/`stop()` inside bootstrap()/close().
 */

const { createHlc } = require('./hlc');
const { createOutboxStore } = require('./outbox');
const { createSyncTransport } = require('./transport');
const { createSyncAuthMiddleware } = require('./auth');
const { createSyncEngine } = require('./engine');
const { applyRemoteEvents, applySnapshot } = require('./entities');
const { createInternalSyncRouter, createAdminSyncRouter } = require('./routes');
const capture = require('./capture');

function createSyncIntegration({
  app,
  config,
  schemaVersion,
  getPool,
  requireAdmin,
  requireCsrf,
  hooks = {}
}) {
  const enabled = Boolean(config && config.enabled);
  const nodeId = enabled ? config.nodeId : (config?.nodeId || 'node');

  // Lazily resolve the active pool: bootstrap() assigns `pool` after routes are mounted.
  const poolProxy = {
    execute: (...args) => getPool().execute(...args),
    query: (...args) => getPool().query(...args),
    getConnection: (...args) => getPool().getConnection(...args),
  };

  const hlc = createHlc(nodeId);
  const outboxStore = createOutboxStore(poolProxy, { nodeId, hlc });
  const transport = createSyncTransport({ config });
  const authMiddleware = createSyncAuthMiddleware({ config });
  const engine = createSyncEngine({
    pool: poolProxy,
    config,
    outboxStore,
    transport,
    applyRemoteEvents: (db, store, events, opts) => applyRemoteEvents(db || getPool(), store, events, opts),
    applySnapshot: (db, store, snapshot, opts) => applySnapshot(db || getPool(), store, snapshot, opts),
    hooks
  });

  // Internal router captures its own rawBody via express.json({ verify }), so it
  // MUST be mounted before the app-wide JSON parser.
  const internalRouter = createInternalSyncRouter({
    config,
    outboxStore,
    engine,
    applyRemoteEvents: (db, store, events, opts) => applyRemoteEvents(db || getPool(), store, events, opts),
    hooks,
    authMiddleware,
    schemaVersion,
    pool: poolProxy
  });
  app.use('/internal/sync', internalRouter);

  const adminRouter = createAdminSyncRouter({ engine, outboxStore, requireAdmin, requireCsrf });
  app.use('/api/admin/sync', adminRouter);

  async function start() {
    capture.configureCapture({ outboxStore, engine, includeRateLimits: Boolean(config?.includeRateLimits) });
    if (!enabled) return;
    await engine.start();
  }

  function stop() {
    if (typeof authMiddleware.stop === 'function') authMiddleware.stop();
    capture.resetCapture();
    if (engine) engine.stop();
  }

  return { enabled, nodeId, hlc, outboxStore, transport, engine, authMiddleware, start, stop };
}

module.exports = { createSyncIntegration };
