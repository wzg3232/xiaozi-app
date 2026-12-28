import test from 'node:test';
import assert from 'node:assert/strict';
import {createPush} from '../server/push.mjs';

test('chat push uses the prompt sound only for capable tokens', async () => {
  const envKeys = ['ICHAT_HUAWEI_APP_ID', 'ICHAT_HUAWEI_APP_SECRET', 'ICHAT_HUAWEI_OAUTH_URL', 'ICHAT_HUAWEI_PUSH_BASE'];
  const previous = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  process.env.ICHAT_HUAWEI_APP_ID = 'prompt-test-app';
  process.env.ICHAT_HUAWEI_APP_SECRET = 'prompt-test-secret';
  process.env.ICHAT_HUAWEI_OAUTH_URL = 'https://push-test.invalid/oauth';
  process.env.ICHAT_HUAWEI_PUSH_BASE = 'https://push-test.invalid';
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options = {}) => {
    const text = String(url);
    requests.push({url: text, body: options.body});
    if (text.includes('/oauth')) return new Response(JSON.stringify({access_token: 'prompt-test-token', expires_in: 3600}), {status: 200});
    return new Response(JSON.stringify({code: '80000000', msg: 'Success'}), {status: 200});
  };
  try {
    const db = {
      prepare(sql) {
        if (sql.startsWith('SELECT token,chat_prompt_sound')) {
          return {all: () => [{token: 'legacy-token', chat_prompt_sound: 0}, {token: 'prompt-token', chat_prompt_sound: 1}]};
        }
        if (sql.startsWith('INSERT INTO push_deliveries')) return {run: () => {}};
        throw new Error('Unexpected SQL: ' + sql);
      },
    };
    const push = createPush({
      db,
      transaction: fn => fn(),
      body: async () => ({}),
      json: () => {},
      requireSession: () => ({}),
      rateLimit: () => {},
      fail: (status, message) => Object.assign(new Error(message), {status}),
      string: value => String(value ?? ''),
      nowISO: () => '2026-01-01T00:00:00.000Z',
      membership: () => ({muted: false, history_from_seq: 0}),
      conversationMembers: () => ['recipient'],
      conversationView: () => ({title: 'Friend'}),
      isOnline: () => false,
    });
    await push.notifyMessage({
      id: 'message-1',
      conversation_id: 'conversation-1',
      sender_id: 'sender',
      seq: 17,
      kind: 'text',
      body: 'hello',
    });
    const sent = requests.filter(entry => entry.url.includes('/messages:send')).map(entry => JSON.parse(entry.body));
    assert.equal(sent.length, 2);
    const legacy = sent.find(payload => payload.message.token[0] === 'legacy-token');
    const prompt = sent.find(payload => payload.message.token[0] === 'prompt-token');
    assert.ok(legacy && prompt);
    assert.equal('channel_id' in prompt.message.android.notification, false);
    assert.equal(prompt.message.android.notification.sound, '/raw/ichat_prompt');
    assert.equal(prompt.message.android.notification.default_sound, false);
    assert.equal('channel_id' in legacy.message.android.notification, false);
    assert.equal('sound' in legacy.message.android.notification, false);
    assert.equal('default_sound' in legacy.message.android.notification, false);
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of envKeys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});
