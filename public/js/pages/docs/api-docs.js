// API documentation renderer. Content comes from window.VaultApiDocs (public/js/docs/api-docs-content.js),
// one structure per locale. All text is inserted with textContent; `backticks` become <code>.
(function () {
  const i18n = window.VaultI18n;
  const UI = {
    zh: { title: 'API 文档', toc: '目录', admin: '管理中心', copy: '复制', copied: '已复制', required: '必填', optional: '可选',
      params: '参数', response: '响应', auth: '认证', name: '名称', location: '位置', type: '类型', desc: '说明', status: '状态码',
      missing: '文档内容没有加载。请刷新页面。' },
    'zh-TW': { title: 'API 文件', toc: '目錄', admin: '管理中心', copy: '複製', copied: '已複製', required: '必填', optional: '選填',
      params: '參數', response: '回應', auth: '驗證', name: '名稱', location: '位置', type: '型別', desc: '說明', status: '狀態碼',
      missing: '文件內容沒有載入。請重新整理頁面。' },
    en: { title: 'API Reference', toc: 'Contents', admin: 'Admin console', copy: 'Copy', copied: 'Copied', required: 'Required', optional: 'Optional',
      params: 'Parameters', response: 'Response', auth: 'Authentication', name: 'Name', location: 'In', type: 'Type', desc: 'Description', status: 'Status',
      missing: 'The documentation content did not load. Refresh the page.' }
  };
  const SUPPORTED = ['zh', 'zh-TW', 'en'];
  let language = SUPPORTED.includes(i18n && i18n.getLanguage()) ? i18n.getLanguage() : 'zh';
  let observer = null;

  function el(tag, className, children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    (Array.isArray(children) ? children : children === undefined || children === null ? [] : [children]).forEach(child => {
      if (child === null || child === undefined || child === false) return;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    });
    return node;
  }

  function icon(name) {
    const node = el('span', 'material-symbols-outlined', name);
    node.setAttribute('aria-hidden', 'true');
    return node;
  }

  // Plain text with `inline code` segments.
  function rich(text) {
    const fragment = document.createDocumentFragment();
    String(text || '').split('`').forEach((part, index) => {
      if (!part) return;
      fragment.append(index % 2 ? el('code', 'docs-inline-code', part) : document.createTextNode(part));
    });
    return fragment;
  }

  function codeBlock(code, lang) {
    const ui = UI[language];
    const wrap = el('div', 'docs-code');
    const head = el('div', 'docs-code-head', [el('span', 'docs-code-lang', lang || 'text')]);
    const button = el('button', 'docs-copy', [icon('content_copy'), el('span', '', ui.copy)]);
    button.type = 'button';
    button.addEventListener('click', () => {
      const done = () => {
        button.lastChild.textContent = ui.copied;
        setTimeout(() => { button.lastChild.textContent = ui.copy; }, 1500);
      };
      if (navigator.clipboard) navigator.clipboard.writeText(code).then(done).catch(() => {});
    });
    head.append(button);
    wrap.append(head, el('pre', '', el('code', '', code)));
    return wrap;
  }

  function table(columns, rows) {
    const t = el('table', 'docs-table');
    const head = el('tr');
    columns.forEach(column => head.append(el('th', '', rich(column))));
    t.append(el('thead', '', head));
    const body = el('tbody');
    rows.forEach(row => {
      const tr = el('tr');
      row.forEach(cell => tr.append(el('td', '', rich(cell))));
      body.append(tr);
    });
    t.append(body);
    return el('div', 'docs-table-scroll', t);
  }

  function endpoint(block) {
    const ui = UI[language];
    const method = String(block.method || 'GET').toUpperCase();
    const card = el('div', 'docs-endpoint');
    card.append(el('div', 'docs-endpoint-head', [
      el('span', `docs-method is-${method.toLowerCase()}`, method),
      el('code', 'docs-path', block.path || '')
    ]));
    if (block.summary) card.append(el('p', 'docs-endpoint-summary', rich(block.summary)));
    if (block.auth) card.append(el('p', 'docs-endpoint-auth', [el('span', 'docs-meta-label', `${ui.auth}: `), rich(block.auth)]));
    if (Array.isArray(block.params) && block.params.length) {
      card.append(el('p', 'docs-subhead', ui.params));
      card.append(table([ui.name, ui.location, ui.type, ui.desc], block.params.map(param => [
        `\`${param.name}\`${param.required ? ` · ${ui.required}` : ''}`, param.in || '', param.type || '', param.desc || ''
      ])));
    }
    if (block.response) {
      card.append(el('p', 'docs-subhead', `${ui.response}${block.response.status ? ` · ${ui.status} ${block.response.status}` : ''}`));
      if (block.response.body) card.append(codeBlock(block.response.body, 'json'));
    }
    return card;
  }

  function renderBlock(block) {
    switch (block && block.type) {
      case 'p': return el('p', 'docs-p', rich(block.text));
      case 'list': {
        const list = el(block.ordered ? 'ol' : 'ul', 'docs-list');
        (block.items || []).forEach(item => list.append(el('li', '', rich(item))));
        return list;
      }
      case 'note': return el('div', `docs-note is-${block.tone === 'warn' ? 'warn' : 'info'}`, [icon(block.tone === 'warn' ? 'warning' : 'info'), el('p', '', rich(block.text))]);
      case 'code': return codeBlock(block.code || '', block.lang);
      case 'table': return table(block.columns || [], block.rows || []);
      case 'endpoint': return endpoint(block);
      default: return null;
    }
  }

  function sectionNode(section, level) {
    const node = el('section', level === 2 ? 'docs-section' : 'docs-subsection');
    node.id = `docs-${section.id}`;
    node.dataset.docsSection = section.id;
    node.append(el(level === 2 ? 'h2' : 'h3', level === 2 ? 'docs-h2' : 'docs-h3', section.title));
    (section.blocks || []).forEach(block => { const child = renderBlock(block); if (child) node.append(child); });
    (section.children || []).forEach(child => node.append(sectionNode(child, 3)));
    return node;
  }

  function scrollToSection(id) {
    const target = document.getElementById(`docs-${id}`);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function tocList(sections, level) {
    const list = el('ol', level === 2 ? 'docs-toc-list' : 'docs-toc-sublist');
    sections.forEach(section => {
      const link = el('a', 'docs-toc-link', section.title);
      link.href = `?section=${encodeURIComponent(section.id)}`;
      link.dataset.tocId = section.id;
      link.addEventListener('click', event => {
        event.preventDefault();
        scrollToSection(section.id);
        document.querySelector('.docs-toc-mobile')?.removeAttribute('open');
      });
      const item = el('li', '', link);
      if (level === 2 && Array.isArray(section.children) && section.children.length) item.append(tocList(section.children, 3));
      list.append(item);
    });
    return list;
  }

  function setActive(id) {
    document.querySelectorAll('[data-toc-id]').forEach(link => {
      const active = link.dataset.tocId === id;
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'location'); else link.removeAttribute('aria-current');
    });
  }

  function render() {
    const ui = UI[language];
    const root = window.VaultApiDocs && window.VaultApiDocs.locales;
    const data = root && (root[language] || root.zh);
    document.documentElement.lang = language === 'zh' ? 'zh-CN' : language;
    document.querySelectorAll('[data-docs-ui]').forEach(node => { node.textContent = ui[node.dataset.docsUi] || node.textContent; });
    document.querySelectorAll('[data-docs-lang]').forEach(button => {
      const active = button.dataset.docsLang === language;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });

    const content = document.getElementById('docsContent');
    const toc = document.getElementById('docsToc');
    content.replaceChildren();
    toc.replaceChildren();
    if (!data) {
      content.append(el('h1', 'docs-title', 'VaultSSO API'), el('h2', 'docs-h2', ui.title), el('p', 'docs-p', ui.missing));
      return;
    }
    document.title = `VaultSSO | ${data.title || ui.title}`;
    const sections = Array.isArray(data.sections) ? data.sections : [];
    const mobileToc = el('details', 'docs-toc-mobile', [el('summary', '', [icon('toc'), el('span', '', ui.toc)]), tocList(sections, 2)]);
    content.append(el('h1', 'docs-title', data.title || ui.title));
    if (data.intro) content.append(el('p', 'docs-intro', rich(data.intro)));
    content.append(mobileToc);
    sections.forEach(section => content.append(sectionNode(section, 2)));
    toc.append(tocList(sections, 2));

    if (observer) observer.disconnect();
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(entries => {
        const visible = entries.filter(entry => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length) setActive(visible[0].target.dataset.docsSection);
      }, { root: document.getElementById('docsMain'), rootMargin: '0px 0px -70% 0px', threshold: 0 });
      content.querySelectorAll('[data-docs-section]').forEach(node => observer.observe(node));
    }
    if (sections[0]) setActive(sections[0].id);

    const requested = new URLSearchParams(window.location.search).get('section');
    if (requested) requestAnimationFrame(() => scrollToSection(requested));
  }

  document.querySelectorAll('[data-docs-lang]').forEach(button => {
    button.addEventListener('click', () => {
      language = button.dataset.docsLang;
      if (i18n) i18n.setLanguage(language);
      render();
    });
  });

  render();
}());
