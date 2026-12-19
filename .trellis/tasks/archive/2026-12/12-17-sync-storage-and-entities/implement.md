# Child 1: Sync Storage Schema, HLC, Entities & Outbox — Implementation Plan

Assigned Worker: `wBR:p2` (Pi-1)

## Owned Files

### Wave 0 (Run FIRST before Wave 1 starts)
- Stage and commit ONLY the pre-existing dirty docs onto `main`:
  - `.trellis/spec/frontend/surface-guidelines.md`
  - `.trellis/tasks/11-02-gateway-compliance-w4/`
  - `.trellis/tasks/11-02-gateway-container-ci/`
  - `docs/compliance/`
  - Commit message: `chore(docs): record compliance tasks and admin SPA surface guidelines` (NO Co-Authored-By!)
- Create and check out branch `feat/multi-node-sync` from clean `main`.

### Wave 1 Exclusive Files (DO NOT commit during Wave 1; shared index!)
- `services/sync/context.js`
- `services/sync/hlc.js`
- `services/sync/outbox.js`
- `services/sync/entities.js`
- `db/init.js`
- `tests/support/memory-db.js`
- `tests/schema.test.js`
- `tests/sync-storage.test.js`

### Explicitly DO NOT Touch in Wave 1
- `server.js`, `models/*`, `services/account-*.js`, `services/admin-settings.js`, `config/runtime.js`, `scripts/check-config.js`, `public/*`, `.env.example`, `docs/*`

## Wave 1 Checklist

1. Create `services/sync/context.js` with `AsyncLocalStorage` (`runAsReplicator`, `isReplicating`).
2. Create `services/sync/hlc.js` with `createHlc`, `compareHlc`, `parseHlc`.
3. Update `db/init.js`: bump `SCHEMA_VERSION = 9`, add 5 `CREATE TABLE IF NOT EXISTS` definitions (`sync_outbox`, `sync_applied_events`, `sync_peers`, `sync_conflicts`, `pending_huawei_bindings`), execute them in `initDatabase({ initializeSchema: true })`.
4. Update `tests/schema.test.js` to assert `SCHEMA_VERSION === 9` and verify all 5 new sync tables are created during `initializeSchema: true`.
5. Extend `tests/support/memory-db.js` to support all 5 new tables (CRUD, `AUTO_INCREMENT` `seq`, `UNIQUE(event_id)`, transaction snapshot/merge/rollback).
6. Create `services/sync/outbox.js` implementing exact contract in parent `design.md` §4.3.
7. Create `services/sync/entities.js` implementing exact contract in parent `design.md` §3 & §4.4 (all 17 entities, FK ordering, conflict rules, `account_erasure`, snapshot import, `ER_DUP_ENTRY` quarantine, cache hooks).
8. Write thorough unit tests in `tests/sync-storage.test.js` covering HLC ordering/skew, replicator suppression, outbox bounds/pruning, dedup, FK order, tombstone/revocation/monotonic counter protection, conflict quarantine, and snapshot round-trip.
9. Run `node --test tests/schema.test.js tests/sync-storage.test.js`.

## Wave 2 Checklist (ONLY after Coordinator confirms Wave 1 all 4 Pi complete)

1. Add `loadRawEncrypted()` / `saveRawEncrypted(doc)` to `services/admin-settings.js` (keeping existing `load()` / `save()` and `0o600` atomic rename contract intact).
2. Wire `server.js`:
   - Read sync config via `readSyncConfig(process.env, { production: RUNTIME.production, jwtSecret: JWT_SECRET })`.
   - Exempt `/internal/sync/*` from browser CSRF/origin guard (already HMAC-authenticated; add to machine/internal exemption).
   - Mount `createInternalSyncRouter` on `/internal/sync` and `createAdminSyncRouter` on `/api/admin/sync`.
   - In `bootstrap()`: initialize `hlc`, `outboxStore`, `transport`, `syncEngine`, `configureCapture`; wire cache reload hooks (`refreshOidcProvidersFromDatabase`, `reloadAdminSettingsFromEncryptedDoc`); migrate `pendingHuaweiBindings` persistence through `outboxStore` while preserving `__pendingHuaweiBindings` compatibility; capture `settings` upserts (`server.js:357`) and `adminSettingsStore.save()` calls (`L6028/6062/6468`); start `syncEngine` when enabled; call `syncEngine.stop()` + `resetCapture()` in `service.close()`.
3. Write `tests/sync-e2e-cluster.test.js` verifying AC1–AC7 with real loopback multi-node `bootstrap()` instances on separate `createMemoryPool()` databases.
4. Run full verification: `npm run check`, `npm run build:deploy`.
5. Stage and commit cleanly on `feat/multi-node-sync` (Conventional Commits, NO AI trailers).
