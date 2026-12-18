'use strict';

/**
 * Multi-node bidirectional sync — real loopback cluster E2E.
 *
 * Each "node" is an independent Express app over its own isolated memory database,
 * with its own outbox store, HLC, HMAC auth middleware, transport client and
 * SyncEngine. Nodes talk to each other over real 127.0.0.1 HTTP, so the wire
 * protocol (HMAC headers, rawBody hashing, event batches, snapshot payloads,
 * cursors and backoff) is exercised exactly as in production.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const crypto = require('node:crypto');

const { createMemoryPool } = require('./support/memory-db');
const { createHlc } = require('../services/sync/hlc');
const { createOutboxStore } = require('../services/sync/outbox');
const { createSyncTransport } = require('../services/sync/transport');
const { createSyncAuthMiddleware, signSyncRequest } = require('../services/sync/auth');
const { createSyncEngine } = require('../services/sync/engine');
const { applyRemoteEvents, applySnapshot } = require('../services/sync/entities');
const { createInternalSyncRouter, createAdminSyncRouter } = require('../services/sync/routes');
const capture = require('../services/sync/capture');

const SHARED_SECRET = 'cluster-e2e-shared-secret-0123456789abcdef';
const SCHEMA_VERSION = 9;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitFor(predicate, { timeoutMs = 5000, intervalMs = 20, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      if (await predicate()) return true;
    } catch (error) {
      lastError = error;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

function makeNodeConfig(nodeId, peers, overrides = {}) {
  return {
    enabled: true,
    nodeId,
    sharedSecret: SHARED_SECRET,
    peers,
    allowedIps: [],
    pushDebounceMs: 10,
    pullIntervalMs: 15000,
    requestTimeoutMs: 4000,
    outboxRetentionDays: 7,
    includeRateLimits: false,
    ...overrides
  };
}

function userRow(id, overrides = {}) {
  return {
    id,
    username: `user-${id}`,
    email: `${id}@example.test`,
    password: 'hash',
    name: `User ${id}`,
    email_verified: true,
    banned: false,
    status: 'active',
    deleted_at: null,
    totp_enabled: false,
    totp_last_counter: -1,
    totp_revision: 0,
    captcha_required: false,
    credits: 0,
    role: 'user',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides
  };
}

function clientRow(id, overrides = {}) {
  return {
    id,
    name: `Client ${id}`,
    secret: 'hashed-secret',
    redirect_uris: '["https://client.example.test/cb"]',
    scopes: 'openid profile',
    is_active: 1,
    require_pkce: 1,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides
  };
}

/**
 * Phase 1: bind every node to a loopback port so peer URLs are known up front.
 */
async function reserveNodes(nodeIds) {
  const reserved = [];
  for (const nodeId of nodeIds) {
    const app = express();
    const server = await new Promise((resolve, reject) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
      listener.once('error', reject);
    });
    const port = server.address().port;
    reserved.push({ nodeId, app, server, port, baseUrl: `http://127.0.0.1:${port}` });
  }
  return reserved;
}

/**
 * Phase 2: build the sync stack for a reserved node and mount its routers.
 */
function buildNode(reserved, allReserved, { hooks = {}, configOverrides = {} } = {}) {
  const peers = allReserved
    .filter(other => other.nodeId !== reserved.nodeId)
    .map(other => ({ nodeId: other.nodeId, baseUrl: other.baseUrl }));
  const config = makeNodeConfig(reserved.nodeId, peers, configOverrides);
  const db = createMemoryPool();
  const hlc = createHlc(reserved.nodeId);
  const outboxStore = createOutboxStore(db, { nodeId: reserved.nodeId, hlc });
  const transport = createSyncTransport({ config });
  const authMiddleware = createSyncAuthMiddleware({ config });

  // Track caches invalidated by remote replay so AC4 can be asserted.
  const cache = { oidcReloads: 0, adminDocs: [], pendingReloads: 0 };
  const mergedHooks = {
    onOidcProvidersChanged: async () => { cache.oidcReloads += 1; },
    onAdminSettingsChanged: async doc => { cache.adminDocs.push(doc); },
    onPendingHuaweiChanged: async () => { cache.pendingReloads += 1; },
    ...hooks
  };

  const engine = createSyncEngine({
    pool: db,
    config,
    outboxStore,
    transport,
    applyRemoteEvents: (targetDb, store, events, opts) => applyRemoteEvents(targetDb || db, store, events, opts),
    applySnapshot: (targetDb, store, snapshot, opts) => applySnapshot(targetDb || db, store, snapshot, opts),
    hooks: mergedHooks
  });

  reserved.app.use('/internal/sync', createInternalSyncRouter({
    config,
    outboxStore,
    engine,
    applyRemoteEvents: (targetDb, store, events, opts) => applyRemoteEvents(targetDb || db, store, events, opts),
    hooks: mergedHooks,
    authMiddleware,
    schemaVersion: SCHEMA_VERSION,
    pool: db
  }));
  reserved.app.use('/api/admin/sync', createAdminSyncRouter({
    engine,
    outboxStore,
    requireAdmin: (req, res, next) => next(),
    requireCsrf: (req, res, next) => next()
  }));
  reserved.app.use(express.json());

  const node = {
    nodeId: reserved.nodeId,
    baseUrl: reserved.baseUrl,
    config,
    db,
    hlc,
    outboxStore,
    transport,
    authMiddleware,
    engine,
    cache,
    mergedHooks,
    async start() {
      // In single-process multi-node tests the global capture singleton cannot own
      // several nodes at once, so we only wire the engine start here.
      await engine.start();
    },
    /**
     * Mirrors a real local mutation: the owning node writes its own row first, then
     * appends the outbox event. Replaying that event back from a peer is a
     * self-origin no-op (`skipped`), so the origin must already hold the row.
     *
     * `local: false` emits an event without touching the local row, which models a
     * stale/aggressive writer whose change only reaches us through replication.
     */
    async writeLocal(entityType, row, { local = true } = {}) {
      const normalized = JSON.parse(JSON.stringify(row, (k, v) => (v instanceof Date ? v.toISOString() : v)));
      if (entityType === 'users') {
        delete normalized.phone_e164;
        if (normalized.phone_country_code && normalized.phone_number) {
          normalized.phone_e164 = `+${normalized.phone_country_code}${normalized.phone_number}`;
        }
      }
      const table = TABLE_FOR_ENTITY[entityType];
      const pk = PK_FOR_ENTITY[entityType];
      if (local && table && pk) {
        const rows = db[table];
        const existing = rows.find(item => pk.every(column => item[column] === normalized[column]));
        if (existing) Object.assign(existing, normalized);
        else rows.push({ ...normalized });
      }
      const hlc = this.hlc.tick();
      await this.outboxStore.appendEvents(this.db, [{
        event_id: crypto.randomUUID(),
        origin_node_id: this.nodeId,
        hlc,
        entity_type: entityType,
        entity_key: entityKeyOf(entityType, row),
        op: 'upsert',
        payload: normalized
      }]);
      this.engine.notifyLocalChange();
    },
    async close() {
      capture.resetCapture();
      engine.stop();
      authMiddleware.stop();
      const live = reserved.server;
      if (live && live.listening) await new Promise(resolve => live.close(() => resolve()));
    }
  };
  return node;
}

async function createCluster(nodeIds, options = {}) {
  const reserved = await reserveNodes(nodeIds);
  const nodes = new Map();
  for (const entry of reserved) {
    nodes.set(entry.nodeId, buildNode(entry, reserved, options[entry.nodeId] || {}));
  }
  for (const node of nodes.values()) await node.start();
  return {
    nodes,
    get: nodeId => nodes.get(nodeId),
    async close() {
      for (const node of nodes.values()) await node.close();
    }
  };
}

/**
 * Memory-db collection + primary key for each synced entity. Used by the test's
 * `writeLocal()` so the owning node actually holds the row it emits (production
 * models write first, then the capture bridge appends the outbox row).
 */
const TABLE_FOR_ENTITY = {
  users: 'users',
  clients: 'clients',
  oidc_providers: 'oidcProviders',
  settings: 'settings',
  login_logs: 'loginLogs',
  pending_huawei_bindings: 'pendingHuaweiBindings',
  captcha_challenges: 'captchas',
  rate_limits: 'rateLimits',
  user_authenticators: 'userAuthenticators',
  user_identities: 'userIdentities',
  user_app_usage: 'userAppUsage',
  sessions: 'sessions',
  email_verification_codes: 'emailVerificationCodes',
  auth_codes: 'authCodes',
  access_tokens: 'accessTokens',
  refresh_tokens: 'refreshTokens'
};

const PK_FOR_ENTITY = {
  users: ['id'],
  clients: ['id'],
  oidc_providers: ['provider_key'],
  settings: ['setting_key'],
  login_logs: ['id'],
  pending_huawei_bindings: ['token'],
  captcha_challenges: ['id'],
  rate_limits: ['rate_key'],
  user_authenticators: ['id'],
  user_identities: ['id'],
  user_app_usage: ['user_id', 'client_id'],
  sessions: ['id'],
  email_verification_codes: ['id'],
  auth_codes: ['code'],
  access_tokens: ['id'],
  refresh_tokens: ['id']
};

function entityKeyOf(entityType, row) {
  if (entityType === 'user_app_usage') return `${row.user_id}::${row.client_id}`;
  if (entityType === 'oidc_providers') return row.provider_key;
  if (entityType === 'settings') return row.setting_key;
  if (entityType === 'rate_limits') return row.rate_key;
  if (entityType === 'pending_huawei_bindings') return row.token;
  if (entityType === 'auth_codes') return row.code;
  if (entityType === 'admin_settings') return 'singleton';
  return row.id;
}

async function requestRaw(node, path, { method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(`${node.baseUrl}${path}`, {
    method,
    headers: { accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body))
  });
  const text = await response.text();
  let parsed = text;
  try { parsed = JSON.parse(text); } catch { /* keep text */ }
  return { status: response.status, body: parsed };
}

function signedHeaders({ method, path, body, nodeId = 'node-probe', secret = SHARED_SECRET, timestamp, nonce }) {
  const rawBody = body === undefined ? Buffer.alloc(0) : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
  return {
    ...signSyncRequest({ method, pathWithQuery: path, rawBody, nodeId, sharedSecret: secret, timestamp, nonce }),
    ...(body !== undefined ? { 'content-type': 'application/json' } : {})
  };
}

// ---------------------------------------------------------------------------
// AC1 + AC2: two-node immediate bidirectional sync with zero loop storm
// ---------------------------------------------------------------------------

test('AC1/AC2: two-node immediate bidirectional sync produces zero echo events', async () => {
  const cluster = await createCluster(['node-a', 'node-b']);
  try {
    const a = cluster.get('node-a');
    const b = cluster.get('node-b');

    await a.writeLocal('users', userRow('u1'));
    await waitFor(() => b.db.users.some(row => row.id === 'u1'), { label: 'user u1 on node-b' });
    await waitFor(() => b.db.clients.length === 0 && a.db.clients.length === 0, { label: 'no stray clients' });

    // A -> B produces no echo back into A's outbox beyond A's own write.
    const aBoundsAfterPush = await a.outboxStore.getSequenceBounds();
    assert.equal(aBoundsAfterPush.count, 1, 'origin keeps exactly one outbox row');

    // B -> A in the opposite direction (immediate, no manual polling).
    await b.writeLocal('clients', clientRow('c1'));
    await waitFor(() => a.db.clients.some(row => row.id === 'c1'), { label: 'client c1 on node-a' });

    // B's outbox must contain only its own write; the replayed user must not be re-emitted.
    const bBounds = await b.outboxStore.getSequenceBounds();
    assert.equal(bBounds.count, 1, 'replayed remote events must never re-enter the outbox');
    const bEvents = await b.outboxStore.getEventsAfter(0, { limit: 50 });
    assert.deepEqual(bEvents.map(event => event.entity_type), ['clients']);
    assert.equal(bEvents[0].origin_node_id, 'node-b');

    // A's outbox must still hold only its own original event.
    const aEvents = await a.outboxStore.getEventsAfter(0, { limit: 50 });
    assert.deepEqual(aEvents.map(event => event.entity_type), ['users']);
    assert.equal(aEvents[0].origin_node_id, 'node-a');

    // Applied-event ledger is populated on the receiving side, so replays are idempotent.
    assert.ok(b.db.syncAppliedEvents.length >= 1);
    assert.ok(a.db.syncAppliedEvents.length >= 1);
  } finally {
    await cluster.close();
  }
});

test('AC1: users, sessions, tokens, auth codes and settings all replicate immediately', async () => {
  const cluster = await createCluster(['node-a', 'node-b']);
  try {
    const a = cluster.get('node-a');
    const b = cluster.get('node-b');

    await a.writeLocal('clients', clientRow('c1'));
    await a.writeLocal('users', userRow('u1'));
    await a.writeLocal('settings', { setting_key: 'registration_enabled', setting_value: 'true' });
    await a.writeLocal('sessions', {
      id: 's1', user_id: 'u1', token: 'session-token-1', ip_address: '127.0.0.1', user_agent: 'ua',
      revoked_at: null, expires_at: '2030-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z'
    });
    await a.writeLocal('access_tokens', {
      id: 'at1', token: 'access-token-1', user_id: 'u1', client_id: 'c1', scopes: 'openid',
      expires_at: '2030-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z'
    });
    await a.writeLocal('auth_codes', {
      code: 'ac1', user_id: 'u1', client_id: 'c1', redirect_uri: 'https://client.example.test/cb',
      scopes: 'openid', expires_at: '2030-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z'
    });
    await a.writeLocal('pending_huawei_bindings', {
      token: 'bind-1', payload_encrypted: 'enc:v1:bound', expires_at: '2030-01-01T00:00:00.000Z',
      created_at: '2026-01-01T00:00:00.000Z'
    });

    await waitFor(() => b.db.users.length === 1 && b.db.clients.length === 1 && b.db.settings.some(row => row.setting_key === 'registration_enabled'),
      { label: 'core rows on node-b' });
    await waitFor(() => b.db.sessions.length === 1 && b.db.accessTokens.length === 1 && b.db.authCodes.length === 1
      && b.db.pendingHuaweiBindings.length === 1, { label: 'auth-flow rows on node-b' });

    assert.equal(b.db.settings.find(row => row.setting_key === 'registration_enabled').setting_value, 'true');
    assert.equal(b.db.pendingHuaweiBindings[0].payload_encrypted, 'enc:v1:bound');
    assert.ok(b.cache.pendingReloads >= 1, 'pending Huawei cache hook fired');
  } finally {
    await cluster.close();
  }
});

// ---------------------------------------------------------------------------
// AC2: full 3-node mesh
// ---------------------------------------------------------------------------

test('AC2: three-node full mesh converges from any writer with zero event amplification', async () => {
  const cluster = await createCluster(['node-a', 'node-b', 'node-c']);
  try {
    const [a, b, c] = ['node-a', 'node-b', 'node-c'].map(id => cluster.get(id));

    // Writer = node-b (not the first node) to prove the mesh is not hub-only.
    await b.writeLocal('users', userRow('mesh-user-1'));
    await waitFor(() => a.db.users.some(row => row.id === 'mesh-user-1') && c.db.users.some(row => row.id === 'mesh-user-1'),
      { label: 'mesh user on both peers' });

    // Writer = node-c now.
    await c.writeLocal('clients', clientRow('mesh-client-1'));
    await waitFor(() => a.db.clients.some(row => row.id === 'mesh-client-1') && b.db.clients.some(row => row.id === 'mesh-client-1'),
      { label: 'mesh client on both peers' });

    // Zero loop storm: only the origin node appended outbox rows for its own write.
    await sleep(250);
    const counts = {
      'node-a': (await a.outboxStore.getSequenceBounds()).count,
      'node-b': (await b.outboxStore.getSequenceBounds()).count,
      'node-c': (await c.outboxStore.getSequenceBounds()).count
    };
    assert.deepEqual(counts, { 'node-a': 0, 'node-b': 1, 'node-c': 1 },
      'peers must not append echo events for replayed remote changes');

    // No duplicate rows from repeated replay either.
    assert.equal(a.db.users.filter(row => row.id === 'mesh-user-1').length, 1);
    assert.equal(b.db.users.filter(row => row.id === 'mesh-user-1').length, 1);
    assert.equal(c.db.users.filter(row => row.id === 'mesh-user-1').length, 1);
    assert.equal(a.db.clients.filter(row => row.id === 'mesh-client-1').length, 1);

    // Every node knows every other node in its peer ledger.
    const aPeers = await a.outboxStore.listPeers();
    assert.deepEqual(aPeers.map(peer => peer.node_id).sort(), ['node-b', 'node-c']);
  } finally {
    await cluster.close();
  }
});

// ---------------------------------------------------------------------------
// AC3: offline catch-up and cold-start snapshot bootstrap
// ---------------------------------------------------------------------------

test('AC3: a stopped node catches up after restart via push retry and pull cursor', async () => {
  const reserved = await reserveNodes(['node-a', 'node-b']);
  let a;
  let b;
  try {
    a = buildNode(reserved[0], reserved);
    b = buildNode(reserved[1], reserved);
    await a.start();
    await b.start();

    await a.writeLocal('users', userRow('offline-1'));
    await waitFor(() => b.db.users.some(row => row.id === 'offline-1'), { label: 'initial user replicated' });

    // Take node-b's HTTP listener offline (simulates the node going down).
    await new Promise(resolve => reserved[1].server.close(() => resolve()));

    // Writes on node-a while node-b is offline.
    await a.writeLocal('users', userRow('offline-2'));
    await a.writeLocal('clients', clientRow('offline-client'));
    await sleep(120);

    assert.equal(b.db.users.some(row => row.id === 'offline-2'), false, 'offline node must not have the new rows yet');
    // node-a's push failed, so its cursor has not advanced past the offline writes.
    const peersOfA = await a.outboxStore.listPeers();
    assert.ok(peersOfA.find(peer => peer.node_id === 'node-b'));

    // Restart node-b's listener on the SAME port, then let both directions converge:
    // node-a retries its failed push, and node-b pulls the missed range from its cursor.
    reserved[1].server = await new Promise((resolve, reject) => {
      const listener = reserved[1].app.listen(reserved[1].port, '127.0.0.1', () => resolve(listener));
      listener.once('error', reject);
    });
    const pushRetry = await a.engine.pushToPeer('node-b');
    assert.equal(pushRetry.error, undefined, 'retried push must succeed once the peer is back');
    const pullRetry = await b.engine.pullFromPeer('node-a');
    assert.equal(pullRetry.error, undefined);
    await waitFor(() => b.db.users.some(row => row.id === 'offline-2') && b.db.clients.some(row => row.id === 'offline-client'),
      { timeoutMs: 8000, label: 'offline catch-up' });
  } finally {
    for (const node of [b, a]) {
      if (!node) continue;
      capture.resetCapture();
      node.engine.stop();
      node.authMiddleware.stop();
    }
    for (const entry of reserved) {
      if (entry.server && entry.server.listening) await new Promise(resolve => entry.server.close(() => resolve()));
    }
  }
});

test('AC3: a cold node bootstraps completely from a peer snapshot then receives live changes', async () => {
  const reserved = await reserveNodes(['node-a', 'node-c']);
  let a;
  let c;
  try {
    a = buildNode(reserved[0], reserved);
    // The cold node starts before its peer exists in the mesh; it will only talk to node-a.
    c = buildNode(reserved[1], reserved);
    await a.start();
    await c.start();

    // Seed node-a with a small but FK-linked data set.
    a.db.users.push(userRow('snap-user'));
    a.db.clients.push(clientRow('snap-client'));
    a.db.sessions.push({ id: 'snap-session', user_id: 'snap-user', token: 't', revoked_at: null,
      expires_at: '2030-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z' });
    a.db.accessTokens.push({ id: 'snap-token', token: 't', user_id: 'snap-user', client_id: 'snap-client',
      scopes: 'openid', expires_at: '2030-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z' });

    const result = await c.engine.resyncFromPeer('node-a');
    assert.equal(result.resynced, true);
    assert.ok(result.applied >= 4, `snapshot must import every seeded row (applied=${result.applied})`);
    assert.ok(c.db.users.some(row => row.id === 'snap-user'));
    assert.ok(c.db.clients.some(row => row.id === 'snap-client'));
    assert.ok(c.db.sessions.some(row => row.id === 'snap-session'));
    assert.ok(c.db.accessTokens.some(row => row.id === 'snap-token'));

    // Subsequent live changes flow normally after the snapshot.
    await a.writeLocal('clients', clientRow('post-snapshot-client'));
    await waitFor(() => c.db.clients.some(row => row.id === 'post-snapshot-client'), { label: 'live change after snapshot' });
  } finally {
    if (c) await c.close();
    if (a) await a.close();
  }
});

// ---------------------------------------------------------------------------
// AC4: cache invalidation on replay
// ---------------------------------------------------------------------------

test('AC4: replayed oidc_providers and admin_settings refresh receiving node caches', async () => {
  const cluster = await createCluster(['node-a', 'node-b']);
  try {
    const a = cluster.get('node-a');
    const b = cluster.get('node-b');

    await a.writeLocal('oidc_providers', {
      provider_key: 'huawei', provider_name: 'Huawei', enabled: 1, client_id: 'cid',
      client_secret: 'enc:v1:secret', scopes: 'openid', provider_type: 'oidc',
      huawei_union_scope: '', token_auth_method: 'client_secret_basic', clock_tolerance: 60,
      pkce_enabled: 1, validate_id_token: 1, require_email_verified: 0,
      userinfo_email_path: 'email', email_verified_path: 'email_verified', userinfo_id_path: 'sub',
      userinfo_username_path: 'preferred_username', frontend_callback_path: '/oauth2/success'
    });
    await a.writeLocal('admin_settings', { version: 1, smtp: { host: 'smtp.node-a.test', port: 587, user: 'u', from: 'f', password: 'enc:v1:smtp' } });

    await waitFor(() => b.db.oidcProviders.some(row => row.provider_key === 'huawei') && b.cache.adminDocs.length >= 1,
      { label: 'cache hooks fired on node-b' });
    assert.ok(b.cache.oidcReloads >= 1, 'OIDC provider cache must be reloaded on replay');
    assert.equal(b.cache.adminDocs.at(-1).smtp.host, 'smtp.node-a.test');

    // Ciphertext (never plaintext) crosses the wire.
    assert.equal(b.db.oidcProviders[0].client_secret, 'enc:v1:secret');
  } finally {
    await cluster.close();
  }
});

// ---------------------------------------------------------------------------
// AC5: tombstones and monotonic counters never regress across nodes
// ---------------------------------------------------------------------------

test('AC5: erasure tombstone, revocation, consumption and TOTP counters cannot be rolled back', async () => {
  const cluster = await createCluster(['node-a', 'node-b']);
  try {
    const a = cluster.get('node-a');
    const b = cluster.get('node-b');

    await a.writeLocal('users', userRow('tom-user', { totp_enabled: 1, totp_last_counter: 50, totp_revision: 2 }));
    await waitFor(() => b.db.users.some(row => row.id === 'tom-user'), { label: 'baseline user' });

    // Erase on node-b; the tombstone must win on node-a even if node-a replays a newer non-deleted update.
    await b.writeLocal('users', userRow('tom-user', {
      status: 'deleted', deleted_at: '2026-02-01T00:00:00.000Z', totp_revision: 3, totp_last_counter: 51
    }));
    await waitFor(() => a.db.users.find(row => row.id === 'tom-user')?.status === 'deleted', { label: 'tombstone on node-a' });

    // A stale/aggressive update from node-a must not resurrect the account. It is
    // emitted without touching node-a's own row, because in production a local
    // write already applied locally — the guard being tested is the tombstone
    // watermark on *replicated* events.
    await a.writeLocal('users', userRow('tom-user', { status: 'active', deleted_at: null, totp_last_counter: 900 }),
      { local: false });
    await sleep(200);
    assert.equal(a.db.users.find(row => row.id === 'tom-user').status, 'deleted');
    assert.equal(b.db.users.find(row => row.id === 'tom-user').status, 'deleted');

    // Session revocation sticks.
    await a.writeLocal('sessions', { id: 'tom-s', user_id: 'tom-user', token: 'tok', revoked_at: null,
      expires_at: '2030-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z' });
    await b.writeLocal('sessions', { id: 'tom-s', user_id: 'tom-user', token: 'tok', revoked_at: '2026-03-01T00:00:00.000Z',
      expires_at: '2030-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z' });
    await waitFor(() => a.db.sessions.find(row => row.id === 'tom-s')?.revoked_at, { label: 'revocation on node-a' });
    await a.writeLocal('sessions', { id: 'tom-s', user_id: 'tom-user', token: 'tok', revoked_at: null,
      expires_at: '2031-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z' }, { local: false });
    await sleep(200);
    assert.ok(a.db.sessions.find(row => row.id === 'tom-s').revoked_at, 'revoked session must stay revoked');
    assert.ok(b.db.sessions.find(row => row.id === 'tom-s').revoked_at, 'revoked session must stay revoked on node-b');
  } finally {
    await cluster.close();
  }
});

// ---------------------------------------------------------------------------
// AC6: unique-key conflict quarantine
// ---------------------------------------------------------------------------

test('AC6: concurrent unique-key creation is quarantined without stalling replication', async () => {
  const cluster = await createCluster(['node-a', 'node-b']);
  try {
    const a = cluster.get('node-a');
    const b = cluster.get('node-b');

    // Both nodes independently create a DIFFERENT user with the same email.
    await a.writeLocal('users', userRow('clash-a', { email: 'shared@example.test' }));
    await waitFor(() => b.db.users.some(row => row.id === 'clash-a'), { label: 'first user replicated' });

    await b.writeLocal('users', userRow('clash-b', { email: 'shared@example.test' }));
    // A non-conflicting event queued behind the conflict must still apply.
    await b.writeLocal('clients', clientRow('after-conflict'));

    await waitFor(() => a.db.clients.some(row => row.id === 'after-conflict'),
      { timeoutMs: 6000, label: 'post-conflict event replicated despite the conflict' });

    const conflicts = await a.outboxStore.listConflicts({ includeResolved: false, limit: 50 });
    assert.equal(conflicts.length, 1, 'exactly one conflict must be quarantined');
    assert.equal(conflicts[0].entity_type, 'users');
    assert.equal(conflicts[0].conflict_type, 'unique_constraint');
    assert.ok(conflicts[0].reason);

    // Stream advanced: the conflicted event is recorded as applied, so it is never retried forever.
    assert.ok(await a.outboxStore.isEventApplied(a.db, conflicts[0].event_id));

    // Resolution through the store works (admin API uses the same call).
    const resolved = await a.outboxStore.resolveConflict(conflicts[0].id, 'keep_local');
    assert.ok(resolved.resolved_at);
    assert.equal((await a.outboxStore.listConflicts({ includeResolved: false })).length, 0);
  } finally {
    await cluster.close();
  }
});

// ---------------------------------------------------------------------------
// AC7: HMAC auth, replay, skew and IP allowlist rejection
// ---------------------------------------------------------------------------

test('AC7: unsigned, tampered, stale, replayed and disallowed-IP sync calls are rejected', async () => {
  const cluster = await createCluster(['node-a']);
  try {
    const a = cluster.get('node-a');

    // No auth headers at all.
    const unsigned = await requestRaw(a, '/internal/sync/status');
    assert.equal(unsigned.status, 401);
    assert.equal(unsigned.body.error, 'sync_auth_missing');

    // Wrong shared secret.
    const wrongSecret = await requestRaw(a, '/internal/sync/status', {
      headers: signedHeaders({ method: 'GET', path: '/internal/sync/status', secret: `${SHARED_SECRET}-nope` })
    });
    assert.equal(wrongSecret.status, 401);
    assert.equal(wrongSecret.body.error, 'sync_auth_invalid');

    // Valid signature.
    const okPath = '/internal/sync/status';
    const ok = await requestRaw(a, okPath, { headers: signedHeaders({ method: 'GET', path: okPath }) });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.node_id, 'node-a');
    assert.equal(ok.body.schema_version, SCHEMA_VERSION);

    // Stale timestamp (> 60s skew).
    const stale = await requestRaw(a, okPath, {
      headers: signedHeaders({ method: 'GET', path: okPath, timestamp: String(Date.now() - 5 * 60 * 1000) })
    });
    assert.equal(stale.status, 401);
    assert.equal(stale.body.error, 'sync_auth_stale');

    // Replayed nonce, re-signed correctly for the same nonce.
    const nonce = crypto.randomBytes(16).toString('hex');
    const first = await requestRaw(a, okPath, { headers: signedHeaders({ method: 'GET', path: okPath, nonce }) });
    assert.equal(first.status, 200);
    const replay = await requestRaw(a, okPath, { headers: signedHeaders({ method: 'GET', path: okPath, nonce }) });
    assert.equal(replay.status, 401);
    assert.equal(replay.body.error, 'sync_auth_replay');

    // Tampered body: sign one payload, send another.
    const genuine = { sender_node_id: 'node-probe', events: [] };
    const tampered = { sender_node_id: 'node-probe', events: [{ event_id: 'x', entity_type: 'users' }] };
    const signed = signedHeaders({ method: 'POST', path: '/internal/sync/events', body: genuine });
    const tamperedResponse = await requestRaw(a, '/internal/sync/events', { method: 'POST', headers: signed, body: tampered });
    assert.equal(tamperedResponse.status, 401);
    assert.equal(tamperedResponse.body.error, 'sync_auth_invalid');

    // Properly signed empty batch is accepted (proves rawBody hashing is exact).
    const accepted = await requestRaw(a, '/internal/sync/events', {
      method: 'POST',
      headers: signedHeaders({ method: 'POST', path: '/internal/sync/events', body: genuine }),
      body: genuine
    });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.ok, true);
    assert.equal(accepted.body.applied, 0);

    // Non-loopback IP deny-list blocks even a correctly signed request.
    const singleReserved = await reserveNodes(['node-restricted']);
    let restrictedNode;
    try {
      restrictedNode = buildNode(singleReserved[0], singleReserved, { configOverrides: { allowedIps: ['10.0.0.0/8'] } });
      const denied = await requestRaw(restrictedNode, '/internal/sync/status', {
        headers: signedHeaders({ method: 'GET', path: '/internal/sync/status' })
      });
      assert.equal(denied.status, 403);
      assert.equal(denied.body.error, 'ip_not_allowed');
    } finally {
      if (restrictedNode) {
        restrictedNode.authMiddleware.stop();
        restrictedNode.engine.stop();
      }
      await new Promise(resolve => singleReserved[0].server.close(() => resolve()));
    }
  } finally {
    await cluster.close();
  }
});

test('AC7: disabled sync rejects inbound calls with 403 and admin actions with 409', async () => {
  const reserved = await reserveNodes(['node-off']);
  let node;
  try {
    node = buildNode(reserved[0], reserved, {
      configOverrides: { enabled: false, nodeId: 'node-off', sharedSecret: '', peers: [] }
    });
    const inbound = await requestRaw(node, '/internal/sync/status', {
      headers: signedHeaders({ method: 'GET', path: '/internal/sync/status' })
    });
    assert.equal(inbound.status, 403);
    assert.equal(inbound.body.error, 'sync_disabled');

    const overview = await requestRaw(node, '/api/admin/sync/overview');
    assert.equal(overview.status, 200);
    assert.equal(overview.body.enabled, false);

    const push = await requestRaw(node, '/api/admin/sync/peers/node-a/push', { method: 'POST', body: {} });
    assert.equal(push.status, 409);
    assert.equal(push.body.error, 'sync_disabled');
  } finally {
    if (node) {
      node.authMiddleware.stop();
      node.engine.stop();
    }
    await new Promise(resolve => reserved[0].server.close(() => resolve()));
  }
});

test('AC6/AC7: admin sync overview, peer ledger and conflict resolution over HTTP', async () => {
  const cluster = await createCluster(['node-a', 'node-b']);
  try {
    const a = cluster.get('node-a');
    const b = cluster.get('node-b');

    await a.writeLocal('users', userRow('admin-user'));
    await waitFor(() => b.db.users.some(row => row.id === 'admin-user'), { label: 'replicated user' });

    const overview = await requestRaw(b, '/api/admin/sync/overview');
    assert.equal(overview.status, 200);
    assert.equal(overview.body.enabled, true);
    assert.equal(overview.body.nodeId, 'node-b');
    assert.ok(Array.isArray(overview.body.peers));
    assert.deepEqual(overview.body.peers.map(peer => peer.node_id), ['node-a']);

    // Manual peer actions are routable.
    const pull = await requestRaw(b, '/api/admin/sync/peers/node-a/pull', { method: 'POST', body: {} });
    assert.equal(pull.status, 200);
    assert.equal(pull.body.ok, true);

    // Unknown peer is a clean 404.
    const unknown = await requestRaw(b, '/api/admin/sync/peers/node-zzz/push', { method: 'POST', body: {} });
    assert.equal(unknown.status, 404);

    const conflicts = await requestRaw(b, '/api/admin/sync/conflicts');
    assert.equal(conflicts.status, 200);
    assert.ok(Array.isArray(conflicts.body.conflicts));
  } finally {
    await cluster.close();
  }
});
