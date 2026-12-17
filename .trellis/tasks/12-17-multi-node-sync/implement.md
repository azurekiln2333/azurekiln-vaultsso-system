# Multi-Node Bidirectional API Sync — Execution & 4-Pi Dispatch Plan

## Worker Roster (Same Workspace `wBR` — `D:\MyNewWebProjects\azurekiln-oauth2`)

- **Coordinator (this session `wBR:p1`)**: Planning, Trellis specs, dispatch, progress gate, final integration verification. Does NOT edit product code or clean dirty files directly.
- **`wBR:p2` (Pi-1)**: Wave 0 baseline cleanup commit → Child 1 (`12-17-sync-storage-and-entities`) → Wave 2 single-owner `server.js` integration + cluster E2E.
- **`wBR:p3` (Pi-2)**: Child 2 (`12-17-sync-engine-and-transport`).
- **`wBR:p4` (Pi-3)**: Child 3 (`12-17-sync-api-and-capture`).
- **`wBR:p5` (Pi-4)**: Child 4 (`12-17-sync-admin-ui-and-ops`).

> **Commit Rule (Mandatory for all 4 Pi workers)**: Standard Conventional Commits. **NEVER** add `Co-Authored-By`, `Generated with`, or any AI attribution trailer.

---

## Ordered Execution Waves

### Wave 0 — Clean Baseline & Feature Branch (`wBR:p2` alone, ~1 min)
1. Inspect `git status` on `main`.
2. Commit ONLY the pre-existing dirty documentation/Trellis files (`.trellis/spec/frontend/surface-guidelines.md`, `.trellis/tasks/11-02-gateway-compliance-w4/`, `.trellis/tasks/11-02-gateway-container-ci/`, `docs/compliance/`) onto `main` as:
   `chore(docs): record compliance tasks and admin SPA surface guidelines`
3. Commit the new `12-17-*` Trellis planning docs (or keep them on the new feature branch) and switch workspace to new branch:
   `git checkout -b feat/multi-node-sync`
4. Verify `git status` is clean before signaling ready for Wave 1.

### Wave 1 — 4-Pi Parallel Implementation (Strict Zero File Overlap)

Launch all 4 Pi workers simultaneously via `herdr agent prompt` once Wave 0 completes:

1. **`wBR:p2`** → `.trellis/tasks/12-17-sync-storage-and-entities/`
   - Implement `services/sync/{context,hlc,entities,outbox}.js`, `db/init.js` (`SCHEMA_VERSION = 9`), `tests/support/memory-db.js`, update `tests/schema.test.js`, add `tests/sync-storage.test.js`.
   - Validation: `node --test tests/schema.test.js tests/sync-storage.test.js`
2. **`wBR:p3`** → `.trellis/tasks/12-17-sync-engine-and-transport/`
   - Implement `services/sync/{config,auth,transport,engine}.js`, integrate optional sync config validation into `config/runtime.js` & `scripts/check-config.js`, add `tests/sync-engine.test.js`.
   - Validation: `node --test tests/configuration.test.js tests/sync-engine.test.js`
3. **`wBR:p4`** → `.trellis/tasks/12-17-sync-api-and-capture/`
   - Implement `services/sync/{capture,routes}.js`, instrument all 13 `models/*.js` + `services/account-{erasure,merge}.js` + `services/oidc-account-merge.js` using zero-op-when-disabled capture hooks, add `tests/sync-routes.test.js`.
   - Validation: `node --test tests/sync-routes.test.js` + syntax check on all modified models/services.
4. **`wBR:p5`** → `.trellis/tasks/12-17-sync-admin-ui-and-ops/`
   - Implement `public/js/admin/pages/sync.js`, wire route/nav in `public/js/admin/main.js`, add zh/zh-TW/en keys in `public/js/shared/i18n.js`, bump `main.js` query version in `views/admin/index.html`, document env vars in `.env.example`, author `docs/MULTI_NODE_SYNC.md` & `.trellis/spec/backend/multi-node-sync.md` (+ index link), add `tests/sync-ui-config.test.js`.
   - Validation: `node --check public/js/admin/pages/sync.js public/js/admin/main.js public/js/shared/i18n.js` + `node --test tests/sync-ui-config.test.js`

Wait for all 4 workers with blocking `herdr agent wait`:
```powershell
herdr agent wait wBR:p2 --until idle --timeout 1800000
herdr agent wait wBR:p3 --until idle --timeout 1800000
herdr agent wait wBR:p4 --until idle --timeout 1800000
herdr agent wait wBR:p5 --until idle --timeout 1800000
```

> **Important in shared workspace**: During Wave 1, **DO NOT** run `git add -A` or `git commit` inside individual Pi workers (staging index is shared!). Workers leave their owned files edited and individually unit-tested; Wave 2 performs ordered staging/commits by logical module or after full integration!

### Wave 2 — Single-Owner Wiring & Cluster E2E (`wBR:p2` primary + `wBR:p3` cross-review)

1. **`wBR:p2`** wires:
   - `services/admin-settings.js` (add `loadRawEncrypted()` / `saveRawEncrypted()` preserving atomic `0o600` writes)
   - `server.js` (mount `/internal/sync` and `/api/admin/sync`, initialize `SyncEngine` & `configureCapture` in `bootstrap()`, wire `settings`, `adminSettingsStore.save`, `pendingHuaweiBindings` DB backing + cache reload hooks, graceful `syncEngine.stop()` in `close()`)
   - `tests/sync-e2e-cluster.test.js`:
     - Real 2-node bidirectional sync test (user create/update/erasure, client, OIDC provider cache refresh, `admin-settings` encrypted reload, session create/revoke, auth code consume, Huawei pending binding, TOTP counter monotonicity)
     - Real 3-node mesh loop-prevention test (A → B & C, zero echo)
     - Offline node catch-up test (A mutates while B is down → B starts → converges)
     - Cold-start snapshot bootstrap test (empty Node C resyncs from Node A)
     - Unique-key concurrent registration conflict quarantine test (`sync_conflicts`)
     - HMAC signature/timestamp/nonce/IP rejection test
2. **`wBR:p3`** acts as independent verification/check worker (`trellis-check` role):
   - Runs `npm run check`, `npm run build:deploy`, reviews diff against `design.md` and `.trellis/spec/backend/multi-node-sync.md`, verifies zero secret leakage and zero regressions.
3. **`wBR:p2`** commits clean Conventional Commits on `feat/multi-node-sync` (split cleanly or single verified series) and leaves `git status` clean.

---

## Validation Commands & Gates

```bash
npm run check:syntax
npm run check:e2e
npm run build:deploy
node --test tests/sync-storage.test.js tests/sync-engine.test.js tests/sync-routes.test.js tests/sync-ui-config.test.js tests/sync-e2e-cluster.test.js
```

## Rollback Points

- **Rollback Point 1**: `main` after Wave 0 doc commit (clean pre-feature baseline).
- **Rollback Point 2**: Runtime kill switch `SYNC_ENABLED=false` disables all sync routes, timers, outbox capture, and background pushes instantly without schema downgrade.
- **Rollback Point 3**: `feat/multi-node-sync` stays isolated from `main` until all acceptance criteria (AC1–AC10) pass and user approves merge.
