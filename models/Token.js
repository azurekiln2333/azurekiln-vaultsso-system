const crypto = require('crypto');
const { withActiveAccount } = require('../services/account-write');
const capture = require('../services/sync/capture');

class TokenModel {
  constructor(pool) {
    this.pool = pool;
  }

  hashToken(token) { return crypto.createHash('sha256').update(token).digest('hex'); }

  matchesToken(record, token) {
    if (!record || !/^[a-f0-9]{64}$/.test(record.token)) return false;
    return crypto.timingSafeEqual(Buffer.from(record.token, 'hex'), Buffer.from(this.hashToken(token), 'hex'));
  }

  async createAccessToken(data) {
    return withActiveAccount(this.pool, data.userId, async database => {
      const id = data.id || crypto.randomUUID();

      await database.execute(
        `INSERT INTO access_tokens (id, token, user_id, client_id, scopes, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, this.hashToken(data.token), data.userId, data.clientId, JSON.stringify(data.scopes), data.expiresAt]
      );

      const created = await new TokenModel(database).findAccessTokenById(id);
      if (created && capture.isCaptureActive()) {
        await capture.emitUpsert(database, 'access_tokens', created, { deferredNotify: true });
      }
      return created;
    });
  }

  async findAccessTokenById(id) {
    const [rows] = await this.pool.execute(
      'SELECT * FROM access_tokens WHERE id = ?',
      [id]
    );

    if (!rows[0]) return null;

    return {
      ...rows[0],
      scopes: JSON.parse(rows[0].scopes)
    };
  }

  async findAccessTokenByToken(token) {
    const [rows] = await this.pool.execute(
      'SELECT * FROM access_tokens WHERE token = ?',
      [this.hashToken(token)]
    );

    if (!rows[0]) return null;

    return {
      ...rows[0],
      scopes: JSON.parse(rows[0].scopes)
    };
  }

  async findAccessTokensByUser(userId) {
    const [rows] = await this.pool.execute(
      'SELECT * FROM access_tokens WHERE user_id = ? ORDER BY created_at DESC',
      [userId]
    );

    return rows.map(row => ({
      ...row,
      scopes: JSON.parse(row.scopes)
    }));
  }

  async findAllAccessTokens() {
    const [rows] = await this.pool.execute(
      `SELECT at.*, u.name as user_name, u.email as user_email, c.name as client_name
       FROM access_tokens at
       LEFT JOIN users u ON at.user_id = u.id
       LEFT JOIN clients c ON at.client_id = c.id
       ORDER BY at.created_at DESC`
    );

    return rows.map(row => ({
      ...row,
      scopes: JSON.parse(row.scopes)
    }));
  }

  async deleteAccessToken(id) {
    const [result] = await this.pool.execute('DELETE FROM access_tokens WHERE id = ?', [id]);
    if (result && Number(result.affectedRows) > 0 && capture.isCaptureActive()) {
      await capture.emitDelete(this.pool, 'access_tokens', id);
    }
    return true;
  }

  async deleteAccessTokensByUser(userId) {
    await this.pool.execute('DELETE FROM access_tokens WHERE user_id = ?', [userId]);
    if (capture.isCaptureActive()) await capture.emitDeleteWhere(this.pool, 'access_tokens', { column: 'user_id', value: userId });
    return true;
  }

  async createRefreshToken(data) {
    return withActiveAccount(this.pool, data.userId, async database => {
      const id = data.id || crypto.randomUUID();

      await database.execute(
        `INSERT INTO refresh_tokens (id, token, user_id, client_id, scopes, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, this.hashToken(data.token), data.userId, data.clientId, JSON.stringify(data.scopes || []), data.expiresAt]
      );

      const created = await new TokenModel(database).findRefreshTokenById(id);
      if (created && capture.isCaptureActive()) {
        await capture.emitUpsert(database, 'refresh_tokens', created, { deferredNotify: true });
      }
      return created;
    });
  }

  async findRefreshTokenById(id) {
    const [rows] = await this.pool.execute(
      'SELECT * FROM refresh_tokens WHERE id = ?',
      [id]
    );

    if (!rows[0]) return null;

    return {
      ...rows[0],
      scopes: rows[0].scopes ? JSON.parse(rows[0].scopes) : []
    };
  }

  async findRefreshTokenByToken(token) {
    const [rows] = await this.pool.execute(
      'SELECT * FROM refresh_tokens WHERE token = ?',
      [this.hashToken(token)]
    );

    if (!rows[0]) return null;

    return {
      ...rows[0],
      scopes: rows[0].scopes ? JSON.parse(rows[0].scopes) : []
    };
  }

  async deleteRefreshToken(id) {
    const [result] = await this.pool.execute('DELETE FROM refresh_tokens WHERE id = ?', [id]);
    if (result && Number(result.affectedRows) > 0 && capture.isCaptureActive()) {
      await capture.emitDelete(this.pool, 'refresh_tokens', id);
    }
    return true;
  }

  async consumeRefreshToken(id) {
    const [result] = await this.pool.execute('DELETE FROM refresh_tokens WHERE id = ? AND expires_at > ?', [id, new Date()]);
    if (result.affectedRows === 1 && capture.isCaptureActive()) {
      await capture.emitDelete(this.pool, 'refresh_tokens', id);
    }
    return result.affectedRows === 1;
  }

  async createAuthCode(data) {
    return withActiveAccount(this.pool, data.userId, async database => {
      const code = data.code || crypto.randomUUID();

      await database.execute(
        `INSERT INTO auth_codes (code, user_id, client_id, redirect_uri, scopes, code_challenge, code_challenge_method, nonce, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          code,
          data.userId,
          data.clientId,
          data.redirectUri,
          JSON.stringify(data.scopes),
          data.codeChallenge || null,
          data.codeChallengeMethod || null,
          data.nonce || null,
          data.expiresAt
        ]
      );

      const created = await new TokenModel(database).findAuthCode(code);
      if (created && capture.isCaptureActive()) {
        await capture.emitUpsert(database, 'auth_codes', created, { deferredNotify: true });
      }
      return created;
    });
  }

  async findAuthCode(code) {
    const [rows] = await this.pool.execute(
      'SELECT * FROM auth_codes WHERE code = ?',
      [code]
    );

    if (!rows[0]) return null;

    return {
      ...rows[0],
      scopes: JSON.parse(rows[0].scopes)
    };
  }

  async deleteAuthCode(code) {
    const [result] = await this.pool.execute('DELETE FROM auth_codes WHERE code = ?', [code]);
    if (result && Number(result.affectedRows) > 0 && capture.isCaptureActive()) {
      await capture.emitDelete(this.pool, 'auth_codes', code);
    }
    return true;
  }

  async consumeAuthCode(code) {
    const [result] = await this.pool.execute('DELETE FROM auth_codes WHERE code = ? AND expires_at > ?', [code, new Date()]);
    if (result.affectedRows === 1 && capture.isCaptureActive()) {
      await capture.emitDelete(this.pool, 'auth_codes', code);
    }
    return result.affectedRows === 1;
  }

  async revokeByUser(userId) {
    for (const table of ['access_tokens', 'refresh_tokens', 'auth_codes']) {
      await this.pool.execute(`DELETE FROM ${table} WHERE user_id = ?`, [userId]);
      if (capture.isCaptureActive()) {
        await capture.emitDeleteWhere(this.pool, table, { column: 'user_id', value: userId });
      }
    }
  }

  async revokeByClient(clientId, { preserveAuthCodes = false } = {}) {
    const tables = preserveAuthCodes ? ['access_tokens', 'refresh_tokens'] : ['access_tokens', 'refresh_tokens', 'auth_codes'];
    for (const table of tables) {
      await this.pool.execute(`DELETE FROM ${table} WHERE client_id = ?`, [clientId]);
      if (capture.isCaptureActive()) {
        await capture.emitDeleteWhere(this.pool, table, { column: 'client_id', value: clientId });
      }
    }
  }

  async cleanExpiredTokens() {
    const now = new Date();

    const [accessResult] = await this.pool.execute(
      'DELETE FROM access_tokens WHERE expires_at < ?',
      [now]
    );

    const [refreshResult] = await this.pool.execute(
      'DELETE FROM refresh_tokens WHERE expires_at < ?',
      [now]
    );

    const [authCodeResult] = await this.pool.execute(
      'DELETE FROM auth_codes WHERE expires_at < ?',
      [now]
    );

    console.log(`🧹 Cleaned expired tokens: ${accessResult.affectedRows} access, ${refreshResult.affectedRows} refresh, ${authCodeResult.affectedRows} auth codes`);

    return {
      accessTokens: accessResult.affectedRows,
      refreshTokens: refreshResult.affectedRows,
      authCodes: authCodeResult.affectedRows
    };
  }
}

module.exports = TokenModel;
