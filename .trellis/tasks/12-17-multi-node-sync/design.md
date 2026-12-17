# Multi-Node Bidirectional API Sync — Frozen Technical Design & Contracts

This document is the **single authoritative interface contract** for all 4 parallel Pi workers (`wBR:p2`, `wBR:p3`, `wBR:p4`, `wBR:p5`). Do NOT deviate from exported function names, payload schemas, HTTP routes, or DB column names without updating this document first.

---

## 1. Architecture Overview

```
Node A (Local MySQL A)                          Node B (Local MySQL B)
┌──────────────────────────────────┐            ┌──────────────────────────────────┐
│ Models / Services / server.js    │            │ /internal/sync/events (POST/GET) │
│   └─► capture.record*(db, ...)   │            │ /internal/sync/snapshot (GET)    │
│         ├─► sync_outbox (TX)     │            │ /internal/sync/status (GET)      │
│         └─► engine.notifyChange()│            │         │                        │
│                   │              │  HTTPS +   │         ▼                        │
│      SyncEngine (25ms coalesce)  ├─HMAC-SHA256┼─► auth.verifyMiddleware()        │
│      - Push Worker (immediate)   │  Push/Pull │         ▼                        │
│      - Retry Backoff Queue       │◄───────────┤   runAsReplicator(() => {        │
│      - Pull Catch-up (15s/boot)  │            │     entities.applyBatch(db, ...) │
│      - Snapshot Bootstrap        │            │     cacheHooks.onApplied(...)    │
└──────────────────────────────────┘            │   })                             │
                                                └──────────────────────────────────┘
```

### Core Invariants
1. **Transactional Outbox**: Every mutation writes its change record into `sync_outbox` on the same DB connection/transaction whenever a transaction is active; `notifyLocalChange()` fires only **after** the write/commit completes.
2. **Loop-Proof Replay**: Inbound replay executes inside `syncContext.runAsReplicator(fn)`. `capture.*` checks `syncContext.isReplicating()` and becomes an immediate no-op—remote writes NEVER generate new outbox rows.
3. **Full-Row State Events**: Outbox events carry canonical serialized row payloads (never raw SQL strings), enabling deterministic FK-ordered upsert/delete replay and conflict resolution across independent MySQL instances.
4. **Shared Crypto Prerequisite**: Cluster nodes share identical `JWT_SECRET` and `OIDC_SIGNING_KEY_FILE` via deployment config, plus a distinct `SYNC_SHARED_SECRET` for sync API HMAC signing.

---

## 2. Database Schema (`db/init.js`, `SCHEMA_VERSION = 9`)

Add 5 new tables (idempotent `CREATE TABLE IF NOT EXISTS`) and bump `SCHEMA_VERSION` from `8` to `9` (update `tests/schema.test.js` accordingly).

```sql
CREATE TABLE IF NOT EXISTS sync_outbox (
  seq BIGINT AUTO_INCREMENT PRIMARY KEY,
  event_id VARCHAR(64) NOT NULL UNIQUE,
  origin_node_id VARCHAR(64) NOT NULL,
  hlc VARCHAR(96) NOT NULL,
  tx_id VARCHAR(64) DEFAULT NULL,
  entity_type VARCHAR(48) NOT NULL,
  entity_key VARCHAR(255) NOT NULL,
  op VARCHAR(24) NOT NULL,
  payload JSON DEFAULT NULL,
  created_at DATETIME(3) NOT NULL,
  INDEX idx_sync_outbox_created (created_at),
  INDEX idx_sync_outbox_entity (entity_type, entity_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sync_applied_events (
  event_id VARCHAR(64) PRIMARY KEY,
  origin_node_id VARCHAR(64) NOT NULL,
  origin_seq BIGINT NOT NULL DEFAULT 0,
  hlc VARCHAR(96) NOT NULL,
  applied_at DATETIME(3) NOT NULL,
  INDEX idx_sync_applied_origin (origin_node_id, origin_seq),
  INDEX idx_sync_applied_at (applied_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sync_peers (
  node_id VARCHAR(64) PRIMARY KEY,
  base_url VARCHAR(512) NOT NULL,
  last_pushed_seq BIGINT NOT NULL DEFAULT 0,
  last_pulled_seq BIGINT NOT NULL DEFAULT 0,
  status VARCHAR(24) NOT NULL DEFAULT 'unknown',
  consecutive_failures INT NOT NULL DEFAULT 0,
  last_latency_ms INT DEFAULT NULL,
  last_error VARCHAR(512) DEFAULT NULL,
  last_seen_at DATETIME(3) DEFAULT NULL,
  updated_at DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sync_conflicts (
  id VARCHAR(36) PRIMARY KEY,
  event_id VARCHAR(64) NOT NULL,
  origin_node_id VARCHAR(64) NOT NULL,
  entity_type VARCHAR(48) NOT NULL,
  entity_key VARCHAR(255) NOT NULL,
  conflict_type VARCHAR(48) NOT NULL,
  reason VARCHAR(512) NOT NULL,
  incoming_payload JSON DEFAULT NULL,
  local_payload JSON DEFAULT NULL,
  resolved_at DATETIME(3) DEFAULT NULL,
  resolution VARCHAR(32) DEFAULT NULL,
  created_at DATETIME(3) NOT NULL,
  INDEX idx_sync_conflicts_open (resolved_at, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pending_huawei_bindings (
  token VARCHAR(128) PRIMARY KEY,
  payload_encrypted TEXT NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  INDEX idx_pending_huawei_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

> `tests/support/memory-db.js` MUST support all 5 tables (including `AUTO_INCREMENT` `seq` on `sync_outbox`, `UNIQUE(event_id)`, and `ON DUPLICATE KEY UPDATE` / `INSERT IGNORE` semantics used by `outbox.js` and `entities.js`).

---

## 3. Synced Entity Registry & Deterministic Conflict Rules (`services/sync/entities.js`)

### 3.1 Entity Table & FK Apply Order

Apply order rank ensures parent rows always exist before child FK rows during both batch apply and full snapshot import:

| Rank | `entity_type` | Table / Store | Primary Key | Writable Columns / Notes | Conflict Rule |
| --- | --- | --- | --- | --- | --- |
| 0 | `users` | `users` | `id` | Exclude generated `phone_e164`! | `status='deleted'` tombstone ALWAYS wins; `totp_last_counter` & `totp_revision` monotonic MAX; other columns LWW by `hlc`; `ER_DUP_ENTRY` on `username`/`email`/`phone_e164` quarantined into `sync_conflicts` |
| 0 | `clients` | `clients` | `id` | all columns | LWW by `hlc` |
| 0 | `oidc_providers` | `oidc_providers` | `provider_key` | all columns | LWW by `hlc`; triggers `onOidcProvidersChanged` cache hook |
| 0 | `settings` | `settings` | `setting_key` | all columns | LWW by `hlc` |
| 0 | `admin_settings` | `data/admin-settings.json` | `'singleton'` | `{ version: 1, smtp?, turnstile?, phoneAuth? }` (already `enc:v1:` encrypted) | LWW by `hlc` (stored timestamp/hlc metadata in `settings` key `__sync_admin_settings_hlc`); triggers `onAdminSettingsChanged` hook |
| 0 | `login_logs` | `login_logs` | `id` | all columns | Insert/upsert; erasure pseudonymization (`username='deleted_user'`) wins over un-anonymized row |
| 0 | `pending_huawei_bindings` | `pending_huawei_bindings` | `token` | all columns | Delete wins over stale insert; otherwise LWW |
| 0 | `captcha_challenges` | `captcha_challenges` | `id` | all columns | Delete (consumed) wins over stale insert |
| 0 | `rate_limits` | `rate_limits` | `rate_key` | all columns (only emitted when `SYNC_INCLUDE_RATE_LIMITS=true`) | `hits = GREATEST(local, incoming)` if same window else latest `expires_at` |
| 1 | `user_authenticators` | `user_authenticators` | `id` | all columns | `last_counter` monotonic MAX; `activated_at` non-null wins over null; otherwise LWW |
| 1 | `user_identities` | `user_identities` | `id` | all columns | LWW by `hlc`; unique-subject `ER_DUP_ENTRY` quarantined into `sync_conflicts` |
| 1 | `user_app_usage` | `user_app_usage` | `user_id::client_id` | all columns | `first_used_at = LEAST(...)`, `last_used_at = GREATEST(...)`, latest `client_name` |
| 1 | `sessions` | `sessions` | `id` | all columns | `revoked_at IS NOT NULL` ALWAYS wins over active; `expires_at` LWW if both active |
| 1 | `email_verification_codes` | `email_verification_codes` | `id` | all columns | `consumed_at IS NOT NULL` ALWAYS wins; `attempts = GREATEST(...)` |
| 2 | `auth_codes` | `auth_codes` | `code` | all columns | Delete (consumed) ALWAYS wins over stale insert |
| 2 | `access_tokens` | `access_tokens` | `id` | all columns | Delete/revoke wins; otherwise upsert |
| 2 | `refresh_tokens` | `refresh_tokens` | `id` | all columns | Delete/revoke wins; otherwise upsert |

### 3.2 Supported Event Operations (`op`)

- `'upsert'`: `payload` is the full canonical row object (dates serialized as ISO-8601 UTC strings, JSON columns as objects).
- `'delete'`: `payload` is `{ key }` (single-row delete by PK).
- `'delete_where'`: scoped bulk delete for cascade/cleanup operations:
  - `{ column: 'user_id' | 'client_id' | 'email_purpose', value }` (e.g., `revokeByUser`, `revokeByClient`, `deleteByUser`).
- `'account_erasure'`: atomic multi-table bundle `{ user_id, anonymous_id, deleted_at, user_tombstone, audit_log_row, original_username, original_email }` applied inside a single local transaction so erasure pseudonymization is 100% consistent across nodes.

---

## 4. Frozen Module Interfaces

### 4.1 `services/sync/context.js` (Owner: `wBR:p2`)
```js
module.exports = {
  runAsReplicator(fn),   // AsyncLocalStorage.run({ replicating: true }, fn)
  isReplicating()        // boolean
};
```

### 4.2 `services/sync/hlc.js` (Owner: `wBR:p2`)
```js
// HLC string format: `${String(ms).padStart(13, '0')}-${String(counter).padStart(4, '0')}-${nodeId}`
module.exports = {
  createHlc(nodeId, nowFn = () => Date.now()), // returns { tick(), receive(remoteHlc), current() }
  compareHlc(a, b),                            // -1 | 0 | 1
  parseHlc(str)                                // { ms, counter, nodeId } | null
};
```

### 4.3 `services/sync/outbox.js` (Owner: `wBR:p2`)
```js
function createOutboxStore(pool, { nodeId, hlc }) {
  return {
    async appendEvents(dbOrPool, events),             // returns inserted rows [{ seq, event_id, origin_node_id, hlc, ... }]
    async getEventsAfter(afterSeq, { limit = 200, excludeOrigin = null } = {}),
    async getSequenceBounds(),                        // { minSeq, latestSeq, count }
    async isEventApplied(db, eventId),                // boolean
    async markEventApplied(db, { eventId, originNodeId, originSeq, hlc }),
    async upsertPeer(peerConfig),                     // ensures peer row exists
    async listPeers(),                                // PeerStatus[]
    async updatePeerProgress(nodeId, patch),          // updates last_pushed_seq, last_pulled_seq, status, latency, error, last_seen_at
    async recordConflict(db, conflict),               // inserts sync_conflicts row
    async listConflicts({ includeResolved = false, limit = 100 } = {}),
    async resolveConflict(id, resolution),            // marks resolved_at + resolution
    async pruneExpired({ retentionDays = 7 } = {}),   // prunes old sync_outbox / sync_applied_events / expired pending_huawei_bindings
    async exportSnapshot({ includeRateLimits = false, readAdminSettingsRaw } = {}),
    async getPendingHuaweiBinding(token),
    async savePendingHuaweiBinding(token, payloadEncrypted, expiresAt),
    async deletePendingHuaweiBinding(token)
  };
}
module.exports = { createOutboxStore };
```

### 4.4 `services/sync/entities.js` (Owner: `wBR:p2`)
```js
module.exports = {
  SYNC_ENTITIES,          // Frozen metadata map for all 17 entities (rank, table, pk, columns)
  ENTITY_APPLY_ORDER,     // Array of entity_types sorted by FK rank ascending
  sortEventsForApply(events),
  async applyRemoteEvents(pool, outboxStore, events, { selfNodeId, hooks = {} }),
  // hooks: { onOidcProvidersChanged?, onAdminSettingsChanged?(encryptedDoc), onPendingHuaweiChanged? }
  // returns { applied: number, skipped: number, conflicts: number, maxOriginSeqByNode: Record<string, number> }
  async applySnapshot(pool, outboxStore, snapshot, { selfNodeId, hooks = {} })
  // imports full FK-ordered snapshot inside replicator context & updates peer cursor watermark
};
```

### 4.5 `services/sync/config.js` (Owner: `wBR:p3`)
Environment variables (all optional unless `SYNC_ENABLED=true`):
- `SYNC_ENABLED=false` (`true` | `false`)
- `SYNC_NODE_ID=` (required when enabled; `^[a-zA-Z0-9._-]{1,64}$`)
- `SYNC_SHARED_SECRET=` (required when enabled; ≥32 bytes, ≥10 unique chars, rejects placeholders, MUST NOT equal `JWT_SECRET`)
- `SYNC_PEERS=` (comma-separated `nodeId=https://host:port` pairs, e.g. `node-b=https://sso-b.example.com,node-c=https://sso-c.example.com`; non-loopback peers MUST use `https://` when `NODE_ENV=production`; rejects self `nodeId` or duplicate `nodeId`)
- `SYNC_ALLOWED_IPS=` (optional comma-separated IP/CIDR allowlist for `/internal/sync/*`)
- `SYNC_PUSH_DEBOUNCE_MS=25` (integer `0..5000`)
- `SYNC_PULL_INTERVAL_MS=15000` (integer `1000..300000`)
- `SYNC_REQUEST_TIMEOUT_MS=5000` (integer `500..60000`)
- `SYNC_OUTBOX_RETENTION_DAYS=7` (integer `1..90`)
- `SYNC_INCLUDE_RATE_LIMITS=false` (`true` | `false`)

```js
module.exports = { readSyncConfig(env = process.env, { production, jwtSecret } = {}) };
// returns { enabled, nodeId, sharedSecret, peers: [{ nodeId, baseUrl }], allowedIps, pushDebounceMs, pullIntervalMs, requestTimeoutMs, outboxRetentionDays, includeRateLimits }
```

### 4.6 `services/sync/auth.js` (Owner: `wBR:p3`)
Wire signature headers:
- `X-Sync-Node-Id`: sender `nodeId`
- `X-Sync-Timestamp`: unix epoch ms string
- `X-Sync-Nonce`: 16-byte random hex string
- `X-Sync-Signature`: lowercase hex `HMAC-SHA256(sharedSecret, `${method.toUpperCase()}\n${originalPathWithQuery}\n${timestamp}\n${nonce}\n${sha256Hex(rawBodyBuffer)}`)`

```js
module.exports = {
  signSyncRequest({ method, pathWithQuery, rawBody, nodeId, sharedSecret, timestamp, nonce }),
  createSyncAuthMiddleware({ config, nowFn, replayWindowMs = 60000 })
  // verifies SYNC_ENABLED, optional SYNC_ALLOWED_IPS, headers, timestamp skew, nonce uniqueness, timingSafeEqual HMAC
};
```

### 4.7 `services/sync/transport.js` (Owner: `wBR:p3`)
```js
module.exports = {
  createSyncTransport({ config, fetchImpl = globalThis.fetch })
  // returns { pushEvents(peer, payload), pullEvents(peer, { afterSeq, limit, excludeOrigin }), fetchSnapshot(peer), fetchStatus(peer) }
};
```

### 4.8 `services/sync/engine.js` (Owner: `wBR:p3`)
```js
module.exports = {
  createSyncEngine({ pool, config, outboxStore, transport, applyRemoteEvents, applySnapshot, hooks })
  // returns {
  //   start(),                       // seeds sync_peers, triggers initial pull catch-up, starts pull & prune timers
  //   stop(),                        // clears timers, aborts in-flight work cleanly
  //   notifyLocalChange(),           // schedules coalesced immediate push (pushDebounceMs) to all peers
  //   pushToPeer(nodeId),            // drains unacked outbox batches to peer (returns { pushed, ackedSeq, error? })
  //   pullFromPeer(nodeId),          // pulls missed events; if after_seq < peer.min_seq triggers automatic snapshot fallback
  //   resyncFromPeer(nodeId),        // explicit full snapshot pull & apply
  //   getOverview()                  // { enabled, nodeId, latestSeq, minSeq, outboxCount, openConflicts, peers }
  // }
};
```

### 4.9 `services/sync/capture.js` (Owner: `wBR:p4`)
```js
// Global-safe singleton registry attached during bootstrap() (no-op when disabled or inside runAsReplicator()).
module.exports = {
  configureCapture({ outboxStore, engine, includeRateLimits = false }),
  resetCapture(),
  isCaptureActive(),
  async emitUpsert(db, entityType, row, { txId = null } = {}),
  async emitDelete(db, entityType, key, { txId = null } = {}),
  async emitDeleteWhere(db, entityType, predicate, { txId = null } = {}),
  async emitBatch(db, events, { deferredNotify = false } = {}),
  notifyCommitted(),
  async emitAdminSettings(encryptedDoc),
  createCaptureHooks() // helper for models/services
};
```
> **Crucial transaction rule**: Inside explicit transactions (`account-erasure.js`, `account-merge.js`, `oidc-account-merge.js`, `withActiveAccount`), pass the transaction `connection` as `db` with `{ deferredNotify: true }`, and call `capture.notifyCommitted()` immediately **after** `await connection.commit()` succeeds! If the transaction rolls back, outbox rows roll back automatically and no push fires!

### 4.10 `services/sync/routes.js` (Owner: `wBR:p4`)
```js
module.exports = {
  createInternalSyncRouter({ config, outboxStore, engine, applyRemoteEvents, hooks, authMiddleware, schemaVersion }),
  // Mounts on /internal/sync (NOTE: must capture rawBody Buffer for HMAC verification!)
  //   POST /events    — body: { sender_node_id, events: [...] } -> { ok: true, applied, skipped, conflicts, acked_seq }
  //   GET  /events    — query: after_seq, limit (1..500), exclude_origin -> { node_id, min_seq, latest_seq, has_more, events }
  //   GET  /snapshot  — -> { node_id, schema_version, watermark_seq, generated_at, tables, admin_settings }
  //   GET  /status    — -> { node_id, schema_version, min_seq, latest_seq, outbox_count, open_conflicts, server_time }
  createAdminSyncRouter({ engine, outboxStore, requireAdmin, requireCsrf })
  // Mounts on /api/admin/sync
  //   GET  /overview
  //   POST /peers/:nodeId/push
  //   POST /peers/:nodeId/pull
  //   POST /peers/:nodeId/resync
  //   GET  /conflicts
  //   POST /conflicts/:id/resolve   — body: { resolution: 'keep_local' | 'dismissed' }
};
```
> **Body limit & rawBody**: `/internal/sync/events` uses dedicated `express.json({ limit: '5mb', verify: (req, _res, buf) => { req.rawBody = buf; } })` and is listed in `MACHINE_ENDPOINTS` / exempt from browser CSRF because it uses HMAC-SHA256 node auth.

### 4.11 Admin SPA View (`public/js/admin/pages/sync.js`, Owner: `wBR:p5`)
- Route: `/admin/sync` (nav item under `admin.nav.section_operations`, icon `sync`, key `admin.nav.sync`).
- Follows `.trellis/spec/frontend/surface-guidelines.md`: MD3 corners (4/8/12/16px), no gradients/glows, `PageHead` + `.admin-stat-grid` + `.admin-table-panel`, action results in `#statusBar` only.
- Displays:
  - Disabled banner when `overview.enabled === false` with operator hint (`SYNC_ENABLED=true`, `SYNC_NODE_ID`, `SYNC_PEERS`).
  - Local node stats (`Node ID`, `Outbox Seq`, `Connected Peers`, `Open Conflicts`).
  - Peer ledger table (`node_id`, `base_url`, `status`, `last_pushed_seq`, `last_pulled_seq`, `latency`, `last_error`) with row buttons: `Push`, `Pull`, `Full Resync` (confirmation dialog for Full Resync).
  - Conflicts table (`entity_type`, `entity_key`, `conflict_type`, `origin_node_id`, `reason`, `created_at`) with `Resolve` button.

---

## 5. Strict File Ownership Matrix (Zero Collision in Shared Workspace)

All 4 Pi workers (`wBR:p2..p5`) share `D:\MyNewWebProjects\azurekiln-oauth2` on branch `feat/multi-node-sync`. **NO two workers may edit the same file in Wave 1!**

| Worker | Child Task | Exclusive Files (Wave 1) | Explicitly DO NOT Touch in Wave 1 |
| --- | --- | --- | --- |
| **`wBR:p2`** | `12-17-sync-storage-and-entities` | Wave 0: commit existing dirty docs to `main` & branch `feat/multi-node-sync`.<br>Wave 1: `services/sync/context.js`, `services/sync/hlc.js`, `services/sync/entities.js`, `services/sync/outbox.js`, `db/init.js`, `tests/support/memory-db.js`, `tests/schema.test.js`, `tests/sync-storage.test.js` | `server.js`, `models/*`, `services/account-*.js`, `config/runtime.js`, `public/*`, `.env.example`, `docs/*` |
| **`wBR:p3`** | `12-17-sync-engine-and-transport` | `services/sync/config.js`, `services/sync/auth.js`, `services/sync/transport.js`, `services/sync/engine.js`, `config/runtime.js`, `scripts/check-config.js`, `tests/sync-engine.test.js` | `server.js`, `db/init.js`, `models/*`, `public/*`, `tests/support/memory-db.js` |
| **`wBR:p4`** | `12-17-sync-api-and-capture` | `services/sync/capture.js`, `services/sync/routes.js`, `models/*.js` (all 13 models), `services/account-erasure.js`, `services/account-merge.js`, `services/oidc-account-merge.js`, `tests/sync-routes.test.js` | `server.js`, `db/init.js`, `config/runtime.js`, `public/*`, `tests/support/memory-db.js` |
| **`wBR:p5`** | `12-17-sync-admin-ui-and-ops` | `public/js/admin/pages/sync.js`, `public/js/admin/main.js`, `public/js/shared/i18n.js`, `views/admin/index.html` (cache-bust bump only), `.env.example`, `docs/MULTI_NODE_SYNC.md`, `.trellis/spec/backend/multi-node-sync.md`, `.trellis/spec/backend/index.md`, `tests/sync-ui-config.test.js` | `server.js`, `db/init.js`, `models/*`, `services/sync/*`, `config/runtime.js`, `tests/support/memory-db.js` |

### Wave 2 (Single-Owner Integration — `wBR:p2` ONLY after Wave 1 all green)
- `server.js` (mount `/internal/sync`, `/api/admin/sync`, bootstrap `SyncEngine` + `configureCapture`, wire `settings`/`adminSettingsStore.save`/`pendingHuaweiBindings` capture & cache invalidation hooks, extend `services/admin-settings.js` with `saveRawEncrypted`/`loadRawEncrypted` if needed).
- `tests/sync-e2e-cluster.test.js` (real 2-node and 3-node loopback HTTP bidirectional sync tests covering AC1–AC7).
- Full gate: `npm run check`, `npm run build:deploy`, `npm run check:browser` (if Chromium present).
