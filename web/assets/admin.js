const TOKEN_KEY = 'xiaozi.admin.token';
const $ = (id) => document.getElementById(id);
const state = {
  token: readStoredToken(),
  admin: null,
  tab: 'users',
  users: { page: 1, size: 20, keyword: '', data: null },
  chat: { page: 1, size: 20, keyword: '', kind: '', data: null },
  overview: null,
  announcement: { current: null, history: [], editingId: null },
  conversation: { id: '', detail: null, messages: null }
};
let toastTimer = null;

function readStoredToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}

function storeToken(token) {
  state.token = token || '';
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // localStorage can be unavailable in privacy modes; the session still works for this page.
  }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
}

function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('zh-CN', { hour12: false });
}

function kindLabel(kind) {
  return ({
    direct: '私聊', group: '群聊', text: '文本', image: '图片', voice: '语音', file: '文件',
    system: '系统消息', withdrawn: '已撤回', call: '通话', location: '位置', 'contact-card': '名片'
  }[kind] || String(kind || '消息'));
}

function roleLabel(role) {
  return ({ owner: '群主', admin: '管理员', member: '成员' }[role] || role || '成员');
}

function showToast(message, isError = false) {
  const node = $('toast');
  node.textContent = message;
  node.classList.toggle('error', isError);
  node.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 3200);
}

function setLoginError(message) {
  const node = $('login-error');
  node.textContent = message || '';
  node.hidden = !message;
}

function showLogin(message = '') {
  $('dashboard').hidden = true;
  $('login-view').hidden = false;
  setLoginError(message);
  const dialog = $('conversation-dialog');
  if (dialog?.open) dialog.close();
}

function showDashboard() {
  $('login-view').hidden = true;
  $('dashboard').hidden = false;
  $('admin-name').textContent = state.admin?.displayName || state.admin?.username || '管理员';
}

async function api(path, { method = 'GET', body, token = state.token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store'
    });
  } catch {
    throw Object.assign(new Error('无法连接服务器，请稍后再试'), { status: 0 });
  }
  let data = {};
  try { data = await response.json(); } catch { /* an empty or non-JSON response */ }
  if (!response.ok) {
    const error = new Error(data.error || '请求失败');
    error.status = response.status;
    throw error;
  }
  return data;
}

function handleAuthError(error) {
  if (error.status === 401 || error.status === 403) {
    storeToken('');
    state.admin = null;
    showLogin(error.status === 403 ? '该账号没有管理员权限，请使用管理员账号登录。' : '登录已过期，请重新登录。');
    return true;
  }
  return false;
}

function renderOverview() {
  const data = state.overview;
  if (!data) {
    $('overview').innerHTML = '';
    return;
  }
  const cards = [
    ['用户总数', data.userCount],
    ['今日新增', data.todayNewUsers],
    ['活跃会话', data.activeSessionCount],
    ['已禁用账号', data.disabledUserCount],
    ['会话总数', data.conversationCount],
    ['消息总数', data.messageCount]
  ];
  $('overview').innerHTML = cards.map(([label, value]) => `
    <div class="metric">
      <div class="metric-label">${escapeHtml(label)}</div>
      <div class="metric-value">${escapeHtml(value ?? 0)}</div>
    </div>`).join('');
}

async function loadOverview() {
  try {
    state.overview = await api('/api/admin/overview');
    renderOverview();
  } catch (error) {
    if (!handleAuthError(error)) showToast(error.message, true);
  }
}

function renderUsers() {
  const data = state.users.data || { items: [], total: 0, page: 1, size: state.users.size };
  const body = $('users-table-body');
  body.innerHTML = data.items.length ? data.items.map((item) => {
    const self = item.id === state.admin?.id;
    const status = item.disabled
      ? '<span class="badge danger">已禁用</span>'
      : '<span class="badge ok">正常</span>';
    let actions = '';
    if (self) {
      actions = '<span class="sub">当前管理员</span>';
    } else if (item.disabled) {
      actions = `<button type="button" class="small" data-action="enable" data-id="${escapeHtml(item.id)}">启用</button>`;
    } else {
      actions = `<button type="button" class="small danger" data-action="disable" data-id="${escapeHtml(item.id)}">禁用</button>
        <button type="button" class="small secondary" data-action="logout" data-id="${escapeHtml(item.id)}">强制下线</button>`;
    }
    return `<tr>
      <td><div class="user-cell"><strong>${escapeHtml(item.username)}</strong><span class="sub">${item.isAdmin ? '管理员' : '普通用户'}</span></div></td>
      <td>${escapeHtml(item.displayName)}</td>
      <td>${escapeHtml(item.phoneMasked || '—')}</td>
      <td>${status}</td>
      <td>${Number(item.activeSessionCount || 0)}</td>
      <td>${escapeHtml(formatTime(item.createdAt))}</td>
      <td><div class="actions">${actions}</div></td>
    </tr>`;
  }).join('') : '<tr><td colspan="7" class="table-empty">没有找到用户</td></tr>';

  const pages = Math.max(1, Math.ceil(Number(data.total || 0) / data.size));
  $('users-page-info').textContent = `共 ${data.total} 个用户 · 第 ${data.page} / ${pages} 页`;
  $('users-prev').disabled = data.page <= 1;
  $('users-next').disabled = data.page >= pages;
}

async function loadUsers(page = state.users.page) {
  state.users.page = page;
  try {
    const query = new URLSearchParams({ page: String(page), size: String(state.users.size) });
    if (state.users.keyword) query.set('keyword', state.users.keyword);
    state.users.data = await api('/api/admin/users?' + query.toString());
    renderUsers();
  } catch (error) {
    if (!handleAuthError(error)) showToast(error.message, true);
  }
}

async function userAction(id, action, button) {
  const user = state.users.data?.items.find((item) => item.id === id);
  if (!user) return;
  const prompt = action === 'disable'
    ? `确认禁用账号 ${user.username}？禁用后该账号会立即退出登录，直到重新启用。`
    : action === 'enable'
      ? `确认启用账号 ${user.username}？`
      : `确认强制 ${user.username} 下线？该账号可以重新登录。`;
  if (!window.confirm(prompt)) return;
  if (button) button.disabled = true;
  try {
    await api(`/api/admin/users/${encodeURIComponent(id)}/${action}`, { method: 'POST' });
    showToast(action === 'disable' ? '账号已禁用并强制下线' : action === 'enable' ? '账号已启用' : '已强制下线');
    await Promise.all([loadUsers(state.users.page), loadOverview()]);
  } catch (error) {
    if (!handleAuthError(error)) showToast(error.message, true);
  } finally {
    if (button) button.disabled = false;
  }
}

function renderConversations() {
  const data = state.chat.data || { items: [], total: 0, page: 1, size: state.chat.size };
  const body = $('chat-table-body');
  body.innerHTML = data.items.length ? data.items.map((item) => {
    const type = item.kind === 'group' ? '<span class="badge group">群聊</span>' : '<span class="badge direct">私聊</span>';
    const archived = item.archived ? ' <span class="badge warn">已解散</span>' : '';
    const lastMessage = item.lastMessagePreview ? escapeHtml(item.lastMessagePreview) : '<span class="muted">—</span>';
    const lastActive = item.lastMessageAt || item.createdAt;
    return `<tr>
      <td>${type}</td>
      <td><div class="user-cell"><strong>${escapeHtml(item.label)}</strong><span class="sub">${escapeHtml(item.id)}</span></div></td>
      <td>${Number(item.memberCount || 0)}</td>
      <td>${Number(item.messageCount || 0)}</td>
      <td><span class="last-message">${lastMessage}</span></td>
      <td>${escapeHtml(formatTime(lastActive))}${archived}</td>
      <td><button type="button" class="small" data-action="view-conversation" data-id="${escapeHtml(item.id)}">查看</button></td>
    </tr>`;
  }).join('') : '<tr><td colspan="7" class="table-empty">没有找到会话</td></tr>';

  const pages = Math.max(1, Math.ceil(Number(data.total || 0) / data.size));
  $('chat-page-info').textContent = `共 ${data.total} 个会话 · 第 ${data.page} / ${pages} 页`;
  $('chat-prev').disabled = data.page <= 1;
  $('chat-next').disabled = data.page >= pages;
}

async function loadConversations(page = state.chat.page) {
  state.chat.page = page;
  try {
    const query = new URLSearchParams({ page: String(page), size: String(state.chat.size) });
    if (state.chat.keyword) query.set('keyword', state.chat.keyword);
    if (state.chat.kind) query.set('kind', state.chat.kind);
    state.chat.data = await api('/api/admin/conversations?' + query.toString());
    renderConversations();
  } catch (error) {
    if (!handleAuthError(error)) showToast(error.message, true);
  }
}

function announcementPublisher(item) {
  return item?.publisher?.displayName || item?.publisher?.username || '管理员';
}

function renderAnnouncement() {
  const current = state.announcement.current;
  const editingId = state.announcement.editingId;
  const editingItem = editingId ? state.announcement.history.find(item => item.id === editingId) : null;
  $('announcement-new').hidden = !editingId;
  $('announcement-form-title').textContent = editingId ? (editingItem?.isCurrent ? '编辑当前公告' : '编辑历史公告') : '发布新公告';
  $('announcement-submit').textContent = editingId ? '保存修改' : '发布新公告';
  $('announcement-cancel-edit').hidden = !editingId;
  const box = $('announcement-current');
  if (!current) {
    box.innerHTML = '<p class="empty-state">当前没有企业公告；员工消息页不会显示横幅。</p>';
  } else {
    box.innerHTML = `<article class="announcement-preview">
      <div class="announcement-preview-head">
        <span class="badge ok">当前公告</span>
        <span class="sub">${escapeHtml(announcementPublisher(current))} · ${escapeHtml(formatTime(current.publishedAt))}${current.updatedAt ? ` · 修改于 ${escapeHtml(formatTime(current.updatedAt))}` : ''}</span>
        <div class="announcement-item-actions">
          <button type="button" class="secondary small" data-announcement-action="edit" data-id="${escapeHtml(current.id)}">编辑</button>
          <button type="button" class="danger small" data-announcement-action="withdraw" data-id="${escapeHtml(current.id)}">撤回</button>
        </div>
      </div>
      <h3>${escapeHtml(current.title)}</h3>
      <p class="announcement-preview-body">${escapeHtml(current.body)}</p>
    </article>`;
  }
  const currentId = current?.id || '';
  const history = state.announcement.history.filter(item => item.id !== currentId);
  $('announcement-history-count').textContent = history.length ? `共 ${history.length} 条` : '';
  $('announcement-history-list').innerHTML = history.length ? history.map(item => {
    const withdrawn = item.status === 'withdrawn';
    const meta = [announcementPublisher(item), formatTime(item.publishedAt)];
    if (item.updatedAt) meta.push(`修改于 ${formatTime(item.updatedAt)}`);
    return `<article class="announcement-history-item">
      ${withdrawn ? '<span class="badge danger">已撤回</span>' : '<span class="badge neutral">历史公告</span>'}
      <div class="announcement-history-copy">
        <strong>${escapeHtml(item.title)}</strong>
        <span class="sub">${escapeHtml(meta.join(' · '))}</span>
      </div>
      ${withdrawn ? '' : `<div class="announcement-item-actions">
        <button type="button" class="secondary small" data-announcement-action="edit" data-id="${escapeHtml(item.id)}">编辑</button>
        <button type="button" class="danger small" data-announcement-action="withdraw" data-id="${escapeHtml(item.id)}">撤回</button>
      </div>`}
    </article>`;
  }).join('') : '<p class="empty-state">还没有历史公告</p>';
}

async function loadAnnouncement() {
  const button = $('announcement-refresh');
  if (button) button.disabled = true;
  try {
    const data = await api('/api/admin/announcements');
    const items = Array.isArray(data.announcements) ? data.announcements : [];
    state.announcement.history = items;
    state.announcement.current = items.find(item => item.isCurrent) || null;
    state.announcement.editingId = null;
    $('announcement-title').value = '';
    $('announcement-body').value = '';
    renderAnnouncement();
  } catch (error) {
    if (!handleAuthError(error)) showToast(error.message, true);
  } finally {
    if (button) button.disabled = false;
  }
}

function announcementDraftDirty() {
  const title = $('announcement-title').value;
  const body = $('announcement-body').value;
  if (!state.announcement.editingId) return Boolean(title.trim() || body.trim());
  const item = state.announcement.history.find(row => row.id === state.announcement.editingId);
  if (!item) return Boolean(title.trim() || body.trim());
  return title !== item.title || body !== item.body;
}

function beginAnnouncementEdit(id) {
  const item = id ? state.announcement.history.find(row => row.id === id) : state.announcement.current;
  if (!item || item.status === 'withdrawn') return;
  if (state.announcement.editingId === item.id) {
    $('announcement-form')?.scrollIntoView({behavior: 'smooth', block: 'center'});
    $('announcement-title')?.focus({preventScroll: true});
    return;
  }
  if (announcementDraftDirty()) {
    const message = state.announcement.editingId
      ? '当前正在编辑的公告有未保存的修改，切换后会放弃这些修改。继续？'
      : '当前填写的新公告内容尚未发布，切换编辑会放弃这些内容。继续？';
    if (!window.confirm(message)) return;
  }
  state.announcement.editingId = item.id;
  $('announcement-title').value = item.title;
  $('announcement-body').value = item.body;
  renderAnnouncement();
  $('announcement-form')?.scrollIntoView({behavior: 'smooth', block: 'center'});
  $('announcement-title')?.focus({preventScroll: true});
}

function cancelAnnouncementEdit() {
  state.announcement.editingId = null;
  $('announcement-title').value = '';
  $('announcement-body').value = '';
  renderAnnouncement();
}

function startNewAnnouncement() {
  if (!state.announcement.editingId) return;
  if (announcementDraftDirty() && !window.confirm('当前正在编辑的公告有未保存的修改，切换到发布新公告会放弃这些修改。继续？')) return;
  state.announcement.editingId = null;
  $('announcement-title').value = '';
  $('announcement-body').value = '';
  renderAnnouncement();
  $('announcement-form')?.scrollIntoView({behavior: 'smooth', block: 'center'});
  $('announcement-title')?.focus({preventScroll: true});
}

async function publishAnnouncement(event) {
  event.preventDefault();
  const title = $('announcement-title').value.trim();
  const body = $('announcement-body').value.trim();
  if (!title || !body) {
    showToast('请填写公告标题和正文', true);
    return;
  }
  const editingId = state.announcement.editingId;
  const editingCurrent = Boolean(editingId && state.announcement.history.find(item => item.id === editingId)?.isCurrent);
  if (!editingId && state.announcement.current && !window.confirm('发布新公告后，当前公告会进入历史记录，员工消息页将改为显示新公告。确认发布？')) return;
  const button = $('announcement-submit');
  button.disabled = true;
  try {
    if (editingId) {
      await api(`/api/admin/announcements/${encodeURIComponent(editingId)}`, { method: 'PUT', body: { title, body } });
    } else {
      await api('/api/admin/announcements', { method: 'POST', body: { title, body } });
    }
    await loadAnnouncement();
    showToast(editingId ? (editingCurrent ? '当前企业公告已更新' : '历史公告已更新') : '企业公告已发布');
  } catch (error) {
    if (!handleAuthError(error)) showToast(error.message, true);
  } finally {
    button.disabled = false;
  }
}

async function withdrawAnnouncement(id) {
  const target = id ? state.announcement.history.find(item => item.id === id) : state.announcement.current;
  if (!target || target.status === 'withdrawn') return;
  const isCurrent = Boolean(target.isCurrent);
  const message = isCurrent
    ? '确认撤回当前企业公告？撤回后员工消息页不再显示，员工历史公告中也不再出现。'
    : `确认撤回历史公告“${target.title}”？撤回后员工历史公告中不再出现，管理台仍保留记录。`;
  if (!window.confirm(message)) return;
  const button = [...document.querySelectorAll('[data-announcement-action="withdraw"]')].find(item => item.dataset.id === target.id);
  if (button) button.disabled = true;
  try {
    await api(`/api/admin/announcements/${encodeURIComponent(target.id)}/withdraw`, { method: 'POST' });
    await loadAnnouncement();
    showToast(isCurrent ? '当前企业公告已撤回' : '历史公告已撤回');
  } catch (error) {
    if (!handleAuthError(error)) showToast(error.message, true);
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
}

function handleAnnouncementAction(event) {
  const button = event.target.closest('[data-announcement-action]');
  if (!button) return;
  if (button.dataset.announcementAction === 'edit') beginAnnouncementEdit(button.dataset.id);
  else if (button.dataset.announcementAction === 'withdraw') withdrawAnnouncement(button.dataset.id);
}

function renderConversation() {
  const detail = state.conversation.detail;
  const messages = state.conversation.messages;
  if (!detail || !messages) return;
  const conversation = detail.conversation;
  $('conversation-title').textContent = conversation.label || '会话详情';
  $('conversation-meta').innerHTML = [
    `类型：${escapeHtml(kindLabel(conversation.kind))}`,
    `成员：${Number(conversation.memberCount || 0)}`,
    `消息：${Number(conversation.messageCount || 0)}`,
    `状态：${conversation.archived ? '已解散' : '正常'}`,
    `最后活跃：${escapeHtml(formatTime(conversation.lastMessageAt || conversation.createdAt))}`
  ].map((text) => `<span>${text}</span>`).join('');

  $('conversation-members').innerHTML = detail.members.length ? detail.members.map((member) => `
    <div class="member">
      <div class="member-name">${escapeHtml(member.displayName || member.username)}</div>
      <div class="member-meta">
        <span>${escapeHtml(roleLabel(member.role))}</span>
        <span>@${escapeHtml(member.username)}</span>
        ${member.groupAlias ? `<span>群昵称：${escapeHtml(member.groupAlias)}</span>` : ''}
        ${member.disabled ? '<span class="badge danger">已禁用</span>' : ''}
      </div>
    </div>`).join('') : '<p class="empty-state">没有成员信息</p>';

  const countText = `共 ${messages.total} 条${messages.total > messages.items.length ? `，显示最近 ${messages.items.length} 条` : ''}`;
  $('conversation-message-count').textContent = countText;
  if (!messages.items.length) {
    $('conversation-messages').innerHTML = '<p class="empty-state">这个会话还没有消息</p>';
    return;
  }
  $('conversation-messages').innerHTML = messages.items.slice().reverse().map((message) => {
    const canWithdraw = !['system', 'call', 'withdrawn'].includes(message.kind) && !message.withdrawnAt;
    return `
    <article class="message-item ${message.kind === 'system' ? 'system' : ''}">
      <div class="message-head">
        <span class="message-sender">${escapeHtml(message.sender.displayName || message.sender.username || '用户')}</span>
        <span class="message-time">${escapeHtml(formatTime(message.createdAt))}</span>
        <span class="message-kind">${escapeHtml(kindLabel(message.kind))}</span>
      </div>
      <p class="message-text">${escapeHtml(message.body || '（无内容）')}</p>
      ${canWithdraw ? `<div class="message-actions"><button type="button" class="small danger" data-action="withdraw-message" data-id="${escapeHtml(message.id)}">管理员撤回</button></div>` : ''}
    </article>`;
  }).join('');
  const list = $('conversation-messages');
  list.scrollTop = list.scrollHeight;
}

async function openConversation(id) {
  state.conversation = { id, detail: null, messages: null };
  $('conversation-title').textContent = '加载中…';
  $('conversation-meta').innerHTML = '';
  $('conversation-members').innerHTML = '<p class="empty-state">加载中…</p>';
  $('conversation-messages').innerHTML = '<p class="empty-state">加载中…</p>';
  $('conversation-message-count').textContent = '';
  const dialog = $('conversation-dialog');
  if (!dialog.open) dialog.showModal();
  try {
    const encoded = encodeURIComponent(id);
    const [detail, messages] = await Promise.all([
      api(`/api/admin/conversations/${encoded}`),
      api(`/api/admin/conversations/${encoded}/messages?page=1&size=100`)
    ]);
    if (state.conversation.id !== id) return;
    state.conversation.detail = detail;
    state.conversation.messages = messages;
    renderConversation();
  } catch (error) {
    if (!handleAuthError(error)) showToast(error.message, true);
    if (dialog.open) dialog.close();
  }
}

function activateTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.tab').forEach((button) => {
    button.classList.toggle('active', button.dataset.tab === tab);
  });
  $('users-view').hidden = tab !== 'users';
  $('chat-view').hidden = tab !== 'chat';
  $('announcement-view').hidden = tab !== 'announcement';
  if (tab === 'users') loadUsers(state.users.page);
  else if (tab === 'chat') loadConversations(state.chat.page);
  else loadAnnouncement();
}

async function enterDashboard() {
  showDashboard();
  state.tab = 'users';
  document.querySelectorAll('.tab').forEach((button) => {
    button.classList.toggle('active', button.dataset.tab === 'users');
  });
  $('users-view').hidden = false;
  $('chat-view').hidden = true;
  $('announcement-view').hidden = true;
  await Promise.all([loadOverview(), loadUsers(1)]);
}

async function handleLogin(event) {
  event.preventDefault();
  setLoginError('');
  const identifier = $('login-identifier').value.trim();
  const password = $('login-password').value;
  if (!identifier || !password) {
    setLoginError('请输入账号和密码');
    return;
  }
  const submit = $('login-submit');
  submit.disabled = true;
  try {
    const login = await api('/api/login', {
      method: 'POST',
      token: '',
      body: { identifier, password, deviceName: '小紫管理台' }
    });
    let me;
    try {
      me = await api('/api/admin/me', { token: login.token });
    } catch (error) {
      try { await api('/api/logout', { method: 'POST', token: login.token }); } catch { /* best effort */ }
      throw error;
    }
    storeToken(login.token);
    state.admin = me.admin;
    $('login-form').reset();
    await enterDashboard();
  } catch (error) {
    setLoginError(error.status === 403 ? '该账号没有管理员权限，请先在服务器上指定管理员。' : error.message);
  } finally {
    submit.disabled = false;
  }
}

async function handleLogout() {
  try { await api('/api/logout', { method: 'POST' }); } catch { /* already expired */ }
  storeToken('');
  state.admin = null;
  state.overview = null;
  state.users.data = null;
  state.chat.data = null;
  state.announcement.current = null;
  state.announcement.history = [];
  state.announcement.editingId = null;
  showLogin();
}

function bindEvents() {
  $('login-form').addEventListener('submit', handleLogin);
  $('logout-button').addEventListener('click', handleLogout);

  document.querySelectorAll('.tab').forEach((button) => {
    button.addEventListener('click', () => activateTab(button.dataset.tab));
  });

  $('users-search-form').addEventListener('submit', (event) => {
    event.preventDefault();
    state.users.keyword = $('users-keyword').value.trim();
    loadUsers(1);
  });
  $('users-reset').addEventListener('click', () => {
    $('users-keyword').value = '';
    state.users.keyword = '';
    loadUsers(1);
  });
  $('users-refresh').addEventListener('click', () => {
    loadOverview();
    loadUsers(state.users.page);
  });
  $('users-prev').addEventListener('click', () => loadUsers(state.users.page - 1));
  $('users-next').addEventListener('click', () => loadUsers(state.users.page + 1));
  $('users-table-body').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    userAction(button.dataset.id, button.dataset.action, button);
  });

  $('chat-search-form').addEventListener('submit', (event) => {
    event.preventDefault();
    state.chat.keyword = $('chat-keyword').value.trim();
    state.chat.kind = $('chat-kind').value;
    loadConversations(1);
  });
  $('chat-reset').addEventListener('click', () => {
    $('chat-keyword').value = '';
    $('chat-kind').value = '';
    state.chat.keyword = '';
    state.chat.kind = '';
    loadConversations(1);
  });
  $('chat-refresh').addEventListener('click', () => loadConversations(state.chat.page));
  $('chat-prev').addEventListener('click', () => loadConversations(state.chat.page - 1));
  $('chat-next').addEventListener('click', () => loadConversations(state.chat.page + 1));
  $('chat-table-body').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action="view-conversation"]');
    if (button) openConversation(button.dataset.id);
  });

  $('announcement-form').addEventListener('submit', publishAnnouncement);
  $('announcement-refresh').addEventListener('click', () => {
    if (announcementDraftDirty() && !window.confirm('刷新会放弃当前未保存的公告内容。继续？')) return;
    loadAnnouncement();
  });
  $('announcement-new').addEventListener('click', startNewAnnouncement);
  $('announcement-cancel-edit').addEventListener('click', cancelAnnouncementEdit);
  $('announcement-current').addEventListener('click', handleAnnouncementAction);
  $('announcement-history-list').addEventListener('click', handleAnnouncementAction);

  $('conversation-close').addEventListener('click', () => $('conversation-dialog').close());
  $('conversation-dialog').addEventListener('click', (event) => {
    if (event.target === $('conversation-dialog')) $('conversation-dialog').close();
  });
  $('conversation-messages').addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-action="withdraw-message"]');
    if (!button) return;
    if (!window.confirm('确认撤回这条消息？撤回后双方都会看到“[消息已撤回]”。')) return;
    button.disabled = true;
    try {
      await api(`/api/admin/messages/${encodeURIComponent(button.dataset.id)}/withdraw`, { method: 'POST' });
      showToast('消息已撤回');
      await openConversation(state.conversation.id);
    } catch (error) {
      if (!handleAuthError(error)) showToast(error.message, true);
    } finally {
      button.disabled = false;
    }
  });
}

async function boot() {
  bindEvents();
  if (!state.token) {
    showLogin();
    return;
  }
  try {
    const me = await api('/api/admin/me');
    state.admin = me.admin;
    await enterDashboard();
  } catch (error) {
    storeToken('');
    if (error.status === 403) showLogin('该账号没有管理员权限，请使用管理员账号登录。');
    else if (error.status === 401) showLogin('登录已过期，请重新登录。');
    else showLogin(error.message);
  }
}

boot();
