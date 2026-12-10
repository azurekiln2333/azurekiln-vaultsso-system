// Token audit: state chips that filter, search, table with two-step revoke.
import { html, ref, computed, onMounted, t, L, dateText, numberText, icon, StatusBar, PageHead, StatBadge, SearchBox, Pager, useStatus, usePendingConfirm, emptyRow, loadingRow } from '../core.js';

function tokenState(token) {
  const expiresAt = new Date(token.expiresAt);
  if (Number.isNaN(expiresAt.getTime())) return 'unknown';
  const diff = expiresAt.getTime() - Date.now();
  if (diff <= 0) return 'expired';
  if (diff <= 24 * 60 * 60 * 1000) return 'expiring';
  return 'active';
}
const STATE_TONE = { active: 'napi-badge-success', expiring: 'napi-badge-warning', expired: '', unknown: '' };

export default {
  props: { route: Object, router: Object, title: String },
  setup(props) {
    const tokens = ref([]);
    const loading = ref(false);
    const { state: status, set: setStatus } = useStatus();
    const search = ref('');
    const stateFilter = ref('');
    const page = ref(1);
    const pageSize = ref(50);
    const revoke = usePendingConfirm(5000);
    const revoking = ref('');

    async function loadTokens() {
      loading.value = true;
      try {
        const response = await fetch('/api/tokens', { credentials: 'same-origin' });
        if (response.status === 401) { window.location.href = '/oauth2/authorize'; return; }
        if (response.status === 403) { window.location.href = '/oauth2/error?error=access_denied'; return; }
        const payload = await response.json();
        if (!response.ok) throw new Error((payload && payload.error_description) || t('tokens.status.load_failed'));
        tokens.value = Array.isArray(payload) ? payload : [];
      } catch (error) {
        tokens.value = [];
        setStatus('error', error.message);
      } finally {
        loading.value = false;
      }
    }
    onMounted(loadTokens);

    const counts = computed(() => {
      const result = { total: tokens.value.length, active: 0, expiring: 0, expired: 0 };
      tokens.value.forEach(token => { const state = tokenState(token); if (result[state] !== undefined) result[state] += 1; });
      return result;
    });
    const visible = computed(() => {
      const keyword = search.value.trim().toLowerCase();
      return tokens.value.filter(token => {
        if (stateFilter.value && tokenState(token) !== stateFilter.value) return false;
        if (!keyword) return true;
        return [token.id, token.client, token.clientId, token.user, token.userEmail, ...(token.scopes || [])].join(' ').toLowerCase().includes(keyword);
      });
    });
    const pageRows = computed(() => {
      const pages = Math.max(1, Math.ceil(visible.value.length / pageSize.value));
      const start = (Math.min(page.value, pages) - 1) * pageSize.value;
      return visible.value.slice(start, start + pageSize.value);
    });

    function pick(state) { stateFilter.value = stateFilter.value === state ? '' : state; page.value = 1; }

    async function revokeToken(token) {
      if (!token.id) return;
      if (revoke.pending.value !== token.id) { revoke.arm(token.id); return; }
      revoke.reset();
      revoking.value = token.id;
      try {
        const response = await fetch(`/api/tokens/${encodeURIComponent(token.id)}`, { method: 'DELETE', credentials: 'same-origin' });
        const payload = response.status === 204 ? null : await response.json().catch(() => null);
        if (!response.ok) throw new Error((payload && payload.error_description) || t('tokens.status.revoke_failed'));
        await loadTokens();
        setStatus('success', t('tokens.status.revoked'));
      } catch (error) {
        setStatus('error', error.message);
      } finally {
        revoking.value = '';
      }
    }

    function renderRow(token) {
      const state = tokenState(token);
      const scopes = Array.isArray(token.scopes) ? token.scopes : [];
      const armed = revoke.pending.value === token.id;
      return html`<tr key=${token.id}>
        <td><div class="admin-cell-stack"><span class="admin-cell-strong">${token.client || t('common.unknown')}</span><span class="admin-cell-sub">${token.clientId || t('tokens.value.no_client')}</span></div></td>
        <td><div class="admin-cell-stack"><span class="admin-cell-strong">${token.user || t('common.unknown')}</span><span class="admin-cell-sub">${token.userEmail || t('tokens.value.no_email')}</span></div></td>
        <td><div class="adm-chips">${scopes.length ? scopes.map(scope => html`<span class="napi-badge napi-badge-accent">${scope}</span>`) : html`<span class="admin-cell-sub">${t('tokens.value.no_scopes')}</span>`}</div></td>
        <td class="admin-cell-sub">${dateText(token.createdAt, t('common.not_recorded'))}</td>
        <td class="admin-cell-sub">${dateText(token.expiresAt, t('common.not_recorded'))}</td>
        <td><span class=${'napi-badge ' + STATE_TONE[state]}>${t(`tokens.state.${state}`)}</span></td>
        <td><code class="admin-cell-sub">${token.id || ''}</code></td>
        <td><div class="admin-row-actions">
          <button class=${'adm-btn is-sm is-danger-text' + (armed ? ' is-armed' : '')} data-revoke=${token.id || ''} type="button" disabled=${revoking.value === token.id}
            onClick=${() => revokeToken(token)}>${revoking.value === token.id ? t('tokens.action.revoking') : armed ? t('tokens.action.confirm_revoke') : t('tokens.action.revoke')}</button>
        </div></td>
      </tr>`;
    }

    return () => {
      const c = counts.value;
      return html`<section class="adm-page" data-page="tokens">
        <${PageHead} title=${props.title}>
          <button class="adm-btn" id="refreshBtn" type="button" disabled=${loading.value} onClick=${loadTokens}>${icon('refresh')}${t('common.action.refresh')}</button>
        <//>
        <${StatusBar} status=${status} />
        <div class="adm-filter-card">
          <div class="adm-stats" role="group" aria-label="Token stats">
            <${StatBadge} testid="total" label=${t('tokens.stats.total')} value=${numberText(c.total)} tone="primary" active=${!stateFilter.value} onSelect=${() => { stateFilter.value = ''; }} />
            <${StatBadge} testid="active" label=${t('tokens.stats.active')} value=${numberText(c.active)} tone="success" active=${stateFilter.value === 'active'} onSelect=${() => pick('active')} />
            <${StatBadge} testid="expiring" label=${t('tokens.stats.expiring')} value=${numberText(c.expiring)} tone="warning" active=${stateFilter.value === 'expiring'} onSelect=${() => pick('expiring')} />
            <${StatBadge} testid="expired" label=${t('tokens.stats.expired')} value=${numberText(c.expired)} tone="neutral" active=${stateFilter.value === 'expired'} onSelect=${() => pick('expired')} />
            <${StatBadge} testid="filtered" label=${L('filter.result')} value=${numberText(visible.value.length)} tone="sky" clickable=${false} />
          </div>
          <div class="adm-filter-row">
            <${SearchBox} id="searchInput" modelValue=${search.value} placeholder=${t('tokens.search.placeholder')} onUpdate:modelValue=${value => { search.value = value; page.value = 1; }} />
          </div>
        </div>
        <div class="adm-table-card">
          <div class="napi-table-scroll">
            <table class="napi-table">
              <thead><tr>
                <th>${t('tokens.table.client')}</th><th>${t('tokens.table.user')}</th><th>${t('tokens.table.scopes')}</th>
                <th>${t('tokens.table.created')}</th><th>${t('tokens.table.expires')}</th><th>${t('tokens.table.status')}</th>
                <th>${t('tokens.table.token_id')}</th><th class="is-right">${t('tokens.table.action')}</th>
              </tr></thead>
              <tbody id="tokenTableBody">
                ${loading.value && !tokens.value.length ? loadingRow(8)
                  : !pageRows.value.length ? emptyRow(8, t('tokens.table.empty'), 'vpn_key')
                  : pageRows.value.map(renderRow)}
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
