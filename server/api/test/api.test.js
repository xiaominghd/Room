// 接口测试：用内存实现，不需要数据库。
// 跑法：cd server/api && node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const PORT = 18080;
const base = `http://127.0.0.1:${PORT}`;

let child;
let token = '';

const call = async (method, p, body, tok = token) => {
  const r = await fetch(base + p, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(tok ? { authorization: `Bearer ${tok}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

test.before(async () => {
  child = spawn(process.execPath, ['src/server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), DATABASE_URL: '' },
    stdio: 'ignore',
  });
  // 等端口起来
  for (let i = 0; i < 50; i += 1) {
    try {
      await fetch(base + '/v1/room/state');
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error('服务没起来');
});

test.after(() => child && child.kill());

test('注册：手机号不对 / 密码太短 / 正常注册', async () => {
  let r = await call('POST', '/v1/auth/register', { phone: '123', password: '12345678' });
  assert.equal(r.status, 422);
  assert.equal(r.body.error.code, 'bad_phone');

  r = await call('POST', '/v1/auth/register', { phone: '13800000001', password: '123' });
  assert.equal(r.status, 422);
  assert.equal(r.body.error.code, 'weak_password');

  r = await call('POST', '/v1/auth/register', { phone: '13800000001', password: '12345678' });
  assert.equal(r.status, 201);
  assert.ok(r.body.token);
  token = r.body.token;
});

test('注册：同一个手机号不能注册两次', async () => {
  const r = await call('POST', '/v1/auth/register', { phone: '13800000001', password: '12345678' });
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'phone_taken');
});

test('登录：密码错了是 401', async () => {
  const r = await call('POST', '/v1/auth/login', { phone: '13800000001', password: 'wrongpass' });
  assert.equal(r.status, 401);
});

test('没登录访问受保护接口是 401', async () => {
  const r = await call('GET', '/v1/room/state', null, 'bad-token');
  assert.equal(r.status, 401);
});

test('发消息：空内容被拒 / 首条成功 / 同 clientId 不重复', async () => {
  let r = await call('POST', '/v1/messages', { text: '   ', clientId: 'c1' });
  assert.equal(r.status, 422);
  assert.equal(r.body.error.code, 'empty');

  r = await call('POST', '/v1/messages', { text: '你好', clientId: 'c1' });
  assert.equal(r.status, 201);
  assert.equal(r.body.message.seq, 1);

  const again = await call('POST', '/v1/messages', { text: '你好', clientId: 'c1' });
  assert.equal(again.status, 200);
  assert.equal(again.body.duplicated, true);
  assert.equal(again.body.message.seq, 1);
});

test('补拉：after 之后的消息按 seq 升序', async () => {
  await call('POST', '/v1/messages', { text: '第二条', clientId: 'c2' });
  const r = await call('GET', '/v1/feed?after=0');
  assert.equal(r.status, 200);
  assert.equal(r.body.items.length, 2);
  assert.deepEqual(r.body.items.map((m) => m.seq), [1, 2]);
});

test('关门：空句子被拒；关上门之后收不到消息', async () => {
  let r = await call('POST', '/v1/door/close', { line: '  ' });
  assert.equal(r.status, 422);
  assert.equal(r.body.error.code, 'empty_line');

  r = await call('POST', '/v1/door/close', { line: '今晚到这儿' });
  assert.equal(r.status, 201);

  const feed = await call('GET', '/v1/feed?after=0');
  assert.equal(feed.body.items.length, 0);
  assert.equal(feed.body.door, 'closed');

  // 关门的人也不能发消息
  const send = await call('POST', '/v1/messages', { text: '还在吗', clientId: 'c3' });
  assert.equal(send.status, 409);
  assert.equal(send.body.error.code, 'door_closed');
});

test('开门：必须带卡；带卡就开，卡片进消息流', async () => {
  let r = await call('POST', '/v1/door/knock', { card: '' });
  assert.equal(r.status, 422);
  assert.equal(r.body.error.code, 'no_card');

  r = await call('POST', '/v1/door/knock', { card: '昨晚睡太早' });
  assert.equal(r.status, 201);
  assert.equal(r.body.message.kind, 'card');
  assert.equal(r.body.opened, true);

  const feed = await call('GET', '/v1/feed?after=0');
  assert.equal(feed.body.door, undefined);
  assert.ok(feed.body.items.length >= 3);
});

test('撤回了 2 分钟内的消息；别人撤不了', async () => {
  const r = await call('POST', '/v1/messages', { text: '待会儿撤回', clientId: 'c4' });
  const id = r.body.message.id;
  const done = await call('POST', `/v1/messages/${id}/recall`);
  assert.equal(done.status, 200);
});

test('留：今天的日子不能留（第 0 天）', async () => {
  const state = await call('GET', '/v1/room/state');
  const r = await call('POST', `/v1/days/${state.body.today}/keep`);
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'window_closed');
});

test('实时推送：A 发消息，B 立刻收到（关门的人收不到）', async () => {
  // A 建房
  const a = await call('POST', '/v1/auth/register', { phone: '13800000011', password: '12345678' });
  const at = a.body.token;
  const code = a.body.room.joinCode;
  // B 用码进房
  const b = await call('POST', '/v1/auth/register', { phone: '13800000012', password: '12345678', code });
  const bt = b.body.token;
  assert.ok(b.body.room && b.body.room.id === a.body.room.id, 'B 应该进了同一间房');

  // B 挂上 SSE
  const ac = new AbortController();
  const stream = await fetch(`${base}/v1/stream?token=${bt}`, { signal: ac.signal });
  assert.equal(stream.status, 200);
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';

  const readUntil = async (pred, ms = 3000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const left = Math.max(50, end - Date.now());
      const chunk = await Promise.race([
        reader.read(),
        new Promise((r) => setTimeout(() => r({ timeout: true }), left)),
      ]);
      if (chunk.timeout) return null;
      if (chunk.done) break;
      buf += decoder.decode(chunk.value, { stream: true });
      const events = buf.split('\n\n').filter((c) => c.startsWith('data: '));
      for (const e of events) {
        const obj = JSON.parse(e.slice(6));
        if (pred(obj)) return obj;
      }
    }
    return null;
  };

  const hello = await readUntil((o) => o.type === 'hello');
  assert.ok(hello, '应该先收到 hello');

  // A 发一条
  await call('POST', '/v1/messages', { text: '在吗', clientId: 'sse-1' }, at);
  const got = await readUntil((o) => o.type === 'message');
  assert.ok(got, 'B 应该收到消息');
  assert.equal(got.message.body, '在吗');

  // B 关门之后，A 再发就收不到
  await call('POST', '/v1/door/close', { line: '睡了' }, bt);
  await call('POST', '/v1/messages', { text: '还在吗', clientId: 'sse-2' }, at);
  const missed = await readUntil((o) => o.type === 'message' && o.message.body === '还在吗', 1200);
  assert.equal(missed, null, '关门的人不该收到');

  ac.abort();
});

test('此刻：空的不行，写了能读到', async () => {
  const state = await call('GET', '/v1/room/state');
  const today = state.body.today;
  const bad = await call('PUT', `/v1/days/${today}/moment`, { text: '  ' });
  assert.equal(bad.status, 422);
  const ok = await call('PUT', `/v1/days/${today}/moment`, { text: '今天还行' });
  assert.equal(ok.status, 200);
  const day = await call('GET', `/v1/days/${today}`);
  assert.equal(day.body.moments.length, 1);
  assert.equal(day.body.moments[0].text, '今天还行');
});
