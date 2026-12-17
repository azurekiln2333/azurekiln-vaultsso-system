# Child 1: Sync Storage Schema, HLC, Entities & Outbox — PRD

Parent: `.trellis/tasks/12-17-multi-node-sync/prd.md`
Assigned Worker: `wBR:p2` (Pi-1)

## Goal

Provide the durable persistence layer, MySQL schema v9, memory-db test parity, Hybrid Logical Clock, loop-suppression replicator context, 17-entity deterministic conflict applier, and transactional outbox/snapshot store for multi-node bidirectional API sync, plus perform Wave 0 baseline doc commit and Wave 2 single-owner `server.js` wiring + cluster E2E.

## Requirements

1. **Wave 0 Baseline Hygiene**: Commit pre-existing dirty documentation/Trellis files onto `main` cleanly (Conventional Commits, zero AI trailers), then branch `feat/multi-node-sync` before Wave 1 begins.
2. **Schema v9 (`db/init.js`)**: Bump `SCHEMA_VERSION` from `8` to `9` and idempotently create `sync_outbox`, `sync_applied_events`, `sync_peers`, `sync_conflicts`, and `pending_huawei_bindings`. Update `tests/schema.test.js`.
3. **Test Harness Parity (`tests/support/memory-db.js`)**: Support all 5 new tables with accurate `AUTO_INCREMENT` `seq`, uniqueness constraints, upsert/delete semantics, and transactions.
4. **Replicator Suppression Context (`services/sync/context.js`)**: `AsyncLocalStorage` guard (`runAsReplicator`, `isReplicating`) guaranteeing applied remote events never re-emit outbox rows.
5. **Hybrid Logical Clock (`services/sync/hlc.js`)**: Lexicographically ordered HLC (`<13-digit-ms>-<4-digit-counter>-<nodeId>`) with clock-skew absorption via `receive(remoteHlc)`.
6. **Outbox & Peer/Conflict Store (`services/sync/outbox.js`)**: Full CRUD for outbox append/cursor query/bounds/pruning, event deduplication, peer cursor/health tracking, conflict quarantine/resolution, full FK-ordered snapshot export, and `pending_huawei_bindings` persistence.
7. **Deterministic Entity Applier (`services/sync/entities.js`)**: Apply remote batches and snapshots in strict FK rank order (`0 -> 1 -> 2`), omitting generated column `users.phone_e164`, enforcing security tombstones (`users.status='deleted'`, `sessions.revoked_at`, `email_verification_codes.consumed_at`, consumed `auth_codes`/`captcha_challenges`), monotonic counters (`totp_last_counter`, `totp_revision`, `user_authenticators.last_counter`, `attempts`, `user_app_usage`), and quarantining unique-key collisions (`ER_DUP_ENTRY`) into `sync_conflicts` without stalling replication.
8. **Wave 2 Integration & Cluster E2E**: Wire `server.js` and `services/admin-settings.js` after Wave 1 workers finish, and add `tests/sync-e2e-cluster.test.js` proving 2-node and 3-node bidirectional immediate sync, cache reload, offline catch-up, snapshot bootstrap, and conflict quarantine.

## Acceptance Criteria

- `node --test tests/schema.test.js tests/sync-storage.test.js` passes in Wave 1.
- Applying duplicate `event_id` or `origin_node_id === self` is a no-op (`skipped++`).
- Replaying an older update cannot resurrect a `status='deleted'` user, un-revoke a session, un-consume a code, or roll back TOTP `last_counter`.
- Unique-key collisions write a `sync_conflicts` record and continue applying remaining events in the batch.
- Wave 2 `tests/sync-e2e-cluster.test.js` and full `npm run check` pass with 0 regressions.
