'use strict';

/**
 * Sync mutation capture bridge (frozen contract: 12-17-multi-node-sync/design.md §4.9).
 *
 * Global-safe singleton registry attached during bootstrap():
 *   configureCapture({ outboxStore, engine, includeRateLimits, isReplicating })
 *   resetCapture()
 *
 * Inactive (unconfigured / disabled) and replicator-context calls are immediate
 * zero-query no-ops so single-node deployments pay no extra SQL and inbound
 * replay never echoes back into the outbox.
 */

const { AsyncLocalStorage } = require('node:async_hooks');
const context = require('./context');

const deferredStorage = new AsyncLocalStorage();
const suppressedStorage = new AsyncLocalStorage();

let state = {
  outboxStore: null,
  engine: null,
  includeRateLimits: false,
  isReplicating: null,
  active: false
};

function defaultReplicating() {
  try {
    return Boolean(context && typeof context.isReplicating === 'function' && context.isReplicating());
  } catch {
    return false;
  }
}

function configureCapture({ outboxStore, engine, includeRateLimits = false, isReplicating = null } = {}) {
  state = {
    outboxStore: outboxStore || null,
    engine: engine || null,
    includeRateLimits: Boolean(includeRateLimits),
    isReplicating: typeof isReplicating === 'function' ? isReplicating : null,
    active: Boolean(outboxStore && typeof outboxStore.appendEvents === 'function')
  };
  return module.exports;
}

function resetCapture() {
  state = { outboxStore: null, engine: null, includeRateLimits: false, isReplicating: null, active: false };
  return module.exports;
}

function isReplicatingContext() {
  if (state.isReplicating) return Boolean(state.isReplicating());
  return defaultReplicating();
}

function isCaptureActive() {
  if (!state.active || !state.outboxStore) return false;
  if (suppressedStorage.getStore()) return false;
  if (isReplicatingContext()) return false;
  return true;
}

function shouldCapture(entityType) {
  if (entityType === 'rate_limits' && !state.includeRateLimits) return false;
  return true;
}

function serializablePayload(payload) {
  if (payload === null || payload === undefined) return null;
  try {
    return JSON.parse(JSON.stringify(payload, (key, value) => {
      if (value instanceof Date) return value.toISOString();
      return value;
    }));
  } catch {
    return null;
  }
}

function normalizeEntityKey(entityType, key) {
  if (Array.isArray(key)) return key.map(part => String(part ?? '')).join('::');
  return String(key ?? '');
}

function notifyAfterWrite(deferredNotify) {
  const isDeferred = Boolean(deferredNotify || deferredStorage.getStore());
  if (!isDeferred) notifyCommitted();
}

/**
 * Runs `fn` inside a deferred-notify scope: capture emits append outbox rows on
 * the transaction connection but never schedule a push until the caller
 * invokes notifyCommitted() after a successful commit.
 */
function runDeferredNotify(fn) {
  return deferredStorage.run(true, fn);
}

/**
 * Runs `fn` with all capture emits suppressed. Used by atomic transaction
 * services (e.g. account erasure) that emit a single explicit bundle instead
 * of granular per-table events.
 */
function runSuppressed(fn) {
  return suppressedStorage.run(true, fn);
}

function notifyCommitted() {
  const engine = state.engine;
  if (!engine || typeof engine.notifyLocalChange !== 'function') return;
  if (!state.active) return;
  if (isReplicatingContext()) return;
  try {
    engine.notifyLocalChange();
  } catch {
    // Never let notice scheduling break the calling mutation.
  }
}

async function appendAndNotify(db, events, deferredNotify) {
  const outboxStore = state.outboxStore;
  const executor = db || outboxStore?.pool || null;
  if (!outboxStore || typeof outboxStore.appendEvents !== 'function') return [];
  // Outbox stores may implement appendEvents without needing a connection handle
  // (e.g. in-memory test doubles); only require an executor when db is null and
  // the store has no own pool.
  const inserted = await outboxStore.appendEvents(executor, events);
  notifyAfterWrite(deferredNotify);
  return inserted;
}

function stripGeneratedColumns(entityType, payload) {
  if (!payload || typeof payload !== 'object') return payload;
  let result = payload;
  if (entityType === 'users' && 'phone_e164' in result) {
    result = { ...result };
    delete result.phone_e164;
  }
  // Canonical row payloads carry JSON columns as objects (design.md §3.2).
  if (entityType === 'email_verification_codes' && typeof result.pending_context === 'string') {
    try { result = { ...result, pending_context: JSON.parse(result.pending_context) }; } catch { /* keep raw */ }
  }
  if (entityType === 'user_identities' && typeof result.profile === 'string') {
    try { result = { ...result, profile: JSON.parse(result.profile) }; } catch { /* keep raw */ }
  }
  if (['access_tokens', 'refresh_tokens', 'auth_codes'].includes(entityType) && typeof result.scopes === 'string') {
    try { result = { ...result, scopes: JSON.parse(result.scopes) }; } catch { /* keep raw */ }
  }
  return result;
}

function buildUpsertEvent(entityType, row, { txId = null } = {}) {
  const key = normalizeEntityKey(entityType, entityKeyOf(entityType, row));
  return {
    entity_type: entityType,
    entity_key: key,
    op: 'upsert',
    tx_id: txId || null,
    payload: stripGeneratedColumns(entityType, serializablePayload(row))
  };
}

function entityKeyOf(entityType, row) {
  if (entityType === 'user_app_usage') return [row.user_id, row.client_id];
  if (entityType === 'oidc_providers') return row.provider_key;
  if (entityType === 'settings') return row.setting_key;
  if (entityType === 'rate_limits') return row.rate_key;
  if (entityType === 'pending_huawei_bindings') return row.token;
  if (entityType === 'auth_codes') return row.code;
  return row.id;
}

async function emitUpsert(db, entityType, row, { txId = null, deferredNotify = false } = {}) {
  if (!isCaptureActive() || !row || !shouldCapture(entityType)) return [];
  return appendAndNotify(db, [buildUpsertEvent(entityType, row, { txId })], deferredNotify);
}

async function emitDelete(db, entityType, key, { txId = null, deferredNotify = false } = {}) {
  if (!isCaptureActive() || !shouldCapture(entityType)) return [];
  const entityKey = normalizeEntityKey(entityType, key);
  if (!entityKey) return [];
  return appendAndNotify(db, [{
    entity_type: entityType,
    entity_key: entityKey,
    op: 'delete',
    tx_id: txId || null,
    payload: { key: entityKey }
  }], deferredNotify);
}

async function emitDeleteWhere(db, entityType, predicate, { txId = null, deferredNotify = false } = {}) {
  if (!isCaptureActive() || !shouldCapture(entityType) || !predicate || !predicate.column) return [];
  return appendAndNotify(db, [{
    entity_type: entityType,
    entity_key: `${predicate.column}:${normalizeEntityKey(entityType, predicate.value)}`,
    op: 'delete_where',
    tx_id: txId || null,
    payload: { column: predicate.column, value: predicate.value }
  }], deferredNotify);
}

async function emitBatch(db, events, { deferredNotify = false } = {}) {
  if (!isCaptureActive()) return [];
  const list = Array.isArray(events) ? events : [events];
  const filtered = [];
  for (const raw of list) {
    if (!raw || !raw.entity_type) continue;
    if (!shouldCapture(raw.entity_type)) continue;
    filtered.push({
      entity_type: raw.entity_type,
      entity_key: normalizeEntityKey(raw.entity_type, raw.entity_key ?? entityKeyOf(raw.entity_type, raw.payload || {})),
      op: raw.op || 'upsert',
      tx_id: raw.tx_id ?? null,
      payload: stripGeneratedColumns(raw.entity_type, serializablePayload(raw.payload ?? null))
    });
  }
  if (filtered.length === 0) return [];
  return appendAndNotify(db, filtered, deferredNotify);
}

async function emitAdminSettings(encryptedDoc, { db = null, deferredNotify = false } = {}) {
  if (!isCaptureActive()) return [];
  const doc = serializablePayload(encryptedDoc);
  if (!doc) return [];
  const event = {
    entity_type: 'admin_settings',
    entity_key: 'singleton',
    op: 'upsert',
    tx_id: null,
    payload: doc
  };
  return appendAndNotify(db, [event], deferredNotify);
}

function createCaptureHooks(database) {
  return {
    upsert: (entityType, row, options = {}) => emitUpsert(database, entityType, row, options),
    delete: (entityType, key, options = {}) => emitDelete(database, entityType, key, options),
    deleteWhere: (entityType, predicate, options = {}) => emitDeleteWhere(database, entityType, predicate, options),
    batch: (events, options = {}) => emitBatch(database, events, options),
    adminSettings: (doc, options = {}) => emitAdminSettings(doc, options),
    notifyCommitted
  };
}

module.exports = {
  configureCapture,
  resetCapture,
  isCaptureActive,
  emitUpsert,
  emitDelete,
  emitDeleteWhere,
  emitBatch,
  notifyCommitted,
  emitAdminSettings,
  createCaptureHooks,
  runDeferredNotify,
  runSuppressed
};
