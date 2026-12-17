# Child 3: Sync HTTP API Routes & Model Mutation Capture — Design

Authoritative contracts: `.trellis/tasks/12-17-multi-node-sync/design.md` (Sections 3, 4.9–4.10, 5).

## Implementation Notes

1. **Zero-Coupling Import for Wave 1**:
   - `capture.js` imports `isReplicating` from `./context` cleanly (or gracefully checks a safe helper if `./context` is loaded at runtime; since `wBR:p2` builds `services/sync/context.js` in parallel, `capture.js` should use `require('./context')` lazily or check `isReplicating()` from `./context`—if running unit tests in Wave 1 before `context.js` lands, verify via stub or wait for `context.js` or inject `isReplicating` option in `configureCapture({ outboxStore, engine, isReplicating })` with default fallback to `require('./context').isReplicating`!).
   - Injecting optional `isReplicating` in `configureCapture` makes `tests/sync-routes.test.js` 100% independent of `wBR:p2` during Wave 1!
2. **Exact Row Capture Strategy in Models**:
   - Always check `if (!capture.isCaptureActive()) return result;` FIRST so disabled mode performs **zero extra queries**!
   - When active:
     - For `create` / `update` / `upsert` methods that already return or read the updated row: pass the full row directly to `capture.emitUpsert(this.pool, entityType, row)` (or fetch by PK on `this.pool` when a partial `UPDATE` only returns `affectedRows === 1`, e.g., `User.updatePassword`, `User.advanceTotpCounter`, `Session.revoke`, `EmailVerificationCode.consume`).
     - Strip/never emit `phone_e164` on `users` rows (or let `entities.js` strip generated columns too—belt and suspenders!).
     - For single-row deletes (`delete`, `consumeAuthCode`, `Captcha.consume`, `RateLimit.clear`, `OidcProvider.delete`, `Client.delete`, `Authenticator.delete`): emit `capture.emitDelete(this.pool, entityType, pkValue)`.
     - For scoped bulk deletes (`Token.revokeByUser`, `Token.revokeByClient`, `Authenticator.deletePendingByUser`, `Authenticator.deleteAllByUser`, `Session.revokeAllByUser`, `Session.revokeOtherSessions`): emit either exact affected row upserts/deletes or `emitDeleteWhere(this.pool, entityType, predicate)`.
     - Note: for `Session.revokeAllByUser` / `Session.revokeOtherSessions` / `EmailVerificationCode.invalidate`, fetch/emit updated rows or emit scoped update/delete cleanly so remote nodes see the exact `revoked_at` / `consumed_at` timestamp!
     - For `deleteExpired()` background cleanups: DO NOT flood peers with expired-row deletes (every node runs its own `setInterval` cleanup locally!). Only capture explicit user/admin/security mutations!
3. **Atomic Transaction Services (`account-erasure.js`, `account-merge.js`, `oidc-account-merge.js`)**:
   - In `account-erasure.js`: BEFORE `await connection.commit()`, call `capture.emitBatch(connection, [{ entity_type: 'users', entity_key: user.id, op: 'account_erasure', payload: { user_id: user.id, anonymous_id: anonymousId, deleted_at: deletedAt.toISOString(), user_tombstone: fieldsWithId, audit_log_row: auditLogRow, original_username: user.username, original_email: user.email } }], { deferredNotify: true })`; IMMEDIATELY AFTER `await connection.commit()`, call `capture.notifyCommitted()`.
   - In `account-merge.js` and `oidc-account-merge.js`: BEFORE `await connection.commit()`, capture moved `user_identities` upserts, updated `user_app_usage` upserts, target `users` upsert (if updated), `delete_where` for cleared `email_verification_codes`, and `delete` for `sourceUserId` (with `{ deferredNotify: true }`); IMMEDIATELY AFTER `await connection.commit()`, call `capture.notifyCommitted()`.
4. **Raw Body Verification on `/internal/sync/*`**:
   - Attach router-scoped `express.json({ limit: '5mb', verify: (req, _res, buf) => { req.rawBody = buf; } })` BEFORE `authMiddleware` inside `createInternalSyncRouter` so `server.js`'s default `express.json()` does not consume the body first (or ensure `server.js` mounts `/internal/sync` before global `defaultJsonParser`). Note that explicitly in code comments for Wave 2!
5. **Security**:
   - Never leak stack traces or `SYNC_SHARED_SECRET` in error JSON responses.
   - Return `400` on invalid query params (`after_seq < 0`, `limit > 500`, non-array `events`, `events.length > 500`), `404` on unknown peer/conflict ID, `409` when triggering peer push/pull/resync while sync is disabled.
