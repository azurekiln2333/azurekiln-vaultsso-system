# Child 4: Admin Sync Monitor SPA View, Env Template & Specs — PRD

Parent: `.trellis/tasks/12-17-multi-node-sync/prd.md`
Assigned Worker: `wBR:p5` (Pi-4)

## Goal

Build the Admin Vue SPA node synchronization dashboard (`/admin/sync`), register its navigation and trilingual i18n strings (`zh`, `zh-TW`, `en`), document all `SYNC_*` environment variables in `.env.example`, and author the durable multi-node operations runbook (`docs/MULTI_NODE_SYNC.md`) and backend Trellis spec (`.trellis/spec/backend/multi-node-sync.md`).

## Requirements

1. **Admin Vue SPA Sync Page (`public/js/admin/pages/sync.js`)**:
   - Uses vendored Vue 3 runtime + `htm` tagged templates imported from `../core.js` (NO string template compilation, zero CSP changes).
   - Strictly obeys `.trellis/spec/frontend/surface-guidelines.md`: MD3 corners (4/8/12/16px), no AI gradients/glows, `PageHead`, `.admin-stat-grid`, `.admin-table-panel`, `#statusBar` for action results/errors only (no load-count chatter), Teleport confirmation dialog for destructive Full Resync that does NOT close on backdrop click.
   - Fetches `GET /api/admin/sync/overview` and `GET /api/admin/sync/conflicts`.
   - When `overview.enabled === false`: renders clear disabled state with required `.env` keys (`SYNC_ENABLED`, `SYNC_NODE_ID`, `SYNC_SHARED_SECRET`, `SYNC_PEERS`).
   - When `overview.enabled === true`: renders local node metrics (`nodeId`, `latestSeq`, healthy peer count, open conflict count), peer status table with per-peer `Push`, `Pull`, and `Full Resync` buttons, refresh action, and open conflicts table with `Keep Local` / `Dismiss` resolve actions.
2. **Router, Nav & i18n Registration**:
   - Register `sync` page under `admin.nav.section_operations` (`/admin/sync`, icon `sync`) in `public/js/admin/main.js`.
   - Add complete `zh`, `zh-TW`, and `en` keys in `public/js/shared/i18n.js` (`admin.nav.sync`, `admin.sync.*`).
   - Bump the `main.js` query version string in `views/admin/index.html` per `.trellis/spec/frontend/surface-guidelines.md` cache contract.
3. **Configuration Template & Operations Docs**:
   - Add clearly documented `SYNC_*` section to `.env.example` (defaulting to `SYNC_ENABLED=false`).
   - Author `docs/MULTI_NODE_SYNC.md` explaining the 1-MySQL-per-machine architecture, shared secret prerequisites (`JWT_SECRET`, `OIDC_SIGNING_KEY_FILE`, `SYNC_SHARED_SECRET`), peer configuration, HTTPS/firewall rules, conflict resolution semantics, cold-start snapshot resync, and Nginx/LB setup.
   - Author `.trellis/spec/backend/multi-node-sync.md` (in English, matching repo backend spec convention) and register it in `.trellis/spec/backend/index.md`.
4. **Tests (`tests/sync-ui-config.test.js`)**:
   - Validate `.env.example` documents every `SYNC_*` key with safe disabled defaults and zero leaked secrets.
   - Validate `public/js/shared/i18n.js` has parity across `zh`, `zh-TW`, `en` for all `admin.sync.*` and `admin.nav.sync` keys.
   - Validate `public/js/admin/pages/sync.js` & `public/js/admin/main.js` parse cleanly as ES modules (`node --check`) and reference the exact API endpoints in parent `design.md` §4.10.

## Acceptance Criteria

- `node --check public/js/admin/pages/sync.js public/js/admin/main.js public/js/shared/i18n.js` passes.
- `node --test tests/i18n.test.js tests/sync-ui-config.test.js` passes.
- All frontend conventions in `.trellis/spec/frontend/surface-guidelines.md` are met.
- `.trellis/spec/backend/multi-node-sync.md` is written in English and linked from `.trellis/spec/backend/index.md`.
