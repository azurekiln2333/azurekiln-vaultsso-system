const crypto = require('crypto');
const { withActiveAccount } = require('../services/account-write');
const capture = require('../services/sync/capture');

class EmailVerificationCodeModel {
  constructor(pool) {
    this.pool = pool;
  }

  async create(codeData) {
    return withActiveAccount(this.pool, codeData.userId, async database => {
      const id = crypto.randomUUID();
      await database.execute(
        `INSERT INTO email_verification_codes (id, email, user_id, purpose, code_hash, expires_at, pending_context)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, codeData.email, codeData.userId || null, codeData.purpose, codeData.codeHash, codeData.expiresAt,
          codeData.pendingContext == null ? null : JSON.stringify(codeData.pendingContext)]
      );
      const created = await new EmailVerificationCodeModel(database).findById(id);
      if (created && capture.isCaptureActive()) {
        await capture.emitUpsert(database, 'email_verification_codes', created, { deferredNotify: true });
      }
      return created;
    });
  }

  async findById(id) {
    const [rows] = await this.pool.execute(
      'SELECT * FROM email_verification_codes WHERE id = ?',
      [id]
    );
    return rows[0] || null;
  }

  async findLatestActive(email, purpose, now = new Date()) {
    const [rows] = await this.pool.execute(
      `SELECT * FROM email_verification_codes
       WHERE email = ? AND purpose = ? AND consumed_at IS NULL AND expires_at > ?
       ORDER BY created_at DESC
       LIMIT 1`,
      [email, purpose, now]
    );
    return rows[0] || null;
  }

  async incrementAttempts(id, maxAttempts) {
    const [result] = await this.pool.execute(
      'UPDATE email_verification_codes SET attempts = attempts + 1 WHERE id = ? AND consumed_at IS NULL AND attempts < ? AND expires_at > ?',
      [id, maxAttempts, new Date()]
    );
    if (result.affectedRows === 1 && capture.isCaptureActive()) {
      const row = await this.findById(id);
      if (row) await capture.emitUpsert(this.pool, 'email_verification_codes', row);
    }
    return result.affectedRows === 1;
  }

  async consume(id) {
    const [result] = await this.pool.execute(
      'UPDATE email_verification_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL AND expires_at > ?',
      [new Date(), id, new Date()]
    );
    if (result.affectedRows === 1 && capture.isCaptureActive()) {
      const row = await this.findById(id);
      if (row) await capture.emitUpsert(this.pool, 'email_verification_codes', row);
    }
    return result.affectedRows === 1;
  }

  async invalidate(email, purpose) {
    const active = capture.isCaptureActive();
    let rows = [];
    if (active) {
      [rows] = await this.pool.execute(
        'SELECT * FROM email_verification_codes WHERE email = ? AND purpose = ? AND consumed_at IS NULL',
        [email, purpose]
      );
    }
    const consumedAt = new Date();
    await this.pool.execute(
      'UPDATE email_verification_codes SET consumed_at = ? WHERE email = ? AND purpose = ? AND consumed_at IS NULL',
      [consumedAt, email, purpose]
    );
    if (active && rows.length) {
      for (const row of rows) {
        await capture.emitUpsert(this.pool, 'email_verification_codes', { ...row, consumed_at: consumedAt });
      }
    }
  }

  // Login mail gate: replace the stored pending_context of one exact unconsumed row. Callers hold
  // the account lock and compare the persisted mail version in application code before calling.
  async updatePendingContext(id, nextContext) {
    const [result] = await this.pool.execute(
      'UPDATE email_verification_codes SET pending_context = ? WHERE id = ? AND consumed_at IS NULL',
      [nextContext == null ? null : JSON.stringify(nextContext), id]
    );
    if (result.affectedRows === 1 && capture.isCaptureActive()) {
      const row = await this.findById(id);
      if (row) await capture.emitUpsert(this.pool, 'email_verification_codes', row);
    }
    return result.affectedRows === 1;
  }

  async deleteExpired(now = new Date()) {
    await this.pool.execute(
      'DELETE FROM email_verification_codes WHERE expires_at < ? OR consumed_at IS NOT NULL',
      [now]
    );
  }
}

module.exports = EmailVerificationCodeModel;
