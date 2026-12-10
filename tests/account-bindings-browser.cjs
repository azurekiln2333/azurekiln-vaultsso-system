const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { chromium } = require('playwright-core');
const { createFixture } = require('./support/fixture');
const ExternalIdentityModel = require('../models/ExternalIdentity');
const OidcProviderModel = require('../models/OidcProvider');

// Account-first login: the primary action advances from account entry to the password step.
async function continueToPassword(page) {
  await page.locator('#loginForm button[type=submit]').click();
  await page.waitForFunction(() => {
    const field = document.querySelector('#loginForm input[name=password]');
    return Boolean(field) && !field.disabled && field.getBoundingClientRect().width > 1;
  }, null, { timeout: 15000 });
}

async function main() {
  const reservation = net.createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  process.env.PUBLIC_BASE_URL = `http://127.0.0.1:${port}`;
  process.env.COOKIE_SECURE = 'false';
  const fixture = await createFixture({ port });
  let browser;
  try {
    const admin = await fixture.user('admin');
    const target = await fixture.user();
    await fixture.User.update(target.id, { name: 'Phone verification target', phoneCountryCode: '86', phoneNumber: '13700137000' });
    await fixture.User.update(admin.id, { name: 'Browser verification' });
    browser = await chromium.launch({
      ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : { channel: 'chrome' }),
      headless: true, args: ['--disable-background-networking']
    });
    // These assertions use Simplified Chinese; i18n follows the browser locale.
    const context = await browser.newContext({ locale: 'zh-CN' });
    await context.route('**/*', route => new URL(route.request().url()).origin === fixture.baseUrl ? route.continue() : route.abort());
    const page = await context.newPage();
    async function settle() {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    }
    async function openUser(entry, account, phone, { reload = false } = {}) {
      const loaded = page.waitForResponse(response =>
        new URL(response.url()).pathname === `/api/users/${encodeURIComponent(account.id)}`
          && response.request().method() === 'GET');
      const document = reload ? await page.reload() : await page.goto(fixture.baseUrl + entry);
      assert.equal(document.status(), 200, 'the user detail entry serves the SPA');
      await page.waitForURL(url => url.pathname === `/admin/users/${encodeURIComponent(account.id)}` && !url.hash);
      await page.locator('main#adminMain[data-admin-route="user"]').waitFor({ state: 'visible' });
      const response = await loaded;
      assert.equal(response.status(), 200, 'the detail data loads successfully');
      assert.equal((await response.json()).user.id, account.id);
      // The ID/username prove applyUser has run, even when the expected phone is empty
      // (the blank form rendered before the GET completes is not a loaded empty phone).
      await page.waitForFunction(({ id, username, phone }) =>
        document.getElementById('detailId')?.textContent === id
          && document.getElementById('detailUsername')?.textContent === username
          && document.getElementById('phoneInput')?.value === phone,
      { id: account.id, username: account.username, phone });
      await settle();
    }
    async function saveUser() {
      const saved = page.waitForResponse(response =>
        /\/api\/users\/[^/?]+$/.test(new URL(response.url()).pathname) && response.request().method() === 'PUT');
      await settle();
      await page.locator('#saveBtn').click();
      const response = await saved;
      assert.equal(response.status(), 200, 'admin user save succeeds');
      const { user } = await response.json();
      await page.waitForFunction(({ id, phone, verified }) =>
        document.getElementById('saveBtn')?.disabled === false
          && document.getElementById('detailId')?.textContent === id
          && document.getElementById('phoneInput')?.value === phone
          && document.getElementById('phoneVerifiedInput')?.checked === verified
          && document.getElementById('statusBar')?.textContent.includes('已保存'),
      { id: user.id, phone: user.phoneNationalNumber || '', verified: Boolean(user.phoneVerified) });
      await settle();
    }
    async function openBindings({ reload = false } = {}) {
      const loaded = page.waitForResponse(response =>
        new URL(response.url()).pathname === '/api/admin/account-bindings' && response.request().method() === 'GET');
      const document = reload ? await page.reload() : await page.goto(`${fixture.baseUrl}/account-bindings.html`);
      assert.equal(document.status(), 200, 'the legacy bindings entry still serves the SPA');
      await page.waitForURL(url => url.pathname === '/admin/bindings' && !url.search && !url.hash);
      await page.locator('main#adminMain[data-admin-route="bindings"]').waitFor({ state: 'visible' });
      const response = await loaded;
      assert.equal(response.status(), 200);
      const body = await response.json();
      await page.waitForFunction(count => document.getElementById('bindingsAccounts')?.tagName === 'TBODY'
        && document.getElementById('bindingsRefresh')?.disabled === false
        && !document.querySelector('#bindingsAccounts .is-loading')
        && document.querySelectorAll('#bindingsAccounts a[href^="/admin/users/"]').length === count,
      body.accounts.length);
      await settle();
    }
    async function expandAccount(id) {
      const summary = page.locator('#bindingsAccounts > tr').filter({ has: page.locator(`a[href="/admin/users/${encodeURIComponent(id)}"]`) });
      assert.equal(await summary.count(), 1, 'the requested account has one summary row');
      const button = summary.locator('button[aria-expanded]');
      if (await button.getAttribute('aria-expanded') !== 'true') await summary.getByRole('button', { name: '详情' }).click();
      await settle();
      assert.equal(await button.getAttribute('aria-expanded'), 'true');
      const details = summary.locator('xpath=following-sibling::tr[1]');
      assert.match(await details.getAttribute('class'), /adm-detail-row/);
      await details.waitFor({ state: 'visible' });
      return details;
    }
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.goto(`${fixture.baseUrl}/oauth2/authorize`);
    await page.locator('#loginForm input[name=username]').fill(admin.username);
    await continueToPassword(page);
    await page.locator('#loginForm input[name=password]').fill(admin.clearPassword);
    await page.locator('#loginForm button[type=submit]').click();
    await page.waitForURL('**/profile');
    await page.waitForFunction(() => {
      const refresh = document.getElementById('applicationsRefresh');
      const status = document.getElementById('applicationsStatus');
      return refresh && !refresh.disabled && status && !status.textContent.includes('加载');
    });
    let pendingApplicationsRequest;
    let markHeld;
    const held = new Promise(resolve => { markHeld = resolve; });
    await context.route('**/api/account/applications', route => {
      if (!pendingApplicationsRequest) { pendingApplicationsRequest = route; markHeld(); return; }
      return route.continue();
    });
    await page.locator('#applicationsRefresh').click();
    await held;
    await page.locator('#editPhoneBtn').click();
    assert.equal(await page.locator('#phoneUnbindBtn').isVisible(), false, 'Unbound account has no unbind action');
    await page.locator('#profilePhoneCountryInput').fill('+86');
    await page.locator('#profilePhoneInput').fill('13800138000');
    await context.route('**/api/profile', route => route.request().method() === 'PUT'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error_key: 'profile.phone.save_failed' }) })
      : route.continue());
    await page.locator('#phoneModalSubmit').click();
    await page.locator('#phoneModalError').waitFor({ state: 'visible' });
    assert.ok((await page.locator('#phoneModalError').innerText()).includes('保存未生效'));
    assert.equal(await page.locator('#phoneModal').isVisible(), true, 'Failed save keeps the editable phone modal open');
    assert.equal((await fixture.User.findById(admin.id)).phone_e164, null);
    await context.unroute('**/api/profile');
    await page.locator('#phoneModalSubmit').click();
    await page.locator('#phoneModal').waitFor({ state: 'hidden' });
    assert.ok(pendingApplicationsRequest);
    await pendingApplicationsRequest.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error_description: '应用记录请求已失效' }) });
    await page.waitForFunction(() => document.getElementById('applicationsStatus').textContent.includes('应用记录请求已失效'));
    assert.ok(page.url().endsWith('/profile'), 'An old background request cannot redirect a renewed phone-edit session');
    await context.unroute('**/api/account/applications');
    await page.reload();
    await page.waitForFunction(() => document.getElementById('phoneValue').textContent.includes('8000'));
    assert.equal((await fixture.User.findById(admin.id)).phone_e164, '+8613800138000');
    assert.equal((await fixture.User.findById(admin.id)).phone_verified, false);

    const artifacts = path.resolve(__dirname, '..', '.artifacts');
    fs.mkdirSync(artifacts, { recursive: true });
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await page.locator('#editPhoneBtn').click();
      await page.screenshot({ path: path.join(artifacts, `phone-modal-${viewport.width}.png`), animations: 'disabled' });
      const bounds = await page.locator('#phoneModal .modal-card').boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= viewport.width + 1, 'Phone modal fits viewport');
      await page.locator('[data-close-modal="phoneModal"]').first().click();
    }

    await openUser(`/user.html?id=${encodeURIComponent(admin.id)}#phoneInput`, admin, '13800138000');
    assert.equal(new URL(page.url()).searchParams.get('focus'), 'phone', 'the legacy phone anchor becomes a clean focus query');
    await page.locator('#phoneInput').fill('13600136000');
    const phoneSubmission = page.waitForRequest(request => request.url().endsWith(`/api/users/${admin.id}`) && request.method() === 'PUT');
    await saveUser();
    const submitted = (await phoneSubmission).postDataJSON();
    assert.equal(submitted.phoneCountryCode, '+86');
    assert.equal(submitted.phoneNumber, '13600136000');
    await openUser('', admin, '13600136000', { reload: true });
    assert.equal((await fixture.User.findById(admin.id)).phone_e164, '+8613600136000');

    await openUser(`/user.html?id=${encodeURIComponent(target.id)}#phoneInput`, target, '13700137000');
    assert.equal(new URL(page.url()).pathname, `/admin/users/${encodeURIComponent(target.id)}`, `Unexpected admin navigation: ${page.url()}`);
    assert.equal(new URL(page.url()).searchParams.get('focus'), 'phone');
    await page.waitForFunction(() => document.activeElement?.id === 'phoneInput');

    // Phone verified checkbox mirrors the saved value and cannot carry the old verification onto a new number.
    assert.equal(await page.locator('#phoneVerifiedInput').isVisible(), true, 'Phone verified checkbox is rendered beside Email verified');
    assert.equal(await page.locator('#phoneVerifiedInput').isChecked(), false, 'A new number starts unverified even though this account previously had no verification');
    assert.equal(await page.locator('#phoneVerifiedInput').isDisabled(), false, 'A bound number allows the verification checkbox');
    await page.locator('#phoneInput').fill('13900139000');
    await settle();
    assert.equal(await page.locator('#phoneVerifiedInput').isChecked(), false, 'Editing the number keeps the checkbox clear');
    await page.locator('#phoneVerifiedInput').check();
    await settle();
    const verifiedSubmission = page.waitForRequest(request => request.url().endsWith(`/api/users/${target.id}`) && request.method() === 'PUT');
    await saveUser();
    const verifiedBody = (await verifiedSubmission).postDataJSON();
    assert.equal(verifiedBody.phoneVerified, true, 'The form submits the admin phone verification intent');
    assert.equal(verifiedBody.phoneNumber, '13900139000');
    const verifiedRecord = await fixture.User.findById(target.id);
    assert.equal(verifiedRecord.phone_verified, true, 'Checking the box verifies the saved number');
    const verifiedAt = verifiedRecord.phone_verified_at;
    assert.ok(verifiedAt, 'Verification records a timestamp');
    await openUser('', target, '13900139000', { reload: true });
    assert.equal(await page.locator('#phoneVerifiedInput').isChecked(), true, 'Reload shows the persisted verification');
    // Resubmitting the unchanged verified number keeps its timestamp.
    await saveUser();
    assert.equal(String((await fixture.User.findById(target.id)).phone_verified_at), String(verifiedAt), 'Unchanged verified number keeps its timestamp');

    // Editing the number resets the displayed verification so it cannot silently carry over.
    await page.locator('#phoneInput').fill('13900139001');
    await settle();
    assert.equal(await page.locator('#phoneVerifiedInput').isChecked(), false, 'A changed number clears the displayed checkbox');
    await saveUser();
    const changedRecord = await fixture.User.findById(target.id);
    assert.equal(changedRecord.phone_e164, '+8613900139001');
    assert.equal(changedRecord.phone_verified, false, 'Changing the number without re-checking clears verification');
    assert.equal(changedRecord.phone_verified_at, null);
    await openUser('', target, '13900139001', { reload: true });
    assert.equal(await page.locator('#phoneVerifiedInput').isChecked(), false, 'Reload shows the cleared verification');

    // Unchecking a verified number persists as unchecked.
    await page.locator('#phoneVerifiedInput').check();
    await saveUser();
    assert.equal((await fixture.User.findById(target.id)).phone_verified, true);
    await page.locator('#phoneVerifiedInput').uncheck();
    await saveUser();
    assert.equal((await fixture.User.findById(target.id)).phone_verified, false, 'Unchecking persists');
    assert.equal((await fixture.User.findById(target.id)).phone_verified_at, null);

    // Emptying the number disables and clears the checkbox, and cannot invent a verification.
    await page.locator('#phoneInput').fill('');
    await page.waitForFunction(() => document.getElementById('phoneVerifiedInput')?.disabled
      && !document.getElementById('phoneVerifiedInput').checked);
    assert.equal(await page.locator('#phoneVerifiedInput').isDisabled(), true, 'An empty number disables the checkbox');
    assert.equal(await page.locator('#phoneVerifiedInput').isChecked(), false, 'An empty number clears the checkbox');
    await saveUser();
    assert.equal((await fixture.User.findById(target.id)).phone_e164, null);
    assert.equal((await fixture.User.findById(target.id)).phone_verified, false);
    await openUser('', target, '', { reload: true });
    assert.equal(await page.locator('#phoneVerifiedInput').isDisabled(), true, 'Reload keeps the checkbox disabled without a number');
    assert.equal(await page.locator('#phoneVerifiedInput').isChecked(), false);

    // Restore a verified number for the screenshot state.
    await page.locator('#phoneInput').fill('13900139000');
    await page.waitForFunction(() => document.getElementById('phoneVerifiedInput')?.disabled === false);
    await page.locator('#phoneVerifiedInput').check();
    await saveUser();
    assert.equal((await fixture.User.findById(target.id)).phone_verified, true);
    await openUser('', target, '13900139000', { reload: true });
    assert.equal(await page.locator('#phoneVerifiedInput').isChecked(), true);
    await page.evaluate(() => { document.getElementById('adminMain').scrollTop = 0; });
    await page.screenshot({ path: path.join(artifacts, 'admin-phone-390.png'), fullPage: true, animations: 'disabled' });

    await openBindings();
    assert.equal(await page.locator('#bindingsAccounts').locator('a[href^="/admin/users/"]').count(), 0);
    const providers = new OidcProviderModel(fixture.pool);
    const identities = new ExternalIdentityModel(fixture.pool);
    for (const app of ['one', 'two']) {
      await providers.upsert({ providerKey: `browser-huawei-${app}`, providerName: `Huawei App ${app}`, providerType: 'huawei_quicklogin', clientId: `app-${app}`, clientSecret: 'test-only-secret', huaweiUnionScope: 'browser-subject' });
      await identities.create({
        userId: admin.id, provider: `browser-huawei-${app}`, providerUserId: 'shared-union-id', providerSecondaryId: `openid-${app}`,
        profile: { provider: 'huawei_quicklogin', clientId: `app-${app}`, huaweiUnionScope: 'browser-subject', openID: `openid-${app}`, unionID: 'shared-union-id' }
      });
    }
    const usedApps = [];
    for (const name of ['Browser Notes', 'Browser Calendar']) {
      const app = await fixture.client();
      await fixture.Client.update(app.id, { name });
      const grant = await fixture.authorize(admin, app, 'openid offline_access');
      const exchanged = await fixture.exchange(app, grant);
      assert.equal(exchanged.status, 200);
      usedApps.push({ ...app, name });
    }
    const otherApp = await fixture.client();
    await fixture.Client.update(otherApp.id, { name: 'Other User Only' });
    assert.equal((await fixture.exchange(otherApp, await fixture.authorize(target, otherApp))).status, 200);
    await openBindings({ reload: true });
    assert.ok((await page.locator('#bindingsAccounts').innerText()).includes('openid-two'));
    assert.ok((await page.locator('#bindingsAccounts').innerText()).includes('Browser Notes'));
    assert.ok((await page.locator('#bindingsAccounts').innerText()).includes('Other User Only'));
    const details = await expandAccount(admin.id);
    for (const app of usedApps) {
      assert.equal(await details.locator(`[data-client-id="${app.id}"]`).count(), 1, 'expanded details retain each application Client ID');
      assert.ok((await details.locator(`[data-client-id="${app.id}"]`).innerText()).includes(app.name));
    }
    const detailText = await details.innerText();
    assert.match(detailText, /OpenID · App[\s\S]*openid-one/);
    assert.match(detailText, /OpenID · App[\s\S]*openid-two/);
    assert.match(detailText, /UnionID · 主体[\s\S]*shared-union-id/);
    assert.ok(detailText.includes('app-one') && detailText.includes('app-two'), 'both Huawei app identifiers remain inspectable');
    assert.ok(detailText.includes('browser-subject'), 'the trusted subject grouping is visible inside details');
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await page.screenshot({ path: path.join(artifacts, `account-bindings-${viewport.width}.png`), fullPage: true, animations: 'disabled' });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Bindings page fits viewport');
    }
    await page.locator('#bindingsSearch').fill('does-not-exist');
    await page.waitForFunction(() => document.querySelectorAll('#bindingsAccounts a[href^="/admin/users/"]').length === 0);
    assert.equal(await page.locator('#bindingsAccounts').locator('a[href^="/admin/users/"]').count(), 0);
    await page.locator('#bindingsSearch').fill('openid-one');
    await page.waitForFunction(() => document.querySelectorAll('#bindingsAccounts a[href^="/admin/users/"]').length === 1
      && document.getElementById('bindingsAccounts').textContent.includes('openid-one'));
    const searchedDetails = await expandAccount(admin.id);
    assert.ok((await searchedDetails.innerText()).includes('openid-two'), 'Search preserves account-level app relationships');
    assert.ok((await searchedDetails.innerText()).includes('shared-union-id'), 'identifier search keeps the matching account UnionID');
    await page.locator('#bindingsSearch').fill('Browser Notes');
    await settle();
    await page.waitForFunction(() => document.querySelectorAll('#bindingsAccounts a[href^="/admin/users/"]').length === 1
      && document.getElementById('bindingsAccounts').textContent.includes('Browser Calendar')
      && !document.getElementById('bindingsAccounts').textContent.includes('Other User Only'));
    assert.equal(await page.locator('#bindingsAccounts a[href^="/admin/users/"]').count(), 1);
    assert.ok((await page.locator('#bindingsAccounts').innerText()).includes('Browser Calendar'), 'App search keeps all applications of the matching user');
    assert.ok(!(await page.locator('#bindingsAccounts').innerText()).includes('Other User Only'));
    assert.ok(!(await page.locator('body').innerText()).includes('test-only-secret'));

    await page.goto(`${fixture.baseUrl}/profile`);
    await page.waitForFunction(() => document.getElementById('applicationsList').textContent.includes('Browser Calendar'));
    assert.ok(!(await page.locator('#applicationsList').innerText()).includes('Other User Only'), 'Personal page only shows current user apps');
    await page.waitForFunction(() => document.getElementById('identityList').textContent.includes('open_id: openid-one'));
    assert.ok((await page.locator('#identityList').innerText()).includes('union_id: shared-union-id'));
    assert.ok((await page.locator('#identityList').innerText()).includes('Huawei App one'));
    assert.ok((await page.locator('#identityList').innerText()).includes('App ID: app-one'));
    assert.ok((await page.locator('#identityList').innerText()).includes('browser-subject'));
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await page.locator('#applicationsTitle').scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(artifacts, `profile-applications-${viewport.width}.png`), animations: 'disabled' });
      const layout = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
        overflowing: [...document.querySelectorAll('[id]')].filter(node => node.getBoundingClientRect().right > innerWidth + 1).map(node => node.id) }));
      assert.ok(layout.scrollWidth <= viewport.width + 1, `Profile application section fits viewport: ${JSON.stringify(layout)}`);
    }
    await fixture.Client.delete(usedApps[0].id);
    await page.locator('#applicationsRefresh').click();
    await page.waitForFunction(() => document.getElementById('applicationsList').textContent.includes('应用已移除'));
    assert.ok((await page.locator('#applicationsList').innerText()).includes('Browser Notes'), 'Removed app retains its recorded name');
    let staleApplicationsRoute;
    let staleApplicationsBody;
    await context.route('**/api/account/applications', async route => {
      if (staleApplicationsRoute) return route.continue();
      staleApplicationsRoute = route;
      staleApplicationsBody = await (await route.fetch()).json();
    });
    await page.evaluate(() => { window.pendingApplicationsRefresh = loadApplications(); });
    await page.waitForFunction(() => document.getElementById('applicationsRefresh').disabled);
    await page.waitForFunction(() => document.getElementById('applicationsStatus').textContent.includes('加载'));
    await page.evaluate(() => window.VaultI18n.setLanguage('en'));
    assert.equal(await page.locator('#applicationsStatus').innerText(), 'Loading...');
    await page.evaluate(() => window.VaultI18n.setLanguage('zh'));
    const captureDeadline = Date.now() + 5000;
    while (!staleApplicationsBody && Date.now() < captureDeadline) await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(staleApplicationsBody, 'Captured the delayed application snapshot');
    await page.locator('#identityList [data-unbind-id]').first().click();
    await page.waitForFunction(() => !document.getElementById('identityList').textContent.includes('openid-one') && !document.getElementById('applicationsRefresh').disabled);
    await staleApplicationsRoute.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(staleApplicationsBody) });
    await page.evaluate(() => window.pendingApplicationsRefresh);
    assert.ok(!(await page.locator('#identityList').innerText()).includes('openid-one'), 'An older application response cannot restore an unbound identity');
    assert.ok((await page.locator('#identityList').innerText()).includes('openid-two'), 'Unbinding preserves other app identities');
    await context.unroute('**/api/account/applications');
    await page.locator('#editPhoneBtn').click();
    await page.locator('#phoneUnbindBtn').click();
    await page.locator('#phoneModal').waitFor({ state: 'hidden' });
    assert.equal((await fixture.User.findById(admin.id)).phone_e164, null);
    await page.locator('#editPhoneBtn').click();
    assert.equal(await page.locator('#phoneUnbindBtn').isVisible(), false, 'Unbind action hides again after removing the phone');
    assert.deepEqual(errors, [], 'Feature pages execute without browser errors');
    console.log('Feature browser checks passed: profile/admin phone save/reload/unbind, phone verification checkbox, app bindings/search, desktop/mobile screenshots');
  } finally {
    if (browser) await browser.close();
    await fixture.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
