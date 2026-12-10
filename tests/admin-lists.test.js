const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createFixture } = require('./support/fixture');
const ExternalIdentityModel = require('../models/ExternalIdentity');
const UserAppUsageModel = require('../models/UserAppUsage');
const TokenModel = require('../models/Token');
const LoginLogModel = require('../models/LoginLog');
const { eraseAccount } = require('../services/account-erasure');

let f;
before(async () => { f = await createFixture(); });
beforeEach(() => f.reset());
after(async () => { if (f) await f.close(); });

function wire(value) { return JSON.parse(JSON.stringify(value)); }

async function captureQueries(work) {
  const execute = f.pool.execute;
  const queries = [];
  f.pool.execute = async function (sql, params = []) {
    queries.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params: [...params] });
    return execute.call(this, sql, params);
  };
  try { return { result: await work(queries), queries }; }
  finally { f.pool.execute = execute; }
}

async function seedUsers(count, prefix) {
  const users = [];
  for (let index = 0; index < count; index++) {
    users.push(await f.User.create({ username: `${prefix}-${index}`, email: `${prefix}-${index}@example.test`, password: '' }));
  }
  return users;
}

function assertBatches(queries, prefix, ids) {
  const batches = queries.filter(query => query.sql.startsWith(prefix));
  assert.equal(batches.length, Math.ceil(ids.length / 500), 'one query per bounded batch, not per row');
  for (const batch of batches) {
    assert.ok(batch.params.length > 0 && batch.params.length <= 500);
    assert.equal((batch.sql.match(/\?/g) || []).length, batch.params.length, 'every ID has its own parameter');
  }
  assert.deepEqual(batches.flatMap(batch => batch.params), ids, 'all requested IDs are queried exactly once');
}

test('admin user list exposes active/deleted status, defaults legacy status to active and retains every existing field', async () => {
  const admin = await f.user('admin');
  const active = await f.User.create({ username: 'active-list-user', email: 'active@example.test', password: '',
    name: 'Active account', avatar: 'https://avatar.example.test/user.png', description: 'Profile description',
    credits: 7, lastLoginIp: '192.0.2.10', emailVerified: true, phoneCountryCode: '86', phoneNumber: '13800138000', phoneVerified: true });
  const banned = await f.User.create({ username: 'banned-list-user', email: 'banned@example.test', password: '', banned: true });
  const legacy = await f.User.create({ username: 'legacy-list-user', email: 'legacy@example.test', password: '' });
  delete f.pool.users.find(row => row.id === legacy.id).status;
  const erased = await f.User.create({ username: 'erased-list-user', email: 'erased@example.test', password: '', name: 'Erased name' });
  const identities = new ExternalIdentityModel(f.pool);
  await identities.create({ userId: erased.id, provider: 'removed-provider', providerUserId: 'erased-subject' });
  await eraseAccount({ pool: f.pool, secret: process.env.JWT_SECRET, userId: erased.id, clientId: 'qfli-list-test' });

  const login = await f.login(admin);
  const selected = await f.User.findAll();
  assert.equal(selected.find(user => user.id === active.id).status, 'active');
  assert.equal(selected.find(user => user.id === erased.id).status, 'deleted', 'status must survive the explicit SQL projection');
  assert.equal(Object.hasOwn(selected[0], 'password'), false, 'list SQL does not select credentials');
  const response = await f.request('/api/users', { cookie: login.cookie });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.deepEqual(response.body.map(user => user.id), selected.map(user => user.id), 'list order is unchanged');
  const fields = ['id', 'username', 'email', 'name', 'avatar', 'role', 'isAdmin', 'status', 'banned', 'emailVerified',
    'description', 'credits', 'lastLoginIp', 'phoneCountryCode', 'phoneNationalNumber', 'phoneE164', 'phoneMasked',
    'phoneVerified', 'phoneVerifiedAt', 'totpEnabled', 'captchaRequired', 'createdAt', 'updatedAt', 'identities'];
  for (const user of response.body) assert.deepEqual(Object.keys(user).sort(), [...fields].sort());
  const normal = response.body.find(user => user.id === active.id);
  assert.equal(normal.status, 'active');
  assert.equal(normal.name, 'Active account');
  assert.equal(normal.avatar, active.avatar);
  assert.equal(normal.description, 'Profile description');
  assert.equal(normal.credits, 7);
  assert.equal(normal.lastLoginIp, '192.0.2.10');
  assert.equal(normal.phoneCountryCode, '86');
  assert.equal(normal.phoneNationalNumber, '13800138000');
  assert.equal(normal.phoneE164, '+8613800138000');
  assert.equal(normal.phoneVerified, true);
  assert.equal(normal.emailVerified, true);
  assert.equal(normal.role, 'user');
  assert.equal(normal.isAdmin, false);
  assert.equal(normal.banned, false);
  assert.deepEqual(normal.identities, []);
  assert.equal(response.body.find(user => user.id === admin.id).isAdmin, true);
  assert.equal(response.body.find(user => user.id === banned.id).status, 'active', 'a ban is not an erasure');
  assert.equal(response.body.find(user => user.id === legacy.id).status, 'active');
  const tombstone = response.body.find(user => user.id === erased.id);
  assert.equal(tombstone.status, 'deleted');
  assert.equal(tombstone.banned, true);
  assert.deepEqual(tombstone.identities, []);
  assert.ok(!JSON.stringify(response.body).includes('erased-subject'));
  assert.ok(!JSON.stringify(response.body).includes('Erased name'));
  assert.ok(!JSON.stringify(response.body).includes(admin.password));
});

test('user list batches 1400+ accounts and preserves the legacy serialized identities and per-user creation order', async () => {
  const admin = await f.user('admin');
  const users = await seedUsers(1401, 'batch-identities');
  const identities = new ExternalIdentityModel(f.pool);
  for (const [index, user] of [admin, ...[0, 499, 500, 999, 1000, 1400].map(index => users[index])].entries()) {
    for (const day of [3, 1, 2]) {
      const createdAt = `2025-01-0${day}T00:00:00.000Z`;
      f.pool.userIdentities.push({ id: crypto.randomUUID(), user_id: user.id, provider: `provider-${day}`,
        provider_user_id: `subject-${index}-${day}`, provider_secondary_id: day === 1 ? `secondary-${index}` : null,
        provider_username: day === 1 ? 'provider username' : null, display_name: 'Identity name',
        avatar: null, email: null, profile: day === 2 ? '{broken' : JSON.stringify({ day, index }),
        created_at: createdAt, updated_at: createdAt });
    }
  }
  const login = await f.login(admin);
  const selected = await f.User.findAll();
  const expected = new Map();
  for (const user of selected) expected.set(user.id, wire(identities.serializeMany(await identities.findByUserId(user.id))));
  const { result, queries } = await captureQueries(() => f.request('/api/users', { cookie: login.cookie }));
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.deepEqual(result.body.map(user => user.id), selected.map(user => user.id));
  for (const user of result.body) assert.deepEqual(user.identities, expected.get(user.id), user.id);
  assert.deepEqual(result.body.find(user => user.id === users[500].id).identities.map(identity => identity.provider),
    ['provider-1', 'provider-2', 'provider-3']);
  assert.deepEqual(result.body.find(user => user.id === users[1].id).identities, []);
  assertBatches(queries, 'SELECT * FROM user_identities WHERE user_id IN (', selected.map(user => user.id));
  assert.equal(queries.filter(query => query.sql === 'SELECT * FROM user_identities WHERE user_id = ? ORDER BY created_at ASC').length, 0);
  assert.equal(queries.filter(query => query.sql.startsWith('SELECT * FROM user_identities')).length, 3);
});

test('batch methods skip empty input, deduplicate IDs and keep values parameterized with a safe summary projection', async () => {
  const user = (await seedUsers(1, 'batch-parameters'))[0];
  const identities = new ExternalIdentityModel(f.pool);
  await identities.create({ userId: user.id, provider: 'oidc', providerUserId: 'subject' });
  const hostileId = "missing') OR 1=1 --";
  const { result, queries } = await captureQueries(async captured => {
    assert.deepEqual(await identities.findByUserIds([]), []);
    assert.deepEqual(await f.User.findSummariesByIds([]), []);
    assert.equal(captured.length, 0, 'empty lists never emit IN ()');
    return {
      identities: await identities.findByUserIds([user.id, user.id, hostileId]),
      summaries: await f.User.findSummariesByIds([user.id, hostileId, user.id])
    };
  });
  assert.equal(queries.length, 2);
  for (const query of queries) {
    assert.deepEqual(query.params, [user.id, hostileId]);
    assert.ok(!query.sql.includes(hostileId), 'IDs cannot become SQL source');
  }
  assert.equal(result.identities.length, 1);
  assert.equal(result.identities[0].user_id, user.id);
  assert.deepEqual(result.summaries, [{ id: user.id, username: user.username, name: user.name, email: user.email }]);
});

test('account bindings preserve identity-first account order, safe projections, OAuth-only users and missing-user handling', async () => {
  const admin = await f.user('admin');
  const [bound, oauthOnly, unused] = await seedUsers(3, 'binding-shape');
  const identities = new ExternalIdentityModel(f.pool);
  f.pool.oidcProviders.push({ provider_key: 'huawei-app', provider_name: 'Configured app', provider_type: 'huawei_quicklogin',
    client_id: 'huawei-client', client_secret: 'never-send-provider-secret', enabled: false, huawei_union_scope: 'company' });
  await identities.create({ userId: bound.id, provider: 'huawei-app', providerUserId: 'union-id', providerSecondaryId: 'open-id',
    profile: { provider: 'huawei_quicklogin', providerName: 'Snapshot name', clientId: 'snapshot-client', openID: 'open-id',
      unionID: 'union-id', huaweiUnionScope: 'company', privateProfile: 'never-send-private-profile' } });
  await identities.create({ userId: bound.id, provider: 'removed-app', providerUserId: 'removed-subject' });
  const app = await f.client();
  const usage = new UserAppUsageModel(f.pool);
  await usage.record(bound.id, app, new Date('2025-01-01T00:00:00Z'));
  await usage.record(oauthOnly.id, { id: 'removed-oauth-client', name: 'Removed app snapshot' }, new Date('2025-02-01T00:00:00Z'));
  // Real foreign keys normally prevent these rows; preserve the old missing-user skip if a
  // stale snapshot contains a relation whose user has just disappeared.
  f.pool.userIdentities.push({ id: crypto.randomUUID(), user_id: 'missing-user', provider: 'orphan', provider_user_id: 'orphan',
    created_at: '2025-01-01T00:00:00Z' });
  f.pool.userAppUsage.push({ user_id: 'missing-user', client_id: app.id, client_name: app.name,
    first_used_at: '2025-01-01T00:00:00Z', last_used_at: '2025-01-01T00:00:00Z' });
  const login = await f.login(admin);
  const { result, queries } = await captureQueries(() => f.request('/api/admin/account-bindings', { cookie: login.cookie }));
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.deepEqual(result.body.accounts.map(account => account.user.id), [bound.id, oauthOnly.id]);
  assert.ok(!result.body.accounts.some(account => account.user.id === unused.id));
  const boundAccount = result.body.accounts[0];
  assert.deepEqual(Object.keys(boundAccount).sort(), ['applications', 'bindings', 'user']);
  assert.deepEqual(boundAccount.user, { id: bound.id, username: bound.username, name: '', email: bound.email });
  assert.deepEqual(boundAccount.bindings[0], {
    id: f.pool.userIdentities[0].id, provider: 'huawei-app', providerName: 'Snapshot name', providerType: 'huawei_quicklogin',
    clientId: 'snapshot-client', openId: 'open-id', unionId: 'union-id', huaweiUnionScope: 'company',
    providerUserId: 'union-id', providerSecondaryId: 'open-id', configured: true, enabled: false,
    createdAt: new Date(f.pool.userIdentities[0].created_at).toISOString(), updatedAt: new Date(f.pool.userIdentities[0].updated_at).toISOString()
  });
  assert.equal(boundAccount.bindings[1].configured, false);
  assert.equal(boundAccount.bindings[1].enabled, false);
  assert.equal(boundAccount.bindings[1].providerUserId, 'removed-subject');
  assert.deepEqual(boundAccount.applications, [{ clientId: app.id, name: app.name, configured: true, enabled: true,
    firstUsedAt: '2025-01-01T00:00:00.000Z', lastUsedAt: '2025-01-01T00:00:00.000Z' }]);
  assert.deepEqual(result.body.accounts[1].bindings, []);
  assert.deepEqual(result.body.accounts[1].applications, [{ clientId: 'removed-oauth-client', name: 'Removed app snapshot',
    configured: false, enabled: false, firstUsedAt: '2025-02-01T00:00:00.000Z', lastUsedAt: '2025-02-01T00:00:00.000Z' }]);
  assert.doesNotMatch(JSON.stringify(result.body), /never-send|privateProfile|client_secret|password/);
  assert.equal(queries.filter(query => query.sql === 'SELECT * FROM users WHERE id = ?').length, 1, 'only session authentication reads one user');
});

test('account bindings batch 1001 user summaries without changing relation/account ordering', async () => {
  const admin = await f.user('admin');
  const users = await seedUsers(1001, 'binding-batches');
  const first = users[1000];
  f.pool.userIdentities.push({ id: crypto.randomUUID(), user_id: first.id, provider: 'removed', provider_user_id: 'first-subject',
    created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z' });
  for (const user of users) f.pool.userAppUsage.push({ user_id: user.id, client_id: 'removed', client_name: 'Recorded app',
    first_used_at: '2025-01-01T00:00:00Z', last_used_at: '2025-01-01T00:00:00Z' });
  const sortedUsage = await new UserAppUsageModel(f.pool).findAll();
  const expectedIds = [...new Set([first.id, ...sortedUsage.map(row => row.user_id)])];
  const login = await f.login(admin);
  const { result, queries } = await captureQueries(() => f.request('/api/admin/account-bindings', { cookie: login.cookie }));
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.accounts.length, 1001);
  assert.deepEqual(result.body.accounts.map(account => account.user.id), expectedIds);
  assertBatches(queries, 'SELECT id, username, name, email FROM users WHERE id IN (', expectedIds);
  const individualReads = queries.filter(query => query.sql === 'SELECT * FROM users WHERE id = ?');
  assert.deepEqual(individualReads.map(query => query.params), [[admin.id]], 'no target-user query inside the account loop');
  for (const account of result.body.accounts) {
    assert.equal(account.applications.length, 1);
    assert.equal(account.bindings.length, account.user.id === first.id ? 1 : 0);
  }
});

test('empty account bindings keep the accounts envelope without a user-summary query', async () => {
  const admin = await f.user('admin');
  const login = await f.login(admin);
  const { result, queries } = await captureQueries(() => f.request('/api/admin/account-bindings', { cookie: login.cookie }));
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { accounts: [] });
  assertBatches(queries, 'SELECT id, username, name, email FROM users WHERE id IN (', []);
});

test('all admin list endpoints still reject anonymous/ordinary users before reading list data', async () => {
  const user = await f.user();
  const login = await f.login(user);
  const { queries } = await captureQueries(async () => {
    for (const route of ['/api/users', '/api/clients', '/api/tokens', '/api/admin/account-bindings', '/api/admin/security/logs']) {
      assert.equal((await f.request(route)).status, 401, route);
      assert.equal((await f.request(route, { cookie: login.cookie })).status, 403, route);
    }
  });
  assert.ok(queries.every(query => query.sql.startsWith('SELECT * FROM sessions WHERE token = ?')
    || query.sql === 'SELECT * FROM users WHERE id = ?'), 'only authentication queries run for refused requests');
});

test('client, token and security-log lists retain their shapes with one list query each', async () => {
  const admin = await f.user('admin');
  const app = await f.client();
  const other = await f.client();
  await f.Client.update(other.id, { isActive: false });
  const tokens = new TokenModel(f.pool);
  await tokens.createAccessToken({ userId: admin.id, clientId: app.id, token: 'private-user-token', scopes: ['openid'],
    expiresAt: new Date('2099-01-01T00:00:00Z') });
  await tokens.createAccessToken({ userId: null, clientId: app.id, token: 'private-machine-token', scopes: ['service.read'],
    expiresAt: new Date('2099-01-01T00:00:00Z') });
  const login = await f.login(admin);
  const expectedClients = wire((await f.Client.findAll()).map(client => ({
    id: client.id, name: client.name, logoUrl: client.logo_url || '', isActive: Boolean(client.is_active),
    requirePkce: client.requirePkce !== false, redirectUris: client.redirectUris, scopes: client.scopes,
    createdAt: client.created_at, updatedAt: client.updated_at
  })));
  const expectedTokens = wire((await tokens.findAllAccessTokens()).map(token => ({
    id: token.id, user: token.user_id ? token.user_name || token.user_email || 'Unknown' : 'Application credentials',
    userEmail: token.user_email || '', client: token.client_name || token.client_id || 'Unknown', clientId: token.client_id || '',
    scopes: token.scopes, createdAt: token.created_at, expiresAt: token.expires_at
  })));
  const expectedLogs = wire((await new LoginLogModel(f.pool).findRecent(50)).map(log => ({
    id: log.id, username: log.username, userId: log.user_id || '', ip: log.ip || '',
    sourcePort: log.source_port == null ? null : Number(log.source_port), platform: log.platform || '', loginType: log.login_type || '',
    userAgent: log.user_agent || '', result: log.result, detail: log.detail || '', createdAt: log.created_at || log.createdAt || null
  })));
  for (const [route, expected, queryPrefix] of [
    ['/api/clients', expectedClients, 'SELECT * FROM clients ORDER BY created_at DESC'],
    ['/api/tokens', expectedTokens, 'SELECT at.*, u.name as user_name'],
    ['/api/admin/security/logs', expectedLogs, 'SELECT id, username, user_id, ip, source_port']
  ]) {
    const { result, queries } = await captureQueries(() => f.request(route, { cookie: login.cookie }));
    assert.equal(result.status, 200, route);
    assert.deepEqual(result.body, expected, route);
    assert.equal(queries.filter(query => query.sql.startsWith(queryPrefix)).length, 1, route);
    assert.equal(queries.length, 3, `${route}: session + authenticated user + list, regardless of row count`);
    assert.ok(!JSON.stringify(result.body).includes(app.secret), 'client secret hash is not returned');
    assert.doesNotMatch(JSON.stringify(result.body), /private-user-token|private-machine-token/);
  }
});
