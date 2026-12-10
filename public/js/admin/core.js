// VaultSSO admin SPA — shared runtime: rendering, i18n bridge, HTTP helpers and UI primitives.
// No build step: Vue runtime (global build) + htm tagged templates. Nothing here evaluates strings,
// so the strict CSP (script-src 'self') stays unchanged.

const Vue = window.Vue;
export const { h, ref, reactive, computed, watch, onMounted, onBeforeUnmount, onActivated, nextTick, Teleport, KeepAlive } = Vue;
export const html = window.htm.bind(h);

/* ------------------------------------------------------------------ i18n */

const i18n = window.VaultI18n || null;
export const lang = ref(i18n ? i18n.getLanguage() : 'zh');
document.addEventListener('vaultsso:languagechange', event => {
  lang.value = (event.detail && event.detail.language) || (i18n ? i18n.getLanguage() : 'zh');
});

export function setLanguage(code) {
  if (i18n) i18n.setLanguage(code);
}

// Shared translation table (VaultI18n). Reading lang.value registers a render dependency.
export function t(key, vars) {
  void lang.value;
  return i18n ? i18n.t(key, vars || {}) : key;
}

export function resolveMessage(payload, fallbackKey, vars) {
  void lang.value;
  return i18n ? i18n.resolveMessage(payload, fallbackKey, vars || {}) : (payload && payload.error_description) || fallbackKey;
}

// Strings that only the admin SPA uses.
const LOCAL = {
  zh: {
    'nav.collapse': '收起 / 展开侧边栏',
    'nav.docs_hint': '在新标签页打开',
    'filter.all': '全部',
    'filter.reset': '清除筛选',
    'filter.status': '状态',
    'filter.role': '角色',
    'filter.email': '邮箱',
    'filter.phone': '手机',
    'filter.result': '筛选结果',
    'list.loading': '正在加载…',
    'list.empty': '没有符合条件的记录',
    'list.total': '共 {count} 条',
    'list.page_size': '每页',
    'list.prev': '上一页',
    'list.next': '下一页',
    'view.list': '列表',
    'view.cards': '卡片',
    'action.close': '关闭',
    'action.details': '详情',
    'action.dismiss': '关闭提示'
  },
  'zh-TW': {
    'nav.collapse': '收合 / 展開側邊欄',
    'nav.docs_hint': '在新分頁開啟',
    'filter.all': '全部',
    'filter.reset': '清除篩選',
    'filter.status': '狀態',
    'filter.role': '角色',
    'filter.email': '電子郵件',
    'filter.phone': '手機',
    'filter.result': '篩選結果',
    'list.loading': '正在載入…',
    'list.empty': '沒有符合條件的記錄',
    'list.total': '共 {count} 筆',
    'list.page_size': '每頁',
    'list.prev': '上一頁',
    'list.next': '下一頁',
    'view.list': '清單',
    'view.cards': '卡片',
    'action.close': '關閉',
    'action.details': '詳情',
    'action.dismiss': '關閉提示'
  },
  en: {
    'nav.collapse': 'Collapse / expand sidebar',
    'nav.docs_hint': 'Opens in a new tab',
    'filter.all': 'All',
    'filter.reset': 'Clear filters',
    'filter.status': 'Status',
    'filter.role': 'Role',
    'filter.email': 'Email',
    'filter.phone': 'Phone',
    'filter.result': 'Filtered',
    'list.loading': 'Loading…',
    'list.empty': 'No matching records',
    'list.total': '{count} total',
    'list.page_size': 'Per page',
    'list.prev': 'Previous',
    'list.next': 'Next',
    'view.list': 'List',
    'view.cards': 'Cards',
    'action.close': 'Close',
    'action.details': 'Details',
    'action.dismiss': 'Dismiss'
  }
};

export function L(key, vars) {
  const table = LOCAL[lang.value] || LOCAL.zh;
  const template = Object.prototype.hasOwnProperty.call(table, key) ? table[key] : (LOCAL.zh[key] || key);
  return vars ? template.replace(/\{(\w+)\}/g, (_, name) => (vars[name] ?? '')) : template;
}

export function locale() {
  return lang.value === 'en' ? 'en-US' : lang.value === 'zh-TW' ? 'zh-TW' : 'zh-CN';
}

export function dateText(value, fallback = '未记录') {
  if (!value) return fallback;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? fallback : date.toLocaleString(locale());
}

export function numberText(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  try { return new Intl.NumberFormat(locale()).format(number); } catch { return String(number); }
}

/* ------------------------------------------------------------------ HTTP */

function redirectForAuth(status) {
  if (status === 401) window.location.href = '/oauth2/authorize';
  if (status === 403) window.location.href = '/oauth2/error?error=access_denied';
}

// JSON request used by the user, security and detail screens (same contract as the former page scripts).
export async function request(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const payload = response.status === 204 ? null : await response.json();
  if (response.status === 401) { redirectForAuth(401); throw new Error('登录已过期'); }
  if (response.status === 403) { redirectForAuth(403); throw new Error('没有权限'); }
  if (!response.ok) throw new Error((payload && payload.error_description) || '请求失败');
  return payload;
}

// Raw request that returns { response, payload } (clients and tokens resolve their own messages).
export async function requestRaw(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const text = response.status === 204 ? '' : await response.text();
  let payload = null;
  if (text) {
    try { payload = JSON.parse(text); } catch { payload = null; }
  }
  redirectForAuth(response.status);
  return { response, payload };
}

/* ------------------------------------------------------------- utilities */

export function initial(value, fallback = '?') {
  return String(value || fallback).trim().charAt(0).toUpperCase() || fallback;
}

export function useStatus() {
  const state = reactive({ kind: '', message: '' });
  function set(kind, message) {
    state.kind = message ? kind : '';
    state.message = message || '';
  }
  function clear() { set('', ''); }
  return { state, set, clear };
}

// Two-step confirmation for destructive row actions (click once to arm, again within the window).
export function usePendingConfirm(timeoutMs = 4000) {
  const pending = ref('');
  let timer = null;
  function arm(id) {
    pending.value = id;
    clearTimeout(timer);
    timer = setTimeout(() => { pending.value = ''; }, timeoutMs);
  }
  function reset() {
    clearTimeout(timer);
    pending.value = '';
  }
  onBeforeUnmount(reset);
  return { pending, arm, reset };
}

export function storageGet(key, fallback) {
  try { const value = window.localStorage.getItem(key); return value === null ? fallback : value; } catch { return fallback; }
}

export function storageSet(key, value) {
  try { window.localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}

/* ---------------------------------------------------------- UI primitives */

export function icon(name, extraClass = '') {
  return html`<span class=${'material-symbols-outlined ' + extraClass} aria-hidden="true">${name}</span>`;
}

// Page feedback line. #statusBar always exists (tests and assistive tech read it); it is hidden when empty.
export const StatusBar = {
  props: { status: Object, id: { type: String, default: 'statusBar' } },
  setup(props) {
    return () => {
      const state = props.status || {};
      const kind = state.kind === 'error' ? 'error' : state.kind === 'success' ? 'success' : state.kind ? 'info' : '';
      return html`<div id=${props.id} class=${'admin-status' + (kind ? ` admin-status-${kind}` : '')}
        role="status" aria-live="polite" hidden=${!state.message}>
        <span class="admin-status-text">${state.message}</span>
        <button class="admin-status-close" type="button" aria-label=${L('action.dismiss')}
          onClick=${() => { state.kind = ''; state.message = ''; }}>${icon('close')}</button>
      </div>`;
    };
  }
};

// Page title row inside the content card.
export const PageHead = {
  props: { title: String },
  setup(props, { slots }) {
    return () => html`<div class="adm-page-head">
      <h1 class="adm-page-title">${props.title}</h1>
      <div class="adm-page-actions">${slots.default ? slots.default() : null}</div>
    </div>`;
  }
};

// new-api style compact counter chip. Clickable chips apply a filter.
export const StatBadge = {
  props: { label: String, value: [String, Number], tone: { type: String, default: 'primary' }, active: Boolean, clickable: { type: Boolean, default: true }, testid: String },
  emits: ['select'],
  setup(props, { emit }) {
    return () => {
      const body = [
        html`<span class=${'adm-stat-bar tone-' + props.tone} aria-hidden="true"></span>`,
        html`<span class="adm-stat-label">${props.label}</span>`,
        html`<span class="adm-stat-value">${props.value}</span>`
      ];
      if (!props.clickable) return html`<span class="adm-stat" data-stat=${props.testid}>${body}</span>`;
      return html`<button type="button" class=${'adm-stat is-clickable' + (props.active ? ' is-active' : '')}
        aria-pressed=${String(Boolean(props.active))} data-stat=${props.testid} onClick=${() => emit('select')}>${body}</button>`;
    };
  }
};

// Native select styled as a compact filter control.
export const FilterSelect = {
  props: { id: String, label: String, modelValue: String, options: Array },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => html`<label class=${'adm-filter' + (props.modelValue ? ' is-set' : '')}>
      <span class="adm-filter-label">${props.label}</span>
      <select id=${props.id} class="adm-filter-select" value=${props.modelValue}
        aria-label=${props.label}
        onChange=${event => emit('update:modelValue', event.target.value)}>
        ${props.options.map(option => html`<option value=${option.value} selected=${option.value === props.modelValue}>${option.label}</option>`)}
      </select>
    </label>`;
  }
};

export const SearchBox = {
  props: { id: String, modelValue: String, placeholder: String, label: String },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => html`<label class="adm-search">
      ${icon('search')}
      <input id=${props.id} class="adm-input" type="search" value=${props.modelValue}
        placeholder=${props.placeholder} aria-label=${props.label || props.placeholder}
        onInput=${event => emit('update:modelValue', event.target.value)} />
    </label>`;
  }
};

// Centered dialog. The backdrop blurs the page and does not close the dialog on click (by request);
// only the explicit close / cancel controls close it.
export const Modal = {
  props: { open: Boolean, id: String, title: String, subtitle: String, size: { type: String, default: 'md' }, closeId: String },
  emits: ['close'],
  setup(props, { emit, slots }) {
    const dialog = ref(null);
    watch(() => props.open, open => {
      document.documentElement.classList.toggle('adm-modal-open', Boolean(open));
      if (open) nextTick(() => {
        const target = dialog.value && dialog.value.querySelector('[data-autofocus], input:not([type=hidden]):not([disabled]), textarea, select, button');
        if (target) target.focus({ preventScroll: true });
      });
    });
    onBeforeUnmount(() => document.documentElement.classList.remove('adm-modal-open'));
    return () => html`<${Teleport} to="body">
      ${props.open ? html`<div class="adm-modal-backdrop" id=${props.id}>
        <div class=${'adm-modal size-' + props.size} role="dialog" aria-modal="true" aria-label=${props.title} ref=${dialog}>
          <div class="adm-modal-head">
            <div class="adm-modal-titles">
              <h2 class="adm-modal-title">${props.title}</h2>
              ${props.subtitle ? html`<p class="adm-modal-subtitle">${props.subtitle}</p>` : null}
            </div>
            <button class="adm-icon-btn" id=${props.closeId} type="button" aria-label=${L('action.close')} onClick=${() => emit('close')}>${icon('close')}</button>
          </div>
          <div class="adm-modal-body">${slots.default ? slots.default() : null}</div>
          ${slots.footer ? html`<div class="adm-modal-foot">${slots.footer()}</div>` : null}
        </div>
      </div>` : null}
    <//>`;
  }
};

// Client-side pagination footer.
export const Pager = {
  props: { total: Number, page: Number, pageSize: Number, sizes: { type: Array, default: () => [20, 50, 100] } },
  emits: ['update:page', 'update:pageSize'],
  setup(props, { emit }) {
    return () => {
      const pages = Math.max(1, Math.ceil(props.total / props.pageSize));
      const current = Math.min(props.page, pages);
      const numbers = [];
      for (let n = Math.max(1, current - 2); n <= Math.min(pages, current + 2); n += 1) numbers.push(n);
      return html`<div class="adm-pager">
        <span class="adm-pager-total">${L('list.total', { count: numberText(props.total) })}</span>
        <label class="adm-pager-size">
          <span>${L('list.page_size')}</span>
          <select class="adm-filter-select" value=${String(props.pageSize)} onChange=${event => { emit('update:pageSize', Number(event.target.value)); emit('update:page', 1); }}>
            ${props.sizes.map(size => html`<option value=${String(size)} selected=${size === props.pageSize}>${size}</option>`)}
          </select>
        </label>
        <div class="adm-pager-nav">
          <button class="adm-icon-btn" type="button" disabled=${current <= 1} aria-label=${L('list.prev')} onClick=${() => emit('update:page', current - 1)}>${icon('chevron_left')}</button>
          ${numbers.map(n => html`<button type="button" class=${'adm-page-num' + (n === current ? ' is-current' : '')} aria-current=${n === current ? 'page' : null} onClick=${() => emit('update:page', n)}>${n}</button>`)}
          <button class="adm-icon-btn" type="button" disabled=${current >= pages} aria-label=${L('list.next')} onClick=${() => emit('update:page', current + 1)}>${icon('chevron_right')}</button>
        </div>
      </div>`;
    };
  }
};

export function badge(text, tone = '', iconName = '') {
  return html`<span class=${'napi-badge' + (tone ? ` napi-badge-${tone}` : '')}>${iconName ? icon(iconName) : null}${text}</span>`;
}

export function emptyRow(colspan, text, iconName = 'inbox') {
  return html`<tr class="adm-empty-row"><td colspan=${colspan}><div class="napi-empty">${icon(iconName)}<p class="napi-empty-title">${text}</p></div></td></tr>`;
}

export function loadingRow(colspan) {
  return html`<tr class="adm-empty-row"><td colspan=${colspan}><div class="napi-empty is-loading">${icon('progress_activity', 'adm-spin')}<p>${L('list.loading')}</p></div></td></tr>`;
}
