# Child 2: Sync Config, HMAC Auth, HTTP Transport & Realtime Engine — Implementation Plan

Assigned Worker: `wBR:p3` (Pi-2)

## Owned Files (Wave 1 Exclusive — DO NOT commit during Wave 1!)
- `services/sync/config.js`
- `services/sync/auth.js`
- `services/sync/transport.js`
- `services/sync/engine.js`
- `config/runtime.js` (add optional `sync` field via `readSyncConfig`, preserving all existing behavior when `SYNC_ENABLED` is unset/`false`)
- `scripts/check-config.js` (validate sync configuration and print safe non-secret summary lines when `SYNC_ENABLED=true`)
- `tests/sync-engine.test.js`

### Explicitly DO NOT Touch in Wave 1
- `server.js`, `db/init.js`, `models/*`, `services/sync/{context,hlc,outbox,entities,capture,routes}.js`, `public/*`, `tests/support/memory-db.js`, `.env.example`

## Ordered Checklist

1. Create `services/sync/config.js` implementing `readSyncConfig(env, { production, jwtSecret })` per parent `design.md` §4.5.
2. Integrate `readSyncConfig` into `config/runtime.js` (`readRuntimeConfig()` returns `sync` object) and `scripts/check-config.js` (report sync enabled/nodeId/peerCount/errors; NEVER print `SYNC_SHARED_SECRET`).
3. Create `services/sync/auth.js` implementing `signSyncRequest` and `createSyncAuthMiddleware` per parent `design.md` §4.6 (HMAC-SHA256, `timingSafeEqual`, ±60s skew, nonce replay cache, optional `SYNC_ALLOWED_IPS`).
4. Create `services/sync/transport.js` implementing `createSyncTransport` per parent `design.md` §4.7 (`pushEvents`, `pullEvents`, `fetchSnapshot`, `fetchStatus`, timeout, error codes).
5. Create `services/sync/engine.js` implementing `createSyncEngine` per parent `design.md` §4.8 (immediate debounced push, per-peer backoff retry, startup & periodic pull catch-up, automatic snapshot fallback, overview projection, clean `stop()`).
6. Write comprehensive unit & loopback tests in `tests/sync-engine.test.js` covering:
   - `readSyncConfig` valid/invalid matrix (short secret, secret === `JWT_SECRET`, placeholder secret, non-HTTPS production peer, duplicate/self peer, disabled no-op).
   - HMAC sign/verify success, tampered body/query/path, wrong secret, stale timestamp, replayed nonce, IP allowlist accept/reject.
   - `SyncEngine` immediate coalesced push, in-flight follow-up batching, offline peer backoff + recovery drain, pull catch-up, snapshot fallback on pruned cursor, clean timer shutdown.
7. Run validation:
   - `node --check services/sync/config.js services/sync/auth.js services/sync/transport.js services/sync/engine.js config/runtime.js scripts/check-config.js`
   - `node --test tests/configuration.test.js tests/sync-engine.test.js`
