'use strict';

const crypto = require('node:crypto');

const SNAPSHOT_TABLES = [
  { entity: 'users', table: 'users', orderBy: 'id' },
  { entity: 'clients', table: 'clients', orderBy: 'id' },
  { entity: 'oidc_providers', table: 'oidc_providers', orderBy: 'provider_key' },
  { entity: 'settings', table: 'settings', orderBy: 'setting_key' },
  { entity: 'login_logs', table: 'login_logs', orderBy: 'id' },
  { entity: 'pending_huawei_bindings', table: 'pending_huawei_bindings', orderBy: 'token' },
  { entity: 'captcha_challenges', table: 'captcha_challenges', orderBy: 'id' },
  { entity: 'rate_limits', table: 'rate_limits', orderBy: 'rate_key' },
  { entity: 'user_authenticators', table: 'user_authenticators', orderBy: 'id' },
  { entity: 'user_identities', table: 'user_identities', orderBy: 'id' },
  { entity: 'user_app_usage', table: 'user_app_usage', orderBy: 'user_id' },
  { entity: 'sessions', table: 'sessions', orderBy: 'id' },
  { entity: 'email_verification_codes', table: 'email_verification_codes', orderBy: 'id' },
  { entity: 'auth_codes', table: 'auth_codes', orderBy: 'code' },
  { entity: 'access_tokens', table: 'access_tokens', orderBy: 'id' },
  { entity: 'refresh_tokens', table: 'refresh_tokens', orderBy: 'id' }
];

const PENDING_HUAWEI_TABLE = 'pending_huawei_bindings';

function toIso(value) {
  if (value === null || value === undefined) return value ?? null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed) && /\d{4}-\d{2}-\d{2}T/.test(value)) return new Date(parsed).toISOString();
    return value;
  }
  return value;
}

function normalizePayloadForDb(payload) {
  if (payload === null || payload === undefined) return null;
  return JSON.stringify(payload);
}

function parsePayload(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return value; }
  }
  return value;
}

function normalizeEventRow(row) {
  if (!row) return row;
  return {
    ...row,
    seq: Number(row.seq),
    payload: parsePayload(row.payload),
    created_at: toIso(row.created_at)
  };
}

function normalizePeerRow(row) {
  if (!row) return row;
  return {
    node_id: row.node_id,
    base_url: row.base_url,
    last_pushed_seq: Number(row.last_pushed_seq || 0),
    last_pulled_seq: Number(row.last_pulled_seq || 0),
    status: row.status || 'unknown',
    consecutive_failures: Number(row.consecutive_failures || 0),
    last_latency_ms: row.last_latency_ms === null || row.last_latency_ms === undefined ? null : Number(row.last_latency_ms),
    last_error: row.last_error ?? null,
    last_seen_at: toIso(row.last_seen_at ?? null),
    updated_at: toIso(row.updated_at)
  };
}

function normalizeConflictRow(row) {
  if (!row) return row;
  return {
    ...row,
    incoming_payload: parsePayload(row.incoming_payload),
    local_payload: parsePayload(row.local_payload),
    resolved_at: toIso(row.resolved_at ?? null),
    created_at: toIso(row.created_at)
  };
}

function createOutboxStore(pool, { nodeId, hlc } = {}) {
  const originNodeId = nodeId || 'node';

  async function appendEvents(dbOrPool, events) {
    const list = Array.isArray(events) ? events : [events];
    if (list.length === 0) return [];
    const executor = dbOrPool || pool;
    const inserted = [];
    for (const raw of list) {
      const eventId = raw.event_id || raw.eventId || crypto.randomUUID();
      const eventHlc = raw.hlc || raw.event_hlc || (hlc && typeof hlc.tick === 'function' ? hlc.tick() : null);
      const createdAt = toIso(raw.created_at || raw.createdAt || new Date());
      const row = {
        event_id: eventId,
        origin_node_id: raw.origin_node_id || raw.originNodeId || originNodeId,
        hlc: eventHlc,
        tx_id: raw.tx_id ?? raw.txId ?? null,
        entity_type: raw.entity_type || raw.entityType,
        entity_key: raw.entity_key || raw.entityKey,
        op: raw.op,
        payload: raw.payload,
        created_at: createdAt
      };
      const [result] = await executor.execute(
        `INSERT INTO sync_outbox (seq, event_id, origin_node_id, hlc, tx_id, entity_type, entity_key, op, payload, created_at)
         VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [row.event_id, row.origin_node_id, row.hlc, row.tx_id, row.entity_type, row.entity_key, row.op,
          normalizePayloadForDb(row.payload), new Date(createdAt)]
      );
      inserted.push({
        seq: Number(result.insertId),
        event_id: row.event_id,
        origin_node_id: row.origin_node_id,
        hlc: row.hlc,
        tx_id: row.tx_id,
        entity_type: row.entity_type,
        entity_key: row.entity_key,
        op: row.op,
        payload: row.payload,
        created_at: createdAt
      });
    }
    return inserted;
  }

  async function getEventsAfter(afterSeq, { limit = 200, excludeOrigin = null } = {}) {
    const bounded = Math.max(1, Math.min(500, Number(limit) || 200));
    const cursor = Number(afterSeq) || 0;
    let rows;
    if (excludeOrigin) {
      [rows] = await pool.execute(
        'SELECT * FROM sync_outbox WHERE seq > ? AND origin_node_id <> ? ORDER BY seq ASC LIMIT ?',
        [cursor, excludeOrigin, bounded]
      );
    } else {
      [rows] = await pool.execute(
        'SELECT * FROM sync_outbox WHERE seq > ? ORDER BY seq ASC LIMIT ?',
        [cursor, bounded]
      );
    }
    return rows.map(normalizeEventRow);
  }

  async function getSequenceBounds() {
    const [rows] = await pool.execute(
      'SELECT MIN(seq) AS min_seq, MAX(seq) AS latest_seq, COUNT(*) AS count FROM sync_outbox'
    );
    const row = rows[0] || {};
    return {
      minSeq: row.min_seq === null || row.min_seq === undefined ? null : Number(row.min_seq),
      latestSeq: Number(row.latest_seq || 0),
      count: Number(row.count || 0)
    };
  }

  async function isEventApplied(db, eventId) {
    const executor = db || pool;
    const [rows] = await executor.execute(
      'SELECT 1 FROM sync_applied_events WHERE event_id = ? LIMIT 1',
      [eventId]
    );
    return rows.length > 0;
  }

  async function markEventApplied(db, { eventId, originNodeId: origin, originSeq, hlc: appliedHlc }) {
    const executor = db || pool;
    const [result] = await executor.execute(
      `INSERT IGNORE INTO sync_applied_events (event_id, origin_node_id, origin_seq, hlc, applied_at)
       VALUES (?, ?, ?, ?, ?)`,
      [eventId, origin || 'unknown', Number(originSeq) || 0, appliedHlc || '', new Date()]
    );
    return Number(result.affectedRows || 0) > 0;
  }

  async function upsertPeer(peerConfig) {
    const nodeIdValue = peerConfig.node_id || peerConfig.nodeId;
    const baseUrl = peerConfig.base_url || peerConfig.baseUrl;
    await pool.execute(
      `INSERT INTO sync_peers (node_id, base_url, last_pushed_seq, last_pulled_seq, status, consecutive_failures,
          last_latency_ms, last_error, last_seen_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE base_url = VALUES(base_url), updated_at = VALUES(updated_at)`,
      [nodeIdValue, baseUrl, Number(peerConfig.last_pushed_seq || 0), Number(peerConfig.last_pulled_seq || 0),
        peerConfig.status || 'unknown', Number(peerConfig.consecutive_failures || 0),
        peerConfig.last_latency_ms ?? null, peerConfig.last_error ?? null, peerConfig.last_seen_at ?? null,
        new Date()]
    );
    const [rows] = await pool.execute('SELECT * FROM sync_peers WHERE node_id = ?', [nodeIdValue]);
    return normalizePeerRow(rows[0]);
  }

  async function listPeers() {
    const [rows] = await pool.execute('SELECT * FROM sync_peers ORDER BY node_id ASC');
    return rows.map(normalizePeerRow);
  }

  async function updatePeerProgress(nodeIdValue, patch = {}) {
    const currentRows = await pool.execute('SELECT * FROM sync_peers WHERE node_id = ?', [nodeIdValue]);
    if (!currentRows[0][0]) return null;
    const current = normalizePeerRow(currentRows[0][0]);
    const next = {
      base_url: patch.base_url ?? current.base_url,
      last_pushed_seq: patch.last_pushed_seq !== undefined ? Number(patch.last_pushed_seq) : current.last_pushed_seq,
      last_pulled_seq: patch.last_pulled_seq !== undefined ? Number(patch.last_pulled_seq) : current.last_pulled_seq,
      status: patch.status ?? current.status,
      consecutive_failures: patch.consecutive_failures !== undefined ? Number(patch.consecutive_failures) : current.consecutive_failures,
      last_latency_ms: patch.last_latency_ms !== undefined ? patch.last_latency_ms : current.last_latency_ms,
      last_error: patch.last_error !== undefined ? patch.last_error : current.last_error,
      last_seen_at: patch.last_seen_at !== undefined ? patch.last_seen_at : current.last_seen_at,
      updated_at: new Date()
    };
    await pool.execute(
      `UPDATE sync_peers SET base_url = ?, last_pushed_seq = ?, last_pulled_seq = ?, status = ?,
          consecutive_failures = ?, last_latency_ms = ?, last_error = ?, last_seen_at = ?, updated_at = ?
       WHERE node_id = ?`,
      [next.base_url, next.last_pushed_seq, next.last_pulled_seq, next.status, next.consecutive_failures,
        next.last_latency_ms, next.last_error, next.last_seen_at, next.updated_at, nodeIdValue]
    );
    const [rows] = await pool.execute('SELECT * FROM sync_peers WHERE node_id = ?', [nodeIdValue]);
    return normalizePeerRow(rows[0]);
  }

  async function recordConflict(db, conflict) {
    const executor = db || pool;
    const id = conflict.id || crypto.randomUUID();
    await executor.execute(
      `INSERT INTO sync_conflicts (id, event_id, origin_node_id, entity_type, entity_key, conflict_type, reason,
          incoming_payload, local_payload, resolved_at, resolution, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, conflict.event_id || conflict.eventId, conflict.origin_node_id || conflict.originNodeId || 'unknown',
        conflict.entity_type || conflict.entityType, conflict.entity_key || conflict.entityKey,
        conflict.conflict_type || conflict.conflictType, conflict.reason,
        normalizePayloadForDb(conflict.incoming_payload ?? conflict.incomingPayload ?? null),
        normalizePayloadForDb(conflict.local_payload ?? conflict.localPayload ?? null),
        conflict.resolved_at ?? null, conflict.resolution ?? null, new Date()]
    );
    return id;
  }

  async function listConflicts({ includeResolved = false, limit = 100 } = {}) {
    const bounded = Math.max(1, Math.min(500, Number(limit) || 100));
    const [rows] = includeResolved
      ? await pool.execute('SELECT * FROM sync_conflicts ORDER BY created_at DESC LIMIT ?', [bounded])
      : await pool.execute('SELECT * FROM sync_conflicts WHERE resolved_at IS NULL ORDER BY created_at DESC LIMIT ?', [bounded]);
    return rows.map(normalizeConflictRow);
  }

  async function resolveConflict(id, resolution) {
    await pool.execute('UPDATE sync_conflicts SET resolved_at = ?, resolution = ? WHERE id = ?', [new Date(), resolution, id]);
    const [rows] = await pool.execute('SELECT * FROM sync_conflicts WHERE id = ?', [id]);
    return normalizeConflictRow(rows[0]) || null;
  }

  async function pruneExpired({ retentionDays = 7 } = {}) {
    const cutoff = new Date(Date.now() - Number(retentionDays) * 86400000);
    const now = new Date();
    const [outbox] = await pool.execute('DELETE FROM sync_outbox WHERE created_at < ?', [cutoff]);
    const [applied] = await pool.execute('DELETE FROM sync_applied_events WHERE applied_at < ?', [cutoff]);
    const [pending] = await pool.execute('DELETE FROM pending_huawei_bindings WHERE expires_at < ?', [now]);
    return {
      outbox: Number(outbox.affectedRows || 0),
      applied: Number(applied.affectedRows || 0),
      pendingHuawei: Number(pending.affectedRows || 0)
    };
  }

  async function exportSnapshot({ includeRateLimits = false, readAdminSettingsRaw } = {}) {
    const tables = {};
    for (const entry of SNAPSHOT_TABLES) {
      if (entry.entity === 'rate_limits' && !includeRateLimits) continue;
      const [rows] = await pool.execute(`SELECT * FROM ${entry.table} ORDER BY ${entry.orderBy} ASC`);
      tables[entry.entity] = rows
        // Internal bookkeeping rows (admin_settings LWW watermark) are node-local metadata,
        // not user-visible settings, so they never travel inside a snapshot.
        .filter(row => !(entry.entity === 'settings' && row.setting_key === '__sync_admin_settings_hlc'))
        .map(row => {
          const out = {};
          for (const [key, value] of Object.entries(row)) {
            if (key === 'phone_e164') continue;
            out[key] = value instanceof Date ? value.toISOString() : value;
          }
          return out;
        });
    }
    let adminSettings = null;
    if (typeof readAdminSettingsRaw === 'function') {
      adminSettings = await readAdminSettingsRaw();
    }
    const bounds = await getSequenceBounds();
    return {
      node_id: originNodeId,
      schema_version: 9,
      watermark_seq: bounds.latestSeq,
      generated_at: new Date().toISOString(),
      tables,
      admin_settings: adminSettings
    };
  }

  async function getPendingHuaweiBinding(token) {
    const [rows] = await pool.execute('SELECT * FROM pending_huawei_bindings WHERE token = ?', [token]);
    if (!rows[0]) return null;
    return {
      token: rows[0].token,
      payload_encrypted: rows[0].payload_encrypted,
      expires_at: toIso(rows[0].expires_at),
      created_at: toIso(rows[0].created_at)
    };
  }

  async function savePendingHuaweiBinding(token, payloadEncrypted, expiresAt) {
    const expiresIso = toIso(expiresAt);
    await pool.execute(
      `INSERT INTO pending_huawei_bindings (token, payload_encrypted, expires_at, created_at)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE payload_encrypted = VALUES(payload_encrypted), expires_at = VALUES(expires_at)`,
      [token, payloadEncrypted, new Date(expiresIso), new Date()]
    );
  }

  async function deletePendingHuaweiBinding(token) {
    const [result] = await pool.execute('DELETE FROM pending_huawei_bindings WHERE token = ?', [token]);
    return Number(result.affectedRows || 0) > 0;
  }

  async function listPendingHuaweiBindings() {
    const [rows] = await pool.execute('SELECT * FROM pending_huawei_bindings ORDER BY created_at ASC');
    return rows.map(row => ({ token: row.token, payload_encrypted: row.payload_encrypted, expires_at: toIso(row.expires_at), created_at: toIso(row.created_at) }));
  }

  return {
    appendEvents,
    getEventsAfter,
    getSequenceBounds,
    isEventApplied,
    markEventApplied,
    upsertPeer,
    listPeers,
    updatePeerProgress,
    recordConflict,
    listConflicts,
    resolveConflict,
    pruneExpired,
    exportSnapshot,
    getPendingHuaweiBinding,
    savePendingHuaweiBinding,
    deletePendingHuaweiBinding,
    listPendingHuaweiBindings
  };
}

module.exports = { createOutboxStore, SNAPSHOT_TABLES, PENDING_HUAWEI_TABLE, normalizeEventRow };
