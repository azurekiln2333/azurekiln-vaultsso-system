// Users list: counter chips that apply filters, compact filter bar, sortable table, pagination, bulk import.
import { html, ref, reactive, computed, watch, onMounted, nextTick, request, L, dateText, numberText, icon, badge, initial,
  StatusBar, PageHead, StatBadge, FilterSelect, SearchBox, Modal, Pager, useStatus, usePendingConfirm, emptyRow, loadingRow } from '../core.js';

const SORT_COLUMNS = ['user', 'email', 'phone', 'identity', 'role', 'mailbox', 'ban', 'created'];
const SORT_LABELS = { user: '用户', email: '邮箱', phone: '手机号', identity: '第三方账号', role: '角色', mailbox: '邮箱状态', ban: '封禁状态', created: '创建时间' };
const SORT_ROLE_RANK = { user: 0, admin: 1 };
const SORT_MAILBOX_RANK = { unbound: 0, unverified: 1, verified: 2 };
const COLLATOR = (typeof Intl !== 'undefined' && Intl.Collator) ? new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' }) : null;
const IMPORT_MAX_BYTES = 10 * 1024 * 1024;
const IMPORT_DUPLICATE_REASON_CODES = ['duplicate_identity', 'duplicate_username', 'duplicate_email', 'duplicate_external_identity'];
const IMPORT_INVALID_EMAIL_REASON_CODES = ['invalid_email'];

function isUnboundEmail(email) {
  const value = String(email || '').trim();
  return !value || /@users\.invalid$/i.test(value);
}
function isDeleted(user) { return user.status === 'deleted'; }
function emailVerifiedState(user) { return isUnboundEmail(user.email) ? false : Boolean(user.emailVerified); }
function compareText(left, right) {
  if (COLLATOR) return COLLATOR.compare(String(left), String(right));
  const a = String(left); const b = String(right);
  return a < b ? -1 : a > b ? 1 : 0;
}
// Each column yields { missing, value }; missing values sort last in both directions.
function sortValue(key, user) {
  switch (key) {
    case 'user': {
      const name = String(user.name || '').trim();
      const fallback = String(user.username || user.id || '').trim();
      return { missing: !name && !fallback, value: name || fallback };
    }
    case 'email': return { missing: isUnboundEmail(user.email), value: String(user.email || '').toLowerCase() };
    case 'phone': return { missing: !user.phoneE164, value: String(user.phoneE164 || '') };
    case 'identity': {
      const providers = (Array.isArray(user.identities) ? user.identities : [])
        .map(identity => String((identity && identity.provider) || '').trim()).filter(Boolean).sort(compareText);
      return { missing: !providers.length, value: providers.join(' ') };
    }
    case 'role': return { missing: false, value: SORT_ROLE_RANK[user.role === 'admin' ? 'admin' : 'user'] };
    case 'mailbox':
      if (isUnboundEmail(user.email)) return { missing: false, value: SORT_MAILBOX_RANK.unbound };
      return { missing: false, value: user.emailVerified ? SORT_MAILBOX_RANK.verified : SORT_MAILBOX_RANK.unverified };
    case 'ban': return { missing: false, value: isDeleted(user) ? 2 : user.banned ? 1 : 0 };
    case 'created': {
      const time = Date.parse(user.createdAt);
      return { missing: Number.isNaN(time), value: Number.isNaN(time) ? 0 : time };
    }
    default: return { missing: true, value: '' };
  }
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024) return `${Number((value / (1024 * 1024)).toFixed(value % (1024 * 1024) === 0 ? 0 : 1))} MiB`;
  if (value >= 1024) return `${Number((value / 1024).toFixed(value % 1024 === 0 ? 0 : 1))} KiB`;
  return `${value} B`;
}
function utf8ByteLength(text) { return new Blob([String(text)]).size; }
function isSyntheticMailbox(email) { const value = String(email || '').trim(); return Boolean(value) && /@users\.invalid$/i.test(value); }
function importEntryAccount(item) {
  const username = String((item && item.username) || '').trim();
  if (username) return username;
  const email = String((item && item.email) || '').trim();
  return email && !isSyntheticMailbox(email) ? email : '';
}

export default {
  props: { route: Object, router: Object, title: String },
  setup(props) {
    const users = ref([]);
    const loading = ref(false);
    const { state: status, set: setStatus } = useStatus();
    const search = ref('');
    const filters = reactive({ status: '', role: '', email: '', phone: '' });
    const sort = reactive({ key: '', dir: '' });
    const page = ref(1);
    const pageSize = ref(50);
    const ban = usePendingConfirm(4000);
    const del = usePendingConfirm(4000);

    async function loadUsers() {
      loading.value = true;
      try {
        users.value = (await request('/api/users')) || [];
      } catch (error) {
        users.value = [];
        setStatus('error', error.message);
      } finally {
        loading.value = false;
      }
    }
    onMounted(loadUsers);

    const counts = computed(() => {
      const list = users.value;
      let active = 0; let banned = 0; let deleted = 0; let admins = 0;
      list.forEach(user => {
        if (isDeleted(user)) { deleted += 1; return; }
        if (user.banned) banned += 1; else active += 1;
        if (user.role === 'admin') admins += 1;
      });
      return { total: list.length, active, banned, deleted, admins };
    });

    function matches(user) {
      const keyword = search.value.trim().toLowerCase();
      if (keyword) {
        const text = [user.id, user.name, user.username, user.email, user.phoneE164, user.phoneNationalNumber].join(' ').toLowerCase();
        if (!text.includes(keyword)) return false;
      }
      if (filters.status === 'active' && (isDeleted(user) || user.banned)) return false;
      if (filters.status === 'banned' && (isDeleted(user) || !user.banned)) return false;
      if (filters.status === 'deleted' && !isDeleted(user)) return false;
      if (filters.role && (user.role === 'admin' ? 'admin' : 'user') !== filters.role) return false;
      if (filters.email === 'true' && !emailVerifiedState(user)) return false;
      if (filters.email === 'false' && emailVerifiedState(user)) return false;
      if (filters.email === 'unbound' && !isUnboundEmail(user.email)) return false;
      if (filters.phone === 'verified' && !(user.phoneE164 && user.phoneVerified)) return false;
      if (filters.phone === 'unverified' && !(user.phoneE164 && !user.phoneVerified)) return false;
      if (filters.phone === 'unbound' && user.phoneE164) return false;
      return true;
    }

    const filtered = computed(() => users.value.filter(matches));
    const sorted = computed(() => {
      const list = filtered.value;
      if (!sort.key || !SORT_COLUMNS.includes(sort.key)) return list;
      return list.map((user, index) => ({ user, index })).sort((a, b) => {
        const left = sortValue(sort.key, a.user);
        const right = sortValue(sort.key, b.user);
        if (left.missing !== right.missing) return left.missing ? 1 : -1;
        if (!left.missing) {
          const diff = (typeof left.value === 'number' && typeof right.value === 'number') ? left.value - right.value : compareText(left.value, right.value);
          if (diff !== 0) return sort.dir === 'desc' ? -diff : diff;
        }
        return a.index - b.index;
      }).map(entry => entry.user);
    });
    const pageRows = computed(() => {
      const start = (Math.min(page.value, Math.max(1, Math.ceil(sorted.value.length / pageSize.value))) - 1) * pageSize.value;
      return sorted.value.slice(start, start + pageSize.value);
    });
    watch([search, () => ({ ...filters })], () => { page.value = 1; }, { deep: true });

    const hasFilter = computed(() => Boolean(search.value.trim() || filters.status || filters.role || filters.email || filters.phone));
    function resetFilters() { search.value = ''; filters.status = ''; filters.role = ''; filters.email = ''; filters.phone = ''; }
    function toggleStatus(value) { filters.status = filters.status === value ? '' : value; }
    function toggleRole(value) { filters.role = filters.role === value ? '' : value; }

    function toggleSort(key) {
      if (!SORT_COLUMNS.includes(key)) return;
      if (sort.key === key) sort.dir = sort.dir === 'asc' ? 'desc' : 'asc';
      else { sort.key = key; sort.dir = 'asc'; }
    }

    function openDetail(id, focus) {
      props.router.navigate(`/admin/users/${encodeURIComponent(id)}${focus ? '?focus=phone' : ''}`);
    }

    async function updateUser(id, changes) {
      try {
        const payload = await request(`/api/users/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(changes) });
        const index = users.value.findIndex(user => user.id === id);
        if (index >= 0) users.value.splice(index, 1, { ...users.value[index], ...payload.user, identities: payload.user.identities || users.value[index].identities });
        setStatus('success', '用户信息已更新。');
      } catch (error) {
        setStatus('error', error.message);
        users.value = users.value.slice();
      }
    }
    function toggleBan(user) {
      if (ban.pending.value !== user.id) { ban.arm(user.id); return; }
      ban.reset();
      updateUser(user.id, { banned: !user.banned });
    }
    async function deleteUser(user) {
      if (del.pending.value !== user.id) { del.arm(user.id); return; }
      del.reset();
      try {
        await request(`/api/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' });
        users.value = users.value.filter(item => item.id !== user.id);
        setStatus('success', '用户已删除。');
      } catch (error) {
        setStatus('error', error.message);
      }
    }

    /* ---------------- import dialog ---------------- */
    const importState = reactive({ open: false, content: '', fileName: '', fileSize: 0, busy: false, result: null });
    const fileInput = ref(null);
    let importFile = null;
    // Keep the newest result summary visible (the dialog body scrolls; on phones the result sits below the fold).
    watch(() => importState.result, result => {
      if (!result) return;
      nextTick(() => {
        const box = document.getElementById('importResult');
        const summary = box && (box.firstElementChild || box);
        if (summary) summary.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      });
    });

    function openImport() {
      importState.open = true; importState.content = ''; importState.result = null; importState.busy = false;
      importFile = null; importState.fileName = ''; importState.fileSize = 0;
      if (fileInput.value) fileInput.value.value = '';
    }
    function closeImport() { importState.open = false; }
    function onFileChange(event) {
      importFile = (event.target.files && event.target.files[0]) || null;
      importState.fileName = importFile ? importFile.name : '';
      importState.fileSize = importFile ? importFile.size : 0;
      if (importFile) importState.content = '';
    }
    function onContentInput(event) {
      importState.content = event.target.value;
      if (importFile) { importFile = null; importState.fileName = ''; importState.fileSize = 0; if (fileInput.value) fileInput.value.value = ''; }
    }
    const importHint = computed(() => {
      if (importState.fileName) return `将直接上传文件「${importState.fileName}」（${formatBytes(importState.fileSize)}），粘贴内容已清除。`;
      if (importState.content.trim()) return `将按粘贴内容导入（${formatBytes(utf8ByteLength(JSON.stringify({ content: importState.content })))}），未使用任何文件。`;
      return '选择文件后将直接上传文件；编辑粘贴内容会清除已选文件。';
    });

    async function postUserImport(file, pasted) {
      const options = file
        ? { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file }
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: pasted }) };
      const response = await fetch('/api/users/import', { credentials: 'same-origin', ...options });
      if (response.status === 401) { window.location.href = '/oauth2/authorize'; throw new Error('登录已过期'); }
      if (response.status === 403) { window.location.href = '/oauth2/error?error=access_denied'; throw new Error('没有权限'); }
      if (response.status === 413) {
        const payload = await response.json().catch(() => null);
        throw new Error((payload && payload.error_description) || `请求内容过大：单次导入上限为 ${formatBytes(IMPORT_MAX_BYTES)}，请拆分文件或内容后重试。`);
      }
      let payload = null;
      try { payload = response.status === 204 ? null : await response.json(); } catch { payload = null; }
      if (!response.ok) throw new Error((payload && payload.error_description) || `导入失败（HTTP ${response.status}）`);
      return payload;
    }

    async function submitImport() {
      const file = importFile;
      const pasted = importState.content;
      const requestBytes = file ? file.size : utf8ByteLength(JSON.stringify({ content: pasted }));
      if (!file && !pasted.trim()) { importState.result = { error: '请选择文件或粘贴内容后再导入。' }; return; }
      if (requestBytes > IMPORT_MAX_BYTES) {
        importState.result = { error: file ? `文件 ${formatBytes(file.size)} 超过 ${formatBytes(IMPORT_MAX_BYTES)} 上限，请拆分文件后再导入。` : '粘贴内容过大，请使用文件上传或拆分内容。' };
        return;
      }
      importState.busy = true;
      importState.result = { pending: true };
      try {
        const result = await postUserImport(file, pasted);
        importState.result = { data: result };
        if (result.createdCount) await loadUsers();
      } catch (error) {
        importState.result = { error: error.message };
      } finally {
        importState.busy = false;
      }
    }

    function rowsList(items) {
      return html`<ul class="adm-import-rows" style="max-height: 30vh; overflow-y: auto">
        ${items.map(item => html`<li>第 ${String((item && item.row) ?? '')} 行 ${importEntryAccount(item)}${item && item.reason ? `：${item.reason}` : ''}</li>`)}
      </ul>`;
    }
    function importGroup(tone, label, items) {
      return html`<div class=${'admin-note admin-note-' + tone}><p class="adm-import-group">${label}（共 ${items.length} 条）：</p>${rowsList(items)}</div>`;
    }
    function renderImportResult() {
      const result = importState.result;
      if (!result) return null;
      if (result.pending) return html`<p class="admin-cell-sub">正在导入...</p>`;
      if (result.error) return html`<p class="admin-status admin-status-error">导入失败：${result.error}</p>`;
      const data = result.data || {};
      const parts = [html`<p class=${'adm-import-summary ' + (data.skippedCount ? 'is-warning' : 'is-success')}>成功导入 ${data.createdCount} 个用户，跳过 ${data.skippedCount} 条记录。</p>`];
      const withoutEmail = Array.isArray(data.importedWithoutEmail) ? data.importedWithoutEmail : [];
      if (withoutEmail.length) parts.push(importGroup('warning', '无邮箱但导入成功', withoutEmail));
      const skipped = Array.isArray(data.skipped) ? data.skipped : [];
      if (skipped.length) {
        const hasCodes = skipped.some(item => typeof (item && item.reason_code) === 'string' && item.reason_code);
        if (!hasCodes) parts.push(importGroup('error', '跳过明细', skipped));
        else {
          const duplicate = []; const invalidEmail = []; const other = [];
          skipped.forEach(item => {
            const code = typeof (item && item.reason_code) === 'string' ? item.reason_code : '';
            if (IMPORT_DUPLICATE_REASON_CODES.includes(code)) duplicate.push(item);
            else if (IMPORT_INVALID_EMAIL_REASON_CODES.includes(code)) invalidEmail.push(item);
            else other.push(item);
          });
          if (duplicate.length) parts.push(importGroup('warning', '重复账号跳过', duplicate));
          if (invalidEmail.length) parts.push(importGroup('error', '邮箱格式错误', invalidEmail));
          if (other.length) parts.push(importGroup('error', '其他错误', other));
        }
      }
      return parts;
    }

    function renderImportModal() {
      return html`<${Modal} open=${importState.open} id="importModal" closeId="importCloseBtn" size="lg"
        title="批量导入用户" subtitle="CSV 或 JSON 用户数组，兼容旧系统整表导出（自动去 BOM、忽略多余列）。" onClose=${closeImport}>
        ${{
          default: () => html`
            <div class="admin-note">
              <p>基础表头 <code>username,email,name,password,role</code>；可选列：description、credits、nickname（昵称）、photo（头像）、ip（最后登录 IP）、ischeck（y/n 邮箱验证）、state（1 禁用 / 0 正常，映射封禁）、create_time / update_time（Unix 秒或日期字符串，会保留）、qq_login_openid（自动绑定 QQ）。</p>
              <p class="adm-note-sub"><strong>email 列可留空</strong>：只要填写 username 即可导入，系统会使用内部占位地址，该账户邮箱状态记为未绑定，也不会成为可投递邮箱；username 和 email 同时为空才跳过（缺少用户名），填了格式不正确的邮箱则跳过并提示邮箱格式无效。密码列留空表示未设置密码；没有邮箱且没有密码的账户登录时会提示联系管理员重置密码。</p>
            </div>
            <div class="adm-code-sample">
              <p class="adm-code-label">CSV 示例</p>
              <pre>${'username,email,name,password,role\nzhang.san,zhangsan@example.com,张三,Passw0rd!,user'}</pre>
              <p class="adm-code-label">JSON 示例</p>
              <pre>${'[{"username":"zhang.san","email":"zhangsan@example.com","name":"张三","password":"Passw0rd!"}]'}</pre>
            </div>
            <label class="adm-field">
              <span class="adm-label">选择文件（.csv / .json / .txt）</span>
              <input ref=${fileInput} accept=".csv,.json,.txt,text/csv,application/json" class="adm-file" id="importFileInput" type="file" onChange=${onFileChange} />
            </label>
            <label class="adm-field">
              <span class="adm-label">或直接粘贴内容</span>
              <textarea class="adm-input adm-textarea is-mono" id="importContent" placeholder="username,email,name,password,role" rows="6" value=${importState.content} onInput=${onContentInput}></textarea>
            </label>
            <p class="adm-hint" id="importSourceHint">${importHint.value}</p>
            <p class="adm-hint" id="importLimits">文件最大 ${formatBytes(IMPORT_MAX_BYTES)}；email 可留空（需填写 username），无邮箱且无密码的账户登录时会提示联系管理员重置密码；用户名或邮箱重复的记录会被跳过并列出原因。</p>
            <div class="adm-import-result" id="importResult" hidden=${!importState.result}>${renderImportResult()}</div>`,
          footer: () => html`
            <button class="adm-btn" id="importCancelBtn" type="button" onClick=${closeImport}>取消</button>
            <button class="adm-btn is-primary" id="importSubmitBtn" type="button" disabled=${importState.busy} onClick=${submitImport}>${icon('upload')}开始导入</button>`
        }}
      <//>`;
    }

    /* ---------------- render ---------------- */
    function sortHeader(key) {
      const active = sort.key === key;
      const ariaSort = active ? (sort.dir === 'desc' ? 'descending' : 'ascending') : 'none';
      const title = active ? (sort.dir === 'desc' ? '当前降序，点击切换为升序' : '当前升序，点击切换为降序') : '点击按此列排序（升序）';
      return html`<th scope="col" data-sort-column=${key} aria-sort=${ariaSort}>
        <button class="admin-sort-btn" type="button" data-sort=${key} title=${title} onClick=${() => toggleSort(key)}>${SORT_LABELS[key]}<span class="admin-sort-arrow" aria-hidden="true"></span></button>
      </th>`;
    }

    function stateBadge(user) {
      if (isDeleted(user)) return badge('已注销', '', 'person_off');
      return user.banned ? badge('已封禁', 'danger', 'block') : badge('正常', 'success', 'how_to_reg');
    }

    function renderRow(user) {
      const identities = Array.isArray(user.identities) ? user.identities : [];
      const emailUnbound = isUnboundEmail(user.email);
      const deleted = isDeleted(user);
      const banArmed = ban.pending.value === user.id;
      const delArmed = del.pending.value === user.id;
      return html`<tr key=${user.id} data-user-id=${user.id} class=${deleted ? 'is-muted' : ''}
        onClick=${event => { if (!event.target.closest('select, button, a, input, label')) openDetail(user.id); }}>
        <td><div class="admin-table-cell-user">
          <div class="adm-avatar is-row">${initial(user.name || user.username)}</div>
          <div class="admin-cell-stack">
            <span class="admin-cell-strong">${user.name || '未设置姓名'}</span>
            <span class="admin-cell-sub">${user.username || ''}</span>
            <code class="admin-cell-sub">${user.id || ''}</code>
          </div>
        </div></td>
        <td><div class="admin-cell-stack"><span class=${emailUnbound ? 'admin-cell-sub' : 'admin-cell-strong'}>${emailUnbound ? '未绑定邮箱' : user.email}</span></div></td>
        <td><div class="admin-cell-stack">
          <span class=${user.phoneMasked ? 'admin-cell-strong' : 'admin-cell-sub'}>${user.phoneMasked || '未绑定手机号'}</span>
          <div class="adm-inline">
            <span class="admin-cell-sub">${user.phoneE164 ? (user.phoneVerified ? '已验证' : '未验证') : ''}</span>
            <a class="adm-link" href=${`/admin/users/${encodeURIComponent(user.id)}?focus=phone`} title="编辑手机号"
              onClick=${event => { event.preventDefault(); openDetail(user.id, true); }}>${icon('edit')}手机号</a>
          </div>
        </div></td>
        <td><div class="adm-chips">${identities.length
          ? identities.map(identity => html`<span class="napi-badge napi-badge-accent" title=${identity.providerUserId}>${identity.provider}</span>`)
          : html`<span class="admin-cell-sub">未绑定</span>`}</div></td>
        <td><select class="adm-cell-select" data-role-id=${user.id} value=${user.role === 'admin' ? 'admin' : 'user'} disabled=${deleted}
          onChange=${event => updateUser(user.id, { role: event.target.value })}>
          <option value="user" selected=${user.role !== 'admin'}>普通用户</option>
          <option value="admin" selected=${user.role === 'admin'}>管理员</option>
        </select></td>
        <td>${emailUnbound ? badge('未绑定', 'warning') : user.emailVerified ? badge('已验证', 'success') : badge('未验证', 'warning')}</td>
        <td>${stateBadge(user)}</td>
        <td class="admin-cell-sub">${dateText(user.createdAt)}</td>
        <td><div class="admin-row-actions">
          <button class="adm-btn is-sm" data-detail-id=${user.id} type="button" onClick=${() => openDetail(user.id)}>${icon('edit')}编辑</button>
          ${deleted ? null : html`<button class=${'adm-btn is-sm ' + (user.banned ? '' : 'is-danger-text') + (banArmed ? ' is-armed' : '')} data-ban-id=${user.id} type="button" onClick=${() => toggleBan(user)}>${banArmed ? (user.banned ? '确认解封？' : '确认封禁？') : (user.banned ? '解封' : '封禁')}</button>`}
          <button class=${'adm-btn is-sm is-danger-text' + (delArmed ? ' is-armed' : '')} data-delete-id=${user.id} type="button" onClick=${() => deleteUser(user)}>${delArmed ? '再次点击确认' : '删除'}</button>
        </div></td>
      </tr>`;
    }

    return () => {
      const c = counts.value;
      const statusOptions = [
        { value: '', label: L('filter.all') }, { value: 'active', label: '已启用' },
        { value: 'banned', label: '已禁用' }, { value: 'deleted', label: '已注销' }
      ];
      return html`<section class="adm-page" data-page="users">
        <${PageHead} title=${props.title}>
          <button class="adm-btn" id="refreshBtn" type="button" disabled=${loading.value} onClick=${loadUsers}>${icon('refresh')}刷新</button>
          <button class="adm-btn is-primary" id="importBtn" type="button" onClick=${openImport}>${icon('upload_file')}批量导入</button>
        <//>
        <${StatusBar} status=${status} />
        <div class="adm-filter-card">
          <div class="adm-stats" role="group" aria-label="用户统计">
            <${StatBadge} testid="total" label="总用户" value=${numberText(c.total)} tone="primary" active=${!hasFilter.value} onSelect=${resetFilters} />
            <${StatBadge} testid="active" label="正常" value=${numberText(c.active)} tone="success" active=${filters.status === 'active'} onSelect=${() => toggleStatus('active')} />
            <${StatBadge} testid="banned" label="封禁" value=${numberText(c.banned)} tone="danger" active=${filters.status === 'banned'} onSelect=${() => toggleStatus('banned')} />
            <${StatBadge} testid="deleted" label="已注销" value=${numberText(c.deleted)} tone="neutral" active=${filters.status === 'deleted'} onSelect=${() => toggleStatus('deleted')} />
            <${StatBadge} testid="admins" label="管理员" value=${numberText(c.admins)} tone="violet" active=${filters.role === 'admin'} onSelect=${() => toggleRole('admin')} />
            <${StatBadge} testid="filtered" label=${L('filter.result')} value=${numberText(filtered.value.length)} tone="sky" clickable=${false} />
          </div>
          <div class="adm-filter-row">
            <${SearchBox} id="searchInput" modelValue=${search.value} onUpdate:modelValue=${value => { search.value = value; }} placeholder="姓名、用户名、邮箱、手机号或用户 ID" />
            <${FilterSelect} id="statusFilter" label=${L('filter.status')} modelValue=${filters.status} options=${statusOptions} onUpdate:modelValue=${value => { filters.status = value; }} />
            <${FilterSelect} id="roleFilter" label=${L('filter.role')} modelValue=${filters.role}
              options=${[{ value: '', label: L('filter.all') }, { value: 'admin', label: '管理员' }, { value: 'user', label: '普通用户' }]}
              onUpdate:modelValue=${value => { filters.role = value; }} />
            <${FilterSelect} id="verifiedFilter" label=${L('filter.email')} modelValue=${filters.email}
              options=${[{ value: '', label: L('filter.all') }, { value: 'true', label: '已验证' }, { value: 'false', label: '未验证' }, { value: 'unbound', label: '未绑定' }]}
              onUpdate:modelValue=${value => { filters.email = value; }} />
            <${FilterSelect} id="phoneFilter" label=${L('filter.phone')} modelValue=${filters.phone}
              options=${[{ value: '', label: L('filter.all') }, { value: 'verified', label: '已验证' }, { value: 'unverified', label: '未验证' }, { value: 'unbound', label: '未绑定' }]}
              onUpdate:modelValue=${value => { filters.phone = value; }} />
            ${hasFilter.value ? html`<button class="adm-btn is-ghost is-sm" type="button" onClick=${resetFilters}>${icon('filter_alt_off')}${L('filter.reset')}</button>` : null}
          </div>
        </div>
        <div class="adm-table-card">
          <div class="napi-table-scroll">
            <table class="napi-table">
              <thead><tr>
                ${SORT_COLUMNS.map(sortHeader)}
                <th class="is-right">操作</th>
              </tr></thead>
              <tbody id="userTableBody">
                ${loading.value && !users.value.length ? loadingRow(9)
                  : !pageRows.value.length ? emptyRow(9, '没有符合条件的用户', 'person_search')
                  : pageRows.value.map(renderRow)}
              </tbody>
            </table>
          </div>
          <${Pager} total=${sorted.value.length} page=${page.value} pageSize=${pageSize.value}
            onUpdate:page=${value => { page.value = value; }} onUpdate:pageSize=${value => { pageSize.value = value; }} />
        </div>
        ${renderImportModal()}
      </section>`;
    };
  }
};
