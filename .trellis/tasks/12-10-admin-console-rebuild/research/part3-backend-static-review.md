# Part 3 — backend / SPA integration static review

## Scope, provenance and limits

- Delegated task: `.trellis/tasks/12-10-admin-console-rebuild`.
- `python ./.trellis/scripts/task.py current --source` returned `Current task: (none)` / `Source: none`. I read `.trellis/workflow.md` and the complete delegated task directory, then used the explicit task path from the delegation. I did **not** create/activate a task or change the session pointer.
- Actual branch, checked at the start and end of source inspection: **`feat/admin-vue-spa`**. HEAD: `19693cb8f37483896fcc8fb5421633695800ba41`. This review covers the prepared **working-tree** changes, not just that commit.
- The task's older `design.md`, `implement.md`, original PRD section and `task.json.branch` still describe the ledger/iframe/main workflow. The Round 2 PRD and Part 3 brief describe the SPA. The delegation's read-only scope and `feat/admin-vue-spa` restriction control this review; none of that metadata was changed.
- No npm, Node, test, browser, build, syntax-check or Python verification simulation was run. The only Python command was the explicitly requested task resolver. Git use was inspection only; no stage, commit, push, branch switch, stash or reset. No agents were dispatched.
- This report is the only file written. No code, spec, platform configuration, task metadata, `.trellis/tasks/11-02-*` or `docs/compliance` was modified.
- Findings below come from complete file reads. Searches/diffs were used afterward to locate lines and attribute changes, not as substitutes for reading source. There is **no claim of CI success or runtime verification**.

## Executive assessment

The prepared backend batching is structurally sound: parameterized, deduplicated, sequential batches of 500; empty-input short circuits; no per-account lookup inside the account-bindings loop; original response envelopes and safe account-binding projections retained. The new SPA HTML routes have both the early page guard and the existing administrator authorization check. I found no static authorization bypass in those changes.

There are nevertheless concrete integration problems and coverage gaps:

| ID | Priority | Finding | Attribution |
| --- | --- | --- | --- |
| F1 | P1 | Cached detail forms can overwrite a newer role/ban change made from the list | New SPA cache / existing full-form PUT integration |
| F2 | P2 | Deleted-account rows still offer a successful-looking deletion that the backend deliberately does not perform | New status presentation / permanent-tombstone contract |
| F3 | P2 | List projection emits incorrect default values for three existing serializer fields; new tests do not detect it | Pre-existing production projection defect, previously hidden by the memory adapter |
| F4 | P2 | No backend regression covers clean SPA page guards for both anonymous and ordinary users | Coverage gap in the prepared route change, not evidence of a bypass |
| F5 | P3 | Case-insensitive backend SPA routes and case-sensitive browser routing disagree | New deep-link compatibility issue |

P1 means a normal administrator workflow can silently reverse a security-relevant change. P2 items are functional/contract or security-regression coverage concerns. P3 is compatibility hardening. The low-priority SQL ordering limitation is separated below rather than presented as a proven regression.

## Detailed findings

### F1 — P1: KeepAlive retains stale security values and full-form saves can undo newer changes

**Locations**

- `public/js/admin/main.js:90-92`: detail cache key is `user:<id>`.
- `public/js/admin/main.js:251`: every page, including each user detail, is cached with `KeepAlive` (maximum six entries).
- `public/js/admin/pages/users.js:83-93,161-175`: list fetch happens on mount; inline role/ban updates patch only the list's own `users` ref.
- `public/js/admin/pages/user-detail.js:50-77`: the detail form loads server state only on mount; there is no activation refresh, cache invalidation or route/focus watcher.
- `public/js/admin/pages/user-detail.js:79-94`: a save submits all fields, including `role`, `banned`, `emailVerified` and `phoneVerified`, from that cached form.
- `server.js:5440-5583`, especially `5570-5583`: PUT applies those values and revokes credentials as needed, but has no profile/security revision check. The unchanged-phone predicate at `5495` guards a phone value only; it cannot reject a stale role or ban.

**Concrete static flow**

1. Open an ordinary, unbanned user's detail. Its cached form stores `banned=false` and `role='user'`.
2. Return to the list through the SPA, then use the inline action to ban that same account. The backend persists the ban and the list receives the updated user.
3. Open the same detail again. `KeepAlive` reuses `user:<id>`, so its `onMounted(loadUser)` does not run again. The cached form still has `banned=false`.
4. Edit only the display name and save. The form also sends the stale `banned=false`, and the existing PUT handler accepts it. This silently unbans the account. The same problem applies to newer role changes.

The reverse synchronization is also absent: a successful detail save updates only detail state; returning to a cached list leaves its row/counters stale. This is not a problem with the batch SQL. It is a newly persistent client cache disagreeing with an existing full-form mutation contract.

**Related focus-contract symptom:** reopening an already cached detail with `?focus=phone` does not run the focus code at `user-detail.js:74`, because that code runs only during the initial load. A direct `page.goto` test cannot establish that the in-SPA focus behavior works.

**Recommendation for the owner**

Invalidate/update cached list and detail data after mutations, and define an activation-time refresh or revision policy for detail forms. Do not silently discard intentional unsaved edits; distinguish those from stale server state. A changed-field PATCH policy or server-side revision conflict can additionally prevent lost updates. This requires an implementation decision, not a styling redesign.

**CI regression needed:** navigate inside one SPA session, visit detail, return and ban/change role in the list, reopen the same detail, edit another field, and assert the newer security state survives. Test the opposite detail-to-list flow and cached `?focus=phone` navigation. No local execution was performed.

### F2 — P2: tombstones remain deletable-looking/editable-looking in the SPA

**Locations**

- `.trellis/spec/backend/account-erasure.md`, permanent tombstone / idempotence contract.
- `services/account-erasure.js:68-82`: erasure persists `status='deleted'`, anonymous username/email, null name, `banned=true`, and retains the user ID.
- `models/User.js:394-396`: `DELETE FROM users WHERE id = ? AND status <> 'deleted'`; the method returns true regardless of affected rows.
- `server.js:5586-5619`: admin DELETE returns 204 after calling that method, including for an existing tombstone.
- `public/js/admin/pages/users.js:177-183`: any 204 removes the row locally and displays `用户已删除。`.
- `public/js/admin/pages/users.js:343-379`: deleted status disables the role select and hides ban actions, but **does not hide/disable the delete or edit action**.
- `public/js/admin/pages/user-detail.js:79-94,161,193-244`: detail has no deleted/read-only branch; its badge treats the tombstone as merely banned and the editor remains available.

**Consequence**

Select the `已注销` filter and confirm deletion of a tombstone. The UI removes it and reduces local counts, but the database deliberately keeps it so erasure retries can return `already_deleted`. Refresh makes the same row reappear. The newly visible deleted status therefore offers an operation whose apparent success contradicts durable state.

Editing is similarly misleading. For example, after supplying the missing required name, the full detail form sends `phoneVerified=false` for a tombstone with no phone. The route adds an expected-null phone guard, the model's deleted-state predicate affects zero rows, and the request can produce `PHONE_VERIFICATION_STALE` / a phone-conflict message rather than a deleted-account explanation. This does **not** resurrect the account: the model's deletion-state guard remains authoritative.

**Recommendation:** make tombstones inspectable/read-only and remove misleading destructive/edit controls, or provide explicit status-aware API outcomes and matching presentation. **Do not remove the model's tombstone preservation guard** to make the UI's delete action appear to work.

**CI regression needed:** seed an actual erased account, verify its `已注销` classification, exercise allowed inspection, and ensure the UI never claims to remove the permanent tombstone. Retain backend idempotence tests.

### F3 — P2: safe list projection does not supply all non-secret fields consumed by serializeUser

**Locations**

- `models/User.js:133-138`: explicit list SELECT includes status but omits `phone_verified_at`, `totp_enabled` and `captcha_required`.
- `server.js:1200-1202`: serializer maps those missing columns to `phoneVerifiedAt=null`, `totpEnabled=false` and `captchaRequired=false`.
- `tests/support/memory-db.js:460-463`: the revised adapter now correctly limits returned rows to the selected columns. Before this change it returned entire fixture users for this SQL.
- `tests/admin-lists.test.js:47-99`: the test checks serializer key names and several values, including `phoneVerified`, but not the corresponding timestamp or a truthy TOTP/CAPTCHA flag.

**Attribution matters**

The production SELECT already omitted these three fields before this task; adding status did not remove them. The adapter change is a correctness improvement, not a reason to restore whole-row fixture reads. However, the report/test wording “retains every existing field” currently establishes key presence, not correct values. A phone-verified account with a stored verification time still comes back from `/api/users` with `phoneVerifiedAt=null`; enabled MFA/forced-CAPTCHA state is reported as false. Detail GET uses `findById` and can report different values for the same account.

**Recommendation:** either deliberately document that the list fields are not meaningful, or (preferably if existing serializer semantics are the contract) include these three **non-secret** columns in the safe projection and assert their values with truthy fixtures. Keep password hashes, TOTP secrets and recovery codes excluded. Do not use `SELECT *` as a workaround.

This is a pre-existing defect and a newly exposed test gap, not a claim that the batching introduced a security bypass.

### F4 — P2: clean admin-route authorization has no complete backend regression

**Locations**

- `server.js:2042-2077`: new `/admin` + `/admin/*` classification and guarded SPA handler.
- `tests/security.test.js:219-229`: API checks exercise both anonymous and ordinary sessions, but page checks call only anonymous `f.request(route)`, and cover only legacy URLs.
- `tests/admin-lists.test.js:232-244`: useful authentication checks cover list APIs, not page/deep-link routes.

The existing page-test title claims ordinary-user coverage that the page loop does not actually perform. None of the inspected backend tests asserts refusal of `/admin/users` or `/admin/security/phone` for a real ordinary session, and none positively proves that an administrator receives the SPA HTML on those paths. A mistaken universal 404 could satisfy `notEqual(status, 200)`.

**Static assessment of implementation:** the early guard and final handler both use the same administrator/session helpers; normalized case/trailing-slash handling is present. I did **not** find a bypass. The finding is missing regression protection for a security boundary newly broadened to wildcard routes.

**Recommendation / CI coverage:** table-drive `/admin`, `/admin/`, `/admin/users`, a real `/admin/users/<id>`, `/admin/security/phone`, and case/trailing-slash variants. Check anonymous login redirects, ordinary-user denial redirects, and authorized 200 with the `admin/index.html` entry rather than a login page. Preserve legacy checks and keep unsupported percent-encoded static-path spellings rejected instead of assuming they should serve the SPA.

### F5 — P3: mixed-case deep links serve the SPA but resolve to the wrong page

**Locations**

- `server.js:144-148,2042-2077`: guards normalize casing; the application does not enable case-sensitive Express routing, so route matching is case-insensitive.
- `public/js/admin/main.js:49-72`: legacy HTML URL mapping lowercases the pathname.
- `public/js/admin/main.js:76-87`: clean-path parsing compares `parts[0]` and the section/tab names case-sensitively.

An authorized `/ADMIN/SECURITY/PHONE` request can receive the correct SPA entry from the backend, then `parseRoute` sees `parts[0] !== 'admin'` and displays the users page. `/admin/SECURITY/phone` also falls back to users. This is not an authorization failure; the guard still runs. It is inconsistent backend/frontend deep-link semantics.

**Recommendation:** choose a canonical clean-path policy. Normalize/redirect literal route segments while preserving user-ID case/data, or consistently reject unsupported casing. Add one CI deep-link regression if case-insensitive compatibility is intended.

## Batching, projection and status checks that look correct

### User-list batching

- `User.findAll()` retains an explicit user-column projection and adds status; no credential fields were added.
- `ExternalIdentity.findByUserIds()` deduplicates IDs, returns immediately for `[]` because the loop does not execute, limits each batch to 500, and binds every ID through `?`. Only placeholder count is generated in SQL.
- The endpoint groups by `identity.user_id` and maps the original `users` array (`server.js:5407-5422`), so missing identities yield `[]` and user response order is not replaced by IN-query order.
- For N distinct users the identity-query count becomes `ceil(N / 500)` instead of N. Batch processing is sequential, not an unbounded parallel flood of database requests.
- The serializer itself is unchanged for identities; malformed profile JSON still becomes `{}`. This endpoint intentionally retains the old `identities[].profile` field. Do not describe that old endpoint as having the narrower raw-profile-free account-bindings projection.
- `tests/admin-lists.test.js` exercises more than 1,400 users, empty input, duplicate IDs, parameterization and creation-time ordering. These are source-reviewed assertions, not executed results.

### Account-bindings batching and safe projection

- `server.js:6202-6230` still fetches identities, app usage, provider configuration and clients in four list calls. It preserves the identity-first, usage-second user-ID Set insertion order.
- `User.findSummariesByIds()` selects exactly `id, username, name, email`; returned row order is irrelevant because the handler builds a Map and iterates the original user-ID list.
- Missing target users continue to be skipped. OAuth-only users still receive `bindings: []`; binding-only users still receive `applications: []`.
- `serializeAccountBinding()` and `serializeAppUsage()` remain explicit projections. Provider secrets, raw identity profiles and bearer tokens are not forwarded by the account-bindings endpoint. Name/email fallback behavior and `{ accounts: [...] }` remain unchanged.
- No additional per-user query is hidden in either relation-population loop.
- The new tests cover more than 1,000 summaries, relation/account ordering, missing users, removed configuration, disabled providers, retained app-name snapshots and safe keys.

### Other list endpoints

- `Client.findAll()` performs one list query; the API maps through `serializeClient`, which omits the secret hash.
- `Token.findAllAccessTokens()` joins users/clients in one query. The API omits token material.
- `LoginLog.findRecent()` performs one bounded list query and maps audit fields without per-row reads.
- The UI calls `/api/admin/security/logs?limit=50`, matching the real route, not a guessed `/api/admin/login-logs` endpoint.

### Status

- `serializeUser()` emits `'deleted'` only for exact deleted rows and defaults missing/other values to `'active'`, as requested.
- This shared serializer adds status to other serialized-user responses as well, not only `/api/users`; this is an additive shared-serializer effect, not an ID-token/UserInfo claim change. `scopedUserClaims()` is separate and was not broadened.
- Erasure already creates the tombstone and removes identities/app usage. The added status read does not introduce a migration: schema version 8 already defines and explicitly migrates `users.status`.
- Existing authentication helpers reject deleted users independently of how the list renders status.

## SQL ordering limitation — residual, not a proven batching regression

`ExternalIdentity.findByUserId()` sorts only by `created_at`; the new batched query sorts by `user_id, created_at` (`models/ExternalIdentity.js:113-133`). Both lack a deterministic tie-breaker for one user's identities sharing a timestamp. `db/init.js` defines `created_at TIMESTAMP` without fractional precision, so equal-time rows are plausible.

The memory adapter's stable JavaScript sort and the new test's different-day fixtures cannot establish exact real-MySQL tie order. The new method preserves ascending creation-time groups, but “identical identity order” is too strong for equal timestamps. Since the old SQL also left ties undefined, I would not block this change solely on that basis. If deterministic ties become a contract, define the same secondary ordering in both methods and cover it with real-MySQL evidence in the authorized CI/integration environment.

## SPA guarding — static trace

1. The legacy URL Set comes from `views/page-registry.js`; every legacy administrator entry now points to `admin/index.html`.
2. `isAdminAppPath()` covers `/admin` and the `/admin/` subtree after case/trailing-slash normalization.
3. Middleware before page handlers rejects anonymous sessions with the existing login redirect and ordinary sessions with the access-denied redirect.
4. Both the legacy page loop and the wildcard SPA handler call `requireAdminUser()` again before `sendFile`.
5. Static public serving is restricted to `/assets`, `/css`, `/js` plus the explicit shared script and docs routes. The change did not add a public static mount of `views/`.
6. Public JS being readable is not a page-guard bypass; sensitive APIs retain their independent administrator checks.

## Syntax-checker answer: the nested ESM scope is already respected

**No scope-related checker modification is indicated by the inspected source.**

- `scripts/check-syntax.js:6-16` walks real filesystem paths and invokes `spawnSync(process.execPath, ['--check', file], ...)` for each `.js`/`.cjs` file.
- It does **not** concatenate files, copy modules into a CommonJS temporary directory, parse external scripts with `vm.Script`, or send their contents through stdin without a filename.
- `public/js/admin/package.json` declares `"type": "module"`. The `admin/main.js`, `admin/core.js` and `admin/pages/*.js` paths are inside that nearest package scope, so file-based Node `--check` uses ESM parsing there.
- `.node-version` selects Node 24 in GitHub Actions. Root `package.json` has no module-type declaration; sibling server/models/scripts stay in the original CommonJS scope. The nested marker does not change those files or the separate plain docs script.
- The HTML branch (`check-syntax.js:17-30`) verifies external script existence after stripping `?v=...`. Its `vm.Script` use is only for inline bodies, which are then rejected for CSP. The SPA entry has external deferred vendor scripts and an external module entry, with no inline code.
- Node syntax parsing does **not** prove that imports resolve or that the SPA runs. That remains a separate browser/integration gate. No Node process was started by this review.

Do not replace browser modules with CommonJS or add `vm.SourceTextModule` merely because the brief mentions it as a fallback. Only a real CI failure that identifies a different checker issue would justify changing the checker.

## Deployment/package/CI integration

- `tests/deploy-package.test.js` calls only `scripts/build-deploy.js` for package construction, listing and archived reads. That complete implementation was inspected, including its native tar/libarchive or zip/unzip fallback; it was not run.
- `collectFiles()` recurses every manifest entry without a `.js`-only filter. Root `package.json.files` includes `views`, `public/css` and `public/js`, so the new admin entry, all page modules, vendor JS **and `public/js/admin/package.json`** are included when those files are committed/present.
- The package test was updated from the removed standalone user page/script to the SPA entry, while retaining recursive enumeration of every source file under `public/css` and `public/js`. The recursive check includes the module-scope marker as well as JS files.
- HTML core references and CSS references are validated both before ZIP construction and from the completed archive. Font/icon assets remain intentionally excluded from ZIPs, with only the explicit fonts stylesheet link exception.
- `validateAssets()` currently checks HTML/CSS references, not JS imports. That is an existing verifier boundary made more important by the new module graph, not a discovered missing import: the inspected `main.js`/page imports point to files actually present. Browser CI must continue to verify that graph at runtime.
- Docker copies all of `views/` and `public/js/`; `.dockerignore` allows their descendants. The marker/modules are not newly excluded from the runtime image. Image assets intentionally differ from ZIP assets as specified.
- `scripts/check-e2e.js` discovers all `tests/*.test.js`; the new `admin-lists.test.js` does not require another registration list.
- `.github/workflows/build-and-release.yml` runs `ci-backend.sh` → locked dependency installation and `npm run check`, the configured browser suites, ZIP build, then nonpublishing image validation. The image-publishing job is intentionally skipped on `feat/admin-vue-spa`; only main/version push events publish.
- At inspection, **`tests/admin-lists.test.js` and `public/js/admin/package.json` were untracked**. This is not a content defect, but they must be included in the owner's scoped commit. `git diff` alone does not include new files. I did not stage anything.

## Suggested CI acceptance focus for the caller

1. Keep the existing large-list, safe-projection, app-usage and erasure suites. Strengthen truthy serializer-field assertions (F3) rather than weakening the now-realistic memory projection.
2. Add both-role page-guard and authorized deep-link checks (F4).
3. Exercise in-SPA return navigation and cross-page mutations without `page.goto` reloads (F1); include cached phone focus.
4. Cover permanent deleted-account presentation/operations without changing erasure storage semantics (F2).
5. Let the real syntax and browser jobs evaluate module scope/runtime; do not add an unneeded parsing workaround based on inference alone.
6. Evaluate the resulting committed SHA in GitHub Actions. This review is static evidence only.

## Full-file read inventory

All paths below were read from line 1 through EOF. Counts are newline counts from inspection (`wc -l`); byte counts for mandatory files are raw on-disk counts. No listed mandatory source was represented by grep fragments alone.

### Mandatory source and packaging files

| File | Lines | Bytes | Read coverage |
| --- | ---: | ---: | --- |
| `server.js` | 6,573 | 301,574 | Eleven contiguous reads, detailed below; EOF reached |
| `models/User.js` | 400 | 15,819 | Complete |
| `models/ExternalIdentity.js` | 178 | 6,271 | Complete |
| `tests/support/memory-db.js` | 1,076 | 56,716 | Reads starting at 1, 481 and 961; EOF reached |
| `tests/admin-lists.test.js` | 285 | 18,969 | Complete |
| `tests/deploy-package.test.js` | 116 | 7,482 | Complete |
| `views/page-registry.js` | 30 | 1,459 | Complete |
| `scripts/check-syntax.js` | 41 | 1,766 | Complete; inspected, never executed |
| `package.json` | 67 | 2,504 | Complete |
| `.github/workflows/build-and-release.yml` | 137 | 4,774 | Complete |
| `scripts/build-deploy.js` | 133 | 6,774 | Complete; all packaging code called by the deployment test |

`server.js` read ranges, without gaps:

1. 1–650
2. 651–1300
3. 1301–1950
4. 1951–2600
5. 2601–3250
6. 3251–3900
7. 3901–4550
8. 4551–5200
9. 5201–5850
10. 5851–6500
11. 6501–EOF, including bootstrap, startup, error handling and final `module.exports`.

### Every task artifact/report present at inspection

| File | Lines |
| --- | ---: |
| `.trellis/tasks/12-10-admin-console-rebuild/task.json` | 25 |
| `.trellis/tasks/12-10-admin-console-rebuild/prd.md` | 49 |
| `.trellis/tasks/12-10-admin-console-rebuild/design.md` | 29 |
| `.trellis/tasks/12-10-admin-console-rebuild/implement.md` | 10 |
| `.trellis/tasks/12-10-admin-console-rebuild/implement.jsonl` | 2 |
| `.trellis/tasks/12-10-admin-console-rebuild/check.jsonl` | 1 |
| `.trellis/tasks/12-10-admin-console-rebuild/briefs/pi-backend-part3.md` | 46 |
| `.trellis/tasks/12-10-admin-console-rebuild/briefs/pi-backend.md` | 25 |
| `.trellis/tasks/12-10-admin-console-rebuild/briefs/pi-docs.md` | 49 |
| `.trellis/tasks/12-10-admin-console-rebuild/research/admin-test-contract.md` | 86 |
| `.trellis/tasks/12-10-admin-console-rebuild/research/pi-backend-report.md` | 33 |

The directory was enumerated again before reporting. No `pi-docs-report.md` or `pi-ci-report.md` existed in that snapshot. The existing browser-contract report was treated as historical context, not as current execution evidence.

### Backend specs — complete directory of Markdown guidelines

| File | Lines |
| --- | ---: |
| `.trellis/spec/backend/index.md` | 51 |
| `.trellis/spec/backend/account-bindings.md` | 133 |
| `.trellis/spec/backend/account-erasure.md` | 97 |
| `.trellis/spec/backend/browser-accounts.md` | 50 |
| `.trellis/spec/backend/database-guidelines.md` | 51 |
| `.trellis/spec/backend/deployment.md` | 265 |
| `.trellis/spec/backend/directory-structure.md` | 54 |
| `.trellis/spec/backend/error-handling.md` | 51 |
| `.trellis/spec/backend/logging-guidelines.md` | 51 |
| `.trellis/spec/backend/moderation.md` | 65 |
| `.trellis/spec/backend/multiple-authenticators.md` | 53 |
| `.trellis/spec/backend/password-verification.md` | 94 |
| `.trellis/spec/backend/phone-auth.md` | 83 |
| `.trellis/spec/backend/proxy-addresses.md` | 109 |
| `.trellis/spec/backend/quality-guidelines.md` | 51 |
| `.trellis/spec/backend/registration-policy.md` | 91 |
| `.trellis/spec/backend/session-duration.md` | 99 |
| `.trellis/spec/backend/user-applications.md` | 42 |
| `.trellis/spec/backend/user-import.md` | 63 |

The generic database/quality/error/logging/directory documents contain placeholders. Findings rely on actual source and the defined account, deployment and integration contracts, not invented conventions.

### Additional complete source reads used to trace contracts

| File | Lines | Purpose |
| --- | ---: | --- |
| `tests/support/fixture.js` | 206 | Authentication/session/query-capture fixture behavior |
| `tests/security.test.js` | 640 | Actual administrator page/API guard coverage |
| `scripts/check-e2e.js` | 11 | Backend test discovery |
| `scripts/ci-backend.sh` | 7 | Backend CI command chain |
| `.node-version` | 1 | CI Node major |
| `models/Client.js` | 111 | Client list SQL and secret exclusion boundary |
| `models/Token.js` | 236 | Joined list query, token hashing/revocation |
| `models/UserAppUsage.js` | 33 | Usage-list ordering/query shape |
| `models/LoginLog.js` | 91 | Bounded audit-list query |
| `models/Authenticator.js` | 90 | Account lifecycle transaction/lock boundary |
| `services/account-erasure.js` | 107 | Tombstone persistence and idempotence |
| `services/account-write.js` | 20 | Identity/token insert active-account guard |
| `db/init.js` | 456 | Status schema, relation FKs, timestamp precision and explicit migration |
| `config/database.js` | 37 | Real database driver configuration |
| `views/admin/index.html` | 20 | SPA entry, CSP-compatible external scripts |
| `public/js/admin/package.json` | 5 | Nested ESM scope |
| `public/js/admin/main.js` | 260 | Router, legacy mapping, KeepAlive/cache keys |
| `public/js/admin/core.js` | 354 | Requests, statuses, shared lifecycle exports |
| `public/js/admin/pages/users.js` | 441 | Status filters, mutations, cached list |
| `public/js/admin/pages/user-detail.js` | 251 | Full-form mutation, focus and cached detail |
| `public/js/admin/pages/bindings.js` | 193 | Account-bindings response consumer |
| `public/js/admin/pages/apps.js` | 339 | Clients response consumer |
| `public/js/admin/pages/tokens.js` | 143 | Tokens response consumer |
| `public/js/admin/pages/security.js` | 563 | Security/audit/provider/phone route consumers |
| `public/js/admin/pages/smtp.js` | 174 | SMTP API/error/status compatibility |
| `Dockerfile` | 40 | Recursive runtime copies and Node version |
| `.dockerignore` | 46 | New module/marker image inclusion |

### Workflow, guide and manifest-referenced spec reads

| File | Lines |
| --- | ---: |
| `.trellis/workflow.md` | 721 |
| `.agents/skills/trellis-start/SKILL.md` | 64 |
| `.agents/skills/trellis-check/SKILL.md` | 111 |
| `.trellis/spec/frontend/index.md` | 47 |
| `.trellis/spec/frontend/surface-guidelines.md` | 61 |
| `.trellis/spec/frontend/user-list.md` | 50 |
| `.trellis/spec/guides/index.md` | 97 |
| `.trellis/spec/guides/cross-layer-thinking-guide.md` | 327 |
| `.trellis/spec/guides/code-reuse-thinking-guide.md` | 223 |

No external documentation or past-session claims were needed to establish these findings. No checks were delegated or executed. Final verification remains exclusively with GitHub Actions under the caller's Part 3 workflow.
