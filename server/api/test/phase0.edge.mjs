// 阶段 0 的极端案例：负向检查的边界、类型怪值、并发、以及两条基础设施
//
// 前提：server 用 Postgres 跑着（docker compose up -d），API 在 API_BASE；
//       另外会用 psql 直接造边界数据（119 秒前的消息、第 20/21 天的日子）。
//
// 跑法：
//   cd server/api
//   node test/phase0.edge.mjs
//
// 结论：PASS=符合预期，BUG=行为不对，INFO=已知但先记一笔。

import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';

const here = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(here, '..');
const repoRoot = path.resolve(apiRoot, '..', '..');
const base = process.env.API_BASE || 'http://127.0.0.1:8080';

const rows = [];
let failed = 0;

async function check(id, title, fn) {
  try {
    const detail = await fn();
    rows.push({ id, title, ok: true, detail });
  } catch (e) {
    failed += 1;
    rows.push({ id, title, ok: false, detail: e.message });
  }
}

class Bug extends Error {}
function expect(cond, expected, actual) {
  if (!cond) throw new Bug(`预期 ${expected}；实际 ${actual}`);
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
  return { status: r.status, data };
}

let seq = Date.now() % 100000000;
const newPhone = () => `1368${String((seq = (seq + 7919) % 10000000)).padStart(7, '0')}`;

async function newUser(code) {
  const phone = newPhone();
  const password = `pw-${phone}`;
  const r = await req('POST', '/v1/auth/register', { phone, password, ...(code ? { code } : {}) });
  return { phone, password, status: r.status, data: r.data, tok: r.data?.token };
}

function psql(sql) {
  return execFileSync(
    'docker',
    ['exec', 'room-db', 'psql', '-U', 'room', '-d', 'room', '-t', '-A', '-c', sql],
    { encoding: 'utf8' },
  ).trim();
}

const today = () => new Date().toISOString().slice(0, 10);
const minusDays = (n) => {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};
const dayStr = (v) => {
  if (typeof v === 'string') return v.slice(0, 10);
  const dt = new Date(v);
  const p = (n) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
};

async function main() {
  // 先确认 API 是 PG 模式
  const probe = await req('GET', '/v1/room/state');
  expect(probe.status === 401, 'API 可达（未登录 401）', `HTTP ${probe.status}`);

  // ---- E-01 关门那句：各种「看起来有、其实没有」的字符 ----
  await check('E-01', '关门那句：空白/零宽/全角空格都算空；24/25 字边界', async () => {
    const u = await newUser();
    const tok = u.data.token;
    const empties = ['   ', '\t\t', '\n\n', '\u3000\u3000', '\u200b\u200b', '\ufeff'];
    const got = [];
    for (const line of empties) {
      const r = await req('POST', '/v1/door/close', { line }, { tok });
      got.push(`${JSON.stringify(line)}→${r.status}/${r.data?.error?.code || '-'}`);
      expect(r.status === 422 && r.data?.error?.code === 'empty_line', '422 empty_line', `${JSON.stringify(line)} 得到 ${r.status}/${r.data?.error?.code}`);
    }
    const ok24 = await req('POST', '/v1/door/close', { line: 'a'.repeat(24) }, { tok });
    expect(ok24.status === 201, '24 字 201', `HTTP ${ok24.status}`);
    const over = await req('POST', '/v1/door/close', { line: 'a'.repeat(25) }, { tok });
    expect(over.status === 422 && over.data?.error?.code === 'line_too_long', '25 字 422 line_too_long', `HTTP ${over.status}/${over.data?.error?.code}`);
    return `${got.join('，')}；24→201，25→422`;
  });

  // ---- E-02 撤回窗口：119 秒 vs 121 秒 ----
  await check('E-02', '撤回窗口：119 秒能撤，121 秒不能', async () => {
    const u = await newUser();
    const tok = u.data.token;
    await req('POST', '/v1/messages', { text: '建今天', clientId: 'edge-day' }, { tok });
    const st = await req('GET', '/v1/room/state', undefined, { tok });
    const room = st.data.room.id;
    const uid = psql(`select id from users where phone='${u.phone}'`).split('\n')[0].trim();
    const dayId = psql(`select id from days where room_id='${room}' and day='${dayStr(st.data.today)}'`).split('\n')[0].trim();

    const insert = (clientId, secAgo, seqNo) => {
      psql(`insert into messages (room_id, day_id, seq, sender_id, kind, body, client_id, created_at)
            values ('${room}', ${dayId}, ${seqNo}, '${uid}', 'text', '边界', '${clientId}', now() - interval '${secAgo} seconds')`);
      return psql(`select id from messages where room_id='${room}' and client_id='${clientId}'`).split('\n')[0].trim();
    };
    const id119 = insert('edge-119', 119, 9001);
    const id121 = insert('edge-121', 121, 9002);

    const r119 = await req('POST', `/v1/messages/${id119}/recall`, undefined, { tok });
    expect(r119.status === 200, '119 秒撤回 200', `HTTP ${r119.status}/${r119.data?.error?.code}`);
    const r121 = await req('POST', `/v1/messages/${id121}/recall`, undefined, { tok });
    expect(r121.status === 409 && r121.data?.error?.code === 'cannot_recall', '121 秒 409', `HTTP ${r121.status}/${r121.data?.error?.code}`);
    return '119s→200；121s→409 cannot_recall';
  });

  // ---- E-03 留的窗口：第 20 天 vs 第 21 天 ----
  await check('E-03', '留的窗口：第 20 天可留可撤，第 21 天 locked/window_closed', async () => {
    const u = await newUser();
    const tok = u.data.token;
    const st = await req('GET', '/v1/room/state', undefined, { tok });
    const room = st.data.room.id;
    const d20 = minusDays(20);
    const d21 = minusDays(21);
    psql(`insert into days (room_id, day) values ('${room}', '${d20}'), ('${room}', '${d21}') on conflict do nothing`);

    const g20 = await req('GET', `/v1/days/${d20}`, undefined, { tok });
    expect(g20.status === 200 && g20.data.canKeep === true, '第 20 天 canKeep=true', JSON.stringify(g20.data));
    const g21 = await req('GET', `/v1/days/${d21}`, undefined, { tok });
    expect(g21.status === 200 && g21.data.canKeep === false, '第 21 天 canKeep=false', JSON.stringify(g21.data));

    const keep20 = await req('POST', `/v1/days/${d20}/keep`, undefined, { tok });
    expect(keep20.status === 200, '第 20 天能留', `HTTP ${keep20.status}/${keep20.data?.error?.code}`);
    const unkeep20 = await req('DELETE', `/v1/days/${d20}/keep`, undefined, { tok });
    expect(unkeep20.status === 200, '第 20 天能撤', `HTTP ${unkeep20.status}/${unkeep20.data?.error?.code}`);

    const keep21 = await req('POST', `/v1/days/${d21}/keep`, undefined, { tok });
    expect(keep21.status === 409 && keep21.data?.error?.code === 'window_closed', '第 21 天留 409 window_closed', `HTTP ${keep21.status}/${keep21.data?.error?.code}`);
    const unkeep21 = await req('DELETE', `/v1/days/${d21}/keep`, undefined, { tok });
    expect(unkeep21.status === 409 && unkeep21.data?.error?.code === 'locked', '第 21 天撤 409 locked', `HTTP ${unkeep21.status}/${unkeep21.data?.error?.code}`);
    return '20 天：留/撤都 200；21 天：keep→window_closed，unkeep→locked';
  });

  // ---- E-04 手机号：数字类型、前后空格、冷却期、已注销 ----
  await check('E-04', '手机号：数字类型/带空格/冷却期/注销后复用', async () => {
    const numeric = 13680000001;
    const rNum = await req('POST', '/v1/auth/register', { phone: numeric, password: 'password-num' });
    const loginNum = await req('POST', '/v1/auth/login', { phone: String(numeric), password: 'password-num' });
    expect(rNum.status === 422, '数字类型 422（只收字符串）', `注册 HTTP ${rNum.status}，随后字符串登录 ${loginNum.status}`);

    const spaced = await req('POST', '/v1/auth/register', { phone: ' 13680000002 ', password: 'password-sp' });
    expect(spaced.status === 422 && spaced.data?.error?.code === 'bad_phone', '前后空格 422 bad_phone', `HTTP ${spaced.status}/${spaced.data?.error?.code}`);

    // 冷却期内：手机号还占着
    const a = await newUser();
    await req('POST', '/v1/auth/delete', { password: a.password }, { tok: a.tok });
    const again = await req('POST', '/v1/auth/register', { phone: a.phone, password: 'password-again' });
    expect(again.status === 409 && again.data?.error?.code === 'phone_taken', '冷却期内 409 phone_taken', `HTTP ${again.status}/${again.data?.error?.code}`);

    // 到期软删后：号释放
    psql(`update users set deleted_at=now(), phone=null, password_hash='', temp_password_expires_at=null where phone='${a.phone}'`);
    const reuse = await req('POST', '/v1/auth/register', { phone: a.phone, password: 'password-reuse' });
    expect(reuse.status === 201, '软删后同号可注册 201', `HTTP ${reuse.status}/${reuse.data?.error?.code}`);
    return `数字→${rNum.status}；空格→${spaced.status}；冷却期→${again.status}；软删后→${reuse.status}`;
  });

  // ---- E-05 并发抢注同一个手机号（PG 唯一索引） ----
  await check('E-05', '10 个并发注册抢同一个号：只该 1 个成功，且不能 500', async () => {
    const phone = newPhone();
    const results = await Promise.all(
      Array.from({ length: 10 }, () => req('POST', '/v1/auth/register', { phone, password: 'pw-burst' })),
    );
    const created = results.filter((r) => r.status === 201).length;
    const errs = results.filter((r) => r.status === 500).length;
    const conflicts = results.filter((r) => r.status === 409).length;
    expect(created === 1 && errs === 0, '1 个 201，0 个 500', `201×${created}，409×${conflicts}，500×${errs}`);
    return `201×1，409×${conflicts}`;
  });

  // ---- E-06 固定端口：残留进程会让测试打到别人身上 ----
  await check('E-06', '测试端口随机：18080 被占用时也能跑', async () => {
    const dummy = http.createServer((q, s) => {
      s.writeHead(200, { 'content-type': 'application/json' });
      s.end('{"today":"2026-01-01"}');
    });
    await new Promise((resolve) => dummy.listen(18080, '127.0.0.1', resolve));
    try {
      const child = spawn(process.execPath, ['test/api.test.js'], { cwd: apiRoot, stdio: 'ignore' });
      const code = await new Promise((resolve) => {
        const timer = setTimeout(() => { child.kill(); resolve('timeout'); }, 25000);
        child.on('exit', (c) => { clearTimeout(timer); resolve(c); });
      });
      expect(code === 0, '被占用时测试仍应通过（随机端口）', `测试退出码 ${code}`);
      return `占住 18080 后，api.test.js 仍然通过（退出码 ${code}）`;
    } finally {
      await new Promise((r) => dummy.close(r));
    }
  });

  // ---- E-07 PowerShell 脚本的 UTF-8 BOM ----
  await check('E-07', 'PowerShell 脚本必须带 UTF-8 BOM（Windows PowerShell 5.1）', async () => {
    const files = ['server/scripts/check-all.ps1', 'server/scripts/verify-story.ps1'];
    const bad = [];
    for (const f of files) {
      const p = path.join(repoRoot, f);
      const b = fs.readFileSync(p);
      if (!(b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf)) bad.push(f);
    }
    expect(bad.length === 0, '两个脚本都有 BOM', `缺 BOM：${bad.join(', ')}`);
    return 'check-all.ps1 / verify-story.ps1 都有 BOM';
  });

  // ---- E-08 文档基线：不该再出现旧数字 ----
  await check('E-08', '文档基线：旧版本号 / 旧屏数 / 旧表数 / 旧测试数', async () => {
    const files = ['README.md', 'docs/NOW.md', 'docs/VERIFY.md', 'docs/ENVIRONMENT.md', 'server/api/README.md'];
    const stale = ['v4.1', '23 屏', '10 张表', '接口：11 项', '业务规则：18 项', '35 项', '41 项', '42 项'];
    const hits = [];
    for (const f of files) {
      const text = fs.readFileSync(path.join(repoRoot, f), 'utf8');
      for (const s of stale) if (text.includes(s)) hits.push(`${f}: ${s}`);
    }
    expect(hits.length === 0, '没有旧数字', hits.join('；'));
    return 'README / NOW / VERIFY / ENVIRONMENT / api README 都没有旧数字';
  });

  // ---- 输出 ----
  const width = (s) => [...s].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);
  const pad = (s, w) => s + ' '.repeat(Math.max(0, w - width(s)));
  const titleW = Math.max(34, ...rows.map((r) => width(r.title))) + 2;

  console.log('');
  console.log(`阶段 0 · 极端案例    ${new Date().toLocaleString('zh-CN')}    ${base}`);
  console.log('');
  for (const r of rows) {
    console.log(`${pad(r.id, 6)}${pad(r.title, titleW)}${pad(r.ok ? 'PASS' : 'BUG', 5)}${r.detail}`);
  }
  console.log('');
  console.log(`合计 ${rows.length} 项：${rows.length - failed} 通过，${failed} 个问题。`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error('没跑起来：', e.message);
  process.exit(2);
});
