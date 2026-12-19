// Security settings, split into tabs: login protection, account & password, captcha service,
// third-party login providers, phone authentication and the login audit log.
import { html, ref, reactive, computed, watch, onMounted, request, L, dateText, icon, badge, StatusBar, PageHead, Modal, useStatus } from '../core.js';

export const SECURITY_TABS = [
  { id: 'login', label: '登录保护', icon: 'verified_user' },
  { id: 'account', label: '账号与密码', icon: 'password' },
  { id: 'captcha', label: '验证码服务', icon: 'robot_2' },
  { id: 'providers', label: '第三方登录', icon: 'hub' },
  { id: 'phone', label: '手机号认证', icon: 'phone_iphone' },
  { id: 'audit', label: '登录审计', icon: 'history' }
];

const RESULT_LABELS = {
  success: ['成功', 'success'],
  invalid_credentials: ['密码错误', 'danger'],
  banned: ['已封禁', 'danger'],
  password_not_set: ['未设密码', 'warning'],
  locked: ['已锁定', 'danger'],
  captcha_failed: ['验证码错误', 'warning'],
  email_code_required: ['发送登录验证码', 'accent'],
  email_code_invalid: ['验证码错误', 'danger'],
  totp_required: ['等待动态码', 'accent'],
  totp_invalid: ['动态码错误', 'danger'],
  anomaly_detected: ['行为异常', 'violet'],
  register: ['注册', 'accent'],
  admin_action: ['管理员操作', 'violet']
};
const LOGIN_TYPE_LABELS = { password: '密码登录', huawei: '华为账号', oidc: '第三方账号', register: '注册', admin: '管理员' };
const TIANYI_TYPES = ['tianyi_web', 'tianyi_h5'];

function switchRow(id, title, hint, checked, onChange, extra = '') {
  return html`<label class=${'adm-switch-row ' + extra}>
    <span class="adm-switch-text"><span class="adm-switch-title">${title}</span>${hint ? html`<span class="adm-hint">${hint}</span>` : null}</span>
    <input class="adm-switch" id=${id} type="checkbox" checked=${checked} onChange=${event => onChange(event.target.checked)} />
  </label>`;
}

export default {
  props: { route: Object, router: Object, title: String },
  setup(props) {
    const { state: status, set: setStatus } = useStatus();
    const tab = computed(() => props.route.params.tab || SECURITY_TABS[0].id);

    /* ---------------- security policy ---------------- */
    const policy = reactive({
      captchaLogin: false, captchaRegister: false, loginEmailCode: false, totpAllowed: false, passwordRequireMixed: false,
      anomalyDetection: false, registrationEnabled: false, huaweiPhoneAutolink: false,
      passwordMinLength: '', loginMaxAttempts: '', loginLockoutMinutes: ''
    });
    const savingPolicy = ref(false);
    async function loadPolicy() {
      try {
        const config = await request('/api/admin/security');
        Object.keys(policy).forEach(key => { if (config[key] !== undefined) policy[key] = typeof policy[key] === 'boolean' ? Boolean(config[key]) : String(config[key]); });
      } catch (error) { setStatus('error', error.message); }
    }
    async function savePolicy() {
      savingPolicy.value = true;
      try {
        await request('/api/admin/security', {
          method: 'PUT',
          body: JSON.stringify({
            captchaLogin: policy.captchaLogin, captchaRegister: policy.captchaRegister, loginEmailCode: policy.loginEmailCode,
            totpAllowed: policy.totpAllowed, passwordRequireMixed: policy.passwordRequireMixed, anomalyDetection: policy.anomalyDetection,
            registrationEnabled: policy.registrationEnabled, huaweiPhoneAutolink: policy.huaweiPhoneAutolink,
            passwordMinLength: Number(policy.passwordMinLength), loginMaxAttempts: Number(policy.loginMaxAttempts), loginLockoutMinutes: Number(policy.loginLockoutMinutes)
          })
        });
        setStatus('success', '安全设置已保存，立即生效。');
      } catch (error) { setStatus('error', error.message); }
      finally { savingPolicy.value = false; }
    }

    /* ---------------- turnstile ---------------- */
    const turnstile = reactive({ siteKey: '', secretKey: '', clear: false, hasSecretKey: false, saving: false });
    async function loadTurnstile() {
      try {
        const config = await request('/api/admin/turnstile');
        turnstile.siteKey = config.siteKey || '';
        turnstile.secretKey = '';
        turnstile.clear = false;
        turnstile.hasSecretKey = Boolean(config.hasSecretKey);
      } catch (error) { setStatus('error', error.message); }
    }
    async function saveTurnstile() {
      turnstile.saving = true;
      try {
        const result = await request('/api/admin/turnstile', {
          method: 'PUT',
          body: JSON.stringify({ siteKey: turnstile.siteKey.trim(), secretKey: turnstile.secretKey.trim(), clear: turnstile.clear })
        });
        await loadTurnstile();
        setStatus('success', result.message);
      } catch (error) { setStatus('error', error.message); }
      finally { turnstile.saving = false; }
    }

    /* ---------------- third-party providers ---------------- */
    const oidcConfig = reactive({ loaded: false, error: '', source: '', callbackUrl: '', providers: [] });
    const oidcModal = reactive({ open: false, editingKey: '', saving: false });
    const oidc = reactive({});
    function resetOidcForm() {
      Object.assign(oidc, {
        key: '', name: '', providerType: 'oidc', clientId: '', clientSecret: '', huaweiUnionScope: '', issuer: '', discovery: '',
        authorize: '', token: '', userinfo: '', jwks: '', scopes: '', tokenAuth: 'client_secret_basic', idPath: 'sub',
        secondaryIdPath: '', emailPath: 'email', usernamePath: 'preferred_username', userinfoMethod: 'GET', userinfoTokenIn: 'header',
        enabled: true, pkce: true, validate: true, emailVerified: false
      });
      oidcModal.editingKey = '';
    }
    resetOidcForm();
    const isTianyi = computed(() => TIANYI_TYPES.includes(oidc.providerType));
    const providerTypeHint = computed(() => (isTianyi.value
      ? '使用已开通的天翼应用 App ID / App Secret，并在天翼后台登记上方回调地址。系统使用固定官方接口；账号以应用内 openId 区分，不授予手机号或邮箱验证状态。'
      : oidc.providerType === 'huawei_quicklogin'
        ? '华为一键登录通过 POST + JSON 授权码换取 UnionID / OpenID / 手机号。Token 地址留空时使用华为官方接口；Client ID 必须与 App 的 AGC 配置一致。'
        : '填写平台提供的 OIDC / OAuth2 配置与回调地址。'));

    async function loadOidc() {
      try {
        const config = await request('/api/admin/oidc');
        oidcConfig.providers = Array.isArray(config.providers) ? config.providers : [];
        oidcConfig.source = config.source || '-';
        oidcConfig.callbackUrl = config.callbackUrl || '-';
        oidcConfig.error = '';
      } catch (error) {
        oidcConfig.error = error.message;
      } finally {
        oidcConfig.loaded = true;
      }
    }
    function openOidcCreate() { resetOidcForm(); oidcModal.open = true; }
    function openOidcEdit(provider) {
      resetOidcForm();
      oidcModal.editingKey = provider.key;
      Object.assign(oidc, {
        key: provider.key || '', name: provider.providerName || '', providerType: provider.providerType || 'oidc', clientId: provider.clientId || '',
        clientSecret: '', huaweiUnionScope: provider.huaweiUnionScope || '', issuer: provider.issuerUrl || '', discovery: provider.discoveryUrl || '',
        authorize: provider.authorizeUrl || '', token: provider.tokenUrl || '', userinfo: provider.userinfoUrl || '', jwks: provider.jwksUrl || '',
        scopes: (provider.scopes || []).join(' '), tokenAuth: provider.tokenAuthMethod || 'client_secret_basic', idPath: provider.userinfoIdPath || '',
        secondaryIdPath: provider.userinfoSecondaryIdPath || '', emailPath: provider.userinfoEmailPath || '', usernamePath: provider.userinfoUsernamePath || '',
        userinfoMethod: provider.userinfoMethod || 'GET', userinfoTokenIn: provider.userinfoTokenIn || 'header',
        enabled: Boolean(provider.enabled), pkce: Boolean(provider.pkceEnabled), validate: Boolean(provider.validateIdToken), emailVerified: Boolean(provider.requireEmailVerified)
      });
      oidcModal.open = true;
    }
    async function saveOidc(event) {
      event.preventDefault();
      const payload = {
        providerKey: oidc.key, providerName: oidc.name, providerType: oidc.providerType, clientId: oidc.clientId, clientSecret: oidc.clientSecret,
        issuerUrl: oidc.issuer, discoveryUrl: oidc.discovery, authorizeUrl: oidc.authorize, tokenUrl: oidc.token, userinfoUrl: oidc.userinfo,
        jwksUrl: oidc.jwks, scopes: oidc.scopes, tokenAuthMethod: oidc.tokenAuth, userinfoIdPath: oidc.idPath,
        userinfoSecondaryIdPath: oidc.secondaryIdPath, userinfoEmailPath: oidc.emailPath, userinfoUsernamePath: oidc.usernamePath,
        userinfoMethod: oidc.userinfoMethod, userinfoTokenIn: oidc.userinfoTokenIn, enabled: oidc.enabled, pkceEnabled: oidc.pkce,
        validateIdToken: oidc.validate, requireEmailVerified: oidc.emailVerified, huaweiUnionScope: oidc.huaweiUnionScope.trim()
      };
      if (TIANYI_TYPES.includes(payload.providerType)) {
        ['huaweiUnionScope', 'issuerUrl', 'discoveryUrl', 'authorizeUrl', 'tokenUrl', 'userinfoUrl', 'jwksUrl', 'scopes', 'tokenAuthMethod', 'userinfoIdPath',
          'userinfoSecondaryIdPath', 'userinfoEmailPath', 'userinfoUsernamePath', 'userinfoMethod', 'userinfoTokenIn', 'pkceEnabled', 'validateIdToken',
          'requireEmailVerified'].forEach(key => { delete payload[key]; });
      }
      oidcModal.saving = true;
      try {
        await request('/api/admin/oidc', { method: 'POST', body: JSON.stringify(payload) });
        setStatus('success', 'Provider 已保存，立即生效。');
        oidcModal.open = false;
        resetOidcForm();
        await loadOidc();
      } catch (error) { setStatus('error', error.message); }
      finally { oidcModal.saving = false; }
    }
    async function deleteOidc(providerKey) {
      if (!window.confirm(`确定删除 Provider「${providerKey}」吗？`)) return;
      try {
        await request(`/api/admin/oidc/${encodeURIComponent(providerKey)}`, { method: 'DELETE' });
        setStatus('success', 'Provider 已删除。');
        await loadOidc();
      } catch (error) { setStatus('error', error.message); }
    }

    /* ---------------- phone auth ---------------- */
    const phone = reactive({
      h5Enabled: false, appEnabled: false, smsEnabled: false, allowRegistration: false, accessKeyId: '', accessKeySecret: '', securityToken: '',
      clearSecret: false, clearToken: false, sceneCode: '', h5Origin: '', h5Url: '', h5SdkUrl: '', smsSchemeName: '', smsSignName: '',
      smsTemplateCode: '', smsTemplateParam: '', hasAccessKeySecret: false, hasSecurityToken: false, ready: {}, loaded: false, saving: false
    });
    async function loadPhone() {
      try {
        const config = await request('/api/admin/phone-auth');
        Object.assign(phone, {
          h5Enabled: Boolean(config.h5Enabled), appEnabled: Boolean(config.appEnabled), smsEnabled: Boolean(config.smsEnabled),
          allowRegistration: Boolean(config.allowRegistration), accessKeyId: config.accessKeyId || '', accessKeySecret: '', securityToken: '',
          clearSecret: false, clearToken: false, sceneCode: config.sceneCode || '', h5Origin: config.h5Origin || '', h5Url: config.h5Url || '',
          h5SdkUrl: config.h5SdkUrl || '', smsSchemeName: config.smsSchemeName || '', smsSignName: config.smsSignName || '',
          smsTemplateCode: config.smsTemplateCode || '',
          smsTemplateParam: config.smsTemplateParam && typeof config.smsTemplateParam === 'object' ? JSON.stringify(config.smsTemplateParam) : (config.smsTemplateParam || ''),
          hasAccessKeySecret: Boolean(config.hasAccessKeySecret), hasSecurityToken: Boolean(config.hasSecurityToken),
          ready: config.ready && typeof config.ready === 'object' ? config.ready : {}, loaded: true
        });
      } catch (error) { setStatus('error', error.message); }
    }
    const phoneReadiness = computed(() => {
      if (!phone.loaded) return { badge: '加载中', tone: '', text: '正在加载手机号认证配置...', note: '' };
      const enabled = []; const missing = [];
      [['h5', 'H5 一键登录'], ['app', 'App 一键登录'], ['sms', '短信验证码']].forEach(([key, label]) => {
        if (!phone[`${key}Enabled`]) return;
        enabled.push(label);
        if (!phone.ready[key]) missing.push(label);
      });
      if (!enabled.length) return { badge: '未启用', tone: '', text: '所有手机号认证通道均已关闭，服务端不会发起任何上游请求。', note: '' };
      if (missing.length) return { badge: '配置不完整', tone: 'warning', text: `以下已启用的通道缺少必填配置：${missing.join('、')}。在补齐前这些通道不会发起上游请求。`, note: 'warning' };
      return { badge: '配置完整', tone: 'success', text: `已启用并配置完整：${enabled.join('、')}。`, note: 'success' };
    });
    async function savePhone() {
      phone.saving = true;
      try {
        const result = await request('/api/admin/phone-auth', {
          method: 'PUT',
          body: JSON.stringify({
            h5Enabled: phone.h5Enabled, appEnabled: phone.appEnabled, smsEnabled: phone.smsEnabled, allowRegistration: phone.allowRegistration,
            accessKeyId: phone.accessKeyId.trim(), accessKeySecret: phone.accessKeySecret.trim(), securityToken: phone.securityToken.trim(),
            clearAccessKeySecret: phone.clearSecret, clearSecurityToken: phone.clearToken, sceneCode: phone.sceneCode.trim(),
            h5Origin: phone.h5Origin.trim(), h5Url: phone.h5Url.trim(), h5SdkUrl: phone.h5SdkUrl.trim(), smsSchemeName: phone.smsSchemeName.trim(),
            smsSignName: phone.smsSignName.trim(), smsTemplateCode: phone.smsTemplateCode.trim(), smsTemplateParam: phone.smsTemplateParam.trim()
          })
        });
        await loadPhone();
        setStatus('success', result.message || '手机号认证配置已保存。');
      } catch (error) { setStatus('error', error.message); }
      finally { phone.saving = false; }
    }

    /* ---------------- audit ---------------- */
    const logs = reactive({ items: [], loading: false, error: '' });
    async function loadLogs() {
      logs.loading = true;
      try {
        logs.items = (await request('/api/admin/security/logs?limit=50')) || [];
        logs.error = '';
      } catch (error) { logs.error = error.message; }
      finally { logs.loading = false; }
    }

    onMounted(() => { loadPolicy(); loadTurnstile(); loadLogs(); loadOidc(); loadPhone(); });

    function selectTab(id) {
      props.router.navigate(`/admin/security/${id}`, { replace: true });
    }

    /* ---------------- render helpers ---------------- */
    function input(id, label, model, key, opts = {}) {
      return html`<label class=${'adm-field' + (opts.wide ? ' is-wide' : '')} hidden=${Boolean(opts.hidden)}>
        <span class="adm-label">${label}${opts.note ? html` <span class="adm-label-note">${opts.note}</span>` : null}</span>
        <input class=${'adm-input' + (opts.mono === false ? '' : ' is-mono')} id=${id} type=${opts.type || 'text'}
          autocomplete=${opts.autocomplete || 'off'} placeholder=${opts.placeholder || null} required=${Boolean(opts.required)}
          disabled=${Boolean(opts.disabled)} min=${opts.min ?? null} max=${opts.max ?? null} maxlength=${opts.maxlength ?? null}
          pattern=${opts.pattern || null} value=${model[key]} onInput=${event => { model[key] = event.target.value; }} />
        ${opts.hint ? html`<span class="adm-hint" id=${opts.hintId || null}>${opts.hint}</span>` : null}
      </label>`;
    }
    function select(id, label, model, key, options, opts = {}) {
      return html`<label class=${'adm-field' + (opts.wide ? ' is-wide' : '')} hidden=${Boolean(opts.hidden)}>
        <span class="adm-label">${label}</span>
        <select class="adm-input" id=${id} disabled=${Boolean(opts.disabled)} value=${model[key]} onChange=${event => { model[key] = event.target.value; }}>
          ${options.map(([value, text]) => html`<option value=${value} selected=${model[key] === value}>${text}</option>`)}
        </select>
        ${opts.hint ? html`<span class="adm-hint" id=${opts.hintId || null}>${opts.hint}</span>` : null}
      </label>`;
    }
    function check(id, label, model, key, opts = {}) {
      return html`<label class="adm-check" hidden=${Boolean(opts.hidden)}>
        <input class="adm-checkbox" id=${id} type="checkbox" checked=${model[key]} disabled=${Boolean(opts.disabled)} onChange=${event => { model[key] = event.target.checked; }} />
        <span>${label}</span>
      </label>`;
    }
    function card(title, body, actions = null, extra = '') {
      return html`<div class=${'adm-card ' + extra}>
        <div class="adm-card-head"><h2 class="adm-card-title">${title}</h2>${actions ? html`<div class="adm-card-actions">${actions}</div>` : null}</div>
        ${body}
      </div>`;
    }
    function policyFoot() {
      return html`<div class="adm-card-foot is-end">
        <button class="adm-btn is-primary" id="saveBtn" type="button" disabled=${savingPolicy.value} onClick=${savePolicy}>${icon('save')}保存</button>
      </div>`;
    }

    function renderLogin() {
      return card('登录保护', [
        html`<div class="adm-card-section">
          <div class="adm-switch-list">
            ${switchRow('captchaLogin', '登录人机验证', '登录时按需验证，防止脚本批量撞库。', policy.captchaLogin, value => { policy.captchaLogin = value; })}
            ${switchRow('captchaRegister', '注册人机验证', '注册时需完成人机验证，防止批量注册垃圾账户。', policy.captchaRegister, value => { policy.captchaRegister = value; })}
            ${switchRow('loginEmailCode', '登录邮箱验证码（二次验证）', '密码正确后再向绑定邮箱发送 6 位验证码，验证通过才能登录。', policy.loginEmailCode, value => { policy.loginEmailCode = value; })}
            ${switchRow('totpAllowed', '允许绑定验证器（Authenticator）', '关闭后禁止新的绑定，已经启用的账号仍需完成两步验证。', policy.totpAllowed, value => { policy.totpAllowed = value; })}
            ${switchRow('anomalyDetection', '登录行为异常分析', '10 分钟窗口内分析：多个 IP 登录失败、短时间内连续失败、多 IP 并发成功。判定异常后向用户发警告邮件，并要求该用户下次登录输入图形验证码（成功登录后自动解除）。', policy.anomalyDetection, value => { policy.anomalyDetection = value; })}
          </div>
        </div>`,
        policyFoot()
      ]);
    }

    function renderAccount() {
      return card('账号与密码', [
        html`<div class="adm-card-section">
          <p class="adm-section-label">注册与账号关联</p>
          <div class="adm-switch-list">
            ${switchRow('registrationEnabled', '开放注册', '关闭后登录页不再提供注册入口，只能由管理员导入或指定方式创建账户。', policy.registrationEnabled, value => { policy.registrationEnabled = value; })}
            ${switchRow('huaweiPhoneAutolink', '华为一键登录按手机号关联已有账号', '华为回传的已验证手机号与本地账号的已验证手机号完全一致时，自动绑定并登录。手机号可能被运营商二次放号；关闭后用户可验证已有账号完成绑定，也可创建新账号。', policy.huaweiPhoneAutolink, value => { policy.huaweiPhoneAutolink = value; })}
          </div>
        </div>`,
        html`<div class="adm-card-section">
          <p class="adm-section-label">密码强度</p>
          <div class="adm-switch-list">
            ${switchRow('passwordRequireMixed', '密码必须同时包含字母和数字', '注册、重置和修改密码时强制校验；另内置常见弱密码黑名单（123456、password 等）。', policy.passwordRequireMixed, value => { policy.passwordRequireMixed = value; })}
          </div>
          <div class="adm-grid-3">
            ${input('passwordMinLength', '密码最小长度（位）', policy, 'passwordMinLength', { type: 'number', min: 12, max: 64, mono: false })}
          </div>
        </div>`,
        html`<div class="adm-card-section">
          <p class="adm-section-label">登录失败锁定</p>
          <div class="adm-grid-3">
            ${input('loginMaxAttempts', '登录失败次数上限', policy, 'loginMaxAttempts', { type: 'number', min: 1, max: 100, mono: false, hint: '同一用户名 + IP 在 15 分钟窗口内累计。' })}
            ${input('loginLockoutMinutes', '锁定时长（分钟）', policy, 'loginLockoutMinutes', { type: 'number', min: 1, max: 1440, mono: false })}
          </div>
        </div>`,
        policyFoot()
      ]);
    }

    function renderCaptcha() {
      return card('Cloudflare Turnstile', [
        html`<div class="adm-card-section">
          <p class="adm-hint is-lead">配置后登录与注册页使用 Turnstile；清除后回退至内置图形验证码。是否启用人机验证在“登录保护”中设置。</p>
          <div class="adm-grid-2">
            ${input('turnstileSiteKey', '站点密钥', turnstile, 'siteKey')}
            ${input('turnstileSecretKey', '私钥', turnstile, 'secretKey', { type: 'password', autocomplete: 'new-password', placeholder: '留空保持现有私钥', hintId: 'turnstileSecretHint', hint: turnstile.hasSecretKey ? '私钥已保存。留空保持不变。' : '尚未设置私钥。' })}
          </div>
          ${check('clearTurnstile', '清除两项密钥，恢复图形验证码', turnstile, 'clear')}
        </div>`,
        html`<div class="adm-card-foot is-end">
          <button class="adm-btn is-primary" id="saveTurnstileBtn" type="button" disabled=${turnstile.saving} onClick=${saveTurnstile}>${icon('save')}保存密钥</button>
        </div>`
      ]);
    }

    function providerMeta(provider) {
      const isHuawei = provider.providerType === 'huawei_quicklogin';
      const isTy = TIANYI_TYPES.includes(provider.providerType);
      const rows = isTy ? [
        ['App ID', provider.clientId || '-'], ['App Secret', provider.clientSecretConfigured ? '已配置' : '未配置'],
        ['授权接口', `天翼官方 ${provider.providerType === 'tianyi_h5' ? 'H5' : 'WEB'} 接口`],
        ['系统登录入口', `/api/v1/auth/oauth/oidc/login?provider=${provider.key}`], ['回调地址', oidcConfig.callbackUrl || '-'],
        ['账号标识', '应用内 openId（不授予手机号或邮箱验证状态）']
      ] : isHuawei ? [
        ['Client ID', provider.clientId || '-'], ['Client Secret', provider.clientSecretConfigured ? '已配置' : '未配置'],
        ['华为主体分组', provider.huaweiUnionScope || '独立（未设置）'], ['手机号 / UnionID 换取地址', provider.tokenUrl || '华为官方默认地址'],
        ['App 调用地址', '/api/v1/auth/oauth/huawei/quick-login']
      ] : [
        ['Client ID', provider.clientId || '-'], ['Client Secret', provider.clientSecretConfigured ? '已配置' : '未配置'],
        ['授权地址', provider.issuerUrl || provider.authorizeUrl || provider.tokenUrl || '-'], ['Scope', (provider.scopes || []).join(' ') || '-'],
        ['主标识字段', provider.userinfoIdPath || 'sub'], ['第二标识字段', provider.userinfoSecondaryIdPath || '-'],
        ['UserInfo 请求', `${provider.userinfoMethod || 'GET'} / ${provider.userinfoTokenIn === 'body_form' ? '请求体' : 'Bearer 头'}`],
        ['PKCE', provider.pkceEnabled ? '开启' : '关闭'], ['ID Token 验证', provider.validateIdToken ? '开启' : '关闭']
      ];
      return html`<dl class="admin-kv-grid adm-provider-meta">${rows.map(([label, value]) => html`<div><dt>${label}</dt><dd>${value}</dd></div>`)}</dl>`;
    }

    function renderProviders() {
      const providers = oidcConfig.providers;
      const ready = providers.filter(provider => provider.configured).length;
      const noteTone = oidcConfig.error ? 'error' : !oidcConfig.loaded ? 'accent' : ready ? 'success' : 'warning';
      const statusText = oidcConfig.error || (!oidcConfig.loaded ? '正在加载第三方登录配置...' : ready ? `已配置 ${ready} 个可用登录 Provider` : '尚未配置可用的第三方登录 Provider');
      return html`<div class="adm-stack">
        ${card('第三方登录（OIDC / OAuth2）', html`<div class="adm-card-section">
          <div class=${'admin-note admin-note-' + noteTone}>
            <p class="adm-note-title" id="oidcStatus">${statusText}</p>
            <p class="adm-note-sub">Client Secret 只保存在服务端，仅显示是否已配置。Provider 保存后立即生效。</p>
          </div>
          <div class="adm-grid-2 adm-kv-boxes">
            <div class="adm-kv-box"><span class="adm-label">外部平台回调地址</span><code id="oidcCallback">${oidcConfig.callbackUrl || '-'}</code></div>
            <div class="adm-kv-box"><span class="adm-label">Provider 登录入口</span><code>${'/api/v1/auth/oauth/oidc/login?provider=<Key>'}</code></div>
          </div>
        </div>`, html`
          <span class="napi-badge napi-badge-accent" id="oidcSource">配置来源：${oidcConfig.source || '加载中'}</span>
          <button class="adm-btn is-primary is-sm" id="oidcAddBtn" type="button" onClick=${openOidcCreate}>${icon('add')}新增 Provider</button>`)}
        <div class="adm-card" id="oidcProviders">
          ${!oidcConfig.loaded ? html`<p class="admin-cell-sub adm-pad">正在加载...</p>`
            : oidcConfig.error ? html`<p class="adm-pad adm-text-danger">${oidcConfig.error}</p>`
            : !providers.length ? html`<p class="admin-cell-sub adm-pad">暂无 Provider 配置。</p>`
            : providers.map(provider => {
              const isTy = TIANYI_TYPES.includes(provider.providerType);
              const typeLabel = isTy ? `天翼账号授权（${provider.providerType === 'tianyi_h5' ? 'H5' : 'WEB'}）` : provider.providerType === 'huawei_quicklogin' ? '华为一键登录' : 'OIDC';
              const state = provider.credentialError ? ['密钥需重新填写', 'warning'] : provider.enabled === false ? ['已停用', ''] : provider.configured ? ['已启用', 'success'] : ['未完成配置', 'warning'];
              return html`<div class="admin-provider-item" key=${provider.key}>
                <div class="adm-provider-head">
                  <div class="adm-provider-title">
                    <span class="admin-cell-strong">${provider.providerName || provider.key}</span>
                    <code class="admin-cell-sub">${provider.key || ''}</code>
                    <span class="napi-badge">${typeLabel}</span>
                    ${badge(state[0], state[1])}
                  </div>
                  <div class="admin-row-actions">
                    <button class="oidc-edit adm-btn is-sm" data-provider=${provider.key} type="button" onClick=${() => openOidcEdit(provider)}>编辑</button>
                    <button class="oidc-delete adm-btn is-sm is-danger-text" data-provider=${provider.key} type="button" onClick=${() => deleteOidc(provider.key)}>删除</button>
                  </div>
                </div>
                ${providerMeta(provider)}
              </div>`;
            })}
        </div>
      </div>`;
    }

    function renderOidcModal() {
      const ty = isTianyi.value;
      const editing = Boolean(oidcModal.editingKey);
      return html`<${Modal} open=${oidcModal.open} id="oidcModal" closeId="oidcModalClose" size="lg"
        title=${editing ? `编辑 Provider：${oidc.name}` : '新增 Provider'} onClose=${() => { oidcModal.open = false; }}>
        ${{
          default: () => html`<form id="oidcForm" onSubmit=${saveOidc}>
            <p class="adm-visually-hidden" id="oidcFormTitle">${editing ? `编辑 Provider：${oidc.name}` : '新增 Provider'}</p>
            <div class="adm-grid-2">
              ${input('oidcKey', 'Provider Key', oidc, 'key', { placeholder: 'github', required: true, disabled: editing })}
              ${input('oidcName', '显示名称', oidc, 'name', { placeholder: 'GitHub', required: true, mono: false })}
              ${select('oidcProviderType', '提供方类型', oidc, 'providerType', [['oidc', '通用 OIDC / OAuth2'], ['huawei_quicklogin', '华为账号一键登录'], ['tianyi_web', '天翼账号授权（WEB）'], ['tianyi_h5', '天翼账号授权（H5）']], { wide: true, hint: providerTypeHint.value, hintId: 'oidcProviderTypeHint' })}
              <label class="adm-field"><span class="adm-label" id="oidcClientIdLabel">${ty ? 'App ID' : 'Client ID'}</span>
                <input class="adm-input is-mono" id="oidcClientId" required value=${oidc.clientId} onInput=${event => { oidc.clientId = event.target.value; }} /></label>
              <label class="adm-field"><span class="adm-label"><span id="oidcClientSecretLabel">${ty ? 'App Secret' : 'Client Secret'}</span> <span class="adm-label-note">（编辑时留空保留原值）</span></span>
                <input class="adm-input is-mono" id="oidcClientSecret" type="password" autocomplete="new-password" value=${oidc.clientSecret} onInput=${event => { oidc.clientSecret = event.target.value; }} /></label>
              ${input('oidcHuaweiUnionScope', '华为主体分组', oidc, 'huaweiUnionScope', { wide: true, hidden: ty, disabled: ty, maxlength: 128, pattern: '[a-zA-Z0-9._:\\-]*', hint: '仅同一华为主体的 App 填写相同分组。留空时各 Provider 独立。' })}
              ${input('oidcIssuer', 'Issuer URL（OIDC）', oidc, 'issuer', { wide: true, hidden: ty, disabled: ty, type: 'url', placeholder: 'https://.../realms/...' })}
              ${input('oidcDiscovery', 'Discovery URL', oidc, 'discovery', { hidden: ty, disabled: ty, type: 'url' })}
              ${input('oidcAuthorize', '授权地址', oidc, 'authorize', { hidden: ty, disabled: ty, type: 'url' })}
              ${input('oidcToken', 'Token 地址', oidc, 'token', { hidden: ty, disabled: ty, type: 'url' })}
              ${input('oidcUserinfo', 'UserInfo 地址', oidc, 'userinfo', { hidden: ty, disabled: ty, type: 'url' })}
              ${input('oidcJwks', 'JWKS 地址', oidc, 'jwks', { hidden: ty, disabled: ty, type: 'url' })}
              ${input('oidcScopes', 'Scope（空格分隔）', oidc, 'scopes', { hidden: ty, disabled: ty, placeholder: 'openid profile email' })}
              ${select('oidcTokenAuth', 'Token 认证方式', oidc, 'tokenAuth', [['client_secret_basic', 'client_secret_basic'], ['client_secret_post', 'client_secret_post']], { hidden: ty, disabled: ty })}
              ${input('oidcIdPath', '用户 ID 字段', oidc, 'idPath', { hidden: ty, disabled: ty })}
              ${input('oidcSecondaryIdPath', '第二标识字段', oidc, 'secondaryIdPath', { hidden: ty, disabled: ty, note: '（可选）', placeholder: 'unionID' })}
              ${input('oidcEmailPath', '邮箱字段', oidc, 'emailPath', { hidden: ty, disabled: ty })}
              ${input('oidcUsernamePath', '用户名字段', oidc, 'usernamePath', { hidden: ty, disabled: ty })}
              ${select('oidcUserinfoMethod', 'UserInfo 请求方式', oidc, 'userinfoMethod', [['GET', 'GET'], ['POST', 'POST']], { hidden: ty, disabled: ty })}
              ${select('oidcUserinfoTokenIn', 'UserInfo 凭据传递', oidc, 'userinfoTokenIn', [['header', 'Authorization: Bearer'], ['body_form', '请求体 access_token']], { hidden: ty, disabled: ty })}
            </div>
            <p class="adm-hint is-block" id="oidcGenericHint" hidden=${ty}>第二标识与主标识会同时保存并参与账号匹配。UserInfo 请求方式和凭据传递配置用于通用 OIDC；华为一键登录由服务器通过 POST + JSON 发送 code、clientId、clientSecret，不使用这些 UserInfo 配置项。</p>
            <div class="adm-check-row">
              ${check('oidcEnabled', '启用 Provider', oidc, 'enabled')}
              ${check('oidcPkce', '启用 PKCE', oidc, 'pkce', { hidden: ty, disabled: ty })}
              ${check('oidcValidate', '验证 ID Token', oidc, 'validate', { hidden: ty, disabled: ty })}
              ${check('oidcEmailVerified', '要求邮箱已验证', oidc, 'emailVerified', { hidden: ty, disabled: ty })}
            </div>
          </form>`,
          footer: () => html`
            ${editing ? null : html`<button class="adm-btn is-ghost" id="oidcResetBtn" type="button" onClick=${resetOidcForm}>${icon('restart_alt')}清空表单</button>`}
            <span class="adm-spacer"></span>
            <button class="adm-btn" id="oidcCancelBtn" type="button" onClick=${() => { oidcModal.open = false; }}>取消</button>
            <button class="adm-btn is-primary" id="oidcSaveBtn" type="submit" form="oidcForm" disabled=${oidcModal.saving}>${icon('save')}保存 Provider</button>`
        }}
      <//>`;
    }

    function renderPhone() {
      const readiness = phoneReadiness.value;
      return card('手机号认证（阿里云号码认证）', [
        html`<div class="adm-card-section">
          <div class=${'admin-note' + (readiness.note ? ` admin-note-${readiness.note}` : ' admin-note-accent')}>
            <p class="adm-note-title" id="phoneAuthStatus">${readiness.text}</p>
            <p class="adm-note-sub">AccessKey Secret 仅保存在服务端，仅显示是否已配置；留空表示保持现有值。通道关闭或配置不完整时，服务端不会发起任何上游请求。</p>
          </div>
        </div>`,
        html`<div class="adm-card-section">
          <p class="adm-section-label">通道开关</p>
          <div class="adm-switch-list">
            ${switchRow('phoneAuthH5Enabled', 'H5 本机号码一键登录', '从号码认证控制台下载官方网页 SDK 后自行托管，并填写方案 Code、Origin 与页面 URL。用户须关闭 Wi-Fi 并授权运营商协议。', phone.h5Enabled, value => { phone.h5Enabled = value; })}
            ${switchRow('phoneAuthAppEnabled', 'App 本机号码一键登录', '供原生 App 通过官方 SDK 取号后调用服务端换取手机号。App 使用控制台分配的 App 密钥，不使用本服务端 AccessKey。', phone.appEnabled, value => { phone.appEnabled = value; })}
            ${switchRow('phoneAuthSmsEnabled', '短信验证码登录', '使用已通过审核的短信签名与模板发送验证码，支持手机号登录和当前手机号验证。', phone.smsEnabled, value => { phone.smsEnabled = value; })}
            ${switchRow('phoneAuthAllowRegistration', '允许通过手机号创建新账号', '默认关闭。仅在全局开放注册时生效，且仍受各客户端注册限制约束。', phone.allowRegistration, value => { phone.allowRegistration = value; })}
          </div>
        </div>`,
        html`<div class="adm-card-section">
          <p class="adm-section-label">阿里云凭据</p>
          <div class="adm-grid-2">
            ${input('phoneAuthAccessKeyId', 'AccessKey ID', phone, 'accessKeyId')}
            ${input('phoneAuthAccessKeySecret', 'AccessKey Secret', phone, 'accessKeySecret', { type: 'password', autocomplete: 'new-password', placeholder: '留空保持现有密钥', hintId: 'phoneAuthSecretHint', hint: phone.hasAccessKeySecret ? '密钥已保存。留空保持不变。' : '尚未设置 AccessKey Secret。' })}
            ${input('phoneAuthSecurityToken', 'Security Token', phone, 'securityToken', { type: 'password', autocomplete: 'new-password', placeholder: '留空保持现有值', note: '（可选，STS 临时凭证）', hintId: 'phoneAuthTokenHint', hint: phone.hasSecurityToken ? '已保存临时凭证。留空保持不变。' : '未使用临时凭证。' })}
          </div>
          <div class="adm-check-row">
            ${check('phoneAuthClearSecret', '清除 AccessKey Secret', phone, 'clearSecret')}
            ${check('phoneAuthClearToken', '清除 Security Token', phone, 'clearToken')}
          </div>
        </div>`,
        html`<div class="adm-card-section">
          <p class="adm-section-label">一键登录（H5 / App）</p>
          <div class="adm-grid-2">
            ${input('phoneAuthSceneCode', '方案 Code（SceneCode）', phone, 'sceneCode')}
            ${input('phoneAuthH5Origin', 'H5 页面 Origin', phone, 'h5Origin', { placeholder: 'https://sso.example.com', hint: '须与控制台登记一致。' })}
            ${input('phoneAuthH5Url', 'H5 页面 URL', phone, 'h5Url', { placeholder: 'https://sso.example.com/oauth2/authorize' })}
            ${input('phoneAuthH5SdkUrl', 'H5 网页 SDK 地址', phone, 'h5SdkUrl', { placeholder: '/assets/numberAuth-web-sdk.js', hint: '从号码认证控制台下载 numberAuth-web-sdk.js 后自行托管到同源或 HTTPS 地址。' })}
          </div>
        </div>`,
        html`<div class="adm-card-section">
          <p class="adm-section-label">短信验证码</p>
          <div class="adm-grid-2">
            ${input('phoneAuthSmsSchemeName', '短信方案名（SchemeName）', phone, 'smsSchemeName', { mono: false })}
            ${input('phoneAuthSmsSignName', '短信签名（SignName）', phone, 'smsSignName', { mono: false })}
            ${input('phoneAuthSmsTemplateCode', '短信模板 Code', phone, 'smsTemplateCode')}
            ${input('phoneAuthSmsTemplateParam', '短信模板参数（JSON）', phone, 'smsTemplateParam', { placeholder: '{"code":"##code##","min":"5"}' })}
          </div>
        </div>`,
        html`<div class="adm-card-foot is-end">
          <button class="adm-btn is-primary" id="savePhoneAuthBtn" type="button" disabled=${phone.saving} onClick=${savePhone}>${icon('save')}保存手机号认证</button>
        </div>`
      ], html`<span class=${'napi-badge' + (readiness.tone ? ` napi-badge-${readiness.tone}` : '')} id="phoneAuthReadiness">${readiness.badge}</span>`);
    }

    function renderAudit() {
      return card('登录审计', html`<div class="napi-table-scroll"><table class="napi-table">
        <thead><tr><th>时间</th><th>账号</th><th>结果</th><th>平台 · 类型</th><th>IP</th><th>详情</th></tr></thead>
        <tbody id="loginLogs">
          ${logs.loading && !logs.items.length ? html`<tr><td colspan="6" class="admin-cell-sub">正在加载...</td></tr>`
            : logs.error ? html`<tr><td colspan="6" class="adm-text-danger">${logs.error}</td></tr>`
            : !logs.items.length ? html`<tr><td colspan="6" class="admin-cell-sub">暂无登录记录。</td></tr>`
            : logs.items.map(log => {
              const [label, tone] = RESULT_LABELS[log.result] || [log.result, ''];
              const port = log.sourcePort ? `:${log.sourcePort}` : '';
              return html`<tr class="admin-log-item">
                <td class="admin-cell-sub">${dateText(log.createdAt, '-')}</td>
                <td><span class="admin-cell-strong" title=${log.username}>${log.username}</span></td>
                <td>${badge(label, tone)}</td>
                <td class="admin-cell-sub">${log.platform || '未知平台'} · ${LOGIN_TYPE_LABELS[log.loginType] || log.loginType || '未知类型'}</td>
                <td><code class="admin-cell-sub">${(log.ip || '未知 IP') + port}</code></td>
                <td class="admin-cell-sub">${log.detail || ''}</td>
              </tr>`;
            })}
        </tbody>
      </table></div>`, html`<span class="admin-cell-sub">留存 365 天</span>
        <button class="adm-btn is-sm" id="refreshLogsBtn" type="button" disabled=${logs.loading} onClick=${loadLogs}>${icon('refresh')}刷新</button>`, 'is-flush');
    }

    return () => {
      const current = tab.value;
      const body = current === 'account' ? renderAccount()
        : current === 'captcha' ? renderCaptcha()
        : current === 'providers' ? renderProviders()
        : current === 'phone' ? renderPhone()
        : current === 'audit' ? renderAudit()
        : renderLogin();
      return html`<section class="adm-page" data-page="security">
        <${PageHead} title=${props.title} />
        <nav class="adm-tabs" role="tablist" aria-label="安全设置分类">
          ${SECURITY_TABS.map(item => html`<a role="tab" class=${'adm-tab' + (item.id === current ? ' is-active' : '')} href=${`/admin/security/${item.id}`}
            data-tab=${item.id} aria-selected=${String(item.id === current)}
            onClick=${event => { event.preventDefault(); selectTab(item.id); }}>${icon(item.icon)}${item.label}</a>`)}
        </nav>
        <${StatusBar} status=${status} />
        <div class="adm-tab-panel" role="tabpanel" data-tab-panel=${current}>${body}</div>
        ${renderOidcModal()}
      </section>`;
    };
  }
};
