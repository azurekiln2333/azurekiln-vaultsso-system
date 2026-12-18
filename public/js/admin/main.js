// VaultSSO admin SPA — entry: History-API router, inset-sidebar shell, account menu.
import { html, h, ref, reactive, computed, onMounted, onBeforeUnmount, KeepAlive, t, L, lang, setLanguage, icon, initial, storageGet, storageSet } from './core.js';
import UsersPage from './pages/users.js';
import UserDetailPage from './pages/user-detail.js';
import BindingsPage from './pages/bindings.js';
import AppsPage from './pages/apps.js';
import TokensPage from './pages/tokens.js';
import SecurityPage, { SECURITY_TABS } from './pages/security.js';
import SmtpPage from './pages/smtp.js';
import SyncPage from './pages/sync.js';

const { createApp } = window.Vue;

/* ---------------------------------------------------------------- routes */

const NAV_GROUPS = [
  { key: 'admin.nav.section_identity', items: [
    { id: 'users', path: '/admin/users', icon: 'group', key: 'admin.nav.users' },
    { id: 'bindings', path: '/admin/bindings', icon: 'account_tree', key: 'admin.nav.account_bindings' }
  ] },
  { key: 'admin.nav.section_access', items: [
    { id: 'apps', path: '/admin/apps', icon: 'apps', key: 'admin.nav.apps' },
    { id: 'security', path: '/admin/security', icon: 'verified_user', key: 'admin.nav.security' },
    { id: 'smtp', path: '/admin/smtp', icon: 'outgoing_mail', key: 'admin.nav.smtp' }
  ] },
  { key: 'admin.nav.section_operations', items: [
    { id: 'tokens', path: '/admin/tokens', icon: 'vpn_key', key: 'admin.nav.tokens' },
    { id: 'sync', path: '/admin/sync', icon: 'sync', key: 'admin.nav.sync' }
  ] }
];

const PAGES = {
  users: UsersPage,
  user: UserDetailPage,
  bindings: BindingsPage,
  apps: AppsPage,
  tokens: TokensPage,
  security: SecurityPage,
  smtp: SmtpPage,
  sync: SyncPage
};

const LEGACY_SECURITY_ANCHORS = {
  '#login-protection': 'login',
  '#account-policy': 'account',
  '#external-providers': 'providers',
  '#phone-auth': 'phone',
  '#login-audit': 'audit'
};

// Old page URLs keep working; they resolve to the clean path without a hash.
function legacyTarget(location) {
  const path = location.pathname.toLowerCase().replace(/\/+$/, '');
  const query = new URLSearchParams(location.search);
  switch (path) {
    case '':
    case '/admin':
    case '/admin.html':
    case '/users.html':
      return '/admin/users';
    case '/user.html': {
      const id = query.get('id') || '';
      const focus = location.hash === '#phoneInput' ? '?focus=phone' : '';
      return id ? `/admin/users/${encodeURIComponent(id)}${focus}` : '/admin/users';
    }
    case '/apps.html': return '/admin/apps';
    case '/tokens.html': return '/admin/tokens';
    case '/sync.html': return '/admin/sync';
    case '/smtp.html': return '/admin/smtp';
    case '/account-bindings.html': return '/admin/bindings';
    case '/security.html': {
      const tab = LEGACY_SECURITY_ANCHORS[location.hash];
      return tab ? `/admin/security/${tab}` : '/admin/security';
    }
    default:
      return null;
  }
}

function parseRoute(location) {
  const parts = location.pathname.replace(/\/+$/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const query = Object.fromEntries(new URLSearchParams(location.search));
  if (parts[0] !== 'admin') return { name: 'users', params: {}, query, nav: 'users' };
  const [, section, arg] = parts;
  if (section === 'users' && arg) return { name: 'user', params: { id: arg }, query, nav: 'users' };
  if (section === 'security') {
    const tab = SECURITY_TABS.some(item => item.id === arg) ? arg : SECURITY_TABS[0].id;
    return { name: 'security', params: { tab }, query, nav: 'security' };
  }
  if (PAGES[section]) return { name: section, params: {}, query, nav: section };
  return { name: 'users', params: {}, query, nav: 'users' };
}

function routeKey(route) {
  return route.name === 'user' ? `user:${route.params.id}` : route.name;
}

/* ------------------------------------------------------------------ app */

const App = {
  setup() {
    const legacy = legacyTarget(window.location);
    if (legacy && legacy !== window.location.pathname + window.location.search) {
      window.history.replaceState(null, '', legacy);
    }

    const route = ref(parseRoute(window.location));
    const collapsed = ref(storageGet('admin_sidebar_collapsed', '0') === '1');
    const drawerOpen = ref(false);
    const accountOpen = ref(false);
    const account = reactive({ name: '', email: '', avatar: '' });

    function navigate(path, { replace = false } = {}) {
      const current = window.location.pathname + window.location.search;
      if (path !== current) window.history[replace ? 'replaceState' : 'pushState'](null, '', path);
      route.value = parseRoute(window.location);
      drawerOpen.value = false;
      accountOpen.value = false;
      const main = document.getElementById('adminMain');
      if (main) main.scrollTop = 0;
    }

    function onPopState() { route.value = parseRoute(window.location); }
    function onDocumentClick(event) {
      if (!event.target.closest('#adminAccount')) accountOpen.value = false;
    }
    function onKeydown(event) {
      if (event.key === 'Escape') { accountOpen.value = false; drawerOpen.value = false; }
    }

    onMounted(() => {
      window.addEventListener('popstate', onPopState);
      document.addEventListener('click', onDocumentClick);
      document.addEventListener('keydown', onKeydown);
      fetch('/api/me', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
        .then(response => (response.ok ? response.json() : null))
        .then(payload => {
          const user = payload && payload.user;
          if (!user) return;
          account.name = user.name || user.username || '';
          account.email = user.email || user.username || '';
          account.avatar = user.avatar || '';
        })
        .catch(() => {});
    });
    onBeforeUnmount(() => {
      window.removeEventListener('popstate', onPopState);
      document.removeEventListener('click', onDocumentClick);
      document.removeEventListener('keydown', onKeydown);
    });

    function toggleSidebar() {
      if (window.matchMedia('(max-width: 1023.98px)').matches) {
        drawerOpen.value = !drawerOpen.value;
      } else {
        collapsed.value = !collapsed.value;
        storageSet('admin_sidebar_collapsed', collapsed.value ? '1' : '0');
      }
    }

    const currentItem = computed(() => NAV_GROUPS.flatMap(group => group.items).find(item => item.id === route.value.nav));
    const pageTitle = computed(() => (currentItem.value ? t(currentItem.value.key) : ''));

    function linkHandler(path) {
      return event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        navigate(path);
      };
    }

    // Pages receive the router so they can link and replace their own URL (filters, tabs).
    const router = { navigate, linkHandler };

    function navItem(item) {
      const active = route.value.nav === item.id;
      return html`<a class=${'adm-nav-item' + (active ? ' is-active' : '')} href=${item.path}
        data-nav-id=${item.id} aria-current=${active ? 'page' : null} title=${collapsed.value ? t(item.key) : null}
        onClick=${linkHandler(item.path)}>
        ${icon(item.icon, 'adm-nav-icon')}
        <span class="adm-nav-label">${t(item.key)}</span>
      </a>`;
    }

    function renderSidebar() {
      return html`<aside class=${'adm-sidebar' + (drawerOpen.value ? ' is-open' : '')} id="adminSidebar" aria-label=${t('admin.nav.brand_subtitle')}>
        <nav class="adm-sidebar-scroll">
          ${NAV_GROUPS.map(group => html`<div class="adm-nav-group">
            <p class="adm-nav-caption">${t(group.key)}</p>
            ${group.items.map(navItem)}
          </div>`)}
        </nav>
        <div class="adm-sidebar-foot">
          <a class="adm-nav-item" href="/api-docs.html" target="_blank" rel="noopener" title=${L('nav.docs_hint')}>
            ${icon('menu_book', 'adm-nav-icon')}
            <span class="adm-nav-label">${t('admin.nav.docs')}</span>
            ${icon('open_in_new', 'adm-nav-trail')}
          </a>
          <a class="adm-nav-item" href="/profile">
            ${icon('account_circle', 'adm-nav-icon')}
            <span class="adm-nav-label">${t('admin.nav.profile')}</span>
          </a>
        </div>
      </aside>`;
    }

    function renderHeader() {
      const name = account.name || t('common.loading');
      return html`<header class="adm-header" id="adminTopbar">
        <div class="adm-header-start">
          <button class="adm-icon-btn" type="button" data-admin-collapse aria-controls="adminSidebar"
            aria-label=${L('nav.collapse')} title=${L('nav.collapse')} onClick=${toggleSidebar}>${icon(collapsed.value ? 'left_panel_open' : 'left_panel_close')}</button>
          <a class="adm-brand" href="/admin/users" onClick=${linkHandler('/admin/users')}>
            <span class="adm-brand-mark" aria-hidden="true">${icon('shield_lock')}</span>
            <span class="adm-brand-name">${t('common.brand')}</span>
            <span class="adm-brand-sub">${t('admin.nav.brand_subtitle')}</span>
          </a>
        </div>
        <div class="adm-header-end">
          <div class="adm-lang" role="group" aria-label="Language">
            ${[['zh', '简'], ['zh-TW', '繁'], ['en', 'EN']].map(([code, label]) => html`<button type="button"
              class=${lang.value === code ? 'is-active' : ''} aria-pressed=${String(lang.value === code)}
              data-language-switch=${code} onClick=${() => setLanguage(code)}>${label}</button>`)}
          </div>
          <div class="adm-account" id="adminAccount">
            <button class="adm-account-trigger" id="adminAccountBtn" type="button" aria-haspopup="menu"
              aria-expanded=${String(accountOpen.value)} aria-controls="adminAccountMenu"
              onClick=${event => { event.stopPropagation(); accountOpen.value = !accountOpen.value; }}>
              <span class="adm-avatar" id="adminAccountAvatar">${account.avatar ? html`<img src=${account.avatar} alt="" />` : initial(account.name, 'V')}</span>
              <span class="adm-account-name" id="adminAccountName">${name}</span>
              ${icon('expand_more', 'adm-account-caret')}
            </button>
            ${accountOpen.value ? html`<div class="adm-menu" id="adminAccountMenu" role="menu" aria-labelledby="adminAccountBtn">
              <div class="adm-menu-meta">
                <p class="adm-menu-name" id="adminAccountMenuName">${account.name || t('common.user_fallback')}</p>
                <p class="adm-menu-email" id="adminAccountMenuEmail">${account.email}</p>
              </div>
              <a class="adm-menu-item" role="menuitem" href="/profile">${icon('person')}${t('common.action.profile')}</a>
              <a class="adm-menu-item is-danger" role="menuitem" href="/oauth2/logout">${icon('logout')}${t('common.action.logout')}</a>
            </div>` : null}
          </div>
        </div>
      </header>`;
    }

    return () => {
      const current = route.value;
      document.title = `${t('common.brand')} | ${pageTitle.value || t('admin.nav.brand_subtitle')}`;
      const Page = PAGES[current.name] || UsersPage;
      return html`<div class=${'adm-app' + (collapsed.value ? ' is-collapsed' : '')}>
        ${renderHeader()}
        <div class="adm-frame">
          ${renderSidebar()}
          <main class="adm-inset" id="adminMain" data-admin-route=${current.name}>
            ${h(KeepAlive, { max: 6 }, [h(Page, { key: routeKey(current), route: current, router, title: pageTitle.value })])}
          </main>
        </div>
        <div class=${'adm-overlay' + (drawerOpen.value ? ' is-open' : '')} id="adminOverlay" onClick=${() => { drawerOpen.value = false; }}></div>
      </div>`;
    };
  }
};

createApp(App).mount('#adminApp');
