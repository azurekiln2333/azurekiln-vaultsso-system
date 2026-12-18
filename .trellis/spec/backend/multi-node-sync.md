# Multi-Node Bidirectional Sync (Spec)

Scope: the optional multi-node sync subsystem (`services/sync/*`, `/internal/sync/*`, `/api/admin/sync/*` and the admin SPA view `/admin/sync`). One MySQL per machine; nodes exchange full-row state events over HTTPS. The authoritative contract is `.trellis/tasks/12-17-multi-node-sync/design.md`; this file records the durable conventions.

## Schema (SCHEMA_VERSION = 9)

`db/init.js` adds five tables and bumps `SCHEMA_VERSION` from `8` to `9` (`tests/schema.test.js` covers the bump):

| Table | Purpose |
| --- | --- |
| `sync_outbox` | Transactional outbox: `seq` AUTO_INCREMENT, UNIQUE `event_id`, `origin_node_id`, `hlc`, `tx_id`, `entity_type`, `entity_key`, `op`, `payload` JSON, `created_at`. |
| `sync_applied_events` | Dedupe ledger of remote events (`event_id` PK, `origin_node_id`, `origin_seq`, `hlc`, `applied_at`). |
| `sync_peers` | Per-peer cursor and health (`last_pushed_seq`, `last_pulled_seq`, `status`, `consecutive_failures`, `last_latency_ms`, `last_error`, `last_seen_at`). |
| `sync_conflicts` | Quarantined conflicts (`id` PK, `event_id`, `entity_type`, `entity_key`, `conflict_type`, `reason`, `incoming_payload`, `local_payload`, `resolved_at`, `resolution`). |
| `pending_huawei_bindings` | Replicated pending Huawei bind flows (`token` PK, `payload_encrypted`, `expires_at`). |

## Frozen module interfaces

- `services/sync/context.js` — `runAsReplicator(fn)` / `isReplicating()` (AsyncLocalStorage). Inbound replay MUST run inside `runAsReplicator`; capture becomes a no-op there so remote writes never create outbox rows.
- `services/sync/hlc.js` — `createHlc(nodeId, nowFn)`, `compareHlc(a, b)`, `parseHlc(str)`. Format `${ms padded 13}-${counter padded 4}-${nodeId}`.
- `services/sync/outbox.js` — `createOutboxStore(pool, { nodeId, hlc })` with `appendEvents`, `getEventsAfter`, `getSequenceBounds`, `isEventApplied`, `markEventApplied`, `upsertPeer`, `listPeers`, `updatePeerProgress`, `recordConflict`, `listConflicts`, `resolveConflict`, `pruneExpired`, `exportSnapshot`, and pending-Huawei helpers.
- `services/sync/entities.js` — `SYNC_ENTITIES`, `ENTITY_APPLY_ORDER`, `sortEventsForApply`, `applyRemoteEvents`, `applySnapshot`. Apply order is by FK rank (0 → 2).
- `services/sync/config.js` — `readSyncConfig(env, { production, jwtSecret })`.
- `services/sync/auth.js` — `signSyncRequest(...)`, `createSyncAuthMiddleware({ config, nowFn, replayWindowMs = 60000 })`.
- `services/sync/transport.js` — `createSyncTransport({ config, fetchImpl })` with `pushEvents`, `pullEvents`, `fetchSnapshot`, `fetchStatus`.
- `services/sync/engine.js` — `createSyncEngine({ pool, config, outboxStore, transport, applyRemoteEvents, applySnapshot, hooks })` with `start`, `stop`, `notifyLocalChange`, `pushToPeer`, `pullFromPeer`, `resyncFromPeer`, `getOverview`.
- `services/sync/capture.js` — `configureCapture`, `resetCapture`, `isCaptureActive`, `emitUpsert`, `emitDelete`, `emitDeleteWhere`, `emitBatch`, `notifyCommitted`, `emitAdminSettings`, `createCaptureHooks`.
- `services/sync/routes.js` — `createInternalSyncRouter(...)` mounted at `/internal/sync`; `createAdminSyncRouter(...)` mounted at `/api/admin/sync`.

## Environment variables

All optional; `SYNC_ENABLED=true` requires `SYNC_NODE_ID` (`^[a-zA-Z0-9._-]{1,64}$`) and `SYNC_SHARED_SECRET` (≥32 bytes, ≥10 unique chars, no placeholders, MUST NOT equal `JWT_SECRET`).

`SYNC_ENABLED=false` · `SYNC_NODE_ID` · `SYNC_SHARED_SECRET` · `SYNC_PEERS` (`nodeId=https://host`, no self/duplicate, HTTPS for non-loopback in production) · `SYNC_ALLOW_PRIVATE_HTTP=false` · `SYNC_ALLOWED_IPS` · `SYNC_PUSH_DEBOUNCE_MS=25` (0..5000) · `SYNC_PULL_INTERVAL_MS=15000` (1000..300000) · `SYNC_REQUEST_TIMEOUT_MS=5000` (500..60000) · `SYNC_OUTBOX_RETENTION_DAYS=7` (1..90) · `SYNC_INCLUDE_RATE_LIMITS=false`.

`SYNC_ALLOW_PRIVATE_HTTP` is a boolean (default `false`). When `false`, production peers that are not loopback must use `https://`. When `true`, `http://` is accepted for private / link-local destinations (RFC1918 `10/8`, `172.16/12`, `192.168/16`, link-local `169.254/16`, CGNAT `100.64/10`, IPv6 ULA `fc00::/7` and `fe80::/10`) — the WireGuard overlay case. It never bypasses HMAC verification; it only relaxes the scheme check. It must stay `false` on any host reachable from public or office networks.

`.env.example` documents every key with disabled defaults and no real secrets.

## Wire protocol
`/internal/sync` is mounted with a dedicated `express.json({ limit: '5mb', verify })` that keeps `req.rawBody` for HMAC verification.

Headers: `X-Sync-Node-Id`, `X-Sync-Timestamp` (unix ms), `X-Sync-Nonce` (16-byte random hex), `X-Sync-Signature` = lowercase hex `HMAC-SHA256(sharedSecret, "${METHOD}\n${originalPathWithQuery}\n${timestamp}\n${nonce}\n${sha256Hex(rawBodyBuffer)}")`.

| Route | Contract |
| --- | --- |
| `POST /events` | body `{ sender_node_id, events }` → `{ ok, applied, skipped, conflicts, acked_seq }` |
| `GET /events` | `after_seq`, `limit` (1..500), `exclude_origin` → `{ node_id, min_seq, latest_seq, has_more, events }` |
| `GET /snapshot` | → `{ node_id, schema_version, watermark_seq, generated_at, tables, admin_settings }` |
| `GET /status` | → `{ node_id, schema_version, min_seq, latest_seq, outbox_count, open_conflicts, server_time }` |

`/api/admin/sync` (admin session + same-origin checks):

| Route | Contract |
| --- | --- |
| `GET /overview` | `{ enabled, nodeId, latestSeq, minSeq, outboxCount, openConflicts, peers }` |
| `POST /peers/:nodeId/push` | drains the outbox towards that peer |
| `POST /peers/:nodeId/pull` | pulls missed events (auto snapshot fallback when below `min_seq`) |
| `POST /peers/:nodeId/resync` | explicit full snapshot pull and apply |
| `GET /conflicts` | open conflicts (or `{ conflicts: [...] }`) |
| `POST /conflicts/:id/resolve` | body `{ resolution: 'keep_local' \| 'dismissed' }` |

## Docker + WireGuard overlay (N-node full mesh)

Each machine runs the container with `network_mode: host` and joins the same WireGuard overlay (example `wg0`, `10.8.0.0/24`).

- **Full mesh:** every node lists all other N-1 nodes in `SYNC_PEERS` (`nodeId=http://<peer-wireguard-ip>:10493`). One-sided configuration never creates the reverse channel. Adding a node means appending it to every existing node's `SYNC_PEERS` and adding all existing nodes to the new node.
- **Private HTTP:** set `SYNC_ALLOW_PRIVATE_HTTP=true` on every node that talks over the tunnel (there is no public certificate for `10.8.0.x`). Keep it `false` everywhere else.
- **Source allowlist:** set `SYNC_ALLOWED_IPS=10.8.0.0/24` (the tunnel subnet) so `/internal/sync/*` only accepts requests arriving over `wg0`.
- **Exposure, option A:** `HOST=0.0.0.0` in the deployment `.env` (compose maps `HOST: "${HOST:-127.0.0.1}"`), plus a host firewall that allows port `10493` only on `wg0` (`ufw allow in on wg0 to any port 10493 proto tcp` then `ufw deny 10493/tcp`).
- **Exposure, option B:** keep `HOST=127.0.0.1` and let Nginx listen on the WireGuard IP (`listen 10.8.0.1:10493;`) proxying `/internal/sync/` to `http://127.0.0.1:10493` with `client_max_body_size 5m`. The proxy must preserve the original path, query string and body byte-for-byte — the HMAC covers `${METHOD}\n${originalPathWithQuery}\n${timestamp}\n${nonce}\n${sha256(rawBody)}`.
- Do not use `HOST=0.0.0.0` without the firewall rule or the `SYNC_ALLOWED_IPS` restriction.

## Conflict rules

- Deletes and revocations always win: `users.status='deleted'`, `sessions.revoked_at IS NOT NULL`, `email_verification_codes.consumed_at IS NOT NULL`, consumed `auth_codes`, revoked tokens, consumed `captcha_challenges`, deleted `pending_huawei_bindings`.
- Monotonic counters take the maximum: `totp_last_counter`, `totp_revision`, `user_authenticators.last_counter`, `attempts`, `rate_limits.hits` (same window).
- Range merges: `user_app_usage` (`LEAST(first_used_at)`, `GREATEST(last_used_at)`), `expires_at` latest when both sessions active.
- Everything else is last-writer-wins by HLC.
- Unique-key collisions (`username`, `email`, `phone_e164`, identity subject) are quarantined into `sync_conflicts` instead of failing the batch.
- `account_erasure` is an atomic multi-table bundle applied in one local transaction.

## Validation matrix

| Check | Command |
| --- | --- |
| Syntax (all touched JS) | `node --check public/js/admin/pages/sync.js public/js/admin/main.js public/js/shared/i18n.js` |
| i18n + env/UI contract | `node --test tests/i18n.test.js tests/sync-ui-config.test.js` |
| Storage / entities | `node --test tests/sync-storage.test.js tests/schema.test.js` |
| Engine / transport / auth | `node --test tests/sync-engine.test.js` |
| Routes / capture | `node --test tests/sync-routes.test.js` |
| Full gate + cluster e2e (Wave 2) | `npm run check` |

## Admin SPA contract

- Route `/admin/sync`, nav item in `admin.nav.section_operations` (`icon: 'sync'`, key `admin.nav.sync`), page registered as `sync` in `public/js/admin/main.js`; `main.js` cache-bust query bumped in `views/admin/index.html`.
- Follows `.trellis/spec/frontend/surface-guidelines.md`: MD3 corners, no gradients/glows, `PageHead` + `.adm-stats` (`StatBadge`) + `.adm-card`/`napi-table`, `#statusBar` for action results and errors only (never load-count chatter).
- Disabled banner lists `SYNC_ENABLED`, `SYNC_NODE_ID`, `SYNC_SHARED_SECRET`, `SYNC_PEERS`.
- Full Resync uses the shared `Modal` (Teleported to `body`, never closes on backdrop click).
- i18n keys `admin.nav.sync` and `admin.sync.*` exist in `zh`, `zh-TW` and `en`.

## Common mistakes

- Never emit outbox rows from inside `runAsReplicator`; keep capture guarded by `isReplicating()`.
- Never push before the write transaction commits; call `notifyCommitted()` only after `commit()` succeeds.
- Never reuse `JWT_SECRET` as `SYNC_SHARED_SECRET`.
- Never put node sync behind a round-robin load balancer in front of multiple databases.
- Never enable `SYNC_ALLOW_PRIVATE_HTTP=true` on a host whose port `10493` is reachable outside the tunnel.
- Never write load-time status text into `#statusBar`.
