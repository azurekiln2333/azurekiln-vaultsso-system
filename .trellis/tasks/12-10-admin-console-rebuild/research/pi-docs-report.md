# pi-docs report — API content for zh / en / zh-TW

## Delivery

Created `public/js/docs/api-docs-content.js`.

- Plain browser script: one `window.VaultApiDocs` data assignment.
- Version: `2026-12`.
- Complete locale objects: `zh`, `en`, and `zh-TW`.
- All locales use the same 22 top-level sections and 10 child sections, in the same order.
- All locales describe the same endpoint sequence. Repeated authorization and token cards describe distinct branches or grants of the same route.
- Nesting stops at two levels.
- Only the prescribed block types are used: `p`, `list`, `note`, `code`, `table`, and `endpoint`.
- Content strings contain plain text, not HTML. Inline backticks belong to the renderer contract.
- Sample code remains a string. The content file does not execute examples, import modules, issue requests, or manipulate the DOM.
- Response examples retain actual server message text. Simplified Chinese wire messages therefore also appear inside English and Traditional Chinese JSON examples. These are not untranslated UI paragraphs.

Created this report at `.trellis/tasks/12-10-admin-console-rebuild/research/pi-docs-report.md`.

### Work boundary

The user explicitly approved reuse of the existing task and prohibited activating it with `task.py start`. I did not create, start, archive, or change task metadata.

I wrote only the content file and this report. I did not edit `server.js`, models, services, templates, CSS, shared scripts, page scripts, or another agent's work. In particular, `views/docs/api.html` and `public/js/pages/docs/api-docs.js` were read-only inputs. The docs template changed concurrently from the old reference page to the new renderer page; I read both versions in full. The final template references `/js/docs/api-docs-content.js` before the renderer.

No npm, Node, application server, test, build, syntax check, browser automation, linter, or network integration was run. No Git command was run. No commit, push, checkout, stash, staging, or other Git write occurred. No CI result is claimed.

## Coverage

| Section ID | Coverage |
| --- | --- |
| `overview` | Credential types, client-secret requirement, terminology, response excerpts, body limits, unsupported flows |
| `quick-start` | Application-server code exchange, per-request PKCE generation, state and nonce, ID Token verification, UserInfo subject check |
| `discovery` | Both metadata paths, JWKS, RSA/RS256, metadata excerpt and claim-advertisement gap |
| `authorization` | GET and POST authorization, defaults, exact redirects, optional-PKCE rules, unsupported OIDC controls, consent redirect alias, discovery and verification probe |
| `tokens` | All three grants, Basic/post authentication, initial ID/refresh conditions, rotation, scope narrowing and service-token restrictions |
| `userinfo` | GET-only access, Bearer transport, required `openid`, current token/client/user checks |
| `token-control` | Access-only introspection, inactive responses, per-token revocation, nonstandard browser logout and redirect allowlist |
| `scopes-claims` | Six advertised scopes, actual extended claims, phone omission, JWT fields and revocation limitations |
| `local-auth` | Public configuration, PNG CAPTCHA, registration, email-code delivery, first-password setup, general reset, QFLI registration closure |
| `login-continuation` | MFA page, pending lookup, header/body/cookie credentials, mailbox versions, manual delivery, next-step credential replacement and source-specific completion |
| `external-login` | OIDC/Tianyi entry and callback, local return paths, registration context, explicit linking and disposable-account merge |
| `huawei-login` | Discovery, quick exchange, binding decision, bind/skip, native OAuth handoff, MFA, phone scope/status, UnionID scope, merge and QFLI phone gate |
| `phone-login` | Aliyun H5/App/SMS login, effective availability, saved OAuth context, profile-phone SMS verification and limits |
| `account` | Session profile schema, own updates, moderation, read-only username/avatar, email-change caveat, identities, application usage, session management and browser account chooser |
| `authenticators` | Named TOTP setup/confirmation/removal, legacy endpoints, account-wide recovery codes, revocation and secret handling |
| `client-registration` | Administrator-only CRUD, field bounds, array delimiters, full update requirements, secret disclosure and PKCE-only code preservation |
| `admin-api` | User list/detail/update/delete, identity inspection, credential revocation, TOTP reset, binding summaries, token audit/delete and raw/pasted import |
| `admin-settings` | Security, logs, SMTP, Turnstile, carrier-phone configuration and external-provider configuration |
| `service-extensions` | Bearer profile edits, authenticated public-profile lookup, QFLI permanent erasure and retry semantics |
| `security` | Separate token/session/proof lifetimes, HTTPS, CORS/origin boundaries and layered rate limits |
| `errors` | Actual status/code combinations, optional error keys, common recovery actions and partial-side-effect warnings |
| `glossary` | One shared zh/en/zh-TW terminology table |

Child section IDs: `quick-start-pkce`, `quick-start-exchange`, `account-discovery`, `verification-probe`, `grant-authorization-code`, `grant-refresh-token`, `grant-client-credentials`, `account-sessions`, `browser-accounts`, and `user-import`.

Static page aliases such as `/login`, `/success`, `/oauth2/success`, `/profile`, and administrator HTML/SPA routes are not presented as separate integration APIs. Their handlers were nevertheless read with the complete server file. `/oauth2/consent` and `/oauth2/mfa` are included because their behavior directly affects authorization and verification.

## Writing and localization

Read the complete controlled-Chinese skill at `E:/MyNewProjects/Skill/asd-ste100-skill-zh/SKILL.md`, its complete `references/writing-rules.md`, and its complete `examples/before-after.md`.

- Chinese steps, errors, and parameter descriptions use Strict-style short, explicit sentences.
- Chinese overview paragraphs use the 中文-顺 mode.
- English uses active, direct technical wording and short procedural sentences. No formal ASD-STE100 certification or approved-dictionary audit is claimed.
- Traditional Chinese uses Taiwan vocabulary, including 伺服器、使用者、應用程式、設定、憑證、工作階段、存取權杖、簡訊、匯入、位元組、連接埠 and 重新導向. It is not character conversion of the Simplified Chinese text.
- Machine names, paths, claims, error keys, and actual example response messages are not localized.
- Long machine identifiers and field inventories are deliberately preserved rather than truncated to a sentence-length target. Examples include `BASE64_OF_ENCODED_CLIENT_ID_COLON_ENCODED_SECRET`, `GENERATED_S256_CHALLENGE`, and the CSV/provider-field lists. Exact identifiers are necessary for integration. No local language linter was run.

### Shared glossary

This table also appears in all three locale objects.

| zh | en | zh-TW |
| --- | --- | --- |
| 服务器 | server | 伺服器 |
| 用户 | user | 使用者 |
| 账号 | account | 帳號 |
| 客户端 | client | 用戶端 |
| 应用 | application | 應用程式 |
| 配置 | configuration | 設定 |
| 凭据 | credential | 憑證 |
| 客户端密钥 | client secret | 用戶端密鑰 |
| 授权码 | authorization code | 授權碼 |
| 访问令牌 | access token | 存取權杖 |
| 刷新令牌 | refresh token | 更新權杖 |
| 权限范围 | scope | 授權範圍 |
| 声明 | claim | 宣告 |
| 会话 | session | 工作階段 |
| 回调地址 | redirect URI | 回呼位址 |
| 提供方 | provider | 提供者 |
| 验证器 | authenticator | 驗證器 |
| 验证码 | verification code | 驗證碼 |
| 恢复码 | recovery code | 復原碼 |
| 撤销 | revoke | 撤銷 |
| 永久注销 | permanent account erasure | 永久刪除帳號 |

“Credential / 憑證” here means authentication material, not an X.509 certificate. “Client” means an OAuth relying application, not a person. An authorization code, a Huawei SDK code, and an email verification code are explicitly different objects.

## Source reading

The primary source was the current working tree, not an assumed deployed release or Git HEAD. I read the complete `server.js` using consecutive, non-overlapping tool ranges through EOF. I did not infer a handler from grep snippets.

Complete implementation files read:

- `server.js`.
- `views/docs/api.html`: complete old page, then complete new renderer template.
- `public/js/pages/docs/api-docs.js`: read-only renderer/schema consumer.
- `views/page-registry.js`.
- `config/runtime.js`.
- `models/Client.js`, `models/Token.js`, `models/User.js`, `models/ExternalIdentity.js`.
- `models/Session.js`, `models/EmailVerificationCode.js`, `models/Authenticator.js`.
- `models/PhoneChallenge.js`, `models/RateLimit.js`, `models/LoginLog.js`, `models/UserAppUsage.js`.
- `services/signing.js`, `services/client-secrets.js`, `services/account-write.js`.
- `services/huawei.js`, `services/account-merge.js`, `services/oidc-account-merge.js`.
- `services/phone.js`, `services/phone-auth.js`, `services/phone-routes.js`.
- `services/tianyi.js`, `services/tianyi-identity.js`.
- `services/qfli-integration.js`, `services/account-erasure.js`, `services/moderation.js`.
- `services/email.js`, `services/captcha.js`, `services/totp.js`, `services/turnstile.js`, `services/admin-settings.js`.

Complete task/context material read:

- The assigned `briefs/pi-docs.md`, task JSON, PRD, design, execution plan, and both JSONL manifests.
- `.trellis/workflow.md` and the relevant start/before-dev/check/update-spec skills.
- Frontend/backend/guides indexes, both thinking guides, frontend surface/user-list/quality/type-safety guidance.
- Backend registration, password verification, session duration, browser accounts, account bindings, phone authentication, multiple authenticators, user applications, user import, moderation, and account erasure contracts.

All source-file facts below use path and function names as anchors because other agents are editing the same working tree.

## Unclear behavior, implementation gaps, and decisions

These are observations or open questions, not backend fixes. I did not silently turn intended behavior into a documented server guarantee.

### 1. No secretless public clients

**Evidence:** `server.js` → `authenticateClient`, `parseClientCredentials`, and all `/oauth2/token` branches.

Every supported grant requires a nonempty client ID and secret. Metadata advertises only `client_secret_basic` and `client_secret_post`. There is no `none` method. PKCE does not change this requirement.

**Documentation decision:** require a trusted application server. Do not present SPA/native secret embedding as a valid public-client deployment. Whether the project intends to add genuine public clients remains a product decision.

### 2. Discovery omits some actual claims

**Evidence:** `buildAuthorizationServerMetadata` versus `scopedUserClaims`.

`description`, `role`, and `isAdmin` can be returned but are absent from `claims_supported`. The documents agree on scopes and signing algorithms, not on the complete extension-claim inventory.

**Documentation decision:** disclose the gap and document the actual claim projection. Do not invent metadata entries.

### 3. Refresh response and offline access semantics

**Evidence:** `/oauth2/token` → `refresh_token` branch.

Refresh returns access/refresh tokens but no ID Token. Every successful refresh generates a new refresh token, even if requested narrowed scopes no longer contain `offline_access`. The consumed refresh token cannot be reused. The code does not implement documented whole-family revocation on refresh-token replay.

**Documentation decision:** state rotation and actual response conditions. Do not promise refresh ID Tokens, removal of refresh capability after narrowing, or family replay detection.

### 4. `phone` is not rejected in client credentials grants

**Evidence:** `/oauth2/token` → `client_credentials` forbidden-scope list.

The list rejects `openid`, `profile`, `email`, `roles`, and `offline_access`, but not `phone`. A client configured for `phone` can request it on a machine token. This grants no user subject or UserInfo access.

**Documentation decision:** name the actual list and explicitly explain the `phone` exception. Whether omission was intentional is unclear.

### 5. Introspection/revocation are narrower than generic standards might suggest

**Evidence:** `/oauth2/introspect`, `/oauth2/revoke`, and `TokenModel`.

Introspection handles access tokens only. Neither route uses `token_type_hint`. Revocation deletes only the presented token type. It does not revoke a companion refresh/access token or token family. Invalid and foreign-client revocation still returns 200 with an empty body.

**Documentation decision:** document these exact boundaries instead of implying refresh introspection or cascade revocation.

### 6. Logout is not OIDC RP-Initiated Logout

**Evidence:** `resolveLogoutRedirect`, `/oauth2/logout`, and metadata.

Logout ends the current browser session and removes its browser-account entry. It does not revoke OAuth tokens. It uses the custom `redirect` parameter and `LOGOUT_REDIRECT_HOSTS`. Metadata does not advertise `end_session_endpoint`.

**Documentation decision:** explicitly reject assumptions about `id_token_hint` and `post_logout_redirect_uri`.

### 7. Profile email proof does not explicitly update the verified flag

**Evidence:** `PUT /api/profile` → email-code verification, the object passed to `findUserConflicts`, and final `User.update`; `models/User.js` → `update`.

The route verifies the email-change code, but passes `emailVerified` only into `findUserConflicts`, which does not persist that field. The final `User.update` omits `emailVerified`. The model does not automatically derive verification from a changed address.

**Documentation decision:** require the proof but do not promise that the final response marks the new mailbox verified. All locales include the caveat. Owner review is needed: this appears inconsistent with the surrounding proof intent and can preserve an old flag or leave an unverified flag unchanged.

### 8. Registration can create an account before returning an OAuth error

**Evidence:** `POST /oauth2/register` creates the user and session before calling `buildAuthorizationResponse`.

An invalid OAuth continuation can therefore fail after registration succeeds internally. Registration is not covered by the password-login transaction path.

**Documentation decision:** warn about partial side effects and recommend validating authorization parameters first. Do not promise rollback or safe blind retries.

### 9. Huawei OAuth validation can follow identity/phone writes

**Evidence:** Huawei quick-login/skip handlers, `findOrCreateHuaweiUser`, and `completeHuaweiQuickLogin`.

Quick login can persist identity data and apply a phone before full OAuth authorization response validation. `skip` can create an account and consume its binding token before later authorization validation fails. The initial binding entry stores the client ID, duration, and verified identity, not an immutable full copy of every original OAuth parameter.

**Documentation decision:** instruct callers to resend the intended complete OAuth context and warn that errors do not prove absence of writes. Do not claim that every original scope/state/redirect value is cryptographically frozen by `binding_token`.

### 10. Huawei pending bindings are process-local

**Evidence:** `pendingHuaweiBindings` in `server.js`.

Binding entries are a five-minute in-memory map, unlike durable MFA rows. Restart loses them. There is no shared binding store in this code.

**Documentation decision:** state restart loss. Multi-instance load balancing and process affinity require deployment review; this task did not establish those operational guarantees.

### 11. Huawei verification flag defaults to true when missing

**Evidence:** `services/huawei.js` → `parseHuaweiIdentity`, `readFlag`; `hasVerifiedHuaweiPhone`.

A complete normalized phone plus an absent provider validity flag yields `phoneVerified: true`. An explicit false validity flag fails the verified-phone predicate. The old page wording suggested an explicit `phoneNumberValid: true` was always necessary.

**Documentation decision:** describe a complete phone verified by the server's exchange result. Do not claim an explicit upstream field is always required. Whether the default remains appropriate under the live Huawei permission contract needs owner/provider confirmation.

### 12. Huawei provider fallback and configuration freshness

**Evidence:** `resolveHuaweiProvider`, `resolveHuaweiUser`, pending binding snapshot.

If an explicit provider does not resolve, the quick-login resolver can fall back to the sole enabled Huawei provider. Pending bind/skip uses the issuance snapshot rather than reloading the current provider secret/configuration. Thus unknown keys and changed/disabled configurations do not have one uniform fail behavior across all stages.

**Documentation decision:** tell integrations to use a valid configured provider key. Avoid promising rejection of every unknown key or immediate invalidation of every in-memory binding after a provider edit.

### 13. Huawei link versus merge recent authentication

**Evidence:** Huawei quick-login `intent` checks versus external OIDC login checks.

Huawei `merge` checks session age. Direct Huawei `link` requires a session but does not make the same five-minute check. OIDC link/merge initiation does check recent authentication. Generic OIDC link callback checks the original active session, but only merge repeats the explicit age check there. Tianyi link also checks age in its transaction.

**Documentation decision:** require freshness where the code enforces it. Do not copy the OIDC link rule to the Huawei direct-link endpoint. There is no new uniform identity-management freshness policy in this task.

### 14. Account discovery and native password calls have real origin restrictions

**Evidence:** `requestBoundary`, `BROWSER_GUARD_PATHS`, and `MACHINE_ENDPOINTS`.

Password authorize/register, generic email sends, profile writes, and administrator writes are not machine exemptions. A headerless backend caller to these paths can receive the same-origin error before credential handling. Header transport for a pending token does not remove browser-source checks. Only designated machine routes admit headerless requests.

**Documentation decision:** retain the actual same-origin requirement. Do not provide a misleading headerless native password curl example. A general-purpose native password API policy remains an integration question for the owner.

### 15. Machine source signals have precedence, not an all-header consistency check

**Evidence:** `isMachineClientRequest` and the global OPTIONS handler.

Machine classification checks `Sec-Fetch-Site` first, then Origin, then Referer. It is not a general verifier of arbitrary contradictory synthetic headers. Erasure additionally rejects an explicit foreign Origin. CORS advertises only the configured same origin; OPTIONS allows `Content-Type,Authorization`, not arbitrary cross-origin pending-token headers.

**Documentation decision:** describe normal browser/true machine use, and explicitly discourage spoofing. Do not advertise a cross-origin browser SDK or state that forged headers provide authentication. Contradictory-header hardening is outside this documentation task.

### 16. Client and provider updates have different preservation rules

**Evidence:** `validateClientPayload`, `PUT /api/clients/:id`, `POST /api/admin/oidc`, `models/OidcProvider.js` → `upsert`.

Client PUT requires name, redirects, and scopes. It preserves omitted active/PKCE flags and secret, but an omitted logo clears it. Provider POST preserves selected fields while omitted endpoints/scopes and several flags can reset through upsert defaults. It is not a universal PATCH operation.

**Documentation decision:** explicitly require complete configuration and document important secret/flag/logo cases. Do not infer a generic “omitted means unchanged” promise for provider updates.

### 17. Client versus provider list delimiters differ

**Evidence:** `toStringArray` versus `OidcProviderModel.parseList`.

Client configuration string lists split on commas/newlines, not spaces. Provider scopes/algorithms split on whitespace. OAuth request `scope` is space-separated.

**Documentation decision:** state the distinction. Arrays are the least ambiguous form for configuration APIs.

### 18. Runtime settings and legacy credentials are deployment-dependent

**Evidence:** token/session environment constants, settings overrides, `services/client-secrets.js`.

Token lifetimes, CAPTCHA, email factor, password policy, provider availability, and Huawei phone autolink can differ by deployment. New and rotated secrets use salted scrypt hashes, while the verifier retains a legacy plaintext compatibility path.

**Documentation decision:** label examples/defaults accurately, query runtime configuration, and scope the salted-hash statement to new secrets. No production environment or stored secret was inspected.

### 19. Administrator list projection does not read every security column

**Evidence:** `UserModel.findAll` versus `serializeUser`.

The list SELECT omits `totp_enabled`, `captcha_required`, and `phone_verified_at`, although `serializeUser` projects those fields. Consequently, a list can show default false/null values where detail reads have actual state.

**Documentation decision:** document actual returned fields without promising list/detail security-state equivalence. Owner review should decide whether to expand the list SELECT. No model edits were made.

### 20. Personal profile and Bearer profile are different contracts

**Evidence:** `PUT /api/profile` versus `services/qfli-integration.js` → `PUT /oauth2/profile`.

Session profile supports more fields and a 500-character description. Bearer profile permits only name/description, with name at most 64 and description at most 200. The Bearer profile handler does not itself require a QFLI client-ID prefix. Public-profile lookup requires `qfli_public_profile` but also has no prefix check. Permanent erasure does require the prefix.

**Documentation decision:** document actual route-specific checks rather than applying the installer module name as an invented authorization rule.

### 21. Erasure `reason` is validated but unused

**Evidence:** `services/qfli-integration.js` and `services/account-erasure.js`.

The route validates optional `reason`, but does not pass it to the erasure service or audit. `request_id` is stored for audit but does not control idempotency. The persisted user tombstone controls repeat responses.

**Documentation decision:** explain the current behavior rather than promise reason persistence/defaulting. The spec mentions a default `user_request`; implementation does not materialize it. Whether to add that audit value needs owner review.

### 22. Import is not a whole-request transaction

**Evidence:** `POST /api/users/import` loops over independent model writes.

Skipped invalid/duplicate rows have structured reasons, but a later infrastructure failure can occur after earlier users exist. A user/QQ identity pair is not wrapped as one batch transaction here. The CSV parser is line-based; multiline quoted fields are not an advertised feature.

**Documentation decision:** warn about partial imports. Document raw UTF-8 transport and supported columns without promising full CSV standard coverage or atomic rollback.

### 23. Error shape and status are not globally uniform

**Evidence:** route-specific error branches and final middleware.

`error_key` is optional. `invalid_client` can be 400 for authorization/client-code mismatches or 401 for secret authentication. `auth.mfa.expired` can appear through different error helpers. A thrown mail error can be normalized differently from a route-local mail failure. Some page/provider failures redirect rather than returning JSON. Not every 429 branch sets the same header/body retry fields.

**Documentation decision:** use an error matrix with actual common combinations, not one fixed schema or one code-to-status bijection. Preserve readable server descriptions and follow retry hints when present.

### 24. UserInfo and bearer extensions need live revocation checks

**Evidence:** token validation plus database lookups in UserInfo, introspection, and `accessUser`.

Local RS256 validation alone cannot detect a deleted token record, disabled client, or banned/deleted account. External consumers can validate offline, but then do not gain the server's immediate database-state checks.

**Documentation decision:** distinguish signature verification from active-state checks and recommend introspection where immediate revocation matters.

### 25. Frontend completion paths are not all interchangeable

**Evidence:** `getOidcReturnPath`, provider callback flows, password MFA completion, Huawei/phone native branches.

Password MFA normally returns a gateway authorization URL that the browser must GET. Huawei/native phone OAuth can return the gateway code directly. An external-provider `client_id` alone is registration context, not a complete gateway authorization request. The provider model stores `frontendCallbackPath`, but shared return-path selection defaults through `OIDC_CONFIG.frontendCallbackPath` rather than consistently using each provider's stored value.

**Documentation decision:** explain the browser continuation explicitly. Recommend explicit safe `return_to`. Do not promise per-provider default completion-path behavior not demonstrated by the common selector.

### 26. TOTP bounds are source-specific

**Evidence:** `services/totp.js`, `stageAuthenticator`, and management handlers.

TOTP uses six digits, SHA-1, 30-second periods, and a one-step verification window. First enrollment uses recent-session age, whereas later enrollment needs existing-factor proof. Recovery regeneration accepts a dynamic TOTP code, not a recovery code. Setup/list responses do not re-export activated secrets.

**Documentation decision:** preserve these distinctions. No statement that every security operation has the same factor or age requirement was added.

### 27. Live interoperability and deployment state remain unverified

The source establishes intended request fields and code branches, not current provider permissions, SIM access, SMTP delivery, moderation connectivity, MySQL lock behavior, reverse-proxy configuration, or deployed release parity. Huawei response defaults, Tianyi cryptographic interoperability, and multi-process binding behavior are especially deployment-sensitive.

**Documentation decision:** no claim of live provider compatibility or production readiness. All executable verification remains with the GitHub CI/owner workflow.

## Review performed and remaining gate

Performed human source-to-content review, complete generated-file readback, and read-only PowerShell searches for section IDs, endpoint sequences, and selected changed wording. These were file inspection operations, not executable application checks or syntax validation.

The locale section/endpoint listings have matching order. The file has no module imports, runtime helper functions, HTML blocks, or additional dependencies. Endpoint response bodies are strings, including empty-response endpoints whose status is explained in prose rather than misleading JSON wrappers.

Read the Trellis check/update-spec guidance. No server behavior or existing spec was changed. Non-obvious contracts and spec/implementation discrepancies are captured above for the owner to review before freezing or amending a backend spec. I did not expand the assigned write scope into `.trellis/spec/`.

Remaining verification belongs in CI: load the plain script, validate the data schema and locale parity, render all three locales, inspect narrow/desktop tables and copied examples, and run the project's existing gates. No checks are reported as passed in this report. The shared task remains open for the owning agent; no commit or task wrap-up was attempted.
