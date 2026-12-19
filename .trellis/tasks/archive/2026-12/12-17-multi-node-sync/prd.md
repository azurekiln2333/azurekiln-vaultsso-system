# Multi-Node Bidirectional API Sync — PRD

## Goal

Enable multiple independently deployed `azurekiln-oauth2` gateway nodes—each running its own local MySQL database ("one machine, one MySQL")—to stay synchronized via a secure bidirectional HTTP API so that any data or configuration change on one node propagates immediately to all peer nodes and recovers automatically after restarts or network partitions.

## Confirmed Facts

- Production runtime is Node 24 + Express 4 + MySQL 8.4 (`db/init.js`, currently `SCHEMA_VERSION = 8`).
- Full isolated test suite (`npm run check`) runs against `tests/support/memory-db.js` with loopback-only fetch egress guard (`tests/support/fixture.js`).
- 16 existing tables hold ~95% of gateway state; remaining node-local mutable state is `data/admin-settings.json` (`services/admin-settings.js`), `OIDC_PROVIDERS` memory cache (`server.js:662`), and `pendingHuaweiBindings` memory `Map` (`server.js:73`).
- All nodes in a cluster MUST share identical `JWT_SECRET` and `OIDC_SIGNING_KEY_FILE` (plus optional `OIDC_PREVIOUS_JWKS_FILE`) via operator deployment so encrypted DB fields (`totp_secret`, encrypted admin settings) and RS256 ID tokens verify identically across nodes.
- Single-node deployments MUST remain 100% backward-compatible with `SYNC_ENABLED=false` (default).
- Existing dirty documentation files in the workspace (`.trellis/spec/frontend/surface-guidelines.md`, `.trellis/tasks/11-02-*`, `docs/compliance/`) MUST be committed cleanly onto `main` by the assigned Pi worker (not the coordinator) before branching `feat/multi-node-sync`.

## Requirements

### R1. Independent Per-Machine MySQL Bidirectional Sync
- Each node writes to its own local MySQL database and appends structured change events into a local transactional outbox (`sync_outbox`).
- Every node can both send (`Push` / serve `Pull`) and receive (`POST /internal/sync/events`) changes from N peer nodes (2-node, 3-node, or mesh topologies).

### R2. Immediate Propagation on Change + Guaranteed Convergence
- Any committed local mutation MUST trigger an immediate coalesced push (default debounce `25ms`, configurable) to all configured peers over `/internal/sync/events`.
- Failed pushes MUST retry with bounded exponential backoff without losing events.
- Nodes MUST also run periodic and startup cursor-based pull catch-up (`GET /internal/sync/events`) so peers recovering from downtime or dropped pushes converge automatically.
- Nodes joining cold or falling behind outbox retention MUST be able to bootstrap via full FK-ordered snapshot (`GET /internal/sync/snapshot`).

### R3. Complete State Coverage ("All Information Synced")
- All core identity, configuration, auth, and audit entities MUST synchronize:
  - Tier 1 (Core): `users`, `clients`, `oidc_providers`, `settings`, `user_authenticators`, `user_identities`, `user_app_usage`, `login_logs`, `admin_settings` (`smtp`/`turnstile`/`phoneAuth` ciphertext + immediate local file & memory reload).
  - Tier 2 (Active Auth Flows): `sessions`, `access_tokens`, `refresh_tokens`, `auth_codes`, `email_verification_codes` (including `phone_*` challenges), `pending_huawei_bindings` (migrated from single-node memory `Map`), `captcha_challenges`.
  - Tier 3 (Opt-in High-Frequency): `rate_limits` controlled by `SYNC_INCLUDE_RATE_LIMITS` (default `false` to prevent high-frequency traffic amplification, toggleable to `true` when strict cluster rate-limit sharing is desired).
- Replaying remote `oidc_providers` or `admin_settings` events MUST immediately refresh the receiving node's in-memory caches (`OIDC_PROVIDERS`, `adminSettingsOverrides`, `turnstileSettings`, SMTP `transporter`, `phoneAuth`).

### R4. Loop Prevention, Idempotency & Deterministic Conflict Resolution
- Every event carries globally unique `event_id`, `origin_node_id`, `origin_seq`, and Hybrid Logical Clock `hlc`.
- Replaying remote events MUST run inside a replicator suppression context (`AsyncLocalStorage`) so applied remote changes NEVER re-enter `sync_outbox`.
- Duplicate `event_id` or `origin_node_id === self` MUST be idempotently skipped (`sync_applied_events`).
- Security-critical tombstones and monotonic counters MUST NEVER regress:
  - `users.status = 'deleted'` (account erasure) always wins over non-deleted updates.
  - `sessions.revoked_at` always wins over active state.
  - `email_verification_codes.consumed_at` and `auth_codes`/`captcha_challenges` consumption deletes always win over stale inserts.
  - `users.totp_last_counter`, `users.totp_revision`, `user_authenticators.last_counter`, `email_verification_codes.attempts` take monotonic max; `user_app_usage` merges `MIN(first_used_at)` / `MAX(last_used_at)`.
- Non-fatal unique-key races across nodes (`ER_DUP_ENTRY` on `username`/`email`/`phone_e164`/external identity) MUST be quarantined into `sync_conflicts` rather than stalling the sync stream.

### R5. Mutual Node Authentication & Transport Security
- All `/internal/sync/*` endpoints MUST authenticate using `SYNC_SHARED_SECRET` (≥32 bytes, distinct from `JWT_SECRET`) via HMAC-SHA256 over method, path, timestamp, nonce, and body SHA-256 (`crypto.timingSafeEqual`).
- Reject timestamps outside ±60s skew and duplicate nonces within the replay window.
- Optional IP/CIDR allowlist (`SYNC_ALLOWED_IPS`) and mandatory HTTPS for non-loopback peer URLs when `NODE_ENV=production`.
- Plaintext credentials (SMTP password, Turnstile secret, PNVS secrets, TOTP secrets) MUST NEVER appear in sync logs or unencrypted payloads; `admin_settings` syncs existing `enc:v1:` ciphertext.

### R6. Admin Observability & Manual Controls
- Expose `/api/admin/sync/*` endpoints (existing admin session + CSRF guard) and a Vue SPA Admin page (`/admin/sync`) conforming to `.trellis/spec/frontend/surface-guidelines.md`.
- Display local node status (`node_id`, `latest_seq`, enabled state), peer status/lag/latency/last error, manual Push/Pull/Full-Resync actions, and `sync_conflicts` viewer with resolution action.

### R7. Zero Regression & Explicit Migration Discipline
- `SCHEMA_VERSION` bumps from `8` to `9`; production startup still refuses unmigrated DBs until explicit `npm run init-db` runs.
- `SYNC_ENABLED=false` (default) adds zero network traffic, zero startup requirements for `SYNC_*` variables, and preserves all existing unit/e2e/browser tests.

## Out of Scope

- Migrating storage from MySQL to PostgreSQL or adding Redis.
- Automated transmission/rotation of `JWT_SECRET` or `OIDC_SIGNING_KEY_FILE` over HTTP (must remain operator-managed out of band).
- Synchronous distributed two-phase commit (2PC) locking across WAN links (cross-node concurrent registration races are handled via deterministic quarantine in `sync_conflicts`).
- Automatic DDL/schema synchronization across nodes (operators run `npm run init-db` per node before upgrading).

## Child Task Map

| Child Task | Worker | Scope |
| --- | --- | --- |
| `12-17-sync-storage-and-entities` | `wBR:p2` | Baseline doc commit, DB schema v9, `memory-db.js`, HLC, replicator context, 16-entity applier, outbox/snapshot store + Wave 2 `server.js` wiring & cluster E2E |
| `12-17-sync-engine-and-transport` | `wBR:p3` | Sync config validation, HMAC anti-replay auth, HTTP transport client, real-time Push/Pull/Snapshot `SyncEngine` |
| `12-17-sync-api-and-capture` | `wBR:p4` | `/internal/sync/*` & `/api/admin/sync/*` Express routes, mutation capture bridge, hooks across all 13 models + merge/erasure services |
| `12-17-sync-admin-ui-and-ops` | `wBR:p5` | Vue SPA `/admin/sync` page, nav/i18n wiring, `.env.example`, `docs/MULTI_NODE_SYNC.md`, `.trellis/spec/backend/multi-node-sync.md` |

## Acceptance Criteria

- **AC1 (Immediate Bidirectional Sync)**: With Node A and Node B running against two separate DB pools on loopback HTTP, creating/updating a user, client, OIDC provider, setting, admin setting, session, token, auth code, or Huawei pending binding on Node A becomes readable on Node B within <500ms without manual polling, and vice versa (B → A).
- **AC2 (Zero Loop Storm)**: A change on Node A synced to Node B (and C in a 3-node mesh) produces zero echo events back to A and increments `sync_outbox` only on the origin node.
- **AC3 (Offline Catch-up & Snapshot Bootstrap)**: Changes made on Node A while Node B is stopped converge automatically when Node B restarts (via Push retry or Pull catch-up). A fresh empty Node C converges completely via `/internal/sync/snapshot` and receives subsequent live changes.
- **AC4 (Cache Invalidation on Replay)**: Updating an OIDC provider or SMTP/Turnstile/PhoneAuth admin setting on Node A immediately updates Node B's in-memory `OIDC_PROVIDERS`, `turnstileSettings`, and persisted `admin-settings.json` without restarting Node B.
- **AC5 (Security Tombstone & Monotonic Safety)**: Account erasure (`status='deleted'`), session revocation, auth code consumption, and TOTP counter advance on Node A cannot be rolled back by older or concurrent updates from Node B.
- **AC6 (Conflict Quarantine)**: Concurrent creation of two different users with identical email/username on A and B does not stall replication; the losing event is recorded in `sync_conflicts` and resolvable via admin API/UI.
- **AC7 (Auth & Replay Protection)**: Unsigned, tampered, stale (>60s), replayed-nonce, or disallowed-IP requests to `/internal/sync/*` fail with `401`/`403`. Non-loopback `http://` peer URLs are rejected in production config validation.
- **AC8 (Admin SPA & Disabled Mode)**: `/admin/sync` renders cleanly in Vue SPA (both enabled and disabled states), supports manual push/pull/resync and conflict resolution, and preserves all existing admin SPA contracts.
- **AC9 (Full Regression Gate)**: `npm run check` (`check:syntax` + all `tests/*.test.js`, including new sync unit/route/cluster E2E tests) and `npm run build:deploy` pass with `SYNC_ENABLED=false` default intact.
- **AC10 (Clean Git Hygiene)**: Baseline dirty docs committed cleanly first; all commits follow Conventional Commits with zero AI co-author trailers.
