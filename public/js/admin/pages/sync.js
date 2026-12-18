// Multi-node sync monitor: local node metrics, peer ledger and conflict resolution.
// Action feedback goes to #statusBar only; page load never writes status chatter.
import { html, ref, computed, onMounted, t, dateText, numberText, icon, StatusBar, PageHead, StatBadge, Modal, useStatus } from '../core.js';

function peerStatusTone(status) {
  const value = String(status || '').toLowerCase();
  if (value === 'healthy' || value === 'ok' || value === 'synced') return 'napi-badge-success';
  if (value === 'degraded' || value === 'retrying' || value === 'stale') return 'napi-badge-warning';
  if (value === 'error' || value === 'unreachable' || value === 'failed') return 'napi-badge-danger';
  return '';
}

async function syncRequest(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
    });
  } catch {
    throw new Error(t('admin.sync.error.network'));
  }
  if (response.status === 401) {
    window.location.href = '/oauth2/authorize';
    throw new Error(t('admin.sync.error.unauthorized'));
  }
  if (response.status === 403) {
    window.location.href = '/oauth2/error?error=access_denied';
    throw new Error(t('admin.sync.error.forbidden'));
  }
  if (response.status === 204) return null;
  const text = await response.text();
  let payload = null;
  if (text) {
    try { payload = JSON.parse(text); } catch { payload = null; }
  }
  if (!response.ok) {
    const detail = payload && (payload.error_description || payload.message);
    throw new Error(detail || `HTTP ${response.status}`);
  }
  return payload;
}

export default {
  props: { route: Object, router: Object, title: String },
  setup(props) {
    const { state: status, set: setStatus } = useStatus();
    const overview = ref(null);
    const conflicts = ref([]);
    const loading = ref(false);
    const loaded = ref(false);
    const busyPeer = ref('');
    const busyConflict = ref('');
    const resyncTarget = ref(null);
    const resyncing = ref(false);

    const enabled = computed(() => Boolean(overview.value && overview.value.enabled));
    const peers = computed(() => (overview.value && Array.isArray(overview.value.peers) ? overview.value.peers : []));
    const healthyPeers = computed(() => peers.value.filter(peer => ['healthy', 'ok', 'synced'].includes(String(peer.status || '').toLowerCase())).length);    const openConflictCount = computed(() => {
      const total = overview.value && Number(overview.value.openConflicts);
      return Number.isFinite(total) ? total : conflicts.value.length;
    });

    async function loadConflicts() {
      const payload = await syncRequest('/api/admin/sync/conflicts');
      conflicts.value = Array.isArray(payload) ? payload : (payload && Array.isArray(payload.conflicts) ? payload.conflicts : []);
    }

    async function load() {
      loading.value = true;
      try {
        const data = await syncRequest('/api/admin/sync/overview');
        overview.value = data || { enabled: false, peers: [] };
        if (overview.value.enabled) await loadConflicts();
        else conflicts.value = [];
        loaded.value = true;
      } catch (error) {
        setStatus('error', error.message);
      } finally {
        loading.value = false;
      }
    }
    onMounted(load);

    async function refresh() {
      await load();
      if (loaded.value) setStatus('success', t('admin.sync.status.refreshed'));
    }

    async function peerAction(peer, action) {
      const nodeId = peer && peer.nodeId;
      if (!nodeId) return;
      busyPeer.value = `${action}:${nodeId}`;
      try {
        const result = await syncRequest(`/api/admin/sync/peers/${encodeURIComponent(nodeId)}/${action}`, { method: 'POST' });
        await load();
        const label = t(`admin.sync.action.${action}`);
        if (result && result.error) setStatus('error', t('admin.sync.status.action_failed', { node: nodeId, action: label, error: result.error }));
        else setStatus('success', t('admin.sync.status.action_done', { node: nodeId, action: label }));
      } catch (error) {
        setStatus('error', error.message);
      } finally {
        busyPeer.value = '';
      }
    }

    function askResync(peer) {
      if (!peer || !peer.nodeId) return;
      resyncTarget.value = peer;
    }

    async function confirmResync() {
      const peer = resyncTarget.value;
      if (!peer || !peer.nodeId) return;
      resyncing.value = true;
      busyPeer.value = `resync:${peer.nodeId}`;
      try {
        await syncRequest(`/api/admin/sync/peers/${encodeURIComponent(peer.nodeId)}/resync`, { method: 'POST' });
        resyncTarget.value = null;
        await load();
        setStatus('success', t('admin.sync.status.action_done', { node: peer.nodeId, action: t('admin.sync.action.resync') }));
      } catch (error) {
        setStatus('error', error.message);
      } finally {
        resyncing.value = false;
        busyPeer.value = '';
      }
    }

    async function resolveConflict(conflict, resolution) {
      const id = conflict && conflict.id;
      if (!id) return;
      busyConflict.value = id;
      try {
        await syncRequest(`/api/admin/sync/conflicts/${encodeURIComponent(id)}/resolve`, {
          method: 'POST',
          body: JSON.stringify({ resolution })
        });
        await load();
        setStatus('success', t(resolution === 'keep_local' ? 'admin.sync.status.kept_local' : 'admin.sync.status.dismissed'));
      } catch (error) {
        setStatus('error', error.message);
      } finally {
        busyConflict.value = '';
      }
    }

    function renderDisabled() {
      return html`<div class="adm-card" id="syncDisabled">
        <div class="adm-card-head">
          <h2 class="adm-card-title">${t('admin.sync.disabled_title')}</h2>
          <span class="napi-badge">${t('admin.sync.disabled_badge')}</span>
        </div>
        <div class="adm-card-section">
          <div class="admin-note admin-note-warning">
            <p class="adm-note-title">${t('admin.sync.disabled_lead')}</p>
            <p class="adm-note-sub">${t('admin.sync.disabled_hint')}</p>
          </div>
          <dl class="adm-setting-list">
            <div><dt>SYNC_ENABLED</dt><dd class="is-mono">true</dd></div>
            <div><dt>SYNC_NODE_ID</dt><dd class="is-mono">node-a</dd></div>
            <div><dt>SYNC_SHARED_SECRET</dt><dd class="is-mono">${t('admin.sync.disabled_secret')}</dd></div>
            <div><dt>SYNC_PEERS</dt><dd class="is-mono">node-b=https://sso-b.example.com</dd></div>
          </dl>
        </div>
      </div>`;
    }

    function renderPeerRow(peer) {
      const nodeId = peer.nodeId || '';
      const canAct = Boolean(nodeId) && !busyPeer.value;
      const pushing = busyPeer.value === `push:${nodeId}`;
      const pulling = busyPeer.value === `pull:${nodeId}`;
      const resyncingThis = busyPeer.value === `resync:${nodeId}`;
      const latency = peer.lastLatencyMs === null || peer.lastLatencyMs === undefined
        ? '—'
        : `${numberText(peer.lastLatencyMs)} ms`;
      return html`<tr key=${nodeId}>
        <td><div class="admin-cell-stack">
          <span class="admin-cell-strong">${nodeId}</span>
          <span class="admin-cell-sub">${peer.baseUrl || ''}</span>
        </div></td>
        <td><span class=${'napi-badge ' + peerStatusTone(peer.status)}>${peer.status || t('admin.sync.value.unknown')}</span></td>
        <td class="admin-cell-sub">${numberText(peer.lastPushedSeq ?? 0)}</td>
        <td class="admin-cell-sub">${numberText(peer.lastPulledSeq ?? 0)}</td>
        <td class="admin-cell-sub">${latency}</td>
        <td class="admin-cell-sub">${peer.lastError ? html`<span class="adm-truncate" title=${peer.lastError}>${peer.lastError}</span>` : '—'}</td>
        <td><div class="admin-row-actions">
          <button class="adm-btn is-sm" type="button" disabled=${!canAct} onClick=${() => peerAction(peer, 'push')}>
            ${icon('upload')}${pushing ? t('admin.sync.action.working') : t('admin.sync.action.push')}
          </button>
          <button class="adm-btn is-sm" type="button" disabled=${!canAct} onClick=${() => peerAction(peer, 'pull')}>
            ${icon('download')}${pulling ? t('admin.sync.action.working') : t('admin.sync.action.pull')}
          </button>
          <button class="adm-btn is-sm is-danger-text" type="button" disabled=${!canAct} onClick=${() => askResync(peer)}>
            ${icon('sync')}${resyncingThis ? t('admin.sync.action.working') : t('admin.sync.action.resync')}
          </button>
        </div></td>
      </tr>`;
    }

    function renderConflictRow(conflict) {
      const id = conflict.id || '';
      const busy = busyConflict.value === id;
      return html`<tr key=${id}>
        <td><div class="admin-cell-stack">
          <span class="admin-cell-strong">${conflict.entityType || ''}</span>
          <span class="admin-cell-sub">${conflict.entityKey || ''}</span>
        </div></td>
        <td><span class="napi-badge napi-badge-warning">${conflict.conflictType || ''}</span></td>
        <td class="admin-cell-sub">${conflict.originNodeId || ''}</td>
        <td class="admin-cell-sub">${conflict.reason || ''}</td>
        <td class="admin-cell-sub">${dateText(conflict.createdAt, t('common.not_recorded'))}</td>
        <td><div class="admin-row-actions">
          <button class="adm-btn is-sm is-primary" type="button" disabled=${busy} onClick=${() => resolveConflict(conflict, 'keep_local')}>
            ${t('admin.sync.action.keep_local')}
          </button>
          <button class="adm-btn is-sm" type="button" disabled=${busy} onClick=${() => resolveConflict(conflict, 'dismissed')}>
            ${t('admin.sync.action.dismiss')}
          </button>
        </div></td>
      </tr>`;
    }

    function renderResyncModal() {
      const target = resyncTarget.value;
      const busy = resyncing.value;
      return html`<${Modal} open=${Boolean(target)} id="syncResyncModal" closeId="syncResyncCloseBtn" size="sm"
        title=${t('admin.sync.resync.title')} subtitle=${t('admin.sync.resync.subtitle')}
        onClose=${() => { if (!busy) resyncTarget.value = null; }}>
        ${{ default: () => html`
          <p class="adm-hint is-lead">${t('admin.sync.resync.body', { node: target ? target.nodeId : '' })}</p>
          <p class="adm-hint">${t('admin.sync.resync.warning')}</p>`,
          footer: () => html`
            <button class="adm-btn" id="syncResyncCancelBtn" type="button" disabled=${busy} onClick=${() => { resyncTarget.value = null; }}>${t('common.action.cancel')}</button>
            <button class="adm-btn is-primary is-danger-text" id="syncResyncConfirmBtn" type="button" disabled=${busy} onClick=${confirmResync}>
              ${icon('sync')}${busy ? t('admin.sync.action.working') : t('admin.sync.action.resync')}
            </button>` }}
      <//>`;
    }

    return () => {
      const data = overview.value || {};
      const peerRows = peers.value;
      const conflictRows = conflicts.value;
      const conflictColumns = 6;
      const peerColumns = 7;
      return html`<section class="adm-page" data-page="sync">
        <${PageHead} title=${props.title || t('admin.nav.sync')}>
          <button class="adm-btn" id="syncRefreshBtn" type="button" disabled=${loading.value} onClick=${refresh}>
            ${icon('refresh')}${t('common.action.refresh')}
          </button>
        <//>
        <${StatusBar} status=${status} />

        ${!loaded.value && loading.value ? html`<div class="adm-card"><p class="admin-cell-sub adm-pad">${t('common.loading')}</p></div>` : null}
        ${loaded.value && !enabled.value ? renderDisabled() : null}

        ${loaded.value && enabled.value ? html`
          <div class="adm-filter-card">
            <div class="adm-stats" role="group" aria-label=${t('admin.sync.stats.label')}>
              <span class="adm-stat" data-stat="node">
                <span class="adm-stat-bar tone-primary" aria-hidden="true"></span>
                <span class="adm-stat-label">${t('admin.sync.stats.node')}</span>
                <span class="adm-stat-value">${data.nodeId || '—'}</span>
              </span>
              <${StatBadge} testid="latest_seq" label=${t('admin.sync.stats.latest_seq')} value=${numberText(data.latestSeq ?? 0)} tone="sky" clickable=${false} />
              <${StatBadge} testid="peers" label=${t('admin.sync.stats.peers')} value=${`${numberText(healthyPeers.value)} / ${numberText(peerRows.length)}`} tone="success" clickable=${false} />
              <${StatBadge} testid="conflicts" label=${t('admin.sync.stats.conflicts')} value=${numberText(openConflictCount.value)} tone=${openConflictCount.value ? 'warning' : 'neutral'} clickable=${false} />
            </div>
          </div>

          <div class="adm-card">
            <div class="adm-card-head">
              <h2 class="adm-card-title">${t('admin.sync.peers.title')}</h2>
              <span class="admin-cell-sub">${t('admin.sync.peers.subtitle')}</span>
            </div>
            <div class="napi-table-scroll">
              <table class="napi-table">
                <thead><tr>
                  <th>${t('admin.sync.peers.node')}</th>
                  <th>${t('admin.sync.peers.status')}</th>
                  <th>${t('admin.sync.peers.pushed')}</th>
                  <th>${t('admin.sync.peers.pulled')}</th>
                  <th>${t('admin.sync.peers.latency')}</th>
                  <th>${t('admin.sync.peers.last_error')}</th>
                  <th class="is-right">${t('admin.sync.peers.action')}</th>
                </tr></thead>
                <tbody id="syncPeerTableBody">
                  ${!peerRows.length
                    ? html`<tr class="adm-empty-row"><td colspan=${peerColumns}><div class="napi-empty">${icon('lan')}<p class="napi-empty-title">${t('admin.sync.peers.empty')}</p></div></td></tr>`
                    : peerRows.map(renderPeerRow)}
                </tbody>
              </table>
            </div>
          </div>

          <div class="adm-card">
            <div class="adm-card-head">
              <h2 class="adm-card-title">${t('admin.sync.conflicts.title')}</h2>
              <span class="admin-cell-sub">${t('admin.sync.conflicts.subtitle')}</span>
            </div>
            <div class="napi-table-scroll">
              <table class="napi-table">
                <thead><tr>
                  <th>${t('admin.sync.conflicts.entity')}</th>
                  <th>${t('admin.sync.conflicts.type')}</th>
                  <th>${t('admin.sync.conflicts.origin')}</th>
                  <th>${t('admin.sync.conflicts.reason')}</th>
                  <th>${t('admin.sync.conflicts.created')}</th>
                  <th class="is-right">${t('admin.sync.conflicts.action')}</th>
                </tr></thead>
                <tbody id="syncConflictTableBody">
                  ${!conflictRows.length
                    ? html`<tr class="adm-empty-row"><td colspan=${conflictColumns}><div class="napi-empty">${icon('check_circle')}<p class="napi-empty-title">${t('admin.sync.conflicts.empty')}</p></div></td></tr>`
                    : conflictRows.map(renderConflictRow)}
                </tbody>
              </table>
            </div>
          </div>
        ` : null}

        ${renderResyncModal()}
      </section>`;
    };
  }
};
