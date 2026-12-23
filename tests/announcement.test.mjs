import test, {before, after} from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {spawn, spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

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
let user;

before(async () => {
  await fixture.start();
  admin = await fixture.register('ann_admin');
  user = await fixture.register('ann_user');
  fixture.promote(admin.user.username);
});

after(async () => {
  await fixture.stop();
  rmSync(temporary, {recursive: true, force: true});
});

test('enterprise announcement is read-only for employees and one current notice for administrators', async () => {
  assert.equal((await fixture.request('/api/announcement')).status, 401);

  const emptyForUser = await fixture.request('/api/announcement', {token: user.token});
  assert.equal(emptyForUser.status, 200);
  assert.equal(emptyForUser.data.announcement, null);

  assert.equal((await fixture.request('/api/admin/announcement', {token: user.token})).status, 403);
  assert.equal((await fixture.request('/api/admin/announcement', {method: 'POST', token: user.token, body: {title: '测试', body: '正文'}})).status, 403);
  assert.equal((await fixture.request('/api/admin/announcement', {method: 'DELETE', token: user.token})).status, 403);
  assert.equal((await fixture.request('/api/announcement')).status, 401);

  const emptyForAdmin = await fixture.request('/api/admin/announcement', {token: admin.token});
  assert.equal(emptyForAdmin.status, 200);
  assert.equal(emptyForAdmin.data.announcement, null);

  assert.equal((await fixture.request('/api/admin/announcement', {method: 'POST', token: admin.token, body: {title: '', body: '正文'}})).status, 400);
  assert.equal((await fixture.request('/api/admin/announcement', {method: 'POST', token: admin.token, body: {title: '标题', body: ''}})).status, 400);
  assert.equal((await fixture.request('/api/admin/announcement', {method: 'POST', token: admin.token, body: {title: '标'.repeat(81), body: '正文'}})).status, 400);
  assert.equal((await fixture.request('/api/admin/announcement', {method: 'POST', token: admin.token, body: {title: '标题', body: '文'.repeat(4001)}})).status, 400);
  assert.equal((await fixture.request('/api/admin/announcement', {method: 'PUT', token: admin.token, body: {title: '标题', body: '正文'}})).status, 405);

  const first = await fixture.request('/api/admin/announcement', {
    method: 'POST',
    token: admin.token,
    body: {title: '  第一次公告  ', body: '第一版正文\n第二行'}
  });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.announcement.title, '第一次公告');
  assert.equal(first.data.announcement.body, '第一版正文\n第二行');
  assert.equal(first.data.announcement.publisher.id, admin.user.id);
  assert.equal(first.data.announcement.publisher.displayName, admin.user.displayName);
  assert.ok(first.data.announcement.publishedAt);
  assert.equal(JSON.stringify(first.data).includes(password), false);

  const visible = await fixture.request('/api/announcement', {token: user.token});
  assert.equal(visible.status, 200);
  assert.equal(visible.data.announcement.title, '第一次公告');
  assert.equal(visible.data.announcement.body, '第一版正文\n第二行');

  const second = await fixture.request('/api/admin/announcement', {
    method: 'POST',
    token: admin.token,
    body: {title: '第二次公告', body: '第二版正文'}
  });
  assert.equal(second.status, 200);
  const replaced = await fixture.request('/api/announcement', {token: user.token});
  assert.equal(replaced.data.announcement.title, '第二次公告');
  assert.equal(replaced.data.announcement.body, '第二版正文');

  const withdrawn = await fixture.request('/api/admin/announcement', {method: 'DELETE', token: admin.token});
  assert.equal(withdrawn.status, 200);
  assert.equal(withdrawn.data.ok, true);
  assert.equal((await fixture.request('/api/announcement', {token: user.token})).data.announcement, null);
  assert.equal((await fixture.request('/api/admin/announcement', {token: admin.token})).data.announcement, null);
  assert.equal((await fixture.request('/api/admin/announcement', {method: 'DELETE', token: admin.token})).status, 200);
});
