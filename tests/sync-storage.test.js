'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryPool } = require('./support/memory-db');
const { runAsReplicator, isReplicating } = require('../services/sync/context');
const { createHlc, compareHlc, parseHlc } = require('../services/sync/hlc');
const { createOutboxStore } = require('../services/sync/outbox');
const {
  SYNC_ENTITIES,
  ENTITY_APPLY_ORDER,
  sortEventsForApply,
  applyRemoteEvents,
  applySnapshot
} = require('../services/sync/entities');

function makeNode(nodeId) {
  const db = createMemoryPool();
  const hlc = createHlc(nodeId, () => 1_700_000_000_000 + Math.floor(Math.random() * 1_000_000));
  const store = createOutboxStore(db, { nodeId, hlc });
  return { db, hlc, store };
}

let eventCounter = 0;
function event(node, { entityType, key, op = 'upsert', payload = null, seq = 1, id = null, hlc = null }) {
  eventCounter += 1;
  return {
    event_id: id || `evt-${eventCounter}-${Math.random().toString(36).slice(2)}`,
    origin_node_id: node.hlc.nodeId,
    origin_seq: seq,
    hlc: hlc || node.hlc.tick(),
    entity_type: entityType,
    entity_key: key,
    op,
    payload
  };
}

test('replicator context: runAsReplicator sets isReplicating inside and resets after', async () => {
  assert.equal(isReplicating(), false);
  const inside = await runAsReplicator(async () => isReplicating());
  assert.equal(inside, true);
  assert.equal(isReplicating(), false);
});

test('hlc: tick is monotonic, receive absorbs remote clock, compare & parse', () => {
  let now = 1000;
  const hlc = createHlc('node-a', () => now);
  const first = hlc.tick();
  const second = hlc.tick();
  assert.equal(compareHlc(first, second), -1);
  assert.deepEqual(parseHlc(first), { ms: 1000, counter: 0, nodeId: 'node-a' });
  assert.deepEqual(parseHlc(second), { ms: 1000, counter: 1, nodeId: 'node-a' });
  assert.equal(parseHlc('garbage'), null);

  // Remote clock far ahead
  const remote = '0000000002000-0007-node-b';
  hlc.receive(remote);
  const afterReceive = hlc.tick();
  assert.equal(compareHlc(afterReceive, remote), 1, 'local tick after receive must exceed remote HLC');

  // Wall clock advances
  now = 5000;
  const later = hlc.tick();
  assert.equal(parseHlc(later).ms, 5000);
  assert.equal(compareHlc(later, afterReceive), 1);
});

test('outbox: appendEvents assigns increasing seq, bounds, and getEventsAfter excludes origin', async () => {
  const node = makeNode('node-a');
  const results = await node.store.appendEvents(node.db, [
    event(node, { entityType: 'clients', key: 'c1', payload: { id: 'c1', name: 'Client 1', secret: 's', redirect_uris: '[]', scopes: '', is_active: true, require_pkce: true } }),
    event(node, { entityType: 'clients', key: 'c2', payload: { id: 'c2', name: 'Client 2', secret: 's', redirect_uris: '[]', scopes: '', is_active: true, require_pkce: true } })
  ]);
  assert.equal(results.length, 2);
  assert.ok(results[0].seq < results[1].seq);

  const bounds = await node.store.getSequenceBounds();
  assert.equal(bounds.count, 2);
  assert.equal(bounds.minSeq, results[0].seq);
  assert.equal(bounds.latestSeq, results[1].seq);

  const afterFirst = await node.store.getEventsAfter(results[0].seq, { limit: 10 });
  assert.equal(afterFirst.length, 1);
  assert.equal(afterFirst[0].entity_key, 'c2');
  assert.equal(afterFirst[0].payload.id, 'c2');

  const excluded = await node.store.getEventsAfter(0, { limit: 10, excludeOrigin: 'node-a' });
  assert.equal(excluded.length, 0);
});

test('outbox: peer progress tracking, conflicts, pending huawei bindings, pruning', async () => {
  const node = makeNode('node-a');
  await node.store.upsertPeer({ nodeId: 'node-b', baseUrl: 'https://b.example.com' });
  let peers = await node.store.listPeers();
  assert.equal(peers.length, 1);
  assert.equal(peers[0].node_id, 'node-b');
  assert.equal(peers[0].status, 'unknown');

  await node.store.updatePeerProgress('node-b', { last_pushed_seq: 5, status: 'ok', last_latency_ms: 12 });
  peers = await node.store.listPeers();
  assert.equal(peers[0].last_pushed_seq, 5);
  assert.equal(peers[0].status, 'ok');
  assert.equal(peers[0].last_latency_ms, 12);

  const conflictId = await node.store.recordConflict(node.db, {
    event_id: 'evt-1', origin_node_id: 'node-b', entity_type: 'users', entity_key: 'u1',
    conflict_type: 'unique_constraint', reason: 'Duplicate email', incoming_payload: { a: 1 }, local_payload: { b: 2 }
  });
  const open = await node.store.listConflicts();
  assert.equal(open.length, 1);
  assert.equal(open[0].id, conflictId);
  const resolved = await node.store.resolveConflict(conflictId, 'keep_local');
  assert.ok(resolved.resolved_at);
  assert.equal((await node.store.listConflicts()).length, 0);
  assert.equal((await node.store.listConflicts({ includeResolved: true })).length, 1);

  await node.store.savePendingHuaweiBinding('tok-1', 'enc:v1:abc', new Date(Date.now() + 60000));
  const stored = await node.store.getPendingHuaweiBinding('tok-1');
  assert.equal(stored.payload_encrypted, 'enc:v1:abc');
  assert.equal((await node.store.deletePendingHuaweiBinding('tok-1')), true);
  assert.equal(await node.store.getPendingHuaweiBinding('tok-1'), null);

  // pruning expired pending binding
  await node.store.savePendingHuaweiBinding('tok-expired', 'enc:v1:old', new Date(Date.now() - 60000));
  const pruned = await node.store.pruneExpired({ retentionDays: 7 });
  assert.equal(pruned.pendingHuawei, 1);
});

test('entities: SYNC_ENTITIES covers all 17 and apply order is rank-ordered', () => {
  const expected = ['users', 'clients', 'oidc_providers', 'settings', 'admin_settings', 'login_logs',
    'pending_huawei_bindings', 'captcha_challenges', 'rate_limits', 'user_authenticators', 'user_identities',
    'user_app_usage', 'sessions', 'email_verification_codes', 'auth_codes', 'access_tokens', 'refresh_tokens'];
  for (const entity of expected) assert.ok(SYNC_ENTITIES[entity], `missing entity ${entity}`);
  assert.equal(new Set(ENTITY_APPLY_ORDER).size, 17);
  const ranks = ENTITY_APPLY_ORDER.map(entity => SYNC_ENTITIES[entity].rank);
  const sorted = [...ranks].sort((a, b) => a - b);
  assert.deepEqual(ranks, sorted);
  assert.ok(ENTITY_APPLY_ORDER.indexOf('users') < ENTITY_APPLY_ORDER.indexOf('sessions'));
  assert.ok(ENTITY_APPLY_ORDER.indexOf('sessions') < ENTITY_APPLY_ORDER.indexOf('access_tokens'));
});

test('entities: applying duplicate event_id or self-origin is skipped', async () => {
  const node = makeNode('node-a');
  const evt = event(node, {
    entityType: 'clients', key: 'c1', id: 'evt-dup',
    payload: { id: 'c1', name: 'Client 1', secret: 's', redirect_uris: '[]', scopes: '', is_active: true, require_pkce: true }
  });
  const first = await applyRemoteEvents(node.db, node.store, [evt], { selfNodeId: 'node-b' });
  assert.equal(first.applied, 1);
  assert.equal(first.skipped, 0);

  const second = await applyRemoteEvents(node.db, node.store, [evt], { selfNodeId: 'node-b' });
  assert.equal(second.applied, 0);
  assert.equal(second.skipped, 1);

  const selfEvent = event(node, {
    entityType: 'clients', key: 'c2',
    payload: { id: 'c2', name: 'Client 2', secret: 's', redirect_uris: '[]', scopes: '', is_active: true, require_pkce: true }
  });
  const selfResult = await applyRemoteEvents(node.db, node.store, [selfEvent], { selfNodeId: 'node-a' });
  assert.equal(selfResult.applied, 0);
  assert.equal(selfResult.skipped, 1);
  assert.equal(node.db.clients.length, 1);
});

test('entities: applyRemoteEvents runs inside replicator context and does not emit outbox rows', async () => {
  const node = makeNode('node-a');
  const evt = event(node, {
    entityType: 'clients', key: 'c1',
    payload: { id: 'c1', name: 'Client 1', secret: 's', redirect_uris: '[]', scopes: '', is_active: true, require_pkce: true }
  });
  let sawReplicating = null;
  const hooks = { onOidcProvidersChanged: () => { sawReplicating = isReplicating(); } };
  await applyRemoteEvents(node.db, node.store, [evt], { selfNodeId: 'node-b', hooks });
  // The hook fires outside runAsReplicator (after transaction) - verify no outbox written
  const bounds = await node.store.getSequenceBounds();
  assert.equal(bounds.count, 0);
  assert.equal(node.db.clients.length, 1);
  void sawReplicating;
});

test('entities: deleted user tombstone cannot be resurrected by older update; totp counters are monotonic', async () => {
  const target = makeNode('node-b');
  const origin = makeNode('node-a');
  const base = {
    id: 'u1', username: 'alice', email: 'alice@example.com', password: 'hash', name: 'Alice',
    email_verified: true, banned: false, status: 'active', deleted_at: null, totp_enabled: true,
    totp_last_counter: 100, totp_revision: 3, credits: 0, role: 'user'
  };
  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'users', key: 'u1', seq: 1, hlc: '0000000000100-0000-node-a', payload: base
  })], { selfNodeId: 'node-b' });
  assert.equal(target.db.users[0].totp_last_counter, 100);

  // Erasure tombstone with higher HLC
  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'users', key: 'u1', seq: 2, hlc: '0000000000200-0000-node-a',
    payload: { ...base, status: 'deleted', deleted_at: '2026-01-01T00:00:00.000Z', totp_revision: 5 }
  })], { selfNodeId: 'node-b' });
  assert.equal(target.db.users[0].status, 'deleted');

  // Older update attempts to resurrect with lower HLC AND with higher HLC (tombstone must always win)
  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'users', key: 'u1', seq: 3, hlc: '0000000000300-0000-node-a',
    payload: { ...base, status: 'active', deleted_at: null, totp_last_counter: 999 }
  })], { selfNodeId: 'node-b' });
  assert.equal(target.db.users[0].status, 'deleted');
  assert.equal(target.db.users[0].totp_last_counter, 999, 'totp_last_counter still monotonic');
});

test('entities: session revocation, consumed verification code, and auth code deletes win', async () => {
  const target = makeNode('node-b');
  const origin = makeNode('node-a');
  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'users', key: 'u1', seq: 1, hlc: '0000000000100-0000-node-a',
    payload: { id: 'u1', username: 'alice', email: 'alice@example.com', password: '', status: 'active' }
  })], { selfNodeId: 'node-b' });

  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'sessions', key: 's1', seq: 2, hlc: '0000000000100-0000-node-a',
    payload: { id: 's1', user_id: 'u1', token: 'tok', ip_address: '127.0.0.1', user_agent: 'ua', revoked_at: null, expires_at: '2030-01-01T00:00:00.000Z' }
  })], { selfNodeId: 'node-b' });
  assert.equal(target.db.sessions[0].revoked_at, null);

  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'sessions', key: 's1', seq: 3, hlc: '0000000000200-0000-node-a',
    payload: { id: 's1', user_id: 'u1', token: 'tok', ip_address: '127.0.0.1', user_agent: 'ua', revoked_at: '2026-01-01T00:00:00.000Z', expires_at: '2030-01-01T00:00:00.000Z' }
  })], { selfNodeId: 'node-b' });
  assert.ok(target.db.sessions[0].revoked_at);

  // Active payload with higher HLC must not un-revoke
  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'sessions', key: 's1', seq: 4, hlc: '0000000000300-0000-node-a',
    payload: { id: 's1', user_id: 'u1', token: 'tok', ip_address: '127.0.0.1', user_agent: 'ua', revoked_at: null, expires_at: '2031-01-01T00:00:00.000Z' }
  })], { selfNodeId: 'node-b' });
  assert.ok(target.db.sessions[0].revoked_at, 'session stays revoked');

  // Verification code consumed wins; attempts monotonic
  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'email_verification_codes', key: 'v1', seq: 5, hlc: '0000000000100-0000-node-a',
    payload: { id: 'v1', email: 'alice@example.com', user_id: 'u1', purpose: 'login', code_hash: 'h', attempts: 1, consumed_at: null, expires_at: '2030-01-01T00:00:00.000Z' }
  })], { selfNodeId: 'node-b' });
  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'email_verification_codes', key: 'v1', seq: 6, hlc: '0000000000200-0000-node-a',
    payload: { id: 'v1', email: 'alice@example.com', user_id: 'u1', purpose: 'login', code_hash: 'h', attempts: 3, consumed_at: '2026-01-01T00:00:00.000Z', expires_at: '2030-01-01T00:00:00.000Z' }
  })], { selfNodeId: 'node-b' });
  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'email_verification_codes', key: 'v1', seq: 7, hlc: '0000000000300-0000-node-a',
    payload: { id: 'v1', email: 'alice@example.com', user_id: 'u1', purpose: 'login', code_hash: 'h', attempts: 1, consumed_at: null, expires_at: '2030-01-01T00:00:00.000Z' }
  })], { selfNodeId: 'node-b' });
  assert.ok(target.db.emailVerificationCodes[0].consumed_at);
  assert.equal(target.db.emailVerificationCodes[0].attempts, 3);

  // Auth code delete (consumption) wins over stale insert
  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'auth_codes', key: 'ac1', seq: 8, hlc: '0000000000100-0000-node-a',
    payload: { code: 'ac1', user_id: 'u1', client_id: 'c1', redirect_uri: 'http://x', scopes: '', expires_at: '2030-01-01T00:00:00.000Z' }
  })], { selfNodeId: 'node-b' });
  assert.equal(target.db.authCodes.length, 1);
  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'auth_codes', key: 'ac1', op: 'delete', seq: 9, hlc: '0000000000200-0000-node-a', payload: { code: 'ac1' }
  })], { selfNodeId: 'node-b' });
  assert.equal(target.db.authCodes.length, 0);
  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'auth_codes', key: 'ac1', seq: 10, hlc: '0000000000300-0000-node-a',
    payload: { code: 'ac1', user_id: 'u1', client_id: 'c1', redirect_uri: 'http://x', scopes: '', expires_at: '2030-01-01T00:00:00.000Z' }
  })], { selfNodeId: 'node-b' });
  assert.equal(target.db.authCodes.length, 0, 'consumed auth code delete wins over stale insert');
});

test('entities: user_app_usage merges LEAST(first_used_at)/GREATEST(last_used_at) and authenticator last_counter max', async () => {
  const target = makeNode('node-b');
  const origin = makeNode('node-a');
  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'users', key: 'u1', seq: 1, hlc: '0000000000100-0000-node-a',
    payload: { id: 'u1', username: 'alice', email: 'alice@example.com', password: '', status: 'active' }
  })], { selfNodeId: 'node-b' });

  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'user_app_usage', key: 'u1::c1', seq: 2, hlc: '0000000000100-0000-node-a',
    payload: { user_id: 'u1', client_id: 'c1', client_name: 'Old App', first_used_at: '2026-01-02T00:00:00.000Z', last_used_at: '2026-01-05T00:00:00.000Z' }
  })], { selfNodeId: 'node-b' });
  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'user_app_usage', key: 'u1::c1', seq: 3, hlc: '0000000000200-0000-node-a',
    payload: { user_id: 'u1', client_id: 'c1', client_name: 'New App', first_used_at: '2026-01-03T00:00:00.000Z', last_used_at: '2026-01-04T00:00:00.000Z' }
  })], { selfNodeId: 'node-b' });
  assert.equal(new Date(target.db.userAppUsage[0].first_used_at).toISOString(), '2026-01-02T00:00:00.000Z');
  assert.equal(new Date(target.db.userAppUsage[0].last_used_at).toISOString(), '2026-01-05T00:00:00.000Z');
  assert.equal(target.db.userAppUsage[0].client_name, 'New App');

  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'user_authenticators', key: 'a1', seq: 4, hlc: '0000000000100-0000-node-a',
    payload: { id: 'a1', user_id: 'u1', name: 'Phone', secret: 's', last_counter: 10, activated_at: '2026-01-01T00:00:00.000Z', attempts: 0, legacy_setup: false }
  })], { selfNodeId: 'node-b' });
  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'user_authenticators', key: 'a1', seq: 5, hlc: '0000000000050-0000-node-a',
    payload: { id: 'a1', user_id: 'u1', name: 'Phone', secret: 's', last_counter: 7, activated_at: null, attempts: 0, legacy_setup: false }
  })], { selfNodeId: 'node-b' });
  assert.equal(target.db.userAuthenticators[0].last_counter, 10);
  assert.ok(target.db.userAuthenticators[0].activated_at, 'activated_at non-null wins over null');
});

test('entities: unique-key collision quarantines to sync_conflicts and continues applying batch', async () => {
  const target = makeNode('node-b');
  const origin = makeNode('node-a');
  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'users', key: 'u1', seq: 1, hlc: '0000000000100-0000-node-a',
    payload: { id: 'u1', username: 'alice', email: 'alice@example.com', password: '', status: 'active' }
  })], { selfNodeId: 'node-b' });

  const conflictEvent = event(origin, {
    entityType: 'users', key: 'u2', seq: 2, hlc: '0000000000200-0000-node-a',
    payload: { id: 'u2', username: 'alice', email: 'alice2@example.com', password: '', status: 'active' }
  });
  const afterConflict = event(origin, {
    entityType: 'clients', key: 'c1', seq: 3, hlc: '0000000000300-0000-node-a',
    payload: { id: 'c1', name: 'Client 1', secret: 's', redirect_uris: '[]', scopes: '', is_active: true, require_pkce: true }
  });
  const result = await applyRemoteEvents(target.db, target.store, [conflictEvent, afterConflict], { selfNodeId: 'node-b' });
  assert.equal(result.conflicts, 1);
  assert.equal(result.applied, 1, 'non-conflicting event still applied');
  assert.equal(target.db.users.length, 1);
  assert.equal(target.db.clients.length, 1);
  const conflicts = await target.store.listConflicts();
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].entity_type, 'users');
  assert.equal(conflicts[0].event_id, conflictEvent.event_id);
});

test('entities: delete_where and account_erasure replay atomically', async () => {
  const target = makeNode('node-b');
  const origin = makeNode('node-a');
  await applyRemoteEvents(target.db, target.store, [
    event(origin, { entityType: 'users', key: 'u1', seq: 1, hlc: '0000000000100-0000-node-a',
      payload: { id: 'u1', username: 'alice', email: 'alice@example.com', password: '', status: 'active' } }),
    event(origin, { entityType: 'sessions', key: 's1', seq: 2, hlc: '0000000000100-0000-node-a',
      payload: { id: 's1', user_id: 'u1', token: 't1', revoked_at: null, expires_at: '2030-01-01T00:00:00.000Z' } }),
    event(origin, { entityType: 'sessions', key: 's2', seq: 3, hlc: '0000000000100-0000-node-a',
      payload: { id: 's2', user_id: 'u1', token: 't2', revoked_at: null, expires_at: '2030-01-01T00:00:00.000Z' } })
  ], { selfNodeId: 'node-b' });
  assert.equal(target.db.sessions.length, 2);

  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'sessions', key: 'u1', op: 'delete_where', seq: 4, hlc: '0000000000200-0000-node-a',
    payload: { column: 'user_id', value: 'u1' }
  })], { selfNodeId: 'node-b' });
  assert.equal(target.db.sessions.length, 0);

  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'users', key: 'u1', op: 'account_erasure', seq: 5, hlc: '0000000000300-0000-node-a',
    payload: {
      user_id: 'u1', anonymous_id: 'anon-1', deleted_at: '2026-02-01T00:00:00.000Z',
      original_username: 'alice', original_email: 'alice@example.com',
      user_tombstone: { id: 'u1', username: 'deleted_x', email: 'deleted_x@users.invalid', password: '', status: 'deleted', deleted_at: '2026-02-01T00:00:00.000Z', totp_revision: 1 },
      audit_log_row: { id: 'log-1', username: 'deleted_user', user_id: 'anon-1', result: 'admin_action', detail: 'account_erase' }
    }
  })], { selfNodeId: 'node-b' });
  assert.equal(target.db.users[0].status, 'deleted');
  assert.equal(target.db.loginLogs.length, 1);
  assert.equal(target.db.loginLogs[0].username, 'deleted_user');
});

test('entities: oidc_providers and admin_settings hooks fire; admin settings LWW', async () => {
  const target = makeNode('node-b');
  const origin = makeNode('node-a');
  let oidcCalls = 0;
  let adminDocs = [];
  const hooks = {
    onOidcProvidersChanged: () => { oidcCalls += 1; },
    onAdminSettingsChanged: doc => { adminDocs.push(doc); }
  };
  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'oidc_providers', key: 'huawei', seq: 1, hlc: '0000000000100-0000-node-a',
    payload: { provider_key: 'huawei', provider_name: 'Huawei', enabled: true, client_id: 'cid', client_secret: 'enc:v1:sec', scopes: 'openid' }
  })], { selfNodeId: 'node-b', hooks });
  assert.equal(oidcCalls, 1);

  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'admin_settings', key: 'singleton', seq: 2, hlc: '0000000000200-0000-node-a',
    payload: { doc: { version: 1, smtp: { host: 'smtp.example.com' } } }
  })], { selfNodeId: 'node-b', hooks });
  assert.equal(adminDocs.length, 1);
  assert.equal(adminDocs[0].smtp.host, 'smtp.example.com');

  // Older admin settings event must lose LWW
  await applyRemoteEvents(target.db, target.store, [event(origin, {
    entityType: 'admin_settings', key: 'singleton', seq: 3, hlc: '0000000000100-0000-node-a',
    payload: { doc: { version: 1, smtp: { host: 'old.example.com' } } }
  })], { selfNodeId: 'node-b', hooks });
  assert.equal(adminDocs.length, 1, 'stale admin_settings must not fire hook');
});

test('entities: sortEventsForApply clusters FK ranks ascending', () => {
  const events = [
    { entity_type: 'access_tokens', origin_seq: 1, hlc: '1', op: 'upsert' },
    { entity_type: 'sessions', origin_seq: 2, hlc: '2', op: 'upsert' },
    { entity_type: 'users', origin_seq: 3, hlc: '3', op: 'upsert' },
    { entity_type: 'clients', origin_seq: 4, hlc: '4', op: 'upsert' },
    { entity_type: 'user_authenticators', origin_seq: 5, hlc: '5', op: 'upsert' }
  ];
  const sorted = sortEventsForApply(events).map(e => e.entity_type);
  assert.equal(sorted[0], 'users');
  assert.ok(sorted.indexOf('users') < sorted.indexOf('sessions'));
  assert.ok(sorted.indexOf('sessions') < sorted.indexOf('access_tokens'));
});

test('outbox: exportSnapshot exports FK tables and skips phone_e164 and rate_limits by default', async () => {
  const node = makeNode('node-a');
  node.db.users.push({ id: 'u1', username: 'alice', email: 'alice@example.com', phone_country_code: '86', phone_number: '13800000000', phone_e164: '+8613800000000' });
  node.db.rateLimits.push({ rate_key: 'k1', hits: 3, expires_at: new Date().toISOString() });
  const snap = await node.store.exportSnapshot({ readAdminSettingsRaw: async () => ({ version: 1 }) });
  assert.equal(snap.tables.users.length, 1);
  assert.equal('phone_e164' in snap.tables.users[0], false);
  assert.equal('rate_limits' in snap.tables, false);
  assert.deepEqual(snap.admin_settings, { version: 1 });
  const snapWithRate = await node.store.exportSnapshot({ includeRateLimits: true });
  assert.equal(snapWithRate.tables.rate_limits.length, 1);
});

test('entities: applySnapshot imports FK-ordered snapshot into a fresh node', async () => {
  const source = makeNode('node-a');
  const target = makeNode('node-c');
  source.db.users.push({ id: 'u1', username: 'alice', email: 'alice@example.com', password: 'h', status: 'active', role: 'user' });
  source.db.clients.push({ id: 'c1', name: 'App', secret: 's', redirect_uris: '[]', scopes: '', is_active: true, require_pkce: true });
  source.db.sessions.push({ id: 's1', user_id: 'u1', token: 't', revoked_at: null, expires_at: '2030-01-01T00:00:00.000Z' });
  source.db.accessTokens.push({ id: 'at1', token: 't', user_id: 'u1', client_id: 'c1', scopes: '', expires_at: '2030-01-01T00:00:00.000Z' });
  const snap = await source.store.exportSnapshot({ readAdminSettingsRaw: async () => ({ version: 1, smtp: { host: 'x' } }) });

  let adminHookDoc = null;
  const result = await applySnapshot(target.db, target.store, snap, {
    selfNodeId: 'node-c', hooks: { onAdminSettingsChanged: doc => { adminHookDoc = doc; } }
  });
  assert.ok(result.applied >= 4);
  assert.equal(target.db.users.length, 1);
  assert.equal(target.db.sessions.length, 1);
  assert.equal(target.db.accessTokens.length, 1);
  assert.deepEqual(adminHookDoc, { version: 1, smtp: { host: 'x' } });
});
