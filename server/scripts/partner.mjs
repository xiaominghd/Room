#!/usr/bin/env node
// 假人：在命令行里扮演「房间里的另一个人」，用来单人测 IM。
//
// 用法（先启动后端 docker compose up -d）：
//   node server/scripts/partner.mjs join 7K2M9X     # 用房间码进房（会记住身份）
//   node server/scripts/partner.mjs send "你好"      # 发一条消息
//   node server/scripts/partner.mjs close "今晚到这儿" # 关门
//   node server/scripts/partner.mjs knock "早点睡"    # 写卡开门
//   node server/scripts/partner.mjs feed            # 看当前消息
//   node server/scripts/partner.mjs whoami          # 看我是谁、在哪个房间
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.env.API_BASE || 'http://127.0.0.1:8080';
const here = path.dirname(fileURLToPath(import.meta.url));
const STORE = path.join(here, '.partner.json');

const load = () => (fs.existsSync(STORE) ? JSON.parse(fs.readFileSync(STORE, 'utf8')) : null);
const save = (v) => fs.writeFileSync(STORE, JSON.stringify(v, null, 2));

async function call(method, p, body, token) {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data.error && data.error.code) || String(r.status));
  return data;
}

const cmd = process.argv[2];
const arg = process.argv[3];
const st = load();

try {
  if (cmd === 'join') {
    if (!arg) throw new Error('用法：join <房间码>');
    const phone = '131' + String(Math.floor(10000000 + Math.random() * 89999999));
    const d = await call('POST', '/v1/auth/register', { phone, password: '12345678', code: arg.toUpperCase() });
    save({ token: d.token, phone, name: d.user.name, room: d.room });
    console.log(`已进房：${d.user.name}（手机号 ${phone}）→ 房间 ${d.room.name}`);
    console.log('现在可以在手机 App 里发消息，这边用 feed 看；也可以这边 send。');
  } else if (cmd === 'send') {
    if (!st) throw new Error('先 join 一个房间');
    const d = await call('POST', '/v1/messages', { text: arg || '你好', clientId: 'p-' + Date.now() }, st.token);
    console.log(`发出去 seq=${d.message.seq}`);
  } else if (cmd === 'close') {
    if (!st) throw new Error('先 join 一个房间');
    await call('POST', '/v1/door/close', { line: arg || '今晚到这儿' }, st.token);
    console.log('门关上了');
  } else if (cmd === 'knock') {
    if (!st) throw new Error('先 join 一个房间');
    await call('POST', '/v1/door/knock', { card: arg || '早点睡' }, st.token);
    console.log('门开了，卡片进消息流');
  } else if (cmd === 'feed') {
    if (!st) throw new Error('先 join 一个房间');
    const d = await call('GET', '/v1/feed?after=0', null, st.token);
    if (d.door === 'closed') { console.log('门关着，收不到消息'); process.exit(0); }
    for (const m of d.items) console.log(`#${m.seq} ${m.senderId === st.room ? '' : ''}${m.kind === 'card' ? '[卡片] ' : ''}${m.body || ''}`);
    console.log(`共 ${d.items.length} 条`);
  } else if (cmd === 'whoami') {
    if (!st) { console.log('还没进房，先 join <房间码>'); process.exit(0); }
    console.log(`我是 ${st.name}（${st.phone}），在「${st.room.name}」，房间码 ${st.room.joinCode || '已满员'}`);
  } else {
    console.log('命令：join <码> | send <文本> | close <那句> | knock <卡> | feed | whoami');
  }
} catch (e) {
  console.error('失败：', e.message);
  process.exit(1);
}
