# Part 3 browser-suite update report

## Scope

Updated only the six requested browser suites for the Vue admin SPA contract:

- `tests/browser-smoke.cjs`
- `tests/account-bindings-browser.cjs`
- `tests/carrier-phone-browser.cjs`
- `tests/icon-font-loading-browser.cjs`
- `tests/user-import-upload-browser.cjs`
- `tests/user-table-sort-browser.cjs`

No UI, server, docs-content, or unrelated task files were changed. No local npm, node, test, build, browser, or syntax-verification command was run; GitHub Actions remains the verifier.

## Change summary

- Replaced iframe/load-status waits with `main#adminMain[data-admin-route]`, actual API response waits, loaded form state, enabled refresh/save controls, and two-frame Vue settling waits.
- Expanded `browser-smoke.cjs` to cover legacy HTTP 200 entries and canonical clean paths, including `/admin`, legacy user/detail/security routes, clean direct links, client-side navigation, back/forward, account menu, desktop collapse, mobile drawer/overlay, language switching, and the no-iframe shell.
- Updated SMTP and Turnstile interactions to synchronize PUT/GET completions rather than relying on stale success text or removed loading chatter. Existing error matrix, CSP, page-error, profile, CAPTCHA, and screenshot checks remain.
- Updated account phone/detail navigation to assert `/admin/users/<id>` plus the clean `focus=phone` query for the legacy phone anchor. Detail waits now prove the fetched user has populated the form, including an intentionally empty phone. Checkbox/change assertions settle Vue reactivity before checking state.
- Updated account bindings for the `<tbody>` contract and `href^="/admin/users/"`; added API/route/data waits, account-level search checks, expanded summary-row details, Client ID markers, OpenID, UnionID, app IDs, and subject-group assertions. Existing personal profile application/binding coverage remains.
- Updated carrier admin setup to use `/admin/security/phone`, assert active-tab-only DOM, wait for real GET/PUT completion, and preserve all readiness, secret-preservation, login, OAuth, H5, SMS, and profile verification coverage.
- Updated icon-font admin coverage from the removed iframe to direct `/admin/users`; it now independently checks shell, users-page, and Teleport import-dialog icon sets during delayed and released font states while retaining desktop/mobile screenshots and ordinary-control usability checks. The existing synthetic docs icon probe is inserted at the start of `#docsContent` rather than after the full-height app, so its real click stays inside the docs scroll surface without weakening glyph/heading/overflow checks.
- Updated import modal coverage for Teleport lifecycle, viewport/bounds and backdrop behavior, explicit non-dismissal on outside click, and awaited close operations. Raw file transport, source switching, grouped results, result-in-viewport, large-row processing, scrollability, pasted JSON, byte-limit preflight, retry preservation, and screenshots remain.
- Updated user sorting waits to use the actual `/api/users` response and refresh completion, fixed row extraction so missing email/phone placeholder spans are read, preserved all sort/ARIA/stability/filter/update/action/overflow assertions, and added email-filter values (`true`, `false`, `unbound`) plus the nine-column empty-filter state. Role-update waits also require the loaded admin count to change, so the native select value or stale success message alone cannot satisfy the save assertion.
- Added focused pagination-boundary coverage with 55 additional rows (64 total, after the original nine-row checks): default page size 50, second-page partition, page size 100 full-list sorting, sorted page partitioning, filter reset, and no extra API requests from pagination/filter/sort.

## Screenshot and assertion retention

- All original screenshot calls/filenames and overflow checks remain; admin icon screenshots now capture the SPA instead of the removed iframe.
- New shell evidence: `.artifacts/admin-shell-desktop.png`, `admin-shell-desktop-collapsed.png`, `admin-shell-mobile.png`, and `admin-shell-mobile-drawer.png`.
- New pagination evidence: `.artifacts/user-table-sort/pagination-default-second-page-{desktop|mobile}-{1440|390}.png` and `pagination-100-sorted-{desktop|mobile}-{1440|390}.png`.
- No original docs heading, icon-glyph/font, page-error, CSP, raw-byte transport, grouped import detail, result-in-viewport, or container-overflow assertion was removed or relaxed.

## Static risks for GitHub Actions

1. The SPA import implementation currently does not visibly auto-scroll `#importResult` after completion. The existing result-visibility-in-viewport assertion was intentionally preserved and not weakened; CI may prove that the main/UI owner needs to restore the behavior.
2. Direct security-page readiness drains `networkidle` after the targeted API response because the page mounts several independent readers. This is deliberate synchronization, but CI timing will confirm whether the page has background requests that prevent a stable idle state.
3. The icon-font suite now assumes the direct SPA document and Teleport dialog share the same document font gate, while checking each surface selector separately. CI will confirm the real delayed-font behavior and dynamic icon readiness.
4. The added pagination fixture intentionally creates more than 50 rows and relies on the SPA's default 50-row page size and page-size-100 control; CI is the verifier for exact data ordering and responsive table containment.
5. Docs content is owned by pi-docs and was not touched. The main session must honor the `pi-docs-report.md` commit gate. Existing docs heading/icon assertions remain in place even if the first CI run lacks the final content file.
6. SPA content scrolls inside `#adminMain`, so existing full-page screenshot calls are retained but cannot by themselves prove that every off-screen field has been visually reviewed. The main session should inspect CI artifacts, especially expanded bindings and tall import results.
7. Executable verification was intentionally not performed under the delegated hard rule. This report is a source-reading review, not a syntax/test pass. Any failures should be fixed only from GitHub Actions evidence, with UI changes remaining outside this delegated scope.

## Handoff

- No git operation was run: no staging, commit, push, branch switch, stash, or reset.
- No new test helper file or dependency was introduced.
- The main session owns GitHub Actions verification and any CI-proven minimal UI fixes. Do not infer a green result from this report.
