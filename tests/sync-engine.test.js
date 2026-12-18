'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const express = require('express');

const { readSyncConfig } = require('../services/sync/config');
const { signSyncRequest, createSyncAuthMiddleware, ipAllowed, normalizeIp } = require('../services/sync/auth');
const { createSyncTransport } = require('../services/sync/transport');
const { createSyncEngine, BATCH_SIZE } = require('../services/sync/engine');
const { readRuntimeConfig } = require('../config/runtime');

const JWT_SECRET = crypto.randomBytes(48).toString('base64url');
const SYNC_SECRET = 'sync-' + crypto.randomBytes(40).toString('base64url');
const NODE_ID = 'node-a';

function baseEnv(overrides = {}) {
  return {
    NODE_ENV: 'production',
    JWT_SECRET,
    SYNC_ENABLED: 'true',
    SYNC_NODE_ID: NODE_ID,
    SYNC_SHARED_SECRET: SYNC_SECRET,
    SYNC_PEERS: 'node-b=https://sso-b.example.test',
    ...overrides
  };
}

function enabledConfig(overrides = {}) {
  return readSyncConfig(baseEnv(overrides), { production: false, jwtSecret: JWT_SECRET });
}

function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function waitFor(predicate, { timeoutMs = 3000, intervalMs = 10 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) return;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await delay(intervalMs);
  }
}

// ---------------------------------------------------------------------------
// 1. readSyncConfig
// ---------------------------------------------------------------------------

test('readSyncConfig stays fully disabled and requires no SYNC_* variables when SYNC_ENABLED is absent or false', () => {
  for (const env of [{}, { NODE_ENV: 'production', JWT_SECRET }, { SYNC_ENABLED: 'false' }, { SYNC_ENABLED: 'FALSE' }, { SYNC_ENABLED: '', SYNC_NODE_ID: '' }]) {
    const config = readSyncConfig(env, { production: true, jwtSecret: JWT_SECRET });
    assert.equal(config.enabled, false);
    assert.equal(config.nodeId, '');
    assert.equal(config.sharedSecret, '');
    assert.deepEqual(config.peers, []);
    assert.deepEqual(config.allowedIps, []);
    assert.equal(config.pushDebounceMs, 25);
    assert.equal(config.pullIntervalMs, 15000);
    assert.equal(config.requestTimeoutMs, 5000);
    assert.equal(config.outboxRetentionDays, 7);
    assert.equal(config.includeRateLimits, false);
  }
  // A non-boolean SYNC_ENABLED fails closed.
  assert.throws(() => readSyncConfig({ SYNC_ENABLED: 'yes' }, { production: false, jwtSecret: JWT_SECRET }), /SYNC_ENABLED must be true or false/);
});

test('readSyncConfig parses a valid enabled configuration and strips trailing slashes from peer URLs', () => {
  const config = readSyncConfig(baseEnv({
    SYNC_PEERS: ' node-b=https://sso-b.example.test/ , node-c=http://127.0.0.1:4100/ ',
    SYNC_ALLOWED_IPS: '10.0.0.0/8, ::1,192.168.1.5',
    SYNC_PUSH_DEBOUNCE_MS: '50',
    SYNC_PULL_INTERVAL_MS: '30000',
    SYNC_REQUEST_TIMEOUT_MS: '2500',
    SYNC_OUTBOX_RETENTION_DAYS: '14',
    SYNC_INCLUDE_RATE_LIMITS: 'true'
  }), { production: true, jwtSecret: JWT_SECRET });
  assert.equal(config.enabled, true);
  assert.equal(config.nodeId, NODE_ID);
  assert.equal(config.sharedSecret, SYNC_SECRET);
  assert.deepEqual(config.peers, [
    { nodeId: 'node-b', baseUrl: 'https://sso-b.example.test' },
    { nodeId: 'node-c', baseUrl: 'http://127.0.0.1:4100' }
  ]);
  assert.deepEqual(config.allowedIps, ['10.0.0.0/8', '::1', '192.168.1.5']);
  assert.equal(config.pushDebounceMs, 50);
  assert.equal(config.pullIntervalMs, 30000);
  assert.equal(config.requestTimeoutMs, 2500);
  assert.equal(config.outboxRetentionDays, 14);
  assert.equal(config.includeRateLimits, true);
});

test('readSyncConfig rejects weak, placeholder or JWT-equal shared secrets without leaking their values', () => {
  const cases = [
    { SYNC_SHARED_SECRET: '' },
    { SYNC_SHARED_SECRET: 'short-secret' },
    { SYNC_SHARED_SECRET: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
    { SYNC_SHARED_SECRET: 'your-sync-shared-secret-change-in-production-123456' },
    { SYNC_SHARED_SECRET: JWT_SECRET }
  ];
  for (const overrides of cases) {
    const env = baseEnv(overrides);
    try {
      readSyncConfig(env, { production: false, jwtSecret: JWT_SECRET });
      assert.fail(`Expected rejection for ${JSON.stringify(overrides)}`);
    } catch (error) {
      assert.match(error.message, /SYNC_SHARED_SECRET/);
      if (overrides.SYNC_SHARED_SECRET) assert.ok(!error.message.includes(overrides.SYNC_SHARED_SECRET));
      assert.ok(!error.message.includes(JWT_SECRET));
    }
  }
});

test('readSyncConfig rejects invalid node ids and malformed peer lists', () => {
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_NODE_ID: '' }), { production: false, jwtSecret: JWT_SECRET }), /SYNC_NODE_ID is required/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_NODE_ID: 'bad node id!' }), { production: false, jwtSecret: JWT_SECRET }), /SYNC_NODE_ID must be/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_NODE_ID: 'x'.repeat(65) }), { production: false, jwtSecret: JWT_SECRET }), /SYNC_NODE_ID must be/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_PEERS: 'node-b' }), { production: false, jwtSecret: JWT_SECRET }), /nodeId=https:\/\/host:port/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_PEERS: `${NODE_ID}=https://self.example.test` }), { production: false, jwtSecret: JWT_SECRET }), /own SYNC_NODE_ID/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_PEERS: 'node-b=https://a.example.test,node-b=https://b.example.test' }), { production: false, jwtSecret: JWT_SECRET }), /duplicate peer/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_PEERS: 'node-b=ftp://a.example.test' }), { production: false, jwtSecret: JWT_SECRET }), /origin URL/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_PEERS: 'node-b=https://user:pass@a.example.test' }), { production: false, jwtSecret: JWT_SECRET }), /without credentials/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_PEERS: 'node-b=https://a.example.test/path' }), { production: false, jwtSecret: JWT_SECRET }), /without credentials, path/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_PEERS: 'node-b=https://a.example.test?x=1' }), { production: false, jwtSecret: JWT_SECRET }), /without credentials, path/);
});

test('readSyncConfig requires https for non-loopback peers in production but allows loopback http', () => {
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_PEERS: 'node-b=http://sso-b.example.test' }), { production: true, jwtSecret: JWT_SECRET }), /must use https/);
  const loopback = readSyncConfig(baseEnv({ SYNC_PEERS: 'node-b=http://127.0.0.1:4100,node-c=http://localhost:4200,node-d=http://[::1]:4300' }), { production: true, jwtSecret: JWT_SECRET });
  assert.equal(loopback.peers.length, 3);
  // Development tolerates plain http anywhere.
  const dev = readSyncConfig(baseEnv({ SYNC_PEERS: 'node-b=http://sso-b.example.test' }), { production: false, jwtSecret: JWT_SECRET });
  assert.equal(dev.peers[0].baseUrl, 'http://sso-b.example.test');
});

test('SYNC_ALLOW_PRIVATE_HTTP defaults to false and preserves the strict production https rule', () => {
  const defaultConfig = readSyncConfig(baseEnv({ SYNC_PEERS: 'node-b=https://sso-b.example.test' }), { production: true, jwtSecret: JWT_SECRET });
  assert.equal(defaultConfig.allowPrivateHttp, false);
  assert.equal(readSyncConfig({}, { production: false, jwtSecret: JWT_SECRET }).allowPrivateHttp, false);
  // Even private-range IP literals are rejected over http:// when the flag is off.
  for (const peer of ['node-b=http://10.8.0.2:4100', 'node-b=http://192.168.1.10:4100', 'node-b=http://100.64.0.5:4100', 'node-b=http://[fc00::10]:4100']) {
    assert.throws(() => readSyncConfig(baseEnv({ SYNC_PEERS: peer }), { production: true, jwtSecret: JWT_SECRET }), /must use https/, peer);
  }
  // Invalid values fail closed.
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_ALLOW_PRIVATE_HTTP: 'yes' }), { production: true, jwtSecret: JWT_SECRET }), /SYNC_ALLOW_PRIVATE_HTTP must be true or false/);
});

test('SYNC_ALLOW_PRIVATE_HTTP=true permits http:// only for private IPv4/IPv6 literals in production', () => {
  const privatePeers = [
    'a=http://10.0.0.1:4100',
    'b=http://10.255.255.254:4100',
    'c=http://172.16.0.1:4100',
    'd=http://172.31.255.254:4100',
    'e=http://192.168.0.1:4100',
    'f=http://192.168.255.254:4100',
    'g=http://100.64.0.1:4100',
    'h=http://100.127.255.254:4100',
    'i=http://[fc00::1]:4100',
    'j=http://[fd12:3456:789a::1]:4100',
    'k=http://[fe80::1]:4100'
  ].join(',');
  const config = readSyncConfig(baseEnv({ SYNC_ALLOW_PRIVATE_HTTP: 'true', SYNC_PEERS: privatePeers }), { production: true, jwtSecret: JWT_SECRET });
  assert.equal(config.allowPrivateHttp, true);
  assert.equal(config.peers.length, 11);
  assert.equal(config.peers.find(peer => peer.nodeId === 'a').baseUrl, 'http://10.0.0.1:4100');
  assert.equal(config.peers.find(peer => peer.nodeId === 'g').baseUrl, 'http://100.64.0.1:4100');
  assert.equal(config.peers.find(peer => peer.nodeId === 'i').baseUrl, 'http://[fc00::1]:4100');

  // Loopback stays allowed regardless of the flag.
  const loopback = readSyncConfig(baseEnv({ SYNC_ALLOW_PRIVATE_HTTP: 'true', SYNC_PEERS: 'node-b=http://127.0.0.1:4100' }), { production: true, jwtSecret: JWT_SECRET });
  assert.equal(loopback.peers[0].baseUrl, 'http://127.0.0.1:4100');

  // Still https-only for public IPs, hostnames, and boundary addresses just outside the private ranges.
  const rejected = [
    'node-b=http://8.8.8.8:4100',
    'node-b=http://sso-b.example.test',
    'node-b=http://sso-b.example.test:4100',
    'node-b=http://172.15.0.1:4100',
    'node-b=http://172.32.0.1:4100',
    'node-b=http://100.63.255.254:4100',
    'node-b=http://100.128.0.1:4100',
    'node-b=http://[2001:db8::1]:4100',
    'node-b=http://[fbff::1]:4100',
    'node-b=http://[fe00::1]:4100'
  ];
  for (const peer of rejected) {
    assert.throws(() => readSyncConfig(baseEnv({ SYNC_ALLOW_PRIVATE_HTTP: 'true', SYNC_PEERS: peer }), { production: true, jwtSecret: JWT_SECRET }), /must use https/, peer);
  }

  // https:// remains valid for every host when the flag is enabled.
  const mixed = readSyncConfig(baseEnv({ SYNC_ALLOW_PRIVATE_HTTP: 'true', SYNC_PEERS: 'node-b=https://sso-b.example.test,node-c=http://10.8.0.2:4100' }), { production: true, jwtSecret: JWT_SECRET });
  assert.equal(mixed.peers.length, 2);
  assert.equal(mixed.peers[1].baseUrl, 'http://10.8.0.2:4100');
  // In development the flag is accepted but does not change behavior (http was already allowed).
  const dev = readSyncConfig(baseEnv({ SYNC_ALLOW_PRIVATE_HTTP: 'true', SYNC_PEERS: 'node-b=http://sso-b.example.test' }), { production: false, jwtSecret: JWT_SECRET });
  assert.equal(dev.allowPrivateHttp, true);
});

test('readSyncConfig validates allowed IP CIDRs and numeric bounds', () => {
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_ALLOWED_IPS: 'not-an-ip' }), { production: false, jwtSecret: JWT_SECRET }), /SYNC_ALLOWED_IPS/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_ALLOWED_IPS: '10.0.0.0/33' }), { production: false, jwtSecret: JWT_SECRET }), /CIDR prefixes/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_ALLOWED_IPS: '10.0.0.0/0' }), { production: false, jwtSecret: JWT_SECRET }), /CIDR prefixes/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_ALLOWED_IPS: '10.0.0.0/abc' }), { production: false, jwtSecret: JWT_SECRET }), /CIDR prefixes/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_PUSH_DEBOUNCE_MS: '5001' }), { production: false, jwtSecret: JWT_SECRET }), /SYNC_PUSH_DEBOUNCE_MS/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_PUSH_DEBOUNCE_MS: '-1' }), { production: false, jwtSecret: JWT_SECRET }), /SYNC_PUSH_DEBOUNCE_MS/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_PULL_INTERVAL_MS: '999' }), { production: false, jwtSecret: JWT_SECRET }), /SYNC_PULL_INTERVAL_MS/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_PULL_INTERVAL_MS: '300001' }), { production: false, jwtSecret: JWT_SECRET }), /SYNC_PULL_INTERVAL_MS/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_REQUEST_TIMEOUT_MS: '499' }), { production: false, jwtSecret: JWT_SECRET }), /SYNC_REQUEST_TIMEOUT_MS/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_OUTBOX_RETENTION_DAYS: '91' }), { production: false, jwtSecret: JWT_SECRET }), /SYNC_OUTBOX_RETENTION_DAYS/);
  assert.throws(() => readSyncConfig(baseEnv({ SYNC_INCLUDE_RATE_LIMITS: 'maybe' }), { production: false, jwtSecret: JWT_SECRET }), /SYNC_INCLUDE_RATE_LIMITS/);
  const ok = readSyncConfig(baseEnv({ SYNC_PUSH_DEBOUNCE_MS: '0', SYNC_PULL_INTERVAL_MS: '1000', SYNC_REQUEST_TIMEOUT_MS: '500', SYNC_OUTBOX_RETENTION_DAYS: '1' }), { production: false, jwtSecret: JWT_SECRET });
  assert.equal(ok.pushDebounceMs, 0);
});

test('runtime config exposes sync without changing existing behavior when disabled', () => {
  const base = { NODE_ENV: 'development', JWT_SECRET, PUBLIC_BASE_URL: 'http://localhost:10493' };
  const runtime = readRuntimeConfig(base);
  assert.equal(runtime.sync.enabled, false);
  assert.equal(runtime.publicBaseUrl, 'http://localhost:10493');
  const enabled = readRuntimeConfig({ ...base, SYNC_ENABLED: 'true', SYNC_NODE_ID: NODE_ID, SYNC_SHARED_SECRET: SYNC_SECRET, SYNC_PEERS: 'node-b=http://127.0.0.1:4200' });
  assert.equal(enabled.sync.enabled, true);
  assert.equal(enabled.sync.peers[0].nodeId, 'node-b');
  assert.throws(() => readRuntimeConfig({ ...base, SYNC_ENABLED: 'true', SYNC_NODE_ID: NODE_ID, SYNC_SHARED_SECRET: JWT_SECRET }), /SYNC_SHARED_SECRET/);
});

test('check-config diagnoses sync errors and never prints SYNC_SHARED_SECRET', () => {
  const { checkConfiguration, formatReport } = require('../scripts/check-config');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oauth-sync-config-'));
  try {
    const privateKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
    fs.writeFileSync(path.join(root, '.env'), '', { mode: 0o600 });
    fs.writeFileSync(path.join(root, 'signing.pem'), privateKey, { mode: 0o600 });
    const env = {
      NODE_ENV: 'development', JWT_SECRET, PUBLIC_BASE_URL: 'http://localhost:10493',
      OIDC_SIGNING_KEY_FILE: 'signing.pem',
      SYNC_ENABLED: 'true', SYNC_NODE_ID: NODE_ID, SYNC_SHARED_SECRET: SYNC_SECRET,
      SYNC_PEERS: 'node-b=http://127.0.0.1:4200'
    };
    const report = checkConfiguration({ env, projectRoot: root });
    assert.ok(!report.errors.some(message => /SYNC_/.test(message)), report.errors.join('\n'));
    const output = formatReport(report);
    assert.match(output, /Multi-node sync: enabled; nodeId: node-a; peers: 1; private-http: disabled; SYNC_SHARED_SECRET hidden/);
    assert.ok(!output.includes(SYNC_SECRET));

    // With SYNC_ALLOW_PRIVATE_HTTP=true the preflight reports the relaxed private-IP policy
    // without ever revealing secrets.
    const privateEnv = {
      ...env,
      SYNC_ALLOW_PRIVATE_HTTP: 'true',
      SYNC_PEERS: 'node-b=http://10.8.0.2:4100'
    };
    const privateReport = checkConfiguration({ env: privateEnv, projectRoot: root });
    assert.ok(!privateReport.errors.some(message => /SYNC_/.test(message)), privateReport.errors.join('\n'));
    const privateOutput = formatReport(privateReport);
    assert.match(privateOutput, /private-http: allowed for private IPs/);
    assert.ok(!privateOutput.includes(SYNC_SECRET));

    const badSecret = 'your-sync-shared-secret-change-in-production-123456';
    const broken = checkConfiguration({ env: { ...env, SYNC_SHARED_SECRET: badSecret }, projectRoot: root });
    assert.ok(broken.errors.some(message => /SYNC_SHARED_SECRET/.test(message)));
    const brokenOutput = formatReport(broken);
    assert.ok(!brokenOutput.includes(badSecret));
    assert.ok(!brokenOutput.includes(JWT_SECRET));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 2. auth.js — sign / verify middleware
// ---------------------------------------------------------------------------

function makeApp(config, { nowFn } = {}) {
  const app = express();
  const rawJson = express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } });
  const middleware = createSyncAuthMiddleware({ config, nowFn });
  app.post('/internal/sync/events', rawJson, middleware, (req, res) => {
    res.json({ ok: true, sender: req.syncAuth?.nodeId, received: req.body });
  });
  app.get('/internal/sync/status', middleware, (req, res) => {
    res.json({ ok: true, query: req.query, sender: req.syncAuth?.nodeId });
  });
  return { app, middleware };
}

function listen(app) {
  return new Promise(resolve => {
    const server = http.createServer(app);
    server.keepAliveTimeout = 1000;
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, port: address.port, baseUrl: `http://127.0.0.1:${address.port}` });
    });
  });
}

test('signed requests verify successfully and tampered body, query, path, wrong secret and missing headers fail', async t => {
  const config = { ...enabledConfig({ SYNC_PEERS: '' }), allowedIps: [] };
  const { app } = makeApp(config);
  const { server, baseUrl } = await listen(app);
  t.after(() => server.close());

  const body = { sender_node_id: 'node-b', events: [{ event_id: 'e1', entity_type: 'users' }] };
  const pathWithQuery = '/internal/sync/events';
  const headers = signSyncRequest({ method: 'POST', pathWithQuery, rawBody: JSON.stringify(body), nodeId: 'node-b', sharedSecret: SYNC_SECRET });

  const ok = await fetch(`${baseUrl}${pathWithQuery}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  assert.equal(ok.status, 200);
  const okBody = await ok.json();
  assert.equal(okBody.sender, 'node-b');
  assert.deepEqual(okBody.received, body);

  // Replaying the exact same signed request is rejected (nonce already consumed).
  const replay = await fetch(`${baseUrl}${pathWithQuery}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  assert.equal(replay.status, 401);
  assert.equal((await replay.json()).error, 'sync_auth_replay');

  const fresh = () => signSyncRequest({ method: 'POST', pathWithQuery, rawBody: JSON.stringify(body), nodeId: 'node-b', sharedSecret: SYNC_SECRET });

  const tamperedBody = await fetch(`${baseUrl}${pathWithQuery}`, { method: 'POST', headers: { 'content-type': 'application/json', ...fresh() }, body: JSON.stringify({ ...body, events: [] }) });
  assert.equal(tamperedBody.status, 401);

  const wrongSecret = await fetch(`${baseUrl}${pathWithQuery}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...signSyncRequest({ method: 'POST', pathWithQuery, rawBody: JSON.stringify(body), nodeId: 'node-b', sharedSecret: 'x'.repeat(40) }) }, body: JSON.stringify(body)
  });
  assert.equal(wrongSecret.status, 401);

  const missing = await fetch(`${baseUrl}${pathWithQuery}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(missing.status, 401);

  const upperSignature = await fetch(`${baseUrl}${pathWithQuery}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...fresh(), 'x-sync-signature': fresh()['x-sync-signature'].toUpperCase() }, body: JSON.stringify(body)
  });
  assert.equal(upperSignature.status, 401, 'uppercase signatures do not match the lowercase hex contract');

  // Query tamper on GET: signature computed for one query, request sent with another.
  const getHeaders = signSyncRequest({ method: 'GET', pathWithQuery: '/internal/sync/status?after_seq=1', rawBody: Buffer.alloc(0), nodeId: 'node-b', sharedSecret: SYNC_SECRET });
  const tamperedQuery = await fetch(`${baseUrl}/internal/sync/status?after_seq=2`, { headers: getHeaders });
  assert.equal(tamperedQuery.status, 401);
  const goodQuery = await fetch(`${baseUrl}/internal/sync/status?after_seq=1`, { headers: signSyncRequest({ method: 'GET', pathWithQuery: '/internal/sync/status?after_seq=1', rawBody: Buffer.alloc(0), nodeId: 'node-b', sharedSecret: SYNC_SECRET }) });
  assert.equal(goodQuery.status, 200);

  // Path tamper: signed for one path, sent to another.
  const pathHeaders = signSyncRequest({ method: 'GET', pathWithQuery: '/internal/sync/events', rawBody: Buffer.alloc(0), nodeId: 'node-b', sharedSecret: SYNC_SECRET });
  const tamperedPath = await fetch(`${baseUrl}/internal/sync/status`, { headers: pathHeaders });
  assert.equal(tamperedPath.status, 401);
});

test('auth rejects timestamps outside the ±60s skew window and enforces the IP allowlist', async t => {
  const now = 1_700_000_000_000;
  const config = { ...enabledConfig({ SYNC_PEERS: '' }), allowedIps: ['10.0.0.0/8'] };
  const { app } = makeApp(config, { nowFn: () => now });
  const { server, baseUrl } = await listen(app);
  t.after(() => server.close());

  const body = { sender_node_id: 'node-b', events: [] };
  const staleHeaders = signSyncRequest({ method: 'POST', pathWithQuery: '/internal/sync/events', rawBody: JSON.stringify(body), nodeId: 'node-b', sharedSecret: SYNC_SECRET, timestamp: now - 61_000 });
  const stale = await fetch(`${baseUrl}/internal/sync/events`, { method: 'POST', headers: { 'content-type': 'application/json', ...staleHeaders }, body: JSON.stringify(body) });
  // 127.0.0.1 is not in 10.0.0.0/8, so the allowlist rejects first with 403.
  assert.equal(stale.status, 403);

  const allowedNowApp = makeApp({ ...config, allowedIps: ['127.0.0.0/8'] }, { nowFn: () => now });
  const allowed = await listen(allowedNowApp.app);
  t.after(() => allowed.server.close());
  const stale2 = await fetch(`${allowed.baseUrl}/internal/sync/events`, { method: 'POST', headers: { 'content-type': 'application/json', ...staleHeaders }, body: JSON.stringify(body) });
  assert.equal(stale2.status, 401);
  assert.equal((await stale2.json()).error, 'sync_auth_stale');
  const futureHeaders = signSyncRequest({ method: 'POST', pathWithQuery: '/internal/sync/events', rawBody: JSON.stringify(body), nodeId: 'node-b', sharedSecret: SYNC_SECRET, timestamp: now + 61_000 });
  const future = await fetch(`${allowed.baseUrl}/internal/sync/events`, { method: 'POST', headers: { 'content-type': 'application/json', ...futureHeaders }, body: JSON.stringify(body) });
  assert.equal(future.status, 401);
  const inWindowHeaders = signSyncRequest({ method: 'POST', pathWithQuery: '/internal/sync/events', rawBody: JSON.stringify(body), nodeId: 'node-b', sharedSecret: SYNC_SECRET, timestamp: now + 30_000 });
  const inWindow = await fetch(`${allowed.baseUrl}/internal/sync/events`, { method: 'POST', headers: { 'content-type': 'application/json', ...inWindowHeaders }, body: JSON.stringify(body) });
  assert.equal(inWindow.status, 200);
});

test('auth returns 403 when sync is disabled', async t => {
  const disabled = { ...readSyncConfig({}, { production: false, jwtSecret: JWT_SECRET }), allowedIps: [] };
  const { app } = makeApp(disabled);
  const { server, baseUrl } = await listen(app);
  t.after(() => server.close());
  const response = await fetch(`${baseUrl}/internal/sync/status`);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, 'sync_disabled');
});

test('CIDR matching supports IPv4, IPv6 and IPv4-mapped IPv6 addresses', () => {
  assert.equal(normalizeIp('::ffff:127.0.0.1'), '127.0.0.1');
  assert.equal(normalizeIp('127.0.0.1%lo'), '127.0.0.1');
  assert.ok(ipAllowed('127.0.0.1', ['127.0.0.0/8']));
  assert.ok(!ipAllowed('127.0.0.1', ['10.0.0.0/8']));
  assert.ok(ipAllowed('::ffff:192.168.1.20', ['192.168.1.0/24']));
  assert.ok(ipAllowed('::1', ['::1/128']));
  assert.ok(ipAllowed('fe80::1', ['fe80::/10']));
  assert.ok(!ipAllowed('::2', ['::1/128']));
  assert.ok(ipAllowed('10.1.2.3', []), 'empty allowlist permits all');
  // Mixed families never match.
  assert.ok(!ipAllowed('10.0.0.1', ['::/0']));
  assert.ok(!ipAllowed('::1', ['0.0.0.0/0']));
});

// ---------------------------------------------------------------------------
// 3. transport.js — signed fetch against a loopback peer
// ---------------------------------------------------------------------------

test('transport signs each request and validates response shapes and errors', async t => {
  const peerConfig = { ...enabledConfig({ SYNC_PEERS: '' }), allowedIps: [] };
  const app = express();
  const middleware = createSyncAuthMiddleware({ config: peerConfig });
  const rawJson = express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } });
  // Accept valid signed POST /events and return ack semantics.
  app.post('/internal/sync/events', rawJson, middleware, (req, res) => {
    const events = req.body?.events || [];
    const maxSeq = events.reduce((max, event) => Math.max(max, Number(event.seq) || 0), 0);
    res.json({ ok: true, applied: events.length, skipped: 0, conflicts: 0, acked_seq: maxSeq });
  });
  app.get('/internal/sync/events', middleware, (req, res) => {
    res.json({ node_id: 'node-b', min_seq: 1, latest_seq: 5, has_more: false, events: [{ seq: 1, event_id: 'e1', entity_type: 'users' }] });
  });
  app.get('/internal/sync/snapshot', middleware, (req, res) => {
    res.json({ node_id: 'node-b', schema_version: 9, watermark_seq: 5, generated_at: new Date().toISOString(), tables: {} });
  });
  app.get('/internal/sync/status', middleware, (req, res) => {
    res.json({ node_id: 'node-b', schema_version: 9, min_seq: 1, latest_seq: 5, outbox_count: 5, open_conflicts: 0 });
  });
  const { server, baseUrl } = await listen(app);
  t.after(() => server.close());

  const transport = createSyncTransport({ config: { ...peerConfig, requestTimeoutMs: 2000 } });
  const peer = { nodeId: 'node-b', baseUrl };

  const push = await transport.pushEvents(peer, { sender_node_id: 'node-a', events: [{ seq: 3, event_id: 'e3', entity_type: 'users' }] });
  assert.deepEqual(push, { ok: true, applied: 1, skipped: 0, conflicts: 0, acked_seq: 3 });

  const page = await transport.pullEvents(peer, { afterSeq: 0, limit: 50 });
  assert.equal(page.node_id, 'node-b');
  assert.equal(page.latest_seq, 5);
  assert.equal(page.events.length, 1);

  const snapshot = await transport.fetchSnapshot(peer);
  assert.equal(snapshot.watermark_seq, 5);

  const status = await transport.fetchStatus(peer);
  assert.equal(status.latest_seq, 5);

  // A peer rejecting the signature (wrong shared secret) surfaces as a structured 401 error.
  const wrongSecretTransport = createSyncTransport({ config: { ...peerConfig, sharedSecret: 'wrong-' + SYNC_SECRET.slice(6), requestTimeoutMs: 2000 } });
  const badPeer = { nodeId: 'node-x', baseUrl };
  await assert.rejects(() => wrongSecretTransport.fetchStatus(badPeer), error => {
    assert.equal(error.name, 'SyncTransportError');
    assert.equal(error.status, 401);
    assert.equal(error.peerNodeId, 'node-x');
    assert.equal(error.code, 'sync_auth_invalid');
    return true;
  });

  // Network failure produces sync_network_error.
  const dead = createSyncTransport({ config: { ...peerConfig, requestTimeoutMs: 500 } });
  await assert.rejects(() => dead.fetchStatus({ nodeId: 'node-dead', baseUrl: 'http://127.0.0.1:1' }), error => {
    assert.equal(error.code, 'sync_network_error');
    return true;
  });

  // Timeout produces sync_timeout.
  const slowApp = express();
  slowApp.get('/internal/sync/status', (_req, res) => { /* never responds */ });
  const slow = await listen(slowApp);
  t.after(() => slow.server.close());
  const timeoutTransport = createSyncTransport({ config: { ...peerConfig, requestTimeoutMs: 500 } });
  await assert.rejects(() => timeoutTransport.fetchStatus({ nodeId: 'node-slow', baseUrl: slow.baseUrl }), error => {
    assert.equal(error.code, 'sync_timeout');
    return true;
  });
});

// ---------------------------------------------------------------------------
// 4. engine.js — in-memory outbox store + simulated peers
// ---------------------------------------------------------------------------

function createMemoryOutbox(initialEvents = []) {
  let seq = 0;
  const outbox = initialEvents.map((event, index) => ({ ...event, seq: event.seq ?? ++seq, origin_node_id: event.origin_node_id || 'node-a' }));
  seq = outbox.reduce((max, event) => Math.max(max, event.seq), 0);
  const peers = new Map();
  const conflicts = [];
  let pruneCalls = 0;
  const store = {
    outbox,
    peers,
    conflicts,
    get pruneCalls() { return pruneCalls; },
    append(events) {
      const added = events.map(event => {
        const row = { seq: ++seq, origin_node_id: 'node-a', ...event };
        outbox.push(row);
        return row;
      });
      return added;
    },
    markApplied(seqs) { store.applied.push(...seqs); },
    applied: [],
    async getEventsAfter(afterSeq, { limit = 200, excludeOrigin = null } = {}) {
      return outbox.filter(event => event.seq > afterSeq && (!excludeOrigin || event.origin_node_id !== excludeOrigin))
        .slice(0, limit).map(event => ({ ...event }));
    },
    async getSequenceBounds() {
      if (outbox.length === 0) return { minSeq: null, latestSeq: 0, count: 0 };
      return { minSeq: Math.min(...outbox.map(event => event.seq)), latestSeq: Math.max(...outbox.map(event => event.seq)), count: outbox.length };
    },
    async upsertPeer(peerConfig) {
      const id = peerConfig.node_id || peerConfig.nodeId;
      if (!peers.has(id)) {
        peers.set(id, {
          node_id: id, base_url: peerConfig.base_url || peerConfig.baseUrl,
          last_pushed_seq: 0, last_pulled_seq: 0, status: 'unknown',
          consecutive_failures: 0, last_latency_ms: null, last_error: null, last_seen_at: null
        });
      }
      return { ...peers.get(id) };
    },
    async listPeers() { return [...peers.values()].map(row => ({ ...row })); },
    async updatePeerProgress(nodeId, patch) {
      const row = peers.get(nodeId);
      if (!row) return null;
      Object.assign(row, patch);
      return { ...row };
    },
    async listConflicts() { return conflicts.slice(); },
    async pruneExpired() { pruneCalls += 1; return { pruned: 0 }; },
    async exportSnapshot() { return { node_id: 'node-b', watermark_seq: seq, tables: {} }; }
  };
  return store;
}

function makeEngine(configOverrides = {}, store = createMemoryOutbox(), extra = {}) {
  const config = enabledConfig({ SYNC_PUSH_DEBOUNCE_MS: '5', SYNC_PULL_INTERVAL_MS: '1000', ...configOverrides });
  const calls = { push: [], pull: [] };
  const transport = {
    async pushEvents(peer, payload) {
      calls.push.push({ peer: peer.nodeId, payload, at: Date.now() });
      if (extra.pushImpl) return extra.pushImpl(peer, payload);
      const maxSeq = payload.events.reduce((max, event) => Math.max(max, Number(event.seq) || 0), 0);
      return { ok: true, applied: payload.events.length, skipped: 0, conflicts: 0, acked_seq: maxSeq };
    },
    async pullEvents(peer, options) {
      calls.pull.push({ peer: peer.nodeId, options });
      if (extra.pullImpl) return extra.pullImpl(peer, options);
      return { node_id: peer.nodeId, min_seq: 0, latest_seq: 0, has_more: false, events: [] };
    },
    async fetchSnapshot(peer) {
      if (extra.snapshotImpl) return extra.snapshotImpl(peer);
      return { node_id: peer.nodeId, schema_version: 9, watermark_seq: 7, tables: {} };
    },
    async fetchStatus(peer) {
      if (extra.statusImpl) return extra.statusImpl(peer);
      return { node_id: peer.nodeId, schema_version: 9, min_seq: 1, latest_seq: 0, outbox_count: 0, open_conflicts: 0 };
    }
  };
  const applied = { remote: [], snapshots: [] };
  const engine = createSyncEngine({
    pool: null, config, outboxStore: store, transport,
    applyRemoteEvents: async (_pool, _store, events) => {
      if (extra.applyImpl) return extra.applyImpl(events);
      applied.remote.push(...events);
      return { applied: events.length, skipped: 0, conflicts: 0 };
    },
    applySnapshot: async (_pool, _store, snapshot) => {
      applied.snapshots.push(snapshot);
      if (extra.snapshotApplyImpl) return extra.snapshotApplyImpl(snapshot);
      return { applied: 1, skipped: 0, conflicts: 0 };
    },
    hooks: { onWarn: () => {} }
  });
  return { engine, config, store, calls, applied };
}

test('engine pushes new outbox rows within <100ms of notifyLocalChange', async t => {
  const { engine, store, calls } = makeEngine({ SYNC_PEERS: 'node-b=https://peer-b.test' });
  engine.start();
  t.after(() => engine.stop());
  await delay(20);

  const startedAt = Date.now();
  store.append([{ event_id: 'e1', hlc: 'h', entity_type: 'users', entity_key: 'u1', op: 'upsert', payload: { id: 'u1' } }]);
  engine.notifyLocalChange();
  await waitFor(() => calls.push.length === 1);
  assert.ok(Date.now() - startedAt < 100, 'push should occur within 100ms');
  assert.equal(calls.push[0].payload.sender_node_id, 'node-a');
  assert.equal(calls.push[0].payload.events[0].event_id, 'e1');
  assert.equal(calls.push[0].payload.events[0].origin_node_id, 'node-a');
  assert.equal(store.peers.get('node-b').last_pushed_seq, 1);
  assert.equal(store.peers.get('node-b').status, 'healthy');

  // Multiple local changes within the debounce window coalesce into one push.
  store.append([{ event_id: 'e2', hlc: 'h', entity_type: 'users', entity_key: 'u2', op: 'upsert', payload: {} }]);
  store.append([{ event_id: 'e3', hlc: 'h', entity_type: 'users', entity_key: 'u3', op: 'upsert', payload: {} }]);
  engine.notifyLocalChange();
  await waitFor(() => calls.push.length === 2);
  assert.equal(calls.push[1].payload.events.length, 2);
  assert.equal(store.peers.get('node-b').last_pushed_seq, 3);
});

test('engine flags a follow-up batch when notifyLocalChange arrives during an in-flight push', async t => {
  let releaseFirst;
  const firstPushStarted = new Promise(resolve => { releaseFirst = resolve; });
  let gate = null;
  const { engine, store, calls } = makeEngine({ SYNC_PEERS: 'node-b=https://peer-b.test' }, createMemoryOutbox(), {
    async pushImpl(_peer, payload) {
      if (!gate) {
        gate = { promise: null };
        gate.promise = new Promise(resolve => { gate.open = resolve; });
        releaseFirst();
        await gate.promise;
      }
      const maxSeq = payload.events.reduce((max, event) => Math.max(max, Number(event.seq) || 0), 0);
      return { ok: true, applied: payload.events.length, skipped: 0, conflicts: 0, acked_seq: maxSeq };
    }
  });
  engine.start();
  t.after(() => engine.stop());
  await delay(20);

  store.append([{ event_id: 'e1', hlc: 'h', entity_type: 'users', entity_key: 'u1', op: 'upsert', payload: {} }]);
  engine.notifyLocalChange();
  await firstPushStarted;
  // While the first push is blocked, one more change arrives.
  store.append([{ event_id: 'e2', hlc: 'h', entity_type: 'users', entity_key: 'u2', op: 'upsert', payload: {} }]);
  engine.notifyLocalChange();
  await delay(30);
  assert.equal(calls.push.length, 1, 'only one HTTP push should be in flight');
  gate.open();
  await waitFor(() => calls.push.length === 2);
  assert.deepEqual(calls.push[1].payload.events.map(event => event.event_id), ['e2']);
  assert.equal(store.peers.get('node-b').last_pushed_seq, 2);
});

test('engine retries offline peers with backoff and drains all queued events on recovery without losing data', async t => {
  let available = false;
  let attempts = 0;
  const received = [];
  const store = createMemoryOutbox();
  const { engine } = makeEngine({ SYNC_PEERS: 'node-b=https://peer-b.test' }, store, {
    async pushImpl(_peer, payload) {
      attempts += 1;
      if (!available) throw Object.assign(new Error('connect ECONNREFUSED'), { name: 'FetchError' });
      received.push(...payload.events);
      const maxSeq = payload.events.reduce((max, event) => Math.max(max, Number(event.seq) || 0), 0);
      return { ok: true, applied: payload.events.length, skipped: 0, conflicts: 0, acked_seq: maxSeq };
    }
  });
  engine.start();
  t.after(() => engine.stop());
  await delay(20);

  store.append([{ event_id: 'e1', hlc: 'h', entity_type: 'users', entity_key: 'u1', op: 'upsert', payload: {} }]);
  engine.notifyLocalChange();
  await waitFor(() => attempts >= 1);
  assert.equal(store.peers.get('node-b').last_pushed_seq, 0, 'failed push must not advance last_pushed_seq');
  assert.equal(store.peers.get('node-b').status, 'offline');
  assert.ok(store.peers.get('node-b').consecutive_failures >= 1);

  // Events queued while offline are not dropped.
  store.append([{ event_id: 'e2', hlc: 'h', entity_type: 'users', entity_key: 'u2', op: 'upsert', payload: {} }]);
  store.append([{ event_id: 'e3', hlc: 'h', entity_type: 'users', entity_key: 'u3', op: 'upsert', payload: {} }]);

  // Recover: retry timer (base backoff ~500ms) should drain everything.
  available = true;
  await waitFor(() => received.length === 3, { timeoutMs: 5000, intervalMs: 20 });
  assert.deepEqual(received.map(event => event.event_id).sort(), ['e1', 'e2', 'e3']);
  assert.equal(store.peers.get('node-b').last_pushed_seq, 3);
  assert.equal(store.peers.get('node-b').status, 'healthy');
  assert.equal(store.peers.get('node-b').consecutive_failures, 0);
});

test('engine batches large outbox backlogs in chunks of up to 200 events', async t => {
  const store = createMemoryOutbox();
  const { engine, calls } = makeEngine({ SYNC_PEERS: 'node-b=https://peer-b.test' }, store);
  engine.start();
  t.after(() => engine.stop());
  await delay(20);

  const bulk = Array.from({ length: BATCH_SIZE + 45 }, (_, index) => ({
    event_id: `bulk-${index}`, hlc: 'h', entity_type: 'users', entity_key: `u${index}`, op: 'upsert', payload: {}
  }));
  store.append(bulk);
  const result = await engine.pushToPeer('node-b');
  assert.equal(result.pushed, BATCH_SIZE + 45);
  assert.equal(calls.push.length, 2);
  assert.equal(calls.push[0].payload.events.length, BATCH_SIZE);
  assert.equal(calls.push[1].payload.events.length, 45);
  assert.equal(store.peers.get('node-b').last_pushed_seq, BATCH_SIZE + 45);
});

test('engine pullFromPeer applies missed events and advances the pull cursor', async t => {
  const pages = [
    { node_id: 'node-b', min_seq: 1, latest_seq: 3, has_more: false, events: [
      { seq: 1, event_id: 'b1', entity_type: 'users', entity_key: 'u1', op: 'upsert', payload: {} },
      { seq: 2, event_id: 'b2', entity_type: 'users', entity_key: 'u2', op: 'upsert', payload: {} },
      { seq: 3, event_id: 'b3', entity_type: 'users', entity_key: 'u3', op: 'upsert', payload: {} }
    ] }
  ];
  let pageIndex = 0;
  const { engine, applied, calls } = makeEngine({ SYNC_PEERS: 'node-b=https://peer-b.test' }, createMemoryOutbox(), {
    pullImpl: async () => pages[Math.min(pageIndex++, pages.length - 1)]
  });
  // Drive the pull deterministically without the background startup pull interleaving.
  const result = await engine.pullFromPeer('node-b');
  assert.equal(result.applied, 3);
  assert.equal(result.resynced, false);
  assert.deepEqual(applied.remote.map(event => event.event_id), ['b1', 'b2', 'b3']);
  assert.equal(engine._internal.peers.get('node-b').lastPulledSeq, 3);
  assert.equal(calls.pull[0].options.afterSeq, 0);
  assert.equal(applied.snapshots.length, 0);
});

test('engine pullFromPeer falls back to snapshot resync when the remote cursor gap is pruned', async t => {
  const store = createMemoryOutbox();
  const { engine, applied } = makeEngine({ SYNC_PEERS: 'node-b=https://peer-b.test' }, store, {
    pullImpl: async () => ({ node_id: 'node-b', min_seq: 41, latest_seq: 80, has_more: false, events: [
      { seq: 41, event_id: 'b41', entity_type: 'users', entity_key: 'u', op: 'upsert', payload: {} }
    ] }),
    snapshotImpl: async () => ({ node_id: 'node-b', schema_version: 9, watermark_seq: 80, generated_at: new Date().toISOString(), tables: {} })
  });
  // Local cursor sits behind the retained window before any traffic.
  engine._internal.peers.get('node-b').lastPulledSeq = 5;

  const result = await engine.pullFromPeer('node-b');
  assert.equal(result.resynced, true);
  assert.equal(applied.snapshots.length, 1);
  assert.equal(applied.snapshots[0].watermark_seq, 80);
  assert.equal(engine._internal.peers.get('node-b').lastPulledSeq, 80);
  // The snapshot fallback short-circuits remote event replay for the gap.
  assert.equal(applied.remote.length, 0);
});

test('engine cold-start with an empty local outbox and non-empty remote triggers snapshot resync', async t => {
  const store = createMemoryOutbox();
  const { engine, applied } = makeEngine({ SYNC_PEERS: 'node-b=https://peer-b.test' }, store, {
    statusImpl: async () => ({ node_id: 'node-b', schema_version: 9, min_seq: 1, latest_seq: 12, outbox_count: 12, open_conflicts: 0 }),
    snapshotImpl: async () => ({ node_id: 'node-b', schema_version: 9, watermark_seq: 12, generated_at: new Date().toISOString(), tables: { users: [] } })
  });
  engine.start();
  t.after(() => engine.stop());
  await waitFor(() => applied.snapshots.length === 1);
  assert.equal(store.peers.get('node-b').last_pulled_seq, 12);
});

test('engine explicit resyncFromPeer fetches a snapshot and applies it', async t => {
  const store = createMemoryOutbox();
  const { engine, applied } = makeEngine({ SYNC_PEERS: 'node-b=https://peer-b.test' }, store, {
    snapshotImpl: async () => ({ node_id: 'node-b', schema_version: 9, watermark_seq: 33, generated_at: new Date().toISOString(), tables: { users: [] } })
  });
  engine.start();
  t.after(() => engine.stop());
  const result = await engine.resyncFromPeer('node-b');
  assert.equal(result.resynced, true);
  assert.equal(applied.snapshots.length, 1);
  assert.equal(store.peers.get('node-b').last_pulled_seq, 33);
});

test('engine getOverview projects local node stats, peers and conflicts', async t => {
  const store = createMemoryOutbox([
    { seq: 1, event_id: 'e1', entity_type: 'users', entity_key: 'u1', op: 'upsert', payload: {} },
    { seq: 2, event_id: 'e2', entity_type: 'users', entity_key: 'u2', op: 'upsert', payload: {} }
  ]);
  store.conflicts.push({ id: 'c1' });
  const { engine } = makeEngine({ SYNC_PEERS: 'node-b=https://peer-b.test,node-c=https://peer-c.test' }, store);
  engine.start();
  t.after(() => engine.stop());
  await delay(30);
  const overview = await engine.getOverview();
  assert.equal(overview.enabled, true);
  assert.equal(overview.nodeId, 'node-a');
  assert.equal(overview.latestSeq, 2);
  assert.equal(overview.minSeq, 1);
  assert.equal(overview.outboxCount, 2);
  assert.equal(overview.openConflicts, 1);
  assert.deepEqual(overview.peers.map(peer => peer.node_id).sort(), ['node-b', 'node-c']);
  assert.ok(overview.peers.every(peer => typeof peer.base_url === 'string' && peer.status));
  // pushToPeer on an unknown peer throws synchronously-typed error.
  await assert.rejects(() => Promise.resolve().then(() => engine.pushToPeer('node-missing')), /Unknown sync peer/);
});

test('engine stop clears all timers so the event loop can exit and disables further pushes', async () => {
  const { engine, store, calls } = makeEngine({ SYNC_PEERS: 'node-b=https://peer-b.test' });
  engine.start();
  await delay(20);
  engine.stop();
  const before = calls.push.length;
  store.append([{ event_id: 'e1', hlc: 'h', entity_type: 'users', entity_key: 'u1', op: 'upsert', payload: {} }]);
  engine.notifyLocalChange();
  await delay(60);
  assert.equal(calls.push.length, before);
  // After stop, pushToPeer resolves without network activity.
  const result = await engine.pushToPeer('node-b');
  assert.equal(result.pushed, 0);
  // No timers remain referenced.
  const handles = process._getActiveHandles ? process._getActiveHandles() : [];
  const timers = handles.filter(handle => handle?.constructor?.name === 'Timeout');
  assert.equal(timers.length, 0, 'engine.stop() must clear every timer');
});

test('disabled engine is a complete no-op', async () => {
  const store = createMemoryOutbox();
  const config = readSyncConfig({}, { production: false, jwtSecret: JWT_SECRET });
  let transportCalls = 0;
  const engine = createSyncEngine({
    pool: null, config, outboxStore: store,
    transport: {
      async pushEvents() { transportCalls += 1; return { ok: true, acked_seq: 1 }; },
      async pullEvents() { transportCalls += 1; return { events: [], latest_seq: 0, min_seq: 0 }; },
      async fetchSnapshot() { transportCalls += 1; return { tables: {} }; },
      async fetchStatus() { transportCalls += 1; return { latest_seq: 0 }; }
    },
    applyRemoteEvents: async () => ({ applied: 0 }), applySnapshot: async () => ({ applied: 0 })
  });
  await engine.start();
  engine.notifyLocalChange();
  await delay(30);
  assert.equal(transportCalls, 0);
  const overview = await engine.getOverview();
  assert.equal(overview.enabled, false);
  engine.stop();
});

test('engine integrates over loopback HTTP with the real HMAC middleware and routes', async t => {
  // Build a minimal peer-side HTTP app using the real auth middleware + a stub route
  // matching the frozen /internal/sync contract, and push through the real transport.
  const peerConfig = enabledConfig({ SYNC_NODE_ID: 'node-b', SYNC_PEERS: `node-a=http://127.0.0.1:1`, SYNC_INCLUDE_RATE_LIMITS: 'false' });
  const peerMiddleware = createSyncAuthMiddleware({ config: peerConfig });
  const app = express();
  const rawJson = express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } });
  const received = [];
  app.post('/internal/sync/events', rawJson, peerMiddleware, (req, res) => {
    received.push(...req.body.events);
    const maxSeq = req.body.events.reduce((max, event) => Math.max(max, Number(event.seq) || 0), 0);
    res.json({ ok: true, applied: req.body.events.length, skipped: 0, conflicts: 0, acked_seq: maxSeq });
  });
  app.get('/internal/sync/events', peerMiddleware, (_req, res) => {
    res.json({ node_id: 'node-b', min_seq: 1, latest_seq: 0, has_more: false, events: [] });
  });
  app.get('/internal/sync/status', peerMiddleware, (_req, res) => {
    res.json({ node_id: 'node-b', schema_version: 9, min_seq: 1, latest_seq: 0, outbox_count: 0, open_conflicts: 0 });
  });
  const { server, baseUrl } = await listen(app);
  t.after(() => server.close());

  const store = createMemoryOutbox();
  const config = readSyncConfig(baseEnv({ SYNC_PUSH_DEBOUNCE_MS: '5', SYNC_PULL_INTERVAL_MS: '60000', SYNC_PEERS: `node-b=${baseUrl}` }), { production: false, jwtSecret: JWT_SECRET });
  const transport = createSyncTransport({ config });
  const engine = createSyncEngine({
    pool: null, config, outboxStore: store, transport,
    applyRemoteEvents: async () => ({ applied: 0, skipped: 0, conflicts: 0 }),
    applySnapshot: async () => ({ applied: 0, skipped: 0, conflicts: 0 }),
    hooks: { onWarn: () => {} }
  });
  engine.start();
  t.after(() => engine.stop());
  await delay(30);
  store.append([{ event_id: 'live-1', hlc: 'h', entity_type: 'users', entity_key: 'u1', op: 'upsert', payload: { id: 'u1' } }]);
  engine.notifyLocalChange();
  await waitFor(() => received.length === 1);
  assert.equal(received[0].event_id, 'live-1');
  assert.equal(store.peers.get('node-b').last_pushed_seq, 1);
  assert.equal(store.peers.get('node-b').status, 'healthy');
});
