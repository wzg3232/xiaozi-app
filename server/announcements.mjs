// One current enterprise announcement. Publishing replaces the previous one.
// The first version intentionally keeps no history, audience targeting or read state.
export function migrateAnnouncements(db, transaction) {
  transaction(() => {
    db.exec(`CREATE TABLE IF NOT EXISTS announcement(
      id INTEGER PRIMARY KEY CHECK(id=1),
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      publisher_id TEXT NOT NULL REFERENCES users(id),
      published_at TEXT NOT NULL
    );`);
  });
}

export function createAnnouncements({db, transaction, fail, nowISO, string}) {
  function current() {
    const row = db.prepare(`SELECT a.id,a.title,a.body,a.publisher_id,a.published_at,
      u.username,u.display_name
      FROM announcement a
      LEFT JOIN users u ON u.id=a.publisher_id
      WHERE a.id=1`).get();
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      body: row.body,
      publisher: {
        id: row.publisher_id,
        username: row.username || '',
        displayName: row.display_name || row.username || '管理员'
      },
      publishedAt: row.published_at
    };
  }

  function publish({title, body, publisherId}) {
    const cleanTitle = string(title).replace(/\s+/g, ' ').trim();
    const cleanBody = string(body).trim();
    if (!cleanTitle || cleanTitle.length > 80) throw fail(400, '公告标题需为 1–80 个字');
    if (!cleanBody || cleanBody.length > 4000) throw fail(400, '公告正文需为 1–4000 个字');
    const now = nowISO();
    transaction(() => {
      db.prepare(`INSERT INTO announcement(id,title,body,publisher_id,published_at)
        VALUES(1,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET
          title=excluded.title,
          body=excluded.body,
          publisher_id=excluded.publisher_id,
          published_at=excluded.published_at`)
        .run(cleanTitle, cleanBody, publisherId, now);
    });
    return current();
  }

  function withdraw() {
    db.prepare('DELETE FROM announcement WHERE id=1').run();
    return {ok: true};
  }

  return {current, publish, withdraw};
}
