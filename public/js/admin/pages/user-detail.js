// User detail: identity summary, third-party bindings and the profile / permission editor.
import { html, ref, reactive, computed, watch, onMounted, nextTick, request, dateText, icon, badge, StatusBar, useStatus } from '../core.js';

function buildAvatarDataUri(name) {
  const letter = (name || 'U').trim().charAt(0).toUpperCase() || 'U';
  const safe = letter.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char]));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80"><rect width="80" height="80" rx="16" fill="#0052cc"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-size="32" font-family="Segoe UI, Arial, sans-serif" font-weight="700">${safe}</text></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}
function phoneDigits(value) { return String(value ?? '').replace(/\D/g, ''); }

export default {
  props: { route: Object, router: Object, title: String },
  setup(props) {
    const { state: status, set: setStatus } = useStatus();
    const user = ref(null);
    const saving = ref(false);
    const avatarFailed = ref(false);
    const form = reactive({
      name: '', email: '', avatar: '', description: '', credits: '0', role: 'user',
      emailVerified: false, phoneVerified: false, banned: false, phoneCountry: '+86', phone: ''
    });
    const phoneStatus = ref('');
    let loadedPhoneKey = '';
    let loadedPhoneVerified = false;
    const userId = computed(() => props.route.params.id || '');

    const phoneKey = computed(() => {
      const number = phoneDigits(form.phone);
      return number ? `${phoneDigits(form.phoneCountry)}:${number}` : '';
    });
    const phoneHint = ref('');

    function syncPhoneVerified(resetToSaved = false) {
      const key = phoneKey.value;
      if (!key) {
        form.phoneVerified = false;
        phoneHint.value = '未绑定手机号时不可标记验证。';
      } else if (resetToSaved) {
        form.phoneVerified = Boolean(loadedPhoneVerified && key === loadedPhoneKey);
        phoneHint.value = '';
      } else if (key !== loadedPhoneKey) {
        form.phoneVerified = false;
        phoneHint.value = '号码已变更，原验证状态已清除，勾选可验证新号码。';
      } else {
        phoneHint.value = '';
      }
    }

    function applyUser(next) {
      user.value = next;
      avatarFailed.value = false;
      form.name = next.name || '';
      form.email = next.email || '';
      form.phoneCountry = `+${next.phoneCountryCode || '86'}`;
      form.phone = next.phoneNationalNumber || '';
      form.avatar = next.avatar || '';
      form.description = next.description || '';
      form.credits = String(next.credits ?? 0);
      form.role = next.role === 'admin' ? 'admin' : 'user';
      form.emailVerified = Boolean(next.emailVerified);
      form.banned = Boolean(next.banned);
      phoneStatus.value = !next.phoneE164 ? '未绑定手机号' : next.phoneVerified ? '已验证' : '未验证';
      loadedPhoneKey = phoneKey.value;
      loadedPhoneVerified = Boolean(next.phoneVerified);
      syncPhoneVerified(true);
    }

    async function loadUser() {
      if (!userId.value) { setStatus('error', '缺少用户 ID，请从用户列表进入。'); return; }
      try {
        const payload = await request(`/api/users/${encodeURIComponent(userId.value)}`);
        applyUser(payload.user);
        if (props.route.query.focus === 'phone') nextTick(() => { const input = document.getElementById('phoneInput'); if (input) input.focus(); });
      } catch (error) { setStatus('error', error.message); }
    }
    onMounted(loadUser);

    async function save(event) {
      event.preventDefault();
      if (!userId.value) return;
      saving.value = true;
      try {
        const payload = await request(`/api/users/${encodeURIComponent(userId.value)}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: form.name.trim(), email: form.email.trim(), avatar: form.avatar.trim(), description: form.description,
            credits: Number(form.credits || 0), role: form.role, emailVerified: form.emailVerified,
            phoneVerified: form.phoneVerified, banned: form.banned,
            phoneCountryCode: form.phoneCountry.trim(), phoneNumber: form.phone.trim()
          })
        });
        applyUser(payload.user);
        setStatus('success', '用户信息已保存。');
      } catch (error) { setStatus('error', error.message); }
      finally { saving.value = false; }
    }

    function clearPhone() {
      if (!window.confirm('解除该用户的手机号绑定？保存后生效。')) return;
      form.phone = '';
      phoneStatus.value = '待解除绑定，保存后生效';
      syncPhoneVerified();
      nextTick(() => { const input = document.getElementById('phoneInput'); if (input) input.focus(); });
    }
    async function clearCaptcha() {
      try {
        await request(`/api/users/${encodeURIComponent(userId.value)}`, { method: 'PUT', body: JSON.stringify({ captchaRequired: false }) });
        setStatus('success', '已清除强制验证码标记。');
        await loadUser();
      } catch (error) { setStatus('error', error.message); }
    }
    async function revokeSessions() {
      if (!window.confirm('确定强制该用户退出所有设备吗？')) return;
      try {
        await request(`/api/users/${encodeURIComponent(userId.value)}/revoke-sessions`, { method: 'POST' });
        setStatus('success', '已强制该用户退出所有设备。');
      } catch (error) { setStatus('error', error.message); }
    }
    async function resetTotp() {
      if (!window.confirm('确定重置该用户的验证器绑定吗？重置后该用户可直接重新绑定。')) return;
      try {
        await request(`/api/users/${encodeURIComponent(userId.value)}/totp/reset`, { method: 'POST' });
        setStatus('success', '已重置该用户的验证器绑定。');
        await loadUser();
      } catch (error) { setStatus('error', error.message); }
    }

    function field(label, control, hint, extraClass = '') {
      return html`<label class=${'adm-field ' + extraClass}><span class="adm-label">${label}</span>${control}${hint ? html`<span class="adm-hint">${hint}</span>` : null}</label>`;
    }
    function bind(key) { return event => { form[key] = event.target.value; }; }

    return () => {
      const u = user.value || {};
      const displayName = u.name || u.username || '';
      const identities = Array.isArray(u.identities) ? u.identities : [];
      const avatarSrc = !avatarFailed.value && u.avatar ? u.avatar : buildAvatarDataUri(displayName);
      return html`<section class="adm-page" data-page="user">
        <div class="adm-page-head">
          <div class="adm-page-head-main">
            <a class="adm-back" href="/admin/users" onClick=${props.router.linkHandler('/admin/users')} aria-label="返回用户列表">${icon('arrow_back')}</a>
            <h1 class="adm-page-title">用户详情</h1>
          </div>
        </div>
        <${StatusBar} status=${status} />
        <div class="adm-detail">
          <div class="adm-stack">
            <div class="adm-card">
              <div class="adm-profile">
                <img class="adm-profile-avatar" id="detailAvatar" alt="avatar" src=${user.value ? avatarSrc : null} onError=${() => { avatarFailed.value = true; }} />
                <div class="adm-profile-names">
                  <p class="adm-profile-name" id="detailName">${user.value ? (u.name || '未设置姓名') : '...'}</p>
                  <p class="admin-cell-sub" id="detailUsername">${u.username || ''}</p>
                </div>
              </div>
              <div class="adm-chips adm-profile-badges">
                ${user.value ? [
                  html`<span id="roleBadge" class=${'napi-badge' + (u.role === 'admin' ? ' napi-badge-accent' : '')}>${icon(u.role === 'admin' ? 'admin_panel_settings' : 'person')}${u.role === 'admin' ? '管理员' : '普通用户'}</span>`,
                  html`<span id="verifiedBadge" class=${'napi-badge ' + (u.emailVerified ? 'napi-badge-success' : 'napi-badge-warning')}>${icon(u.emailVerified ? 'mark_email_read' : 'mark_email_unread')}${u.emailVerified ? '邮箱已验证' : '邮箱未验证'}</span>`,
                  html`<span id="bannedBadge" class=${'napi-badge' + (u.banned ? ' napi-badge-danger' : '')}>${icon(u.banned ? 'block' : 'how_to_reg')}${u.banned ? '已封禁' : '正常'}</span>`,
                  html`<span id="totpBadge" class=${'napi-badge' + (u.totpEnabled ? ' napi-badge-success' : '')}>${icon(u.totpEnabled ? 'phonelink_lock' : 'phonelink_erase')}${u.totpEnabled ? '已绑验证器' : '未绑验证器'}</span>`,
                  html`<span id="captchaBadge" class=${'napi-badge' + (u.captchaRequired ? ' napi-badge-danger' : '')}>${icon(u.captchaRequired ? 'verified_user' : 'shield')}${u.captchaRequired ? '下次登录需验证码' : '无强制验证'}</span>`
                ] : null}
              </div>
              <dl class="adm-facts">
                <div class="is-wide"><dt>用户 ID</dt><dd><code id="detailId">${u.id || ''}</code></dd></div>
                <div><dt>创建时间</dt><dd id="detailCreatedAt">${user.value ? dateText(u.createdAt) : '-'}</dd></div>
                <div><dt>最近更新</dt><dd id="detailUpdatedAt">${user.value ? dateText(u.updatedAt) : '-'}</dd></div>
                <div class="is-wide"><dt>最后登录 IP</dt><dd class="is-mono" id="detailLastLoginIp">${u.lastLoginIp || '-'}</dd></div>
              </dl>
              <div class="adm-button-row">
                <button class="adm-btn is-sm" id="totpResetBtn" type="button" hidden=${!u.totpEnabled} onClick=${resetTotp}>${icon('phonelink_erase')}重置验证器</button>
                <button class="adm-btn is-sm" id="revokeSessionsBtn" type="button" onClick=${revokeSessions}>${icon('logout')}强制退出所有设备</button>
                <button class="adm-btn is-sm" id="captchaClearBtn" type="button" hidden=${!u.captchaRequired} onClick=${clearCaptcha}>${icon('shield')}清除强制验证码标记</button>
              </div>
            </div>
            <div class="adm-card">
              <div class="adm-card-head"><h2 class="adm-card-title">第三方账号</h2></div>
              <div class="adm-identity-list" id="identityList">
                ${identities.length ? identities.map(identity => html`<div class="adm-identity-row">
                  <span class="adm-identity-name">${icon('key')}${identity.provider}</span>
                  <span class="admin-cell-sub adm-truncate" title=${identity.providerUserId}>${identity.providerUsername || identity.providerUserId}</span>
                </div>`) : html`<p class="admin-cell-sub">该账户未绑定第三方账号。</p>`}
              </div>
            </div>
          </div>

          <form class="adm-card" id="userEditForm" onSubmit=${save}>
            <div class="adm-card-head"><h2 class="adm-card-title">编辑资料</h2></div>
            <div class="adm-form-section">
              <p class="adm-section-label">基本资料</p>
              <div class="adm-grid-2">
                ${field('显示名称', html`<input class="adm-input" id="nameInput" name="name" type="text" required value=${form.name} onInput=${bind('name')} />`)}
                ${field('邮箱', html`<input class="adm-input" id="emailInput" name="email" type="email" required value=${form.email} onInput=${bind('email')} />`)}
                ${field('头像 URL', html`<input class="adm-input" id="avatarInput" name="avatar" type="url" placeholder="https://example.com/avatar.png" value=${form.avatar} onInput=${bind('avatar')} />`, '留空将使用系统默认头像。', 'is-wide')}
                ${field('个人简介', html`<textarea class="adm-input adm-textarea" id="descriptionInput" name="description" rows="3" maxlength="500" value=${form.description} onInput=${bind('description')}></textarea>`, '最多 500 字。', 'is-wide')}
              </div>
            </div>
            <div class="adm-form-section">
              <p class="adm-section-label">手机号</p>
              <div class="adm-grid-2">
                ${field('国家/地区代码', html`<input class="adm-input" id="phoneCountryInput" name="phoneCountryCode" type="tel" autocomplete="tel-country-code" maxlength="8" placeholder="+86" required
                  value=${form.phoneCountry} onInput=${event => { form.phoneCountry = event.target.value; syncPhoneVerified(); }} />`)}
                <div class="adm-field">
                  <label class="adm-label" for="phoneInput">手机号</label>
                  <input class="adm-input" id="phoneInput" name="phoneNumber" type="tel" autocomplete="tel-national" maxlength="32"
                    value=${form.phone} onInput=${event => { form.phone = event.target.value; syncPhoneVerified(); }} />
                  <div class="adm-inline">
                    <span class="admin-cell-sub" id="phoneStatus">${phoneStatus.value}</span>
                    <button class="adm-link is-danger" id="phoneClearBtn" type="button" hidden=${!u.phoneE164} onClick=${clearPhone}>${icon('link_off')}解除绑定</button>
                  </div>
                </div>
                <p class="adm-hint is-wide">修改手机号后将清除验证状态；留空并保存可解除绑定。勾选“手机号已验证”可直接标记新的有效号码。</p>
              </div>
            </div>
            <div class="adm-form-section">
              <p class="adm-section-label">权限与状态</p>
              <div class="adm-grid-2">
                ${field('角色', html`<select class="adm-input" id="roleInput" name="role" value=${form.role} onChange=${bind('role')}>
                  <option value="user" selected=${form.role === 'user'}>普通用户</option>
                  <option value="admin" selected=${form.role === 'admin'}>管理员</option>
                </select>`)}
                ${field('积分', html`<input class="adm-input" id="creditsInput" name="credits" type="number" min="0" step="1" value=${form.credits} onInput=${bind('credits')} />`)}
              </div>
              <div class="adm-switch-list">
                <label class="adm-switch-row">
                  <span class="adm-switch-text"><span class="adm-switch-title">邮箱已验证</span><span class="adm-hint">允许该邮箱参与找回与通知流程。</span></span>
                  <input class="adm-switch" id="verifiedInput" name="emailVerified" type="checkbox" checked=${form.emailVerified} onChange=${event => { form.emailVerified = event.target.checked; }} />
                </label>
                <label class="adm-switch-row">
                  <span class="adm-switch-text"><span class="adm-switch-title">手机号已验证</span><span class="adm-hint" id="phoneVerifiedHint">${phoneHint.value}</span></span>
                  <input class="adm-switch" id="phoneVerifiedInput" name="phoneVerified" type="checkbox" checked=${form.phoneVerified} disabled=${!phoneKey.value}
                    onChange=${event => { form.phoneVerified = event.target.checked; }} />
                </label>
                <label class="adm-switch-row is-danger">
                  <span class="adm-switch-text"><span class="adm-switch-title">封禁该账户</span><span class="adm-hint">封禁后该用户将无法登录系统或获取新令牌。</span></span>
                  <input class="adm-switch" id="bannedInput" name="banned" type="checkbox" checked=${form.banned} onChange=${event => { form.banned = event.target.checked; }} />
                </label>
              </div>
            </div>
            <div class="adm-card-foot">
              <span class="admin-cell-sub">用户名 <b id="usernameHint">${u.username || ''}</b> 已锁定，无法修改。</span>
              <button class="adm-btn is-primary" id="saveBtn" type="submit" disabled=${saving.value}>${icon('save')}保存修改</button>
            </div>
          </form>
        </div>
      </section>`;
    };
  }
};
