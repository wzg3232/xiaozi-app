import {randomUUID} from 'node:crypto';

// Enterprise announcements keep their history. One row may be the current banner,
// while older rows remain available in the announcement center.
export function migrateAnnouncements(db, transaction) {
  transaction(() => {
    const legacy = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='announcement'").get();
    db.exec(`CREATE TABLE IF NOT EXISTS announcements(
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      publisher_id TEXT NOT NULL REFERENCES users(id),
      published_at TEXT NOT NULL,
      updated_at TEXT,
      withdrawn_at TEXT,
      is_current INTEGER NOT NULL DEFAULT 0
    );
    CREATE UNIQUE INDEX IF NOT EXISTS announcements_current
      ON announcements(is_current) WHERE is_current=1;
    CREATE INDEX IF NOT EXISTS announcements_published
      ON announcements(published_at DESC, id DESC);
    CREATE TABLE IF NOT EXISTS announcement_dismissals(
      announcement_id TEXT NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      dismissed_at TEXT NOT NULL,
      PRIMARY KEY(announcement_id,user_id)
    );
    CREATE TABLE IF NOT EXISTS announcement_reads(
      announcement_id TEXT NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      read_at TEXT NOT NULL,
      PRIMARY KEY(announcement_id,user_id)
    );
    CREATE INDEX IF NOT EXISTS announcement_reads_user ON announcement_reads(user_id);
    CREATE TABLE IF NOT EXISTS announcement_preferences(
      user_id TEXT PRIMARY KEY REFERENCES users(id),
      push_notifications_enabled INTEGER NOT NULL DEFAULT 1,
      pinned INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );`);
    const preferenceColumns = db.prepare('PRAGMA table_info(announcement_preferences)').all();
    if (!preferenceColumns.some(column => column.name === 'push_notifications_enabled')) {
      db.exec('ALTER TABLE announcement_preferences ADD COLUMN push_notifications_enabled INTEGER NOT NULL DEFAULT 1');
    }
    if (!preferenceColumns.some(column => column.name === 'pinned')) {
      db.exec('ALTER TABLE announcement_preferences ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
    }
    if (legacy) {
      const row = db.prepare('SELECT * FROM announcement WHERE id=1').get();
      const hasCurrent = db.prepare('SELECT 1 FROM announcements WHERE is_current=1').get();
      if (row && !hasCurrent) {
        db.prepare(`INSERT INTO announcements(id,title,body,publisher_id,published_at,updated_at,withdrawn_at,is_current)
          VALUES(?,?,?,?,?,NULL,NULL,1)`)
          .run(randomUUID(), row.title, row.body, row.publisher_id, row.published_at);
      }
      db.exec('DROP TABLE announcement');
    }
  });
}

export function createAnnouncements({db, transaction, fail, nowISO, string}) {
  const SELECT = `SELECT a.id,a.title,a.body,a.publisher_id,a.published_at,a.updated_at,
    a.withdrawn_at,a.is_current,u.username,u.display_name
    FROM announcements a LEFT JOIN users u ON u.id=a.publisher_id`;
  const EMPLOYEE_SELECT = `SELECT a.id,a.title,a.body,a.publisher_id,a.published_at,a.updated_at,
    a.withdrawn_at,a.is_current,u.username,u.display_name,
    CASE WHEN r.user_id IS NULL THEN 0 ELSE 1 END AS is_read
    FROM announcements a LEFT JOIN users u ON u.id=a.publisher_id
    LEFT JOIN announcement_reads r ON r.announcement_id=a.id AND r.user_id=?`;

  function view(row, admin = false) {
    if (!row) return null;
    const item = {
      id: row.id,
      title: row.title,
      body: row.body,
      publisher: {
        id: row.publisher_id,
        username: row.username || '',
        displayName: row.display_name || row.username || '管理员'
      },
      publishedAt: row.published_at,
      updatedAt: row.updated_at || null,
      isCurrent: Boolean(row.is_current)
    };
    if (admin) {
      item.status = row.withdrawn_at ? 'withdrawn' : item.isCurrent ? 'current' : 'history';
      item.withdrawnAt = row.withdrawn_at || null;
    }
    if (row.is_read !== undefined) item.isRead = Boolean(row.is_read);
    return item;
  }

  function rowById(id) {
    return db.prepare(`${SELECT} WHERE a.id=?`).get(id);
  }

  function currentRow() {
    return db.prepare(`${SELECT} WHERE a.is_current=1 AND a.withdrawn_at IS NULL`).get();
  }

  function currentFor(userId) {
    const row = currentRow();
    if (!row) return null;
    const dismissed = db.prepare('SELECT 1 FROM announcement_dismissals WHERE announcement_id=? AND user_id=?').get(row.id, userId);
    return dismissed ? null : view(row);
  }

  function currentForAdmin() {
    const row = currentRow();
    return row ? view(row, true) : null;
  }

  function listForEmployees(userId) {
    return db.prepare(`${EMPLOYEE_SELECT} WHERE a.withdrawn_at IS NULL ORDER BY a.is_current DESC,a.published_at DESC,a.rowid DESC`).all(userId)
      .map(row => view(row));
  }

  function unreadCount(userId) {
    return db.prepare(`SELECT count(*) AS n FROM announcements a
      WHERE a.withdrawn_at IS NULL AND NOT EXISTS(
        SELECT 1 FROM announcement_reads r WHERE r.announcement_id=a.id AND r.user_id=?
      )`).get(userId).n;
  }

  function preferencesFor(userId) {
    const row = db.prepare('SELECT push_notifications_enabled, pinned FROM announcement_preferences WHERE user_id=?').get(userId);
    return {
      pushNotificationsEnabled: row ? Boolean(row.push_notifications_enabled) : true,
      pinned: row ? Boolean(row.pinned) : false
    };
  }

  function settingsFor(userId) {
    const preferences = preferencesFor(userId);
    return {
      pushNotificationsEnabled: preferences.pushNotificationsEnabled,
      pinned: preferences.pinned
    };
  }

  function setPreferences(userId, {pushNotificationsEnabled, pinned}) {
    if (pushNotificationsEnabled !== undefined && typeof pushNotificationsEnabled !== 'boolean') throw fail(400, '请选择是否开启企业公告免打扰');
    if (pinned !== undefined && typeof pinned !== 'boolean') throw fail(400, '请选择是否置顶企业公告');
    const preferences = preferencesFor(userId);
    const nextPush = pushNotificationsEnabled === undefined ? preferences.pushNotificationsEnabled : pushNotificationsEnabled;
    const nextPinned = pinned === undefined ? preferences.pinned : pinned;
    if (preferences.pushNotificationsEnabled !== nextPush || preferences.pinned !== nextPinned) {
      db.prepare(`INSERT INTO announcement_preferences(user_id,push_notifications_enabled,pinned,updated_at)
        VALUES(?,?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET
          push_notifications_enabled=excluded.push_notifications_enabled,
          pinned=excluded.pinned,
          updated_at=excluded.updated_at`)
        .run(userId, nextPush ? 1 : 0, nextPinned ? 1 : 0, nowISO());
    }
    return settingsFor(userId);
  }

  function notificationListFor(userId) {
    return db.prepare(`${EMPLOYEE_SELECT} WHERE a.withdrawn_at IS NULL AND NOT EXISTS(
        SELECT 1 FROM announcement_dismissals d WHERE d.announcement_id=a.id AND d.user_id=?
      ) ORDER BY a.is_current DESC,a.published_at DESC,a.rowid DESC`).all(userId, userId)
      .map(row => view(row));
  }

  function notificationEntryFor(userId) {
    const row = db.prepare(`${EMPLOYEE_SELECT} WHERE a.withdrawn_at IS NULL AND NOT EXISTS(
        SELECT 1 FROM announcement_dismissals d WHERE d.announcement_id=a.id AND d.user_id=?
      ) ORDER BY a.is_current DESC,a.published_at DESC,a.rowid DESC LIMIT 1`).get(userId, userId);
    return view(row);
  }

  function notificationCount(userId) {
    return db.prepare(`SELECT count(*) AS n FROM announcements a
      WHERE a.withdrawn_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM announcement_reads r WHERE r.announcement_id=a.id AND r.user_id=?)
        AND NOT EXISTS(SELECT 1 FROM announcement_dismissals d WHERE d.announcement_id=a.id AND d.user_id=?)`)
      .get(userId, userId).n;
  }

  function dismissNotifications(userId) {
    transaction(() => {
      db.prepare(`INSERT OR IGNORE INTO announcement_dismissals(announcement_id,user_id,dismissed_at)
        SELECT a.id,?,? FROM announcements a WHERE a.withdrawn_at IS NULL`).run(userId, nowISO());
    });
    return {ok: true, newCount: notificationCount(userId)};
  }

  function listForAdmin() {
    return db.prepare(`${SELECT} ORDER BY a.is_current DESC,a.published_at DESC,a.rowid DESC`).all()
      .map(row => view(row, true));
  }

  function normalize(title, body) {
    const cleanTitle = string(title).replace(/\s+/g, ' ').trim();
    const cleanBody = string(body).trim();
    if (!cleanTitle || cleanTitle.length > 80) throw fail(400, '公告标题需为 1–80 个字');
    if (!cleanBody || cleanBody.length > 4000) throw fail(400, '公告正文需为 1–4000 个字');
    return {cleanTitle, cleanBody};
  }

  function publish({title, body, publisherId}) {
    const {cleanTitle, cleanBody} = normalize(title, body);
    const id = randomUUID();
    transaction(() => {
      db.prepare('UPDATE announcements SET is_current=0 WHERE is_current=1').run();
      db.prepare(`INSERT INTO announcements(id,title,body,publisher_id,published_at,updated_at,withdrawn_at,is_current)
        VALUES(?,?,?,?,?,NULL,NULL,1)`).run(id, cleanTitle, cleanBody, publisherId, nowISO());
    });
    return view(rowById(id), true);
  }

  function update({id, title, body}) {
    const row = db.prepare('SELECT * FROM announcements WHERE id=?').get(id);
    if (!row) throw fail(404, '公告不存在');
    if (row.withdrawn_at) throw fail(409, '已撤回的公告不能修改');
    const {cleanTitle, cleanBody} = normalize(title, body);
    db.prepare('UPDATE announcements SET title=?,body=?,updated_at=? WHERE id=?').run(cleanTitle, cleanBody, nowISO(), id);
    return view(rowById(id), true);
  }

  function withdraw(id) {
    const row = db.prepare('SELECT * FROM announcements WHERE id=?').get(id);
    if (!row) throw fail(404, '公告不存在');
    if (!row.withdrawn_at) {
      db.prepare('UPDATE announcements SET withdrawn_at=?,is_current=0 WHERE id=?').run(nowISO(), id);
    }
    return view(rowById(id), true);
  }

  function withdrawCurrent() {
    const row = currentRow();
    return row ? withdraw(row.id) : null;
  }

  function dismiss(id, userId) {
    const row = db.prepare('SELECT id FROM announcements WHERE id=? AND withdrawn_at IS NULL').get(id);
    if (!row) throw fail(404, '公告不存在或已撤回');
    db.prepare('INSERT OR IGNORE INTO announcement_dismissals(announcement_id,user_id,dismissed_at) VALUES(?,?,?)')
      .run(id, userId, nowISO());
    return {ok: true};
  }

  function markRead(id, userId) {
    const row = db.prepare('SELECT id FROM announcements WHERE id=? AND withdrawn_at IS NULL').get(id);
    if (!row) throw fail(404, '公告不存在或已撤回');
    db.prepare('INSERT OR IGNORE INTO announcement_reads(announcement_id,user_id,read_at) VALUES(?,?,?)')
      .run(id, userId, nowISO());
    return {ok: true, unreadCount: unreadCount(userId), newCount: notificationCount(userId)};
  }

  return {
    currentFor,
    currentForAdmin,
    listForEmployees,
    listForAdmin,
    notificationListFor,
    notificationEntryFor,
    unreadCount,
    notificationCount,
    settingsFor,
    setPreferences,
    publish,
    update,
    withdraw,
    withdrawCurrent,
    dismiss,
    dismissNotifications,
    markRead
  };
}
