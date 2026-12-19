# Child 3: Sync HTTP API Routes & Model Mutation Capture — Implementation Plan

Assigned Worker: `wBR:p4` (Pi-3)

## Owned Files (Wave 1 Exclusive — DO NOT commit during Wave 1!)
- `services/sync/capture.js`
- `services/sync/routes.js`
- `models/User.js`
- `models/Authenticator.js`
- `models/Client.js`
- `models/OidcProvider.js`
- `models/ExternalIdentity.js`
- `models/UserAppUsage.js`
- `models/LoginLog.js`
- `models/Session.js`
- `models/Token.js`
- `models/EmailVerificationCode.js`
- `models/PhoneChallenge.js`
- `models/Captcha.js`
- `models/RateLimit.js`
- `services/account-erasure.js`
- `services/account-merge.js`
- `services/oidc-account-merge.js`
- `tests/sync-routes.test.js`

### Explicitly DO NOT Touch in Wave 1
- `server.js`, `db/init.js`, `config/runtime.js`, `scripts/check-config.js`, `services/sync/{context,hlc,outbox,entities,config,auth,transport,engine}.js`, `public/*`, `tests/support/memory-db.js`, `.env.example`, `docs/*`

## Ordered Checklist

1. Create `services/sync/capture.js` implementing parent `design.md` §4.9 (safe lazy context check, zero-op when disabled or replicating, `includeRateLimits` guard, `deferredNotify` + `notifyCommitted()`).
2. Create `services/sync/routes.js` implementing `createInternalSyncRouter` and `createAdminSyncRouter` per parent `design.md` §4.10 (with router-local `express.json({ limit: '5mb', verify })`, `Cache-Control: no-store`, strict validation, error codes).
3. Instrument all 13 `models/*.js` write methods with `capture` calls (always gated by `if (capture.isCaptureActive())` so disabled single-node runs zero extra SQL; skip periodic `deleteExpired()` sweeps).
4. Instrument `services/account-erasure.js`, `services/account-merge.js`, and `services/oidc-account-merge.js` with transactional `deferredNotify: true` + post-commit `capture.notifyCommitted()`.
5. Write `tests/sync-routes.test.js` covering:
   - `/internal/sync/events` POST & GET, `/internal/sync/snapshot`, `/internal/sync/status` (valid, invalid payloads, auth rejection, `Cache-Control: no-store`).
   - `/api/admin/sync/overview`, `/peers/:nodeId/{push,pull,resync}`, `/conflicts`, `/conflicts/:id/resolve` (admin guard, disabled state, 404 unknown peer/conflict).
   - `capture.js` active vs disabled vs replicating suppression, `rate_limits` opt-in guard, transactional deferred notify (commit fires notify, rollback does not).
   - Model instrumentation smoke checks using mock outbox store verifying events emitted by `User`, `Session`, `Token`, `OidcProvider`, `PhoneChallenge`, `account-erasure`.
6. Run validation:
   - `node --check services/sync/capture.js services/sync/routes.js models/*.js services/account-erasure.js services/account-merge.js services/oidc-account-merge.js`
   - `node --test tests/sync-routes.test.js`
   - Spot-check existing model/service tests (e.g. `node --test tests/phone-challenge.test.js tests/account-erasure.test.js tests/account-merge.test.js`).
