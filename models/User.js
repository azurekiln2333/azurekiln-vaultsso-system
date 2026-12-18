const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { normalizePhone, normalizeParts, toE164, DEFAULT_COUNTRY_CODE } = require('../services/phone');
const capture = require('../services/sync/capture');

const USER_ROLE_ADMIN = 'admin';
const USER_ROLE_USER = 'user';

// 只有管理员显式提交的 true 才代表“已验证”；其余真值（字符串、1 等）一律不视为验证。
function normalizeAdminPhoneVerified(value) {
  return value === true;
}

function normalizeVerificationTimestamp(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : value;
}

// 手机号只有经过归一化才允许落库，否则 phone_e164 唯一键形同虚设。
// 返回 undefined 表示本次不修改手机号，返回 null 表示解绑。
function resolvePhone(userData) {
  const hasInput = userData.phone !== undefined
    || userData.phoneCountryCode !== undefined
    || userData.phoneNumber !== undefined;
  if (!hasInput) return undefined;

  const countryCode = String(userData.phoneCountryCode ?? '').trim();
  const input = String(userData.phone ?? userData.phoneNumber ?? '').trim();
  if (!input) return null;

  const fullNumber = userData.phone !== undefined || /^\+|^00/.test(input);
  const normalized = fullNumber
    ? normalizePhone(input, countryCode || DEFAULT_COUNTRY_CODE)
    : normalizeParts(countryCode || DEFAULT_COUNTRY_CODE, input);
  if (!normalized) throw new Error('Invalid phone number');
  return normalized;
}

class UserModel {
  constructor(pool) {
    this.pool = pool;
  }

  normalizeRole(role) {
    return String(role || '').trim().toLowerCase() === USER_ROLE_ADMIN
      ? USER_ROLE_ADMIN
      : USER_ROLE_USER;
  }

  async pickDefaultRole(requestedRole) {
    return this.normalizeRole(requestedRole);
  }

  async create(userData) {
    const id = crypto.randomUUID();
    // Empty password means "not set yet". Normally the owner verifies the linked email and sets
    // one before signing in. An admin import may instead store an unbound @users.invalid
    // placeholder email (see the user-import route), and such an account has no usable mailbox,
    // so it can only be reset by an administrator.
    const hashedPassword = userData.password ? await bcrypt.hash(userData.password, 12) : '';
    const role = await this.pickDefaultRole(userData.role);

    const createdAt = userData.createdAt && !Number.isNaN(new Date(userData.createdAt).getTime())
      ? new Date(userData.createdAt)
      : new Date();
    const updatedAt = userData.updatedAt && !Number.isNaN(new Date(userData.updatedAt).getTime())
      ? new Date(userData.updatedAt)
      : createdAt;

    const phone = resolvePhone(userData) || null;
    const phoneVerified = Boolean(userData.phoneVerified) && Boolean(phone);

    await this.pool.execute(
      `INSERT INTO users (id, username, email, password, name, avatar, description, email_verified, banned, credits, last_login_ip, phone_country_code, phone_number, phone_verified, phone_verified_at, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        userData.username,
        userData.email,
        hashedPassword,
        userData.name || null,
        userData.avatar || null,
        userData.description || null,
        userData.emailVerified || false,
        userData.banned || false,
        Number.isFinite(Number(userData.credits)) ? Number(userData.credits) : 0,
        userData.lastLoginIp || null,
        phone ? phone.countryCode : null,
        phone ? phone.nationalNumber : null,
        phoneVerified,
        phoneVerified ? (userData.phoneVerifiedAt || new Date()) : null,
        role,
        createdAt,
        updatedAt
      ]
    );

    const created = await this.findById(id);
    if (created && capture.isCaptureActive()) await capture.emitUpsert(this.pool, 'users', created);
    return created;
  }

  async findById(id) {
    const [rows] = await this.pool.execute(
      'SELECT * FROM users WHERE id = ?',
      [id]
    );
    return rows[0] || null;
  }

  async findByUsername(username) {
    const [rows] = await this.pool.execute(
      'SELECT * FROM users WHERE username = ? OR email = ?',
      [username, username]
    );
    return rows.length === 1 ? rows[0] : null;
  }

  async findPotentialConflicts(username, email) {
    const [rows] = await this.pool.execute(
      'SELECT id, username, email FROM users WHERE username IN (?, ?) OR email IN (?, ?)',
      [username, email, username, email]
    );
    return rows;
  }

  async findByEmail(email) {
    const [rows] = await this.pool.execute(
      'SELECT * FROM users WHERE email = ?',
      [email]
    );
    return rows[0] || null;
  }

  async findAll() {
    const [rows] = await this.pool.execute(
      'SELECT id, username, email, name, avatar, description, email_verified, banned, credits, last_login_ip, phone_country_code, phone_number, phone_e164, phone_verified, role, status, created_at, updated_at FROM users'
    );
    return rows;
  }

  // Account-binding lists need only the safe user summary, not credentials or per-row lookups.
  async findSummariesByIds(ids) {
    const uniqueIds = [...new Set(ids)];
    const rows = [];
    const batchSize = 500;
    for (let offset = 0; offset < uniqueIds.length; offset += batchSize) {
      const batch = uniqueIds.slice(offset, offset + batchSize);
      const [batchRows] = await this.pool.execute(
        `SELECT id, username, name, email FROM users WHERE id IN (${batch.map(() => '?').join(', ')})`,
        batch
      );
      rows.push(...batchRows);
    }
    return rows;
  }

  // 唯一键建立在 E.164 上，因此查找前必须先归一化。
  async findByPhone(phone) {
    const normalized = normalizePhone(phone);
    if (!normalized) return null;
    const [rows] = await this.pool.execute(
      'SELECT * FROM users WHERE phone_e164 = ?',
      [normalized.e164]
    );
    return rows[0] || null;
  }

  async update(id, userData) {
    const fields = [];
    const values = [];
    
    if (userData.name !== undefined) {
      fields.push('name = ?');
      values.push(userData.name);
    }
    if (userData.username !== undefined) {
      fields.push('username = ?');
      values.push(userData.username);
    }
    if (userData.email !== undefined) {
      fields.push('email = ?');
      values.push(userData.email);
    }
    if (userData.avatar !== undefined) {
      fields.push('avatar = ?');
      values.push(userData.avatar);
    }
    if (userData.emailVerified !== undefined) {
      fields.push('email_verified = ?');
      values.push(userData.emailVerified);
    }
    if (userData.banned !== undefined) {
      fields.push('banned = ?');
      values.push(userData.banned);
    }
    if (userData.description !== undefined) {
      fields.push('description = ?');
      values.push(userData.description);
    }
    if (userData.credits !== undefined) {
      fields.push('credits = ?');
      values.push(userData.credits);
    }
    if (userData.lastLoginIp !== undefined) {
      fields.push('last_login_ip = ?');
      values.push(userData.lastLoginIp);
    }
    if (userData.totpSecret !== undefined) {
      fields.push('totp_secret = ?');
      values.push(userData.totpSecret);
    }
    if (userData.totpEnabled !== undefined) {
      fields.push('totp_enabled = ?');
      values.push(userData.totpEnabled);
    }
    if (userData.totpRevision !== undefined) {
      fields.push('totp_revision = ?');
      values.push(userData.totpRevision);
    }
    if (userData.recoveryCodes !== undefined) {
      fields.push('recovery_codes = ?');
      values.push(userData.recoveryCodes);
    }
    if (userData.captchaRequired !== undefined) {
      fields.push('captcha_required = ?');
      values.push(userData.captchaRequired);
    }
    if (userData.role !== undefined) {
      fields.push('role = ?');
      values.push(this.normalizeRole(userData.role));
    }

    const phone = resolvePhone(userData);
    if (phone !== undefined) {
      const current = await this.findById(id);
      const currentE164 = current ? (current.phone_e164 || toE164(current.phone_country_code, current.phone_number)) : '';
      // 未提交 phoneVerified 时只能继承“同一个号码”的验证状态，换号/解绑一律失效。
      const unchanged = Boolean(phone && currentE164 && phone.e164 === currentE164);
      const verified = Boolean(phone && (userData.phoneVerified !== undefined
        ? normalizeAdminPhoneVerified(userData.phoneVerified)
        : unchanged && current.phone_verified));
      const verifiedAt = verified
        ? (normalizeVerificationTimestamp(userData.phoneVerifiedAt) || (unchanged && current.phone_verified_at) || new Date())
        : null;
      fields.push('phone_country_code = ?', 'phone_number = ?', 'phone_verified = ?', 'phone_verified_at = ?');
      // 换号或解绑都会让此前的验证状态失效，必须一并重置。
      values.push(
        phone ? phone.countryCode : null,
        phone ? phone.nationalNumber : null,
        verified,
        verifiedAt
      );
    } else if (userData.phoneVerified !== undefined) {
      // 未提交手机号时只改验证标记：必须已有落库号码，且未变更的已验证号码保留原时间戳。
      const current = await this.findById(id);
      const storedE164 = current ? (current.phone_e164 || toE164(current.phone_country_code, current.phone_number)) : '';
      const verified = Boolean(normalizeAdminPhoneVerified(userData.phoneVerified) && storedE164);
      const verifiedAt = verified
        ? (normalizeVerificationTimestamp(userData.phoneVerifiedAt)
          || (current.phone_verified && storedE164 && current.phone_verified_at)
          || new Date())
        : null;
      fields.push('phone_verified = ?');
      values.push(verified);
      fields.push('phone_verified_at = ?');
      values.push(verifiedAt);
    }

    if (fields.length === 0) return this.findById(id);
    
    values.push(id);
    // Bind a verification-only admin edit to the phone observed by the route.
    // A concurrent number change must not inherit the old number's verification.
    const guardPhone = userData.expectedPhoneE164 !== undefined;
    if (guardPhone) values.push(userData.expectedPhoneE164);
    const [result] = await this.pool.execute(
      `UPDATE users SET ${fields.join(', ')} WHERE id = ? AND status <> 'deleted'${guardPhone ? ' AND phone_e164 <=> ?' : ''}`,
      values
    );
    if (guardPhone && result.affectedRows !== 1) {
      throw Object.assign(new Error('Phone changed before verification was saved'), { code: 'PHONE_VERIFICATION_STALE' });
    }
    
    const updated = await this.findById(id);
    if (phone !== undefined && (
      !updated
      || (updated.phone_country_code || '') !== (phone?.countryCode || '')
      || (updated.phone_number || '') !== (phone?.nationalNumber || '')
      || (updated.phone_e164 || '') !== (phone?.e164 || '')
    )) {
      throw Object.assign(new Error('Phone update did not persist'), { code: 'PHONE_UPDATE_NOT_PERSISTED' });
    }
    if (updated && capture.isCaptureActive()) await capture.emitUpsert(this.pool, 'users', updated);
    return updated;
  }

  async updatePassword(id, newPassword) {
    const hashedPassword = await bcrypt.hash(newPassword, 12);
    await this.pool.execute(
      "UPDATE users SET password = ? WHERE id = ? AND status <> 'deleted'",
      [hashedPassword, id]
    );
    if (capture.isCaptureActive()) {
      const row = await this.findById(id);
      if (row) await capture.emitUpsert(this.pool, 'users', row);
    }
    return true;
  }

  // First-password setup only. The predicate binds the account id, the stored email
  // that was actually verified for the code, and an empty password, so a concurrent
  // administrator/profile/reset write cannot be overwritten by a stale setup request.
  // Returns the real affected-row result; callers must treat false as a state change.
  async setInitialPassword(id, verifiedEmail, newPassword) {
    const hashedPassword = await bcrypt.hash(newPassword, 12);
    const [result] = await this.pool.execute(
      `UPDATE users SET password = ?, email_verified = ?
       WHERE id = ? AND status <> 'deleted' AND email = ? AND (password IS NULL OR password = '')`,
      [hashedPassword, true, id, verifiedEmail]
    );
    if (result.affectedRows === 1 && capture.isCaptureActive()) {
      const row = await this.findById(id);
      if (row) await capture.emitUpsert(this.pool, 'users', row);
    }
    return result.affectedRows === 1;
  }

  // Login mail gate: bind a brand-new mailbox and mark it verified, but only while the stored
  // address is still the one the caller observed. Callers hold the account lock.
  async bindEmailIfUnchanged(id, expectedEmail, newEmail) {
    const [result] = await this.pool.execute(
      `UPDATE users SET email = ?, email_verified = ?
       WHERE id = ? AND status <> 'deleted' AND email = ?`,
      [newEmail, true, id, expectedEmail]
    );
    if (result.affectedRows === 1 && capture.isCaptureActive()) {
      const row = await this.findById(id);
      if (row) await capture.emitUpsert(this.pool, 'users', row);
    }
    return result.affectedRows === 1;
  }

  // Login mail gate: prove the already-stored mailbox. Only flips an unverified/NULL flag for the
  // exact observed address, so a concurrent change cannot be marked verified by a stale proof.
  async markEmailVerifiedIfUnchanged(id, expectedEmail) {
    const [result] = await this.pool.execute(
      `UPDATE users SET email_verified = ?
       WHERE id = ? AND status <> 'deleted' AND email = ? AND (email_verified = FALSE OR email_verified IS NULL)`,
      [true, id, expectedEmail]
    );
    if (result.affectedRows === 1 && capture.isCaptureActive()) {
      const row = await this.findById(id);
      if (row) await capture.emitUpsert(this.pool, 'users', row);
    }
    return result.affectedRows === 1;
  }

  async bindPhoneIfEmpty(id, phone, verified) {
    const normalized = normalizeParts(phone.countryCode, phone.nationalNumber);
    if (!normalized) throw new Error('Invalid phone number');
    const [result] = await this.pool.execute(
      `UPDATE users SET phone_country_code = ?, phone_number = ?, phone_verified = ?, phone_verified_at = ?
       WHERE id = ? AND status <> 'deleted' AND phone_e164 IS NULL`,
      [normalized.countryCode, normalized.nationalNumber, Boolean(verified), verified ? new Date() : null, id]
    );
    if (result.affectedRows === 1 && capture.isCaptureActive()) {
      const row = await this.findById(id);
      if (row) await capture.emitUpsert(this.pool, 'users', row);
    }
    return result.affectedRows === 1;
  }

  async verifyPhoneIfUnchanged(id, phoneE164) {
    const [result] = await this.pool.execute(
      "UPDATE users SET phone_verified = TRUE, phone_verified_at = ? WHERE id = ? AND status <> 'deleted' AND phone_e164 = ? AND phone_verified = FALSE",
      [new Date(), id, phoneE164]
    );
    if (result.affectedRows === 1 && capture.isCaptureActive()) {
      const row = await this.findById(id);
      if (row) await capture.emitUpsert(this.pool, 'users', row);
    }
    return result.affectedRows === 1;
  }

  async verifyPassword(user, password) {
    return bcrypt.compare(password, user.password);
  }

  async consumeTotpCounter(id, counter) {
    const [result] = await this.pool.execute(
      "UPDATE users SET totp_last_counter = ? WHERE id = ? AND status <> 'deleted' AND totp_last_counter < ?",
      [counter, id, counter]
    );
    if (result.affectedRows === 1 && capture.isCaptureActive()) {
      const row = await this.findById(id);
      if (row) await capture.emitUpsert(this.pool, 'users', row);
    }
    return result.affectedRows === 1;
  }

  async stageTotpSecret(id, secret) {
    const [result] = await this.pool.execute(
      "UPDATE users SET totp_secret = ?, totp_last_counter = -1 WHERE id = ? AND status <> 'deleted' AND totp_enabled = FALSE", [secret, id]
    );
    if (result.affectedRows === 1 && capture.isCaptureActive()) {
      const row = await this.findById(id);
      if (row) await capture.emitUpsert(this.pool, 'users', row);
    }
    return result.affectedRows === 1;
  }

  async enableTotp(id, secret, recoveryCodes) {
    const [result] = await this.pool.execute(
      "UPDATE users SET totp_enabled = TRUE, recovery_codes = ? WHERE id = ? AND status <> 'deleted' AND totp_secret = ? AND totp_enabled = FALSE",
      [recoveryCodes, id, secret]
    );
    if (result.affectedRows === 1 && capture.isCaptureActive()) {
      const row = await this.findById(id);
      if (row) await capture.emitUpsert(this.pool, 'users', row);
    }
    return result.affectedRows === 1;
  }

  async consumeRecoveryCode(id, previous, next) {
    const [result] = await this.pool.execute(
      "UPDATE users SET recovery_codes = ? WHERE id = ? AND status <> 'deleted' AND recovery_codes = ?",
      [next, id, previous]
    );
    if (result.affectedRows === 1 && capture.isCaptureActive()) {
      const row = await this.findById(id);
      if (row) await capture.emitUpsert(this.pool, 'users', row);
    }
    return result.affectedRows === 1;
  }

  async delete(id) {
    const [result] = await this.pool.execute("DELETE FROM users WHERE id = ? AND status <> 'deleted'", [id]);
    if (result && Number(result.affectedRows) > 0 && capture.isCaptureActive()) {
      await capture.emitDelete(this.pool, 'users', id);
    }
    return true;
  }
}

module.exports = UserModel;
