// SMTP delivery: server form, the active configuration and a test-mail sender.
import { html, ref, reactive, onMounted, icon, StatusBar, PageHead, useStatus } from '../core.js';

// Detailed request errors: SMTP failures must keep the HTTP status and a readable reason.
async function smtpRequest(url, options = {}) {
  let response;
  try {
    response = await fetch(url, { credentials: 'same-origin', ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
  } catch (error) {
    throw new Error(error.name === 'AbortError' || error.name === 'TimeoutError'
      ? '请求超时，请稍后重试。'
      : '网络请求失败，无法连接服务器，请检查网络后重试。');
  }
  const httpStatus = `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`;
  const redirectedToLogin = response.redirected && new URL(response.url).origin === window.location.origin
    && new URL(response.url).pathname === '/oauth2/authorize';
  if (response.status === 401 || redirectedToLogin) {
    window.location.href = '/oauth2/authorize';
    throw new Error(`登录已过期，请重新登录（${httpStatus}）。`);
  }
  if (response.status === 403) {
    window.location.href = '/oauth2/error?error=access_denied';
    throw new Error(`没有权限访问发件设置（${httpStatus}）。`);
  }
  if (response.status === 204) return null;
  let text;
  try { text = await response.text(); } catch {
    throw new Error(`读取服务器响应失败（${httpStatus}），连接可能已中断，请稍后重试。`);
  }
  const contentType = response.headers.get('content-type') || '';
  const isHtml = /html/i.test(contentType) || /^\s*</.test(text);
  let payload = null;
  if (!isHtml && text.trim()) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) payload = parsed;
    } catch { /* proxies may return an HTML or text error page */ }
  }
  if (!response.ok) {
    const descriptions = {
      404: '请求的接口不存在，请检查服务部署和请求地址。',
      408: '请求超时，请稍后重试。',
      429: '请求过于频繁，请稍后重试。',
      502: '网关请求失败，请检查应用服务或反向代理。',
      503: '服务暂时不可用，请稍后重试。',
      504: '网关等待服务器响应超时，请检查服务连接后重试。'
    };
    const description = [payload && payload.error_description, payload && payload.message].find(value => typeof value === 'string' && value.trim());
    const plainText = !payload && !isHtml && !/json/i.test(contentType) && !/^\s*[[{]/.test(text) ? text.trim().replace(/\s+/g, ' ').slice(0, 500) : '';
    const fallback = descriptions[response.status] || (response.status >= 500 ? '服务器处理请求失败，请稍后重试。' : '请求未能完成，请检查输入后重试。');
    throw new Error(`请求失败（${httpStatus}）：${(description && description.trim()) || plainText || fallback}`);
  }
  if (!payload) throw new Error(`服务器响应异常（${httpStatus}），请刷新页面或检查服务状态。`);
  return payload;
}

export default {
  props: { route: Object, router: Object, title: String },
  setup(props) {
    const { state: status, set: setStatus } = useStatus();
    const form = reactive({ host: '', port: '', user: '', from: '', password: '', clearPassword: false });
    const active = reactive({ host: '', port: '', user: '', hasPassword: false, loaded: false });
    const testTo = ref('');
    const saving = ref(false);
    const testing = ref(false);

    function applyState(settings) {
      active.host = settings.host || '';
      active.port = settings.port || '';
      active.user = settings.user || '';
      active.hasPassword = Boolean(settings.hasPassword);
      active.loaded = true;
    }
    async function load() {
      try {
        const settings = await smtpRequest('/api/admin/smtp');
        form.host = settings.host || '';
        form.port = settings.port ? String(settings.port) : '';
        form.user = settings.user || '';
        form.from = settings.from || '';
        form.password = '';
        form.clearPassword = false;
        applyState(settings);
        setStatus('info', settings.host && settings.user && settings.hasPassword
          ? 'SMTP 已配置。'
          : 'SMTP 尚未完整配置（主机 / 用户名 / 密码），验证码邮件无法发送。');
      } catch (error) { setStatus('error', error.message); }
    }
    onMounted(load);

    async function save(event) {
      event.preventDefault();
      saving.value = true;
      try {
        const body = { host: form.host.trim(), port: Number(form.port || 0), user: form.user.trim(), from: form.from.trim() };
        if (form.password) body.password = form.password;
        body.clearPassword = form.clearPassword;
        const result = await smtpRequest('/api/admin/smtp', { method: 'PUT', body: JSON.stringify(body) });
        form.password = '';
        form.clearPassword = false;
        applyState(result);
        setStatus('success', result.message || '发件设置已保存。');
      } catch (error) { setStatus('error', error.message); }
      finally { saving.value = false; }
    }
    async function sendTest() {
      const to = testTo.value.trim();
      if (!to) { setStatus('error', '请先填写测试收件邮箱。'); return; }
      testing.value = true;
      setStatus('info', '正在发送测试邮件...');
      try {
        const result = await smtpRequest('/api/admin/smtp/test', { method: 'POST', body: JSON.stringify({ to }) });
        setStatus('success', result.message || '测试邮件已发送。');
      } catch (error) { setStatus('error', error.message); }
      finally { testing.value = false; }
    }

    function field(id, label, key, opts = {}) {
      return html`<label class=${'adm-field' + (opts.wide ? ' is-wide' : '')}>
        <span class="adm-label">${label}</span>
        <input class=${'adm-input' + (opts.mono === false ? '' : ' is-mono')} id=${id} type=${opts.type || 'text'} placeholder=${opts.placeholder || null}
          autocomplete=${opts.autocomplete || null} min=${opts.min ?? null} max=${opts.max ?? null}
          value=${form[key]} onInput=${event => { form[key] = event.target.value; }} />
        ${opts.hint !== undefined ? html`<span class="adm-hint" id=${opts.hintId || null}>${opts.hint}</span>` : null}
      </label>`;
    }

    return () => html`<section class="adm-page" data-page="smtp">
      <${PageHead} title=${props.title} />
      <${StatusBar} status=${status} />
      <div class="adm-cols">
        <form class="adm-card" id="smtpForm" onSubmit=${save}>
          <div class="adm-card-head"><h2 class="adm-card-title">服务器与凭据</h2><span class="napi-badge">TLS / STARTTLS</span></div>
          <div class="adm-card-section">
            <p class="adm-hint is-lead">443 / 465 端口使用隐式 TLS，其余端口使用 STARTTLS。</p>
            <div class="adm-grid-2">
              ${field('hostInput', 'SMTP 主机', 'host', { placeholder: 'mail.smtp2go.com' })}
              ${field('portInput', '端口', 'port', { type: 'number', placeholder: '443', min: 1, max: 65535 })}
              ${field('userInput', '用户名', 'user', { autocomplete: 'off' })}
              ${field('fromInput', '发件地址（MAIL_FROM）', 'from', { mono: false, placeholder: 'VaultSSO <no-reply@yourdomain.com>' })}
              ${field('passwordInput', 'SMTP 密码', 'password', { wide: true, type: 'password', autocomplete: 'new-password', placeholder: '留空表示不修改已保存的密码', hintId: 'passwordHint',
                hint: !active.loaded ? '' : active.hasPassword ? '已保存密码。填写新值将覆盖，留空保持不变。' : '尚未设置密码，填写后才会真正通过 SMTP 发信。' })}
            </div>
            <label class="adm-check">
              <input class="adm-checkbox" id="clearPassword" type="checkbox" checked=${form.clearPassword} onChange=${event => { form.clearPassword = event.target.checked; }} />
              <span>清除已保存的密码</span>
            </label>
          </div>
          <div class="adm-card-foot is-end">
            <button class="adm-btn is-primary" id="saveBtn" type="submit" disabled=${saving.value}>${icon('save')}保存</button>
          </div>
        </form>
        <div class="adm-stack">
          <div class="adm-card">
            <div class="adm-card-head"><h2 class="adm-card-title">当前生效</h2></div>
            <dl class="adm-setting-list">
              <div><dt>主机</dt><dd class="is-mono" id="stateHost">${!active.loaded ? '-' : active.host ? `主机：${active.host}:${active.port}` : '未配置 SMTP 主机'}</dd></div>
              <div><dt>用户名</dt><dd class="is-mono" id="stateUser">${!active.loaded ? '-' : active.user ? `用户名：${active.user}` : '未配置用户名'}</dd></div>
              <div><dt>密码</dt><dd id="statePassword">${!active.loaded ? '-' : active.hasPassword ? '密码：已保存（不回显）' : '密码：未设置'}</dd></div>
            </dl>
          </div>
          <div class="adm-card">
            <div class="adm-card-head"><h2 class="adm-card-title">发送测试邮件</h2></div>
            <div class="adm-card-section">
              <label class="adm-field"><span class="adm-label">收件邮箱</span>
                <input class="adm-input" id="testToInput" type="email" placeholder="you@example.com" value=${testTo.value} onInput=${event => { testTo.value = event.target.value; }} /></label>
              <button class="adm-btn is-block" id="testBtn" type="button" disabled=${testing.value} onClick=${sendTest}>${icon('send')}发送测试邮件</button>
            </div>
          </div>
        </div>
      </div>
    </section>`;
  }
};
