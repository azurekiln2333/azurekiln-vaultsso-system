# Pi backend report — admin console SPA

## Files changed

- `models/User.js`
  - Added `status` to the safe projection in `findAll()`; the model still does not select account credentials.
  - Added `findSummariesByIds(ids)`, using parameterized `IN` clauses in batches of at most 500 IDs and selecting only `id`, `username`, `name`, and `email` for the account-bindings projection.
- `models/ExternalIdentity.js`
  - Added `findByUserIds(ids)`, deduplicating IDs and fetching identities in parameterized batches of at most 500. The query keeps identities ordered by user ID and creation time so each user's serialized identity list retains its existing order.
- `server.js`
  - `serializeUser()` now emits `status: 'deleted'` only for deleted rows and defaults other/missing values to `'active'`; existing serialized properties are unchanged.
  - `GET /api/users` now fetches identities in batches and groups them in memory. The array order and per-user `identities` shape are preserved.
  - `GET /api/admin/account-bindings` now fetches safe user summaries in batches instead of looking up one user per account. Account ordering, projections, bindings, applications, and `{ accounts: [...] }` envelope are preserved.
- `tests/support/memory-db.js`
  - Updated the user-list projection fixture to include status and added support for both batched `IN` queries.
- `tests/admin-lists.test.js`
  - Added coverage for active/deleted/defaulted status and retained serializer fields; 1,400+ user identity batching and identity ordering; parameterization, de-duplication, and empty input; 1,001-account bindings batching and response order; and unchanged clients, tokens, security-log, and authorization response shapes.
- `.trellis/tasks/12-10-admin-console-rebuild/research/admin-test-contract.md`
  - Recorded the admin browser-test contract grouped by page, including file/line references, selectors, text, route use, iframe coupling, viewport/overflow assertions, and screenshot names.

## API shape / implementation notes

No unresolved response-shape questions. `GET /api/users` remains the same array of serialized users with `identities`; `status` is the requested additional user property. The account-bindings endpoint still returns `{ accounts: [{ user, bindings, applications }] }` with the same projections and order. The client, token, and security-log listing implementations each use one list query and did not need an N+1 change.

Batch size is 500 to stay comfortably within common database parameter limits. Empty inputs return an empty array without emitting invalid `IN ()` SQL. Values are bound parameters; only placeholder counts are generated from the bounded batch length.

## Verification and constraints

Per your instruction, I did not run npm, Node, tests, builds, syntax checks, git commit, or git push. The new backend tests are added but remain unexecuted locally; GitHub Actions should run them. The 14 `tests/*-browser.cjs` files requested in the brief and `tests/browser-smoke.cjs` were read in full for the contract inventory; no browser tests were edited.

I did not edit admin UI, documentation UI, or other excluded frontend paths. The working tree also contains SPA-related edits/deletions and other untracked work outside this backend scope; I left those files untouched.

Stopped here as requested. Waiting for Part 3.
