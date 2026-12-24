import test, {before, after} from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {spawn, spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {migrateAnnouncements} from '../server/announcements.mjs';

const temporary = mkdtempSync(join(tmpdir(), 'xiaozi-announcement-test-'));
const password = 'TestOnlyPassword2026!';
const tick = ms => new Promise(resolveTick => setTimeout(resolveTick, ms));
const fixture = {
  database: join(temporary, 'announcement.sqlite'),
  base: '',
  child: null,
  async start() {
    const port = await new Promise((accept, reject) => {
      const server = net.createServer();
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const selected = server.address().port;
        server.close(() => accept(selected));
      });
    });
    this.base = 'http://127.0.0.1:' + port;
    this.child = spawn(process.execPath, [resolve('server/index.mjs')], {
      env: {
        ...process.env,
        PORT: String(port),
        HOST: '127.0.0.1',
        DB_PATH: this.database,
        MEDIA_DIR: join(temporary, 'uploads'),
        ICHAT_DEMO: '0',
        XIAOZI_LLM_API_KEY: '',
        XIAOZI_LLM_BASE_URL: '',
        XIAOZI_LLM_MODEL: '',
        XIAOZI_ENTERPRISE_CONFIG: '',
        XIAOZI_ALLOW_HTTP_LOOPBACK: '1'
      },
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore']
    });
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      if (this.child.exitCode !== null) throw Error('Server exited during startup');
      try {
        const response = await fetch(this.base + '/api/health');
        if (response.ok) return;
      } catch {}
      await tick(50);
    }
    throw Error('Startup timeout');
  },
  async stop() {
    const child = this.child;
    if (!child || child.exitCode !== null) return;
    await new Promise(accept => {
      const timer = setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL');
        accept();
      }, 3000);
      child.once('exit', () => {
        clearTimeout(timer);
        accept();
      });
      child.kill();
    });
  },
  async request(route, {method = 'GET', token, body} = {}) {
    const response = await fetch(this.base + route, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        ...(token ? {Authorization: 'Bearer ' + token} : {}),
        ...(body === undefined ? {} : {'Content-Type': 'application/json'})
      }
    });
    return {status: response.status, data: await response.json()};
  },
  async register(prefix) {
    const name = prefix + '_' + Math.random().toString(36).slice(2, 10);
    const response = await fetch(this.base + '/api/register', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username: name, displayName: name, password})
    });
    assert.equal(response.status, 201);
    return response.json();
  },
  promote(username) {
    const result = spawnSync(process.execPath, [resolve('scripts/make-admin.mjs'), username], {
      cwd: resolve('.'),
      env: {...process.env, DB_PATH: this.database},
      windowsHide: true,
      stdio: 'ignore'
    });
    assert.equal(result.status, 0, 'make-admin script failed');
  }
};

let admin;
let reader;
let otherReader;

before(async () => {
  await fixture.start();
  admin = await fixture.register('ann_admin');
  reader = await fixture.register('ann_reader');
  otherReader = await fixture.register('ann_other');
  fixture.promote(admin.user.username);
});

after(async () => {
  await fixture.stop();
  rmSync(temporary, {recursive: true, force: true});
});

test('legacy single announcement migrates to one current history record', () => {
  const db = new DatabaseSync(':memory:');
  const transaction = fn => {
    db.exec('BEGIN');
    try {
      const value = fn();
      db.exec('COMMIT');
      return value;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY);
    CREATE TABLE announcement(id INTEGER PRIMARY KEY CHECK(id=1),
      title TEXT NOT NULL, body TEXT NOT NULL, publisher_id TEXT NOT NULL,
      published_at TEXT NOT NULL);
    INSERT INTO users(id) VALUES('legacy-publisher');
    INSERT INTO announcement(id,title,body,publisher_id,published_at)
      VALUES(1,'旧公告','旧正文','legacy-publisher','2026-12-23T00:00:00.000Z');`);
  migrateAnnouncements(db, transaction);
  const row = db.prepare(`SELECT title,body,publisher_id,published_at,is_current,withdrawn_at
    FROM announcements`).get();
  assert.equal(row.title, '旧公告');
  assert.equal(row.body, '旧正文');
  assert.equal(row.publisher_id, 'legacy-publisher');
  assert.equal(row.published_at, '2026-12-23T00:00:00.000Z');
  assert.equal(row.is_current, 1);
  assert.equal(row.withdrawn_at, null);
  assert.equal(Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='announcement'").get()), false);
  assert.equal(Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='announcement_reads'").get()), true);
  assert.equal(Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='announcement_preferences'").get()), true);
  db.close();
});

test('announcements separate notification clearing from real read state while keeping history, editing and withdrawal', async () => {
  assert.equal((await fixture.request('/api/announcement')).status, 401);
  assert.equal((await fixture.request('/api/announcements')).status, 401);
  assert.equal((await fixture.request('/api/announcements/notifications')).status, 401);

  const emptyCurrent = await fixture.request('/api/announcement', {token: reader.token});
  assert.equal(emptyCurrent.status, 200);
  assert.equal(emptyCurrent.data.announcement, null);
  assert.equal(emptyCurrent.data.newCount, 0);
  const emptyWorkbench = await fixture.request('/api/announcements', {token: reader.token});
  assert.deepEqual(emptyWorkbench.data.announcements, []);
  assert.equal(emptyWorkbench.data.unreadCount, 0);
  const emptyNotifications = await fixture.request('/api/announcements/notifications', {token: reader.token});
  assert.deepEqual(emptyNotifications.data.announcements, []);
  assert.equal(emptyNotifications.data.newCount, 0);

  assert.equal((await fixture.request('/api/admin/announcements', {token: reader.token})).status, 403);
  assert.equal((await fixture.request('/api/admin/announcements', {method: 'POST', token: reader.token, body: {title: '测试', body: '正文'}})).status, 403);

  const emptyAdmin = await fixture.request('/api/admin/announcements', {token: admin.token});
  assert.equal(emptyAdmin.status, 200);
  assert.deepEqual(emptyAdmin.data.announcements, []);

  assert.equal((await fixture.request('/api/admin/announcements', {method: 'POST', token: admin.token, body: {title: '', body: '正文'}})).status, 400);
  assert.equal((await fixture.request('/api/admin/announcements', {method: 'POST', token: admin.token, body: {title: '标题', body: ''}})).status, 400);
  assert.equal((await fixture.request('/api/admin/announcements', {method: 'POST', token: admin.token, body: {title: '标'.repeat(81), body: '正文'}})).status, 400);
  assert.equal((await fixture.request('/api/admin/announcements', {method: 'POST', token: admin.token, body: {title: '标题', body: '文'.repeat(4001)}})).status, 400);

  const first = await fixture.request('/api/admin/announcements', {
    method: 'POST',
    token: admin.token,
    body: {title: '  第一次公告  ', body: '第一版正文\n第二行'}
  });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  const firstAnnouncement = first.data.announcement;
  assert.equal(firstAnnouncement.title, '第一次公告');
  assert.equal(firstAnnouncement.body, '第一版正文\n第二行');
  assert.equal(firstAnnouncement.publisher.id, admin.user.id);
  assert.equal(firstAnnouncement.publisher.displayName, admin.user.displayName);
  assert.equal(firstAnnouncement.isCurrent, true);
  assert.equal(firstAnnouncement.status, 'current');
  assert.ok(firstAnnouncement.publishedAt);
  assert.equal(JSON.stringify(first.data).includes(password), false);

  const firstEntry = await fixture.request('/api/announcement', {token: reader.token});
  assert.equal(firstEntry.data.announcement.id, firstAnnouncement.id);
  assert.equal(firstEntry.data.newCount, 1);
  const firstNotifications = await fixture.request('/api/announcements/notifications', {token: reader.token});
  assert.equal(firstNotifications.data.announcements.length, 1);
  assert.equal(firstNotifications.data.newCount, 1);
  assert.equal(firstNotifications.data.announcements[0].isRead, false);
  const firstList = await fixture.request('/api/announcements', {token: reader.token});
  assert.equal(firstList.data.announcements.length, 1);
  assert.equal(firstList.data.unreadCount, 1);
  assert.equal(firstList.data.announcements[0].isRead, false);
  assert.equal((await fixture.request('/api/admin/announcements', {token: reader.token})).status, 403);

  const dismissed = await fixture.request('/api/announcements/dismiss', {method: 'POST', token: reader.token});
  assert.equal(dismissed.status, 200);
  assert.equal(dismissed.data.ok, true);
  assert.equal(dismissed.data.newCount, 0);
  const afterDismiss = await fixture.request('/api/announcement', {token: reader.token});
  assert.equal(afterDismiss.data.announcement, null);
  assert.equal(afterDismiss.data.newCount, 0);
  assert.deepEqual((await fixture.request('/api/announcements/notifications', {token: reader.token})).data.announcements, []);
  const afterDismissWorkbench = await fixture.request('/api/announcements', {token: reader.token});
  assert.equal(afterDismissWorkbench.data.announcements.length, 1);
  assert.equal(afterDismissWorkbench.data.unreadCount, 1);
  assert.equal(afterDismissWorkbench.data.announcements[0].isRead, false);
  assert.equal((await fixture.request('/api/announcement', {token: otherReader.token})).data.announcement.id, firstAnnouncement.id);
  assert.equal((await fixture.request('/api/announcement', {token: otherReader.token})).data.newCount, 1);

  const second = await fixture.request('/api/admin/announcements', {
    method: 'POST',
    token: admin.token,
    body: {title: '第二次公告', body: '第二版正文'}
  });
  assert.equal(second.status, 200);
  const secondAnnouncement = second.data.announcement;
  const adminList = await fixture.request('/api/admin/announcements', {token: admin.token});
  assert.equal(adminList.data.announcements.length, 2);
  assert.equal(adminList.data.announcements.find(item => item.id === firstAnnouncement.id).status, 'history');
  assert.equal(adminList.data.announcements.find(item => item.id === secondAnnouncement.id).isCurrent, true);
  const secondEntry = await fixture.request('/api/announcement', {token: reader.token});
  assert.equal(secondEntry.data.announcement.id, secondAnnouncement.id);
  assert.equal(secondEntry.data.newCount, 1);
  const secondNotifications = await fixture.request('/api/announcements/notifications', {token: reader.token});
  assert.equal(secondNotifications.data.announcements.length, 1);
  assert.equal(secondNotifications.data.announcements[0].id, secondAnnouncement.id);
  assert.equal(secondNotifications.data.newCount, 1);
  assert.equal(secondNotifications.data.announcements[0].isRead, false);
  const secondList = await fixture.request('/api/announcements', {token: reader.token});
  assert.equal(secondList.data.announcements.length, 2);
  assert.deepEqual(secondList.data.announcements.map(item => item.id), [secondAnnouncement.id, firstAnnouncement.id]);
  assert.equal(secondList.data.unreadCount, 2);
  assert.equal(secondList.data.announcements[0].isRead, false);
  assert.equal(secondList.data.announcements[1].isRead, false);
  const otherEntry = await fixture.request('/api/announcement', {token: otherReader.token});
  assert.equal(otherEntry.data.announcement.id, secondAnnouncement.id);
  assert.equal(otherEntry.data.newCount, 2);
  const otherNotifications = await fixture.request('/api/announcements/notifications', {token: otherReader.token});
  assert.equal(otherNotifications.data.announcements.length, 2);
  assert.equal(otherNotifications.data.newCount, 2);

  const readSecond = await fixture.request(`/api/announcements/${secondAnnouncement.id}/read`, {method: 'POST', token: reader.token});
  assert.equal(readSecond.status, 200);
  assert.equal(readSecond.data.unreadCount, 1);
  assert.equal(readSecond.data.newCount, 0);
  assert.equal((await fixture.request('/api/announcement', {token: reader.token})).data.newCount, 0);
  const afterReadNotifications = await fixture.request('/api/announcements/notifications', {token: reader.token});
  assert.equal(afterReadNotifications.data.announcements.length, 1);
  assert.equal(afterReadNotifications.data.announcements[0].isRead, true);
  assert.equal(afterReadNotifications.data.newCount, 0);
  const afterReadWorkbench = await fixture.request('/api/announcements', {token: reader.token});
  assert.equal(afterReadWorkbench.data.announcements.find(item => item.id === secondAnnouncement.id).isRead, true);
  assert.equal(afterReadWorkbench.data.announcements.find(item => item.id === firstAnnouncement.id).isRead, false);
  assert.equal(afterReadWorkbench.data.unreadCount, 1);
  assert.equal((await fixture.request('/api/announcements', {token: otherReader.token})).data.unreadCount, 2);

  const updated = await fixture.request(`/api/admin/announcements/${secondAnnouncement.id}`, {
    method: 'PUT',
    token: admin.token,
    body: {title: '第二次公告（已修改）', body: '修改后的正文'}
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.announcement.title, '第二次公告（已修改）');
  assert.equal(updated.data.announcement.publishedAt, secondAnnouncement.publishedAt);
  assert.ok(updated.data.announcement.updatedAt);
  assert.equal((await fixture.request('/api/announcement', {token: reader.token})).data.announcement.title, '第二次公告（已修改）');
  assert.equal((await fixture.request('/api/admin/announcements', {token: admin.token})).data.announcements.length, 2);
  assert.equal((await fixture.request(`/api/admin/announcements/${secondAnnouncement.id}`, {method: 'PUT', token: admin.token, body: {title: '', body: 'x'}})).status, 400);

  const withdrawn = await fixture.request(`/api/admin/announcements/${secondAnnouncement.id}/withdraw`, {method: 'POST', token: admin.token});
  assert.equal(withdrawn.status, 200);
  assert.equal(withdrawn.data.announcement.status, 'withdrawn');
  const readerAfterWithdraw = await fixture.request('/api/announcement', {token: reader.token});
  assert.equal(readerAfterWithdraw.data.announcement, null);
  assert.equal(readerAfterWithdraw.data.newCount, 0);
  const otherAfterWithdraw = await fixture.request('/api/announcement', {token: otherReader.token});
  assert.equal(otherAfterWithdraw.data.announcement.id, firstAnnouncement.id);
  assert.equal(otherAfterWithdraw.data.newCount, 1);
  const afterWithdrawList = await fixture.request('/api/announcements', {token: reader.token});
  assert.deepEqual(afterWithdrawList.data.announcements.map(item => item.id), [firstAnnouncement.id]);
  assert.equal(afterWithdrawList.data.unreadCount, 1);
  assert.equal(afterWithdrawList.data.announcements[0].isRead, false);
  assert.equal((await fixture.request('/api/announcements/notifications', {token: reader.token})).data.announcements.length, 0);
  const otherAfterWithdrawList = await fixture.request('/api/announcements', {token: otherReader.token});
  assert.equal(otherAfterWithdrawList.data.unreadCount, 1);
  assert.deepEqual((await fixture.request('/api/announcements/notifications', {token: otherReader.token})).data.announcements.map(item => item.id), [firstAnnouncement.id]);
  assert.equal((await fixture.request(`/api/announcements/${secondAnnouncement.id}/read`, {method: 'POST', token: reader.token})).status, 404);
  const readDismissedFirst = await fixture.request(`/api/announcements/${firstAnnouncement.id}/read`, {method: 'POST', token: reader.token});
  assert.equal(readDismissedFirst.status, 200);
  assert.equal(readDismissedFirst.data.unreadCount, 0);
  assert.equal(readDismissedFirst.data.newCount, 0);
  assert.equal((await fixture.request('/api/announcements', {token: reader.token})).data.announcements[0].isRead, true);
  assert.deepEqual((await fixture.request('/api/announcements/notifications', {token: reader.token})).data.announcements, []);
  const afterWithdraw = await fixture.request('/api/admin/announcements', {token: admin.token});
  assert.equal(afterWithdraw.data.announcements.find(item => item.id === secondAnnouncement.id).status, 'withdrawn');
  assert.equal(afterWithdraw.data.announcements.find(item => item.id === firstAnnouncement.id).status, 'history');
  assert.equal((await fixture.request('/api/admin/announcement', {token: admin.token})).data.announcement, null);
  assert.equal((await fixture.request(`/api/admin/announcements/${secondAnnouncement.id}`, {method: 'PUT', token: admin.token, body: {title: '再改', body: '正文'}})).status, 409);

  const editedHistory = await fixture.request(`/api/admin/announcements/${firstAnnouncement.id}`, {
    method: 'PUT',
    token: admin.token,
    body: {title: '历史公告已修改', body: '历史公告修改正文'}
  });
  assert.equal(editedHistory.status, 200);
  assert.equal(editedHistory.data.announcement.title, '历史公告已修改');
  assert.equal(editedHistory.data.announcement.isCurrent, false);
  assert.equal(editedHistory.data.announcement.status, 'history');
  assert.equal((await fixture.request('/api/admin/announcement', {token: admin.token})).data.announcement, null);
  const historyWorkbench = await fixture.request('/api/announcements', {token: reader.token});
  assert.equal(historyWorkbench.data.announcements.length, 1);
  assert.equal(historyWorkbench.data.announcements[0].title, '历史公告已修改');
  assert.equal(historyWorkbench.data.announcements[0].isRead, true);
  const withdrawHistory = await fixture.request(`/api/admin/announcements/${firstAnnouncement.id}/withdraw`, {method: 'POST', token: admin.token});
  assert.equal(withdrawHistory.status, 200);
  assert.equal(withdrawHistory.data.announcement.status, 'withdrawn');
  assert.deepEqual((await fixture.request('/api/announcements', {token: reader.token})).data.announcements, []);
  assert.equal((await fixture.request('/api/announcement', {token: otherReader.token})).data.announcement, null);
});

test('personal announcement notification switches clear message batches without changing workbench records', async () => {
  assert.equal((await fixture.request('/api/announcements/settings')).status, 401);
  assert.equal((await fixture.request('/api/announcements/settings', {method: 'POST', token: reader.token, body: {messageNotificationsEnabled: 'false'}})).status, 400);
  const initialSettings = await fixture.request('/api/announcements/settings', {token: reader.token});
  assert.equal(initialSettings.status, 200);
  assert.equal(initialSettings.data.messageNotificationsEnabled, true);

  const published = await fixture.request('/api/admin/announcements', {
    method: 'POST',
    token: admin.token,
    body: {title: '通知开关第一条', body: '第一条正文'}
  });
  assert.equal(published.status, 200);
  const firstNew = published.data.announcement;
  assert.equal((await fixture.request('/api/announcement', {token: reader.token})).data.announcement.id, firstNew.id);

  const unchanged = await fixture.request('/api/announcements/settings', {method: 'POST', token: reader.token, body: {messageNotificationsEnabled: true}});
  assert.equal(unchanged.status, 200);
  assert.equal(unchanged.data.messageNotificationsEnabled, true);
  assert.equal((await fixture.request('/api/announcement', {token: reader.token})).data.announcement.id, firstNew.id);

  const disabled = await fixture.request('/api/announcements/settings', {method: 'POST', token: reader.token, body: {messageNotificationsEnabled: false}});
  assert.equal(disabled.status, 200);
  assert.equal(disabled.data.messageNotificationsEnabled, false);
  assert.equal((await fixture.request('/api/announcement', {token: reader.token})).data.announcement, null);
  assert.equal((await fixture.request('/api/announcement', {token: reader.token})).data.newCount, 0);
  assert.deepEqual((await fixture.request('/api/announcements/notifications', {token: reader.token})).data.announcements, []);
  let workbench = await fixture.request('/api/announcements', {token: reader.token});
  assert.deepEqual(workbench.data.announcements.map(item => item.id), [firstNew.id]);
  assert.equal(workbench.data.unreadCount, 1);
  assert.equal((await fixture.request('/api/announcement', {token: otherReader.token})).data.announcement.id, firstNew.id);

  const second = await fixture.request('/api/admin/announcements', {
    method: 'POST',
    token: admin.token,
    body: {title: '通知开关关闭期间第二条', body: '第二条正文'}
  });
  assert.equal(second.status, 200);
  assert.equal((await fixture.request('/api/announcement', {token: reader.token})).data.announcement, null);
  assert.deepEqual((await fixture.request('/api/announcements/notifications', {token: reader.token})).data.announcements, []);
  workbench = await fixture.request('/api/announcements', {token: reader.token});
  assert.deepEqual(workbench.data.announcements.map(item => item.id), [second.data.announcement.id, firstNew.id]);
  assert.equal(workbench.data.unreadCount, 2);
  assert.equal((await fixture.request('/api/announcement', {token: otherReader.token})).data.newCount, 2);

  const enabled = await fixture.request('/api/announcements/settings', {method: 'POST', token: reader.token, body: {messageNotificationsEnabled: true}});
  assert.equal(enabled.status, 200);
  assert.equal(enabled.data.messageNotificationsEnabled, true);
  assert.equal((await fixture.request('/api/announcement', {token: reader.token})).data.announcement, null);
  assert.deepEqual((await fixture.request('/api/announcements/notifications', {token: reader.token})).data.announcements, []);
  workbench = await fixture.request('/api/announcements', {token: reader.token});
  assert.equal(workbench.data.announcements.length, 2);
  assert.equal(workbench.data.unreadCount, 2);
  await tick(10);

  const third = await fixture.request('/api/admin/announcements', {
    method: 'POST',
    token: admin.token,
    body: {title: '通知开关重新开启后的第三条', body: '第三条正文'}
  });
  assert.equal(third.status, 200);
  const thirdEntry = await fixture.request('/api/announcement', {token: reader.token});
  assert.equal(thirdEntry.data.announcement.id, third.data.announcement.id);
  assert.equal(thirdEntry.data.newCount, 1);
  const thirdNotifications = await fixture.request('/api/announcements/notifications', {token: reader.token});
  assert.deepEqual(thirdNotifications.data.announcements.map(item => item.id), [third.data.announcement.id]);
  assert.equal(thirdNotifications.data.newCount, 1);
  workbench = await fixture.request('/api/announcements', {token: reader.token});
  assert.equal(workbench.data.announcements.length, 3);
  assert.equal(workbench.data.unreadCount, 3);
});
