# Part 3 static check — admin SPA and browser suites

## Scope and result

- Task: `.trellis/tasks/12-10-admin-console-rebuild`.
- Branch observed: `feat/admin-vue-spa`.
- Reviewed the working-tree changes, the six Part 3 browser suites, the SPA source, docs renderer/content, package checks, task artifacts, and relevant specs.
- No npm, Node, test, browser, build, syntax-check, lint, or other executable verifier was run. GitHub Actions is the only runtime verifier for this review.
- No UI, backend, security test, task metadata, plan, docs/compliance, or unrelated task files were changed.
- This is a static review, not a passed runtime check.

## Test-local fix made

The docs smoke checks previously waited only for the template's static `<h2>`. That could report readiness even when `public/js/pages/docs/api-docs.js` or the content data failed to render. The following test-only readiness checks now wait for a renderer-owned `[data-docs-section]` under `#docsContent`:

- `tests/browser-smoke.cjs`
- `tests/icon-font-loading-browser.cjs` (immediate, warm-cache, and simulated font cases)

The existing heading/icon assertions remain; no assertion was removed or weakened.

## Findings

### High-confidence CI blocker / UI-owner handoff

1. **Import result viewport behavior is still unproven and likely to fail the retained contract.**
   - `tests/user-import-upload-browser.cjs` retains `resultSummaryInView()` for successful, oversized, failed, and large re-import results.
   - `public/js/admin/pages/users.js` writes `#importResult` after the result arrives but has no visible scroll/focus operation for the result. The modal body is scrollable, so the result can remain below the visible viewport.
   - This is a source/UI behavior gap, not a stale test. The test was intentionally not weakened. CI must decide whether the UI owner needs a minimal result-scroll fix.

2. **KeepAlive detail state can retain stale security values across list/detail mutations.**
   - `public/js/admin/main.js` caches user detail pages by `user:<id>`.
   - `public/js/admin/pages/user-detail.js` loads only on mount and saves the full form, including role and ban state.
   - A list-side role/ban mutation followed by reopening cached detail can submit the old role/ban values when an unrelated field is saved. The existing backend full-form PUT accepts those values.
   - This is covered by the earlier `research/part3-backend-static-review.md` finding F1. It requires a UI/state decision and CI regression evidence; no speculative UI edit was made.

3. **Deleted/tombstone rows remain presented as editable/deletable.**
   - `users.js` disables role/ban controls for `status === 'deleted'`, but still renders edit and delete actions.
   - The erasure contract requires tombstones to persist and `User.delete` returns success even when it does not remove an existing tombstone.
   - A delete-looking success can therefore be contradicted by a refresh. This is the earlier static-review F2 finding and needs owner/CI confirmation, not a test relaxation.

### Synchronization and coverage risks to prove in CI

- Direct security-page readiness drains `networkidle` after the targeted API response. The page mounts several independent readers; CI timing must prove this does not hang or consume a late response from a prior document.
- The icon-font suite now tests the direct SPA document and Teleport import dialog in one document. It assumes the shared document font gate governs both surfaces; delayed, failed, cached, empty-face, unsupported-API, and missing-stylesheet cases remain explicitly distinguished.
- The pagination scenario creates 55 additional users, checks default page size 50, second-page partitioning, page size 100, full-list sorting before pagination, filter reset, and request counts. CI must prove the fixture remains within the request/body/time limits.
- The bindings suite checks a `<tbody>` contract, account-level search, expanded app/provider details, clean user links, removed app snapshots, OpenID/UnionID/app IDs, and 390px containment. CI screenshots are needed for the expanded detail state.
- The browser suites preserve raw file bytes, JSON paste compatibility, 10 MiB byte preflight, grouped import assertions, delayed font behavior, active-only security tabs, no-iframe shell behavior, SMTP status/error matrix, and all original screenshot names.
- Case-insensitive clean `/admin/...` deep links remain a compatibility question: server route guarding is normalized, while SPA route parsing is case-sensitive. The earlier static-review F5 finding records this. CI should either establish the intended canonical policy or owner should normalize/reject those variants.

## Docs content and renderer review

- `public/js/docs/api-docs-content.js` was read from line 1 through EOF (2,118 lines, approximately 280 KB).
- `public/js/pages/docs/api-docs.js` and `views/docs/api.html` were read completely.
- The renderer consumes only the documented block types, creates DOM nodes, uses `textContent`/text nodes for content, and does not evaluate examples or use local `eval`.
- The `zh`, `en`, and `zh-TW` objects use the same top-level/child section structure and endpoint-oriented block shape by static inspection. `pi-docs-report.md` records the source review and localization decisions.
- Browser readiness now waits for generated `[data-docs-section]`, not the template placeholder heading.

## Test intent and selector review

- `browser-smoke.cjs`: legacy-to-clean route mapping, route markers, real API response waits, no iframe, History API navigation/back-forward, account menu, collapse/drawer/overlay, language switching, security active-tab behavior, SMTP persistence/error handling, CSP/page-error collection, and docs render marker.
- `account-bindings-browser.cjs`: clean detail paths and `focus=phone`, response-backed save assertions, phone verification/timestamp lifecycle, Teleport/profile behavior, `<tbody>` account list, clean user links, expanded details, app/provider identifiers, account-level search, and responsive screenshots.
- `carrier-phone-browser.cjs`: `/admin/security/phone`, active-tab-only DOM, real GET/PUT synchronization, secret preservation, readiness state, login/OAuth/H5/SMS/profile coverage.
- `icon-font-loading-browser.cjs`: actual delayed/released/rejected font responses, cached docs, dynamic icons, direct SPA shell/page/Teleport dialog, ordinary-control usability, and profile avatar overlay geometry.
- `user-import-upload-browser.cjs`: raw file transport, source switching, Teleport lifecycle, outside-click non-dismissal, grouped result details, result viewport/scrollability, large input processing, paste byte limits, retry preservation, and desktop/mobile overflow.
- `user-table-sort-browser.cjs`: all eight sort headers, ARIA/arrow indicators, stable order, missing-value placement, filters, refresh, keyboard activation, row actions, local-only sorting, page-level overflow containment, and 50/100 pagination boundaries.
- `tests/security.test.js` was read completely and left unchanged as required by the delegation. `tests/deploy-package.test.js` was read completely; its SPA entry and recursive public JS/CSS packaging assertions are present.

## Full-file read inventory

### Task and research material

- `.trellis/tasks/12-10-admin-console-rebuild/check.jsonl`
- `prd.md`, `design.md`, `implement.md`, `task.json`, `implement.jsonl`
- `briefs/pi-backend-part3.md`, `briefs/pi-backend.md`, `briefs/pi-docs.md`
- `research/admin-test-contract.md`
- `research/part3-backend-static-review.md`
- `research/part3-browser-update-report.md`
- `research/pi-backend-report.md`
- `research/pi-docs-report.md`

### Changed browser/package checks

- `tests/browser-smoke.cjs` (398 lines)
- `tests/account-bindings-browser.cjs` (373 lines)
- `tests/carrier-phone-browser.cjs` (643 lines)
- `tests/icon-font-loading-browser.cjs` (350 lines)
- `tests/user-import-upload-browser.cjs` (667 lines)
- `tests/user-table-sort-browser.cjs` (841 lines)
- `tests/security.test.js` (660 lines)
- `tests/deploy-package.test.js` (116 lines)
- `scripts/check-syntax.js` (41 lines)
- `tests/support/fixture.js` (complete)
- `tests/admin-lists.test.js` (complete; assertion review only, not a repeated backend implementation review)

### Admin SPA and docs source

- `public/js/admin/core.js` (354 lines)
- `public/js/admin/main.js` (260 lines)
- `public/js/admin/pages/apps.js` (339 lines)
- `public/js/admin/pages/bindings.js` (193 lines)
- `public/js/admin/pages/security.js` (563 lines)
- `public/js/admin/pages/smtp.js` (174 lines)
- `public/js/admin/pages/tokens.js` (143 lines)
- `public/js/admin/pages/user-detail.js` (251 lines)
- `public/js/admin/pages/users.js` (441 lines)
- `public/js/admin/package.json`
- `public/css/vaultsso-admin.css` (2,643 lines)
- `public/css/vaultsso-docs.css` (565 lines)
- `public/js/docs/api-docs-content.js` (2,118 lines, EOF reached)
- `public/js/pages/docs/api-docs.js` (211 lines)
- `public/js/vendor/htm-3.1.1-mini.umd.js` and both vendor license files
- `public/js/shared/icon-font.js` (complete)
- `public/css/vaultsso-base.css` (588 lines; complete)
- `views/admin/index.html`
- `views/docs/api.html`
- `views/page-registry.js`
- `scripts/build-deploy.js`
- `package.json`
- `.github/workflows/build-and-release.yml`

### Supporting excerpts/diffs only — not full-file reads in this review

- `public/js/shared/i18n.js`: navigation labels and language-change implementation anchors.
- `server.js`, `models/User.js`, `models/ExternalIdentity.js`, `tests/support/memory-db.js`: current diffs and focused contract anchors only. The main session's existing full-file backend review was not repeated.
- `public/js/vendor/vue-3.5.45.runtime.global.prod.js`: filename/template inclusion inspected; minified runtime not read in full or independently audited.
- Staged legacy admin deletions: inventory inspected. Complete replacement sources, not every deleted legacy body, were the review target.

### Specs and guides

- `.trellis/spec/frontend/index.md`
- `.trellis/spec/frontend/surface-guidelines.md`
- `.trellis/spec/frontend/user-list.md`
- `.trellis/spec/frontend/icon-font-loading.md`
- `.trellis/spec/frontend/auth-feedback.md`
- `.trellis/spec/frontend/quality-guidelines.md`
- `.trellis/spec/frontend/type-safety.md`
- `.trellis/spec/backend/index.md`
- `.trellis/spec/backend/user-import.md`
- `.trellis/spec/backend/account-bindings.md`
- `.trellis/spec/backend/phone-auth.md`
- `.trellis/spec/backend/user-applications.md`
- `.trellis/spec/backend/account-erasure.md`
- `.trellis/spec/backend/deployment.md`
- `.trellis/spec/backend/quality-guidelines.md`
- `.trellis/spec/guides/index.md`
- `.trellis/spec/guides/cross-layer-thinking-guide.md`
- `.trellis/spec/guides/code-reuse-thinking-guide.md`
- `.trellis/workflow.md`
- `.agents/skills/trellis-start/SKILL.md`
- `.agents/skills/trellis-check/SKILL.md`
- `.agents/skills/trellis-before-dev/SKILL.md`

## Verification status and CI evidence required

No local verification is claimed. GitHub Actions must provide:

1. `check:syntax` and backend test results, including the new admin-list tests and security guards.
2. All `check:browser` suites green, especially the import result viewport assertion, SPA route markers, active-only security tabs, delayed-font Teleport checks, and pagination boundary.
3. Deployment ZIP validation with the complete recursive `public/js` module tree and docs content.
4. Image-validation success for the committed SHA.
5. CI logs and screenshots for any failure-driven UI fix; no UI fix should be inferred from this static review alone.

Conclusion: the Part 3 test updates preserve the stated intent and have stronger SPA/data readiness than the old iframe/load-status checks. One minimal test-only docs readiness fix was applied. This review is not a runtime pass; the import result viewport contract and the previously documented SPA cache/tombstone concerns are the highest-confidence follow-ups for CI/owner action.
