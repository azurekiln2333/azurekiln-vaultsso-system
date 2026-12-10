// Account applications: one row per account — the apps it signed in to and its third-party accounts.
// Expanding a row shows every identifier (Client ID, OpenID, UnionID, group) with first/last use times.
import { html, ref, computed, onMounted, L, dateText, numberText, icon, badge, initial, PageHead, StatBadge, SearchBox, Pager, emptyRow, loadingRow } from '../core.js';

function appState(app) {
  if (!app.configured) return { text: '应用已移除', tone: 'warning' };
  return app.enabled ? { text: '已启用', tone: 'success' } : { text: '已禁用', tone: '' };
}
function bindingState(binding) {
  if (!binding.configured) return { text: '未配置 / 配置已移除', tone: 'warning' };
  return binding.enabled ? { text: '已启用', tone: 'success' } : { text: '已禁用', tone: '' };
}
function primaryIdentifier(binding) {
  if (binding.providerType === 'huawei_quicklogin') return binding.openId ? `OpenID ${binding.openId}` : '';
  return binding.providerUserId || binding.openId || '';
}
function lastActivity(account) {
  const times = (account.applications || []).map(app => Date.parse(app.lastUsedAt)).filter(Number.isFinite);
  return times.length ? new Date(Math.max(...times)).toISOString() : '';
}

export default {
  props: { route: Object, router: Object, title: String },
  setup(props) {
    const accounts = ref([]);
    const loading = ref(false);
    const error = ref('');
    const search = ref('');
    const only = ref('');
    const expanded = ref(new Set());
    const page = ref(1);
    const pageSize = ref(20);

    async function load() {
      loading.value = true;
      error.value = '';
      try {
        const response = await fetch('/api/admin/account-bindings', { credentials: 'same-origin' });
        if (response.status === 401) { window.location.href = '/oauth2/authorize?redirect=/admin/bindings'; return; }
        const body = await response.json();
        if (!response.ok) throw new Error(body.error_description || '无法加载账号应用绑定');
        accounts.value = Array.isArray(body.accounts) ? body.accounts : [];
      } catch (err) {
        accounts.value = [];
        error.value = err.message;
      } finally {
        loading.value = false;
      }
    }
    onMounted(load);

    const totals = computed(() => ({
      accounts: accounts.value.length,
      apps: accounts.value.reduce((sum, account) => sum + (account.applications || []).length, 0),
      bindings: accounts.value.reduce((sum, account) => sum + (account.bindings || []).length, 0)
    }));

    const visible = computed(() => {
      const keyword = search.value.trim().toLowerCase();
      return accounts.value.filter(account => {
        if (only.value === 'apps' && !(account.applications || []).length) return false;
        if (only.value === 'bindings' && !(account.bindings || []).length) return false;
        if (!keyword) return true;
        return [
          account.user.id, account.user.username, account.user.name, account.user.email,
          ...(account.applications || []).flatMap(app => [app.clientId, app.name]),
          ...(account.bindings || []).flatMap(binding => [binding.provider, binding.providerName, binding.clientId, binding.openId, binding.unionId, binding.huaweiUnionScope, binding.providerUserId, binding.providerSecondaryId])
        ].join(' ').toLowerCase().includes(keyword);
      });
    });
    const pageRows = computed(() => {
      const pages = Math.max(1, Math.ceil(visible.value.length / pageSize.value));
      const start = (Math.min(page.value, pages) - 1) * pageSize.value;
      return visible.value.slice(start, start + pageSize.value);
    });

    function toggle(id) {
      const next = new Set(expanded.value);
      if (next.has(id)) next.delete(id); else next.add(id);
      expanded.value = next;
    }

    function kv(label, value, mono = true) {
      return html`<div><dt>${label}</dt><dd class=${mono ? 'is-mono' : ''}>${value || '未记录'}</dd></div>`;
    }

    function renderDetail(account) {
      const apps = account.applications || [];
      const bindings = account.bindings || [];
      return html`<tr class="adm-detail-row" key=${account.user.id + ':detail'}><td colspan="5">
        <div class="adm-detail-grid">
          <div class="adm-detail-block">
            <h3 class="adm-detail-title">登录过的应用（${apps.length}）</h3>
            ${apps.length ? apps.map(app => {
              const state = appState(app);
              return html`<article class="admin-binding-item" data-client-id=${app.clientId}>
                <div class="admin-binding-head"><h4 class="admin-cell-strong">${app.name || app.clientId}</h4>${badge(state.text, state.tone)}</div>
                <dl class="admin-kv-grid">${kv('Client ID', app.clientId)}${kv('首次记录', dateText(app.firstUsedAt), false)}${kv('最近活动', dateText(app.lastUsedAt), false)}</dl>
              </article>`;
            }) : html`<p class="admin-cell-sub">暂无应用登录记录</p>`}
          </div>
          <div class="adm-detail-block">
            <h3 class="adm-detail-title">第三方账号（${bindings.length}）</h3>
            ${bindings.length ? bindings.map(binding => {
              const state = bindingState(binding);
              const ids = binding.providerType === 'huawei_quicklogin'
                ? [kv('OpenID · App', binding.openId), kv('UnionID · 主体', binding.unionId), kv('华为主体分组', binding.huaweiUnionScope || '独立（未设置）', false)]
                : [kv('用户标识', binding.providerUserId), kv('第二标识', binding.providerSecondaryId)];
              return html`<article class="admin-binding-item">
                <div class="admin-binding-head"><h4 class="admin-cell-strong">${binding.providerName} <span class="admin-cell-sub">${binding.provider}</span></h4>${badge(state.text, state.tone)}</div>
                <dl class="admin-kv-grid">${kv('Client ID / App ID', binding.clientId)}${ids}${kv('绑定时间', dateText(binding.createdAt), false)}${kv('更新时间', dateText(binding.updatedAt), false)}</dl>
              </article>`;
            }) : html`<p class="admin-cell-sub">暂无第三方应用绑定</p>`}
          </div>
        </div>
      </td></tr>`;
    }

    function renderRow(account) {
      const user = account.user;
      const apps = account.applications || [];
      const bindings = account.bindings || [];
      const open = expanded.value.has(user.id);
      const detailPath = `/admin/users/${encodeURIComponent(user.id)}`;
      const rows = [html`<tr key=${user.id} class=${open ? 'is-open' : ''}>
        <td><div class="admin-table-cell-user">
          <div class="adm-avatar is-row">${initial(user.name || user.username)}</div>
          <div class="admin-cell-stack">
            <a class="admin-cell-strong adm-link-strong" href=${detailPath} onClick=${props.router.linkHandler(detailPath)}>${user.name || user.username}</a>
            <span class="admin-cell-sub">${user.username}${user.email ? ` · ${user.email}` : ''}</span>
          </div>
        </div></td>
        <td><div class="adm-chips">${apps.length ? apps.map(app => {
          const state = appState(app);
          return html`<span class=${'adm-app-chip tone-' + (state.tone || 'neutral')} title=${`${app.clientId} · 最近活动 ${dateText(app.lastUsedAt)}`}>${app.name || app.clientId}</span>`;
        }) : html`<span class="admin-cell-sub">—</span>`}</div></td>
        <td><div class="adm-binding-lines">${bindings.length ? bindings.map(binding => html`<div class="adm-binding-line">
          <span class="adm-binding-provider">${binding.providerName || binding.provider}</span>
          <code class="adm-binding-id adm-truncate" title=${primaryIdentifier(binding)}>${primaryIdentifier(binding) || '—'}</code>
        </div>`) : html`<span class="admin-cell-sub">—</span>`}</div></td>
        <td class="admin-cell-sub">${dateText(lastActivity(account), '—')}</td>
        <td class="is-right"><button class="adm-btn is-sm is-ghost" type="button" aria-expanded=${String(open)} onClick=${() => toggle(user.id)}>
          ${icon(open ? 'expand_less' : 'expand_more')}${open ? '收起' : L('action.details')}
        </button></td>
      </tr>`];
      if (open) rows.push(renderDetail(account));
      return rows;
    }

    return () => {
      const total = totals.value;
      return html`<section class="adm-page" data-page="bindings">
        <${PageHead} title=${props.title}>
          <button class="adm-btn" id="bindingsRefresh" type="button" title="刷新" aria-label="刷新" disabled=${loading.value} onClick=${load}>${icon('refresh')}<span>刷新</span></button>
        <//>
        <p class=${'admin-status' + (error.value ? ' admin-status-error' : '')} id="bindingsStatus" role="status" aria-live="polite" hidden=${!error.value}>${error.value}</p>
        <div class="adm-filter-card">
          <div class="adm-stats" role="group" aria-label="账号应用统计">
            <${StatBadge} testid="accounts" label="账号" value=${numberText(total.accounts)} tone="primary" active=${!only.value} onSelect=${() => { only.value = ''; }} />
            <${StatBadge} testid="apps" label="应用记录" value=${numberText(total.apps)} tone="success" active=${only.value === 'apps'} onSelect=${() => { only.value = only.value === 'apps' ? '' : 'apps'; page.value = 1; }} />
            <${StatBadge} testid="bindings" label="第三方绑定" value=${numberText(total.bindings)} tone="violet" active=${only.value === 'bindings'} onSelect=${() => { only.value = only.value === 'bindings' ? '' : 'bindings'; page.value = 1; }} />
            <${StatBadge} testid="filtered" label=${L('filter.result')} value=${numberText(visible.value.length)} tone="sky" clickable=${false} />
            <span class="adm-visually-hidden" id="bindingsCount">${`${total.accounts} 个账号 · ${total.apps} 条应用记录 · ${total.bindings} 个第三方绑定`}</span>
          </div>
          <div class="adm-filter-row">
            <${SearchBox} id="bindingsSearch" modelValue=${search.value} label="搜索账号应用绑定"
              onUpdate:modelValue=${value => { search.value = value; page.value = 1; }} placeholder="用户、应用、OpenID、UnionID 或主体分组" />
          </div>
        </div>
        <div class="adm-table-card">
          <div class="napi-table-scroll">
            <table class="napi-table adm-bindings-table">
              <thead><tr>
                <th scope="col">账号</th>
                <th scope="col">登录过的应用</th>
                <th scope="col">第三方账号</th>
                <th scope="col">最近活动</th>
                <th class="is-right" scope="col"><span class="adm-visually-hidden">${L('action.details')}</span></th>
              </tr></thead>
              <tbody id="bindingsAccounts">
                ${loading.value && !accounts.value.length ? loadingRow(5)
                  : !pageRows.value.length ? emptyRow(5, accounts.value.length ? '没有符合条件的用户应用' : '暂无用户应用记录', 'account_tree')
                  : pageRows.value.flatMap(renderRow)}
              </tbody>
            </table>
          </div>
          <${Pager} total=${visible.value.length} page=${page.value} pageSize=${pageSize.value}
            onUpdate:page=${value => { page.value = value; }} onUpdate:pageSize=${value => { pageSize.value = value; }} />
        </div>
      </section>`;
    };
  }
};
