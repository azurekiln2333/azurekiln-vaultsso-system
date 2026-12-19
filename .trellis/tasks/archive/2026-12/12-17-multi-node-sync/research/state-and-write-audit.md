# State, Write-Path, and Storage Audit

Date: 2026-12-17
Scope: `azurekiln-oauth2` multi-node bidirectional API sync (independent per-machine MySQL topology).

## 1. Current Mutable State Inventory

### 1.1 Existing MySQL Tables (`db/init.js`, `SCHEMA_VERSION = 8`)

| # | Table | Primary Key | FK Dependencies | Sync Tier | Special Constraints / Notes |
| --- | --- | --- | --- | --- | --- |
| 1 | `users` | `id` | none | Tier 1 (Core) | Generated stored column `phone_e164` MUST be omitted from INSERT/UPDATE replay. Unique keys: `username`, `email`, `phone_e164`. Erasure tombstone: `status = 'deleted'`, `deleted_at IS NOT NULL`. Monotonic fields: `totp_last_counter`, `totp_revision`. `totp_secret` encrypted via `JWT_SECRET`. |
| 2 | `clients` | `id` | none | Tier 1 (Core) | OAuth2 clients (`secret` stored hashed/protected). |
| 3 | `oidc_providers` | `provider_key` | none | Tier 1 (Core) | Cached in `server.js` memory `OIDC_PROVIDERS` (L662). Replay MUST trigger `refreshOidcProvidersFromDatabase()`. |
| 4 | `settings` | `setting_key` | none | Tier 1 (Core) | Queried directly from DB via `getSettingValue()` (`server.js` L337). |
| 5 | `user_authenticators` | `id` | `user_id -> users(id)` | Tier 1 (Core) | Monotonic field: `last_counter`. |
| 6 | `user_identities` | `id` | `user_id -> users(id)` | Tier 1 (Core) | Unique keys: `(provider, provider_user_id)`, `(provider, provider_secondary_id)`. |
| 7 | `user_app_usage` | `(user_id, client_id)` | `user_id -> users(id)` | Tier 1 (Core) | Merge semantics: `LEAST(first_used_at)`, `GREATEST(last_used_at)`. |
| 8 | `login_logs` | `id` | none | Tier 1 (Core) | 365-day compliance retention; also updated during `account-erasure.js` pseudonymization. |
| 9 | `sessions` | `id` | `user_id -> users(id)` | Tier 2 (Auth) | `revoked_at IS NOT NULL` MUST win over active state. |
| 10 | `access_tokens` | `id` | `user_id -> users(id)` (nullable), `client_id -> clients(id)` | Tier 2 (Auth) | Short-lived; revocable by token/user/client. |
| 11 | `refresh_tokens` | `id` | `user_id -> users(id)`, `client_id -> clients(id)` | Tier 2 (Auth) | Revocable by token/user/client. |
| 12 | `auth_codes` | `code` | `user_id -> users(id)`, `client_id -> clients(id)` | Tier 2 (Auth) | Short-lived, single-use (`DELETE` consumption wins over stale insert). |
| 13 | `email_verification_codes` | `id` | `user_id -> users(id)` (nullable) | Tier 2 (Auth) | Shared by email OTP AND `PhoneChallengeModel` (`purpose LIKE 'phone_%'`). `consumed_at IS NOT NULL` wins; `attempts` monotonic max. |
| 14 | `captcha_challenges` | `id` | none | Tier 2 (Auth) | Short-lived CAPTCHA; sync enabled by default so cross-node login CAPTCHA passes. |
| 15 | `rate_limits` | `rate_key` | none | Tier 3 (Opt-in) | Very high write frequency. Excluded by default (`SYNC_INCLUDE_RATE_LIMITS=false`); opt-in sync supported. |
| 16 | `schema_metadata` | `id` | none | Local-only | Never replicated. |

### 1.2 Current Non-DB Local State (Must Be Unified for Multi-Node)

1. **`data/admin-settings.json` (`services/admin-settings.js`)**:
   - Stores encrypted `smtp`, `turnstile`, and `phoneAuth` settings using `createSecretCipher(JWT_SECRET, 'admin-settings')`.
   - Cached in `server.js` (`adminSettingsOverrides` L53, `turnstileSettings` L54) and `services/email.js` (`transporter` L3).
   - Saved in `server.js` L6028 (SMTP), L6062 (Turnstile), L6468 (PhoneAuth).
   - **Sync requirement**: On save, emit `admin_settings` event containing the already `JWT_SECRET`-encrypted JSON payload (same on-disk schema `version: 1`, never plaintext secrets). On replay, write atomically via `adminSettingsStore.saveRawEncrypted()` (or decrypt+save) and refresh in-memory `adminSettingsOverrides`, `turnstileSettings`, and `applySmtpSettings`.
2. **`OIDC_PROVIDERS` in-memory map (`server.js` L662, `refreshOidcProvidersFromDatabase` L729)**:
   - Currently refreshed only on boot and local admin provider mutations.
   - **Sync requirement**: Any replayed `oidc_providers` event triggers `refreshOidcProvidersFromDatabase()`.
3. **`pendingHuaweiBindings` in-memory `Map` (`server.js` L73, L3069–L3350, 5-min TTL)**:
   - Currently lost when `/huawei/quick-login` hits Node A and `/huawei/bind` or `/huawei/skip` hits Node B.
   - **Sync requirement**: Persist in new table `pending_huawei_bindings` (encrypted payload with `JWT_SECRET`, `expires_at`) and replicate via `sync_outbox`; keep `__pendingHuaweiBindings` export compatibility for tests.
4. **Static cryptographic keys (`services/signing.js`, `.env`)**:
   - `JWT_SECRET` and `OIDC_SIGNING_KEY_FILE` (`keys/oidc-private.pem`, plus optional `OIDC_PREVIOUS_JWKS_FILE`) are operator-provisioned prerequisites that MUST be identical across all nodes in a cluster (never transmitted over sync API).

## 2. Complete Write-Site Inventory

- `models/User.js` (14 write methods: create, update, password, email, phone, totp, recovery_codes, delete)
- `models/Authenticator.js` (7 write methods: create, attempts, activate, counter, delete*)
- `models/Client.js` (3 write methods: create, update, delete)
- `models/OidcProvider.js` (2 write methods: upsert, delete)
- `models/ExternalIdentity.js` (3 write methods: create, update, delete)
- `models/UserAppUsage.js` (1 upsert method)
- `models/LoginLog.js` (2 write methods: create, deleteExpired)
- `models/Session.js` (6 write methods: create, revoke, extend, revokeOthers, revokeAll, deleteExpired)
- `models/Token.js` (12 write methods: access_tokens, refresh_tokens, auth_codes create/consume/revoke/clean)
- `models/EmailVerificationCode.js` (6 write methods: create, attempts, consume, invalidate, updateContext, deleteExpired)
- `models/PhoneChallenge.js` (6 write methods targeting `email_verification_codes` with `purpose LIKE 'phone_%'`)
- `models/Captcha.js` (3 write methods: create, consume, deleteExpired)
- `models/RateLimit.js` (3 write methods: hit, clear, deleteExpired)
- `services/account-erasure.js` (atomic transaction across tokens, sessions, identities, authenticators, app_usage, verification_codes, login_logs, users)
- `services/account-merge.js` (atomic transaction across identities, app_usage, sessions, tokens, verification_codes, users)
- `services/oidc-account-merge.js` (atomic transaction across identities, app_usage, sessions, tokens, verification_codes, users)
- `server.js` (L357 `settings` upsert; L6028/6062/6468 `adminSettingsStore.save`; L3280/3301/3313/3336/3350 `pendingHuaweiBindings`)

## 3. Storage Engine Trade-off Note (MySQL vs PostgreSQL + Redis)

User asked whether switching to PostgreSQL + Redis would outperform MySQL for SSO:
- **PostgreSQL vs MySQL**: In this OAuth2/SSO workload (PK/unique-key point lookups + short InnoDB transactions), MySQL 8.4 and PostgreSQL have virtually identical single-node performance. Real CPU/latency bottlenecks are `bcryptjs`, RSA RS256 signing, and external HTTP calls (Huawei/Tianyi/SMTP/Turnstile/Moderation). All 16 tables, migrations (`ON DUPLICATE KEY UPDATE`, `GET_LOCK`, `GENERATED ALWAYS AS ... STORED`), and 40+ tests are MySQL-specific; migrating to Postgres adds huge risk for near-zero speed gain.
- **Adding local Redis under independent-per-machine topology**: While Redis accelerates local hot reads/rate limits, adding a separate local Redis on every machine doubles the stateful replication surface (syncing both MySQL and Redis). Keeping MySQL as each node's single source of truth + in-memory cache invalidation driven by Sync API replay achieves near-Redis read latency for hot config/providers without dual-store drift.
