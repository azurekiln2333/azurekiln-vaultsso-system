# Brief: Part 3 — browser tests for the admin SPA, branch push, CI to green

Active task: .trellis/tasks/12-10-admin-console-rebuild
You are pi-backend. You run with a very long context: read whole files, never fragments.

## Hard rules
- Never run npm / node / tests / builds / syntax checks locally. GitHub Actions is the only verifier.
- Git: you MAY commit and push ONLY on branch `feat/admin-vue-spa`. Never push `main`, never force-push, never rewrite history, never `git reset --hard`, never stash other people's work.
- Commit messages: plain conventional commits. NO `Co-Authored-By`, NO "Generated with", no assistant names.
- Do not add untracked files outside this task: leave `.trellis/tasks/11-02-*` and `docs/compliance/` untracked and untouched.
- Do NOT redesign the UI. You may fix a real bug in `public/js/admin/**` or `public/css/vaultsso-admin.css` when CI proves it (keep the fix minimal and describe it in the report). The look, layout and copy are fixed by Claude.

## What changed (read these files completely first)
- `views/admin/index.html` — the only admin HTML. Every admin URL serves it (see `views/page-registry.js`, `server.js` around `isAdminAppPath` and `app.get(['/admin', '/admin/*']`).
- `public/js/admin/main.js` — router + shell. Clean History-API paths; legacy URLs are rewritten client-side with `history.replaceState`:
  `/admin.html`, `/users.html` → `/admin/users`; `/user.html?id=X` → `/admin/users/X` (`#phoneInput` → `?focus=phone`);
  `/apps.html` → `/admin/apps`; `/tokens.html` → `/admin/tokens`; `/smtp.html` → `/admin/smtp`;
  `/account-bindings.html` → `/admin/bindings`; `/security.html` → `/admin/security` (old anchors map to tabs).
- `public/js/admin/core.js` — shared primitives. `#statusBar` always exists; it is `hidden` when empty and carries `admin-status-info|success|error`.
- `public/js/admin/pages/*.js` — pages. The iframe shell (`#adminFrame`) is gone.
- `public/js/admin/package.json` — `{"type":"module"}` so `node --check` parses these files as ES modules. If `npm run check:syntax` still fails on them in CI, fix `scripts/check-syntax.js` (for example skip `public/js/admin/**` from `node --check` and parse them with `vm.SourceTextModule` or `node --input-type=module --check`), not the browser code.
- Deleted: `views/admin/{users,user,clients,tokens,smtp,security,user-applications}.html`, `public/js/pages/admin/*.js`, `public/js/shared/admin-shell.js`, `public/css/vaultsso-admin-pages.css`.
- New docs page: `views/docs/api.html`, `public/js/pages/docs/api-docs.js`, `public/css/vaultsso-docs.css`; content `public/js/docs/api-docs-content.js` (pi-docs writes it).

## Behaviour changes the tests must follow
- Admin pages render asynchronously (Vue). After `page.goto`, wait for a page marker: `main#adminMain[data-admin-route="users"]` (values: users, user, bindings, apps, tokens, security, smtp) and for data (e.g. `#userTableBody tr[data-user-id]`).
- Status text no longer reports loading counts ("已加载 N 个用户", "修改后点击…") — those messages were removed on purpose. Result/error messages are unchanged (e.g. "用户信息已更新。", "发件设置已保存，重启后仍然生效", SMTP error texts, "Turnstile 设置已保存…"). If a test waited for `#statusBar.admin-status-info` as a "page ready" signal (browser-smoke SMTP section), wait for `#testToInput` / route marker instead. The SMTP page still sets an info message on load ("SMTP 已配置。" or the incomplete-config warning).
- Users: same table ids/classes (`th[data-sort-column]`, `button.admin-sort-btn`, `.admin-sort-arrow::before` ▲/▼, `.admin-table-cell-user`, `.admin-cell-strong`, `.admin-cell-sub`, `[data-role-id]`, `[data-ban-id]`, `[data-detail-id]`, `[data-delete-id]`, `.napi-table-scroll`, `#searchInput`, `#verifiedFilter`, `#refreshBtn`, `#importBtn`). NEW: pagination, default 50 rows per page — tests that count all rows must set page size 100 (`.adm-pager-size select`) or use datasets ≤ 50. Detail navigation goes to `/admin/users/<id>` (not `/user.html?id=`). Sort labels and keys unchanged. `#verifiedFilter` values: '' | 'true' | 'false' | 'unbound'.
- Import dialog: same ids (`#importModal`, `#importFileInput`, `#importContent`, `#importSubmitBtn`, `#importCancelBtn`, `#importCloseBtn`, `#importResult`, `#importSourceHint`, `#importLimits`). The modal is rendered only while open (Teleport to body); clicking the backdrop no longer closes it.
- User detail: same field ids (`#nameInput`, `#emailInput`, `#phoneCountryInput`, `#phoneInput`, `#phoneVerifiedInput`, `#verifiedInput`, `#bannedInput`, `#roleInput`, `#creditsInput`, `#saveBtn`, `#phoneClearBtn`, `#phoneStatus`, `#totpResetBtn`, `#revokeSessionsBtn`, `#captchaClearBtn`, badges). `?focus=phone` focuses `#phoneInput`.
- Account bindings: `#bindingsSearch`, `#bindingsAccounts` (now a `<tbody>`), `#bindingsRefresh`, `#bindingsStatus` (hidden unless error), `#bindingsCount` (visually hidden text). Account links point to `/admin/users/<id>` — update `a[href*="user.html"]` selectors to `a[href^="/admin/users/"]`. Per-app details (`[data-client-id]`, OpenID values) are inside a row that expands on the "详情" button; the summary row already shows app names and the primary identifier.
- Apps: `#createClientBtn` opens `#clientModal` with `#clientForm` and the old field ids (`#clientId`, `#clientName`, `#clientSecret`, `#generateSecretBtn`, `#clientLogo`, `#clientRedirects`, `#clientScopes`, `#clientActive`, `#clientRequirePkce`, `#saveBtn`, `#cancelBtn`, `#formStatus`). Row actions `[data-action="view|edit|delete"][data-client-id]`. `#clientGrid` wraps list/card views.
- Security: tabs `a[data-tab]` (login, account, captcha, providers, phone, audit); only the active tab's fields are in the DOM. Field ids unchanged. Save buttons: `#saveBtn` (on login and account tabs), `#saveTurnstileBtn` (captcha tab), `#savePhoneAuthBtn` (phone tab). Provider form is in `#oidcModal`, opened by `#oidcAddBtn`; list `#oidcProviders`; `.oidc-edit` / `.oidc-delete`. Navigate directly with `/admin/security/phone` etc. `#phoneAuthReadiness` / `#phoneAuthStatus` texts unchanged.
- SMTP: ids unchanged (`#smtpForm`, `#hostInput`, `#portInput`, `#userInput`, `#fromInput`, `#passwordInput`, `#passwordHint`, `#clearPassword`, `#saveBtn`, `#testToInput`, `#testBtn`, `#statusBar`, `#stateHost`…).
- Shell: `#adminSidebar`, `a[data-nav-id]`, `[data-admin-collapse]`, `#adminAccountBtn`, `#adminAccountMenu` (rendered only while open), `[data-language-switch]`.
- icon-font test: the admin part used `#adminFrame`; now check the shell page directly (`/admin/users`), wait for `#userTableBody tr`, then `#importBtn` → `#importModal`.
- API docs page `/api-docs.html`: still has `h2` headings and Material icons; content renders from JS.

## Steps
1. Read `research/admin-test-contract.md` (your own report) and every admin-related browser suite. Update them to the contract above. Keep each test's intent; do not delete assertions just to pass — rewrite them against the new DOM. Update `tests/security.test.js` only if needed for `/admin/*` guard coverage (add `/admin/users` and `/admin/security/phone` to the unauthenticated/non-admin rejection list).
2. Check `scripts/check-syntax.js` against ES modules (see above).
3. `git switch -c feat/admin-vue-spa` (or `git switch feat/admin-vue-spa` if it exists). Stage ONLY: `views/`, `public/`, `server.js`, `models/`, `tests/`, `scripts/` (if changed), `.trellis/tasks/12-10-admin-console-rebuild/`, `.trellis/spec/` (if changed). Commit in 2–3 logical commits (backend data; admin SPA + docs page; browser tests). Push with `git push -u github feat/admin-vue-spa` (the remote is named `github`, there is no `origin`).
4. Watch CI with `gh run list --branch feat/admin-vue-spa` / `gh run watch <id> --exit-status`. On failure read the job log and the `verification-<sha>-*` artifact (`cloud/*.log`, screenshots), fix, push again. Repeat until `test` and `image-validation` are green.
5. Write `research/pi-ci-report.md`: commits (sha + subject), what you changed in tests, any UI bug you fixed, final run URL and conclusion. Then stop.

If your session gets close to its limit, write the report with the current state first, then stop.
