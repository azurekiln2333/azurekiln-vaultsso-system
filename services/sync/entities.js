'use strict';

const crypto = require('node:crypto');
const { runAsReplicator } = require('./context');
const { compareHlc } = require('./hlc');

// ---------------------------------------------------------------------------
// Synced entity registry (frozen metadata, matches parent design.md §3.1)
// ---------------------------------------------------------------------------

const SYNC_ENTITIES = Object.freeze({
  users: { rank: 0, table: 'users', pk: ['id'], omit: ['phone_e164'] },
  clients: { rank: 0, table: 'clients', pk: ['id'], omit: [] },
  oidc_providers: { rank: 0, table: 'oidc_providers', pk: ['provider_key'], omit: [] },
  settings: { rank: 0, table: 'settings', pk: ['setting_key'], omit: [] },
  admin_settings: { rank: 0, table: 'data/admin-settings.json', pk: ['singleton'], omit: [], virtual: true },
  login_logs: { rank: 0, table: 'login_logs', pk: ['id'], omit: [] },
  pending_huawei_bindings: { rank: 0, table: 'pending_huawei_bindings', pk: ['token'], omit: [] },
  captcha_challenges: { rank: 0, table: 'captcha_challenges', pk: ['id'], omit: [] },
  rate_limits: { rank: 0, table: 'rate_limits', pk: ['rate_key'], omit: [] },
  user_authenticators: { rank: 1, table: 'user_authenticators', pk: ['id'], omit: [] },
  user_identities: { rank: 1, table: 'user_identities', pk: ['id'], omit: [] },
  user_app_usage: { rank: 1, table: 'user_app_usage', pk: ['user_id', 'client_id'], omit: [] },
  sessions: { rank: 1, table: 'sessions', pk: ['id'], omit: [] },
  email_verification_codes: { rank: 1, table: 'email_verification_codes', pk: ['id'], omit: [] },
  auth_codes: { rank: 2, table: 'auth_codes', pk: ['code'], omit: [] },
  access_tokens: { rank: 2, table: 'access_tokens', pk: ['id'], omit: [] },
  refresh_tokens: { rank: 2, table: 'refresh_tokens', pk: ['id'], omit: [] }
});

const ENTITY_APPLY_ORDER = Object.freeze(
  Object.keys(SYNC_ENTITIES).sort((a, b) => SYNC_ENTITIES[a].rank - SYNC_ENTITIES[b].rank || a.localeCompare(b))
);

const JSON_COLUMNS = new Set(['pending_context', 'profile', 'payload', 'incoming_payload', 'local_payload']);
const DATE_COLUMNS = new Set([
  'created_at', 'updated_at', 'deleted_at', 'phone_verified_at', 'expires_at', 'revoked_at', 'consumed_at',
  'first_used_at', 'last_used_at', 'activated_at', 'applied_at', 'resolved_at', 'last_seen_at'
]);

const ADMIN_SETTINGS_HLC_KEY = '__sync_admin_settings_hlc';

// ---------------------------------------------------------------------------
// Value normalization helpers
// ---------------------------------------------------------------------------

function toIso(value) {
  if (value === null || value === undefined) return value ?? null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed) && /\d{4}-\d{2}-\d{2}T/.test(value)) return new Date(parsed).toISOString();
  }
  return value;
}

function isIsoDate(value) {
  return typeof value === 'string' && /\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value));
}

function toDbValue(column, value) {
  if (value === undefined || value === null) return null;
  if (JSON_COLUMNS.has(column)) {
    if (typeof value === 'string') {
      try { JSON.parse(value); return value; } catch { return JSON.stringify(value); }
    }
    return JSON.stringify(value);
  }
  if (DATE_COLUMNS.has(column) && isIsoDate(value)) return new Date(Date.parse(value));
  if (typeof value === 'boolean') return value ? 1 : 0;
  return value;
}

const HLC_TABLE = 'sync_entity_hlc';

function normalizeRowForStorage(entityType, row) {
  const meta = SYNC_ENTITIES[entityType];
  const out = {};
  for (const [key, value] of Object.entries(row || {})) {
    if (meta.omit.includes(key) || key === 'phone_e164' || key === 'tx_id') continue;
    out[key] = toDbValue(key, value);
  }
  return out;
}

function canonicalValue(value) {
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value;
}

function rowsEqual(a, b) {
  const left = a || {};
  const right = b || {};
  const keys = new Set([...Object.keys(left), ...Object.keys(right)].filter(key => key !== 'event_hlc'));
  for (const key of keys) {
    if (canonicalValue(left[key]) !== canonicalValue(right[key])) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Row-level HLC tracking via sync_entity_hlc (entity_type, entity_key, hlc)
// ---------------------------------------------------------------------------

async function getEntityHlc(db, entityType, entityKey, { deletedOnly = false } = {}) {
  const [rows] = await db.execute(
    'SELECT hlc, deleted FROM sync_entity_hlc WHERE entity_type = ? AND entity_key = ?',
    [entityType, String(entityKey)]
  );
  if (!rows[0]) return null;
  if (deletedOnly) return Number(rows[0].deleted) ? rows[0].hlc : null;
  return rows[0].hlc || null;
}

async function setEntityHlc(db, entityType, entityKey, hlc, deleted = false) {
  if (!hlc) return;
  await db.execute(
    `INSERT INTO sync_entity_hlc (entity_type, entity_key, hlc, deleted, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE hlc = VALUES(hlc), deleted = VALUES(deleted), updated_at = VALUES(updated_at)`,
    [entityType, String(entityKey), hlc, deleted ? 1 : 0, new Date()]
  );
}

function eventHlcOf(row) {
  return row && row.__hlc ? String(row.__hlc) : null;
}

function withoutHlc(row) {
  if (!row) return row;
  const copy = { ...row };
  delete copy.__hlc;
  delete copy.tx_id;
  delete copy.event_hlc;
  return copy;
}

// ---------------------------------------------------------------------------
// Low-level row access
// ---------------------------------------------------------------------------

function keyColumns(entityType) {
  return SYNC_ENTITIES[entityType].pk;
}

function pkWhereClause(pk) {
  return pk.map(column => `${column} = ?`).join(' AND ');
}

function pkValuesFrom(entityType, event) {
  const pk = keyColumns(entityType);
  const payload = event.payload || {};
  return pk.map(column => {
    if (payload[column] !== undefined && payload[column] !== null) return payload[column];
    if (pk.length === 2) {
      const key = event.entity_key;
      if (typeof key === 'string' && key.includes('::')) {
        const parts = key.split('::');
        return column === pk[0] ? parts[0] : parts[1];
      }
      return key ?? null;
    }
    return payload[column] ?? (pk[0] === 'code' ? event.entity_key : event.entity_key) ?? null;
  });
}

function entityKeyOf(entityType, row) {
  const pk = keyColumns(entityType);
  return pk.map(column => row[column]).join('::');
}

async function selectRow(db, entityType, whereValues) {
  const meta = SYNC_ENTITIES[entityType];
  const [rows] = await db.execute(
    `SELECT * FROM ${meta.table} WHERE ${pkWhereClause(meta.pk)}`,
    whereValues
  );
  return rows[0] || null;
}

async function deleteRow(db, entityType, whereValues) {
  const meta = SYNC_ENTITIES[entityType];
  await db.execute(`DELETE FROM ${meta.table} WHERE ${pkWhereClause(meta.pk)}`, whereValues);
}

async function upsertRow(db, entityType, row, hlc, existing, entityKey) {
  const meta = SYNC_ENTITIES[entityType];
  const normalized = normalizeRowForStorage(entityType, row);
  const columns = Object.keys(normalized);
  const placeholders = columns.map(() => '?').join(', ');
  const updateColumns = columns.filter(col => !meta.pk.includes(col));
  const updateClause = updateColumns.length > 0
    ? `ON DUPLICATE KEY UPDATE ${updateColumns.map(col => `${col} = VALUES(${col})`).join(', ')}`
    : '';
  await db.execute(
    `INSERT INTO ${meta.table} (${columns.join(', ')}) VALUES (${placeholders}) ${updateClause}`,
    columns.map(col => normalized[col])
  );
  const key = entityKey || meta.pk.map(col => normalized[col] ?? row[col]).join('::');
  await setEntityHlc(db, entityType, key, hlc);
}

// ---------------------------------------------------------------------------
// Conflict rules
// ---------------------------------------------------------------------------

function mergeUsers(existing, incoming, incomingHlc) {
  const merged = withoutHlc(existing);
  const currentHlc = eventHlcOf(existing);
  const lww = !currentHlc || !incomingHlc || compareHlc(incomingHlc, currentHlc) >= 0;
  if (lww) {
    for (const [key, value] of Object.entries(incoming)) {
      if (key === 'phone_e164' || key === 'totp_last_counter' || key === 'totp_revision') continue;
      merged[key] = value;
    }
  }
  merged.totp_last_counter = Math.max(Number(existing.totp_last_counter ?? -1), Number(incoming.totp_last_counter ?? -1));
  merged.totp_revision = Math.max(Number(existing.totp_revision ?? 0), Number(incoming.totp_revision ?? 0));
  if (existing.status === 'deleted' || incoming.status === 'deleted') {
    merged.status = 'deleted';
    merged.deleted_at = existing.deleted_at || incoming.deleted_at || merged.deleted_at || null;
  }
  return merged;
}

function mergeAuthenticators(existing, incoming, incomingHlc) {
  const merged = withoutHlc(existing);
  const currentHlc = eventHlcOf(existing);
  const lww = !currentHlc || !incomingHlc || compareHlc(incomingHlc, currentHlc) >= 0;
  if (lww) {
    for (const [key, value] of Object.entries(incoming)) {
      if (key === 'last_counter' || key === 'activated_at') continue;
      merged[key] = value;
    }
  }
  merged.last_counter = Math.max(Number(existing.last_counter ?? -1), Number(incoming.last_counter ?? -1));
  if (existing.activated_at && !incoming.activated_at) merged.activated_at = existing.activated_at;
  else if (incoming.activated_at) merged.activated_at = incoming.activated_at;
  return merged;
}

async function applyEvent(db, outboxStore, event, { conflictSink } = {}) {
  const entityType = event.entity_type;
  const meta = SYNC_ENTITIES[entityType];
  if (!meta) return { applied: false };
  if (meta.virtual) return { applied: false };

  const op = String(event.op || 'upsert').toLowerCase();
  const incoming = event.payload || {};
  const whereValues = pkValuesFrom(entityType, event);
  const existing = (entityType === 'account_erasure') ? null : await selectRow(db, entityType, whereValues);
  if (existing) {
    const storedHlc = await getEntityHlc(db, entityType, event.entity_key || existing && keyColumns(entityType).map(col => existing[col]).join('::'));
    if (storedHlc) existing.__hlc = storedHlc;
  }

  if (op === 'account_erasure') {
    await applyAccountErasure(db, event);
    return { applied: true };
  }

  if (op === 'delete_where') {
    return applyDeleteWhere(db, entityType, incoming);
  }

  if (op === 'delete') {
    await deleteRow(db, entityType, whereValues);
    if (event.hlc) {
      const consumed = ['auth_codes', 'captcha_challenges', 'access_tokens', 'refresh_tokens'].includes(entityType);
      await setEntityHlc(db, entityType, event.entity_key || whereValues.join('::'), event.hlc, consumed);
    }
    return { applied: true };
  }

  // ---- op === 'upsert' ----
  try {
    switch (entityType) {
      case 'users': {
        if (existing && existing.status === 'deleted') {
          // Tombstone always wins, but monotonic TOTP counters must still absorb higher values.
          const merged = withoutHlc(existing);
          merged.totp_last_counter = Math.max(Number(existing.totp_last_counter ?? -1), Number(incoming.totp_last_counter ?? -1));
          merged.totp_revision = Math.max(Number(existing.totp_revision ?? 0), Number(incoming.totp_revision ?? 0));
          await upsertRow(db, 'users', merged, event.hlc, existing, event.entity_key);
          return { applied: false };
        }
        if (incoming.status === 'deleted') {
          await upsertRow(db, 'users', { ...withoutHlc(existing || {}), ...incoming, status: 'deleted' }, event.hlc, existing);
          return { applied: true };
        }
        const merged = existing ? mergeUsers(existing, incoming, event.hlc) : incoming;
        await upsertRow(db, 'users', merged, event.hlc, existing);
        return { applied: true };
      }
      case 'user_authenticators': {
        const merged = existing ? mergeAuthenticators(existing, incoming, event.hlc) : incoming;
        await upsertRow(db, 'user_authenticators', merged, event.hlc, existing);
        return { applied: true };
      }
      case 'user_identities': {
        if (existing && event.hlc && eventHlcOf(existing) && compareHlc(event.hlc, eventHlcOf(existing)) < 0) return { applied: false };
        await upsertRow(db, 'user_identities', { ...incoming, id: incoming.id ?? existing?.id ?? event.entity_key }, event.hlc, existing);
        return { applied: true };
      }
      case 'user_app_usage': {
        if (existing) {
          const incomingIsNewer = !event.hlc || !eventHlcOf(existing) || compareHlc(event.hlc, eventHlcOf(existing)) >= 0;
          const merged = {
            user_id: existing.user_id,
            client_id: existing.client_id,
            client_name: incomingIsNewer ? incoming.client_name : existing.client_name,
            first_used_at: new Date(Math.min(new Date(existing.first_used_at).getTime(), new Date(incoming.first_used_at).getTime())),
            last_used_at: new Date(Math.max(new Date(existing.last_used_at).getTime(), new Date(incoming.last_used_at).getTime()))
          };
          await upsertRow(db, 'user_app_usage', merged, event.hlc, existing);
          return { applied: true };
        }
        await upsertRow(db, 'user_app_usage', incoming, event.hlc, null, event.entity_key);
        return { applied: true };
      }
      case 'sessions': {
        if (existing) {
          if (existing.revoked_at && !incoming.revoked_at) return { applied: false };
          const incomingIsNewer = !event.hlc || !eventHlcOf(existing) || compareHlc(event.hlc, eventHlcOf(existing)) >= 0;
          const merged = withoutHlc(existing);
          if (incoming.revoked_at) {
            merged.revoked_at = incoming.revoked_at;
          } else if (incomingIsNewer) {
            merged.expires_at = incoming.expires_at;
          }
          await upsertRow(db, 'sessions', merged, event.hlc, existing);
          return { applied: true };
        }
        await upsertRow(db, 'sessions', incoming, event.hlc, null, event.entity_key);
        return { applied: true };
      }
      case 'email_verification_codes': {
        if (existing) {
          const incomingIsNewer = !event.hlc || !eventHlcOf(existing) || compareHlc(event.hlc, eventHlcOf(existing)) >= 0;
          const merged = withoutHlc(existing);
          if (incomingIsNewer) {
            for (const [key, value] of Object.entries(incoming)) {
              if (key === 'attempts' || key === 'consumed_at') continue;
              merged[key] = value;
            }
          }
          merged.attempts = Math.max(Number(existing.attempts || 0), Number(incoming.attempts || 0));
          merged.consumed_at = existing.consumed_at || incoming.consumed_at || null;
          await upsertRow(db, 'email_verification_codes', merged, event.hlc, existing);
          return { applied: true };
        }
        await upsertRow(db, 'email_verification_codes', incoming, event.hlc, null, event.entity_key);
        return { applied: true };
      }
      case 'rate_limits': {
        if (existing) {
          const sameWindow = new Date(existing.expires_at).getTime() === new Date(incoming.expires_at).getTime();
          const merged = {
            rate_key: existing.rate_key,
            hits: sameWindow ? Math.max(Number(existing.hits || 0), Number(incoming.hits || 0)) : Number(incoming.hits || 0),
            expires_at: sameWindow ? existing.expires_at : incoming.expires_at
          };
          await upsertRow(db, 'rate_limits', merged, event.hlc, existing, event.entity_key);
          return { applied: true };
        }
        await upsertRow(db, 'rate_limits', incoming, event.hlc, null, event.entity_key);
        return { applied: true };
      }
      case 'login_logs': {
        if (existing) {
          const incomingIsNewer = !event.hlc || !eventHlcOf(existing) || compareHlc(event.hlc, eventHlcOf(existing)) >= 0;
          const merged = withoutHlc(existing);
          if (incomingIsNewer) Object.assign(merged, incoming);
          if (existing.username === 'deleted_user' || incoming.username === 'deleted_user') merged.username = 'deleted_user';
          await upsertRow(db, 'login_logs', merged, event.hlc, existing);
          return { applied: true };
        }
        await upsertRow(db, 'login_logs', incoming, event.hlc, null, event.entity_key);
        return { applied: true };
      }
      case 'auth_codes': {
        const deletedMark = await getEntityHlc(db, entityType, event.entity_key, { deletedOnly: true });
        if (deletedMark) return { applied: false };
        if (existing && event.hlc && eventHlcOf(existing) && compareHlc(event.hlc, eventHlcOf(existing)) < 0) return { applied: false };
        await upsertRow(db, entityType, incoming, event.hlc, existing, event.entity_key);
        return { applied: true };
      }
      case 'captcha_challenges':
      case 'pending_huawei_bindings': {
        if (existing && event.hlc && eventHlcOf(existing) && compareHlc(event.hlc, eventHlcOf(existing)) < 0) return { applied: false };
        await upsertRow(db, entityType, incoming, event.hlc, existing, event.entity_key);
        return { applied: true };
      }
      default: {
        // Generic LWW: clients, oidc_providers, settings, auth_codes, access_tokens, refresh_tokens
        if (existing && event.hlc && eventHlcOf(existing) && compareHlc(event.hlc, eventHlcOf(existing)) < 0) {
          return { applied: false };
        }
        await upsertRow(db, entityType, incoming, event.hlc, existing, event.entity_key);
        return { applied: true };
      }
    }
  } catch (error) {
    if (error && error.code === 'ER_DUP_ENTRY' && (entityType === 'users' || entityType === 'user_identities')) {
      const conflict = {
        event_id: event.event_id,
        origin_node_id: event.origin_node_id,
        entity_type: entityType,
        entity_key: event.entity_key,
        conflict_type: 'unique_constraint',
        reason: error.message || 'Duplicate unique key',
        incoming_payload: incoming,
        local_payload: existing
      };
      if (conflictSink) await conflictSink(conflict);
      return { applied: false, conflict: true };
    }
    throw error;
  }
}

async function applyDeleteWhere(db, entityType, predicate) {
  const meta = SYNC_ENTITIES[entityType];
  const column = predicate.column;
  const value = predicate.value;
  if (column === 'email_purpose') {
    await db.execute(`DELETE FROM ${meta.table} WHERE email = ? AND purpose = ?`, [value?.email, value?.purpose]);
    return { applied: true };
  }
  if (!['user_id', 'client_id', 'email', 'purpose'].includes(column)) return { applied: false };
  if (column === 'purpose' && typeof value === 'string' && value.endsWith('%')) {
    await db.execute(`DELETE FROM ${meta.table} WHERE purpose LIKE ?`, [value]);
    return { applied: true };
  }
  await db.execute(`DELETE FROM ${meta.table} WHERE ${column} = ?`, [value]);
  return { applied: true };
}

async function applyAccountErasure(db, event) {
  const p = event.payload || {};
  const userId = p.user_id;
  if (!userId) return;
  await db.execute('DELETE FROM access_tokens WHERE user_id = ?', [userId]);
  await db.execute('DELETE FROM refresh_tokens WHERE user_id = ?', [userId]);
  await db.execute('DELETE FROM auth_codes WHERE user_id = ?', [userId]);
  await db.execute('DELETE FROM sessions WHERE user_id = ?', [userId]);
  await db.execute('DELETE FROM user_identities WHERE user_id = ?', [userId]);
  await db.execute('DELETE FROM user_authenticators WHERE user_id = ?', [userId]);
  await db.execute('DELETE FROM user_app_usage WHERE user_id = ?', [userId]);
  await db.execute('DELETE FROM email_verification_codes WHERE user_id = ? OR email = ?', [userId, p.original_email || '']);
  await db.execute(
    `UPDATE login_logs SET username = ?, user_id = ?, user_agent = ?, detail = ? WHERE user_id = ? OR (user_id IS NULL AND username IN (?, ?))`,
    ['deleted_user', p.anonymous_id || userId, '', '', userId, p.original_username || '', p.original_email || '']
  );
  if (p.user_tombstone) {
    await upsertRow(db, 'users', {
      ...withoutHlc(p.user_tombstone),
      status: 'deleted',
      deleted_at: p.deleted_at || new Date()
    }, event.hlc);
  }
  if (p.audit_log_row) await upsertRow(db, 'login_logs', p.audit_log_row, event.hlc, null);
}

// ---------------------------------------------------------------------------
// Event sorting & batch apply
// ---------------------------------------------------------------------------

/**
 * Sorts events by FK rank, then origin_seq. Events sharing the same event_id
 * keep their relative insertion context. When the same entity_key has a
 * 'delete' and an 'upsert' within a batch, delete is placed before upsert so
 * the latest (upsert) wins for non-consumable entities, EXCEPT consumable
 * entities where delete always wins (enforced inside applyEvent).
 */
function sortEventsForApply(events) {
  const list = Array.isArray(events) ? events.slice() : [];
  return list
    .map((event, index) => ({ event, index }))
    .sort((a, b) => {
      const ea = a.event;
      const eb = b.event;
      const ra = ea.op === 'account_erasure' ? -1 : (SYNC_ENTITIES[ea.entity_type]?.rank ?? 0);
      const rb = eb.op === 'account_erasure' ? -1 : (SYNC_ENTITIES[eb.entity_type]?.rank ?? 0);
      if (ra !== rb) return ra - rb;
      const sa = Number(ea.origin_seq || 0);
      const sb = Number(eb.origin_seq || 0);
      if (sa !== sb) return sa - sb;
      return a.index - b.index;
    })
    .map(item => item.event);
}

async function applyRemoteEvents(pool, outboxStore, events, { selfNodeId, hooks = {} } = {}) {
  const list = Array.isArray(events) ? events : [];
  const result = { applied: 0, skipped: 0, conflicts: 0, maxOriginSeqByNode: {} };
  if (list.length === 0) return result;

  return runAsReplicator(async () => {
    const connection = typeof pool.getConnection === 'function' ? await pool.getConnection() : pool;
    const usesTransaction = typeof connection.beginTransaction === 'function';
    let oidcChanged = false;
    let adminSettingsDoc = null;
    let pendingHuaweiChanged = false;

    const markMax = (originNode, seq) => {
      if (!originNode) return;
      const value = Number(seq) || 0;
      result.maxOriginSeqByNode[originNode] = Math.max(result.maxOriginSeqByNode[originNode] || 0, value);
    };

    try {
      if (usesTransaction) await connection.beginTransaction();

      for (const event of sortEventsForApply(list)) {
        if (!event || !event.event_id) { result.skipped += 1; continue; }
        const originNode = event.origin_node_id;
        if (originNode && originNode === selfNodeId) { result.skipped += 1; continue; }
        if (event.entity_type === 'rate_limits' && hooks.includeRateLimits === false) {
          result.skipped += 1;
          markMax(originNode, event.origin_seq);
          continue;
        }

        const already = outboxStore && typeof outboxStore.isEventApplied === 'function'
          ? await outboxStore.isEventApplied(connection, event.event_id)
          : false;
        if (already) { result.skipped += 1; markMax(originNode, event.origin_seq); continue; }

        let outcome;
        const conflictSink = async conflict => {
          result.conflicts += 1;
          if (outboxStore && typeof outboxStore.recordConflict === 'function') {
            await outboxStore.recordConflict(connection, conflict);
          }
        };

        if (event.entity_type === 'admin_settings') {
          outcome = await applyAdminSettings(connection, event);
          if (outcome.applied) {
            adminSettingsDoc = outcome.doc;
            await rememberAdminSettingsHlc(connection, event.hlc);
          }
        } else {
          outcome = await applyEvent(connection, outboxStore, event, { conflictSink });
        }

        if (outcome.applied) {
          result.applied += 1;
          if (event.entity_type === 'oidc_providers') oidcChanged = true;
          if (event.entity_type === 'pending_huawei_bindings') pendingHuaweiChanged = true;
        } else if (!outcome.conflict) {
          result.skipped += 1;
        }

        if (outboxStore && typeof outboxStore.markEventApplied === 'function') {
          await outboxStore.markEventApplied(connection, {
            eventId: event.event_id,
            originNodeId: originNode,
            originSeq: event.origin_seq,
            hlc: event.hlc
          });
        }
        markMax(originNode, event.origin_seq);
      }

      if (usesTransaction) await connection.commit();
    } catch (error) {
      if (usesTransaction) await connection.rollback();
      throw error;
    } finally {
      if (connection !== pool && typeof connection.release === 'function') connection.release();
    }

    if (oidcChanged && typeof hooks.onOidcProvidersChanged === 'function') {
      await hooks.onOidcProvidersChanged();
    }
    if (pendingHuaweiChanged && typeof hooks.onPendingHuaweiChanged === 'function') {
      await hooks.onPendingHuaweiChanged();
    }
    if (adminSettingsDoc && typeof hooks.onAdminSettingsChanged === 'function') {
      await hooks.onAdminSettingsChanged(adminSettingsDoc);
    }

    return result;
  });
}

async function applyAdminSettings(connection, event) {
  const payload = event.payload || {};
  const doc = payload.doc || payload;
  const newHlc = event.hlc;
  const [rows] = await connection.execute('SELECT * FROM settings WHERE setting_key = ?', [ADMIN_SETTINGS_HLC_KEY]);
  const currentHlc = rows[0]?.setting_value || null;
  if (currentHlc && newHlc && compareHlc(newHlc, currentHlc) < 0) return { applied: false };
  return { applied: true, doc };
}

async function rememberAdminSettingsHlc(connection, hlc) {
  if (!hlc) return;
  await connection.execute(
    `INSERT INTO settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_at = VALUES(updated_at)`,
    [ADMIN_SETTINGS_HLC_KEY, hlc, new Date()]
  );
}

// ---------------------------------------------------------------------------
// Snapshot import
// ---------------------------------------------------------------------------

async function applySnapshot(pool, outboxStore, snapshot, { selfNodeId, hooks = {} } = {}) {
  const tables = snapshot?.tables || {};
  const snapshotNode = snapshot?.node_id || 'snapshot';
  const events = [];
  let seqCounter = 0;
  for (const entityType of ENTITY_APPLY_ORDER) {
    const rows = tables[entityType];
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      seqCounter += 1;
      const pk = SYNC_ENTITIES[entityType].pk;
      const key = pk.map(column => row[column]).join('::');
      events.push({
        event_id: `${snapshotNode}-snap-${entityType}-${key}`,
        origin_node_id: snapshotNode,
        origin_seq: seqCounter,
        hlc: `0000000000000-${String(seqCounter).padStart(4, '0')}-${snapshotNode}`,
        entity_type: entityType,
        entity_key: key,
        op: 'upsert',
        payload: row
      });
    }
  }
  const result = events.length > 0
    ? await applyRemoteEvents(pool, outboxStore, events, { selfNodeId, hooks })
    : { applied: 0, skipped: 0, conflicts: 0, maxOriginSeqByNode: {} };

  if (snapshot?.admin_settings) {
    const connection = typeof pool.getConnection === 'function' ? await pool.getConnection() : pool;
    try {
      await rememberAdminSettingsHlc(connection, `0000-0000-${snapshotNode}`);
      if (typeof hooks.onAdminSettingsChanged === 'function') {
        await hooks.onAdminSettingsChanged(snapshot.admin_settings);
      }
    } finally {
      if (connection !== pool && typeof connection.release === 'function') connection.release();
    }
  }
  return result;
}

module.exports = {
  SYNC_ENTITIES,
  ENTITY_APPLY_ORDER,
  sortEventsForApply,
  applyRemoteEvents,
  applySnapshot,
  ADMIN_SETTINGS_HLC_KEY
};
