// 账号与会话 · 对抗性测试（专挑边界与不该发生的事）
//
// 和 account.functional.mjs 的区别：
//   那份验证「正常和异常输入都按约定返回」；
//   这份不预设答案，只问「有没有违反不变量」，发现的问题标 BUG。
//
// 跑法：
//   cd server/api
//   node test/adversarial.mjs
//   node test/adversarial.mjs --md test/adversarial.report.md
//
// 环境：内存模式。标了「PG」的结论来自 schema/存储实现推导，这里跑不到数据库。

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import net from 'node:net';
import fs from 'node:fs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
let PORT = 0;
let base = '';

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

const rows = [];
let bugCount = 0;

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

async function runProbe(id, title, fn) {
  try {
    const r = await fn();
    rows.push({ id, title, verdict: r.verdict, detail: r.detail });
    if (r.verdict === 'BUG') bugCount += 1;
  } catch (e) {
    rows.push({ id, title, verdict: 'ERROR', detail: e.message });
  }
}

async function req(method, p, body, opt = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (opt.tok) headers.authorization = `Bearer ${opt.tok}`;
  const r = await fetch((opt.origin || base) + p, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await r.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: r.status, data, text, headers: r.headers };
}

async function startServer(port, env = {}) {
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), DATABASE_URL: '', ...env },
    stdio: 'ignore',
  });
  for (let i = 0; i < 60; i += 1) {
    try {
      await fetch(`http://127.0.0.1:${port}/v1/room/state`);
      return child;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  child.kill();
  throw new Error('服务没起来');
}

let phoneSeq = 0;
const newPhone = () => `1393${String(1000000 + (phoneSeq += 1)).slice(-7)}`;

async function newUser(code, extra = {}) {
  const phone = newPhone();
  const password = `pw-${phone}`;
  const r = await req('POST', '/v1/auth/register', { phone, password, ...(code ? { code } : {}), ...extra });
  return { phone, password, token: r.data.token, room: r.data.room, status: r.status };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** 打开一条 SSE，返回 { events, close } */
async function openStream(token) {
  const ac = new AbortController();
  const res = await fetch(`${base}/v1/stream?token=${encodeURIComponent(token)}`, { signal: ac.signal });
  if (res.status !== 200) return { status: res.status, events: [], close: () => ac.abort() };
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const events = [];
  let buf = '';
  let stopped = false;
  (async () => {
    try {
      while (!stopped) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() || '';
        for (const part of parts) {
          const line = part.split('\n').find((l) => l.startsWith('data: '));
          if (!line) continue;
          try {
            events.push(JSON.parse(line.slice(6)));
          } catch {
            /* 忽略坏帧 */
          }
        }
      }
    } catch {
      /* abort */
    }
  })();
  return {
    status: 200,
    events,
    close: () => {
      stopped = true;
      ac.abort();
    },
  };
}

async function waitFor(pred, ms = 2000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const hit = pred();
    if (hit) return hit;
    await wait(50);
  }
  return null;
}

// ---------------------------------------------------------------------------
// 探针
// ---------------------------------------------------------------------------

async function main() {
  PORT = await freePort();
  base = `http://127.0.0.1:${PORT}`;
  const server = await startServer(PORT);
  const startedAt = new Date();

  try {
    // P-01 非字符串密码：应该 4xx，不该 500
    await runProbe('P-01', '登录密码传数字 / null / 对象，会不会打崩', async () => {
      const u = await newUser();
      const got = [];
      for (const pw of [12345678, null, {}, [], true]) {
        const r = await req('POST', '/v1/auth/login', { phone: u.phone, password: pw });
        got.push(`${JSON.stringify(pw)}→${r.status}/${r.data?.error?.code || '-'}`);
      }
      const bad = got.filter((s) => s.includes('→500'));
      return {
        verdict: bad.length ? 'BUG' : 'OK',
        detail: bad.length ? `服务器 500：${bad.join('，')}` : got.join('，'),
      };
    });

    // P-02 状态接口把成员对象整个吐出来：会不会带出密码哈希 / 手机号
    await runProbe('P-02', 'room/state 的 members 是否泄露 passwordHash / phone', async () => {
      const a = await newUser();
      await newUser(a.room.joinCode); // 第二个人进同一间房
      const st = await req('GET', '/v1/room/state', undefined, { tok: a.token });
      const leaked = (st.data.members || []).filter((m) => m.passwordHash !== undefined || m.phone !== undefined);
      return {
        verdict: leaked.length ? 'BUG' : 'OK',
        detail: leaked.length
          ? `members 里有 ${leaked.length} 个对象带 passwordHash/phone：${Object.keys(leaked[0]).join(',')}`
          : `members 只含 ${Object.keys((st.data.members || [])[0] || {}).join(',')}`,
      };
    });

    // P-03 并发注册同一个手机号
    await runProbe('P-03', '10 个并发注册抢同一个手机号', async () => {
      const phone = newPhone();
      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          req('POST', '/v1/auth/register', { phone, password: 'pw-burst-1' })),
      );
      const created = results.filter((r) => r.status === 201).length;
      return {
        verdict: created === 1 ? 'OK' : 'BUG',
        detail: `201×${created}，其他：${[...new Set(results.filter((r) => r.status !== 201).map((r) => r.status))].join('/')}`,
      };
    });

    // P-04 并发登录：单设备下应该只剩一个有效 token
    await runProbe('P-04', '10 个并发登录，最后有几个 token 还活着', async () => {
      const u = await newUser();
      const logins = await Promise.all(
        Array.from({ length: 10 }, () =>
          req('POST', '/v1/auth/login', { phone: u.phone, password: u.password })),
      );
      const tokens = logins.filter((r) => r.status === 200).map((r) => r.data.token);
      let alive = 0;
      for (const t of tokens) {
        const st = await req('GET', '/v1/room/state', undefined, { tok: t });
        if (st.status === 200) alive += 1;
      }
      return {
        verdict: alive === 1 ? 'OK' : 'BUG',
        detail: `登录成功 ${tokens.length} 个，仍有效 ${alive} 个`,
      };
    });

    // P-05 并发关门：一个人同时只该有一道关着的门
    await runProbe('P-05', '5 个并发关门，状态里有几道门', async () => {
      const u = await newUser();
      await Promise.all(
        Array.from({ length: 5 }, () =>
          req('POST', '/v1/door/close', { line: '同时关' }, { tok: u.token })),
      );
      const st = await req('GET', '/v1/room/state', undefined, { tok: u.token });
      const mine = (st.data.doors || []).filter((d) => d.by === st.data.me.id);
      return {
        verdict: mine.length === 1 ? 'OK' : 'BUG',
        detail: `属于我的门 ${mine.length} 道${mine.length > 1 ? '（唯一索引在 PG 会拦成 500）' : ''}`,
      };
    });

    // P-06 并发发消息：seq 不能重复
    await runProbe('P-06', '20 条并发消息，seq 是否唯一且递增', async () => {
      const u = await newUser();
      const sends = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          req('POST', '/v1/messages', { text: `并发 ${i}`, clientId: `c-${i}` }, { tok: u.token })),
      );
      const ok = sends.filter((r) => r.status === 201).map((r) => r.data.message.seq);
      const uniq = new Set(ok);
      const sorted = [...uniq].sort((a, b) => a - b);
      return {
        verdict: ok.length === 20 && uniq.size === 20 ? 'OK' : 'BUG',
        detail: `201×${ok.length}，唯一 seq ${uniq.size} 个，范围 ${sorted[0]}–${sorted[sorted.length - 1]}`,
      };
    });

    // P-07 默认名字是随机池里挑的，同一间房可能撞名
    await runProbe('P-07', '60 间房，看默认名会不会在房里撞车', async () => {
      const collisions = [];
      for (let i = 0; i < 60; i += 1) {
        const a = await newUser();
        const b = await newUser(a.room?.joinCode);
        if (b.status !== 201) continue;
        const st = await req('GET', '/v1/room/state', undefined, { tok: a.token });
        const names = (st.data.members || []).map((m) => m.username);
        if (names.length === 2 && names[0] === names[1]) collisions.push(names.join('/'));
      }
      return {
        verdict: collisions.length ? 'BUG' : 'OK',
        detail: collisions.length
          ? `${collisions.length}/60 间房出现同名：${collisions.slice(0, 3).join('，')}（PG 的 users_name 唯一索引会直接 500）`
          : '60 间房都没有同名',
      };
    });

    // P-08 feed 的 after 传脏值
    await runProbe('P-08', 'feed?after=abc / 1e400 会返回什么', async () => {
      const u = await newUser();
      const bad = await req('GET', '/v1/feed?after=abc', undefined, { tok: u.token });
      const inf = await req('GET', '/v1/feed?after=1e400', undefined, { tok: u.token });
      const nullMax = bad.text.includes('"maxSeq":null') || inf.text.includes('"maxSeq":null');
      return {
        verdict: nullMax ? 'BUG' : 'OK',
        detail: `after=abc→${bad.status} ${bad.text.slice(0, 60)}；after=1e400→${inf.status} ${inf.text.slice(0, 60)}`,
      };
    });

    // P-09 零宽字符算不算「没有内容」
    await runProbe('P-09', '零宽字符当消息 / 门牌 / 房间名', async () => {
      const u = await newUser();
      const zw = '\u200b\u200b\u200b';
      const msg = await req('POST', '/v1/messages', { text: zw, clientId: 'zw-1' }, { tok: u.token });
      const rename = await req('PATCH', '/v1/room', { name: '\u200b\u200b' }, { tok: u.token });
      const close = await req('POST', '/v1/door/close', { line: '\u200b' }, { tok: u.token });
      const accepted = [msg.status === 201, rename.status === 200, close.status === 201].filter(Boolean).length;
      return {
        verdict: accepted ? 'BUG' : 'OK',
        detail: `消息 ${msg.status}、改房名 ${rename.status}、关门那句 ${close.status}（零宽字符不算内容）`,
      };
    });

    // P-10 没有请求体上限
    await runProbe('P-10', '8MB 请求体：有没有 413 上限', async () => {
      const big = JSON.stringify({ phone: '', password: 'x'.repeat(8 * 1024 * 1024) });
      const t0 = Date.now();
      const r = await req('POST', '/v1/auth/login', big);
      const ms = Date.now() - t0;
      const mb = (Buffer.byteLength(big) / 1048576).toFixed(1);
      return {
        verdict: r.status === 413 ? 'OK' : 'BUG',
        detail: r.status === 413
          ? `${mb}MB 被 413 挡下（${ms}ms），上限 64KB`
          : `${mb}MB 被完整读入并解析，${ms}ms 后返回 ${r.status}（无 413、无大小上限）`,
      };
    });

    // P-11 撤回「门卡」会发生什么
    await runProbe('P-11', '开门卡能不能撤回', async () => {
      const u = await newUser();
      await req('POST', '/v1/door/close', { line: '今晚到这儿' }, { tok: u.token });
      const knock = await req('POST', '/v1/door/knock', { card: '昨晚睡太早' }, { tok: u.token });
      const cardId = knock.data.message.id;
      const recall = await req('POST', `/v1/messages/${cardId}/recall`, undefined, { tok: u.token });
      const feed = await req('GET', '/v1/feed?after=0', undefined, { tok: u.token });
      const card = feed.data.items.find((m) => m.id === cardId);
      const emptied = card && card.body === null;
      if (recall.status === 200) {
        return {
          verdict: 'BUG',
          detail: `撤回 ${recall.status}；卡正文${emptied ? '被清空' : '还在'}；门已开在空卡上。PG 的 card_has_body 会 500`,
        };
      }
      return {
        verdict: 'OK',
        detail: `撤回被拒 ${recall.status}/${recall.data?.error?.code}；卡正文${emptied ? '被清空' : '还在'}；门正常开着`,
      };
    });

    // P-12 引用一个不存在的消息
    await runProbe('P-12', 'quoteId 指向不存在的消息', async () => {
      const u = await newUser();
      const r = await req('POST', '/v1/messages', { text: '引用空气', clientId: 'q-1', quoteId: 999999 }, { tok: u.token });
      if (r.status === 201) {
        return { verdict: 'BUG', detail: '201 接受，quoteId=999999 原样入库；PG 的 quote_in_room 外键会拒绝（500）' };
      }
      return { verdict: 'OK', detail: `被拒 ${r.status}/${r.data?.error?.code}` };
    });

    // P-13 正文里的 NUL 字符
    await runProbe('P-13', '消息正文带 NUL（\\u0000）', async () => {
      const u = await newUser();
      const text = 'a\u0000b';
      const r = await req('POST', '/v1/messages', { text, clientId: 'nul-1' }, { tok: u.token });
      if (r.status === 201) {
        return { verdict: 'BUG', detail: '201 接受并返回；PG 的 UTF8 编码不接受 0x00，会 500' };
      }
      return { verdict: 'OK', detail: `被拒 ${r.status}/${r.data?.error?.code}` };
    });

    // P-14 不存在的日历日期
    await runProbe('P-14', '2026-02-31 / 2026-13-45 这种日期', async () => {
      const u = await newUser();
      const g1 = await req('GET', '/v1/days/2026-02-31', undefined, { tok: u.token });
      const k1 = await req('POST', '/v1/days/2026-02-31/keep', undefined, { tok: u.token });
      const g2 = await req('GET', '/v1/days/2026-13-45', undefined, { tok: u.token });
      const accepted = [g1.status, k1.status, g2.status].some((s) => s === 200);
      return {
        verdict: accepted ? 'BUG' : 'OK',
        detail: `GET 2026-02-31→${g1.status} ${JSON.stringify(g1.data)}；keep→${k1.status}/${k1.data?.error?.code}；GET 2026-13-45→${g2.status}`,
      };
    });

    // P-15 纯空格密码
    await runProbe('P-15', '密码用 8 个空格', async () => {
      const phone = newPhone();
      const r = await req('POST', '/v1/auth/register', { phone, password: '        ' });
      const login = await req('POST', '/v1/auth/login', { phone, password: '        ' });
      return {
        verdict: r.status === 422 ? 'OK' : 'BUG',
        detail: r.status === 422
          ? `注册被拒 ${r.status}/${r.data?.error?.code}（全空白不算密码）；用空格登录 ${login.status}`
          : `注册 ${r.status}，用 8 个空格登录 ${login.status}`,
      };
    });

    // P-16 退出登录之后，已经挂着的 SSE 还推不推
    await runProbe('P-16', '退出登录后，旧 SSE 连接是否还收推送', async () => {
      const a = await newUser();
      const b = await newUser(a.room.joinCode);
      const stream = await openStream(b.token);
      await waitFor(() => stream.events.find((e) => e.type === 'hello'));

      await req('POST', '/v1/auth/logout', undefined, { tok: b.token });
      await wait(200);
      await req('POST', '/v1/messages', { text: '你下线了还能收到吗', clientId: 'sse-x' }, { tok: a.token });
      const got = await waitFor(() => stream.events.find((e) => e.type === 'message'), 1500);
      stream.close();
      return {
        verdict: got ? 'BUG' : 'OK',
        detail: got ? '已退出登录，旧 SSE 仍然收到消息推送（服务端没有按会话关流）' : '退出后不再推送',
      };
    });

    // P-17 超长 clientId
    await runProbe('P-17', 'clientId 塞 100KB', async () => {
      const u = await newUser();
      const r = await req('POST', '/v1/messages', { text: '长 clientId', clientId: 'c'.repeat(100000) }, { tok: u.token });
      if (r.status === 201) {
        return {
          verdict: 'BUG',
          detail: '201，无长度上限；PG 的 messages_client 唯一索引最大约 2704 字节，这条在 PG 上会 500',
        };
      }
      return {
        verdict: 'OK',
        detail: r.status === 413
          ? '100KB clientId 先被 64KB 请求体上限挡下（413）；clientId 本身限 1–64 字符'
          : `被拒 ${r.status}/${r.data?.error?.code}（PG 的唯一索引单行上限约 2704 字节）`,
      };
    });

    // P-18 正文长度边界 2000 / 2001
    await runProbe('P-18', '正文 2000 / 2001 字边界', async () => {
      const u = await newUser();
      const ok = await req('POST', '/v1/messages', { text: 'a'.repeat(2000), clientId: 'b-1' }, { tok: u.token });
      const over = await req('POST', '/v1/messages', { text: 'a'.repeat(2001), clientId: 'b-2' }, { tok: u.token });
      return {
        verdict: ok.status === 201 && over.status === 422 ? 'OK' : 'BUG',
        detail: `2000→${ok.status}；2001→${over.status}/${over.data?.error?.code}`,
      };
    });

    // P-19 此刻 60 / 61 边界
    await runProbe('P-19', '此刻 60 / 61 字边界', async () => {
      const u = await newUser();
      await req('POST', '/v1/messages', { text: '让今天存在', clientId: 'd-1' }, { tok: u.token });
      const st = await req('GET', '/v1/room/state', undefined, { tok: u.token });
      const today = st.data.today;
      const ok = await req('PUT', `/v1/days/${today}/moment`, { text: 'a'.repeat(60) }, { tok: u.token });
      const over = await req('PUT', `/v1/days/${today}/moment`, { text: 'a'.repeat(61) }, { tok: u.token });
      return {
        verdict: ok.status === 200 && over.status === 422 ? 'OK' : 'BUG',
        detail: `60→${ok.status}；61→${over.status}/${over.data?.error?.code}`,
      };
    });

    // P-20 注销冷却期内账号还能不能正常收发
    await runProbe('P-20', '注销申请后（冷却期）还能不能发消息', async () => {
      const a = await newUser();
      const b = await newUser(a.room.joinCode);
      await req('POST', '/v1/auth/delete', { password: a.password }, { tok: a.token });
      const send = await req('POST', '/v1/messages', { text: '我还没走', clientId: 'cool-1' }, { tok: a.token });
      const st = await req('GET', '/v1/room/state', undefined, { tok: b.token });
      return {
        verdict: 'INFO',
        detail: `冷却期内发消息 ${send.status}，对方仍看到我（${st.data.members.length} 人在房）——行为符合「7 天内登录可撤销」，确认一下是不是要的`,
      };
    });

    // P-21 注销到期后，对方在成员列表里还看得到我吗（内存与 PG 不一样）
    await runProbe('P-21', '注销到期后，对方看到的房间人数', async () => {
      const p21 = await freePort();
      const origin = `http://127.0.0.1:${p21}`;
      const srv = await startServer(p21, { ACCOUNT_DELETE_SECONDS: '1' });
      try {
        const pa = newPhone();
        const pb = newPhone();
        const regA = await req('POST', '/v1/auth/register', { phone: pa, password: `pw-${pa}` }, { origin });
        const code = regA.data.room.joinCode;
        const regB = await req('POST', '/v1/auth/register', { phone: pb, password: `pw-${pb}`, code }, { origin });
        await req('POST', '/v1/auth/delete', { password: `pw-${pa}` }, { tok: regA.data.token, origin });
        await wait(1500);
        // 到期后登录会触发真正的删除
        await req('POST', '/v1/auth/login', { phone: pa, password: `pw-${pa}` }, { origin });

        const st = await req('GET', '/v1/room/state', undefined, { tok: regB.data.token, origin });
        const names = (st.data.members || []).map((m) => m.username);
        const stillListed = (st.data.members || []).some((m) => m.deletedAt);
        // 房间不该再进人：换码要被拦住，否则新人在 PG 上会撞 (room_id, slot)
        const recode = await req('POST', '/v1/room/recode', undefined, { tok: regB.data.token, origin });
        const ok = names.length === 1 && recode.status === 409;
        return {
          verdict: ok ? 'OK' : 'BUG',
          detail: `对方看到 ${names.length} 人（${names.join('、')}${stillListed ? '，带 deletedAt' : ''}）；换码 ${recode.status}/${recode.data?.error?.code}`,
        };
      } finally {
        srv.kill();
      }
    });
  } finally {
    server.kill();
  }

  // -------------------------------------------------------------------------
  // 输出
  // -------------------------------------------------------------------------

  const width = (s) => [...s].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);
  const pad = (s, w) => s + ' '.repeat(Math.max(0, w - width(s)));
  const titleW = Math.max(36, ...rows.map((r) => width(r.title))) + 2;
  const bugs = rows.filter((r) => r.verdict === 'BUG');
  const ok = rows.filter((r) => r.verdict === 'OK');
  const info = rows.filter((r) => r.verdict === 'INFO');

  console.log('');
  console.log(`账号与会话 · 对抗性测试    ${startedAt.toLocaleString('zh-CN')}`);
  console.log(`服务：${base}（内存模式）    ${rows.length} 个探针`);
  console.log('');
  console.log(`${pad('编号', 7)}${pad('探针', titleW)}${pad('结论', 7)}证据`);
  for (const r of rows) {
    console.log(`${pad(r.id, 7)}${pad(r.title, titleW)}${pad(r.verdict, 7)}${r.detail}`);
  }
  console.log('');
  console.log(`结论：${bugs.length} 个 BUG，${ok.length} 个符合预期，${info.length} 个待确认。`);

  const md = process.argv.indexOf('--md');
  if (md > -1 && process.argv[md + 1]) {
    const out = path.resolve(process.cwd(), process.argv[md + 1]);
    const lines = [];
    lines.push('# 账号与会话 · 对抗性测试报告');
    lines.push('');
    lines.push(`- 时间：${startedAt.toLocaleString('zh-CN')}`);
    lines.push(`- 环境：内存模式（无数据库），服务 ${base}`);
    lines.push('- 思路：不预设「标准答案」，只检查不变量；输入用非字符串 / 超长 / 零宽 / NUL / 非法日期，状态用并发与顺序错位');
    lines.push(`- 结果：**${bugs.length} 个 BUG / ${ok.length} 个符合预期 / ${info.length} 个待确认**`);
    lines.push('');
    lines.push('| 编号 | 探针 | 结论 | 证据 |');
    lines.push('|---|---|---|---|');
    for (const r of rows) {
      lines.push(`| ${r.id} | ${r.title} | ${r.verdict === 'BUG' ? '❌ BUG' : r.verdict === 'OK' ? '✅ OK' : 'ℹ️ INFO'} | ${r.detail.replace(/\|/g, '\\|')} |`);
    }
    lines.push('');
    lines.push('## 说明');
    lines.push('');
    lines.push('- 标「PG」的结论来自 `schema.sql` 与 `store-pg.js` 的推导（约束、唯一索引、编码），本轮没有连数据库，未在 PG 上实测。');
    lines.push('- 内存模式本身就是开发/测试用的实现，它与 PG 的差异本身就是风险：同一个请求在两种模式下行为不同。');
    fs.writeFileSync(out, `${lines.join('\n')}\n`, 'utf8');
    console.log(`\n报告已写入：${out}`);
  }

  process.exit(0);
}

main().catch((e) => {
  console.error('测试没跑起来：', e.message);
  process.exit(2);
});
