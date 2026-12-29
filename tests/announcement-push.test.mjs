import test, {before, after} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import {spawn, spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {ANNOUNCEMENT_PUSH_ACTION} from '../server/push.mjs';

const folder = mkdtempSync(join(tmpdir(), 'xiaozi-announcement-push-test-'));
const database = join(folder, 'announcement.sqlite');
const password = 'AnnouncementPush!2026';
const tick = ms => new Promise(resolveTick => setTimeout(resolveTick, ms));
async function waitFor(predicate, {timeout = 6000} = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) return value;
    await tick(25);
  }
  throw Error('condition not met');
}
let child;
let base;
let huaweiServer;
let huaweiBase;
const pushRequests = [];
let admin;
let recipientA;
let recipientB;
let disabledUser;

function openSocket(user) {
  const socket = new WebSocket(base.replace(/^http/, 'ws') + '/ws', ['ichat.v1', user.token]);
  const events = [];
  socket.addEventListener('message', event => {
    try { events.push(JSON.parse(event.data)); } catch {}
  });
  return new Promise((resolve, reject) => {
    socket.addEventListener('open', () => resolve({socket, events}), {once: true});
    socket.addEventListener('error', () => reject(Error('WebSocket connection failed')), {once: true});
  });
}

async function startHuaweiMock() {
  huaweiServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (String(req.url).startsWith('/oauth')) {
        res.end(JSON.stringify({access_token: 'announcement-push-token', expires_in: 3600}));
        return;
      }
      let payload = null;
      try { payload = JSON.parse(body); } catch {}
      pushRequests.push({url: req.url, payload});
      res.end(JSON.stringify({code: '80000000', requestId: 'announcement-mock'}));
    });
  });
  await new Promise((resolveListen, reject) => {
    huaweiServer.once('error', reject);
    huaweiServer.listen(0, '127.0.0.1', resolveListen);
  });
  huaweiBase = `http://127.0.0.1:${huaweiServer.address().port}`;
}

async function startServer() {
  const port = await new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const selected = server.address().port;
      server.close(() => resolvePort(selected));
    });
  });
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [resolve('server/index.mjs')], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DB_PATH: database,
      MEDIA_DIR: join(folder, 'uploads'),
      ICHAT_DEMO: '0',
      ICHAT_HUAWEI_APP_ID: 'announcement-test-app',
      ICHAT_HUAWEI_APP_SECRET: 'announcement-test-secret',
      ICHAT_HUAWEI_OAUTH_URL: huaweiBase + '/oauth',
      ICHAT_HUAWEI_PUSH_BASE: huaweiBase,
      XIAOZI_ALLOW_HTTP_LOOPBACK: '1'
    },
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'ignore']
  });
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw Error('Server exited during startup');
    try {
      if ((await fetch(base + '/api/health')).ok) return;
    } catch {}
    await tick(50);
  }
  throw Error('Startup timeout');
}

async function stopAll() {
  if (child && child.exitCode === null) {
    await new Promise(resolveStop => {
      const timer = setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL');
        resolveStop();
      }, 3000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolveStop();
      });
      child.kill();
    });
  }
  if (huaweiServer) await new Promise(resolveClose => huaweiServer.close(() => resolveClose()));
}

async function request(route, {method = 'GET', token, body} = {}) {
  const response = await fetch(base + route, {
    method,
    headers: {
      ...(token ? {Authorization: 'Bearer ' + token} : {}),
      ...(body === undefined ? {} : {'Content-Type': 'application/json'})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return {status: response.status, data: await response.json()};
}

async function register(prefix) {
  const username = prefix + '_' + Math.random().toString(36).slice(2, 10);
  const result = await request('/api/register', {
    method: 'POST',
    body: {username, displayName: username, password}
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

function promote(username) {
  const result = spawnSync(process.execPath, [resolve('scripts/make-admin.mjs'), username], {
    cwd: resolve('.'),
    env: {...process.env, DB_PATH: database},
    windowsHide: true,
    stdio: 'ignore'
  });
  assert.equal(result.status, 0, 'make-admin script failed');
}

function dbRows(sql, ...params) {
  const db = new DatabaseSync(database, {readOnly: true});
  try { return db.prepare(sql).all(...params); }
  finally { db.close(); }
}

before(async () => {
  await startHuaweiMock();
  await startServer();
  admin = await register('ap_admin');
  recipientA = await register('ap_a');
  recipientB = await register('ap_b');
  disabledUser = await register('ap_dis');
  promote(admin.user.username);
  for (const [user, token] of [
    [admin, 'announcement-admin-token-0001'],
    [recipientA, 'announcement-recipient-a-token-0001'],
    [recipientB, 'announcement-recipient-b-token-0001'],
    [disabledUser, 'announcement-disabled-token-0001']
  ]) {
    const registered = await request('/api/push/register', {
      method: 'POST',
      token: user.token,
      body: {brand: 'huawei', token, deviceName: 'Announcement push test', ...(user === recipientA ? {chatPromptSound: true} : {})}
    });
    assert.equal(registered.status, 200, JSON.stringify(registered.data));
  }
  assert.equal((await request('/api/admin/users/' + disabledUser.user.id + '/disable', {method: 'POST', token: admin.token, body: {}})).status, 200);
  assert.equal((await request('/api/announcements/settings', {method: 'POST', token: recipientB.token, body: {pushNotificationsEnabled: false}})).status, 200);
});

after(async () => {
  await stopAll();
  rmSync(folder, {recursive: true, force: true});
});

test('publishing an announcement pushes to active recipients, respects personal do-not-disturb, and editing does not push', async () => {
  const first = await request('/api/admin/announcements', {
    method: 'POST',
    token: admin.token,
    body: {title: '元旦放假通知', body: '公司将于元旦放假一天，请大家提前安排工作。'}
  });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  const announcement = first.data.announcement;
  await waitFor(() => pushRequests.length >= 1);
  await tick(100);
  assert.equal(pushRequests.length, 1, JSON.stringify(pushRequests));
  const firstNotifyId = Number(pushRequests[0].payload.message.android.notification.notify_id);
  const tokens = pushRequests.map(item => item.payload.message.token[0]).sort();
  assert.deepEqual(tokens, ['announcement-recipient-a-token-0001']);
  for (const item of pushRequests) {
    const android = item.payload.message.android;
    assert.equal(android.category, 'IM');
    assert.equal(android.notification.title, '企业公告');
    assert.match(android.notification.body, /元旦放假通知/);
    assert.match(android.notification.body, /公司将于元旦放假一天/);
    assert.deepEqual(android.notification.click_action, {type: 1, action: ANNOUNCEMENT_PUSH_ACTION});
    assert.ok(Number.isInteger(android.notification.notify_id));
    assert.equal(android.notification.sound, '/raw/ichat_prompt');
    assert.equal(android.notification.default_sound, false);
    const data = JSON.parse(android.data);
    assert.equal(data.type, 'announcement');
    assert.equal(data.announcementId, announcement.id);
  }
  const delivered = dbRows("SELECT user_id,status FROM push_deliveries WHERE status='sent'").map(row => row.user_id).sort();
  assert.deepEqual(delivered, [recipientA.user.id]);
  assert.equal((await request('/api/announcements/settings', {token: recipientB.token})).data.pushNotificationsEnabled, false);
  const mutedMessageEntry = await request('/api/announcement', {token: recipientB.token});
  assert.equal(mutedMessageEntry.data.announcement.id, announcement.id);
  assert.equal(mutedMessageEntry.data.newCount, 1);
  const mutedNotifications = await request('/api/announcements/notifications', {token: recipientB.token});
  assert.deepEqual(mutedNotifications.data.announcements.map(item => item.id), [announcement.id]);
  const mutedWorkbench = await request('/api/announcements', {token: recipientB.token});
  assert.equal(mutedWorkbench.data.unreadCount, 1);
  assert.match(mutedWorkbench.data.announcements[0].title, /元旦放假通知/);

  pushRequests.length = 0;
  const edited = await request(`/api/admin/announcements/${announcement.id}`, {
    method: 'PUT',
    token: admin.token,
    body: {title: '元旦放假通知（已修改）', body: '修改后的正文'}
  });
  assert.equal(edited.status, 200);
  await tick(250);
  assert.equal(pushRequests.length, 0);

  const enabled = await request('/api/announcements/settings', {
    method: 'POST',
    token: recipientB.token,
    body: {pushNotificationsEnabled: true}
  });
  assert.equal(enabled.status, 200);
  assert.equal(enabled.data.pushNotificationsEnabled, true);

  const second = await request('/api/admin/announcements', {
    method: 'POST',
    token: admin.token,
    body: {title: '第二条企业公告', body: '第二条公告正文'}
  });
  assert.equal(second.status, 200);
  await waitFor(() => pushRequests.length >= 2);
  await tick(100);
  assert.equal(pushRequests.length, 2, JSON.stringify(pushRequests));
  const secondTokens = pushRequests.map(item => item.payload.message.token[0]).sort();
  assert.deepEqual(secondTokens, ['announcement-recipient-a-token-0001', 'announcement-recipient-b-token-0001']);
  const recipientAPayload = pushRequests.find(item => item.payload.message.token[0] === 'announcement-recipient-a-token-0001');
  const recipientBPayload = pushRequests.find(item => item.payload.message.token[0] === 'announcement-recipient-b-token-0001');
  assert.equal(recipientAPayload.payload.message.android.notification.sound, '/raw/ichat_prompt');
  assert.equal(recipientAPayload.payload.message.android.notification.default_sound, false);
  assert.equal(recipientBPayload.payload.message.android.notification.sound, undefined);
  assert.equal(recipientBPayload.payload.message.android.notification.default_sound, undefined);
  const ids = pushRequests.map(item => Number(item.payload.message.android.notification.notify_id));
  assert.equal(new Set(ids).size, 1);
  assert.notEqual(ids[0], firstNotifyId);
});

test('announcement do-not-disturb leaves regular chat push enabled', async () => {
  const muted = await request('/api/announcements/settings', {
    method: 'POST',
    token: recipientB.token,
    body: {pushNotificationsEnabled: false}
  });
  assert.equal(muted.status, 200);
  assert.equal(muted.data.pushNotificationsEnabled, false);

  const friendRequest = await request('/api/friend-requests', {
    method: 'POST',
    token: recipientA.token,
    body: {identifier: recipientB.user.username}
  });
  assert.equal(friendRequest.status, 201, JSON.stringify(friendRequest.data));
  const accepted = await request('/api/friend-requests/' + friendRequest.data.request.id + '/respond', {
    method: 'POST',
    token: recipientB.token,
    body: {action: 'accept'}
  });
  assert.equal(accepted.status, 200);
  const created = await request('/api/conversations', {
    method: 'POST',
    token: recipientA.token,
    body: {userId: recipientB.user.id}
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const conversationId = created.data.conversation.id;

  pushRequests.length = 0;
  const sent = await request('/api/conversations/' + conversationId + '/messages', {
    method: 'POST',
    token: recipientA.token,
    body: {body: '公告免打扰不应影响普通聊天推送', clientId: 'announcement-dnd-chat-0001'}
  });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  await waitFor(() => pushRequests.length >= 1);
  await tick(100);
  assert.equal(pushRequests.length, 1, JSON.stringify(pushRequests));
  assert.equal(pushRequests[0].payload.message.token[0], 'announcement-recipient-b-token-0001');
  const data = JSON.parse(pushRequests[0].payload.message.android.data);
  assert.equal(data.type, 'message');
  assert.equal(data.conversationId, conversationId);
  assert.equal((await request('/api/announcements/settings', {token: recipientB.token})).data.pushNotificationsEnabled, false);
});

test('online recipients receive the app announcement event while offline recipients still use Huawei push', async () => {
  await request('/api/announcements/settings', {
    method: 'POST',
    token: recipientB.token,
    body: {pushNotificationsEnabled: true}
  });
  const {socket, events} = await openSocket(recipientA);
  try {
    await tick(150);
    const before = pushRequests.length;
    const published = await request('/api/admin/announcements', {
      method: 'POST',
      token: admin.token,
      body: {title: '在线公告', body: '在线用户应收到应用内提醒'}
    });
    assert.equal(published.status, 200, JSON.stringify(published.data));
    await waitFor(() => events.some(event => event.type === 'announcement-published' && event.announcement?.id === published.data.announcement.id));
    await waitFor(() => pushRequests.length >= before + 1);
    await tick(100);
    const event = events.find(item => item.type === 'announcement-published' && item.announcement?.id === published.data.announcement.id);
    assert.equal(event.announcement.title, '在线公告');
    const tokens = pushRequests.slice(before).map(item => item.payload.message.token[0]).sort();
    assert.deepEqual(tokens, ['announcement-recipient-b-token-0001']);
  } finally {
    socket.close();
  }
});
