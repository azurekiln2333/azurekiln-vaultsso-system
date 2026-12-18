const crypto = require('crypto');
const { withActiveAccount } = require('../services/account-write');
const capture = require('../services/sync/capture');

class SessionModel {
  constructor(pool) {
    this.pool = pool;
  }

  async create({ userId, token, ip = '', userAgent = '', expiresAt }) {
    return withActiveAccount(this.pool, userId, async database => {
      const id = crypto.randomUUID();
      await database.execute(
        `INSERT INTO sessions (id, user_id, token, ip_address, user_agent, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, userId, token, String(ip || '').slice(0, 45), String(userAgent || '').slice(0, 255), new Date(expiresAt)]
      );
      const created = await new SessionModel(database).findById(id);
      if (created && capture.isCaptureActive()) {
        await capture.emitUpsert(database, 'sessions', created, { deferredNotify: true });
      }
      return created;
    });
  }

  async findById(id) {
    const [rows] = await this.pool.execute('SELECT * FROM sessions WHERE id = ?', [id]);
    return rows[0] || null;
  }

  async findActiveTokenByToken(token) {
    const [rows] = await this.pool.execute(
      'SELECT * FROM sessions WHERE token = ? AND revoked_at IS NULL AND expires_at > ?',
      [token, new Date()]
    );
    return rows[0] || null;
  }

  async findActiveByUserId(userId) {
    const [rows] = await this.pool.execute(
      `SELECT id, user_id, token, ip_address, user_agent, created_at, expires_at FROM sessions
       WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
       ORDER BY created_at DESC`,
      [userId, new Date()]
    );
    return rows;
  }

  async revoke(id) {
    await this.pool.execute('UPDATE sessions SET revoked_at = ? WHERE id = ?', [new Date(), id]);
    if (capture.isCaptureActive()) {
      const row = await this.findById(id);
      if (row) await capture.emitUpsert(this.pool, 'sessions', row);
    }
  }

  async extend(id, expiresAt) {
    const [result] = await this.pool.execute(
      'UPDATE sessions SET expires_at = ? WHERE id = ? AND revoked_at IS NULL AND expires_at > ?',
      [new Date(expiresAt), id, new Date()]
    );
    if (result.affectedRows === 1 && capture.isCaptureActive()) {
      const row = await this.findById(id);
      if (row) await capture.emitUpsert(this.pool, 'sessions', row);
    }
    return result.affectedRows === 1;
  }

  async revokeAllForUser(userId, exceptSessionId = null) {
    const active = capture.isCaptureActive();
    let rows = [];
    if (active) {
      const [found] = exceptSessionId
        ? await this.pool.execute('SELECT * FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND id <> ?', [userId, exceptSessionId])
        : await this.pool.execute('SELECT * FROM sessions WHERE user_id = ? AND revoked_at IS NULL', [userId]);
      rows = found;
    }
    const revokedAt = new Date();
    if (exceptSessionId) {
      await this.pool.execute(
        'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND id <> ?',
        [revokedAt, userId, exceptSessionId]
      );
    } else {
      await this.pool.execute(
        'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL',
        [revokedAt, userId]
      );
    }
    if (active && rows.length) {
      for (const row of rows) {
        await capture.emitUpsert(this.pool, 'sessions', { ...row, revoked_at: revokedAt });
      }
    }
  }

  async deleteExpired() {
    await this.pool.execute('DELETE FROM sessions WHERE expires_at < ?', [new Date()]);
  }
}

module.exports = SessionModel;
