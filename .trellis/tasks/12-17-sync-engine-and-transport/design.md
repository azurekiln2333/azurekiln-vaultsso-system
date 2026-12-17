# Child 2: Sync Config, HMAC Auth, HTTP Transport & Realtime Engine — Design

Authoritative contracts: `.trellis/tasks/12-17-multi-node-sync/design.md` (Sections 4.5–4.8, 5).

## Implementation Notes

1. **Loopback Detection & Production HTTPS**:
   - Loopback hosts (`127.0.0.1`, `::1`, `localhost`) may use `http://` in development/test and local loopback production tests; any non-loopback peer URL MUST use `https://` when `production === true`.
   - Reject URLs with embedded `username`/`password`, query string, or hash; normalize trailing slash off `baseUrl`.
2. **CIDR / IP Matching**:
   - Support both IPv4 and IPv6 exact IP and CIDR checks (handle IPv4-mapped IPv6 `::ffff:127.0.0.1` normalization cleanly) for `SYNC_ALLOWED_IPS`.
3. **Nonce Replay Cache**:
   - Bounded `Map<nonce, expiresAt>` (e.g., max 20,000 entries, prune expired entries on insert and periodically with `.unref()` timer) to prevent memory DoS while rejecting replayed requests within `replayWindowMs`.
4. **Engine Concurrency & Ordering**:
   - Maintain per-peer `pushInFlight` / `pullInFlight` flags + `pushPending` dirty flag: if `notifyLocalChange()` arrives while a push to Peer B is already in flight, mark `pushPending = true` so a follow-up batch runs immediately when the current HTTP call completes.
   - When `pushToPeer` receives `{ ok: true, acked_seq }`, advance `last_pushed_seq` to `Math.max(prev, batchMaxSeq)`, reset `consecutive_failures = 0`, set `status = 'healthy'`, record `last_latency_ms` and `last_seen_at`.
   - When `pullFromPeer` sees `remote.min_seq > lastPulledSeq + 1` (or `localOutboxEmpty && lastPulledSeq === 0 && remote.latest_seq > 0`), invoke `resyncFromPeer(nodeId)` cleanly.
   - All timers MUST call `.unref()` and be cleared on `stop()`.
5. **Decoupled Testing in Wave 1**:
   - `engine.js` receives `{ pool, config, outboxStore, transport, applyRemoteEvents, applySnapshot, hooks }` via dependency injection so `tests/sync-engine.test.js` runs completely standalone with mock/in-memory stores and loopback HTTP servers without waiting for `wBR:p2` or `wBR:p4`.
