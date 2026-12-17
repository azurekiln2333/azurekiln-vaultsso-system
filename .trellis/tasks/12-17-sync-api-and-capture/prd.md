# Child 3: Sync HTTP API Routes & Model Mutation Capture — PRD

Parent: `.trellis/tasks/12-17-multi-node-sync/prd.md`
Assigned Worker: `wBR:p4` (Pi-3)

## Goal

Implement the Express HTTP routers for internal node-to-node sync (`/internal/sync/*`) and admin control (`/api/admin/sync/*`), plus the non-invasive mutation capture bridge (`services/sync/capture.js`) wired across all 13 models and the 3 multi-table transaction services (`account-erasure.js`, `account-merge.js`, `oidc-account-merge.js`).

## Requirements

1. **Mutation Capture Bridge (`services/sync/capture.js`)**:
   - Zero-op with negligible overhead when sync is disabled (`!isCaptureActive()`) OR when executing inside `syncContext.isReplicating()` (preventing replication echo loops).
   - Supports `emitUpsert`, `emitDelete`, `emitDeleteWhere`, `emitBatch`, `emitAdminSettings`, and `notifyCommitted()` (so explicit DB transactions append outbox rows inside the transaction and trigger immediate push only after `commit()`).
   - Respects `includeRateLimits` flag (`false` by default skips `rate_limits` capture).
2. **Complete Model & Service Write Instrumentation**:
   - Instrument every write method in all 13 `models/*.js` (`User`, `Authenticator`, `Client`, `OidcProvider`, `ExternalIdentity`, `UserAppUsage`, `LoginLog`, `Session`, `Token`, `EmailVerificationCode`, `PhoneChallenge`, `Captcha`, `RateLimit`) and the 3 transactional services (`services/account-erasure.js`, `services/account-merge.js`, `services/oidc-account-merge.js`) so every committed local mutation emits accurate full-row upsert/delete/erasure events into `sync_outbox`.
   - Zero behavior change for all existing single-node callers and tests when sync capture is unconfigured/disabled!
3. **Internal Node-to-Node Sync Router (`services/sync/routes.js`)**:
   - `POST /internal/sync/events`: capture `rawBody` (`express.json({ limit: '5mb', verify })`), authenticate via `authMiddleware`, validate event array bounds (max 500 events/request), apply via `applyRemoteEvents`, return `{ ok: true, applied, skipped, conflicts, acked_seq }`.
   - `GET /internal/sync/events`: query `after_seq` (integer >= 0), `limit` (1..500, default 200), `exclude_origin`; return `{ node_id, min_seq, latest_seq, has_more, events }`.
   - `GET /internal/sync/snapshot`: return full FK-ordered snapshot (`{ node_id, schema_version, watermark_seq, generated_at, tables, admin_settings }`).
   - `GET /internal/sync/status`: return peer health metadata (`node_id`, `schema_version`, `min_seq`, `latest_seq`, `outbox_count`, `open_conflicts`, `server_time`).
   - All `/internal/sync/*` responses set `Cache-Control: no-store`.
4. **Admin Sync Router (`services/sync/routes.js`)**:
   - Mounted under `/api/admin/sync`, guarded by `requireAdmin` (and `requireCsrf` on all `POST` actions):
     - `GET /overview`: return `engine.getOverview()` (works cleanly even when `SYNC_ENABLED=false` returning `{ enabled: false, ... }`).
     - `POST /peers/:nodeId/push`, `POST /peers/:nodeId/pull`, `POST /peers/:nodeId/resync`: validate known peer ID (404 if unknown, 409 if sync disabled), invoke corresponding `engine` method, return result.
     - `GET /conflicts` & `POST /conflicts/:id/resolve`: list/resolve quarantined conflicts (`keep_local` | `dismissed`).

## Acceptance Criteria

- `node --test tests/sync-routes.test.js` passes (testing both routers + capture suppression + transaction deferred notify + model hooks).
- Zero regressions across all existing model/service test suites when sync capture is disabled.
- Calling any write method on any of the 13 models or 3 transactional services with capture active emits well-formed events matching parent `design.md` §3.
- Inside `runAsReplicator()`, none of the instrumented models emit outbox events.
