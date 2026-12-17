# Child 4: Admin Sync Monitor SPA View, Env Template & Specs — Implementation Plan

Assigned Worker: `wBR:p5` (Pi-4)

## Owned Files (Wave 1 Exclusive — DO NOT commit during Wave 1!)
- `public/js/admin/pages/sync.js`
- `public/js/admin/main.js`
- `public/js/shared/i18n.js`
- `views/admin/index.html` (cache-bust query bump on `main.js` only)
- `.env.example`
- `docs/MULTI_NODE_SYNC.md`
- `.trellis/spec/backend/multi-node-sync.md`
- `.trellis/spec/backend/index.md`
- `tests/sync-ui-config.test.js`

### Explicitly DO NOT Touch in Wave 1
- `server.js`, `db/init.js`, `models/*`, `services/*`, `config/*`, `scripts/*`, `tests/support/memory-db.js`, `public/css/vaultsso-utilities.css`

## Ordered Checklist

1. Read `public/js/admin/core.js`, `public/js/admin/pages/tokens.js`, and `views/admin/index.html` to match exact API helper, CSRF handling, status badge classes, and Teleport dialog structure.
2. Create `public/js/admin/pages/sync.js` implementing parent `design.md` §4.11.
3. Update `public/js/admin/main.js`: import `SyncPage`, add `{ id: 'sync', path: '/admin/sync', icon: 'sync', key: 'admin.nav.sync' }` to `admin.nav.section_operations`, register `sync: SyncPage` in `PAGES`.
4. Update `public/js/shared/i18n.js`: add trilingual (`zh`, `zh-TW`, `en`) keys for `admin.nav.sync` and all `admin.sync.*` strings.
5. Bump `main.js?v=...` in `views/admin/index.html`.
6. Update `.env.example`: append clearly commented Multi-Node Sync (`SYNC_*`) configuration section with `SYNC_ENABLED=false` default.
7. Create `docs/MULTI_NODE_SYNC.md` (Chinese operator guide matching existing `docs/` style: 1-MySQL-per-machine setup, shared `JWT_SECRET` + `oidc-private.pem` + distinct `SYNC_SHARED_SECRET`, peer config, firewall/HTTPS, conflict handling, cold-start resync, troubleshooting).
8. Create `.trellis/spec/backend/multi-node-sync.md` (English spec contract covering scope, signatures, wire auth, conflict rules, validation matrix, tests) and add row to `.trellis/spec/backend/index.md`.
9. Create `tests/sync-ui-config.test.js` testing `.env.example` completeness, i18n trilingual key parity, ES module syntax, and sync page API route/contract checks.
10. Run validation:
    - `node --check public/js/admin/pages/sync.js public/js/admin/main.js public/js/shared/i18n.js`
    - `node --test tests/i18n.test.js tests/sync-ui-config.test.js`
