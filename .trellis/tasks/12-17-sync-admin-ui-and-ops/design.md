# Child 4: Admin Sync Monitor SPA View, Env Template & Specs — Design

Authoritative contracts:
- `.trellis/tasks/12-17-multi-node-sync/design.md` (Sections 4.5, 4.10, 4.11, 5)
- `.trellis/spec/frontend/surface-guidelines.md`
- `.trellis/spec/backend/index.md`

## Frontend Component Design (`public/js/admin/pages/sync.js`)

1. **Imports**: Reuse existing helpers from `../core.js` (`html`, `ref`, `computed`, `onMounted`, `Teleport`, `t`, `icon`, `StatusBar`, `PageHead`, `useStatus`, `apiFetch` / JSON request helper matching `pages/tokens.js` & `pages/smtp.js`).
2. **State & Lifecycle**:
   - `overview` (`{ enabled, nodeId, latestSeq, minSeq, outboxCount, openConflicts, peers: [] }`)
   - `conflicts` (`[]`)
   - `loading`, `busyPeer`, `busyConflict`, `confirmResyncPeer` (for Teleport confirmation dialog)
   - On load: `GET /api/admin/sync/overview` and (if enabled) `GET /api/admin/sync/conflicts`.
   - Do NOT write "Loaded N peers" chatter into `#statusBar` — only set `#statusBar` on user-triggered action success (`push`, `pull`, `resync`, `resolve`) or API error.
3. **Actions**:
   - `POST /api/admin/sync/peers/${encodeURIComponent(nodeId)}/push`
   - `POST /api/admin/sync/peers/${encodeURIComponent(nodeId)}/pull`
   - `POST /api/admin/sync/peers/${encodeURIComponent(nodeId)}/resync` (requires Teleport confirmation dialog; dialog MUST NOT close on backdrop click!)
   - `POST /api/admin/sync/conflicts/${encodeURIComponent(id)}/resolve` with `{ resolution: 'keep_local' | 'dismissed' }`
   - Include CSRF header if other admin pages send one (check `public/js/admin/core.js` `request()` helper and reuse it verbatim so CSRF / auth redirects match all other admin views!).
4. **Styling & Accessibility**:
   - Reuse existing CSS classes from `public/css/vaultsso-admin.css` (`.admin-stat-grid`, `.admin-table-panel`, `.admin-toolbar`, `.napi-btn`, status badges, dialogs). Avoid adding new Tailwind classes or inline gradients/shadows.
   - Check `views/admin/index.html` and bump `?v=...` on `main.js` so browsers reload the new route cleanly.
