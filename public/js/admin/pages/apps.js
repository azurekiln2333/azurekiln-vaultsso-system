// OAuth2 clients: counter chips, list / card views, create-edit dialog and a read-only details dialog.
import { html, ref, reactive, computed, onMounted, t, L, resolveMessage, requestRaw, dateText, numberText, icon, initial,
  StatusBar, PageHead, StatBadge, FilterSelect, SearchBox, Modal, useStatus, usePendingConfirm, storageGet, storageSet } from '../core.js';

function splitList(value) { return value.split(/\r?\n|,/).map(item => item.trim()).filter(Boolean); }
function generateSecret() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = '';
  bytes.forEach(byte => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function searchText(client) {
  return [client.id, client.name, ...(client.redirectUris || []), ...(client.scopes || [])].join(' ').toLowerCase();
}

// Scope picker: presets carry their own description key; the server accepts at most 50 scopes.
const SCOPE_LIMIT = 50;
const DEFAULT_SCOPES = ['openid', 'profile', 'email'];
const SCOPE_PRESETS = [
  { value: 'openid', descriptionKey: 'apps.editor.scope.desc.openid' },
  { value: 'profile', descriptionKey: 'apps.editor.scope.desc.profile' },
  { value: 'email', descriptionKey: 'apps.editor.scope.desc.email' },
  { value: 'phone', descriptionKey: 'apps.editor.scope.desc.phone' },
  { value: 'offline_access', descriptionKey: 'apps.editor.scope.desc.offline_access' },
  { value: 'roles', descriptionKey: 'apps.editor.scope.desc.roles' }
];

// Split a draft scope string on spaces, commas (ASCII/full-width) or enumeration commas.
function scopeTokens(value) {
  return String(value || '').split(/[\s,\uFF0C\u3001]+/).map(token => token.trim()).filter(Boolean);
}

const ClientLogo = {
  props: { client: Object, size: { type: String, default: 'md' } },
  setup(props) {
    const failed = ref(false);
    return () => {
      const client = props.client;
      const letter = initial(client.name || client.id, 'A');
      return html`<span class=${'adm-client-logo size-' + props.size}>
        ${client.logoUrl && !failed.value
          ? html`<img src=${client.logoUrl} alt=${t('apps.card.logo_alt', { name: client.name || client.id })} onError=${() => { failed.value = true; }} />`
          : html`<span>${letter}</span>`}
      </span>`;
    };
  }
};

export default {
  props: { route: Object, router: Object, title: String },
  setup(props) {
    const clients = ref([]);
    const loading = ref(false);
    const { state: status, set: setStatus } = useStatus();
    const { state: formStatus, set: setFormStatus } = useStatus();
    const search = ref('');
    const activeFilter = ref('');
    const view = ref(storageGet('admin_apps_view', 'cards') === 'list' ? 'list' : 'cards');
    const del = usePendingConfirm(5000);
    const deleting = ref('');

    const editor = reactive({ open: false, mode: 'create', currentId: '', saving: false });
    const form = reactive({ id: '', name: '', secret: '', logoUrl: '', redirects: '', scopes: [], active: 'true', requirePkce: true });
    // Scope tag picker state: free-text draft, the custom input node and the preset select node.
    const scopeDraft = ref('');
    const scopeInputEl = ref(null);
    const scopePreset = ref(null);
    const detail = ref(null);

    async function loadClients() {
      loading.value = true;
      try {
        const { response, payload } = await requestRaw('/api/clients');
        if (!response.ok) throw new Error(resolveMessage(payload, 'apps.status.load_failed'));
        clients.value = Array.isArray(payload) ? payload : [];
      } catch (error) {
        clients.value = [];
        setStatus('error', error.message);
      } finally {
        loading.value = false;
      }
    }
    onMounted(loadClients);

    const stats = computed(() => {
      const scopes = new Set();
      let active = 0; let redirects = 0;
      clients.value.forEach(client => {
        if (client.isActive !== false) active += 1;
        redirects += (client.redirectUris || []).length;
        (client.scopes || []).forEach(scope => scopes.add(scope));
      });
      return { total: clients.value.length, active, inactive: clients.value.length - active, redirects, scopes: scopes.size };
    });

    const visible = computed(() => {
      const keyword = search.value.trim().toLowerCase();
      return clients.value.filter(client => {
        if (activeFilter.value === 'active' && client.isActive === false) return false;
        if (activeFilter.value === 'inactive' && client.isActive !== false) return false;
        return !keyword || searchText(client).includes(keyword);
      });
    });

    function setView(next) { view.value = next; storageSet('admin_apps_view', next); }

    function clearScopeError() {
      if (formStatus.kind === 'error' && formStatus.message === t('apps.editor.scope.required')) setFormStatus('', '');
    }
    // Append scopes, trimming and de-duplicating while respecting the server-side limit.
    function addScopes(values) {
      const incoming = Array.isArray(values) ? values : scopeTokens(values);
      const merged = form.scopes.slice();
      incoming.forEach(raw => {
        const value = String(raw || '').trim();
        if (!value || merged.includes(value) || merged.length >= SCOPE_LIMIT) return;
        merged.push(value);
      });
      if (merged.length !== form.scopes.length) form.scopes = merged;
      clearScopeError();
    }
    function removeScope(index) {
      form.scopes = form.scopes.filter((_, position) => position !== index);
      clearScopeError();
    }
    function commitScopeDraft() {
      const tokens = scopeTokens(scopeDraft.value);
      scopeDraft.value = '';
      if (tokens.length) addScopes(tokens);
    }
    // Save always folds whatever is still typed into the picker, so a forgotten Enter loses nothing.
    function mergeScopeDraft() {
      const tokens = scopeTokens(scopeDraft.value);
      if (tokens.length) addScopes(tokens);
      scopeDraft.value = '';
      return form.scopes.slice();
    }
    function addPresetScope(event) {
      addScopes([event.target.value]);
      if (scopePreset.value) scopePreset.value.value = '';
    }
    function onScopeKeydown(event) {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter' || event.key === ',' || event.key === '\uFF0C') {
        // Keep Enter inside the picker: it must never submit #clientForm.
        event.preventDefault();
        commitScopeDraft();
        return;
      }
      if (event.key === 'Backspace' && !scopeDraft.value && form.scopes.length) {
        event.preventDefault();
        removeScope(form.scopes.length - 1);
      }
    }

    function fillForm(client) {
      form.id = client ? client.id : '';
      form.name = client ? client.name || '' : '';
      form.secret = '';
      form.logoUrl = client ? client.logoUrl || '' : '';
      form.redirects = client ? (client.redirectUris || []).join('\n') : '';
      form.scopes = client ? (client.scopes || []).slice() : DEFAULT_SCOPES.slice();
      form.active = client && client.isActive === false ? 'false' : 'true';
      form.requirePkce = client ? client.requirePkce !== false : true;
      scopeDraft.value = '';
    }
    function openCreate() {
      editor.mode = 'create'; editor.currentId = ''; fillForm(null); setFormStatus('', ''); editor.open = true;
    }
    function openEdit(client) {
      detail.value = null;
      editor.mode = 'edit'; editor.currentId = client.id; fillForm(client); setFormStatus('', ''); editor.open = true;
    }
    function closeEditor() { editor.open = false; }

    async function saveClient(event) {
      event.preventDefault();
      const mode = editor.mode;
      const scopes = mergeScopeDraft();
      if (!scopes.length) {
        setFormStatus('error', t('apps.editor.scope.required'));
        if (scopeInputEl.value) scopeInputEl.value.focus();
        return;
      }
      const body = {
        id: form.id.trim(), name: form.name.trim(), secret: form.secret.trim(), logoUrl: form.logoUrl.trim(),
        redirectUris: splitList(form.redirects), scopes,
        isActive: form.active === 'true', requirePkce: form.requirePkce
      };
      const url = mode === 'edit' ? `/api/clients/${encodeURIComponent(editor.currentId)}` : '/api/clients';
      editor.saving = true;
      try {
        const { response, payload } = await requestRaw(url, { method: mode === 'edit' ? 'PUT' : 'POST', body: JSON.stringify(body) });
        if (!response.ok) throw new Error(resolveMessage(payload, 'apps.editor.save_failed'));
        editor.mode = 'edit';
        editor.currentId = payload.client.id;
        fillForm(payload.client);
        if (payload.clientSecret) form.secret = payload.clientSecret;
        setFormStatus('success', payload.clientSecret
          ? t('apps.editor.secret_notice', { secret: payload.clientSecret })
          : t(mode === 'edit' ? 'apps.editor.update_success' : 'apps.editor.create_success'));
        await loadClients();
      } catch (error) {
        setFormStatus('error', error.message);
      } finally {
        editor.saving = false;
      }
    }

    async function deleteClient(client) {
      if (del.pending.value !== client.id) { del.arm(client.id); return; }
      del.reset();
      deleting.value = client.id;
      try {
        const { response, payload } = await requestRaw(`/api/clients/${encodeURIComponent(client.id)}`, { method: 'DELETE' });
        if (!response.ok) throw new Error(resolveMessage(payload, 'apps.editor.delete_failed'));
        if (detail.value && detail.value.id === client.id) detail.value = null;
        await loadClients();
        setStatus('success', t('apps.editor.delete_success'));
      } catch (error) {
        setStatus('error', error.message);
      } finally {
        deleting.value = '';
      }
    }

    function stateBadge(client) {
      return client.isActive !== false
        ? html`<span class="napi-badge napi-badge-success">${t('apps.card.active')}</span>`
        : html`<span class="napi-badge">${t('apps.card.inactive')}</span>`;
    }
    function scopeChips(client, limit = 0) {
      const scopes = client.scopes || [];
      if (!scopes.length) return html`<span class="napi-badge">${t('apps.card.no_scopes')}</span>`;
      const shown = limit ? scopes.slice(0, limit) : scopes;
      const rest = scopes.length - shown.length;
      return [...shown.map(scope => html`<span class="napi-badge napi-badge-accent">${scope}</span>`), rest > 0 ? html`<span class="napi-badge">+${rest}</span>` : null];
    }
    function redirectCount(client) {
      const count = (client.redirectUris || []).length;
      return t(count === 1 ? 'apps.card.redirect_count_one' : 'apps.card.redirect_count', { count });
    }
    function actions(client) {
      const armed = del.pending.value === client.id;
      return html`<div class="admin-row-actions">
        <button class="adm-btn is-sm is-ghost" data-action="view" data-client-id=${client.id} type="button" onClick=${() => { detail.value = client; }}>${L('action.details')}</button>
        <button class="adm-btn is-sm" data-action="edit" data-client-id=${client.id} type="button" onClick=${() => openEdit(client)}>${t('common.action.edit')}</button>
        <button class=${'adm-btn is-sm is-danger-text' + (armed ? ' is-armed' : '')} data-action="delete" data-client-id=${client.id} type="button"
          disabled=${deleting.value === client.id} onClick=${() => deleteClient(client)}>${deleting.value === client.id ? t('apps.editor.deleting') : armed ? t('common.action.confirm_delete') : t('common.action.delete')}</button>
      </div>`;
    }

    function renderCards(list) {
      return html`<div class="adm-card-grid">
        ${list.map(client => html`<article class="adm-client-card" key=${client.id} data-client-id=${client.id}>
          <div class="adm-client-card-head">
            <${ClientLogo} client=${client} />
            <div class="adm-client-titles">
              <h3 class="adm-client-name" data-role="name">${client.name || client.id}</h3>
              <p class="adm-client-id" data-role="id">${client.id}</p>
            </div>
            ${stateBadge(client)}
          </div>
          <div class="adm-client-meta">
            <p class="adm-client-redirect">${icon('link')}<span class="adm-truncate" title=${(client.redirectUris || []).join('\n')}>${(client.redirectUris || [])[0] || t('apps.card.no_redirect')}</span></p>
            <p class="admin-cell-sub">${redirectCount(client)}</p>
            <div class="adm-chips">${scopeChips(client, 6)}</div>
          </div>
          <div class="adm-client-card-foot">
            <span class="admin-cell-sub">${t('apps.card.updated', { value: dateText(client.updatedAt, t('common.not_recorded')) })}</span>
            ${actions(client)}
          </div>
        </article>`)}
      </div>`;
    }

    function renderList(list) {
      return html`<div class="adm-table-card"><div class="napi-table-scroll"><table class="napi-table">
        <thead><tr>
          <th>${t('apps.editor.field.name')}</th>
          <th>${t('apps.editor.field.redirects')}</th>
          <th>${t('apps.editor.field.scopes')}</th>
          <th>${t('apps.editor.field.active')}</th>
          <th>${t('apps.card.updated', { value: '' }).replace(/[:：]\s*$/, '')}</th>
          <th class="is-right">${t('common.action.edit')}</th>
        </tr></thead>
        <tbody>${list.map(client => html`<tr key=${client.id} data-client-id=${client.id}>
          <td><div class="admin-table-cell-user">
            <${ClientLogo} client=${client} size="sm" />
            <div class="admin-cell-stack"><span class="admin-cell-strong" data-role="name">${client.name || client.id}</span><code class="admin-cell-sub" data-role="id">${client.id}</code></div>
          </div></td>
          <td><div class="admin-cell-stack"><span class="adm-mono-sm adm-truncate" title=${(client.redirectUris || []).join('\n')}>${(client.redirectUris || [])[0] || t('apps.card.no_redirect')}</span><span class="admin-cell-sub">${redirectCount(client)}</span></div></td>
          <td><div class="adm-chips">${scopeChips(client, 4)}</div></td>
          <td>${stateBadge(client)}</td>
          <td class="admin-cell-sub">${dateText(client.updatedAt, t('common.not_recorded'))}</td>
          <td>${actions(client)}</td>
        </tr>`)}</tbody>
      </table></div></div>`;
    }

    function renderScopePicker() {
      const chosen = new Set(form.scopes);
      return html`<div class="adm-field adm-scope-picker">
        <span class="adm-label" id="clientScopesLabel">${t('apps.editor.field.scopes')}<span class="adm-label-note">${' \u00b7 ' + t('apps.editor.scope.count', { count: form.scopes.length })}</span></span>
        <select class="adm-input" id="clientScopePreset" ref=${scopePreset} value="" aria-labelledby="clientScopesLabel"
          aria-describedby="clientScopesHint" onChange=${addPresetScope}>
          <option value="">${t('apps.editor.scope.preset_placeholder')}</option>
          ${SCOPE_PRESETS.map(preset => {
            const selected = chosen.has(preset.value);
            return html`<option value=${preset.value} disabled=${selected}>
              ${preset.value} \u00b7 ${t(preset.descriptionKey)}${selected ? ' \u00b7 ' + t('apps.editor.scope.selected') : ''}</option>`;
          })}
        </select>
        <div class="adm-scope-chips" id="clientScopes" role="group" aria-labelledby="clientScopesLabel">
          ${form.scopes.map((scope, index) => html`<span class="adm-scope-chip" key=${'scope-chip-' + index} title=${scope}>
            <span class="adm-scope-chip-text">${scope}</span>
            <button class="adm-scope-chip-remove" type="button" data-scope=${scope} title=${t('apps.editor.scope.remove', { scope })}
              aria-label=${t('apps.editor.scope.remove', { scope })} onClick=${() => removeScope(index)}>\u00d7</button>
          </span>`)}
          ${form.scopes.length ? null : html`<span class="adm-scope-empty">${t('apps.editor.scope.empty')}</span>`}
          <input class="adm-scope-input" id="clientScopeInput" ref=${scopeInputEl} type="text" spellcheck="false" autocomplete="off"
            value=${scopeDraft.value} placeholder=${t('apps.editor.scope.input_placeholder')}
            aria-labelledby="clientScopesLabel" aria-describedby="clientScopesHint"
            onInput=${event => { scopeDraft.value = event.target.value; }} onKeydown=${onScopeKeydown} />
          <button class="adm-scope-add" id="clientScopeAdd" type="button"
            onClick=${() => { commitScopeDraft(); if (scopeInputEl.value) scopeInputEl.value.focus(); }}>${t('apps.editor.scope.add')}</button>
        </div>
        <span class="adm-hint" id="clientScopesHint">${t('apps.editor.scope.hint')}</span>
        <span class="adm-hint">${t('apps.editor.help_scopes')}</span>
      </div>`;
    }

    function renderEditor() {
      const editing = editor.mode === 'edit';
      return html`<${Modal} open=${editor.open} id="clientModal" closeId="clientModalClose" size="md"
        title=${t(editing ? 'apps.editor.title_edit' : 'apps.editor.title_create')} onClose=${closeEditor}>
        ${{
          default: () => html`<form class="adm-form-stack" id="clientForm" onSubmit=${saveClient}>
            <${StatusBar} status=${formStatus} id="formStatus" />
            <label class="adm-field"><span class="adm-label">${t('apps.editor.field.id')}</span>
              <input class="adm-input is-mono" id="clientId" required type="text" placeholder=${t('apps.editor.placeholder.id')} disabled=${editing}
                value=${form.id} onInput=${event => { form.id = event.target.value; }} /></label>
            <label class="adm-field"><span class="adm-label">${t('apps.editor.field.name')}</span>
              <input class="adm-input" id="clientName" required type="text" placeholder=${t('apps.editor.placeholder.name')}
                value=${form.name} onInput=${event => { form.name = event.target.value; }} /></label>
            <div class="adm-field"><label class="adm-label" for="clientSecret">${t('apps.editor.field.secret')}</label>
              <div class="adm-input-group">
                <input class="adm-input is-mono" id="clientSecret" type="text" placeholder=${t('apps.editor.placeholder.secret')}
                  value=${form.secret} onInput=${event => { form.secret = event.target.value; }} />
                <button class="adm-btn" id="generateSecretBtn" type="button" title=${t('common.action.generate')} onClick=${() => { form.secret = generateSecret(); }}>${icon('casino')}</button>
              </div>
              <span class="adm-hint">${t('apps.editor.help_secret')}</span></div>
            <label class="adm-field"><span class="adm-label">${t('apps.editor.field.logo')}</span>
              <input class="adm-input" id="clientLogo" type="url" placeholder=${t('apps.editor.placeholder.logo')}
                value=${form.logoUrl} onInput=${event => { form.logoUrl = event.target.value; }} /></label>
            <label class="adm-field"><span class="adm-label">${t('apps.editor.field.redirects')}</span>
              <textarea class="adm-input adm-textarea is-mono" id="clientRedirects" required placeholder=${t('apps.editor.placeholder.redirects')}
                value=${form.redirects} onInput=${event => { form.redirects = event.target.value; }}></textarea>
              <span class="adm-hint">${t('apps.editor.help_redirects')}</span></label>
            ${renderScopePicker()}
            <label class="adm-field"><span class="adm-label">${t('apps.editor.field.active')}</span>
              <select class="adm-input" id="clientActive" value=${form.active} onChange=${event => { form.active = event.target.value; }}>
                <option value="true" selected=${form.active === 'true'}>${t('apps.editor.active_yes')}</option>
                <option value="false" selected=${form.active === 'false'}>${t('apps.editor.active_no')}</option>
              </select></label>
            <label class="adm-switch-row is-boxed">
              <span class="adm-switch-text"><span class="adm-switch-title">${t('apps.editor.field.require_pkce')}</span><span class="adm-hint">${t('apps.editor.help.require_pkce')}</span></span>
              <input class="adm-switch" id="clientRequirePkce" type="checkbox" checked=${form.requirePkce} onChange=${event => { form.requirePkce = event.target.checked; }} />
            </label>
          </form>`,
          footer: () => html`
            <button class="adm-btn" id="cancelBtn" type="button" onClick=${closeEditor}>${t('common.action.cancel')}</button>
            <button class="adm-btn is-primary" id="saveBtn" type="submit" form="clientForm" disabled=${editor.saving}>${editor.saving
              ? t(editing ? 'apps.editor.saving_update' : 'apps.editor.saving_create')
              : t(editing ? 'common.action.save_changes' : 'common.action.create')}</button>`
        }}
      <//>`;
    }

    function renderDetail() {
      const client = detail.value;
      return html`<${Modal} open=${Boolean(client)} id="clientDetailModal" closeId="clientDetailClose" size="md"
        title=${client ? client.name || client.id : ''} subtitle=${client ? client.id : ''} onClose=${() => { detail.value = null; }}>
        ${{
          default: () => client ? html`<div class="adm-stack">
            <div class="adm-detail-head"><${ClientLogo} client=${client} size="lg" />${stateBadge(client)}
              ${client.requirePkce !== false ? html`<span class="napi-badge napi-badge-accent">PKCE S256</span>` : html`<span class="napi-badge napi-badge-warning">PKCE 已关闭</span>`}</div>
            <dl class="adm-facts">
              <div class="is-wide"><dt>${t('apps.editor.field.id')}</dt><dd class="is-mono">${client.id}</dd></div>
              <div class="is-wide"><dt>${t('apps.editor.field.redirects')}</dt><dd class="is-mono">${(client.redirectUris || []).length
                ? html`<ul class="adm-plain-list">${client.redirectUris.map(uri => html`<li>${uri}</li>`)}</ul>` : t('apps.card.no_redirect')}</dd></div>
              <div class="is-wide"><dt>${t('apps.editor.field.scopes')}</dt><dd><div class="adm-chips">${scopeChips(client)}</div></dd></div>
              <div><dt>${t('apps.card.created', { value: '' }).replace(/[:：]\s*$/, '')}</dt><dd>${dateText(client.createdAt, t('common.not_recorded'))}</dd></div>
              <div><dt>${t('apps.card.updated', { value: '' }).replace(/[:：]\s*$/, '')}</dt><dd>${dateText(client.updatedAt, t('common.not_recorded'))}</dd></div>
            </dl>
          </div>` : null,
          footer: () => client ? html`
            <button class="adm-btn" type="button" onClick=${() => { detail.value = null; }}>${L('action.close')}</button>
            <button class="adm-btn is-primary" type="button" onClick=${() => openEdit(client)}>${icon('edit')}${t('common.action.edit')}</button>` : null
        }}
      <//>`;
    }

    return () => {
      const s = stats.value;
      const list = visible.value;
      return html`<section class="adm-page" data-page="apps">
        <${PageHead} title=${props.title}>
          <button class="adm-btn" id="refreshBtn" type="button" disabled=${loading.value} onClick=${loadClients}>${icon('refresh')}${t('common.action.refresh')}</button>
          <button class="adm-btn is-primary" id="createClientBtn" type="button" onClick=${openCreate}>${icon('add')}${t('apps.editor.title_create')}</button>
        <//>
        <${StatusBar} status=${status} />
        <div class="adm-filter-card">
          <div class="adm-stats" role="group" aria-label="Client stats">
            <${StatBadge} testid="total" label=${t('apps.stats.total')} value=${numberText(s.total)} tone="primary" active=${!activeFilter.value && !search.value} onSelect=${() => { activeFilter.value = ''; search.value = ''; }} />
            <${StatBadge} testid="active" label=${t('apps.stats.active')} value=${numberText(s.active)} tone="success" active=${activeFilter.value === 'active'} onSelect=${() => { activeFilter.value = activeFilter.value === 'active' ? '' : 'active'; }} />
            <${StatBadge} testid="inactive" label=${t('apps.card.inactive')} value=${numberText(s.inactive)} tone="neutral" active=${activeFilter.value === 'inactive'} onSelect=${() => { activeFilter.value = activeFilter.value === 'inactive' ? '' : 'inactive'; }} />
            <${StatBadge} testid="redirects" label=${t('apps.stats.redirects')} value=${numberText(s.redirects)} tone="sky" clickable=${false} />
            <${StatBadge} testid="scopes" label=${t('apps.stats.scopes')} value=${numberText(s.scopes)} tone="violet" clickable=${false} />
          </div>
          <div class="adm-filter-row">
            <${SearchBox} id="searchInput" modelValue=${search.value} placeholder=${t('apps.search.placeholder')} onUpdate:modelValue=${value => { search.value = value; }} />
            <${FilterSelect} id="activeFilter" label=${L('filter.status')} modelValue=${activeFilter.value}
              options=${[{ value: '', label: L('filter.all') }, { value: 'active', label: t('apps.card.active') }, { value: 'inactive', label: t('apps.card.inactive') }]}
              onUpdate:modelValue=${value => { activeFilter.value = value; }} />
            <div class="adm-segmented" role="group" aria-label="View">
              <button type="button" class=${view.value === 'list' ? 'is-active' : ''} aria-pressed=${String(view.value === 'list')} data-view="list" onClick=${() => setView('list')}>${icon('view_list')}${L('view.list')}</button>
              <button type="button" class=${view.value === 'cards' ? 'is-active' : ''} aria-pressed=${String(view.value === 'cards')} data-view="cards" onClick=${() => setView('cards')}>${icon('grid_view')}${L('view.cards')}</button>
            </div>
          </div>
        </div>
        <div id="clientGrid" class=${'adm-client-results view-' + view.value}>
          ${loading.value && !clients.value.length
            ? html`<div class="napi-empty is-loading">${icon('progress_activity', 'adm-spin')}<p>${L('list.loading')}</p></div>`
            : !list.length
              ? html`<div class="admin-empty napi-empty">${icon('apps')}<p class="napi-empty-title">${t('apps.list.empty_title')}</p><p>${t('apps.list.empty_desc')}</p></div>`
              : view.value === 'list' ? renderList(list) : renderCards(list)}
        </div>
        ${renderEditor()}
        ${renderDetail()}
      </section>`;
    };
  }
};
