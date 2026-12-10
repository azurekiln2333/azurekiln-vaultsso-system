# Brief: backend data for the new admin SPA + browser-test contract

Active task: .trellis/tasks/12-10-admin-console-rebuild
Repo: D:\MyNewWebProjects\azurekiln-oauth2 (VaultSSO, Node + Express, server.js, models/*.js, MySQL)

## Hard rules
- Do NOT run anything locally: no npm, no node, no tests, no builds, no syntax checks. CI on GitHub does all verification.
- Do NOT run git commit / push / checkout / stash. Claude owns git.
- Do NOT touch: views/admin/**, views/docs/**, public/css/**, public/js/shared/**, public/js/pages/admin/**, public/js/docs/**. Claude is rewriting the admin UI as a Vue single-page app; another pi writes docs content.
- You work in a very long context. Read whole files (server.js is large: read every admin route completely). Do not guess.

## Part 1 — backend changes (do these)
1. User status in the admin user list. `models/User.js findAll()` does not select `status`, so erased accounts (`status = 'deleted'`, see services/account-erasure.js) appear as normal users. Select `status` and add `status: 'active' | 'deleted'` to `serializeUser` in server.js (default 'active'). Keep every existing field.
2. Remove the N+1 query in `GET /api/users` (server.js ~5396): it runs `ExternalIdentity.findByUserId` once per user (1,400+ users → 1,400+ queries; this makes the admin slow). Add a batched method (for example `ExternalIdentity.findByUserIds(ids)` with chunked `IN (...)`) and group results in memory. Response shape must stay identical.
3. Check the other admin list endpoints the admin UI calls (`/api/clients`, `/api/tokens`, the account-bindings endpoint used by public/js/pages/admin/user-applications.js, `/api/admin/login-logs` or equivalent). Fix any other per-row query loop the same way. Keep response shapes identical.
4. Add or update backend tests in tests/*.test.js for: status in the user list (active and deleted), and batched identities (same output as before). Follow the existing test style and fixtures (tests/support/fixture.js).

## Part 2 — browser-test contract report (do this)
Claude replaces the per-page admin HTML + iframe shell with one Vue SPA served at every admin URL (/admin.html, /users.html, /user.html, /apps.html, /tokens.html, /security.html, /smtp.html, /account-bindings.html). Read EVERY file in tests/*-browser.cjs and tests/browser-smoke.cjs. List every dependency on admin pages:
- URL navigated to, element selectors (ids, classes, data-*, roles, getByText strings), expected texts/messages, class assertions (e.g. `#statusBar` `admin-status-error`), iframe usage (`#adminFrame`), viewport/overflow/geometry assertions, screenshots names.
- For each: file:line, the exact selector/text, what the test does with it.
Write it to `.trellis/tasks/12-10-admin-console-rebuild/research/admin-test-contract.md`, grouped by admin page.

## Report
Write `.trellis/tasks/12-10-admin-console-rebuild/research/pi-backend-report.md`: files changed, what changed, any API shape you were unsure about. Then stop and wait. Claude will send Part 3 (update browser tests to the new SPA, push, watch CI) after the SPA is written.
