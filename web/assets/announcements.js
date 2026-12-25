const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));

function displayTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(date);
}

export function createAnnouncementCenter({host, api, notify = () => {}, isCurrent = () => true, onBack = () => {}, icon = () => ''}) {
  const doc = host.ownerDocument;
  const section = doc.createElement('section');
  section.className = 'announcement-center';
  host.replaceChildren(section);
  let disposed = false;
  let items = [];
  let unreadCount = 0;
  let filter = 'all';
  let selectedId = null;
  let view = 'list';
  let loading = false;
  let error = '';

  const current = () => !disposed && section.isConnected && isCurrent();
  const itemById = id => items.find(item => item.id === id);
  const publisher = item => item?.publisher?.displayName || item?.publisher?.username || '管理员';
  const meta = item => {
    const parts = [publisher(item), displayTime(item.publishedAt)];
    if (item.updatedAt) parts.push('更新于 ' + displayTime(item.updatedAt));
    return parts.filter(Boolean).join(' · ');
  };

  function render() {
    if (!current()) return;
    if (error) {
      section.innerHTML = `<button type="button" class="enterprise-back" data-announcement="back">${icon('back')}工作台</button>
        <div class="management-unavailable"><span>${icon('megaphone')}</span><h2>暂时无法读取企业公告</h2><p>${escapeHtml(error)}</p><button type="button" class="button secondary" data-announcement="retry">重新读取</button></div>`;
      return;
    }
    if (loading && !items.length) {
      section.innerHTML = `<button type="button" class="enterprise-back" data-announcement="back">${icon('back')}工作台</button><p class="enterprise-loading">正在读取企业公告…</p>`;
      return;
    }
    if (view === 'detail') {
      const item = itemById(selectedId);
      if (!item) {
        view = 'list';
        selectedId = null;
        render();
        return;
      }
      section.innerHTML = `<button type="button" class="enterprise-back" data-announcement="list">${icon('back')}企业公告</button>
        <article class="announcement-center-detail">
          <div class="announcement-center-detail-head">
            <div>
              <span class="eyebrow">企业公告</span>
              <h2>${escapeHtml(item.title)}</h2>
              <p class="announcement-center-meta">${escapeHtml(meta(item))}</p>
            </div>
            ${item.isCurrent ? '<span class="announcement-center-badge">当前公告</span>' : ''}
          </div>
          <p class="announcement-center-body">${escapeHtml(item.body)}</p>
        </article>`;
      return;
    }
    const visibleItems = filter === 'unread' ? items.filter(item => !item.isRead) : items;
    const emptyTitle = filter === 'unread' ? '没有未读公告' : '暂时没有企业公告';
    const emptyText = items.length
      ? '可以切换到“全部”查看已读公告和历史公告。'
      : '企业发布的公告会出现在这里。';
    section.innerHTML = `<button type="button" class="enterprise-back" data-announcement="back">${icon('back')}工作台</button>
      <header class="announcement-center-head">
        <div>
          <p class="announcement-center-eyebrow">ANNOUNCEMENTS</p>
          <h2>企业公告</h2>
          <p>查看当前公告和已发布的历史公告。</p>
        </div>
        <span class="announcement-center-count">${unreadCount ? `未读 ${unreadCount} 条 · ` : ''}共 ${items.length} 条</span>
      </header>
      <div class="announcement-center-filterbar">
        <div class="announcement-filter" role="group" aria-label="筛选企业公告">
          <button type="button" class="announcement-filter-button" data-announcement="filter" data-filter="all" aria-pressed="${filter === 'all'}">全部</button>
          <button type="button" class="announcement-filter-button" data-announcement="filter" data-filter="unread" aria-pressed="${filter === 'unread'}">只看未读</button>
        </div>
      </div>
      ${visibleItems.length ? `<div class="announcement-center-list">${visibleItems.map(item => `
        <button type="button" class="announcement-center-item" data-announcement="open" data-id="${escapeHtml(item.id)}" aria-label="${escapeHtml(`${item.isRead ? '' : '未读，'}${item.title}`)}">
          <span class="announcement-center-icon">${icon('megaphone')}</span>
          <span class="announcement-center-copy">
            <b>${item.isRead ? '' : '<span class="announcement-unread-dot" aria-hidden="true"></span>'}${escapeHtml(item.title)}</b>
            <small>${escapeHtml(meta(item))}</small>
          </span>
          ${item.isCurrent ? '<span class="announcement-center-badge">当前</span>' : ''}
          <span class="announcement-center-arrow">${icon('arrow')}</span>
        </button>`).join('')}</div>` : `<div class="management-unavailable announcement-center-empty"><span>${icon('megaphone')}</span><h2>${emptyTitle}</h2><p>${emptyText}</p></div>`}`;
  }

  async function load() {
    if (!current()) return;
    loading = true;
    error = '';
    render();
    try {
      const result = await api('/api/announcements');
      if (!current()) return;
      items = Array.isArray(result.announcements) ? result.announcements : [];
      unreadCount = Number(result.unreadCount) || 0;
      if (view === 'detail' && !itemById(selectedId)) {
        view = 'list';
        selectedId = null;
      }
      if (view === 'detail') {
        const item = itemById(selectedId);
        if (item && !item.isRead) markRead(item);
      }
    } catch (requestError) {
      if (!current()) return;
      error = requestError?.message || '暂时无法读取企业公告';
    } finally {
      loading = false;
      if (current()) render();
    }
  }

  async function markRead(item) {
    if (!item || item.isRead) return;
    try {
      const result = await api('/api/announcements/' + encodeURIComponent(item.id) + '/read', {method: 'POST'});
      if (!current()) return;
      item.isRead = true;
      unreadCount = Number(result?.unreadCount) || 0;
      if (view === 'list') render();
    } catch (requestError) {
      if (current()) notify(requestError?.message || '暂时无法标记公告已读');
    }
  }

  function open({itemId = null} = {}) {
    if (!current()) return;
    view = itemId ? 'detail' : 'list';
    selectedId = itemId || null;
    load();
  }

  function onClick(event) {
    const target = event.target.closest('[data-announcement]');
    if (!target || !section.contains(target)) return;
    const action = target.dataset.announcement;
    if (action === 'back') {
      onBack();
    } else if (action === 'list') {
      view = 'list';
      selectedId = null;
      render();
    } else if (action === 'open') {
      const item = itemById(target.dataset.id);
      if (!item) return;
      view = 'detail';
      selectedId = target.dataset.id;
      render();
      if (!item.isRead) markRead(item);
    } else if (action === 'filter') {
      const next = target.dataset.filter;
      if (['all', 'unread'].includes(next) && next !== filter) {
        filter = next;
        render();
      }
    } else if (action === 'retry') {
      load();
    }
  }

  section.addEventListener('click', onClick);

  return {
    open,
    refresh() { return load(); },
    destroy() {
      if (disposed) return;
      disposed = true;
      section.removeEventListener('click', onClick);
      section.remove();
    }
  };
}
