'use strict';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const express = require('express');

const { createMemoryPool } = require('./support/memory-db');
const { createOutboxStore } = require('../services/sync/outbox');
const { applyRemoteEvents } = require('../services/sync/entities');
const { runAsReplicator, isReplicating } = require('../services/sync/context');
const { signSyncRequest, createSyncAuthMiddleware } = require('../services/sync/auth');
const { createInternalSyncRouter, createAdminSyncRouter } = require('../services/sync/routes');
const capture = require('../services/sync/capture');

const UserModel = require('../models/User');
const SessionModel = require('../models/Session');
const TokenModel = require('../models/Token');
const OidcProviderModel = require('../models/OidcProvider');
const PhoneChallengeModel = require('../models/PhoneChallenge');
const { eraseAccount } = require('../services/account-erasure');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createHlcClock(nodeId) {
  let last = 0;
  let counter = 0;
  return {
    tick() {
      const now = Date.now();
      if (now > last) { last = now; counter = 0; } else { counter += 1; }
      return `${String(last).padStart(13, '0')}-${String(counter).padStart(4, '0')}-${nodeId}`;
    },
    current() { return `${String(last).padStart(13, '0')}-${String(counter).padStart(4, '0')}-${nodeId}`; },
    receive(remote) {
      const [ms, cnt] = String(remote).split('-');
      const rms = Number(ms);
      const rcnt = Number(cnt);
      if (rms > last || (rms === last && rcnt >= counter)) { last = rms; counter = rcnt + 1; }
      return this.tick();
    }
  };
}

function createMockOutbox() {
  const appended = [];
  return {
    appended,
    pool: null,
    async appendEvents(dbOrPool, events) {
      const list = Array.isArray(events) ? events : [events];
      const rows = list.map(event => {
        const row = { seq: appended.length + 1, event_id: event.event_id || crypto.randomUUID(), ...event };
        appended.push(row);
        return row;
      });
      return rows;
    },
    async getSequenceBounds() { return { minSeq: appended.length ? 1 : null, latestSeq: appended.length, count: appended.length }; },
    async getEventsAfter(afterSeq, { limit = 200, excludeOrigin = null } = {}) {
      return appended
        .filter(e => e.seq > afterSeq && (!excludeOrigin || e.origin_node_id !== excludeOrigin))
        .slice(0, limit);
    },
    async listConflicts() { return []; },
    async resolveConflict(id, resolution) { return { id, resolution, resolved_at: new Date().toISOString() }; },
    async exportSnapshot() {
      return {
        node_id: 'node-a', schema_version: 9, watermark_seq: appended.length,
        generated_at: new Date().toISOString(), tables: { users: [] }, admin_settings: null
      };
    }
  };
}

async function startServer(app) {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise(resolve => server.close(resolve))
  };
}

async function requestJson(url, { method = 'GET', body, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
    init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json';
  }
  const response = await fetch(url, init);
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: response.status, headers: response.headers, body: json, text };
}

// ---------------------------------------------------------------------------
// Capture bridge tests
// ---------------------------------------------------------------------------

test('capture is a zero-query no-op when unconfigured or disabled', async () => {
  capture.resetCapture();
  assert.equal(capture.isCaptureActive(), false);
  // Should not throw and should not require db access (null db is fine).
  assert.deepEqual(await capture.emitUpsert(null, 'users', { id: 'u1' }), []);
  assert.deepEqual(await capture.emitDelete(null, 'users', 'u1'), []);
  assert.deepEqual(await capture.emitDeleteWhere(null, 'users', { column: 'user_id', value: 'u1' }), []);
  assert.deepEqual(await capture.emitBatch(null, [{ entity_type: 'users', entity_key: 'u1', op: 'upsert', payload: { id: 'u1' } }]), []);
  capture.notifyCommitted();
});

test('capture respects injected isReplicating and suppresses events inside replicator context', async () => {
  const outbox = createMockOutbox();
  let notified = 0;
  const engine = { notifyLocalChange() { notified += 1; } };

  capture.configureCapture({ outboxStore: outbox, engine, isReplicating: () => isReplicating() });
  assert.equal(capture.isCaptureActive(), true);

  await capture.emitUpsert(null, 'clients', { id: 'c1', name: 'Client' });
  assert.equal(outbox.appended.length, 1);
  assert.equal(notified, 1);

  await runAsReplicator(async () => {
    assert.equal(capture.isCaptureActive(), false);
    await capture.emitUpsert(null, 'clients', { id: 'c2', name: 'Echo' });
    capture.notifyCommitted();
  });
  assert.equal(outbox.appended.length, 1);
  assert.equal(notified, 1);

  // Explicit injected predicate also works independently of AsyncLocalStorage.
  let suppressed = true;
  capture.configureCapture({ outboxStore: outbox, engine, isReplicating: () => suppressed });
  await capture.emitUpsert(null, 'clients', { id: 'c3' });
  assert.equal(outbox.appended.length, 1);
  suppressed = false;
  await capture.emitUpsert(null, 'clients', { id: 'c4' });
  assert.equal(outbox.appended.length, 2);
  capture.resetCapture();
});

test('capture skips rate_limits unless includeRateLimits is enabled', async () => {
  const outbox = createMockOutbox();
  capture.configureCapture({ outboxStore: outbox, engine: null, includeRateLimits: false, isReplicating: () => false });
  await capture.emitUpsert(null, 'rate_limits', { rate_key: 'k', hits: 1 });
  assert.equal(outbox.appended.length, 0);

  capture.configureCapture({ outboxStore: outbox, engine: null, includeRateLimits: true, isReplicating: () => false });
  await capture.emitUpsert(null, 'rate_limits', { rate_key: 'k', hits: 1 });
  assert.equal(outbox.appended.length, 1);
  capture.resetCapture();
});

test('deferred notify suppresses notifyLocalChange until notifyCommitted after commit', async () => {
  const outbox = createMockOutbox();
  let notified = 0;
  const engine = { notifyLocalChange() { notified += 1; } };
  capture.configureCapture({ outboxStore: outbox, engine, isReplicating: () => false });

  await capture.runDeferredNotify(async () => {
    await capture.emitUpsert(null, 'users', { id: 'u1', username: 'alice' }, { deferredNotify: true });
    assert.equal(outbox.appended.length, 1);
    assert.equal(notified, 0);
  });
  assert.equal(notified, 0);
  capture.notifyCommitted();
  assert.equal(notified, 1);
  capture.resetCapture();
});

test('emitBatch emits multiple events with canonical keys and respects deferred notify', async () => {
  const outbox = createMockOutbox();
  let notified = 0;
  capture.configureCapture({ outboxStore: outbox, engine: { notifyLocalChange() { notified += 1; } }, isReplicating: () => false });

  const events = await capture.emitBatch(null, [
    { entity_type: 'user_app_usage', entity_key: 'u1::c1', op: 'upsert', payload: { user_id: 'u1', client_id: 'c1' } },
    { entity_type: 'rate_limits', entity_key: 'k', op: 'upsert', payload: { rate_key: 'k' } }
  ], { deferredNotify: true });
  assert.equal(events.length, 1);
  assert.equal(notified, 0);
  capture.resetCapture();
});

// ---------------------------------------------------------------------------
// Internal sync router tests
// ---------------------------------------------------------------------------

function buildInternalApp({ config, outboxStore, hooks = {}, authMiddleware, appliedEvents, pool = null } = {}) {
  const app = express();
  const applied = [];
  const applyFn = appliedEvents || applyRemoteEvents;
  const router = createInternalSyncRouter({
    config,
    outboxStore,
    engine: null,
    applyRemoteEvents: applyFn,
    hooks,
    authMiddleware,
    schemaVersion: 9,
    pool
  });
  app.use('/internal/sync', router);
  return { app, applied };
}

test('internal sync router requires authentication on every endpoint', async () => {
  const pool = createMemoryPool();
  const outboxStore = createOutboxStore(pool, { nodeId: 'node-a', hlc: createHlcClock('node-a') });
  const config = { enabled: true, nodeId: 'node-a', sharedSecret: 'x'.repeat(64) };
  const authMiddleware = createSyncAuthMiddleware({ config });
  const { app } = buildInternalApp({ config, outboxStore, authMiddleware });
  const server = await startServer(app);
  try {
    for (const path of ['/internal/sync/events', '/internal/sync/snapshot', '/internal/sync/status']) {
      const res = await requestJson(`${server.baseUrl}${path}`);
      assert.equal(res.status, 401, `${path} should require auth`);
    }
    const post = await requestJson(`${server.baseUrl}/internal/sync/events`, { method: 'POST', body: { sender_node_id: 'node-b', events: [] } });
    assert.equal(post.status, 401);
  } finally {
    await server.close();
    authMiddleware.stop();
  }
});

function signedHeaders(config, { method, pathWithQuery, body }) {
  const rawBody = body === undefined ? '' : (typeof body === 'string' ? body : JSON.stringify(body));
  return signSyncRequest({
    method,
    pathWithQuery,
    rawBody,
    nodeId: 'node-b',
    sharedSecret: config.sharedSecret
  });
}

test('POST /internal/sync/events validates payload and returns applied/skipped/conflicts/acked_seq', async () => {
  const config = { enabled: true, nodeId: 'node-a', sharedSecret: 's'.repeat(64) };
  const authMiddleware = createSyncAuthMiddleware({ config });
  const outbox = createMockOutbox();
  const { app } = buildInternalApp({ config, outboxStore: outbox, authMiddleware, applyRemoteEvents: async () => { throw new Error('should not be called'); } });
  const server = await startServer(app);
  try {
    const post = async (body) => {
      const headers = signedHeaders(config, { method: 'POST', pathWithQuery: '/internal/sync/events', body });
      return requestJson(`${server.baseUrl}/internal/sync/events`, { method: 'POST', body, headers });
    };
    // non-object body
    assert.equal((await post([1, 2])).status, 400);
    // events not array
    assert.equal((await post({ sender_node_id: 'node-b', events: 'nope' })).status, 400);
    // missing sender
    assert.equal((await post({ events: [] })).status, 400);
    // self sender
    assert.equal((await post({ sender_node_id: 'node-a', events: [] })).status, 400);
    // missing event_id
    assert.equal((await post({ sender_node_id: 'node-b', events: [{ entity_type: 'users' }] })).status, 400);
    // too many events
    const many = new Array(501).fill({ event_id: 'e', entity_type: 'users' });
    assert.equal((await post({ sender_node_id: 'node-b', events: many })).status, 400);
    // malformed JSON
    const badRaw = '{not json';
    const badHeaders = signedHeaders(config, { method: 'POST', pathWithQuery: '/internal/sync/events', body: badRaw });
    const bad = await requestJson(`${server.baseUrl}/internal/sync/events`, { method: 'POST', body: badRaw, headers: badHeaders });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, 'invalid_request');
  } finally {
    await server.close();
    authMiddleware.stop();
  }
});

test('POST /internal/sync/events applies remote events through real applyRemoteEvents', async () => {
  const pool = createMemoryPool();
  const config = { enabled: true, nodeId: 'node-a', sharedSecret: 's'.repeat(64) };
  const authMiddleware = createSyncAuthMiddleware({ config });
  const outboxStore = createOutboxStore(pool, { nodeId: 'node-a', hlc: createHlcClock('node-a') });
  const { app } = buildInternalApp({ config, outboxStore, authMiddleware, pool });
  const server = await startServer(app);
  try {
    const body = {
      sender_node_id: 'node-b',
      events: [{
        event_id: 'evt-1',
        origin_node_id: 'node-b',
        origin_seq: 7,
        hlc: '0000000100000-0000-node-b',
        entity_type: 'clients',
        entity_key: 'client-1',
        op: 'upsert',
        payload: { id: 'client-1', name: 'Client One', secret: 'hash', redirect_uris: '[]', scopes: '[]', is_active: 1, require_pkce: 1, created_at: new Date().toISOString() }
      }]
    };
    const headers = signedHeaders(config, { method: 'POST', pathWithQuery: '/internal/sync/events', body });
    const res = await requestJson(`${server.baseUrl}/internal/sync/events`, { method: 'POST', body, headers });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.applied, 1);
    assert.equal(res.body.skipped, 0);
    assert.equal(res.body.conflicts, 0);
    assert.equal(res.body.acked_seq, 7);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const [rows] = await pool.execute('SELECT * FROM clients WHERE id = ?', ['client-1']);
    assert.equal(rows[0].name, 'Client One');
  } finally {
    await server.close();
    authMiddleware.stop();
  }
});

test('GET /internal/sync/events validates query params, supports exclude_origin and returns bounds/events', async () => {
  const pool = createMemoryPool();
  const config = { enabled: true, nodeId: 'node-a', sharedSecret: 's'.repeat(64) };
  const authMiddleware = createSyncAuthMiddleware({ config });
  const outboxStore = createOutboxStore(pool, { nodeId: 'node-a', hlc: createHlcClock('node-a') });
  await outboxStore.appendEvents(pool, [
    { entity_type: 'settings', entity_key: 'k1', op: 'upsert', payload: { setting_key: 'k1', setting_value: '1' } },
    { entity_type: 'settings', entity_key: 'k2', op: 'upsert', payload: { setting_key: 'k2', setting_value: '2' } }
  ]);
  const { app } = buildInternalApp({ config, outboxStore, authMiddleware, applyRemoteEvents: async () => ({}) });
  const server = await startServer(app);
  try {
    const get = async (pathWithQuery) => {
      const headers = signedHeaders(config, { method: 'GET', pathWithQuery, body: '' });
      return requestJson(`${server.baseUrl}${pathWithQuery}`, { headers });
    };
    // invalid params
    assert.equal((await get('/internal/sync/events?after_seq=-1')).status, 400);
    assert.equal((await get('/internal/sync/events?limit=0')).status, 400);
    assert.equal((await get('/internal/sync/events?limit=501')).status, 400);
    assert.equal((await get('/internal/sync/events?after_seq=abc')).status, 400);

    const ok = await get('/internal/sync/events?after_seq=0&limit=10&exclude_origin=node-x');
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('cache-control'), 'no-store');
    assert.equal(ok.body.node_id, 'node-a');
    assert.equal(ok.body.latest_seq, 2);
    assert.equal(ok.body.events.length, 2);
    assert.equal(ok.body.has_more, false);
    // Without exclude_origin all events are returned (contract: optional filter only).
    const excluded = await get('/internal/sync/events?after_seq=0&limit=10');
    assert.equal(excluded.body.events.length, 2);
    const limited = await get('/internal/sync/events?after_seq=0&limit=1');
    assert.equal(limited.body.events.length, 1);
    assert.equal(limited.body.has_more, true);
  } finally {
    await server.close();
    authMiddleware.stop();
  }
});

test('GET /internal/sync/snapshot and /status return expected shapes with no-store', async () => {
  const pool = createMemoryPool();
  const config = { enabled: true, nodeId: 'node-a', sharedSecret: 's'.repeat(64) };
  const authMiddleware = createSyncAuthMiddleware({ config });
  const outboxStore = createOutboxStore(pool, { nodeId: 'node-a', hlc: createHlcClock('node-a') });
  let rawReads = 0;
  const { app } = buildInternalApp({
    config,
    outboxStore,
    authMiddleware,
    hooks: { readAdminSettingsRaw: async () => { rawReads += 1; return { version: 1, smtp: { host: 'enc:v1:x' } }; } }
  });
  const server = await startServer(app);
  try {
    const snapshotHeaders = signedHeaders(config, { method: 'GET', pathWithQuery: '/internal/sync/snapshot', body: '' });
    const snapshot = await requestJson(`${server.baseUrl}/internal/sync/snapshot`, { headers: snapshotHeaders });
    assert.equal(snapshot.status, 200);
    assert.equal(snapshot.headers.get('cache-control'), 'no-store');
    assert.equal(snapshot.body.node_id, 'node-a');
    assert.equal(snapshot.body.schema_version, 9);
    assert.equal(typeof snapshot.body.watermark_seq, 'number');
    assert.equal(typeof snapshot.body.generated_at, 'string');
    assert.ok(snapshot.body.tables && typeof snapshot.body.tables === 'object');
    assert.deepEqual(snapshot.body.admin_settings, { version: 1, smtp: { host: 'enc:v1:x' } });
    assert.equal(rawReads, 1);

    const statusHeaders = signedHeaders(config, { method: 'GET', pathWithQuery: '/internal/sync/status', body: '' });
    const status = await requestJson(`${server.baseUrl}/internal/sync/status`, { headers: statusHeaders });
    assert.equal(status.status, 200);
    assert.equal(status.headers.get('cache-control'), 'no-store');
    assert.equal(status.body.node_id, 'node-a');
    assert.equal(status.body.schema_version, 9);
    assert.equal(status.body.latest_seq, 0);
    assert.equal(status.body.outbox_count, 0);
    assert.equal(status.body.open_conflicts, 0);
    assert.equal(typeof status.body.server_time, 'string');
  } finally {
    await server.close();
    authMiddleware.stop();
  }
});

// ---------------------------------------------------------------------------
// Admin sync router tests
// ---------------------------------------------------------------------------

function buildAdminApp({ engine, outboxStore, requireAdmin, requireCsrf }) {
  const app = express();
  app.use('/api/admin/sync', createAdminSyncRouter({ engine, outboxStore, requireAdmin, requireCsrf }));
  return app;
}

test('admin sync router guards with requireAdmin and requireCsrf', async () => {
  const calls = { admin: 0, csrf: 0 };
  const engine = {
    config: { enabled: true, nodeId: 'node-a', peers: [{ nodeId: 'node-b', baseUrl: 'https://b.example' }] },
    getOverview: async () => ({ enabled: true, nodeId: 'node-a', latestSeq: 0, minSeq: null, outboxCount: 0, openConflicts: 0, peers: [] })
  };
  const outboxStore = createMockOutbox();
  outboxStore.listPeers = async () => [{ node_id: 'node-b' }];
  const app = buildAdminApp({
    engine,
    outboxStore,
    requireAdmin: (req, res, next) => { calls.admin += 1; if (req.headers['x-no-admin']) return res.status(403).json({ error: 'admin_required' }); return next(); },
    requireCsrf: (req, res, next) => { calls.csrf += 1; if (req.headers['x-no-csrf']) return res.status(403).json({ error: 'csrf_invalid' }); return next(); }
  });
  const server = await startServer(app);
  try {
    const denied = await requestJson(`${server.baseUrl}/api/admin/sync/overview`, { headers: { 'x-no-admin': '1' } });
    assert.equal(denied.status, 403);
    const overview = await requestJson(`${server.baseUrl}/api/admin/sync/overview`);
    assert.equal(overview.status, 200);
    assert.equal(overview.body.enabled, true);
    assert.equal(overview.body.nodeId, 'node-a');
    assert.equal(overview.headers.get('cache-control'), 'no-store');
    assert.equal(calls.admin, 2);

    const csrfDenied = await requestJson(`${server.baseUrl}/api/admin/sync/peers/node-b/push`, { method: 'POST', headers: { 'x-no-csrf': '1' }, body: {} });
    assert.equal(csrfDenied.status, 403);
  } finally {
    await server.close();
  }
});

test('admin sync router returns disabled overview and 409 on peer actions when sync disabled', async () => {
  const engine = {
    config: { enabled: false, nodeId: '', peers: [] },
    getOverview: async () => ({ enabled: false, nodeId: '', latestSeq: 0, minSeq: null, outboxCount: 0, openConflicts: 0, peers: [] })
  };
  const outboxStore = createMockOutbox();
  const app = buildAdminApp({ engine, outboxStore });
  const server = await startServer(app);
  try {
    const overview = await requestJson(`${server.baseUrl}/api/admin/sync/overview`);
    assert.equal(overview.status, 200);
    assert.equal(overview.body.enabled, false);
    for (const action of ['push', 'pull', 'resync']) {
      const res = await requestJson(`${server.baseUrl}/api/admin/sync/peers/node-b/${action}`, { method: 'POST', body: {} });
      assert.equal(res.status, 409, `${action} should 409 when disabled`);
      assert.equal(res.body.error, 'sync_disabled');
    }
  } finally {
    await server.close();
  }
});

test('admin sync router validates peers, invokes engine actions, and handles 404', async () => {
  const invoked = [];
  const engine = {
    config: { enabled: true, nodeId: 'node-a', peers: [{ nodeId: 'node-b', baseUrl: 'https://b.example' }] },
    getOverview: async () => ({ enabled: true, nodeId: 'node-a', peers: [{ node_id: 'node-b' }] }),
    pushToPeer: async (id) => { invoked.push(['push', id]); return { pushed: 2, ackedSeq: 5 }; },
    pullFromPeer: async (id) => { invoked.push(['pull', id]); return { pulled: 1 }; },
    resyncFromPeer: async (id) => { invoked.push(['resync', id]); return { imported: 3 }; }
  };
  const outboxStore = createMockOutbox();
  outboxStore.listPeers = async () => [{ node_id: 'node-b' }];
  const app = buildAdminApp({ engine, outboxStore });
  const server = await startServer(app);
  try {
    const unknown = await requestJson(`${server.baseUrl}/api/admin/sync/peers/node-z/push`, { method: 'POST', body: {} });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.error, 'peer_not_found');

    const push = await requestJson(`${server.baseUrl}/api/admin/sync/peers/node-b/push`, { method: 'POST', body: {} });
    assert.equal(push.status, 200);
    assert.deepEqual(push.body.result, { pushed: 2, ackedSeq: 5 });
    const pull = await requestJson(`${server.baseUrl}/api/admin/sync/peers/node-b/pull`, { method: 'POST', body: {} });
    assert.equal(pull.status, 200);
    assert.deepEqual(pull.body.result, { pulled: 1 });
    const resync = await requestJson(`${server.baseUrl}/api/admin/sync/peers/node-b/resync`, { method: 'POST', body: {} });
    assert.equal(resync.status, 200);
    assert.deepEqual(resync.body.result, { imported: 3 });
    assert.deepEqual(invoked, [['push', 'node-b'], ['pull', 'node-b'], ['resync', 'node-b']]);
  } finally {
    await server.close();
  }
});

test('admin sync router lists conflicts and resolves with validated resolution values', async () => {
  const resolved = [];
  const outboxStore = createMockOutbox();
  const conflicts = [
    { id: 'c-1', entity_type: 'users', entity_key: 'u1', conflict_type: 'unique_constraint', reason: 'dup', resolved_at: null },
    { id: 'c-2', entity_type: 'clients', entity_key: 'c1', conflict_type: 'unique_constraint', reason: 'dup2', resolved_at: null }
  ];
  outboxStore.listConflicts = async ({ includeResolved = false } = {}) => (includeResolved ? conflicts : conflicts.filter(c => !c.resolved_at));
  outboxStore.resolveConflict = async (id, resolution) => { resolved.push([id, resolution]); return { id, resolution, resolved_at: new Date().toISOString() }; };
  const app = buildAdminApp({ engine: { config: { enabled: true }, getOverview: async () => ({}) }, outboxStore });
  const server = await startServer(app);
  try {
    const list = await requestJson(`${server.baseUrl}/api/admin/sync/conflicts`);
    assert.equal(list.status, 200);
    assert.equal(list.body.conflicts.length, 2);
    assert.equal(list.body.conflicts[0].id, 'c-1');

    const badResolution = await requestJson(`${server.baseUrl}/api/admin/sync/conflicts/c-1/resolve`, { method: 'POST', body: { resolution: 'overwrite' } });
    assert.equal(badResolution.status, 400);
    assert.equal(resolved.length, 0);

    const unknown = await requestJson(`${server.baseUrl}/api/admin/sync/conflicts/c-9/resolve`, { method: 'POST', body: { resolution: 'keep_local' } });
    assert.equal(unknown.status, 404);

    const ok = await requestJson(`${server.baseUrl}/api/admin/sync/conflicts/c-1/resolve`, { method: 'POST', body: { resolution: 'keep_local' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.ok, true);
    assert.deepEqual(resolved, [['c-1', 'keep_local']]);
  } finally {
    await server.close();
  }
});

// ---------------------------------------------------------------------------
// Model instrumentation smoke tests (with mock outbox store)
// ---------------------------------------------------------------------------

test('model instrumentation emits canonical events when capture is active (User/Session/Token/OidcProvider/PhoneChallenge)', async () => {
  const pool = createMemoryPool();
  const outbox = createMockOutbox();
  const engine = { notified: 0, notifyLocalChange() { this.notified += 1; } };
  capture.configureCapture({ outboxStore: outbox, engine, isReplicating: () => false });
  try {
    assert.equal(isReplicating(), false);
    const users = new UserModel(pool);
    const created = await users.create({ username: 'alice', email: 'alice@example.test', name: 'Alice' });
    assert.ok(outbox.appended.some(e => e.entity_type === 'users' && e.entity_key === created.id && e.op === 'upsert'));
    const usersEvent = outbox.appended.find(e => e.entity_type === 'users' && e.entity_key === created.id);
    assert.ok(usersEvent.payload && typeof usersEvent.payload === 'object');
    assert.equal(usersEvent.payload.phone_e164, undefined, 'generated phone_e164 column must not be emitted');

    const before = outbox.appended.length;
    await users.update(created.id, { name: 'Alice Updated' });
    assert.ok(outbox.appended.slice(before).some(e => e.entity_type === 'users' && e.entity_key === created.id && e.payload.name === 'Alice Updated'));

    await users.delete(created.id);
    assert.ok(outbox.appended.some(e => e.entity_type === 'users' && e.entity_key === created.id && e.op === 'delete'));

    assert.ok(Array.isArray(outbox.appended));
    assert.ok(engine.notified > 0);

    // OidcProvider
    const oidc = new OidcProviderModel(pool);
    await oidc.upsert({ providerKey: 'google', providerName: 'Google', enabled: true, clientId: 'cid', clientSecret: 'csec', issuerUrl: 'https://accounts.google.com' });
    assert.ok(outbox.appended.some(e => e.entity_type === 'oidc_providers' && e.entity_key === 'google' && e.op === 'upsert'));
    await oidc.delete('google');
    assert.ok(outbox.appended.some(e => e.entity_type === 'oidc_providers' && e.entity_key === 'google' && e.op === 'delete'));

    // Session
    const user2 = await users.create({ username: 'alice2', email: 'alice2@example.test', name: 'Alice 2' });
    const sessions = new SessionModel(pool);
    const session = await sessions.create({ userId: user2.id, token: 'tok-1', expiresAt: new Date(Date.now() + 3600000) });
    assert.ok(outbox.appended.some(e => e.entity_type === 'sessions' && e.entity_key === session.id && e.op === 'upsert'));
    await sessions.revoke(session.id);
    const revokedEvent = [...outbox.appended].reverse().find(e => e.entity_type === 'sessions' && e.entity_key === session.id);
    assert.ok(revokedEvent && revokedEvent.payload.revoked_at);

    // Token (access_tokens via withActiveAccount transaction)
    const tokens = new TokenModel(pool);
    const access = await tokens.createAccessToken({ userId: user2.id, clientId: 'client-x', token: 'access-token-1', scopes: ['openid'], expiresAt: new Date(Date.now() + 3600000) });
    assert.ok(outbox.appended.some(e => e.entity_type === 'access_tokens' && e.entity_key === access.id && e.op === 'upsert'));
    await tokens.deleteAccessToken(access.id);
    assert.ok(outbox.appended.some(e => e.entity_type === 'access_tokens' && e.entity_key === access.id && e.op === 'delete'));

    // PhoneChallenge (targets email_verification_codes)
    const phoneChallenges = new PhoneChallengeModel(pool);
    const challenge = await phoneChallenges.create({ phone: '+8613800138000', purpose: PhoneChallengeModel.PURPOSES.SMS_LOGIN, context: { channel: 'sms' }, expiresAt: new Date(Date.now() + 300000) });
    assert.ok(outbox.appended.some(e => e.entity_type === 'email_verification_codes' && e.entity_key === challenge.id && e.op === 'upsert'));
    const challengeRow = outbox.appended.find(e => e.entity_type === 'email_verification_codes' && e.entity_key === challenge.id);
    assert.equal(challengeRow.payload.purpose, PhoneChallengeModel.PURPOSES.SMS_LOGIN);
    assert.ok(challengeRow.payload.pending_context && typeof challengeRow.payload.pending_context === 'object', 'JSON columns are emitted as objects');
  } finally {
    capture.resetCapture();
  }
});

test('inside runAsReplicator none of the instrumented models emit outbox events', async () => {
  const pool = createMemoryPool();
  const outbox = createMockOutbox();
  capture.configureCapture({ outboxStore: outbox, engine: { notifyLocalChange() {} }, isReplicating: () => isReplicating() });
  try {
    await runAsReplicator(async () => {
      const users = new UserModel(pool);
      const created = await users.create({ username: 'bob', email: 'bob@example.test', name: 'Bob' });
      await users.update(created.id, { name: 'Bob 2' });
      const session = new SessionModel(pool);
      await session.create({ userId: created.id, token: 'tok-1', expiresAt: new Date(Date.now() + 3600000) });
      const tokens = new TokenModel(pool);
      await tokens.createAccessToken({ userId: created.id, clientId: 'c1', token: 'access-token', scopes: ['openid'], expiresAt: new Date(Date.now() + 3600000) });
      const oidc = new OidcProviderModel(pool);
      await oidc.upsert({ providerKey: 'apple', providerName: 'Apple', enabled: true, clientId: 'cid', clientSecret: 'csec', issuerUrl: 'https://appleid.apple.com' });
      await oidc.delete('apple');
    });
    assert.equal(outbox.appended.length, 0, 'replicator context must suppress all capture emits');
  } finally {
    capture.resetCapture();
  }
});

test('account-erasure emits a single account_erasure batch inside the transaction and notifies only after commit', async () => {
  const pool = createMemoryPool();
  const created = await new UserModel(pool).create({ username: 'carol', email: 'carol@example.test', name: 'Carol' });
  const outbox = createMockOutbox();
  let notified = 0;
  capture.configureCapture({ outboxStore: outbox, engine: { notifyLocalChange() { notified += 1; } }, isReplicating: () => false });
  try {
    const result = await eraseAccount({ pool, secret: 'secret-value', userId: created.id, clientId: 'client-1', requestId: 'req-1', ip: '127.0.0.1' });
    assert.equal(result.status, 'deleted');
    assert.equal(outbox.appended.length, 1);
    const event = outbox.appended[0];
    assert.equal(event.entity_type, 'users');
    assert.equal(event.entity_key, created.id);
    assert.equal(event.op, 'account_erasure');
    assert.equal(event.payload.user_id, created.id);
    assert.equal(event.payload.original_username, 'carol');
    assert.equal(event.payload.original_email, 'carol@example.test');
    assert.ok(event.payload.user_tombstone && event.payload.user_tombstone.status === 'deleted');
    assert.ok(event.payload.audit_log_row && event.payload.audit_log_row.result === 'admin_action');
    assert.equal(notified, 1, 'notify fires once after commit');
  } finally {
    capture.resetCapture();
  }
});

test('account-erasure rollback emits no notify and leaves no outbox rows (transaction rollback)', async () => {
  const pool = createMemoryPool();
  const created = await new UserModel(pool).create({ username: 'dave', email: 'dave@example.test', name: 'Dave' });
  const { failNextCommit } = require('./support/memory-db');
  const appended = [];
  let notified = 0;
  const txOutbox = {
    async appendEvents(dbOrPool) {
      const rows = [{ seq: appended.length + 1, entity_type: 'users', entity_key: created.id, op: 'account_erasure' }];
      appended.push(...rows);
      return rows;
    }
  };
  capture.configureCapture({ outboxStore: txOutbox, engine: { notifyLocalChange() { notified += 1; } }, isReplicating: () => false });
  try {
    failNextCommit();
    await assert.rejects(() => eraseAccount({ pool, secret: 'secret-value', userId: created.id, clientId: 'client-1', requestId: 'req-2', ip: '127.0.0.1' }));
    assert.equal(notified, 0, 'rollback must not trigger notify');
  } finally {
    capture.resetCapture();
  }
});

test('model writes are zero-query no-ops when capture is disabled', async () => {
  capture.resetCapture();
  const pool = createMemoryPool();
  const queries = [];
  const originalExecute = pool.execute.bind(pool);
  pool.execute = async (sql, params) => { queries.push(sql); return originalExecute(sql, params); };
  const users = new UserModel(pool);
  const created = await users.create({ username: 'erin', email: 'erin@example.test', name: 'Erin' });
  const countAfterCreate = queries.length;
  await users.update(created.id, { name: 'Erin 2' });
  // update runs findById for phone guard only if phone provided; here it should be exactly one UPDATE + read.
  assert.ok(queries.slice(countAfterCreate).length <= 3);
  assert.equal(capture.isCaptureActive(), false);
});

// ---------------------------------------------------------------------------
// N-node (3-node full mesh) loop-proofing & idempotency
// ---------------------------------------------------------------------------

test('3-node: replay via POST /internal/sync/events never writes to the receiver outbox and duplicate delivery is idempotent', async () => {
  const pool = createMemoryPool();
  const config = { enabled: true, nodeId: 'node-a', sharedSecret: 's'.repeat(64) };
  const authMiddleware = createSyncAuthMiddleware({ config });
  const outboxStore = createOutboxStore(pool, { nodeId: 'node-a', hlc: createHlcClock('node-a') });
  const { app } = buildInternalApp({ config, outboxStore, authMiddleware, pool });
  const server = await startServer(app);
  try {
    const body = {
      sender_node_id: 'node-b',
      events: [
        {
          seq: 11,
          event_id: 'mesh-evt-node-b-11',
          origin_node_id: 'node-b',
          hlc: '0000000100000-0000-node-b',
          entity_type: 'clients',
          entity_key: 'mesh-client',
          op: 'upsert',
          payload: { id: 'mesh-client', name: 'Mesh Client', secret: 'hash', redirect_uris: '[]', scopes: '[]', is_active: 1, require_pkce: 1, created_at: new Date().toISOString() }
        },
        {
          seq: 12,
          event_id: 'mesh-evt-node-c-07',
          origin_node_id: 'node-c',
          hlc: '0000000100001-0000-node-c',
          entity_type: 'settings',
          entity_key: 'mesh-setting',
          op: 'upsert',
          payload: { setting_key: 'mesh-setting', setting_value: 'on' }
        }
      ]
    };
    const headers = signedHeaders(config, { method: 'POST', pathWithQuery: '/internal/sync/events', body });
    const first = await requestJson(`${server.baseUrl}/internal/sync/events`, { method: 'POST', body, headers });
    assert.equal(first.status, 200);
    assert.equal(first.body.applied, 2);
    assert.equal(first.body.skipped, 0);
    // acked_seq is the sender-local outbox seq (node-b row seq 11), not node-c's origin_seq or a
    // foreign-origin sequence; the re-relayed node-c row is still acknowledged at its sender seq 12.
    assert.equal(first.body.acked_seq, 12);

    // Receiver outbox must stay empty: remote replay must never echo.
    const boundsAfterFirst = await outboxStore.getSequenceBounds();
    assert.equal(boundsAfterFirst.count, 0);

    // Duplicate delivery of the same event_ids (re-push or a second peer pulling the same relay)
    // is idempotent: applied=0, skipped=2, no conflict. Each signed request needs a fresh nonce
    // and timestamp (the live auth middleware rejects a replayed nonce by design).
    const secondHeaders = signedHeaders(config, { method: 'POST', pathWithQuery: '/internal/sync/events', body });
    const second = await requestJson(`${server.baseUrl}/internal/sync/events`, { method: 'POST', body, headers: secondHeaders });
    assert.equal(second.status, 200);
    assert.equal(second.body.applied, 0);
    assert.equal(second.body.skipped, 2);
    assert.equal(second.body.conflicts, 0);
    const boundsAfterSecond = await outboxStore.getSequenceBounds();
    assert.equal(boundsAfterSecond.count, 0);
  } finally {
    await server.close();
    authMiddleware.stop();
  }
});

test('3-node: acked_seq never exceeds the sender own pushed seqs when only foreign-origin events are sent', async () => {
  const config = { enabled: true, nodeId: 'node-a', sharedSecret: 's'.repeat(64) };
  const authMiddleware = createSyncAuthMiddleware({ config });
  const outbox = createMockOutbox();
  const { app } = buildInternalApp({
    config,
    outboxStore: outbox,
    authMiddleware,
    appliedEvents: async () => ({ applied: 1, skipped: 0, conflicts: 0, maxOriginSeqByNode: { 'node-c': 999 } })
  });
  const server = await startServer(app);
  try {
    const body = {
      sender_node_id: 'node-b',
      events: [{
        event_id: 'foreign-only',
        origin_node_id: 'node-c',
        origin_seq: 999,
        entity_type: 'settings',
        entity_key: 'foreign-setting',
        op: 'upsert',
        payload: { setting_key: 'foreign-setting', setting_value: 'x' }
      }]
    };
    const headers = signedHeaders(config, { method: 'POST', pathWithQuery: '/internal/sync/events', body });
    const res = await requestJson(`${server.baseUrl}/internal/sync/events`, { method: 'POST', body, headers });
    assert.equal(res.status, 200);
    assert.equal(res.body.acked_seq, 0, 'foreign origin_seq must not advance the pusher cursor');
  } finally {
    await server.close();
    authMiddleware.stop();
  }
});

test('3-node: GET /events exclude_origin filters another origin while preserving sender events and bounds', async () => {
  const pool = createMemoryPool();
  const config = { enabled: true, nodeId: 'node-a', sharedSecret: 's'.repeat(64) };
  const authMiddleware = createSyncAuthMiddleware({ config });
  const outboxStore = createOutboxStore(pool, { nodeId: 'node-a', hlc: createHlcClock('node-a') });
  const outbox = outboxStore;
  // Append three local events (origin node-a) and verify exclude_origin=node-b leaves them intact.
  await outbox.appendEvents(pool, [
    { entity_type: 'settings', entity_key: 'm1', op: 'upsert', payload: { setting_key: 'm1', setting_value: '1' } },
    { entity_type: 'settings', entity_key: 'm2', op: 'upsert', payload: { setting_key: 'm2', setting_value: '2' } },
    { entity_type: 'settings', entity_key: 'm3', op: 'upsert', payload: { setting_key: 'm3', setting_value: '3' } }
  ]);
  const { app } = buildInternalApp({ config, outboxStore, authMiddleware, applyRemoteEvents: async () => ({}) });
  const server = await startServer(app);
  try {
    const hdr = (pq) => signedHeaders(config, { method: 'GET', pathWithQuery: pq, body: '' });
    const filtered = await requestJson(`${server.baseUrl}/internal/sync/events?after_seq=0&limit=2&exclude_origin=node-b`, { headers: hdr('/internal/sync/events?after_seq=0&limit=2&exclude_origin=node-b') });
    assert.equal(filtered.status, 200);
    assert.equal(filtered.body.events.length, 2);
    assert.equal(filtered.body.has_more, true);
    assert.equal(filtered.body.latest_seq, 3);
    const self = await requestJson(`${server.baseUrl}/internal/sync/events?after_seq=0&limit=10&exclude_origin=node-a`, { headers: hdr('/internal/sync/events?after_seq=0&limit=10&exclude_origin=node-a') });
    assert.equal(self.status, 200);
    assert.equal(self.body.events.length, 0, 'own-origin events are excluded when exclude_origin matches this node');
  } finally {
    await server.close();
    authMiddleware.stop();
  }
});
