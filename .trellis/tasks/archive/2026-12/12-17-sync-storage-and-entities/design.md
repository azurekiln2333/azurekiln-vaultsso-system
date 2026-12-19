# Child 1: Sync Storage Schema, HLC, Entities & Outbox — Design

Authoritative contracts: `.trellis/tasks/12-17-multi-node-sync/design.md` (Sections 2, 3, 4.1–4.4, 5).

## Implementation Notes

1. **Generated Column Guard (`users.phone_e164`)**:
   - `users.phone_e164` is `GENERATED ALWAYS AS (...) STORED` in MySQL (`db/init.js:30`).
   - NEVER include `phone_e164` in INSERT column lists or UPDATE SET clauses during entity upsert or snapshot import; MySQL computes it automatically from `phone_country_code` + `phone_number` (and `memory-db.js` derives it identically).
2. **Date & JSON Normalization**:
   - Serialize `Date` instances to ISO-8601 UTC strings in outbox/snapshot payloads; convert ISO strings back to `Date` (or MySQL UTC datetime format) on apply so both MySQL2 and `memory-db.js` stay consistent.
   - Normalize JSON columns (`pending_context`, `profile`, `payload`, `incoming_payload`, `local_payload`) whether returned as string or parsed object.
3. **FK Ordering & Foreign Key Safety**:
   - Sort incoming events by `SYNC_ENTITIES[e.entity_type].rank` ascending for `upsert`, and reverse rank for `delete` when within the same transaction bundle, while preserving relative `origin_seq` order for same-entity events.
   - For `'account_erasure'` ops, replay inside a single DB transaction: delete dependent credentials (`access_tokens`, `refresh_tokens`, `auth_codes`, `sessions`, `user_identities`, `user_authenticators`, `user_app_usage`, `email_verification_codes`), pseudonymize `login_logs` matching `user_id`/`original_username`/`original_email`, upsert `users` tombstone row, and insert the erasure `login_logs` row.
4. **Conflict Quarantine**:
   - Catch `error.code === 'ER_DUP_ENTRY'` on `users` and `user_identities` upserts. Fetch conflicting local row if possible, insert into `sync_conflicts`, mark `event_id` in `sync_applied_events` so the stream advances instead of retrying forever, and increment `conflicts` counter.
5. **Admin Settings HLC Tracking**:
   - Store the latest applied `admin_settings` HLC in `settings` table under `setting_key = '__sync_admin_settings_hlc'` (filtered out from public/admin settings APIs if needed, or stored cleanly in `settings` with LWW check before calling `hooks.onAdminSettingsChanged(encryptedDoc)`).
6. **Cache Invalidation Hooks**:
   - After batch commit inside `applyRemoteEvents` / `applySnapshot`, invoke `hooks.onOidcProvidersChanged()` if any `oidc_providers` event applied, `hooks.onAdminSettingsChanged(payload)` if `admin_settings` won LWW, and `hooks.onPendingHuaweiChanged()` if `pending_huawei_bindings` changed.
