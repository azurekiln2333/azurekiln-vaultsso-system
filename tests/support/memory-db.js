// Test-only SQL adapter. Never imported by the application or its database initializer.
function clone(value) {
  if (value === null || value === undefined) {
    return value;
  }

  if (value instanceof Date) {
    return new Date(value.getTime());
  }

  return JSON.parse(JSON.stringify(value));
}

function now() {
  return new Date();
}

function normalizeSql(sql) {
  return String(sql || '').replace(/\s+/g, ' ').trim();
}

function likeValue(value, pattern) {
  return String(value || '').toLowerCase() === String(pattern || '').toLowerCase();
}

function rowKey(row) {
  return row.id ?? row.code ?? row.provider_key ?? row.setting_key ?? row.rate_key ?? row.event_id ?? row.node_id
    ?? row.token ?? row.rate_key
    ?? (row.user_id && row.client_id ? JSON.stringify([row.user_id, row.client_id]) : undefined);
}

function assertUniqueRows(rows, keyOf, message) {
  const keys = rows.map(keyOf).filter(key => key !== null);
  if (new Set(keys).size !== keys.length) {
    throw Object.assign(new Error(message), { code: 'ER_DUP_ENTRY' });
  }
}

function assertUserUniqueness(rows) {
  assertUniqueRows(rows, row => row.username.toLowerCase(), 'Duplicate username', 'ER_DUP_ENTRY');
  assertUniqueRows(rows, row => row.email.toLowerCase(), 'Duplicate email');
  assertUniqueRows(rows, row => row.phone_e164 || null, 'Duplicate phone_e164');
}

function assertIdentityUniqueness(rows) {
  assertUniqueRows(rows, row => JSON.stringify([row.provider, row.provider_user_id]), 'Duplicate identity');
  assertUniqueRows(rows, row => row.provider_secondary_id ? JSON.stringify([row.provider, row.provider_secondary_id]) : null, 'Duplicate secondary identity');
}

// Unique-key violations on rows written through the generic sync path (e.g. remote
// user replay) must be catchable as ER_DUP_ENTRY by entities.js so they can be
// quarantined into sync_conflicts instead of aborting the whole transaction.
function assertSyncUniqueness(table, row, allRows, ignoreKey) {
  if (table === 'users') {
    for (const [column, label] of [['username', 'Duplicate username'], ['email', 'Duplicate email'], ['phone_e164', 'Duplicate phone_e164']]) {
      const value = row[column];
      if (value === null || value === undefined || value === '') continue;
      const clash = allRows.some(other => {
        if (other === row) return false;
        if (ignoreKey && other[ignoreKey[0]] === ignoreKey[1]) return false;
        const otherValue = other[column];
        if (otherValue === null || otherValue === undefined) return false;
        return String(otherValue).toLowerCase() === String(value).toLowerCase();
      });
      if (clash) throw Object.assign(new Error(label), { code: 'ER_DUP_ENTRY' });
    }
  }
  if (table === 'user_identities') {
    const isClash = (col) => row[col] && allRows.some(other => other !== row && other.provider === row.provider && other[col] === row[col]);
    if (isClash('provider_user_id')) throw Object.assign(new Error('Duplicate identity'), { code: 'ER_DUP_ENTRY' });
    if (isClash('provider_secondary_id')) throw Object.assign(new Error('Duplicate secondary identity'), { code: 'ER_DUP_ENTRY' });
  }
}

class MemoryConnection {
  constructor(pool) {
    this.pool = pool;
  }

  async query(sql, params = []) {
    if (normalizeSql(sql).toLowerCase() === 'select get_lock(?, 0) as acquired') {
      const lock = this.pool.namedLocks.get(params[0]);
      if (lock && lock.owner !== this) return [[{ acquired: 0 }], []];
      if (!lock) this.pool.namedLocks.set(params[0], { owner: this, waiters: [] });
      return [[{ acquired: 1 }], []];
    }
    if (normalizeSql(sql).toLowerCase() === 'select get_lock(?, 10) as acquired') {
      let lock = this.pool.namedLocks.get(params[0]);
      if (!lock) {
        lock = { owner: this, waiters: [] };
        this.pool.namedLocks.set(params[0], lock);
      } else if (lock.owner !== this) {
        await new Promise(resolve => lock.waiters.push({ connection: this, resolve }));
      }
      return [[{ acquired: 1 }], []];
    }
    if (normalizeSql(sql).toLowerCase() === 'select release_lock(?) as released') {
      const lock = this.pool.namedLocks.get(params[0]);
      if (!lock || lock.owner !== this) return [[{ released: 0 }], []];
      const next = lock.waiters.shift();
      if (next) { lock.owner = next.connection; next.resolve(); }
      else this.pool.namedLocks.delete(params[0]);
      return [[{ released: 1 }], []];
    }
    return this.execute(sql, params);
  }

  async execute(sql, params = []) { return (this.transactionPool || this.pool).execute(sql, params); }

  async beginTransaction() {
    this.transactionPool = new MemoryPool();
    this.snapshot = {};
    for (const key of Object.keys(this.pool)) {
      if (!Array.isArray(this.pool[key])) continue;
      this.snapshot[key] = clone(this.pool[key]);
      this.transactionPool[key] = clone(this.pool[key]);
    }
  }

  async commit() {
    if (!this.transactionPool) return;
    // Exercise failures after the statements succeed but before transaction durability.
    if (injectedCommitFailures > 0) {
      injectedCommitFailures -= 1;
      throw new Error('injected transaction commit failure');
    }
    const merged = {};
    // Apply only this connection's writes so overlapping transactions keep unrelated commits.
    for (const key of Object.keys(this.snapshot)) {
      const before = new Map(this.snapshot[key].map(row => [rowKey(row), row]));
      const after = new Map(this.transactionPool[key].map(row => [rowKey(row), row]));
      const changed = new Set([...before.keys(), ...after.keys()].filter(id => JSON.stringify(before.get(id)) !== JSON.stringify(after.get(id))));
      merged[key] = this.pool[key].filter(row => !changed.has(rowKey(row)));
      merged[key].push(...[...changed].filter(id => after.has(id)).map(id => after.get(id)));
    }
    assertUserUniqueness(merged.users);
    assertIdentityUniqueness(merged.userIdentities);
    for (const key of Object.keys(merged)) this.pool[key].splice(0, this.pool[key].length, ...merged[key]);
    this.transactionPool = null;
    this.snapshot = null;
  }

  async rollback() {
    this.transactionPool = null;
    this.snapshot = null;
  }
  destroy() { this.release(); }

  release() {}
}

class MemoryPool {
  constructor() {
    this.namedLocks = new Map();
    this.users = [];
    this.clients = [];
    this.authCodes = [];
    this.accessTokens = [];
    this.refreshTokens = [];
    this.emailVerificationCodes = [];
    this.userIdentities = [];
    this.userAppUsage = [];
    this.userAuthenticators = [];
    this.settings = [];
    this.oidcProviders = [];
    this.loginLogs = [];
    this.sessions = [];
    this.rateLimits = [];
    this.captchas = [];
    this.syncOutbox = [];
    this.syncAppliedEvents = [];
    this.syncPeers = [];
    this.syncConflicts = [];
    this.pendingHuaweiBindings = [];
    this.syncEntityHlc = [];
    this.nextSyncOutboxSeq = 1;
  }

  async getConnection() {
    return new MemoryConnection(this);
  }

  async query(sql, params = []) {
    return this.execute(sql, params);
  }

  async execute(sql, params = []) {
    const normalized = normalizeSql(sql);
    const lower = normalized.toLowerCase();

    // ---- Multi-node sync storage tables (schema v9) ----
    if (lower.startsWith('insert into sync_outbox ')) {
      // SQL: VALUES (NULL, event_id, origin_node_id, hlc, tx_id, entity_type, entity_key, op, payload, created_at)
      const [eventId, originNodeId, hlc, txId, entityType, entityKey, op, payload, createdAt] = params;
      if (this.syncOutbox.some(row => row.event_id === eventId)) {
        throw Object.assign(new Error('Duplicate entry for key event_id'), { code: 'ER_DUP_ENTRY' });
      }
      const seq = this.nextSyncOutboxSeq;
      this.nextSyncOutboxSeq += 1;
      const row = {
        seq,
        event_id: eventId,
        origin_node_id: originNodeId,
        hlc,
        tx_id: txId ?? null,
        entity_type: entityType,
        entity_key: entityKey,
        op,
        payload: payload === null || payload === undefined ? null : (typeof payload === 'string' ? JSON.parse(payload) : clone(payload)),
        created_at: createdAt ?? now()
      };
      this.syncOutbox.push(row);
      return [{ affectedRows: 1, insertId: seq }, []];
    }
    if (lower.startsWith('insert ignore into sync_outbox ')) {
      const [eventId] = params;
      if (this.syncOutbox.some(row => row.event_id === eventId)) return [{ affectedRows: 0 }, []];
      return MemoryPool.prototype.execute.call(this, normalized.replace(/^insert ignore into sync_outbox /i, 'INSERT INTO sync_outbox '), params);
    }
    if (/^select \* from sync_outbox where seq > \? and origin_node_id <> \? order by seq asc limit \?$/.test(lower)) {
      const [afterSeq, excludeOrigin, limit] = params;
      const rows = this.syncOutbox.filter(row => Number(row.seq) > Number(afterSeq) && row.origin_node_id !== excludeOrigin)
        .sort((a, b) => Number(a.seq) - Number(b.seq)).slice(0, Number(limit) || 200).map(clone);
      return [rows, []];
    }
    if (/^select \* from sync_outbox where seq > \? and origin_node_id <> \? and entity_type in \(/.test(lower)) {
      return [this.syncOutbox.filter(row => Number(row.seq) > Number(params[0]) && row.origin_node_id !== params[1]).sort((a, b) => Number(a.seq) - Number(b.seq)).slice(0, Number(params.at(-1)) || 200).map(clone), []];
    }
    if (/^select \* from sync_outbox where seq > \? order by seq asc limit \?$/.test(lower)) {
      const [afterSeq, limit] = params;
      return [this.syncOutbox.filter(row => Number(row.seq) > Number(afterSeq))
        .sort((a, b) => Number(a.seq) - Number(b.seq)).slice(0, Number(limit) || 200).map(clone), []];
    }
    if (lower === 'select min(seq) as min_seq, max(seq) as latest_seq, count(*) as count from sync_outbox') {
      const seqs = this.syncOutbox.map(row => Number(row.seq));
      return [[{ min_seq: seqs.length ? Math.min(...seqs) : null, latest_seq: seqs.length ? Math.max(...seqs) : 0, count: seqs.length }], []];
    }
    if (lower === 'select * from sync_outbox where event_id = ?') {
      return [this.syncOutbox.filter(row => row.event_id === params[0]).map(clone), []];
    }
    if (/^delete from sync_outbox where seq <= \?$/.test(lower)) {
      const before = this.syncOutbox.length;
      const kept = this.syncOutbox.filter(row => Number(row.seq) > Number(params[0]));
      this.syncOutbox.splice(0, this.syncOutbox.length, ...kept);
      return [{ affectedRows: before - this.syncOutbox.length }, []];
    }
    if (/^delete from sync_outbox where created_at < \?$/.test(lower)) {
      return [this.deleteRows(this.syncOutbox, row => new Date(row.created_at) < new Date(params[0])), []];
    }
    if (lower.startsWith('insert ignore into sync_applied_events ')) {
      const [eventId, originNodeId, originSeq, hlc, appliedAt] = params;
      if (this.syncAppliedEvents.some(row => row.event_id === eventId)) return [{ affectedRows: 0 }, []];
      this.syncAppliedEvents.push({ event_id: eventId, origin_node_id: originNodeId, origin_seq: Number(originSeq) || 0, hlc, applied_at: appliedAt ?? now() });
      return [{ affectedRows: 1 }, []];
    }
    if (lower.startsWith('insert into sync_applied_events ')) {
      const [eventId, originNodeId, originSeq, hlc, appliedAt] = params;
      if (this.syncAppliedEvents.some(row => row.event_id === eventId)) {
        throw Object.assign(new Error('Duplicate entry for key event_id'), { code: 'ER_DUP_ENTRY' });
      }
      this.syncAppliedEvents.push({ event_id: eventId, origin_node_id: originNodeId, origin_seq: Number(originSeq) || 0, hlc, applied_at: appliedAt ?? now() });
      return [{ affectedRows: 1, insertId: eventId }, []];
    }
    if (lower === 'select 1 from sync_applied_events where event_id = ? limit 1') {
      return [this.syncAppliedEvents.filter(row => row.event_id === params[0]).slice(0, 1).map(() => ({ 1: 1 })), []];
    }
    if (lower.startsWith('delete from sync_applied_events where applied_at < ?')) {
      return [this.deleteRows(this.syncAppliedEvents, row => new Date(row.applied_at) < new Date(params[0])), []];
    }
    if (lower.startsWith('insert into sync_peers ')) {
      const [nodeId, baseUrl, updatedAt] = params;
      const existing = this.syncPeers.find(row => row.node_id === nodeId);
      if (existing) {
        existing.base_url = baseUrl;
        if (updatedAt) existing.updated_at = updatedAt;
      } else {
        this.syncPeers.push({ node_id: nodeId, base_url: baseUrl, last_pushed_seq: 0, last_pulled_seq: 0,
          status: 'unknown', consecutive_failures: 0, last_latency_ms: null, last_error: null, last_seen_at: null,
          updated_at: updatedAt ?? now() });
      }
      return [{ affectedRows: 1 }, []];
    }
    if (lower === 'select * from sync_peers order by node_id asc') {
      return [this.syncPeers.slice().sort((a, b) => a.node_id.localeCompare(b.node_id)).map(clone), []];
    }
    if (lower === 'select * from sync_peers where node_id = ?') {
      return [this.syncPeers.filter(row => row.node_id === params[0]).map(clone), []];
    }
    if (lower.startsWith('update sync_peers set ') && lower.endsWith(' where node_id = ?')) {
      const setPart = normalized.slice(normalized.toLowerCase().indexOf(' set ') + 5, normalized.toLowerCase().lastIndexOf(' where '));
      const assignments = setPart.split(',').map(part => part.trim());
      const nodeId = params[params.length - 1];
      const updates = assignments.map((assignment, index) => ({
        column: assignment.split('=')[0].trim(),
        value: params[index]
      }));
      return [this.updateRows(this.syncPeers, row => row.node_id === nodeId, row => {
        updates.forEach(update => { row[update.column] = update.value; });
      }), []];
    }
    if (lower.startsWith('insert into sync_conflicts ') || lower.startsWith('insert ignore into sync_conflicts ')) {
      const ignore = lower.startsWith('insert ignore');
      const [id, eventId, originNodeId, entityType, entityKey, conflictType, reason, incomingPayload, localPayload, createdAt] = params;
      if (this.syncConflicts.some(row => row.id === id)) {
        if (ignore) return [{ affectedRows: 0 }, []];
        throw Object.assign(new Error('Duplicate entry for key id'), { code: 'ER_DUP_ENTRY' });
      }
      const parseMaybe = value => value === null || value === undefined ? null : (typeof value === 'string' ? JSON.parse(value) : clone(value));
      this.syncConflicts.push({
        id, event_id: eventId, origin_node_id: originNodeId, entity_type: entityType, entity_key: entityKey,
        conflict_type: conflictType, reason, incoming_payload: parseMaybe(incomingPayload), local_payload: parseMaybe(localPayload),
        resolved_at: null, resolution: null, created_at: createdAt ?? now()
      });
      return [{ affectedRows: 1, insertId: id }, []];
    }
    if (lower === 'select * from sync_conflicts where resolved_at is null order by created_at desc limit ?') {
      const limit = Number(params[0]) || 100;
      return [this.syncConflicts.filter(row => !row.resolved_at).sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, limit).map(clone), []];
    }
    if (lower === 'select * from sync_conflicts order by created_at desc limit ?') {
      const limit = Number(params[0]) || 100;
      return [this.syncConflicts.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, limit).map(clone), []];
    }
    if (lower === 'select count(*) as total from sync_conflicts where resolved_at is null') {
      return [[{ total: this.syncConflicts.filter(row => !row.resolved_at).length }], []];
    }
    if (lower === 'select * from sync_conflicts where id = ?') {
      return [this.syncConflicts.filter(row => row.id === params[0]).map(clone), []];
    }
    if (lower === 'update sync_conflicts set resolved_at = ?, resolution = ? where id = ?') {
      return [this.updateRows(this.syncConflicts, row => row.id === params[2], row => { row.resolved_at = params[0]; row.resolution = params[1]; }), []];
    }
    if (lower.startsWith('insert into pending_huawei_bindings ')) {
      const [token, payloadEncrypted, expiresAt, createdAt] = params;
      const existing = this.pendingHuaweiBindings.find(row => row.token === token);
      const row = { token, payload_encrypted: payloadEncrypted, expires_at: expiresAt, created_at: createdAt ?? now() };
      if (existing) Object.assign(existing, row); else this.pendingHuaweiBindings.push(row);
      return [{ affectedRows: 1 }, []];
    }
    if (lower === 'select * from pending_huawei_bindings where token = ?') {
      return [this.pendingHuaweiBindings.filter(row => row.token === params[0]).map(clone), []];
    }
    if (lower === 'select * from pending_huawei_bindings order by created_at asc') {
      return [this.pendingHuaweiBindings.slice().sort((a, b) => new Date(a.created_at) - new Date(b.created_at)).map(clone), []];
    }
    if (lower === 'delete from pending_huawei_bindings where token = ?') {
      return [this.deleteRows(this.pendingHuaweiBindings, row => row.token === params[0]), []];
    }
    if (lower === 'select * from pending_huawei_bindings where expires_at > ?'
      || lower === 'select token, payload_encrypted, expires_at from pending_huawei_bindings where expires_at > ?') {
      return [this.pendingHuaweiBindings.filter(row => new Date(row.expires_at) > new Date(params[0])).map(clone), []];
    }
    if (lower === 'delete from pending_huawei_bindings where expires_at < ?') {
      return [this.deleteRows(this.pendingHuaweiBindings, row => new Date(row.expires_at) < new Date(params[0])), []];
    }
    if (lower.startsWith('select * from settings') && lower.includes('setting_key =')) {
      const matches = (row) => row.setting_key === params[0];
      if (lower.endsWith('for update')) {
        return [this.settings.filter(matches).map(clone), []];
      }
      return [this.settings.filter(matches).map(clone), []];
    }

    // NOTE: executeGenericSyncSql() runs LAST (see the fallback just before the
    // unsupported-SQL throw). Running it first would shadow the legacy hand-written
    // branches below and silently break email_verification_codes defaults,
    // rate_limits IF(...) windowing and user_app_usage LEAST/GREATEST merging.

    if ((lower.startsWith('update users ') || lower.startsWith('delete from users ')) && lower.includes(" and status <> 'deleted'")) {
      const beforeId = normalized.slice(0, lower.indexOf('where id = ?'));
      const idIndex = (beforeId.match(/\?/g) || []).length;
      if (this.users.some(row => row.id === params[idIndex] && row.status === 'deleted')) {
        return [{ affectedRows: 0 }, []];
      }
      return MemoryPool.prototype.execute.call(this, normalized.replace(" AND status <> 'deleted'", ''), params);
    }

    const eraseDeletion = lower.match(/^delete from (sessions|user_identities|user_authenticators|user_app_usage) where user_id = \?$/);
    if (eraseDeletion) {
      const tables = { sessions: this.sessions, user_identities: this.userIdentities,
        user_authenticators: this.userAuthenticators, user_app_usage: this.userAppUsage };
      return [this.deleteRows(tables[eraseDeletion[1]], row => row.user_id === params[0]), []];
    }
    if (lower === 'delete from email_verification_codes where user_id = ? or email = ?') {
      return [this.deleteRows(this.emailVerificationCodes, row => row.user_id === params[0] || likeValue(row.email, params[1])), []];
    }
    if (lower === 'update login_logs set username = ?, user_id = ?, user_agent = ?, detail = ? where user_id = ? or (user_id is null and username in (?, ?))') {
      return [this.updateRows(this.loginLogs, row => row.user_id === params[4]
        || (row.user_id == null && (likeValue(row.username, params[5]) || likeValue(row.username, params[6]))), row => {
        [row.username, row.user_id, row.user_agent, row.detail] = params;
      }), []];
    }
    if (lower === "update login_logs set detail = ? where result = ? and (detail in (?, ?, ?, ?, ?, ?, ?) or detail like ? escape '!')") {
      const prefix = params.at(-1).slice(0, -1).replace(/!([!%_])/g, '$1');
      return [this.updateRows(this.loginLogs, row => row.result === params[1]
        && (params.slice(2, -1).includes(row.detail) || String(row.detail).startsWith(prefix)), row => { row.detail = params[0]; }), []];
    }

    if (lower === 'select * from users where id = ? for update') {
      return [this.users.filter(row => row.id === params[0]).map(clone), []];
    }
    if (lower === 'select * from users where id in (?, ?) order by id for update') {
      return [this.users.filter(row => params.includes(row.id)).slice()
        .sort((a, b) => a.id.localeCompare(b.id)).map(clone), []];
    }
    if (lower === 'select * from user_authenticators where user_id = ? order by created_at, id') {
      return [this.userAuthenticators.filter(row => row.user_id === params[0]).slice()
        .sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || a.id.localeCompare(b.id)).map(clone), []];
    }
    if (lower === 'select * from user_authenticators where user_id = ? and activated_at is null') {
      return [this.userAuthenticators.filter(row => row.user_id === params[0] && !row.activated_at).map(clone), []];
    }
    if (lower === 'select * from user_authenticators where user_id = ? and id = ?') {
      return [this.userAuthenticators.filter(row => row.user_id === params[0] && row.id === params[1]).map(clone), []];
    }
    if (lower === 'select * from user_authenticators where user_id = ?') {
      return [this.userAuthenticators.filter(row => row.user_id === params[0]).map(clone), []];
    }
    if (lower.startsWith('insert into user_authenticators (id, user_id, name, secret, session_id, security_state, expires_at, legacy_setup) values')) {
      const [id, userId, name, secret, sessionId, securityState, expiresAt, legacySetup] = params;
      this.userAuthenticators.push({ id, user_id: userId, name, secret, session_id: sessionId,
        security_state: securityState, expires_at: expiresAt, legacy_setup: legacySetup,
        attempts: 0, activated_at: null, last_counter: -1, last_used_at: null, created_at: now() });
      return [{ affectedRows: 1 }, []];
    }
    if (lower === 'update user_authenticators set attempts = attempts + 1 where id = ? and activated_at is null') {
      return [this.updateRows(this.userAuthenticators, row => row.id === params[0] && !row.activated_at, row => { row.attempts++; }), []];
    }
    if (lower === 'update user_authenticators set activated_at = ?, last_counter = ?, last_used_at = ?, session_id = null, security_state = null, expires_at = null where id = ? and activated_at is null') {
      return [this.updateRows(this.userAuthenticators, row => row.id === params[3] && !row.activated_at, row => {
        row.activated_at = params[0]; row.last_counter = params[1]; row.last_used_at = params[2];
        row.session_id = null; row.security_state = null; row.expires_at = null;
      }), []];
    }
    if (lower === 'update user_authenticators set last_counter = ?, last_used_at = ? where id = ? and activated_at is not null and last_counter < ?') {
      return [this.updateRows(this.userAuthenticators, row => row.id === params[2] && row.activated_at && row.last_counter < params[3], row => {
        row.last_counter = params[0]; row.last_used_at = params[1];
      }), []];
    }
    if (lower === 'delete from user_authenticators where user_id = ? and id = ?') {
      return [this.deleteRows(this.userAuthenticators, row => row.user_id === params[0] && row.id === params[1]), []];
    }
    if (lower === 'delete from user_authenticators where user_id = ? and activated_at is null') {
      return [this.deleteRows(this.userAuthenticators, row => row.user_id === params[0] && !row.activated_at), []];
    }
    if (lower === 'delete from user_authenticators where user_id = ?') {
      return [this.deleteRows(this.userAuthenticators, row => row.user_id === params[0]), []];
    }

    if (lower.startsWith('insert into user_app_usage ') && lower.includes(' values (?, ?, ?, ?, ?)')) {
      const [userId, clientId, clientName, firstUsedAt, lastUsedAt] = params;
      if (!this.users.some(row => row.id === userId)) throw Object.assign(new Error('Unknown user'), { code: 'ER_NO_REFERENCED_ROW_2' });
      this.upsertAppUsage({ user_id: userId, client_id: clientId, client_name: clientName, first_used_at: firstUsedAt, last_used_at: lastUsedAt });
      return [{ affectedRows: 1 }, []];
    }
    if (lower.startsWith('insert into user_app_usage ') && lower.includes('select evidence.user_id')) {
      for (const token of [...this.accessTokens, ...this.refreshTokens]) {
        const client = this.clients.find(row => row.id === token.client_id);
        if (!token.user_id || !client || !this.users.some(row => row.id === token.user_id)) continue;
        this.upsertAppUsage({ user_id: token.user_id, client_id: client.id, client_name: client.name,
          first_used_at: token.created_at, last_used_at: token.created_at }, false);
      }
      return [{ affectedRows: 1 }, []];
    }
    if (lower === 'select * from user_app_usage where user_id = ? order by last_used_at desc, client_id asc'
        || lower === 'select * from user_app_usage where user_id = ? order by last_used_at desc, client_id asc for update') {
      return [this.userAppUsage.filter(row => row.user_id === params[0]).slice()
        .sort((a, b) => new Date(b.last_used_at) - new Date(a.last_used_at) || a.client_id.localeCompare(b.client_id)).map(clone), []];
    }
    if (lower === 'select * from user_app_usage order by user_id asc, last_used_at desc, client_id asc') {
      return [this.userAppUsage.slice().sort((a, b) => a.user_id.localeCompare(b.user_id)
        || new Date(b.last_used_at) - new Date(a.last_used_at) || a.client_id.localeCompare(b.client_id)).map(clone), []];
    }

    if (lower === 'insert into captcha_challenges (id, answer_hash, expires_at) values (?, ?, ?)') {
      this.captchas.push({ id: params[0], answer_hash: params[1], expires_at: params[2] });
      return [{ affectedRows: 1 }, []];
    }
    if (lower === 'select * from captcha_challenges where id = ?') {
      return [this.captchas.filter(row => row.id === params[0]).map(clone), []];
    }
    if (lower === 'delete from captcha_challenges where id = ? and expires_at > ?') {
      return [this.deleteRows(this.captchas, row => row.id === params[0] && new Date(row.expires_at) > new Date(params[1])), []];
    }
    if (lower === 'delete from captcha_challenges where expires_at < ?') {
      return [this.deleteRows(this.captchas, row => new Date(row.expires_at) < new Date(params[0])), []];
    }

    if (lower.startsWith('insert into rate_limits ')) {
      const [key, expiry, currentTime] = params;
      let row = this.rateLimits.find(item => item.rate_key === key);
      if (!row) {
        row = { rate_key: key, hits: 1, expires_at: expiry };
        this.rateLimits.push(row);
      } else if (new Date(row.expires_at) <= new Date(currentTime)) {
        row.hits = 1;
        row.expires_at = expiry;
      } else row.hits += 1;
      return [{ affectedRows: 1 }, []];
    }
    if (lower === 'select hits, expires_at from rate_limits where rate_key = ?') {
      return [this.rateLimits.filter(row => row.rate_key === params[0]).map(clone), []];
    }
    if (lower === 'delete from rate_limits where rate_key = ?') {
      return [this.deleteRows(this.rateLimits, row => row.rate_key === params[0]), []];
    }
    if (lower === 'delete from rate_limits where expires_at < ?') {
      return [this.deleteRows(this.rateLimits, row => new Date(row.expires_at) < new Date(params[0])), []];
    }
    if (lower === 'update users set totp_last_counter = ? where id = ? and totp_last_counter < ?') {
      return [this.updateRows(this.users, row => row.id === params[1] && row.totp_last_counter < params[2], row => { row.totp_last_counter = params[0]; }), []];
    }
    if (lower === 'update users set totp_secret = ?, totp_last_counter = -1 where id = ? and totp_enabled = false') {
      return [this.updateRows(this.users, row => row.id === params[1] && !row.totp_enabled, row => { row.totp_secret = params[0]; row.totp_last_counter = -1; }), []];
    }
    if (lower === 'update users set totp_enabled = true, recovery_codes = ? where id = ? and totp_secret = ? and totp_enabled = false') {
      return [this.updateRows(this.users, row => row.id === params[1] && row.totp_secret === params[2] && !row.totp_enabled, row => { row.totp_enabled = true; row.recovery_codes = params[0]; }), []];
    }
    if (lower === 'update users set recovery_codes = ? where id = ? and recovery_codes = ?') {
      return [this.updateRows(this.users, row => row.id === params[1] && row.recovery_codes === params[2], row => { row.recovery_codes = params[0]; }), []];
    }
    if (lower === 'update sessions set expires_at = ? where id = ? and revoked_at is null and expires_at > ?') {
      return [this.updateRows(this.sessions, row => row.id === params[1] && !row.revoked_at && new Date(row.expires_at) > new Date(params[2]), row => { row.expires_at = params[0]; }), []];
    }
    const tokenDeletion = lower.match(/^delete from (access_tokens|refresh_tokens|auth_codes) where (id|code|user_id|client_id) = \?( and expires_at > \?)?$/);
    if (tokenDeletion) {
      const tables = { access_tokens: this.accessTokens, refresh_tokens: this.refreshTokens, auth_codes: this.authCodes };
      return [this.deleteRows(tables[tokenDeletion[1]], row => row[tokenDeletion[2]] === params[0]
        && (!tokenDeletion[3] || new Date(row.expires_at) > new Date(params[1]))), []];
    }

    if (lower.startsWith('create table') || lower.startsWith('alter table')) {
      return [{ affectedRows: 0 }, []];
    }

    if (lower === 'insert into user_identities (id, user_id, provider, provider_user_id, provider_secondary_id, provider_username, display_name, avatar, email, profile) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)') {
      const [id, userId, provider, providerUserId, providerSecondaryId, providerUsername, displayName, avatar, email, profile] = params;
      if (this.userIdentities.some(row => row.provider === provider && row.provider_user_id === providerUserId)) {
        throw Object.assign(new Error('Duplicate identity'), { code: 'ER_DUP_ENTRY' });
      }
      if (providerSecondaryId && this.userIdentities.some(row => row.provider === provider && row.provider_secondary_id === providerSecondaryId)) {
        throw Object.assign(new Error('Duplicate secondary identity'), { code: 'ER_DUP_ENTRY' });
      }
      const createdAt = now();
      this.userIdentities.push({
        id,
        user_id: userId,
        provider,
        provider_user_id: providerUserId,
        provider_secondary_id: providerSecondaryId || null,
        provider_username: providerUsername,
        display_name: displayName,
        avatar,
        email,
        profile,
        created_at: createdAt,
        updated_at: createdAt
      });
      return [{ affectedRows: 1, insertId: id }, []];
    }

    if (lower === 'select * from user_identities where id = ?') {
      return [this.userIdentities.filter(identity => identity.id === params[0]).map(identity => clone(identity)), []];
    }

    if (lower === 'select * from user_identities order by user_id asc, created_at asc') {
      return [this.userIdentities.slice().sort((a, b) => a.user_id.localeCompare(b.user_id) || new Date(a.created_at) - new Date(b.created_at)).map(clone), []];
    }

    if (lower.startsWith('select * from user_identities where provider in (')) {
      return [this.userIdentities.filter(row => params.includes(row.provider)).map(clone), []];
    }

    if (lower === 'select * from user_identities where provider = ? and provider_user_id = ?') {
      return [this.userIdentities.filter(identity => identity.provider === params[0] && identity.provider_user_id === params[1]).map(identity => clone(identity)), []];
    }

    if (lower === 'select * from user_identities where provider = ? and provider_secondary_id = ?') {
      return [this.userIdentities.filter(identity => identity.provider === params[0] && identity.provider_secondary_id === params[1]).map(identity => clone(identity)), []];
    }

    if (/^select \* from user_identities where user_id in \(\?(?:, \?)*\) order by user_id asc, created_at asc$/.test(lower)) {
      const userIds = new Set(params);
      return [this.userIdentities.filter(row => userIds.has(row.user_id))
        .sort((a, b) => a.user_id.localeCompare(b.user_id) || new Date(a.created_at) - new Date(b.created_at)).map(clone), []];
    }

    if (lower === 'select * from user_identities where user_id = ? order by created_at asc'
        || lower === 'select * from user_identities where user_id = ? order by created_at asc for update') {
      return [this.userIdentities.filter(identity => identity.user_id === params[0]).sort((a, b) => new Date(a.created_at) - new Date(b.created_at)).map(identity => clone(identity)), []];
    }
    if (lower === 'update user_identities set user_id = ? where id = ?') {
      return [this.updateRows(this.userIdentities, row => row.id === params[1], row => { row.user_id = params[0]; }), []];
    }

    if (lower.startsWith('update user_identities set ') && lower.endsWith(' where id = ?')) {
      return [this.updateDynamic(this.userIdentities, normalized, params, 'id'), []];
    }

    if (lower === 'delete from user_identities where id = ?') {
      return [this.deleteRows(this.userIdentities, row => row.id === params[0]), []];
    }

    if (lower.startsWith('show columns from')) {
      return [[{ Field: params[0] }], []];
    }

    if (lower === 'select count(*) as total from users where role = ?') {
      return [[{ total: this.users.filter(user => user.role === params[0]).length }], []];
    }

    if (lower === 'select id, email from users where role = ? limit 1') {
      return [this.users.filter(user => user.role === params[0]).slice(0, 1).map(user => clone(user)), []];
    }

    if (lower === 'select id, email from users where lower(email) = ? limit 1') {
      return [this.users.filter(user => likeValue(user.email, params[0])).slice(0, 1).map(user => clone(user)), []];
    }

    if (lower === 'select id, email from users order by created_at asc, id asc limit 1') {
      return [this.users.slice().sort((a, b) => new Date(a.created_at) - new Date(b.created_at)).slice(0, 1).map(user => clone(user)), []];
    }

    if (lower === 'insert into users (id, username, email, password, name, avatar, description, email_verified, banned, credits, last_login_ip, phone_country_code, phone_number, phone_verified, phone_verified_at, role, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)') {
      const [id, username, email, password, name, avatar, description, emailVerified, banned, credits, lastLoginIp, phoneCountryCode, phoneNumber, phoneVerified, phoneVerifiedAt, role, createdAtParam, updatedAtParam] = params;
      const phoneE164 = phoneCountryCode && phoneNumber ? `+${phoneCountryCode}${phoneNumber}` : null;
      if (this.users.some(row => likeValue(row.username, username) || likeValue(row.email, email) || (phoneE164 && row.phone_e164 === phoneE164))) {
        throw Object.assign(new Error('Duplicate user'), { code: 'ER_DUP_ENTRY' });
      }
      const createdAt = createdAtParam ? new Date(createdAtParam).toISOString() : now();
      const updatedAt = updatedAtParam ? new Date(updatedAtParam).toISOString() : createdAt;
      this.users.push({
        id,
        username,
        email,
        password,
        name,
        avatar,
        description,
        email_verified: Boolean(emailVerified),
        banned: Boolean(banned),
        status: 'active',
        deleted_at: null,
        totp_secret: null,
        totp_enabled: false,
        totp_last_counter: -1,
        totp_revision: 0,
        captcha_required: false,
        recovery_codes: null,
        credits: Number(credits) || 0,
        last_login_ip: lastLoginIp,
        phone_country_code: phoneCountryCode || null,
        phone_number: phoneNumber || null,
        phone_e164: phoneCountryCode && phoneNumber ? `+${phoneCountryCode}${phoneNumber}` : null,
        phone_verified: Boolean(phoneVerified),
        phone_verified_at: phoneVerifiedAt || null,
        role,
        created_at: createdAt,
        updated_at: updatedAt
      });
      return [{ affectedRows: 1, insertId: id }, []];
    }

    if (lower === 'select * from users where id = ?') {
      return [this.users.filter(user => user.id === params[0]).map(user => clone(user)), []];
    }

    if (lower === 'select * from users where username = ? or email = ?') {
      return [this.users.filter(user => likeValue(user.username, params[0]) || likeValue(user.email, params[1])).map(user => clone(user)), []];
    }

    if (lower === 'select id, username, email from users where username in (?, ?) or email in (?, ?)') {
      return [this.users.filter(user => params.some(value => likeValue(user.username, value) || likeValue(user.email, value))).map(clone), []];
    }

    if (lower === 'select * from users where email = ?') {
      return [this.users.filter(user => user.email === params[0]).map(user => clone(user)), []];
    }

    if (lower === 'select id, username, email, name, avatar, description, email_verified, banned, credits, last_login_ip, phone_country_code, phone_number, phone_e164, phone_verified, role, status, created_at, updated_at from users') {
      const columns = normalized.slice('SELECT '.length, -' FROM users'.length).split(',').map(column => column.trim());
      return [this.users.map(user => Object.fromEntries(columns.map(column => [column, clone(user[column])]))), []];
    }

    if (/^select id, username, name, email from users where id in \(\?(?:, \?)*\)$/.test(lower)) {
      const ids = new Set(params);
      return [this.users.filter(user => ids.has(user.id)).map(user => ({
        id: user.id, username: user.username, name: user.name, email: user.email
      })), []];
    }

    if (lower === 'select * from users where phone_e164 = ?') {
      return [this.users.filter(user => user.phone_e164 === params[0]).map(user => clone(user)), []];
    }

    if (lower === 'update users set phone_country_code = ?, phone_number = ?, phone_verified = ?, phone_verified_at = ? where id = ? and phone_e164 is null') {
      const candidates = clone(this.users);
      const result = this.updateRows(candidates, row => row.id === params[4] && row.phone_e164 === null, row => {
        [row.phone_country_code, row.phone_number, row.phone_verified, row.phone_verified_at] = params;
        row.phone_verified = Boolean(row.phone_verified);
        row.phone_e164 = `+${row.phone_country_code}${row.phone_number}`;
        row.updated_at = now();
      });
      assertUserUniqueness(candidates);
      this.users.splice(0, this.users.length, ...candidates);
      return [result, []];
    }

    if (lower === 'update users set phone_verified = true, phone_verified_at = ? where id = ? and phone_e164 = ? and phone_verified = false') {
      return [this.updateRows(this.users, row => row.id === params[1] && row.phone_e164 === params[2] && !row.phone_verified, row => {
        row.phone_verified = true;
        row.phone_verified_at = params[0];
        row.updated_at = now();
      }), []];
    }

    if (lower === 'update users set password = ? where id = ?') {
      return [this.updateRows(this.users, row => row.id === params[1], row => {
        row.password = params[0];
        row.updated_at = now();
      }), []];
    }

    if (lower === 'update users set role = ? where id = ?') {
      return [this.updateRows(this.users, row => row.id === params[1], row => {
        row.role = params[0];
        row.updated_at = now();
      }), []];
    }

    // Login mail gate: bind a brand-new mailbox and mark it verified, but only while the stored
    // address is still the exact one the caller observed (pre-mutation snapshot equality).
    if (lower === 'update users set email = ?, email_verified = ? where id = ? and email = ?') {
      return [this.updateRows(this.users,
        row => row.id === params[2] && row.email === params[3],
        row => { row.email = params[0]; row.email_verified = params[1]; row.updated_at = now(); }), []];
    }

    // Login mail gate: prove an already-stored mailbox, flipping only an unverified/NULL flag for
    // the exact observed address so a concurrent change cannot be verified by a stale proof.
    if (lower === 'update users set email_verified = ? where id = ? and email = ? and (email_verified = false or email_verified is null)') {
      return [this.updateRows(this.users,
        row => row.id === params[1] && row.email === params[2] && !row.email_verified,
        row => { row.email_verified = params[0]; row.updated_at = now(); }), []];
    }

    // Account-first first-password setup (User.setInitialPassword). A conditional
    // UPDATE that only fills an unset password for the exact resolved user and
    // stored email, so a stale setup request cannot overwrite a password that an
    // administrator/profile change established in the meantime. This adapter
    // reports real affectedRows because the route turns zero rows into a
    // state-changed conflict before revoking sessions/tokens.
    if (lower.startsWith('update users set ')
      && lower.includes('and email = ?')
      && lower.includes('password is null')
      && lower.includes("password = ''")) {
      const setPart = normalized.slice(normalized.toLowerCase().indexOf(' set ') + 5, normalized.toLowerCase().lastIndexOf(' where '));
      const id = params[params.length - 2];
      const email = params[params.length - 1];
      let valueIndex = 0;
      const updates = setPart.split(',').map(part => part.trim()).filter(Boolean).map(assignment => {
        const [column, rawValue] = assignment.split('=').map(part => part.trim());
        if (rawValue === '?') return { column, value: params[valueIndex++] };
        const keyword = rawValue.toLowerCase();
        if (keyword === 'true') return { column, value: true };
        if (keyword === 'false') return { column, value: false };
        if (keyword === 'null') return { column, value: null };
        return { column, value: rawValue };
      });
      const candidates = clone(this.users);
      const result = this.updateRows(
        candidates,
        row => row.id === id && row.email === email
          && (row.password === null || row.password === undefined || row.password === ''),
        row => {
          updates.forEach(update => { row[update.column] = update.value; });
          row.updated_at = now();
        }
      );
      candidates.forEach(user => {
        user.phone_e164 = user.phone_country_code && user.phone_number
          ? `+${user.phone_country_code}${user.phone_number}`
          : null;
      });
      assertUserUniqueness(candidates);
      this.users.splice(0, this.users.length, ...candidates);
      return [result, []];
    }

    if (lower.startsWith('update users set ') && lower.endsWith(' where id = ? and phone_e164 <=> ?')) {
      const id = params[params.length - 2];
      const expectedPhone = params[params.length - 1];
      if (!this.users.some(row => row.id === id && (row.phone_e164 ?? null) === expectedPhone)) {
        return [{ affectedRows: 0 }, []];
      }
      return MemoryPool.prototype.execute.call(this, normalized.slice(0, -' AND phone_e164 <=> ?'.length), params.slice(0, -1));
    }

    if (lower.startsWith('update users set ') && lower.endsWith(' where id = ?')) {
      const candidates = clone(this.users);
      const result = this.updateDynamic(candidates, normalized, params, 'id');
      // phone_e164 在 MySQL 中是生成列，内存适配器需要同步维护。
      candidates.forEach(user => {
        user.phone_e164 = user.phone_country_code && user.phone_number
          ? `+${user.phone_country_code}${user.phone_number}`
          : null;
      });
      assertUserUniqueness(candidates);
      this.users.splice(0, this.users.length, ...candidates);
      return [result, []];
    }

    if (lower === 'delete from users where id = ?') {
      const userId = params[0];
      const result = this.deleteRows(this.users, row => row.id === userId);
      this.emailVerificationCodes = this.emailVerificationCodes.filter(row => row.user_id !== userId);
      this.authCodes = this.authCodes.filter(row => row.user_id !== userId);
      this.accessTokens = this.accessTokens.filter(row => row.user_id !== userId);
      this.refreshTokens = this.refreshTokens.filter(row => row.user_id !== userId);
      this.userIdentities = this.userIdentities.filter(row => row.user_id !== userId);
      this.userAppUsage = this.userAppUsage.filter(row => row.user_id !== userId);
      this.userAuthenticators = this.userAuthenticators.filter(row => row.user_id !== userId);
      this.sessions = this.sessions.filter(row => row.user_id !== userId);
      return [result, []];
    }

    if (lower === 'insert into email_verification_codes (id, email, user_id, purpose, code_hash, expires_at, pending_context) values (?, ?, ?, ?, ?, ?, ?)') {
      // Test-only fault injection: fail exactly one insert so a late-successor failure can be
      // reproduced deterministically and its rollback observed.
      if (injectedInsertFailure.has('email_verification_codes')) {
        injectedInsertFailure.delete('email_verification_codes');
        throw new Error('injected insert failure: email_verification_codes');
      }
      const [id, email, userId, purpose, codeHash, expiresAt, pendingContext] = params;
      this.emailVerificationCodes.push({
        id,
        email,
        user_id: userId,
        purpose,
        code_hash: codeHash,
        pending_context: pendingContext === null ? null : JSON.parse(pendingContext),
        attempts: 0,
        consumed_at: null,
        expires_at: expiresAt,
        created_at: now()
      });
      return [{ affectedRows: 1, insertId: id }, []];
    }

    if (lower === 'select * from email_verification_codes where id = ?') {
      return [this.emailVerificationCodes.filter(row => row.id === params[0]).map(row => clone(row)), []];
    }

    // Phone challenge adapter variants: the same durable table scoped by a `phone_%` purpose
    // namespace. Mirrors the real LIKE filter so a phone challenge can never match an email row.
    if (lower === 'select * from email_verification_codes where id = ? and purpose like ?') {
      const prefix = String(params[1] || '').replace(/%$/, '');
      return [this.emailVerificationCodes
        .filter(row => row.id === params[0] && String(row.purpose || '').startsWith(prefix))
        .map(row => clone(row)), []];
    }

    if (lower === 'update email_verification_codes set attempts = attempts + 1 where id = ? and purpose like ? and consumed_at is null and attempts < ? and expires_at > ?') {
      const prefix = String(params[1] || '').replace(/%$/, '');
      return [this.updateRows(this.emailVerificationCodes,
        row => row.id === params[0] && String(row.purpose || '').startsWith(prefix)
          && !row.consumed_at && row.attempts < params[2] && new Date(row.expires_at) > new Date(params[3]),
        row => { row.attempts = Number(row.attempts || 0) + 1; }), []];
    }

    if (lower === 'update email_verification_codes set consumed_at = ? where id = ? and purpose like ? and consumed_at is null and expires_at > ?') {
      if (injectedConsumeZero.delete(params[1])) return [{ affectedRows: 0 }, []];
      const prefix = String(params[2] || '').replace(/%$/, '');
      return [this.updateRows(this.emailVerificationCodes,
        row => row.id === params[1] && String(row.purpose || '').startsWith(prefix)
          && !row.consumed_at && new Date(row.expires_at) > new Date(params[3]),
        row => { row.consumed_at = params[0]; }), []];
    }

    if (lower === 'delete from email_verification_codes where purpose like ? and (expires_at < ? or consumed_at is not null)') {
      const prefix = String(params[0] || '').replace(/%$/, '');
      return [this.deleteRows(this.emailVerificationCodes,
        row => String(row.purpose || '').startsWith(prefix)
          && (new Date(row.expires_at) < new Date(params[1]) || Boolean(row.consumed_at))), []];
    }

    if (lower === 'insert into sessions (id, user_id, token, ip_address, user_agent, expires_at) values (?, ?, ?, ?, ?, ?)') {
      // Test-only fault injection: fail the final session insert so the surrounding account
      // transaction must roll back mailbox/proof mutations and emit no success cookie.
      if (injectedInsertFailure.has('sessions')) {
        injectedInsertFailure.delete('sessions');
        throw new Error('injected insert failure: sessions');
      }
      const [id, userId, token, ip, userAgent, expiresAt] = params;
      this.sessions.push({ id, user_id: userId, token, ip_address: ip, user_agent: userAgent, revoked_at: null, expires_at: new Date(expiresAt).toISOString(), created_at: now() });
      return [{ affectedRows: 1, insertId: id }, []];
    }

    if (lower === 'select * from sessions where token = ? and revoked_at is null and expires_at > ?') {
      return [this.sessions.filter(row => row.token === params[0] && !row.revoked_at && new Date(row.expires_at) > new Date()).map(clone), []];
    }

    // Sync capture reads the pre-image rows before revoking them.
    if (lower === 'select * from sessions where user_id = ? and revoked_at is null') {
      return [this.sessions.filter(row => row.user_id === params[0] && !row.revoked_at).map(clone), []];
    }
    if (lower === 'select * from sessions where user_id = ? and revoked_at is null and id <> ?') {
      return [this.sessions.filter(row => row.user_id === params[0] && !row.revoked_at && row.id !== params[1]).map(clone), []];
    }

    if (lower.startsWith('select id, user_id, token, ip_address, user_agent, created_at, expires_at from sessions where user_id = ? and revoked_at is null and expires_at > ? order by created_at desc')) {
      const rows = this.sessions
        .filter(row => row.user_id === params[0] && !row.revoked_at && new Date(row.expires_at) > new Date())
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .map(clone);
      return [rows, []];
    }

    if (lower === 'select * from sessions where id = ?' || lower === 'select * from sessions where id = ? for update') {
      return [this.sessions.filter(row => row.id === params[0]).map(clone), []];
    }
    if (lower === 'select * from sessions where id = ? and user_id = ? for update') {
      return [this.sessions.filter(row => row.id === params[0] && row.user_id === params[1]).map(clone), []];
    }

    if (lower === 'select * from users where id in (?, ?) order by id for update') {
      return [this.users.filter(row => params.includes(row.id)).sort((a, b) => a.id.localeCompare(b.id)).map(clone), []];
    }

    if (lower === 'select * from user_identities where user_id = ? order by created_at asc for update') {
      return [this.userIdentities.filter(row => row.user_id === params[0])
        .sort((a, b) => new Date(a.created_at) - new Date(b.created_at)).map(clone), []];
    }

    if (lower === 'select * from user_app_usage where user_id = ? order by last_used_at desc, client_id asc for update') {
      return [this.userAppUsage.filter(row => row.user_id === params[0])
        .sort((a, b) => new Date(b.last_used_at) - new Date(a.last_used_at)).map(clone), []];
    }

    if (lower === 'update sessions set revoked_at = ? where id = ?') {
      return [this.updateRows(this.sessions, row => row.id === params[1], row => { row.revoked_at = new Date(params[0]).toISOString(); }), []];
    }

    if (lower === 'update sessions set revoked_at = ? where user_id = ? and revoked_at is null and id <> ?') {
      return [this.updateRows(this.sessions, row => row.user_id === params[1] && !row.revoked_at && row.id !== params[2], row => { row.revoked_at = new Date(params[0]).toISOString(); }), []];
    }

    if (lower === 'update sessions set revoked_at = ? where user_id = ? and revoked_at is null') {
      return [this.updateRows(this.sessions, row => row.user_id === params[1] && !row.revoked_at, row => { row.revoked_at = new Date(params[0]).toISOString(); }), []];
    }

    if (lower === 'delete from sessions where expires_at < ?') {
      const result = this.deleteRows(this.sessions, row => new Date(row.expires_at) < new Date());
      return [result, []];
    }

    if (lower === 'select setting_value from settings where setting_key = ?') {
      return [this.settings.filter(row => row.setting_key === params[0]).map(row => ({ setting_value: row.setting_value })), []];
    }

    if (lower === 'select * from oidc_providers order by provider_key asc') {
      return [this.oidcProviders.slice().sort((a, b) => a.provider_key.localeCompare(b.provider_key)).map(clone), []];
    }

    if (lower === 'select * from oidc_providers where provider_key = ?') {
      return [this.oidcProviders.filter(row => row.provider_key === params[0]).map(clone), []];
    }

    if (lower.startsWith('insert into oidc_providers (provider_key, provider_name, provider_type, enabled, client_id, client_secret,')) {
      const [providerKey, providerName, providerType, enabled, clientId, clientSecret, issuerUrl, discoveryUrl, authorizeUrl, tokenUrl, userinfoUrl, jwksUrl, scopes, tokenAuthMethod, clockTolerance, allowedAlgorithms, pkceEnabled, validateIdToken, requireEmailVerified, userinfoEmailPath, emailVerifiedPath, userinfoIdPath, userinfoSecondaryIdPath, userinfoUsernamePath, userinfoMethod, userinfoTokenIn, frontendCallbackPath, huaweiUnionScope] = params;
      const existing = this.oidcProviders.find(row => row.provider_key === providerKey);
      const values = { provider_key: providerKey, provider_name: providerName, provider_type: providerType, enabled: Boolean(enabled), client_id: clientId, client_secret: clientSecret, issuer_url: issuerUrl, discovery_url: discoveryUrl, authorize_url: authorizeUrl, token_url: tokenUrl, userinfo_url: userinfoUrl, jwks_url: jwksUrl, scopes, token_auth_method: tokenAuthMethod, clock_tolerance: clockTolerance, allowed_algorithms: allowedAlgorithms, pkce_enabled: Boolean(pkceEnabled), validate_id_token: Boolean(validateIdToken), require_email_verified: Boolean(requireEmailVerified), userinfo_email_path: userinfoEmailPath, email_verified_path: emailVerifiedPath, userinfo_id_path: userinfoIdPath, userinfo_secondary_id_path: userinfoSecondaryIdPath, userinfo_username_path: userinfoUsernamePath, userinfo_method: userinfoMethod, userinfo_token_in: userinfoTokenIn, frontend_callback_path: frontendCallbackPath, created_at: existing?.created_at || now(), updated_at: now() };
      values.huawei_union_scope = huaweiUnionScope || '';
      if (existing) Object.assign(existing, values); else this.oidcProviders.push(values);
      return [{ affectedRows: 1, insertId: providerKey }, []];
    }

    if (lower === 'delete from oidc_providers where provider_key = ?') {
      return [this.deleteRows(this.oidcProviders, row => row.provider_key === params[0]), []];
    }

    if (lower.startsWith('insert into settings (setting_key, setting_value) values ')) {
      for (let index = 0; index < params.length; index += 2) {
        const [key, value] = params.slice(index, index + 2);
        const existing = this.settings.find(row => row.setting_key === key);
        if (existing) {
          existing.setting_value = value;
          existing.updated_at = now();
        } else {
          this.settings.push({ setting_key: key, setting_value: value, updated_at: now() });
        }
      }
      return [{ affectedRows: 1, insertId: 0 }, []];
    }

    // 合并后的两处写入点使用不同的列清单（审计写入带 source_port/platform/login_type，
    // 注销审计只写基础列），因此按实际列名映射而不是比对整条 SQL。
    const insertLoginLog = lower.match(/^insert into login_logs \(([^)]+)\) values \(([^)]+)\)$/);
    if (insertLoginLog) {
      const columns = insertLoginLog[1].split(',').map(name => name.trim());
      const row = { source_port: null, platform: null, login_type: null, created_at: now() };
      for (const [index, column] of columns.entries()) row[column] = params[index];
      row.user_agent = row.user_agent === undefined ? '' : row.user_agent;
      row.result = row.result === undefined ? 'success' : row.result;
      row.detail = row.detail === undefined ? '' : row.detail;
      this.loginLogs.push(row);
      return [{ affectedRows: 1, insertId: row.id }, []];
    }

    if (lower === 'delete from login_logs where created_at < ?') {
      return [this.deleteRows(this.loginLogs, row => new Date(row.created_at) < new Date(params[0])), []];
    }

    if (lower === 'select * from login_logs where id = ?') {
      return [this.loginLogs.filter(row => row.id === params[0]).map(clone), []];
    }

    if (lower.startsWith('select id, username, user_id, ip, source_port, platform, login_type, user_agent, result, detail, created_at from login_logs where user_id = ? and created_at > ? order by created_at desc')) {
      const since = new Date(params[1]).getTime();
      const rows = this.loginLogs
        .filter(row => row.user_id === params[0] && new Date(row.created_at).getTime() > since)
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .map(clone);
      return [rows, []];
    }

    if (lower.startsWith('select id, username, user_id, ip, source_port, platform, login_type, user_agent, result, detail, created_at from login_logs order by created_at desc limit')) {
      const limit = Math.max(1, Number(params[0]) || 50);
      const rows = this.loginLogs.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, limit).map(clone);
      return [rows, []];
    }

    if (lower === 'select * from email_verification_codes where email = ? and purpose = ? and consumed_at is null') {
      const [email, purpose] = params;
      return [this.emailVerificationCodes
        .filter(row => row.email === email && row.purpose === purpose && !row.consumed_at)
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .map(clone), []];
    }

    if (lower === 'select * from email_verification_codes where email = ? and purpose = ? and consumed_at is null and expires_at > ? order by created_at desc limit 1') {
      const [email, purpose, currentTime] = params;
      return [
        this.emailVerificationCodes
          .filter(row => row.email === email && row.purpose === purpose && !row.consumed_at && new Date(row.expires_at) > new Date(currentTime))
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
          .slice(0, 1)
          .map(row => clone(row)),
        []
      ];
    }

    if (lower === 'update email_verification_codes set attempts = attempts + 1 where id = ? and consumed_at is null and attempts < ? and expires_at > ?') {
      return [this.updateRows(this.emailVerificationCodes, row => row.id === params[0] && !row.consumed_at && row.attempts < params[1] && new Date(row.expires_at) > new Date(params[2]), row => {
        row.attempts = Number(row.attempts || 0) + 1;
      }), []];
    }

    if (lower === 'update email_verification_codes set consumed_at = ? where id = ? and consumed_at is null and expires_at > ?') {
      // Test-only fault injection: report zero affected rows for one named row so a rollback
      // path can be exercised deterministically. Module-scoped because account transactions run
      // on fresh MemoryPool instances that would not inherit a per-pool flag.
      if (injectedConsumeZero.delete(params[1])) return [{ affectedRows: 0 }, []];
      return [this.updateRows(this.emailVerificationCodes, row => row.id === params[1] && !row.consumed_at && new Date(row.expires_at) > new Date(params[2]), row => {
        row.consumed_at = params[0];
      }), []];
    }

    if (lower === 'update email_verification_codes set consumed_at = ? where email = ? and purpose = ? and consumed_at is null') {
      return [this.updateRows(this.emailVerificationCodes, row => row.email === params[1] && row.purpose === params[2] && !row.consumed_at, row => { row.consumed_at = params[0]; }), []];
    }

    // Login mail gate: replace the pending_context of one exact unconsumed row. Reports real
    // affectedRows so a zero-row write aborts the account transaction.
    if (lower === 'update email_verification_codes set pending_context = ? where id = ? and consumed_at is null') {
      return [this.updateRows(this.emailVerificationCodes,
        row => row.id === params[1] && !row.consumed_at,
        row => { row.pending_context = params[0]; }), []];
    }

    if (lower === 'delete from email_verification_codes where expires_at < ? or consumed_at is not null') {
      const currentTime = params[0];
      return [this.deleteRows(this.emailVerificationCodes, row => new Date(row.expires_at) < new Date(currentTime) || Boolean(row.consumed_at)), []];
    }
    if (lower === 'delete from email_verification_codes where user_id = ?') {
      return [this.deleteRows(this.emailVerificationCodes, row => row.user_id === params[0]), []];
    }

    if (lower === 'insert into clients (id, name, secret, redirect_uris, scopes, logo_url, is_active, require_pkce) values (?, ?, ?, ?, ?, ?, ?, ?)') {
      const [id, name, secret, redirectUris, scopes, logoUrl, isActive, requirePkce] = params;
      const createdAt = now();
      this.clients.push({
        id,
        name,
        secret,
        redirect_uris: redirectUris,
        scopes,
        logo_url: logoUrl,
        is_active: Boolean(isActive),
        require_pkce: Boolean(requirePkce),
        created_at: createdAt,
        updated_at: createdAt
      });
      return [{ affectedRows: 1, insertId: id }, []];
    }

    if (lower === 'select * from clients where id = ?') {
      return [this.clients.filter(client => client.id === params[0]).map(client => clone(client)), []];
    }

    if (lower === 'select * from clients order by created_at desc') {
      return [this.clients.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).map(client => clone(client)), []];
    }

    if (lower.startsWith('update clients set ') && lower.endsWith(' where id = ?')) {
      return [this.updateDynamic(this.clients, normalized, params, 'id'), []];
    }

    if (lower === 'delete from clients where id = ?') {
      const clientId = params[0];
      const result = this.deleteRows(this.clients, row => row.id === clientId);
      this.authCodes = this.authCodes.filter(row => row.client_id !== clientId);
      this.accessTokens = this.accessTokens.filter(row => row.client_id !== clientId);
      this.refreshTokens = this.refreshTokens.filter(row => row.client_id !== clientId);
      return [result, []];
    }

    if (lower === 'insert into access_tokens (id, token, user_id, client_id, scopes, expires_at) values (?, ?, ?, ?, ?, ?)') {
      const [id, token, userId, clientId, scopes, expiresAt] = params;
      this.accessTokens.push({
        id,
        token,
        user_id: userId,
        client_id: clientId,
        scopes,
        expires_at: expiresAt,
        created_at: now()
      });
      return [{ affectedRows: 1, insertId: id }, []];
    }

    if (lower === 'select * from access_tokens where id = ?') {
      return [this.accessTokens.filter(token => token.id === params[0]).map(token => clone(token)), []];
    }

    if (lower === 'select * from access_tokens where token = ?') {
      return [this.accessTokens.filter(token => token.token === params[0]).map(token => clone(token)), []];
    }

    if (lower === 'select * from access_tokens where user_id = ? order by created_at desc') {
      return [this.accessTokens.filter(token => token.user_id === params[0]).sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).map(token => clone(token)), []];
    }

    if (lower.startsWith('select at.*, u.name as user_name')) {
      const rows = this.accessTokens
        .slice()
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .map(token => {
          const user = this.users.find(row => row.id === token.user_id);
          const client = this.clients.find(row => row.id === token.client_id);
          return {
            ...clone(token),
            user_name: user?.name || null,
            user_email: user?.email || null,
            client_name: client?.name || null
          };
        });
      return [rows, []];
    }

    if (lower === 'delete from access_tokens where id = ?') {
      return [this.deleteRows(this.accessTokens, row => row.id === params[0]), []];
    }

    if (lower === 'delete from access_tokens where user_id = ?') {
      return [this.deleteRows(this.accessTokens, row => row.user_id === params[0]), []];
    }

    if (lower === 'insert into refresh_tokens (id, token, user_id, client_id, scopes, expires_at) values (?, ?, ?, ?, ?, ?)') {
      const [id, token, userId, clientId, scopes, expiresAt] = params;
      this.refreshTokens.push({
        id,
        token,
        user_id: userId,
        client_id: clientId,
        scopes,
        expires_at: expiresAt,
        created_at: now()
      });
      return [{ affectedRows: 1, insertId: id }, []];
    }

    if (lower === 'select * from refresh_tokens where id = ?') {
      return [this.refreshTokens.filter(token => token.id === params[0]).map(token => clone(token)), []];
    }

    if (lower === 'select * from refresh_tokens where token = ?') {
      return [this.refreshTokens.filter(token => token.token === params[0]).map(token => clone(token)), []];
    }

    if (lower === 'delete from refresh_tokens where id = ?') {
      return [this.deleteRows(this.refreshTokens, row => row.id === params[0]), []];
    }

    if (lower === 'insert into auth_codes (code, user_id, client_id, redirect_uri, scopes, code_challenge, code_challenge_method, nonce, expires_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)') {
      const [code, userId, clientId, redirectUri, scopes, codeChallenge, codeChallengeMethod, nonce, expiresAt] = params;
      this.authCodes.push({
        code,
        user_id: userId,
        client_id: clientId,
        redirect_uri: redirectUri,
        scopes,
        code_challenge: codeChallenge,
        code_challenge_method: codeChallengeMethod,
        nonce,
        expires_at: expiresAt,
        created_at: now()
      });
      return [{ affectedRows: 1, insertId: code }, []];
    }

    if (lower === 'select * from auth_codes where code = ?') {
      return [this.authCodes.filter(code => code.code === params[0]).map(code => clone(code)), []];
    }

    if (lower === 'delete from auth_codes where code = ?') {
      return [this.deleteRows(this.authCodes, row => row.code === params[0]), []];
    }

    if (lower === 'delete from access_tokens where expires_at < ?') {
      return [this.deleteRows(this.accessTokens, row => new Date(row.expires_at) < new Date(params[0])), []];
    }

    if (lower === 'delete from refresh_tokens where expires_at < ?') {
      return [this.deleteRows(this.refreshTokens, row => new Date(row.expires_at) < new Date(params[0])), []];
    }

    if (lower === 'delete from auth_codes where expires_at < ?') {
      return [this.deleteRows(this.authCodes, row => new Date(row.expires_at) < new Date(params[0])), []];
    }

    // ---- Generic sync-storage fallback (services/sync/outbox.js & entities.js) ----
    // Deliberately the LAST branch: every legacy hand-written statement above must win,
    // otherwise reminder/rate-limit/usage semantics regress.
    {
      const generic = this.executeGenericSyncSql(normalized, lower, params);
      if (generic) return generic;
    }

    throw new Error(`Memory DB does not support SQL: ${normalized}`);
  }

  /**
   * Generic sync-storage fallback. Called ONLY after every legacy hand-written branch
   * declined the statement, and additionally limited to tables/queries the sync layer
   * itself issues, so legacy reminder/rate-limit/usage semantics can never be shadowed.
   */
  executeGenericSyncSql(normalized, lower, params) {
    // Deliberately NO table-level blocklist: this method runs last, so every legacy
    // hand-written branch already had the chance to claim its statement. Narrow
    // statement shapes below keep it from interpreting unrelated SQL.
    const tables = {
      users: this.users, clients: this.clients, oidc_providers: this.oidcProviders, settings: this.settings,
      login_logs: this.loginLogs, pending_huawei_bindings: this.pendingHuaweiBindings, captcha_challenges: this.captchas,
      rate_limits: this.rateLimits, user_authenticators: this.userAuthenticators, user_identities: this.userIdentities,
      user_app_usage: this.userAppUsage, sessions: this.sessions, email_verification_codes: this.emailVerificationCodes,
      auth_codes: this.authCodes, access_tokens: this.accessTokens, refresh_tokens: this.refreshTokens,
      sync_entity_hlc: this.syncEntityHlc
    };
    const pkMap = {
      users: ['id'], clients: ['id'], oidc_providers: ['provider_key'], settings: ['setting_key'], login_logs: ['id'],
      pending_huawei_bindings: ['token'], captcha_challenges: ['id'], rate_limits: ['rate_key'],
      user_authenticators: ['id'], user_identities: ['id'], user_app_usage: ['user_id', 'client_id'], sessions: ['id'],
      email_verification_codes: ['id'], auth_codes: ['code'], access_tokens: ['id'], refresh_tokens: ['id'],
      sync_entity_hlc: ['entity_type', 'entity_key']
    };
    const parseAssignments = (setPart) => setPart.split(',').map(part => part.trim()).map(assignment => {
      const [column, ...rest] = assignment.split('=');
      const raw = rest.join('=').trim();
      return { column: column.trim(), raw };
    });
    const valueFor = (raw, index) => {
      if (raw === '?') return params[index];
      if (raw.toLowerCase() === 'null') return null;
      if (raw.toLowerCase() === 'true') return true;
      if (raw.toLowerCase() === 'false') return false;
      return raw;
    };
    const findExisting = (rows, keyColumns, keyValues) => rows.find(row => keyColumns.every(col => row[col] === keyValues[col]));
    const normalizeRow = row => {
      if ('phone_country_code' in row || 'phone_number' in row) {
        row.phone_e164 = row.phone_country_code && row.phone_number ? `+${row.phone_country_code}${row.phone_number}` : null;
      }
      return row;
    };

    const pkWhere = (pk) => pk.map(c => `${c} = ?`).join(' AND ');
    void pkWhere;

    // Generic SELECT: whole-table reads used by snapshot export (ORDER BY included).
    if (lower.startsWith('select * from ')) {
      const table = lower.slice('select * from '.length).split(' ')[0];
      const rows = tables[table];
      if (rows && /^select \* from [a-z_]+( order by [a-z_]+ asc)?$/.test(lower)) {
        const orderBy = /order by ([a-z_]+) asc$/.exec(lower)?.[1];
        const sorted = orderBy
          ? rows.slice().sort((a, b) => String(a[orderBy] ?? '').localeCompare(String(b[orderBy] ?? '')))
          : rows;
        return [sorted.map(clone), []];
      }
    }
    if (lower.startsWith('select hlc, deleted from sync_entity_hlc where entity_type = ? and entity_key = ?')) {
      return [this.syncEntityHlc.filter(row => row.entity_type === params[0] && row.entity_key === params[1])
        .map(row => ({ hlc: row.hlc, deleted: row.deleted })), []];
    }
    if (lower.startsWith('select hlc from sync_entity_hlc where entity_type = ? and entity_key = ?')) {
      return [this.syncEntityHlc.filter(row => row.entity_type === params[0] && row.entity_key === params[1])
        .map(row => ({ hlc: row.hlc })), []];
    }
    if (lower.startsWith('select * from ') && lower.includes(' where ')) {
      const table = lower.slice('select * from '.length).split(' ')[0];
      const rows = tables[table];
      // Only PK equality lookups are generic; any extra clause (LIKE/IN/OR/ORDER BY)
      // belongs to a legacy branch or is unsupported.
      if (rows && /^select \* from [a-z_]+ where [a-z_]+ = \?( and [a-z_]+ = \?)?$/.test(lower)) {
        const pk = pkMap[table];
        const rest = lower.slice(('select * from ' + table + ' where ').length);
        const pairs = rest.split(' and ').map(part => part.split(' = ')[0].trim());
        if (pairs.length === pk.length && pairs.every((col, i) => col === pk[i])) {
          return [rows.filter(row => pk.every((col, i) => row[col] === params[i])).map(clone), []];
        }
      }
    }

    // Generic INSERT ... ON DUPLICATE KEY UPDATE col = VALUES(col)
    if (lower.startsWith('insert into ') && lower.includes(' on duplicate key update ')) {
      const head = normalized.slice('insert into '.length, lower.indexOf(' on duplicate key update '));
      const table = head.split(' ')[0];
      const rows = tables[table];
      // Special-case the legacy `INSERT ... SELECT` backfill (no VALUES(...) tuple).
      if (rows && !/\bvalues\s*\(/i.test(head)) return null;
      if (rows) {
        const colMatch = head.match(/^[a-z_]+ \(([^)]+)\) values/i);
        const cols = colMatch ? colMatch[1].split(',').map(s => s.trim()) : [];
        const values = {};
        cols.forEach((col, index) => { values[col] = params[index]; });
        normalizeRow(values);
        const keyColumns = pkMap[table];
        const keyValues = {};
        keyColumns.forEach(col => { keyValues[col] = values[col]; });
        const existing = findExisting(rows, keyColumns, keyValues);
        const updatePart = normalized.slice(lower.indexOf(' on duplicate key update ') + ' on duplicate key update '.length);
        const updateAssignments = parseAssignments(updatePart);
        if (existing) {
          const merged = { ...existing };
          updateAssignments.forEach(({ column, raw }) => {
            const lowerRaw = raw.toLowerCase();
            if (raw === '?') {
              const at = updateAssignments.findIndex(a => a.column === column);
              merged[column] = params[cols.length + at];
            } else if (/^values\(/i.test(raw)) {
              const src = /^values\(([^)]+)\)$/i.exec(raw)?.[1]?.trim();
              if (src && src in values) merged[column] = values[src];
            } else if (lowerRaw === 'null') merged[column] = null;
            else if (lowerRaw === 'true') merged[column] = true;
            else if (lowerRaw === 'false') merged[column] = false;
          });
          assertSyncUniqueness(table, merged, rows, keyColumns.map(col => [col, existing[col]]));
          Object.assign(existing, merged);
          return [{ affectedRows: 1 }, []];
        }
        assertSyncUniqueness(table, values, rows);
        rows.push(values);
        return [{ affectedRows: 1, insertId: values[keyColumns[0]] }, []];
      }
    }

    // Generic INSERT IGNORE
    if (lower.startsWith('insert ignore into ')) {
      const table = lower.slice('insert ignore into '.length).split(' ')[0];
      const rows = tables[table];
      if (rows) {
        const colMatch = lower.match(/^insert ignore into [a-z_]+ \(([^)]+)\) values/i);
        const cols = colMatch ? colMatch[1].split(',').map(s => s.trim()) : [];
        const values = {};
        cols.forEach((col, index) => { values[col] = params[index]; });
        normalizeRow(values);
        const keyColumns = pkMap[table];
        const keyValues = {};
        keyColumns.forEach(col => { keyValues[col] = values[col]; });
        if (findExisting(rows, keyColumns, keyValues)) return [{ affectedRows: 0 }, []];
        rows.push(values);
        return [{ affectedRows: 1 }, []];
      }
    }

    // Generic INSERT (no ON DUPLICATE)
    if (lower.startsWith('insert into ')) {
      const table = lower.slice('insert into '.length).split(' ')[0];
      const rows = tables[table];
      if (rows) {
        const colMatch = lower.match(/^insert into [a-z_]+ \(([^)]+)\) values/i);
        const cols = colMatch ? colMatch[1].split(',').map(s => s.trim()) : [];
        const values = {};
        cols.forEach((col, index) => { values[col] = params[index]; });
        normalizeRow(values);
        const keyColumns = pkMap[table];
        const keyValues = {};
        keyColumns.forEach(col => { keyValues[col] = values[col]; });
        if (findExisting(rows, keyColumns, keyValues)) throw Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
        assertSyncUniqueness(table, values, rows);
        rows.push(values);
        return [{ affectedRows: 1, insertId: values[keyColumns[0]] }, []];
      }
    }

    // Generic DELETE by PK(s)
    const delTwo = lower.match(/^delete from ([a-z_]+) where ([a-z_]+) = \? and ([a-z_]+) = \?$/);
    if (delTwo && tables[delTwo[1]]) {
      return [this.deleteRows(tables[delTwo[1]], row => row[delTwo[2]] === params[0] && row[delTwo[3]] === params[1]), []];
    }
    const delOne = lower.match(/^delete from ([a-z_]+) where ([a-z_]+) = \?$/);
    if (delOne && tables[delOne[1]]) {
      return [this.deleteRows(tables[delOne[1]], row => row[delOne[2]] === params[0]), []];
    }

    // Generic UPDATE by PK with column = ? assignments
    const upd = lower.match(/^update ([a-z_]+) set ([\s\S]+) where ([a-z_]+) = \?$/);
    if (upd && tables[upd[1]]) {
      const rows = tables[upd[1]];
      const setPart = normalized.slice(normalized.toLowerCase().indexOf(' set ') + 5, normalized.toLowerCase().lastIndexOf(' where '));
      const assignments = parseAssignments(setPart);
      const targetValue = params[params.length - 1];
      const candidates = clone(rows);
      let valueIndex = 0;
      const result = this.updateRows(candidates, row => row[upd[3]] === targetValue, row => {
        assignments.forEach(a => {
          row[a.column] = a.raw === '?' ? params[valueIndex++] : valueFor(a.raw, 0);
        });
        normalizeRow(row);
      });
      rows.splice(0, rows.length, ...candidates);
      return [result, []];
    }

    return null;
  }

  upsertAppUsage(data, updateName = true) {
    const existing = this.userAppUsage.find(row => row.user_id === data.user_id && row.client_id === data.client_id);
    if (!existing) this.userAppUsage.push(clone(data));
    else {
      if (updateName) existing.client_name = data.client_name;
      if (new Date(data.first_used_at) < new Date(existing.first_used_at)) existing.first_used_at = clone(data.first_used_at);
      if (new Date(data.last_used_at) > new Date(existing.last_used_at)) existing.last_used_at = clone(data.last_used_at);
    }
  }

  updateRows(rows, predicate, updater) {
    let affectedRows = 0;
    rows.forEach(row => {
      if (predicate(row)) {
        updater(row);
        affectedRows += 1;
      }
    });
    return { affectedRows };
  }

  deleteRows(rows, predicate) {
    const before = rows.length;
    const kept = rows.filter(row => !predicate(row));
    rows.splice(0, rows.length, ...kept);
    return { affectedRows: before - rows.length };
  }

  updateDynamic(rows, sql, params, idColumn) {
    const setPart = sql.slice(sql.toLowerCase().indexOf(' set ') + 5, sql.toLowerCase().lastIndexOf(' where '));
    const assignments = setPart.split(',').map(part => part.trim());
    const targetId = params[params.length - 1];
    const updates = assignments.map((assignment, index) => ({
      column: assignment.split('=')[0].trim(),
      value: params[index]
    }));

    return this.updateRows(rows, row => row[idColumn] === targetId, row => {
      updates.forEach(update => {
        row[update.column] = update.value;
      });
      row.updated_at = now();
    });
  }

  async end() {}
}

function createMemoryPool() {
  return new MemoryPool();
}

// Test-only fault injection shared across the main pool and every transaction pool (which are
// constructed as fresh MemoryPool instances). `failNextConsume(id)` makes the next consume of that
// exact code row report zero affected rows, so a late-failure rollback can be reproduced.
const injectedConsumeZero = new Set();
function failNextConsume(id) { injectedConsumeZero.add(id); }
const injectedInsertFailure = new Set();
function failNextInsert(table) { injectedInsertFailure.add(table); }
let injectedCommitFailures = 0;
function failNextCommit() { injectedCommitFailures += 1; }

module.exports = {
  createMemoryPool,
  failNextConsume,
  failNextInsert,
  failNextCommit
};
