(function () {
  const page = document.documentElement.getAttribute('data-admin-page') || '';
  const isShell = document.documentElement.hasAttribute('data-admin-shell');
  // Embedded pages (inside the admin shell iframe) must not inject their own chrome.
  const isEmbedded = window.self !== window.top || new URLSearchParams(window.location.search).has('embed');

  const NAV_GROUPS = [
    {
      key: 'admin.nav.section_identity',
      items: [
        { id: 'users', href: '/users.html', icon: 'group', key: 'admin.nav.users', label: '用户管理' },
        { id: 'account-bindings', href: '/account-bindings.html', icon: 'account_tree', key: 'admin.nav.account_bindings', label: '用户应用' }
      ]
    },
    {
      key: 'admin.nav.section_access',
      items: [
        { id: 'apps', href: '/apps.html', icon: 'apps', key: 'admin.nav.apps', label: '应用管理' },
        { id: 'security', href: '/security.html', icon: 'verified_user', key: 'admin.nav.security', label: '安全设置' },
        { id: 'smtp', href: '/smtp.html', icon: 'outgoing_mail', key: 'admin.nav.smtp', label: '发件设置' }
      ]
    },
    {
      key: 'admin.nav.section_operations',
      items: [
        { id: 'tokens', href: '/tokens.html', icon: 'vpn_key', key: 'admin.nav.tokens', label: '令牌审计' }
      ]
    }
  ];
  const NAV_ITEMS = NAV_GROUPS.flatMap(group => group.items);
  const RESOURCE_ITEMS = [
    { id: 'docs', href: '/api-docs.html', icon: 'menu_book', key: 'admin.nav.docs', label: 'API 文档' }
  ];
  const ALL_ROUTES = NAV_ITEMS.concat(RESOURCE_ITEMS);

  function t(key, variables) {
    return window.VaultI18n ? window.VaultI18n.t(key, variables) : key;
  }

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function routeById(routeId) {
    return ALL_ROUTES.find(item => item.id === routeId) || NAV_ITEMS[0];
  }

  function groupForRoute(routeId) {
    return NAV_GROUPS.find(group => group.items.some(item => item.id === routeId));
  }

  function navItemHtml(item, activeId) {
    const isActive = activeId === item.id;
    return `<a class="admin-nav-item ${isActive ? 'active' : ''}" href="${item.href}" data-nav-id="${item.id}" title="${escapeHtml(t(item.key))}" aria-current="${isActive ? 'page' : 'false'}">
      <span class="admin-nav-icon" aria-hidden="true"><span class="material-symbols-outlined">${item.icon}</span></span>
      <span class="admin-nav-label">${escapeHtml(t(item.key))}</span>
    </a>`;
  }

  function buildSidebarContent(activeId) {
    const resourceNav = RESOURCE_ITEMS.map(item => navItemHtml(item, activeId)).join('');
    const mainNav = NAV_GROUPS.map(group => `
        <div class="admin-nav-section">
          <p class="admin-nav-group">${escapeHtml(t(group.key))}</p>
          ${group.items.map(item => navItemHtml(item, activeId)).join('')}
        </div>`).join('');

    return `
      <div class="admin-sidebar-brand">
        <a class="admin-brand" href="/admin.html#/users" data-brand-home>
          <span class="admin-brand-logo" aria-hidden="true">
            <span class="material-symbols-outlined">shield_lock</span>
          </span>
          <span class="admin-brand-text">
            <span class="admin-brand-name">${escapeHtml(t('common.brand'))}</span>
            <span class="admin-brand-sub">${escapeHtml(t('admin.nav.brand_subtitle'))}</span>
          </span>
        </a>
        <span class="admin-brand-badge">SSO</span>
      </div>
      <nav class="admin-sidebar-scroll" aria-label="${escapeHtml(t('admin.nav.brand_subtitle'))}">
        ${mainNav}
        <div class="admin-nav-section">
          <p class="admin-nav-group">${escapeHtml(t('admin.nav.section_resources'))}</p>
          ${resourceNav}
        </div>
      </nav>
      <div class="admin-sidebar-footer">
        <a class="admin-sidebar-portal" href="/profile" title="${escapeHtml(t('common.action.profile'))}">
          <span class="admin-status-dot" aria-hidden="true"></span>
          <span class="admin-nav-label">${escapeHtml(t('common.action.profile'))}</span>
          <span class="material-symbols-outlined admin-portal-arrow" aria-hidden="true">north_east</span>
        </a>
      </div>`;
  }

  function buildTopbarHtml(activeId) {
    const route = routeById(activeId);
    const sectionGroup = groupForRoute(activeId);
    const sectionLabel = sectionGroup ? t(sectionGroup.key) : t('admin.nav.section_resources');
    const routeLabel = route ? t(route.key) : '';
    return `
      <div class="admin-topbar-start">
        <button class="admin-icon-btn admin-sidebar-toggle" type="button" data-admin-collapse title="${escapeHtml(t('admin.nav.collapse'))}" aria-label="${escapeHtml(t('admin.nav.collapse'))}" aria-controls="adminSidebar">
          <span class="material-symbols-outlined">dock_to_right</span>
        </button>
        <a class="admin-brand admin-topbar-brand" href="/admin.html#/users">
          <span class="admin-brand-logo" aria-hidden="true">
            <span class="material-symbols-outlined">shield_lock</span>
          </span>
          <span class="admin-brand-text">
            <span class="admin-brand-name">${escapeHtml(t('common.brand'))}</span>
          </span>
        </a>
        <nav class="admin-breadcrumb" id="adminBreadcrumb" aria-label="${escapeHtml(t('admin.nav.brand_subtitle'))}">
          <span class="admin-breadcrumb-section" id="adminBreadcrumbSection">${escapeHtml(sectionLabel)}</span>
          <span class="admin-breadcrumb-sep" aria-hidden="true">/</span>
          <span class="admin-breadcrumb-current" id="adminPageTitle">${escapeHtml(routeLabel)}</span>
        </nav>
      </div>
      <div class="admin-topbar-end">
        <div class="admin-lang-switch" role="group" aria-label="Language">
          <button type="button" data-language-switch="zh" title="简体中文">简</button>
          <button type="button" data-language-switch="zh-TW" title="繁體中文">繁</button>
          <button type="button" data-language-switch="en" title="English">EN</button>
        </div>
        <div class="admin-account" id="adminAccount">
          <button class="admin-account-trigger" type="button" id="adminAccountBtn" aria-haspopup="menu" aria-expanded="false" aria-controls="adminAccountMenu">
            <span class="admin-account-avatar" id="adminAccountAvatar">V</span>
            <span class="admin-account-info">
              <span class="admin-account-name" id="adminAccountName">${escapeHtml(t('common.loading'))}</span>
            </span>
            <span class="material-symbols-outlined admin-account-caret">expand_more</span>
          </button>
          <div class="admin-account-menu hidden" id="adminAccountMenu" role="menu" aria-labelledby="adminAccountBtn">
            <div class="admin-account-meta">
              <p class="admin-account-meta-name" id="adminAccountMenuName">${escapeHtml(t('common.user_fallback'))}</p>
              <p class="admin-account-meta-email" id="adminAccountMenuEmail"></p>
            </div>
            <a class="admin-account-item" role="menuitem" href="/profile">
              <span class="material-symbols-outlined">person</span>${escapeHtml(t('common.action.profile'))}
            </a>
            <a class="admin-account-item admin-account-item-danger" role="menuitem" href="/oauth2/logout">
              <span class="material-symbols-outlined">logout</span>${escapeHtml(t('common.action.logout'))}
            </a>
          </div>
        </div>
      </div>`;
  }

  let collapseState = null;
  let cachedUser = null;

  function applyCollapsed(collapsed) {
    document.body.classList.toggle('admin-collapsed', collapsed);
    const btn = document.querySelector('[data-admin-collapse] .material-symbols-outlined');
    if (btn) btn.textContent = collapsed ? 'dock_to_left' : 'dock_to_right';
  }

  function setCollapsed(collapsed, persist) {
    collapseState = collapsed;
    if (persist) window.localStorage.setItem('admin_sidebar_collapsed', collapsed ? '1' : '0');
    applyCollapsed(collapsed);
  }

  function bindSidebarControls(sidebar, topbar, overlay) {
    const button = topbar.querySelector('[data-admin-collapse]');
    if (!button) return;
    if (collapseState === null) {
      collapseState = window.localStorage.getItem('admin_sidebar_collapsed') === '1';
    }
    applyCollapsed(collapseState);

    function closeDrawer() {
      sidebar.classList.remove('open');
      overlay.classList.add('hidden');
    }

    button.addEventListener('click', () => {
      if (window.matchMedia('(max-width: 1023.98px)').matches) {
        const isOpen = sidebar.classList.toggle('open');
        overlay.classList.toggle('hidden', !isOpen);
      } else {
        setCollapsed(!collapseState, true);
      }
    });
    overlay.onclick = closeDrawer;
    return closeDrawer;
  }

  function bindAccountMenu(root) {
    const account = root.querySelector('#adminAccount');
    if (!account) return;
    const button = account.querySelector('#adminAccountBtn');
    const menu = account.querySelector('#adminAccountMenu');
    if (!button || !menu) return;

    function close() {
      menu.classList.add('hidden');
      button.setAttribute('aria-expanded', 'false');
    }
    function open() {
      menu.classList.remove('hidden');
      button.setAttribute('aria-expanded', 'true');
    }

    button.addEventListener('click', event => {
      event.stopPropagation();
      if (menu.classList.contains('hidden')) open(); else close();
    });
    document.addEventListener('click', event => {
      if (!account.contains(event.target)) close();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') close();
    });
    menu.querySelectorAll('a').forEach(link => link.addEventListener('click', close));
  }

  function applyAccountUser(user) {
    if (!user) return;
    const displayName = user.name || user.username || t('common.user_fallback');
    const initial = String(displayName || 'V').trim().charAt(0).toUpperCase() || 'V';
    const nameEl = document.getElementById('adminAccountName');
    const menuNameEl = document.getElementById('adminAccountMenuName');
    const emailEl = document.getElementById('adminAccountMenuEmail');
    const avatarEl = document.getElementById('adminAccountAvatar');
    if (nameEl) nameEl.textContent = displayName;
    if (menuNameEl) menuNameEl.textContent = displayName;
    if (emailEl) emailEl.textContent = user.email || user.username || '';
    if (avatarEl) {
      if (user.avatar) {
        avatarEl.innerHTML = `<img src="${escapeHtml(user.avatar)}" alt="">`;
      } else {
        avatarEl.textContent = initial;
      }
    }
  }

  function loadAccount() {
    if (cachedUser) {
      applyAccountUser(cachedUser);
      return;
    }
    if (!window.fetch) return;
    fetch('/api/me', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(response => (response.ok ? response.json() : null))
      .then(payload => {
        const user = payload && payload.user;
        if (!user) return;
        cachedUser = user;
        applyAccountUser(user);
      })
      .catch(() => {
        // Keep fallback label when the session endpoint is unavailable.
      });
  }

  function bindLanguageSwitch(container, onChange) {
    if (!window.VaultI18n) return;
    window.VaultI18n.bindLanguageButtons(container);
    document.addEventListener('vaultsso:languagechange', () => {
      if (onChange) onChange();
    });
  }

  // Highlight active anchor tab in the security settings section bar.
  function enhanceSettingsIndex() {
    const indexNav = document.querySelector('.admin-settings-index');
    if (!indexNav) return;
    const links = Array.from(indexNav.querySelectorAll('a[href^="#"]'));
    if (!links.length) return;

    function setActive(hash) {
      const target = hash || links[0].getAttribute('href');
      links.forEach(link => {
        const match = link.getAttribute('href') === target;
        link.classList.toggle('active', match);
        link.setAttribute('aria-current', match ? 'location' : 'false');
      });
    }

    links.forEach(link => {
      link.addEventListener('click', () => setActive(link.getAttribute('href')));
    });

    const targets = links
      .map(link => ({ href: link.getAttribute('href'), el: document.querySelector(link.getAttribute('href')) }))
      .filter(entry => entry.el);

    if ('IntersectionObserver' in window && targets.length) {
      const observer = new IntersectionObserver(entries => {
        const visible = entries
          .filter(entry => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length) setActive(`#${visible[0].target.id}`);
      }, { rootMargin: '-12% 0px -70% 0px', threshold: 0.01 });
      targets.forEach(entry => observer.observe(entry.el));
    }

    setActive(window.location.hash && targets.some(entry => entry.href === window.location.hash) ? window.location.hash : links[0].getAttribute('href'));
  }

  // --- Shell mode: full-height obsidian rail + frosted command topbar + iframe canvas ---
  function mountShell() {
    const app = document.createElement('div');
    app.className = 'admin-shell';
    app.innerHTML = `
      <aside class="admin-sidebar" id="adminSidebar"></aside>
      <div class="admin-shell-body">
        <header class="admin-topbar" id="adminTopbar"></header>
        <div class="admin-shell-iframe-wrap">
          <iframe class="admin-shell-iframe" id="adminFrame" title="${escapeHtml(t('admin.nav.brand_subtitle'))}"></iframe>
        </div>
      </div>
      <div class="admin-overlay hidden" id="adminOverlay"></div>`;

    document.body.append(app);

    const sidebar = app.querySelector('#adminSidebar');
    const topbar = app.querySelector('#adminTopbar');
    const overlay = app.querySelector('#adminOverlay');
    const iframe = app.querySelector('#adminFrame');
    const shellRouteIds = new Set(ALL_ROUTES.map(item => item.id));
    let closeDrawer = () => {};

    function routeForHash(hash) {
      const id = String(hash || '').replace(/^#\/?/, '') || 'users';
      return routeById(id);
    }

    function syncActive() {
      const route = routeForHash(window.location.hash);
      sidebar.querySelectorAll('[data-nav-id]').forEach(link => {
        const isActive = link.dataset.navId === route.id;
        link.classList.toggle('active', isActive);
        link.setAttribute('aria-current', isActive ? 'page' : 'false');
      });
      const sectionEl = topbar.querySelector('#adminBreadcrumbSection');
      if (sectionEl) {
        const sectionGroup = groupForRoute(route.id);
        sectionEl.textContent = t(sectionGroup ? sectionGroup.key : 'admin.nav.section_resources');
      }
      const titleEl = topbar.querySelector('#adminPageTitle');
      if (titleEl) titleEl.textContent = t(route.key);
    }

    function loadRoute(reload) {
      const route = routeForHash(window.location.hash);
      const target = `${route.href}${route.href.includes('?') ? '&' : '?'}embed=1`;
      const currentPath = iframe.contentWindow ? iframe.contentWindow.location.pathname + iframe.contentWindow.location.search : '';
      if (reload || currentPath !== route.href) {
        iframe.src = target;
      }
      syncActive();
    }

    function render() {
      const activeId = routeForHash(window.location.hash).id;
      sidebar.innerHTML = buildSidebarContent(activeId);
      topbar.innerHTML = buildTopbarHtml(activeId);
      closeDrawer = bindSidebarControls(sidebar, topbar, overlay) || (() => {});
      bindAccountMenu(topbar);
      if (window.VaultI18n) window.VaultI18n.bindLanguageButtons(topbar);
      applyAccountUser(cachedUser);
    }

    render();
    loadAccount();

    sidebar.addEventListener('click', event => {
      const home = event.target.closest('[data-brand-home]');
      if (home) {
        event.preventDefault();
        if (window.location.hash === '#/users' || !window.location.hash) loadRoute(true);
        else window.location.hash = '#/users';
        closeDrawer();
        return;
      }
      const link = event.target.closest('a[data-nav-id]');
      if (!link || !shellRouteIds.has(link.dataset.navId)) return;
      event.preventDefault();
      const targetHash = `#/${link.dataset.navId}`;
      if (window.location.hash === targetHash) {
        loadRoute(true);
      } else {
        window.location.hash = targetHash;
      }
      closeDrawer();
    });

    window.addEventListener('hashchange', () => loadRoute(false));

    iframe.addEventListener('load', () => {
      try {
        const frameLocation = iframe.contentWindow.location;
        if (frameLocation.pathname.startsWith('/oauth2/')) {
          window.location.href = frameLocation.href;
        }
      } catch (error) {
        // Cross-origin frames cannot be inspected; nothing to do.
      }
    });

    bindLanguageSwitch(topbar, () => {
      render();
      syncActive();
      loadRoute(true);
    });

    loadRoute(true);
  }

  // --- Page mode: inject the shared chrome into a standalone admin page ---
  function mountPageChrome() {
    const sidebar = document.createElement('aside');
    sidebar.className = 'admin-sidebar';
    sidebar.id = 'adminSidebar';

    const topbar = document.createElement('header');
    topbar.className = 'admin-topbar';
    topbar.id = 'adminTopbar';

    const overlay = document.createElement('div');
    overlay.className = 'admin-overlay hidden';
    overlay.id = 'adminOverlay';

    document.body.prepend(overlay);
    document.body.prepend(sidebar);
    document.body.prepend(topbar);

    function render() {
      sidebar.innerHTML = buildSidebarContent(page);
      topbar.innerHTML = buildTopbarHtml(page);
      bindSidebarControls(sidebar, topbar, overlay);
      bindAccountMenu(topbar);
      if (window.VaultI18n) window.VaultI18n.bindLanguageButtons(topbar);
      applyAccountUser(cachedUser);
    }

    render();
    loadAccount();

    bindLanguageSwitch(topbar, () => {
      const wasCollapsed = document.body.classList.contains('admin-collapsed');
      render();
      setCollapsed(wasCollapsed, false);
    });
  }

  if (isShell) {
    mountShell();
  } else if (isEmbedded) {
    document.documentElement.setAttribute('data-admin-embed', '1');
    enhanceSettingsIndex();
  } else {
    mountPageChrome();
    enhanceSettingsIndex();
  }
})();
