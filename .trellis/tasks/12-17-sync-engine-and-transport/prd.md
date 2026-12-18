# Child 2: Sync Config, HMAC Auth, HTTP Transport & Realtime Engine — PRD

Parent: `.trellis/tasks/12-17-multi-node-sync/prd.md`
Assigned Worker: `wBR:p3` (Pi-2)

## Goal

Implement sync runtime configuration validation, mutual HMAC-SHA256 anti-replay authentication, signed HTTP peer transport, and the real-time `SyncEngine` that pushes local changes immediately upon commit, retries offline peers with exponential backoff, pulls missed events on startup/interval, and falls back to full snapshots when cursors expire.

## Requirements

1. **Sync Config Validation (`services/sync/config.js`, `config/runtime.js`, `scripts/check-config.js`)**:
   - When `SYNC_ENABLED` is absent or `false`, require zero `SYNC_*` variables and keep existing preflight/runtime behavior untouched.
   - When `SYNC_ENABLED=true`, enforce valid `SYNC_NODE_ID`, strong `SYNC_SHARED_SECRET` (≥32 bytes, ≥10 unique chars, non-placeholder, distinct from `JWT_SECRET`), valid `SYNC_PEERS` (non-loopback `https://` in production, no self-ID, no duplicate IDs), optional `SYNC_ALLOWED_IPS` IP/CIDR validation, and numeric bounds for debounce/pull/timeout/retention.
   - `scripts/check-config.js` MUST diagnose sync config errors without ever printing `SYNC_SHARED_SECRET`.
2. **HMAC Anti-Replay Auth (`services/sync/auth.js`)**:
   - Sign and verify requests using `HMAC-SHA256(SYNC_SHARED_SECRET, METHOD\nPATH_WITH_QUERY\nTIMESTAMP\nNONCE\nSHA256(rawBody))` via `crypto.timingSafeEqual`.
   - Enforce ±60s timestamp skew, in-memory nonce replay cache (auto-pruned), and optional `SYNC_ALLOWED_IPS` CIDR allowlist.
3. **Peer HTTP Transport (`services/sync/transport.js`)**:
   - Signed `fetch`-based client supporting `pushEvents`, `pullEvents`, `fetchSnapshot`, and `fetchStatus` with configurable `AbortSignal.timeout`, response validation, and structured error reporting.
4. **Realtime Bidirectional `SyncEngine` (`services/sync/engine.js`)**:
   - `notifyLocalChange()` schedules an immediate debounced push (`SYNC_PUSH_DEBOUNCE_MS`, default `25ms`) to all peers concurrently in batches up to 200 events.
   - Per-peer in-flight mutex + exponential backoff retry (`500ms -> 30s` cap + jitter) on failure without dropping events or advancing `last_pushed_seq`.
   - Startup and periodic (`SYNC_PULL_INTERVAL_MS`, default `15s`) pull catch-up per peer; automatically falls back to `resyncFromPeer()` when `peer.min_seq > local_last_pulled_seq + 1` or on fresh node cold start.
   - Periodic outbox/applied-event retention pruning and clean `stop()` teardown (no unref'd/leaked timers blocking process exit).

## Acceptance Criteria

- `node --test tests/configuration.test.js tests/sync-engine.test.js` passes.
- Unsigned, tampered body/query, wrong secret, stale timestamp (>60s), replayed nonce, and disallowed IP requests all fail with `401`/`403`.
- `notifyLocalChange()` pushes new outbox rows to healthy peers within <100ms in local tests.
- Offline peer failures back off cleanly and drain all queued events once peer recovers.
- Outbox cursor gap automatically triggers snapshot resync.
- `SYNC_SHARED_SECRET` never appears in `formatReport()` or error logs.
