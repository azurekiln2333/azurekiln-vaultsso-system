# Design — Round 2 admin SPA / Part 3 integration

This document supersedes the earlier ledger/iframe design. The reviewed Round 2 requirement set is in `prd.md`; the operational Part 3 contract is in `briefs/pi-backend-part3.md` and the user's subsequent docs-content commit gate.

## Boundaries and ownership

Claude owns the existing prepared UI: `views/admin/index.html`, `public/js/admin/**`, vendor runtime, admin stylesheet and docs template/renderer/styles. Part 3 adapts browser tests, validates backend list changes and authorization boundaries, packages the prepared work and iterates only from GitHub Actions evidence. No UI redesign, local npm/Node/test/build/syntax checks, production deployment, main push, force-push, history rewrite or unrelated-file staging is permitted.

## SPA and compatibility contracts

- One guarded HTML entry serves legacy admin HTML paths and `/admin`, `/admin/*`. The router maps legacy entries to clean History-API URLs, including user detail IDs, phone focus and security tabs; navigation does not create another document.
- Vue runtime plus htm uses external same-origin scripts under the production CSP, with no compiler/build step. `public/js/admin/package.json` supplies the nested ESM scope for file-based CI syntax checks without changing server CommonJS.
- `main#adminMain[data-admin-route]` identifies the active page; data responses and rendered fields/rows establish readiness. Loading-count status chatter is not a readiness contract.
- Existing sort/action/form selectors remain. Users sort the complete filtered list before pagination (default 50; 20/50/100 sizes). Security renders only the active tab. Import and client dialogs are Teleported only while open and do not dismiss on backdrop clicks. Bindings use account summary rows with expandable per-app/provider identifiers.

## Backend data flow

`User.findAll` preserves its safe explicit projection and adds status. The shared serializer emits deleted only for tombstones, active otherwise. User list identities use deduplicated parameterized IN batches of at most 500 and group back into original user order. Bindings batch only safe user summary columns, retaining relation/account order and the accounts envelope. No migration, public-client/OAuth scope change or authentication policy change is introduced.

## Documentation delivery

The docs renderer consumes plain `window.VaultApiDocs` locale data through text nodes. The content owner provides zh/en/zh-TW and `research/pi-docs-report.md`. Never stage or commit `public/js/docs/api-docs-content.js` before that report exists. Even after completion, deliver the content in its own commit and push, separate from the other prepared changes.

## Verification, rollout and rollback

Only GitHub Actions verifies syntax/backend, every browser suite, deployment ZIP and nonpublishing runtime image. Preserve failures and screenshot/log evidence; no weakened assertions to mask a product regression. Feature branches intentionally skip the publishing image job. Commits/pushes are restricted to `feat/admin-vue-spa` on remote `github`; a later merge/publish is outside Part 3. Rollback uses new revert commits, never destructive reset or rewritten history.

Static-review observations (cached stale detail security fields, tombstone action UX, pre-existing incomplete list security projection, mixed-case deep-link behavior) are recorded in research. They are not silently fixed or declared runtime-proven by this integration step.
