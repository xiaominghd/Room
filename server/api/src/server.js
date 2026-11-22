// HTTP 服务：零依赖，路由用一张表。
// 只做骨架：注册 / 登录 / 进房 / 发消息 / 补拉 / 对齐 / 门 / 留 / 此刻。
// 没做的：AI、推送、导出、看图取址、特别记忆（下一版补）。
import http from 'node:http';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { createMemoryRepo } from './store-memory.js';
import * as D from './domain.js';

const PORT = Number(process.env.PORT || 8080);
const TZ = process.env.ROOM_TZ || 'Asia/Shanghai';
const DB_URL = process.env.DATABASE_URL || '';

const newToken = () => randomBytes(24).toString('hex');
const hash = (pw) => {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(pw, salt, 32).toString('hex')}`;
};
const verify = (pw, stored) => {
  const [salt, key] = (stored || '').split(':');
  if (!salt || !key) return false;
  const a = Buffer.from(key, 'hex');
  const b = scryptSync(pw, salt, 32);
  return a.length === b.length && timingSafeEqual(a, b);
};
const code = () => {
  const chars = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  let s = '';
  for (let i = 0; i < 6; i += 1) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
};
const name = () => {
  const pool = ['小满', '青禾', '南风', '白露', '阿灯', '小岛', '北岸', '麦子'];
  return pool[Math.floor(Math.random() * pool.length)];
};

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type, authorization',
  'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
  'access-control-max-age': '600',
};

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(data),
    ...CORS,
  });
  res.end(data);
}
const fail = (res, status, code, message) => json(res, status, { error: { code, message } });

async function body(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

async function main() {
  let repo;
  if (DB_URL) {
    const { createPgRepo } = await import('./store-pg.js');
    repo = await createPgRepo(DB_URL);
    console.log('[api] 使用 Postgres');
  } else {
    repo = createMemoryRepo();
    console.log('[api] 使用内存（重启即清空；设置 DATABASE_URL 可切到 Postgres）');
  }

  const routes = [];
  // 实时推送：一个用户可以有多个连接（同一台设备多开也算），断开就清
  const streams = new Map(); // userId -> Set<res>
  const sseSend = (res, obj) => {
    try { res.write(`data: ${JSON.stringify(obj)}\n\n`); } catch { /* 对端已断 */ }
  };
  const sseAdd = (uid, res) => {
    if (!streams.has(uid)) streams.set(uid, new Set());
    streams.get(uid).add(res);
  };
  const sseRemove = (uid, res) => {
    const set = streams.get(uid);
    if (!set) return;
    set.delete(res);
    if (!set.size) streams.delete(uid);
  };
  // 给房间里的另一个人推；关门的人不推（这是「关门真的收不到」的投递侧）
  async function broadcast(roomId, event, { except = null, skipClosed = true } = {}) {
    try {
      const doors = skipClosed ? await repo.openDoors(roomId) : [];
      const closed = new Set(doors.map((d) => d.byUser));
      const members = await repo.members(roomId);
      for (const m of members) {
        if (m.id === except) continue;
        if (closed.has(m.id)) continue;
        const set = streams.get(m.id);
        if (set) for (const res of set) sseSend(res, event);
      }
    } catch (e) {
      console.error('[api] broadcast', e.message);
    }
  }
  const on = (method, pattern, handler) => {
    const keys = [];
    const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
    routes.push({ method, re, keys, handler });
  };

  // ---- 鉴权 ----
  async function me(req) {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!token) return null;
    const s = await repo.findSession(token);
    if (!s) return null;
    const u = await repo.findUserById(s.userId);
    return u ? { ...u, token } : null;
  }
  const guard = (h) => async (req, res, ctx) => {
    const u = await me(req);
    if (!u) return fail(res, 401, 'unauthorized', '先登录');
    return h(req, res, { ...ctx, user: u });
  };

  // ---- 注册 / 登录 ----
  on('POST', '/v1/auth/register', async (req, res, { params }) => {
    const b = await body(req);
    if (!b) return fail(res, 400, 'bad_json', '请求体不是 JSON');
    if (!D.validPhone(b.phone)) return fail(res, 422, 'bad_phone', '手机号不对');
    if (!D.validPassword(b.password)) return fail(res, 422, 'weak_password', '密码至少 8 位');
    if (await repo.findUserByPhone(b.phone)) return fail(res, 409, 'phone_taken', '这个手机号注册过');

    const user = await repo.createUser({ phone: b.phone, passwordHash: hash(b.password) });

    // 带房间码来的（从邀请链接）→ 不建房，直接进那间房；
    // 自己下载注册的 → 自动建一间房，本人坐 1 号位。
    const wantJoin = String(b.code || '').trim().toUpperCase();
    let room;
    let me;
    if (wantJoin) {
      room = await repo.findRoomByCode(wantJoin);
      if (!room) return fail(res, 404, 'no_such_room', '码不对');
      const members = await repo.members(room.id);
      if (members.length >= 2) return fail(res, 409, 'room_full', '这个房间已经满了');
      const slot = members.some((m) => m.slot === 1) ? 2 : 1;
      me = await repo.setUserRoom(user.id, room.id, slot, name());
      if (members.length === 1) await repo.setJoinCode(room.id, null); // 满员：码立刻作废
    } else {
      room = await repo.createRoom({ name: '我们的房间', joinCode: code() });
      me = await repo.setUserRoom(user.id, room.id, 1, name());
    }
    const token = newToken();
    await repo.createSession(user.id, token);
    await repo.touchSeen(user.id, 0);
    return json(res, 201, {
      token,
      user: { id: me.id, name: me.username },
      room: { id: room.id, name: room.name, joinCode: room.joinCode },
    });
  });

  on('POST', '/v1/auth/login', async (req, res) => {
    const b = await body(req);
    if (!b) return fail(res, 400, 'bad_json', '请求体不是 JSON');
    const u = await repo.findUserByPhone(b.phone);
    if (!u || !verify(b.password, u.passwordHash)) {
      return fail(res, 401, 'bad_credential', '手机号或密码不对');
    }
    const token = newToken();
    await repo.createSession(u.id, token);
    return json(res, 200, { token, user: { id: u.id, name: u.username } });
  });

  on('POST', '/v1/auth/logout', guard(async (req, res, { user }) => {
    await repo.revokeSession(user.token);
    return json(res, 200, { ok: true });
  }));

  // ---- 房间 ----
  on('GET', '/v1/room/state', guard(async (req, res, { user }) => {
    const today = D.todayIn(TZ);
    if (!user.roomId) {
      return json(res, 200, { today, room: null, me: { id: user.id, name: user.username }, members: [] });
    }
    const room = await repo.getRoom(user.roomId);
    const members = await repo.members(user.roomId);
    const doors = await repo.openDoors(user.roomId);
    return json(res, 200, {
      today,
      room: { id: room.id, name: room.name, joinCode: room.joinCode, seq: room.seqCounter },
      me: { id: user.id, name: user.username, slot: user.slot },
      members,
      doors: doors.map((d) => ({ by: d.byUser, line: d.line })),
    });
  }));

  on('POST', '/v1/room/join', guard(async (req, res, { user }) => {
    const b = await body(req);
    if (!b) return fail(res, 400, 'bad_json', '请求体不是 JSON');
    if (user.roomId) return fail(res, 409, 'already_in_room', '你已经在一间房里');
    const room = await repo.findRoomByCode(String(b.code || '').toUpperCase());
    if (!room) return fail(res, 404, 'no_such_room', '码不对');
    const members = await repo.members(room.id);
    if (members.length >= 2) return fail(res, 409, 'room_full', '这个房间已经满了');
    const slot = members.some((m) => m.slot === 1) ? 2 : 1;
    const u = await repo.setUserRoom(user.id, room.id, slot, D.validRoomName(b.name) ? b.name.trim() : name());
    if (members.length === 1) await repo.setJoinCode(room.id, null); // 满员：码立刻作废
    return json(res, 200, { room: { id: room.id, name: room.name }, me: { id: u.id, name: u.username, slot: u.slot } });
  }));

  on('PATCH', '/v1/room', guard(async (req, res, { user }) => {
    const b = await body(req);
    if (!user.roomId) return fail(res, 409, 'no_room', '还没有房间');
    if (!D.validRoomName(b.name)) return fail(res, 422, 'bad_name', '名字 1–12 字');
    const r = await repo.setRoomName(user.roomId, b.name.trim());
    return json(res, 200, { room: { id: r.id, name: r.name } });
  }));

  on('POST', '/v1/room/recode', guard(async (req, res, { user }) => {
    if (!user.roomId) return fail(res, 409, 'no_room', '还没有房间');
    const members = await repo.members(user.roomId);
    if (members.length >= 2) return fail(res, 409, 'room_full', '满了不能再换码');
    const next = code();
    await repo.setJoinCode(user.roomId, next);
    return json(res, 200, { joinCode: next });
  }));

  // ---- 实时推送（SSE）----
  // 为什么不用 WebSocket：SSE 是浏览器内置的，断线自动重连，带 Last-Event-ID，
  // 而这里只需要「服务器 → 客户端」一个方向。
  on('GET', '/v1/stream', async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const token = url.searchParams.get('token') || '';
    const s = await repo.findSession(token);
    if (!s) return fail(res, 401, 'unauthorized', '先登录');
    const user = await repo.findUserById(s.userId);
    if (!user) return fail(res, 401, 'unauthorized', '先登录');

    res.writeHead(200, {
      ...CORS,
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    sseAdd(user.id, res);
    sseSend(res, { type: 'hello', me: user.id, room: user.roomId });

    // 心跳：每 25 秒一行注释，防止代理把连接掐掉
    const beat = setInterval(() => {
      try { res.write(': ping\n\n'); } catch {}
    }, 25000);

    const bye = () => {
      clearInterval(beat);
      sseRemove(user.id, res);
    };
    req.on('close', bye);
    req.on('error', bye);
    return undefined; // 连接保持打开，不 end
  });

  // ---- 消息 ----
  on('POST', '/v1/messages', guard(async (req, res, { user }) => {
    const b = await body(req);
    if (!b) return fail(res, 400, 'bad_json', '请求体不是 JSON');
    if (!user.roomId) return fail(res, 409, 'no_room', '还没有房间');
    if (!b.clientId) return fail(res, 422, 'no_client_id', '缺少 clientId');
    const doors = await repo.openDoors(user.roomId);
    if (doors.some((d) => d.byUser === user.id)) return fail(res, 409, 'door_closed', '关着门不能发消息');

    const text = typeof b.text === 'string' ? b.text.trim() : '';
    if (!text) return fail(res, 422, 'empty', '说点什么');
    if (D.len(text) > 2000) return fail(res, 422, 'too_long', '太长了');

    const dup = await repo.findByClientId(user.roomId, user.id, b.clientId);
    if (dup) return json(res, 200, { message: dup, duplicated: true });

    const today = D.todayIn(TZ);
    const day = await repo.ensureDay(user.roomId, today);
    const seq = await repo.nextSeq(user.roomId);
    const msg = await repo.insertMessage({
      roomId: user.roomId, dayId: day.id, seq, senderId: user.id, kind: 'text', body: text, clientId: b.clientId,
      quoteId: b.quoteId || null,
    });
    broadcast(user.roomId, { type: 'message', message: msg }, { except: user.id });
    return json(res, 201, { message: msg });
  }));

  on('GET', '/v1/feed', guard(async (req, res, { user }) => {
    const url = new URL(req.url, 'http://x');
    const after = Number(url.searchParams.get('after') || 0);
    if (!user.roomId) return json(res, 200, { items: [], maxSeq: 0 });
    const doors = await repo.openDoors(user.roomId);
    if (doors.some((d) => d.byUser === user.id)) {
      // 关门的人收不到任何消息
      return json(res, 200, { items: [], maxSeq: after, door: 'closed' });
    }
    const limit = 200;
    const items = await repo.listMessages(user.roomId, after, limit);
    const maxSeq = items.length ? items[items.length - 1].seq : after;
    await repo.touchSeen(user.id, maxSeq);
    return json(res, 200, { items, maxSeq, hasMore: items.length === limit });
  }));

  on('POST', '/v1/messages/:id/recall', guard(async (req, res, { user, params }) => {
    const m = await repo.findMessage(Number(params.id));
    if (!m) return fail(res, 404, 'no_such_message', '没有这条');
    const done = await repo.recallMessage(Number(params.id), user.id);
    if (!done) return fail(res, 409, 'cannot_recall', '超过 2 分钟，或者不是你的');
    broadcast(user.roomId, { type: 'recall', id: Number(params.id) }, { except: user.id });
    return json(res, 200, { ok: true });
  }));

  // ---- 门 ----
  on('POST', '/v1/door/close', guard(async (req, res, { user }) => {
    const b = await body(req);
    const line = (b && b.line ? String(b.line) : '').trim();
    if (!line) return fail(res, 422, 'empty_line', '说点什么再关');
    if (D.len(line) > 24) return fail(res, 422, 'line_too_long', '最多 24 字');
    // 已经关着：幂等返回，不再插第二条
    const already = (await repo.openDoors(user.roomId)).find((x) => x.byUser === user.id);
    if (already) {
      return json(res, 200, { door: { by: user.id, line: already.line }, alreadyClosed: true });
    }
    const d = await repo.closeDoor(user.roomId, user.id, line);
    broadcast(user.roomId, { type: 'door', state: 'closed', by: user.id, line }, { except: user.id, skipClosed: false });
    return json(res, 201, { door: { by: user.id, line: d.line } });
  }));

  on('POST', '/v1/door/knock', guard(async (req, res, { user }) => {
    const b = await body(req);
    // 门没关就不需要开门，别凭空造卡
    const closed = (await repo.openDoors(user.roomId)).find((x) => x.byUser === user.id);
    if (!closed) return fail(res, 409, 'door_not_closed', '门是开着的');
    const card = (b && b.card ? String(b.card) : '').trim();
    if (!card) return fail(res, 422, 'no_card', '先写一句');
    if (D.len(card) > 80) return fail(res, 422, 'card_too_long', '卡片最多 80 字');

    // 一间房只允许一张「门口卡」（唯一索引 messages_door），插新卡前先把旧的标记为已取走
    await repo.markCardsDelivered(user.roomId, null);
    const today = D.todayIn(TZ);
    const day = await repo.ensureDay(user.roomId, today);
    const seq = await repo.nextSeq(user.roomId);
    const msg = await repo.insertMessage({
      roomId: user.roomId, dayId: day.id, seq, senderId: user.id, kind: 'card', body: card,
      clientId: `knock-${seq}`,
    });
    const opened = await repo.openDoor(user.roomId, user.id, seq);
    broadcast(user.roomId, { type: 'message', message: msg }, { except: user.id });
    broadcast(user.roomId, { type: 'door', state: 'open', by: user.id }, { except: user.id, skipClosed: false });
    return json(res, 201, { message: msg, opened: !!opened });
  }));

  // ---- 一天 ----
  on('GET', '/v1/days/:date', guard(async (req, res, { user, params }) => {
    if (!user.roomId) return fail(res, 409, 'no_room', '还没有房间');
    const date = params.date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail(res, 422, 'bad_date', '日期要 YYYY-MM-DD');
    const day = await repo.getDay(user.roomId, date);
    if (!day) return json(res, 200, { date, exists: false });
    const age = D.ageDays(date, D.todayIn(TZ));
    const keeps = await repo.keepsOf(day.id);
    const cards = await repo.cardsOf(day.id);
    const moments = await repo.momentsOf(day.id);
    const kept = keeps.length > 0;
    // 留过 → 取最详细那版（rev=1）；没留 → 取最新一版
    const mine = cards.filter((c) => c.forUser === user.id);
    const card = kept ? mine.find((c) => c.rev === 1) || mine[0] : mine.sort((a, b) => b.rev - a.rev)[0];
    return json(res, 200, {
      date, exists: true, age, kept,
      canKeep: D.canKeep(age) && !keeps.some((k) => k.userId === user.id),
      canUnkeep: D.canUnkeep(age) && keeps.some((k) => k.userId === user.id),
      card: card ? { rev: card.rev, text: card.text } : null,
      moments, keeps: keeps.map((k) => k.userId),
    });
  }));

  on('POST', '/v1/days/:date/keep', guard(async (req, res, { user, params }) => {
    const date = params.date;
    const age = D.ageDays(date, D.todayIn(TZ));
    if (!D.canKeep(age)) return fail(res, 409, 'window_closed', '这一天现在不能留');
    const day = await repo.getDay(user.roomId, date);
    if (!day) return fail(res, 404, 'no_day', '没有这一天');
    await repo.keep(day.id, user.id);
    return json(res, 200, { ok: true, kept: true });
  }));

  on('DELETE', '/v1/days/:date/keep', guard(async (req, res, { user, params }) => {
    const date = params.date;
    const age = D.ageDays(date, D.todayIn(TZ));
    if (!D.canUnkeep(age)) return fail(res, 409, 'locked', '第 21 天后就锁定了');
    const day = await repo.getDay(user.roomId, date);
    if (!day) return fail(res, 404, 'no_day', '没有这一天');
    await repo.unkeep(day.id, user.id);
    return json(res, 200, { ok: true });
  }));

  on('PUT', '/v1/days/:date/moment', guard(async (req, res, { user, params }) => {
    const b = await body(req);
    const text = (b && b.text ? String(b.text) : '').trim();
    if (!text) return fail(res, 422, 'empty', '写一句');
    if (D.len(text) > 60) return fail(res, 422, 'too_long', '最多 60 字');
    const day = await repo.getDay(user.roomId, params.date);
    if (!day) return fail(res, 404, 'no_day', '没有这一天');
    await repo.putMoment(day.id, user.id, text);
    return json(res, 200, { ok: true });
  }));

  // ---- 路由派发 ----
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, CORS);
        return res.end();
      }
      const url = new URL(req.url, 'http://x');
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = r.re.exec(url.pathname);
        if (!m) continue;
        const params = {};
        r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
        return await r.handler(req, res, { params });
      }
      return fail(res, 404, 'not_found', '没有这个接口');
    } catch (e) {
      console.error('[api]', e);
      return fail(res, 500, 'internal', '服务器出错了');
    }
  });

  server.listen(PORT, () => console.log(`[api] http://127.0.0.1:${PORT}`));
}

main().catch((e) => {
  console.error('[api] 启动失败：', e.message);
  process.exit(1);
});