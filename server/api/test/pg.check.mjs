// 真库定向验收：专门验证「内存里没事、PG 上会炸」的那几条。
//
// 前提：server 用 Postgres 跑着（docker compose up -d），API 在 API_BASE。
// 用法：
//   cd server/api
//   node test/pg.check.mjs                       # 默认 http://127.0.0.1:8080
//   $env:API_BASE="http://127.0.0.1:8080"; node test/pg.check.mjs
//
// 和另外两个的区别：那份跑内存，这份必须在真库上跑；有些结论（唯一索引、外键、编码）
// 只有 PG 能证明。

import { execFileSync } from 'node:child_process';

const base = process.env.API_BASE || 'http://127.0.0.1:8080';
const rows = [];
let failed = 0;
let probeTok = '';

async function check(id, title, fn) {
  try {
    const detail = await fn();
    rows.push({ id, title, ok: true, detail });
  } catch (e) {
    failed += 1;
    rows.push({ id, title, ok: false, detail: e.message });
  }
}

function expect(cond, expected, actual) {
  if (!cond) throw new Error(`预期 ${expected}；实际 ${actual}`);
}

async function req(method, p, body, opt = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (opt.tok) headers.authorization = `Bearer ${opt.tok}`;
  const r = await fetch(base + p, {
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
const newPhone = () => `137${String((seq = (seq + 7919) % 100000000)).padStart(8, '0')}`;

async function newUser(code) {
  const phone = newPhone();
  const password = `pw-${phone}`;
  const r = await req('POST', '/v1/auth/register', { phone, password, ...(code ? { code } : {}) });
  return { phone, password, ...r };
}

function psql(sql) {
  return execFileSync(
    'docker',
    ['exec', 'room-db', 'psql', '-U', 'room', '-d', 'room', '-t', '-A', '-c', sql],
    { encoding: 'utf8' },
  ).trim();
}

async function main() {
  // 先确认后端真的连着库：内存模式下 users 表不会长
  const before = Number(psql('select count(*) from users'));
  const probe = await newUser();
  expect(probe.status === 201, '201 注册', `HTTP ${probe.status}`);
  const after = Number(psql('select count(*) from users'));
  if (after <= before) {
    console.error('后端不是 PG 模式（users 表没长），先起 docker compose');
    process.exit(2);
  }

  await check('PG-01', '注册 / 登录 / 状态：PG 写读正常', async () => {
    const login = await req('POST', '/v1/auth/login', { phone: probe.phone, password: probe.password });
    expect(login.status === 200, '200', `HTTP ${login.status}`);
    probeTok = login.data.token; // 单设备：注册时那个 token 已被这次登录顶掉
    const st = await req('GET', '/v1/room/state', undefined, { tok: probeTok });
    expect(st.status === 200, '200', `HTTP ${st.status}`);
    return '用户数 +1；登录、state 均 200';
  });

  await check('PG-02', '默认名撞车：15 间房，PG 唯一索引不该 500', async () => {
    const dup = [];
    let created = 0;
    for (let i = 0; i < 15; i += 1) {
      const a = await newUser();
      if (a.status !== 201) {
        dup.push(`房主 ${a.status}/${a.data?.error?.code}`);
        continue;
      }
      const code = a.data.room.joinCode;
      const b = await newUser(code);
      if (b.status !== 201) {
        dup.push(`第二人 ${b.status}/${b.data?.error?.code}`);
        continue;
      }
      created += 1;
      const st = await req('GET', '/v1/room/state', undefined, { tok: a.data.token });
      const names = (st.data.members || []).map((m) => m.username);
      if (names.length !== 2 || names[0] === names[1]) dup.push(`同名 ${names.join('/')}`);
    }
    expect(dup.length === 0, '15 间房全部 201 且不重名', dup.join('，'));
    return `15 间房全部建成（${created}），无 500、无重名`;
  });

  await check('PG-03', '撤回开门卡：409，不是 card_has_body 的 500', async () => {
    const u = await newUser();
    const tok = u.data.token;
    const close = await req('POST', '/v1/door/close', { line: '今晚到这儿' }, { tok });
    expect(close.status === 201, '201 关门', `HTTP ${close.status}`);
    const knock = await req('POST', '/v1/door/knock', { card: '昨晚睡太早' }, { tok });
    expect(knock.status === 201, '201 开门', `HTTP ${knock.status}`);
    const cardId = knock.data.message.id;
    const recall = await req('POST', `/v1/messages/${cardId}/recall`, undefined, { tok });
    expect(recall.status === 409, '409 cannot_recall_card', `HTTP ${recall.status}/${recall.data?.error?.code}`);
    const feed = await req('GET', '/v1/feed?after=0', undefined, { tok });
    const card = feed.data.items.find((m) => m.id === cardId);
    expect(card && card.body === '昨晚睡太早', '卡正文还在', JSON.stringify(card?.body));
    return '撤回被拒 409；卡片完整；门正常开着';
  });

  await check('PG-04', 'quoteId：不存在 / 已撤回 / 正常', async () => {
    const u = await newUser();
    const tok = u.data.token;
    const ghost = await req('POST', '/v1/messages', { text: '引用空气', clientId: 'pgq-1', quoteId: 999999999 }, { tok });
    expect(ghost.status === 422, '422 bad_quote', `HTTP ${ghost.status}/${ghost.data?.error?.code}`);

    const src = await req('POST', '/v1/messages', { text: '待撤回', clientId: 'pgq-2' }, { tok });
    const id = src.data.message.id;
    await req('POST', `/v1/messages/${id}/recall`, undefined, { tok });
    const dead = await req('POST', '/v1/messages', { text: '引用已撤回', clientId: 'pgq-3', quoteId: id }, { tok });
    expect(dead.status === 409, '409 quote_recalled', `HTTP ${dead.status}/${dead.data?.error?.code}`);

    const live = await req('POST', '/v1/messages', { text: '可以引用', clientId: 'pgq-4' }, { tok });
    const ok = await req('POST', '/v1/messages', { text: '正常引用', clientId: 'pgq-5', quoteId: live.data.message.id }, { tok });
    expect(ok.status === 201, '201', `HTTP ${ok.status}/${ok.data?.error?.code}`);
    return '不存在→422；已撤回→409；正常引用→201（外键没炸）';
  });

  await check('PG-05', 'NUL / 控制字符：422，不是 UTF8 编码 500', async () => {
    const u = await newUser();
    const tok = u.data.token;
    const msg = await req('POST', '/v1/messages', { text: 'a\u0000b', clientId: 'pgn-1' }, { tok });
    expect(msg.status === 422, '422 bad_chars', `HTTP ${msg.status}/${msg.data?.error?.code}`);
    const line = await req('POST', '/v1/door/close', { line: '睡\u0000了' }, { tok });
    expect(line.status === 422, '422 bad_chars', `HTTP ${line.status}/${line.data?.error?.code}`);
    return '正文与门牌都 422，没进 text 列';
  });

  await check('PG-06', 'clientId 长度：64 收、65 拒（唯一索引单行上限）', async () => {
    const u = await newUser();
    const tok = u.data.token;
    const ok = await req('POST', '/v1/messages', { text: '长 clientId', clientId: 'c'.repeat(64) }, { tok });
    expect(ok.status === 201, '201', `HTTP ${ok.status}/${ok.data?.error?.code}`);
    const over = await req('POST', '/v1/messages', { text: '再长一点', clientId: 'c'.repeat(65) }, { tok });
    expect(over.status === 422, '422 bad_client_id', `HTTP ${over.status}/${over.data?.error?.code}`);
    return '64→201；65→422（进不了索引）';
  });

  await check('PG-07', '登录密码传数字：401，不是 500', async () => {
    const r = await req('POST', '/v1/auth/login', { phone: probe.phone, password: 12345678 });
    expect(r.status === 401, '401', `HTTP ${r.status}/${r.data?.error?.code}`);
    return '401 bad_credential';
  });

  await check('PG-08', '假日期：422，不查库', async () => {
    const r = await req('GET', '/v1/days/2026-02-31', undefined, { tok: probeTok });
    expect(r.status === 422, '422 bad_date', `HTTP ${r.status}/${r.data?.error?.code}`);
    return '422 bad_date';
  });

  await check('PG-09', '脏 after：422，不把 NaN 塞进 bigint', async () => {
    const r = await req('GET', '/v1/feed?after=abc', undefined, { tok: probeTok });
    expect(r.status === 422, '422 bad_after', `HTTP ${r.status}/${r.data?.error?.code}`);
    return '422 bad_after';
  });

  await check('PG-10', '注销后房间封闭：成员变 1，换码 409 room_closed', async () => {
    const a = await newUser();
    const tokenA = a.data.token;
    const b = await newUser(a.data.room.joinCode);
    expect(b.status === 201, '201 第二人进房', `HTTP ${b.status}/${b.data?.error?.code}`);
    const userA = psql(`select id from users where phone='${a.phone}'`).split('\n')[0].trim();
    expect(!!userA, '查到 A 的 id', userA || '(空)');

    // 直接按 schema 的软删约定清凭证（等价于 7 天到期后的效果）
    psql(`update users set deleted_at=now(), phone=null, password_hash='', temp_password_expires_at=null,
          must_change_password=false where id='${userA}'`);

    const st = await req('GET', '/v1/room/state', undefined, { tok: b.data.token });
    expect(st.status === 200, '200', `HTTP ${st.status}`);
    expect((st.data.members || []).length === 1, '只剩 1 人', `${(st.data.members || []).length} 人`);

    const recode = await req('POST', '/v1/room/recode', undefined, { tok: b.data.token });
    expect(recode.status === 409, '409 room_closed', `HTTP ${recode.status}/${recode.data?.error?.code}`);
    return '成员 1 人；换码 409 room_closed（不会再撞 (room_id, slot)）';
  });

  await check('PG-11', '重复关门的唯一索引：连点 5 次只有一道门', async () => {
    const u = await newUser();
    const tok = u.data.token;
    await Promise.all([1, 2, 3, 4, 5].map((i) =>
      req('POST', '/v1/door/close', { line: `同时关 ${i}` }, { tok })));
    const st = await req('GET', '/v1/room/state', undefined, { tok });
    const mine = (st.data.doors || []).filter((d) => d.by === st.data.me.id);
    expect(mine.length === 1, '1 道门', `${mine.length} 道`);
    return '并发关门 1 道（door_one_closed 生效）';
  });

  await check('PG-12', '图片：上传写文件 → 发消息 → 取回；关门后 409', async () => {
    const u = await newUser();
    const tok = u.data.token;
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

    const upRes = await fetch(`${base}/v1/media?kind=image&width=800&height=600`, {
      method: 'POST',
      headers: { 'content-type': 'image/png', authorization: `Bearer ${tok}` },
      body: bytes,
    });
    const up = await upRes.json();
    expect(upRes.status === 201, '201 上传', `HTTP ${upRes.status}`);
    const mid = up.media.id;

    const send = await req('POST', '/v1/messages', { kind: 'image', mediaId: mid, clientId: 'pg-img-1' }, { tok });
    expect(send.status === 201, '201 发图片', `HTTP ${send.status}/${send.data?.error?.code}`);
    expect(send.data.message.mediaId === mid, '消息带 mediaId', String(send.data.message.mediaId));

    const gotRes = await fetch(`${base}/v1/media/${mid}`, { headers: { authorization: `Bearer ${tok}` } });
    expect(gotRes.status === 200, '200 取图', `HTTP ${gotRes.status}`);
    const back = Buffer.from(await gotRes.arrayBuffer());
    expect(back.equals(bytes), '字节一致', `${back.length} vs ${bytes.length}`);
    expect(gotRes.headers.get('content-type') === 'image/png', 'content-type', gotRes.headers.get('content-type'));

    await req('POST', '/v1/door/close', { line: '睡了' }, { tok });
    const closed = await req('POST', '/v1/messages', { kind: 'image', mediaId: mid, clientId: 'pg-img-2' }, { tok });
    expect(closed.status === 409, '409 door_closed', `HTTP ${closed.status}/${closed.data?.error?.code}`);

    return `上传/发消息/取图 201/201/200（${back.length}B），关门后 ${closed.status}`;
  });

  await check('PG-13', '留过：从房间收走、时间线出日期行、原文还能看；撤了回房间', async () => {
    const u = await newUser();
    const tok = u.data.token;
    const st = await req('GET', '/v1/room/state', undefined, { tok });
    const room = st.data.room.id;
    const today = String(st.data.today).slice(0, 10);
    const d3 = new Date(`${today}T00:00:00Z`);
    d3.setUTCDate(d3.getUTCDate() - 3);
    const date = d3.toISOString().slice(0, 10);

    const uid = psql(`select id from users where phone='${u.phone}'`).split('\n')[0].trim();
    psql(`insert into days (room_id, day) values ('${room}', '${date}') on conflict do nothing`);
    const dayId = psql(`select id from days where room_id='${room}' and day='${date}'`).split('\n')[0].trim();
    psql(`insert into messages (room_id, day_id, seq, sender_id, kind, body, client_id)
          values ('${room}', ${dayId}, 777, '${uid}', 'text', '三天前的原文', 'pg13-1')`);

    const keep = await req('POST', `/v1/days/${date}/keep`, undefined, { tok });
    expect(keep.status === 200, '200 留', `HTTP ${keep.status}/${keep.data?.error?.code}`);

    const feed = await req('GET', '/v1/feed?after=0', undefined, { tok });
    expect(!feed.data.items.some((m) => m.body === '三天前的原文'), 'feed 不再返回那天的消息',
      JSON.stringify(feed.data.items.map((m) => m.body)));

    const tl = await req('GET', '/v1/room/timeline', undefined, { tok });
    const marker = (tl.data.items || []).find((i) => i.type === 'day' && i.day === date);
    expect(marker && marker.state === 'kept', 'timeline 里有 kept 日期行', JSON.stringify(tl.data.items));

    const orig = await req('GET', `/v1/days/${date}/originals`, undefined, { tok });
    expect(orig.status === 200 && orig.data.items.some((m) => m.body === '三天前的原文'), '原文还能看',
      `HTTP ${orig.status}/${orig.data?.error?.code}`);

    const un = await req('DELETE', `/v1/days/${date}/keep`, undefined, { tok });
    expect(un.status === 200, '200 撤', `HTTP ${un.status}`);
    const back = await req('GET', '/v1/feed?after=0', undefined, { tok });
    expect(back.data.items.some((m) => m.body === '三天前的原文'), '撤了之后回到房间',
      JSON.stringify(back.data.items.map((m) => m.body)));

    return '留→房间收走 + timeline kept + 原文可取；撤→回房间';
  });

  // ---- 输出 ----
  const width = (s) => [...s].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);
  const pad = (s, w) => s + ' '.repeat(Math.max(0, w - width(s)));
  const titleW = Math.max(34, ...rows.map((r) => width(r.title))) + 2;

  console.log('');
  console.log(`真库定向验收    ${new Date().toLocaleString('zh-CN')}    ${base}`);
  console.log('');
  for (const r of rows) {
    console.log(`${pad(r.id, 7)}${pad(r.title, titleW)}${pad(r.ok ? 'PASS' : 'FAIL', 6)}${r.detail}`);
  }
  console.log('');
  console.log(`合计 ${rows.length} 项：${rows.length - failed} 通过，${failed} 失败。`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error('没跑起来：', e.message);
  process.exit(2);
});
