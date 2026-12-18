'use strict';

// Wave 1 contract tests for the admin sync monitor, the SYNC_* env template and the ops docs.
// These checks are static on purpose: they must stay green while the sync service layer is
// still being implemented by the other workers.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8');

function loadI18n(language) {
  const source = read('public/js/shared/i18n.js');
  const context = {
    window: {},
    navigator: { language, languages: [language] },
    document: { documentElement: {}, querySelectorAll: () => [], dispatchEvent() {} },
    CustomEvent: class CustomEvent {}
  };
  vm.runInNewContext(source, context);
  return context.window.VaultI18n;
}

// ── .env.example ───────────────────────────────────────────────────────────

const SYNC_ENV_KEYS = [
  'SYNC_ENABLED',
  'SYNC_NODE_ID',
  'SYNC_SHARED_SECRET',
  'SYNC_PEERS',
  'SYNC_ALLOW_PRIVATE_HTTP',
  'SYNC_ALLOWED_IPS',
  'SYNC_PUSH_DEBOUNCE_MS',
  'SYNC_PULL_INTERVAL_MS',
  'SYNC_REQUEST_TIMEOUT_MS',
  'SYNC_OUTBOX_RETENTION_DAYS',
  'SYNC_INCLUDE_RATE_LIMITS'
];

function envAssignments() {
  const lines = read('.env.example').split(/\r?\n/);
  const values = new Map();
  for (const line of lines) {
    if (/^\s*#/.test(line)) continue;
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match) values.set(match[1], match[2].trim());
  }
  return values;
}

test('.env.example documents every SYNC_* key with disabled defaults', () => {
  const values = envAssignments();
  for (const key of SYNC_ENV_KEYS) {
    assert.ok(values.has(key), `.env.example must define ${key}`);
  }
  assert.equal(values.get('SYNC_ENABLED'), 'false');
  assert.equal(values.get('SYNC_NODE_ID'), '');
  assert.equal(values.get('SYNC_SHARED_SECRET'), '');
  assert.equal(values.get('SYNC_PEERS'), '');
  assert.equal(values.get('SYNC_ALLOW_PRIVATE_HTTP'), 'false', 'private HTTP must default to disabled');
  assert.equal(values.get('SYNC_ALLOWED_IPS'), '');
  assert.equal(values.get('SYNC_PUSH_DEBOUNCE_MS'), '25');
  assert.equal(values.get('SYNC_PULL_INTERVAL_MS'), '15000');
  assert.equal(values.get('SYNC_REQUEST_TIMEOUT_MS'), '5000');
  assert.equal(values.get('SYNC_OUTBOX_RETENTION_DAYS'), '7');
  assert.equal(values.get('SYNC_INCLUDE_RATE_LIMITS'), 'false');
});

test('.env.example leaks no sync secret or peer URL', () => {
  for (const key of ['SYNC_SHARED_SECRET', 'SYNC_NODE_ID', 'SYNC_PEERS', 'SYNC_ALLOWED_IPS']) {
    const value = envAssignments().get(key);
    assert.equal(value, '', `${key} must stay empty in the template`);
  }
  const source = read('.env.example');
  // Only format hints in comments may mention example hosts; no token-like value may be assigned.
  assert.doesNotMatch(source, /^SYNC_(SHARED_SECRET|NODE_ID|PEERS|ALLOWED_IPS)=\S+/m);
});

// ── i18n parity ────────────────────────────────────────────────────────────

const SYNC_I18N_KEYS = [
  'admin.nav.sync',
  'admin.sync.page_title',
  'admin.sync.stats.label',
  'admin.sync.stats.node',
  'admin.sync.stats.latest_seq',
  'admin.sync.stats.peers',
  'admin.sync.stats.conflicts',
  'admin.sync.value.unknown',
  'admin.sync.disabled_title',
  'admin.sync.disabled_badge',
  'admin.sync.disabled_lead',
  'admin.sync.disabled_hint',
  'admin.sync.disabled_secret',
  'admin.sync.peers.title',
  'admin.sync.peers.subtitle',
  'admin.sync.peers.node',
  'admin.sync.peers.status',
  'admin.sync.peers.pushed',
  'admin.sync.peers.pulled',
  'admin.sync.peers.latency',
  'admin.sync.peers.last_error',
  'admin.sync.peers.action',
  'admin.sync.peers.empty',
  'admin.sync.conflicts.title',
  'admin.sync.conflicts.subtitle',
  'admin.sync.conflicts.entity',
  'admin.sync.conflicts.type',
  'admin.sync.conflicts.origin',
  'admin.sync.conflicts.reason',
  'admin.sync.conflicts.created',
  'admin.sync.conflicts.action',
  'admin.sync.conflicts.empty',
  'admin.sync.action.push',
  'admin.sync.action.pull',
  'admin.sync.action.resync',
  'admin.sync.action.working',
  'admin.sync.action.keep_local',
  'admin.sync.action.dismiss',
  'admin.sync.resync.title',
  'admin.sync.resync.subtitle',
  'admin.sync.resync.body',
  'admin.sync.resync.warning',
  'admin.sync.status.refreshed',
  'admin.sync.status.action_done',
  'admin.sync.status.action_failed',
  'admin.sync.status.kept_local',
  'admin.sync.status.dismissed',
  'admin.sync.error.network',
  'admin.sync.error.unauthorized',
  'admin.sync.error.forbidden'
];

const LANGUAGES = [
  ['zh', 'zh-CN'],
  ['zh-TW', 'zh-TW'],
  ['en', 'en-US']
];

test('admin.sync.* and admin.nav.sync exist in zh, zh-TW and en', () => {
  for (const [label, navigatorLanguage] of LANGUAGES) {
    const i18n = loadI18n(navigatorLanguage);
    for (const key of SYNC_I18N_KEYS) {
      const value = i18n.t(key);
      assert.notEqual(value, key, `${label} is missing ${key}`);
      assert.ok(typeof value === 'string' && value.trim().length > 0, `${label} has an empty value for ${key}`);
    }
  }
});

test('admin.sync keys carry real translations rather than English fallbacks', () => {
  const zh = loadI18n('zh-CN');
  const zhTW = loadI18n('zh-TW');
  const en = loadI18n('en-US');
  for (const key of SYNC_I18N_KEYS) {
    assert.notEqual(en.t(key), '', `${key} must be translated in en`);
    if (key === 'admin.sync.value.unknown') continue;
    assert.notEqual(zh.t(key), en.t(key), `${key} is not localized for zh`);
    assert.notEqual(zhTW.t(key), en.t(key), `${key} is not localized for zh-TW`);
  }
  assert.equal(zh.t('admin.sync.page_title'), 'VaultSSO | 节点同步');
  assert.equal(en.t('admin.sync.page_title'), 'VaultSSO | Node Sync');
  assert.equal(zh.t('admin.nav.sync'), '节点同步');
  assert.equal(zhTW.t('admin.nav.sync'), '節點同步');
  assert.equal(en.t('admin.nav.sync'), 'Node Sync');
});

test('admin.sync interpolation placeholders survive in every locale', () => {
  for (const [label, navigatorLanguage] of LANGUAGES) {
    const i18n = loadI18n(navigatorLanguage);
    const actionDone = i18n.t('admin.sync.status.action_done', { node: 'node-b', action: 'Push' });
    assert.match(actionDone, /node-b/, `${label} action_done must include the node`);
    assert.match(actionDone, /Push/, `${label} action_done must include the action`);
    const resyncBody = i18n.t('admin.sync.resync.body', { node: 'node-b' });
    assert.match(resyncBody, /node-b/, `${label} resync body must include the peer`);
  }
});

// ── ES module syntax ───────────────────────────────────────────────────────

test('admin SPA modules parse cleanly as ES modules', () => {
  for (const file of ['public/js/admin/pages/sync.js', 'public/js/admin/main.js', 'public/js/shared/i18n.js']) {
    assert.doesNotThrow(
      () => execFileSync(process.execPath, ['--check', path.join(ROOT, file)], { stdio: 'pipe' }),
      `${file} failed node --check`
    );
  }
});

// ── router / nav / cache-bust ──────────────────────────────────────────────

test('admin main.js registers the sync nav item and page', () => {
  const main = read('public/js/admin/main.js');
  assert.match(main, /import SyncPage from '\.\/pages\/sync\.js';/);
  assert.match(main, /id: 'sync', path: '\/admin\/sync', icon: 'sync', key: 'admin\.nav\.sync'/);
  assert.match(main, /sync: SyncPage/);
  const operations = main.slice(main.indexOf('admin.nav.section_operations'));
  assert.match(operations, /id: 'sync'/, 'sync must live under admin.nav.section_operations');
  assert.match(main, /case '\/sync\.html': return '\/admin\/sync';/);
});
test('admin index.html bumps the main.js cache-bust query', () => {
  const html = read('views/admin/index.html');
  const match = /\/js\/admin\/main\.js\?v=([^"]+)/.exec(html);
  assert.ok(match, 'views/admin/index.html must load main.js with a version query');
  assert.notEqual(match[1], '20261210-vue-1', 'main.js cache-bust query must be bumped for the new page');
  assert.match(html, /id="adminApp"/);
});

// ── sync page structure ────────────────────────────────────────────────────

test('sync page uses htm templates from core.js and no string templates', () => {
  const source = read('public/js/admin/pages/sync.js');
  assert.match(source, /from '\.\.\/core\.js'/);
  assert.doesNotMatch(source, /new Function|eval\(|innerHTML/);
  assert.doesNotMatch(source, /template:\s*['"`]<div/);
  assert.match(source, /data-page="sync"/);
});

test('sync page targets the admin sync API contract', () => {
  const source = read('public/js/admin/pages/sync.js');
  assert.match(source, /'\/api\/admin\/sync\/overview'/);
  assert.match(source, /'\/api\/admin\/sync\/conflicts'/);
  assert.match(source, /\/api\/admin\/sync\/peers\/\$\{encodeURIComponent\(nodeId\)\}\/\$\{action\}/);
  assert.match(source, /\/api\/admin\/sync\/conflicts\/\$\{encodeURIComponent\(id\)\}\/resolve/);
  assert.match(source, /resolution/);
  assert.match(source, /keep_local/);
  assert.match(source, /dismissed/);
  assert.match(source, /credentials: 'same-origin'/);
});

test('sync page offers push, pull and full resync actions per peer', () => {
  const source = read('public/js/admin/pages/sync.js');
  assert.match(source, /peerAction\(peer, 'push'\)/);
  assert.match(source, /peerAction\(peer, 'pull'\)/);
  assert.match(source, /askResync\(peer\)/);
  assert.match(source, /askResync/);
});

test('full resync requires a teleported confirmation dialog that ignores backdrop clicks', () => {
  const source = read('public/js/admin/pages/sync.js');
  const modalStart = source.indexOf('<${Modal}');
  const modalEnd = source.indexOf('<//>', modalStart);
  const modalUse = source.slice(modalStart, modalEnd);
  assert.match(modalUse, /id="syncResyncModal"/);
  assert.match(modalUse, /onClose=/);
  const openTag = modalUse.slice(0, modalUse.indexOf('>') + 1);
  assert.doesNotMatch(openTag, /onClick=/, 'the dialog backdrop must not close on click');
  assert.match(modalUse, /id="syncResyncConfirmBtn"[^>]*onClick=\$\{confirmResync\}/, 'confirmation happens on the explicit confirm button only');
  const core = read('public/js/admin/core.js');
  assert.match(core, /Teleport/, 'Modal must be Teleported to body');
  assert.match(core, /adm-modal-backdrop/);
});

test('sync page keeps load chatter out of the status bar', () => {
  const source = read('public/js/admin/pages/sync.js');
  const loadFn = source.slice(source.indexOf('async function load()'), source.indexOf('onMounted(load)'));
  assert.match(loadFn, /setStatus\('error'|setStatus\("error"/, 'load errors still surface');
  assert.doesNotMatch(loadFn, /setStatus\('success'|setStatus\("success"/, 'load must not push success chatter');
  assert.doesNotMatch(loadFn, /setStatus\('info'|setStatus\("info"/, 'load must not push info chatter');
  assert.ok(source.includes('<${StatusBar} status=${status} />'), 'the page must render the shared StatusBar');
});

test('sync page renders the disabled state with the required environment keys', () => {
  const source = read('public/js/admin/pages/sync.js');
  for (const key of ['SYNC_ENABLED', 'SYNC_NODE_ID', 'SYNC_SHARED_SECRET', 'SYNC_PEERS']) {
    assert.ok(source.includes(key), `disabled state must mention ${key}`);
  }
  assert.match(source, /overview\.value\.enabled/);
  assert.match(source, /id="syncDisabled"/);
});

test('sync page reuses the shared admin surface primitives', () => {
  const source = read('public/js/admin/pages/sync.js');
  for (const primitive of ['PageHead', 'StatusBar', 'StatBadge', 'Modal', 'useStatus']) {
    assert.match(source, new RegExp(`\\b${primitive}\\b`), `sync page should use ${primitive}`);
  }
  assert.match(source, /class="adm-stats"/);
  assert.match(source, /class="napi-table"/);
  assert.doesNotMatch(source, /linear-gradient|radial-gradient|box-shadow:\s*0\s+0\s+2?\d+px/i);
});

// ── docs & specs ───────────────────────────────────────────────────────────

test('docs/MULTI_NODE_SYNC.md covers the operational contract', () => {
  const doc = read('docs/MULTI_NODE_SYNC.md');
  for (const term of ['SYNC_ENABLED', 'SYNC_NODE_ID', 'SYNC_SHARED_SECRET', 'SYNC_PEERS', 'JWT_SECRET', 'OIDC_SIGNING_KEY_FILE', '/internal/sync']) {
    assert.ok(doc.includes(term), `runbook must mention ${term}`);
  }
  assert.match(doc, /MySQL/);
  assert.match(doc, /HTTPS/i);
  assert.match(doc, /冲突/);
  assert.match(doc, /快照/);
});

test('runbook documents the Docker + WireGuard N-node deployment', () => {
  const doc = read('docs/MULTI_NODE_SYNC.md');
  for (const term of ['WireGuard', 'SYNC_ALLOW_PRIVATE_HTTP', 'network_mode: host', 'HOST=0.0.0.0', 'SYNC_ALLOWED_IPS', 'N-1']) {
    assert.ok(doc.includes(term), `runbook must cover ${term}`);
  }
  assert.match(doc, /wg0/);
  assert.match(doc, /127\.0\.0\.1:10493/);
  assert.match(doc, /10\.8\.0\.0\/24/);
});

test('backend spec is English and registered in the backend index', () => {
  const spec = read('.trellis/spec/backend/multi-node-sync.md');
  assert.match(spec, /## Schema/);
  assert.match(spec, /X-Sync-Signature/);
  assert.match(spec, /runAsReplicator/);
  assert.match(spec, /Validation matrix/);
  assert.match(spec, /SYNC_ALLOW_PRIVATE_HTTP/);
  assert.match(spec, /WireGuard/i);
  assert.match(spec, /network_mode: host/);
  assert.doesNotMatch(spec, /[\u4e00-\u9fff]/, 'backend spec must be written in English');

  const index = read('.trellis/spec/backend/index.md');
  assert.match(index, /\[Multi-Node Sync\]\(\.\/multi-node-sync\.md\)/);
});
