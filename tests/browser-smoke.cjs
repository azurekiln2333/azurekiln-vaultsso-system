const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { chromium } = require('playwright-core');
const { createFixture } = require('./support/fixture');

// Account-first login: the primary action advances from account entry to the password step.
async function continueToPassword(page) {
  await page.locator('#loginForm button[type=submit]').click();
  await page.waitForFunction(() => {
    const field = document.querySelector('#loginForm input[name=password]');
    return Boolean(field) && !field.disabled && field.getBoundingClientRect().width > 1;
  }, null, { timeout: 15000 });
}

async function settle(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

function adminEndpoint(name, canonical) {
  if (name === 'user') return `/api/users/${canonical.split('/').at(-1)}`;
  if (name === 'security') {
    if (canonical.endsWith('/captcha')) return '/api/admin/turnstile';
    if (canonical.endsWith('/phone')) return '/api/admin/phone-auth';
    return '/api/admin/security';
  }
  return { users: '/api/users', apps: '/api/clients', bindings: '/api/admin/account-bindings',
    tokens: '/api/tokens', smtp: '/api/admin/smtp' }[name];
}

async function waitAdminReady(page, name, payload) {
  await page.locator(`main#adminMain[data-admin-route="${name}"]`).waitFor({ state: 'visible' });
  await page.waitForFunction(({ name, payload }) => {
    switch (name) {
      case 'users': return document.querySelectorAll('#userTableBody tr[data-user-id]').length === Math.min(payload.length, 50)
        && document.getElementById('refreshBtn')?.disabled === false;
      case 'user': return document.getElementById('detailId')?.textContent === payload.user.id
        && document.getElementById('emailInput')?.value === payload.user.email;
      case 'apps': return Boolean(document.querySelector('#clientGrid [data-client-id]'))
        && !document.querySelector('#clientGrid .is-loading') && document.getElementById('refreshBtn')?.disabled === false;
      case 'bindings': return document.getElementById('bindingsAccounts')?.tagName === 'TBODY'
        && !document.querySelector('#bindingsAccounts .is-loading') && document.getElementById('bindingsRefresh')?.disabled === false
        && document.querySelectorAll('#bindingsAccounts a[href^="/admin/users/"]').length === Math.min(payload.accounts.length, 20);
      case 'tokens': return Boolean(document.querySelector('#tokenTableBody tr'))
        && !document.querySelector('#tokenTableBody .is-loading') && document.getElementById('refreshBtn')?.disabled === false;
      case 'smtp': return document.getElementById('hostInput')?.value === (payload.host || '')
        && document.getElementById('userInput')?.value === (payload.user || '')
        && document.getElementById('statePassword')?.textContent !== '-';
      case 'security': {
        const tab = document.querySelector('a[data-tab][aria-selected="true"]')?.dataset.tab;
        if (tab === 'captcha') return document.getElementById('turnstileSiteKey')?.value === (payload.siteKey || '')
          && Boolean(document.getElementById('turnstileSecretHint')?.textContent);
        if (tab === 'phone') return document.getElementById('phoneAuthAccessKeyId')?.value === (payload.accessKeyId || '')
          && document.getElementById('phoneAuthReadiness')?.textContent.trim() !== '加载中';
        return document.getElementById('captchaLogin')?.checked === Boolean(payload.captchaLogin)
          && document.getElementById('totpAllowed')?.checked === Boolean(payload.totpAllowed);
      }
      default: return false;
    }
  }, { name, payload });
  await settle(page);
}

async function openAdminPage(page, fixture, entry, canonical, name) {
  const endpoint = adminEndpoint(name, canonical);
  const loaded = page.waitForResponse(response => new URL(response.url()).pathname === endpoint && response.request().method() === 'GET');
  const response = await page.goto(fixture.baseUrl + entry);
  assert.equal(response.status(), 200, `${entry}: the guarded entry still serves HTTP 200`);
  await page.waitForURL(url => url.pathname === canonical && !url.search && !url.hash);
  const dataResponse = await loaded;
  assert.equal(dataResponse.status(), 200, `${entry}: page data loads`);
  const payload = await dataResponse.json();
  await waitAdminReady(page, name, payload);
  // Security mounts several independent readers; drain them before the next direct
  // entry so its response waiter cannot consume a prior document's late request.
  await page.waitForLoadState('networkidle');
  assert.equal(new URL(page.url()).pathname, canonical, `${entry}: canonical History-API path`);
  assert.equal(new URL(page.url()).hash, '', `${entry}: no hash routing`);
  return payload;
}

async function checkAdminShell(page, fixture, admin, artifacts) {
  await openAdminPage(page, fixture, '/admin/users', '/admin/users', 'users');
  assert.equal(await page.locator('#adminFrame').count(), 0, 'the admin content is not an iframe');
  const token = `admin-smoke-${Date.now()}`;
  await page.evaluate(value => { window.__adminSmokeDocument = value; }, token);
  const documents = [];
  const onRequest = request => {
    if (request.isNavigationRequest() && request.resourceType() === 'document') documents.push(request.url());
  };
  page.on('request', onRequest);

  await page.waitForFunction(name => document.getElementById('adminAccountName')?.textContent === name, admin.name || admin.username);
  await page.locator('#adminAccountBtn').click();
  await page.locator('#adminAccountMenu').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#adminAccountBtn').getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('#adminAccountMenuEmail').innerText(), admin.email);
  assert.equal(await page.locator('#adminAccountMenu a[href="/profile"]').count(), 1);
  assert.equal(await page.locator('#adminAccountMenu a[href="/oauth2/logout"]').count(), 1);
  await page.keyboard.press('Escape');
  await page.locator('#adminAccountMenu').waitFor({ state: 'detached' });
  assert.equal(await page.locator('#adminAccountBtn').getAttribute('aria-expanded'), 'false');
  await page.locator('#adminAccountBtn').click();
  await page.locator('#adminAccountMenu').waitFor({ state: 'visible' });
  await page.locator('#adminMain h1').click();
  await page.locator('#adminAccountMenu').waitFor({ state: 'detached' });

  const sidebarWidth = await page.locator('#adminSidebar').evaluate(node => node.getBoundingClientRect().width);
  await page.locator('[data-admin-collapse]').click();
  await page.waitForFunction(width => document.querySelector('.adm-app')?.classList.contains('is-collapsed')
    && document.getElementById('adminSidebar').getBoundingClientRect().width < width - 20, sidebarWidth);
  assert.equal(await page.evaluate(() => localStorage.getItem('admin_sidebar_collapsed')), '1', 'desktop collapse is persisted');
  await page.screenshot({ path: path.join(artifacts, 'admin-shell-desktop-collapsed.png'), fullPage: true });
  await page.locator('[data-admin-collapse]').click();
  await page.waitForFunction(width => !document.querySelector('.adm-app')?.classList.contains('is-collapsed')
    && Math.abs(document.getElementById('adminSidebar').getBoundingClientRect().width - width) < 1, sidebarWidth);

  await page.locator('[data-language-switch="en"]').click();
  await page.waitForFunction(() => document.querySelector('#adminMain h1')?.textContent === 'Users'
    && document.querySelector('[data-language-switch="en"]')?.getAttribute('aria-pressed') === 'true');
  assert.equal(await page.locator('[data-nav-id="users"] .adm-nav-label').innerText(), 'Users');
  await page.locator('[data-language-switch="zh-TW"]').click();
  await page.waitForFunction(() => window.VaultI18n.getLanguage() === 'zh-TW'
    && document.querySelector('[data-language-switch="zh-TW"]')?.getAttribute('aria-pressed') === 'true');
  await page.locator('[data-language-switch="zh"]').click();
  await page.waitForFunction(() => document.querySelector('#adminMain h1')?.textContent === '用户管理');

  await page.locator('a[data-nav-id="apps"]').click();
  await page.waitForURL(url => url.pathname === '/admin/apps');
  await page.locator('main#adminMain[data-admin-route="apps"] #clientGrid [data-client-id]').first().waitFor();
  assert.equal(await page.locator('a[data-nav-id="apps"]').getAttribute('aria-current'), 'page');
  await page.locator('a[data-nav-id="users"]').click();
  await page.locator('main#adminMain[data-admin-route="users"] #userTableBody tr[data-user-id]').first().waitFor();
  await page.goBack();
  await page.waitForURL(url => url.pathname === '/admin/apps');
  await page.locator('main#adminMain[data-admin-route="apps"] #clientGrid [data-client-id]').first().waitFor();
  await page.goForward();
  await page.waitForURL(url => url.pathname === '/admin/users');
  await page.locator('main#adminMain[data-admin-route="users"] #userTableBody tr[data-user-id]').first().waitFor();
  await page.screenshot({ path: path.join(artifacts, 'admin-shell-desktop.png'), fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-admin-collapse]').click();
  await page.waitForFunction(() => document.getElementById('adminSidebar')?.classList.contains('is-open')
    && document.getElementById('adminOverlay')?.classList.contains('is-open'));
  await page.screenshot({ path: path.join(artifacts, 'admin-shell-mobile-drawer.png'), fullPage: true });
  const bindingsLoaded = page.waitForResponse(response => new URL(response.url()).pathname === '/api/admin/account-bindings'
    && response.request().method() === 'GET');
  await page.locator('a[data-nav-id="bindings"]').click();
  await page.waitForURL(url => url.pathname === '/admin/bindings');
  const bindingsResponse = await bindingsLoaded;
  assert.equal(bindingsResponse.status(), 200, 'client-side bindings navigation loads its data');
  await waitAdminReady(page, 'bindings', await bindingsResponse.json());
  await page.waitForFunction(() => !document.getElementById('adminSidebar')?.classList.contains('is-open')
    && !document.getElementById('adminOverlay')?.classList.contains('is-open'));
  await page.locator('[data-admin-collapse]').click();
  await page.waitForFunction(() => document.getElementById('adminOverlay')?.classList.contains('is-open'));
  await page.locator('#adminOverlay').click({ position: { x: 380, y: 400 } });
  await page.waitForFunction(() => !document.getElementById('adminSidebar')?.classList.contains('is-open'));
  await page.locator('[data-admin-collapse]').click();
  await page.locator('a[data-nav-id="users"]').click();
  await page.locator('main#adminMain[data-admin-route="users"] #userTableBody tr[data-user-id]').first().waitFor();
  await settle(page);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'the mobile admin shell fits the viewport');
  await page.screenshot({ path: path.join(artifacts, 'admin-shell-mobile.png'), fullPage: true });
  assert.equal(new URL(page.url()).hash, '', 'client-side shell navigation keeps hash-free URLs');
  assert.equal(await page.evaluate(() => window.__adminSmokeDocument), token, 'shell navigation, back/forward and language switching keep the same document');
  assert.deepEqual(documents, [], 'shell navigation does not request another HTML document');
  page.off('request', onRequest);
  await page.setViewportSize({ width: 1440, height: 1000 });
}

async function checkSmtpErrors(page, fixture) {
  const endpoint = '**/api/admin/smtp/test';
  const cases = [
    { status: 502, contentType: 'text/html', body: '<html><title>502 Bad Gateway</title><body>nginx</body></html>', expected: /网关/ },
    { status: 504, contentType: 'text/html', body: '<html><title>504 Gateway Timeout</title></html>', expected: /超时/ },
    { status: 503, contentType: 'text/plain', body: 'upstream connection refused', expected: /upstream connection refused/ },
    { status: 429, contentType: 'text/plain', body: '', expected: /过于频繁/ },
    { status: 404, contentType: 'text/html', body: '<html>Cannot POST /api/admin/smtp/test</html>', expected: /接口不存在/ },
    { status: 500, contentType: 'application/json', body: '{broken', expected: /服务器/ },
    { status: 502, contentType: 'application/json', body: JSON.stringify({ error_description: { message: 'invalid shape' } }), expected: /网关/ },
    { status: 200, contentType: 'text/html', body: '<html><body>Sign in</body></html>', expected: /响应异常/ },
    { status: 200, contentType: 'application/json', body: '', expected: /响应异常/ },
    { status: 200, contentType: 'application/json', body: 'null', expected: /响应异常/ },
    { status: 200, contentType: 'application/json', body: '[]', expected: /响应异常/ }
  ];
  async function sendTest() {
    const completed = page.waitForResponse(response => new URL(response.url()).pathname === '/api/admin/smtp/test'
      && response.request().method() === 'POST');
    await page.locator('#testBtn').click();
    await (await completed).finished();
    await page.waitForFunction(() => document.getElementById('testBtn')?.disabled === false
      && !document.getElementById('statusBar')?.textContent.includes('正在发送'));
    await settle(page);
  }
  await page.locator('#testToInput').fill('smtp-errors@example.test');
  await settle(page);
  for (const scenario of cases) {
    const { expected, ...response } = scenario;
    await page.route(endpoint, route => route.fulfill(response));
    await sendTest();
    const message = await page.locator('#statusBar').innerText();
    assert.match(message, new RegExp(`HTTP ${scenario.status}`), 'SMTP failure retains the HTTP status');
    assert.match(message, expected);
    assert.doesNotMatch(message, /JSON|SyntaxError|unexpected|<html|\[object Object\]/i);
    assert.match(await page.locator('#statusBar').getAttribute('class'), /admin-status-error/);
    await page.unroute(endpoint);
  }

  await page.route(endpoint, route => route.abort('failed'));
  const failed = page.waitForEvent('requestfailed', { predicate: request => new URL(request.url()).pathname === '/api/admin/smtp/test' });
  await page.locator('#testBtn').click();
  await failed;
  await page.waitForFunction(() => document.getElementById('testBtn')?.disabled === false
    && document.getElementById('statusBar')?.textContent.includes('网络请求失败'));
  assert.match(await page.locator('#statusBar').innerText(), /网络请求失败/);
  await page.unroute(endpoint);

  // Exercise the actual backend error contract and a successful retry, without external SMTP.
  fixture.failNextMail(new Error('Invalid login: 535 Authentication failed <smtp-error>'));
  await sendTest();
  assert.match(await page.locator('#statusBar').innerText(), /发送失败：Invalid login: 535 Authentication failed <smtp-error>/);
  assert.equal(await page.locator('#statusBar smtp-error').count(), 0, 'SMTP errors are rendered as text');
  await sendTest();
  assert.match(await page.locator('#statusBar').innerText(), /测试邮件已发送到 smtp-errors@example.test/);
  assert.match(await page.locator('#statusBar').getAttribute('class'), /admin-status-success/);

  // HTML authentication failures must be handled before attempting to parse the body.
  await page.route('**/oauth2/authorize', route => route.fulfill({ contentType: 'text/html', body: 'Please sign in' }));
  await page.route(endpoint, route => route.fulfill({ status: 401, contentType: 'text/html', body: '<html>Unauthorized</html>' }));
  await page.locator('#testBtn').click();
  await page.waitForURL('**/oauth2/authorize');
  await page.unroute(endpoint);
  await page.unroute('**/oauth2/authorize');
  await openAdminPage(page, fixture, '/smtp.html', '/admin/smtp', 'smtp');
  await page.locator('#testToInput').waitFor({ state: 'visible' });
  await page.locator('#testToInput').fill('smtp-errors@example.test');
  await settle(page);
  await page.route(endpoint, route => route.fulfill({ status: 403, contentType: 'text/html', body: '<html>Forbidden</html>' }));
  await page.locator('#testBtn').click();
  await page.waitForURL('**/oauth2/error?error=access_denied');
  await page.unroute(endpoint);
}

async function main() {
  const reservation = net.createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  process.env.PUBLIC_BASE_URL = `http://127.0.0.1:${port}`;
  process.env.COOKIE_SECURE = 'false';
  const f = await createFixture({ port });
  let browser;
  try {
    const admin = await f.user('admin');
    await f.client();
    browser = await chromium.launch({
      ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : { channel: 'chrome' }),
      headless: true, args: ['--disable-background-networking']
    });
    const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 1000 } });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === f.baseUrl ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    const errors = [];
    const blockedScripts = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (/violates.*script-src|Refused to execute.*script/i.test(message.text())) blockedScripts.push(message.text());
    });
    await page.goto(`${f.baseUrl}/oauth2/authorize`);
    await page.locator('#loginForm input[name=username]').fill(admin.username);
    await continueToPassword(page);
    await page.locator('#loginForm input[name=password]').fill(admin.clearPassword);
    await page.locator('#loginForm button[type=submit]').click();
    await page.waitForURL('**/profile');
    assert.ok(await page.locator('body').innerText());
    const artifacts = path.resolve(__dirname, '..', '.artifacts');
    fs.mkdirSync(artifacts, { recursive: true });
    const legacyEntries = [
      ['/admin', '/admin/users', 'users'],
      ['/admin.html', '/admin/users', 'users'],
      ['/apps.html', '/admin/apps', 'apps'],
      ['/users.html', '/admin/users', 'users'],
      ['/account-bindings.html', '/admin/bindings', 'bindings'],
      ['/tokens.html', '/admin/tokens', 'tokens'],
      ['/security.html', '/admin/security', 'security'],
      ['/security.html#phone-auth', '/admin/security/phone', 'security'],
      ['/smtp.html', '/admin/smtp', 'smtp'],
      [`/user.html?id=${encodeURIComponent(admin.id)}`, `/admin/users/${encodeURIComponent(admin.id)}`, 'user']
    ];
    for (const [entry, canonical, name] of legacyEntries) await openAdminPage(page, f, entry, canonical, name);
    for (const [canonical, name] of [
      ['/admin/users', 'users'], ['/admin/apps', 'apps'], ['/admin/bindings', 'bindings'],
      ['/admin/tokens', 'tokens'], ['/admin/security', 'security'], ['/admin/security/phone', 'security'],
      ['/admin/security/captcha', 'security'], ['/admin/smtp', 'smtp'], [`/admin/users/${encodeURIComponent(admin.id)}`, 'user']
    ]) await openAdminPage(page, f, canonical, canonical, name);
    const docs = await page.goto(`${f.baseUrl}/api-docs.html`);
    assert.equal(docs.status(), 200, '/api-docs.html');
    await page.locator('#docsContent [data-docs-section]').first().waitFor({ state: 'visible' });
    await checkAdminShell(page, f, admin, artifacts);

    await openAdminPage(page, f, '/admin/security/captcha', '/admin/security/captcha', 'security');
    assert.equal(await page.locator('a[data-tab="captcha"]').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#phoneAuthH5Enabled').count(), 0, 'inactive security tabs are not in the DOM');
    await page.locator('#turnstileSiteKey').fill('browser-site-key');
    await page.locator('#turnstileSecretKey').fill('browser-secret-key');
    async function saveTurnstile() {
      const saved = page.waitForResponse(response => new URL(response.url()).pathname === '/api/admin/turnstile'
        && response.request().method() === 'PUT');
      const reloaded = page.waitForResponse(response => new URL(response.url()).pathname === '/api/admin/turnstile'
        && response.request().method() === 'GET');
      await page.locator('#saveTurnstileBtn').click();
      assert.equal((await saved).status(), 200);
      assert.equal((await reloaded).status(), 200);
      await page.waitForFunction(() => document.getElementById('saveTurnstileBtn')?.disabled === false
        && document.getElementById('statusBar')?.textContent.includes('Turnstile 设置已保存，重启后仍然生效'));
      await settle(page);
    }
    await saveTurnstile();
    const turnstileReload = page.waitForResponse(response => new URL(response.url()).pathname === '/api/admin/turnstile'
      && response.request().method() === 'GET');
    await page.reload();
    const turnstileResponse = await turnstileReload;
    assert.equal(turnstileResponse.status(), 200);
    await waitAdminReady(page, 'security', await turnstileResponse.json());
    assert.equal(await page.locator('#turnstileSiteKey').inputValue(), 'browser-site-key');
    assert.equal(await page.locator('#turnstileSecretKey').inputValue(), '');
    await page.locator('#clearTurnstile').check();
    await settle(page);
    await saveTurnstile();

    await openAdminPage(page, f, '/smtp.html', '/admin/smtp', 'smtp');
    await page.locator('#hostInput').fill('smtp.browser.test');
    await page.locator('#passwordInput').fill('browser-smtp-password');
    const smtpSaved = page.waitForResponse(response => new URL(response.url()).pathname === '/api/admin/smtp'
      && response.request().method() === 'PUT');
    await page.locator('#saveBtn').click();
    assert.equal((await smtpSaved).status(), 200);
    await page.getByText('发件设置已保存，重启后仍然生效').waitFor();
    await page.waitForFunction(() => document.getElementById('saveBtn')?.disabled === false);
    const smtpReload = page.waitForResponse(response => new URL(response.url()).pathname === '/api/admin/smtp'
      && response.request().method() === 'GET');
    await page.reload();
    const smtpResponse = await smtpReload;
    assert.equal(smtpResponse.status(), 200);
    await waitAdminReady(page, 'smtp', await smtpResponse.json());
    assert.equal(await page.locator('#hostInput').inputValue(), 'smtp.browser.test');
    assert.equal(await page.locator('#passwordInput').inputValue(), '');
    assert.match(await page.locator('#passwordHint').innerText(), /已保存密码/);
    await checkSmtpErrors(page, f);
    assert.deepEqual(errors, [], 'All browser modules should execute without errors');
    assert.deepEqual(blockedScripts, [], 'Application scripts must be compatible with the production CSP');

    f.pool.settings.push({ setting_key: 'captcha_login', setting_value: 'true' });
    await context.clearCookies();
    await page.goto(`${f.baseUrl}/oauth2/authorize`);
    assert.equal(await page.locator('#loginForm [data-captcha-group]').isVisible(), false);
    await page.locator('#loginForm input[name=username]').fill(admin.username);
    await continueToPassword(page);
    await page.locator('#loginForm input[name=password]').fill(admin.clearPassword);
    await page.locator('#loginForm button[type=submit]').click();
    await page.locator('#loginForm [data-captcha-box] img').waitFor();
    const image = await page.locator('#loginForm [data-captcha-box] img').getAttribute('src');
    assert.ok(image.startsWith('data:image/png;base64,'));
    await page.locator('#loginForm input[name=password]').fill(admin.clearPassword);
    await page.locator('#loginForm input[name=captcha_code]').fill(f.captchaAnswers.at(-1));
    await page.locator('#loginForm button[type=submit]').click();
    await page.waitForURL('**/profile');
    await page.locator('#avatarEditBtn').click();
    assert.equal(await page.locator('#profileModal').isVisible(), true);
    await page.locator('#profileModal [data-close-modal]').first().click();
    await page.locator('.profile-language-menu summary').click();
    await page.locator('[data-language-switch="en"]').click();
    assert.equal(await page.locator('.profile-navigation a').first().innerText(), 'Profile');
    await page.locator('.profile-language-menu summary').click();
    await page.locator('[data-language-switch="zh"]').click();
    assert.deepEqual(errors, []);
    await page.screenshot({ path: path.join(artifacts, 'security-profile.png'), fullPage: true });
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Profile fits the ${width}px viewport`);
      if (width === 390) await page.screenshot({ path: path.join(artifacts, 'security-profile-mobile.png'), fullPage: true });
    }
    assert.deepEqual(errors, [], 'All browser modules should execute without errors');
    assert.deepEqual(blockedScripts, [], 'Application scripts must remain compatible with the production CSP');
    console.log('Browser checks passed: login, CAPTCHA, profile, legacy and clean SPA admin routes, client-side navigation/back, shell controls and local CSP-compatible scripts');
  } finally {
    if (browser) await browser.close();
    await f.close();
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
