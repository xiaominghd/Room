// HTTP 服务：零依赖，路由用一张表。
// 只做骨架：注册 / 登录 / 进房 / 发消息 / 补拉 / 对齐 / 门 / 留 / 此刻。
// 没做的：AI 推送、导出、特别记忆的 App 入口。
import http from 'node:http';
import sharp from 'sharp';
import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import { createMemoryRepo } from './store-memory.js';
import { sweepDayCards } from './cards.js';
import { writeCard } from './card-writer.js';
import * as D from './domain.js';

const PORT = Number(process.env.PORT || 8080);
const TZ = process.env.ROOM_TZ || 'Asia/Shanghai';
const DB_URL = process.env.DATABASE_URL || '';
// 注销冷却：默认 7 天；测试与运维可以用环境变量改（见 README）
const deleteSeconds = Number(process.env.ACCOUNT_DELETE_SECONDS);
const DELETE_AFTER_SECONDS = Number.isFinite(deleteSeconds) && deleteSeconds > 0
  ? deleteSeconds
  : D.DELETE_AFTER_SECONDS;
// 临时密码只能由运维用这条口令发；不设就相当于没有这个接口
const ADMIN_TOKEN = process.env.ROOM_ADMIN_TOKEN || '';
// 21 天清理默认 dry-run（只打日志）；确认后设 PURGE_ENABLED=1 才会真删
const PURGE_ENABLED = process.env.PURGE_ENABLED === '1';
// 一次扫描最多调多少次模型（防止首次启动把历史天数全打一遍）
const CARD_LLM_MAX_PER_RUN = Number(process.env.CARD_LLM_MAX_PER_RUN || 30);
const LOGIN_LIMIT = { attempts: 5, windowMs: 15 * 60 * 1000 };
const JOIN_LIMIT = { attempts: 10, windowMs: 60 * 60 * 1000 };

const newToken = () => randomBytes(24).toString('hex');
const hash = (pw) => {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(pw, salt, 32).toString('hex')}`;
};
const verify = (pw, stored) => {
  // 类型不对不该把 scrypt 打崩成 500：数字 / null / 对象一律当「密码不对」
  if (typeof pw !== 'string') return false;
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
const tempPassword = () => String(randomInt(10000000, 100000000)); // 8 位数字
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && timingSafeEqual(x, y);
};

// 进程内计数器：单实例够用；重启清零。
// 登录按手机号计，进房按账号计——不是为了挡死谁，是为了让「试码」变成一件很慢的事。
const buckets = new Map();
function limiter(key, { attempts, windowMs }) {
  const now = () => Date.now();
  const read = () => {
    const b = buckets.get(key);
    if (b && now() - b.start >= windowMs) {
      buckets.delete(key);
      return null;
    }
    return b || null;
  };
  return {
    /** 还要等多少秒才解封；0 = 没封 */
    blocked() {
      const b = read();
      if (!b || b.count < attempts) return 0;
      return Math.max(1, Math.ceil((b.start + windowMs - now()) / 1000));
    },
    fail() {
      let b = read();
      if (!b) {
        b = { start: now(), count: 0 };
        buckets.set(key, b);
      }
      b.count += 1;
      return b.count;
    },
    reset() {
      buckets.delete(key);
    },
  };
}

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

/** 把引用解析成前端能直接画的状态；只查当前用户可见的消息 */
async function attachQuotes(repo, items) {
  const ids = [...new Set((items || []).map((m) => m && m.quoteId).filter(Boolean))];
  const quoted = new Map();
  await Promise.all(ids.map(async (id) => {
    const q = await repo.findMessage(id);
    if (q) quoted.set(String(id), q);
  }));
  return (items || []).map((m) => {
    if (!m) return m;
    const dayValue = m.day ? D.toYmd(m.day) : m.day;
    const quoteDayValue = m.quoteDay ? D.toYmd(m.quoteDay) : m.quoteDay;
    const normalized = { ...m, day: dayValue, quoteDay: quoteDayValue };
    const q = m.quoteId ? quoted.get(String(m.quoteId)) : null;
    const day = quoteDayValue || (q && q.day ? D.toYmd(q.day) : null);
    if (!m.quoteId && !day) return normalized;
    let state = 'available';
    if (q && q.recalledAt) state = 'recalled';
    else if (!q || q.anchorSeq != null) state = 'archived';
    return {
      ...normalized,
      quote: {
        state,
        day: day || null,
        kind: q ? q.kind : null,
        body: state === 'available' && q ? q.body : null,
      },
    };
  });
}

/** 给一批消息补上「我有没有标特别记忆」，只查当前用户 */
async function attachMarks(repo, roomId, userId, items) {
  const marks = await repo.marksForUser(roomId, userId);
  const byMessage = new Map(marks.map((m) => [String(m.messageId), m.id]));
  return (items || []).map((m) => {
    const markId = byMessage.get(String(m.id)) || null;
    return { ...m, marked: !!markId, markId };
  });
}

/** 发 Expo Push；没有 token 就静默跳过 */
async function sendExpoPush(tokens, payload) {
  if (!tokens || !tokens.length) return;
  await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(tokens.map((to) => ({ to, sound: 'default', ...payload }))),
  });
}

/** 给房间里的另一个人发新消息通知；偏好/免打扰/关门都在这里挡 */
async function notifyPartner(repo, sender, text, kind) {
  const members = await repo.members(sender.roomId);
  const doors = await repo.openDoors(sender.roomId);
  const hour = new Date().getHours();
  for (const other of members) {
    if (String(other.id) === String(sender.id)) continue;
    if (doors.some((d) => d.byUser === other.id)) continue;
    const prefs = await repo.getNotificationPrefs(other.id);
    if (prefs.newMessage === false) continue;
    if (prefs.quietTonight && hour < 8) continue;
    const tokens = await repo.pushTokensOfUser(other.id);
    if (!tokens.length) continue;
    const body = prefs.lockScreen
      ? (kind === 'text' ? String(text || '').slice(0, 80) : kind === 'image' ? '[图片]' : '[语音]')
      : '发来一条消息';
    sendExpoPush(tokens, { title: sender.username, body, data: { type: 'message', roomId: sender.roomId } })
      .catch(() => {});
  }
}

/** 2026-12 → [2026-12-01, 2027-01-01) */
function monthRange(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!m) return null;
  const year = Number(m[1]);
  const mon = Number(m[2]);
  if (mon < 1 || mon > 12) return null;
  const start = `${m[1]}-${m[2]}-01`;
  const end = new Date(Date.UTC(year, mon, 1)).toISOString().slice(0, 10);
  return { start, end };
}

// 请求体上限：这些接口的正文最大也就几 KB，64KB 足够；再大就该 413，不该整个读进内存
const MAX_BODY_BYTES = 64 * 1024;

async function body(req) {
  const chunks = [];
  let size = 0;
  let overflow = false;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY_BYTES) {
      // 不立刻抛：先把手里的读完再报 413，否则客户端会看到连接被重置
      if (size > MAX_BODY_BYTES + 8 * 1024 * 1024) {
        const e = new Error('请求体太大');
        e.code = 'body_too_large';
        throw e;
      }
      overflow = true;
      continue;
    }
    chunks.push(c);
  }
  if (overflow) {
    const e = new Error('请求体太大');
    e.code = 'body_too_large';
    throw e;
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

/** 读原始字节（上传图片 / 语音用），不解析 */
async function readRaw(req, limit) {
  const chunks = [];
  let size = 0;
  let overflow = false;
  for await (const c of req) {
    size += c.length;
    if (size > limit) {
      if (size > limit + 8 * 1024 * 1024) {
        const e = new Error('请求体太大');
        e.code = 'body_too_large';
        throw e;
      }
      overflow = true;
      continue;
    }
    chunks.push(c);
  }
  if (overflow) {
    const e = new Error('请求体太大');
    e.code = 'body_too_large';
    throw e;
  }
  return Buffer.concat(chunks);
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

  // 进房 / 建房时取名字：先避开房里已有的名字；
  // 万一两个人同时进房、名字还是撞了（PG 的 users_name 唯一索引 23505），换个带序号的重试。
  async function joinWithName(user, roomId, slot, members, preferred = '') {
    const taken = (members || []).map((m) => m.username);
    const used = new Set(taken.map((n) => String(n || '').trim().toLowerCase()));
    const wanted = preferred && !used.has(preferred.toLowerCase()) ? preferred : '';
    for (let round = 0; round < 3; round += 1) {
      const username = round === 0 && wanted ? wanted : D.pickName(taken, round);
      try {
        return await repo.setUserRoom(user.id, roomId, slot, username);
      } catch (e) {
        if (e && e.code === '23505' && round < 2) continue;
        throw e;
      }
    }
    return null;
  }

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
  // 会话失效时把这条用户的所有推送连接关掉：不然登出了还能继续收
  const sseCloseUser = (uid) => {
    const set = streams.get(uid);
    if (!set) return;
    for (const res of set) {
      try { res.end(); } catch { /* 已经断了 */ }
    }
    streams.delete(uid);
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
    let token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    // 浏览器 <img> 不能带 Authorization；只给媒体读取开 query token
    if (!token) {
      const url = new URL(req.url, 'http://x');
      if (url.pathname.startsWith('/v1/media/')) token = url.searchParams.get('token') || '';
    }
    if (!token) return null;
    const s = await repo.findSession(token);
    if (!s) return null;
    const u = await repo.findUserById(s.userId);
    if (!u || u.deletedAt) return null; // 注销之后，旧会话一律不认
    return u ? { ...u, token } : null;
  }
  const guard = (h, { allowMustChange = false } = {}) => async (req, res, ctx) => {
    const u = await me(req);
    if (!u) return fail(res, 401, 'unauthorized', '先登录');
    // 临时密码登录后只有一条路：先把密码改掉
    if (u.mustChangePassword && !allowMustChange) {
      return fail(res, 403, 'must_change_password', '先改密码');
    }
    return h(req, res, { ...ctx, user: u });
  };

  // ---- 注册 / 登录 ----
  on('POST', '/v1/auth/register', async (req, res) => {
    const b = await body(req);
    if (!b) return fail(res, 400, 'bad_json', '请求体不是 JSON');
    if (!D.validPhone(b.phone)) return fail(res, 422, 'bad_phone', '手机号不对');
    if (!D.validPassword(b.password)) return fail(res, 422, 'weak_password', '密码至少 8 位');
    const wantedName = typeof b.name === 'string' ? b.name.trim() : '';
    if (wantedName && (!D.validUserName(wantedName) || !D.visibleText(wantedName) || D.hasControlChars(wantedName))) {
      return fail(res, 422, 'bad_name', '名字 1–5 字');
    }
    if (await repo.findUserByPhone(b.phone)) return fail(res, 409, 'phone_taken', '这个手机号注册过');

    // 先验房间码，再建账号：码不对不该留下一个没有房间的半成品账号
    const wantJoin = String(b.code || '').trim().toUpperCase();
    let room = null;
    let members = [];
    if (wantJoin) {
      const limit = limiter(`register-code:${req.socket.remoteAddress || 'unknown'}`, JOIN_LIMIT);
      const wait = limit.blocked();
      if (wait) {
        res.setHeader('retry-after', String(wait));
        return fail(res, 429, 'too_many_attempts', `试太多次了，${Math.ceil(wait / 60)} 分钟后再试`);
      }
      room = await repo.findRoomByCode(wantJoin);
      if (!room) {
        limit.fail();
        return fail(res, 404, 'no_such_room', '码不对');
      }
      // 房里有人注销过：位次还占着，再放人进来会撞 (room_id, slot) 唯一索引
      if (await repo.hasDeletedMember(room.id)) {
        limit.fail();
        return fail(res, 409, 'room_closed', '这间房不会再进人了');
      }
      members = await repo.members(room.id);
      if (members.length >= 2) {
        limit.fail();
        return fail(res, 409, 'room_full', '这个房间已经满了');
      }
      limit.reset();
    }

    let user;
    try {
      user = await repo.createUser({ phone: b.phone, passwordHash: hash(b.password) });
    } catch (e) {
      // 并发注册：两个请求都过了「号没被占」的检查，第二个撞唯一索引
      if (e && e.code === '23505') return fail(res, 409, 'phone_taken', '这个手机号注册过');
      throw e;
    }

    // 带房间码来的（从邀请链接）→ 不建房，直接进那间房；
    // 自己下载注册的 → 自动建一间房，本人坐 1 号位。
    let me;
    if (room) {
      const slot = members.some((m) => m.slot === 1) ? 2 : 1;
      try {
        me = await joinWithName(user, room.id, slot, members, wantedName);
      } catch (e) {
        // 并发进房：位置被抢了，唯一索引会拦；对外还是「满员」
        if (e && e.code === '23505') return fail(res, 409, 'room_full', '这个房间已经满了');
        throw e;
      }
      if (members.length === 1) {
        await repo.setJoinCode(room.id, null); // 满员：码立刻作废
        room = { ...room, joinCode: null };    // 返回值也别把作废的码递回去
      }
    } else {
      room = await repo.createRoom({ name: '我们的房间', joinCode: code() });
      me = await joinWithName(user, room.id, 1, [], wantedName);
    }
    const token = newToken();
    await repo.createSession(user.id, token);
    await repo.touchSeen(user.id, 0);
    return json(res, 201, {
      token,
      user: { id: me.id, name: me.username },
      room: { id: room.id, name: room.name, joinCode: room.joinCode },
      mustChangePassword: false,
    });
  });

  on('POST', '/v1/auth/login', async (req, res) => {
    const b = await body(req);
    if (!b) return fail(res, 400, 'bad_json', '请求体不是 JSON');
    const phone = String(b.phone || '').trim();
    const limit = limiter(`login:${phone}`, LOGIN_LIMIT);
    const wait = limit.blocked();
    if (wait) {
      res.setHeader('retry-after', String(wait));
      return fail(res, 429, 'too_many_attempts', `试太多次了，${Math.ceil(wait / 60)} 分钟后再试`);
    }
    const u = await repo.findUserByPhone(phone);
    if (!u || !verify(b.password, u.passwordHash)) {
      limit.fail();
      return fail(res, 401, 'bad_credential', '手机号或密码不对');
    }
    if (u.deletedAt) return fail(res, 401, 'account_deleted', '这个账号已经注销');

    const auth = await repo.getPasswordHash(u.id);
    if (auth && auth.mustChangePassword && auth.tempPasswordExpiresAt
      && new Date(auth.tempPasswordExpiresAt).getTime() <= Date.now()) {
      return fail(res, 401, 'temp_password_expired', '临时密码过期了，找运营者再要一个');
    }

    // 注销冷却期内登录 = 撤销注销（PRD §6.5）
    let deletionCancelled = false;
    if (u.deletionRequestedAt) {
      if (D.isDeletionDue(u.deletionRequestedAt, new Date(), DELETE_AFTER_SECONDS)) {
        await repo.softDeleteUser(u.id);
        await repo.revokeUserSessions(u.id, null);
        sseCloseUser(u.id);
        return fail(res, 401, 'account_deleted', '这个账号已经注销');
      }
      await repo.cancelDeletion(u.id);
      deletionCancelled = true;
    }

    limit.reset();
    const token = newToken();
    await repo.createSession(u.id, token); // 单设备：顺带顶掉旧会话
    return json(res, 200, {
      token,
      user: { id: u.id, name: u.username },
      mustChangePassword: !!(auth && auth.mustChangePassword),
      ...(deletionCancelled ? { deletionCancelled: true } : {}),
    });
  });

  on('POST', '/v1/auth/logout', guard(async (req, res, { user }) => {
    await repo.revokeSession(user.token);
    sseCloseUser(user.id); // 登出之后不该再收到任何推送
    return json(res, 200, { ok: true });
  }, { allowMustChange: true }));

  // ---- 账号与会话 ----
  // 改密码：旧密码必须对；改完清掉「强制改密」，并把其他设备踢下线。
  on('POST', '/v1/auth/password', guard(async (req, res, { user }) => {
    const b = await body(req);
    if (!b) return fail(res, 400, 'bad_json', '请求体不是 JSON');
    const oldPassword = typeof b.oldPassword === 'string' ? b.oldPassword : '';
    const newPassword = typeof b.newPassword === 'string' ? b.newPassword : '';
    if (!oldPassword) return fail(res, 422, 'no_old_password', '先输入现在的密码');
    if (!D.validPassword(newPassword)) return fail(res, 422, 'weak_password', '密码至少 8 位');
    if (oldPassword === newPassword) return fail(res, 422, 'same_password', '新密码不能和现在的一样');

    const auth = await repo.getPasswordHash(user.id);
    if (!auth || !verify(oldPassword, auth.passwordHash)) {
      return fail(res, 401, 'bad_credential', '现在的密码不对');
    }
    await repo.updatePassword(user.id, hash(newPassword));
    await repo.revokeUserSessions(user.id, user.token);
    return json(res, 200, { ok: true });
  }, { allowMustChange: true }));

  on('PATCH', '/v1/auth/name', guard(async (req, res, { user }) => {
    const b = await body(req);
    if (!b) return fail(res, 400, 'bad_json', '请求体不是 JSON');
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    if (!D.validUserName(name) || !D.visibleText(name) || D.hasControlChars(name)) {
      return fail(res, 422, 'bad_name', '名字 1–5 字');
    }
    const u = await repo.setUserName(user.id, name);
    return json(res, 200, { user: { id: u.id, name: u.username } });
  }));

  // 换手机号：密码 + 新号；旧号立刻释放
  on('POST', '/v1/auth/phone', guard(async (req, res, { user }) => {
    const b = await body(req);
    if (!b) return fail(res, 400, 'bad_json', '请求体不是 JSON');
    const password = typeof b.password === 'string' ? b.password : '';
    const phone = String(b.phone || '').trim();
    if (!D.validPhone(phone)) return fail(res, 422, 'bad_phone', '手机号不对');
    if (phone === user.phone) return fail(res, 422, 'same_phone', '这就是现在的号');
    if (await repo.findUserByPhone(phone)) return fail(res, 409, 'phone_taken', '这个号已经被用了');
    const auth = await repo.getPasswordHash(user.id);
    if (!auth || !verify(password, auth.passwordHash)) {
      return fail(res, 401, 'bad_credential', '密码不对');
    }
    try {
      await repo.setPhone(user.id, phone);
    } catch (e) {
      if (e && e.code === '23505') return fail(res, 409, 'phone_taken', '这个号已经被用了');
      throw e;
    }
    await repo.revokeUserSessions(user.id, user.token);
    return json(res, 200, { ok: true, phone: D.maskPhone(phone) });
  }));

  // 申请注销：7 天后执行；期间登录一次就撤销
  on('POST', '/v1/auth/delete', guard(async (req, res, { user }) => {
    const b = await body(req);
    if (!b) return fail(res, 400, 'bad_json', '请求体不是 JSON');
    const password = typeof b.password === 'string' ? b.password : '';
    const auth = await repo.getPasswordHash(user.id);
    if (!auth || !verify(password, auth.passwordHash)) {
      return fail(res, 401, 'bad_credential', '密码不对');
    }
    const requestedAt = await repo.requestDeletion(user.id, new Date());
    await repo.revokeUserSessions(user.id, user.token); // 其他设备下线，这台留着撤销用
    return json(res, 200, {
      ok: true,
      deletion: {
        requestedAt,
        deleteAt: D.deletionDeadline(requestedAt, DELETE_AFTER_SECONDS),
        daysLeft: D.deletionDaysLeft(requestedAt, new Date(), DELETE_AFTER_SECONDS),
      },
    });
  }));

  // 撤销注销
  on('POST', '/v1/auth/delete/cancel', guard(async (req, res, { user }) => {
    if (!user.deletionRequestedAt) return fail(res, 409, 'not_requested', '没有待撤销的注销');
    await repo.cancelDeletion(user.id);
    return json(res, 200, { ok: true });
  }));

  // 发临时密码：只给运维用（人工核对之后）。没设 ROOM_ADMIN_TOKEN 就当这个接口不存在。
  on('POST', '/v1/admin/temp-password', async (req, res) => {
    if (!ADMIN_TOKEN) return fail(res, 404, 'not_found', '没有这个接口');
    if (!safeEqual(req.headers['x-admin-token'], ADMIN_TOKEN)) {
      return fail(res, 401, 'unauthorized', '口令不对');
    }
    const b = await body(req);
    const u = await repo.findUserByPhone(String((b && b.phone) || '').trim());
    if (!u) return fail(res, 404, 'no_such_user', '没有这个账号');
    const temp = tempPassword();
    const expiresAt = D.tempPasswordExpiry(new Date());
    await repo.setTempPassword(u.id, hash(temp), expiresAt);
    await repo.revokeUserSessions(u.id, null);
    return json(res, 200, { ok: true, tempPassword: temp, expiresAt });
  });

  // ---- 房间 ----
  on('GET', '/v1/room/state', guard(async (req, res, { user }) => {
    const today = D.todayIn(TZ);
    const account = {
      mustChangePassword: !!user.mustChangePassword,
      deletion: user.deletionRequestedAt
        ? {
            requestedAt: user.deletionRequestedAt,
            deleteAt: D.deletionDeadline(user.deletionRequestedAt, DELETE_AFTER_SECONDS),
            daysLeft: D.deletionDaysLeft(user.deletionRequestedAt, new Date(), DELETE_AFTER_SECONDS),
          }
        : null,
    };
    if (!user.roomId) {
      return json(res, 200, { today, room: null, me: { id: user.id, name: user.username, phone: user.phone, joinedAt: user.createdAt }, members: [], account });
    }
    const room = await repo.getRoom(user.roomId);
    const members = await repo.members(user.roomId);
    const doors = await repo.openDoors(user.roomId);
    return json(res, 200, {
      today,
      room: { id: room.id, name: room.name, joinCode: room.joinCode, seq: room.seqCounter },
      me: { id: user.id, name: user.username, slot: user.slot, phone: user.phone, joinedAt: user.createdAt },
      members: members.map((m) => ({ id: m.id, name: m.username, slot: m.slot })),
      account,
      doors: doors.map((d) => ({ by: d.byUser, line: d.line })),
    });
  }));

  on('POST', '/v1/room/join', guard(async (req, res, { user }) => {
    const b = await body(req);
    if (!b) return fail(res, 400, 'bad_json', '请求体不是 JSON');
    const limit = limiter(`join:${user.id}`, JOIN_LIMIT);
    const wait = limit.blocked();
    if (wait) {
      res.setHeader('retry-after', String(wait));
      return fail(res, 429, 'too_many_attempts', `试太多次了，${Math.ceil(wait / 60)} 分钟后再试`);
    }
    const room = await repo.findRoomByCode(String(b.code || '').toUpperCase());
    if (!room) {
      limit.fail();
      return fail(res, 404, 'no_such_room', '码不对');
    }
    if (await repo.hasDeletedMember(room.id)) {
      limit.fail();
      return fail(res, 409, 'room_closed', '这间房不会再进人了');
    }
    const members = await repo.members(room.id);
    if (members.length >= 2) {
      limit.fail();
      return fail(res, 409, 'room_full', '这个房间已经满了');
    }
    // 自己刚注册时自动建的空房：允许退出后加入对方；有内容则必须先处理原房间
    if (user.roomId) {
      if (String(user.roomId) === String(room.id)) {
        return fail(res, 409, 'already_in_room', '你已经在房间');
      }
      const left = await repo.leaveEmptyRoom(user.id, user.roomId);
      if (!left) {
        limit.fail();
        return fail(res, 409, 'already_in_room', '你现在的房间已经有内容，先离开才能加入');
      }
    }
    limit.reset();
    const slot = members.some((m) => m.slot === 1) ? 2 : 1;
    const wantedRaw = typeof b.name === 'string' ? b.name.trim() : (user.username || '');
    if (wantedRaw && (!D.validUserName(wantedRaw) || !D.visibleText(wantedRaw) || D.hasControlChars(wantedRaw))) {
      return fail(res, 422, 'bad_name', '名字 1–5 字');
    }
    const wanted = wantedRaw;
    let u;
    try {
      u = await joinWithName(user, room.id, slot, members, wanted);
    } catch (e) {
      if (e && e.code === '23505') return fail(res, 409, 'room_full', '这个房间已经满了');
      throw e;
    }
    if (members.length === 1) await repo.setJoinCode(room.id, null); // 满员：码立刻作废
    return json(res, 200, { room: { id: room.id, name: room.name }, me: { id: u.id, name: u.username, slot: u.slot } });
  }));

  on('PATCH', '/v1/room', guard(async (req, res, { user }) => {
    const b = await body(req);
    if (!b) return fail(res, 400, 'bad_json', '请求体不是 JSON');
    if (!user.roomId) return fail(res, 409, 'no_room', '还没有房间');
    if (!D.validRoomName(b.name)) return fail(res, 422, 'bad_name', '名字 1–12 字');
    if (!D.visibleText(b.name)) return fail(res, 422, 'bad_name', '名字 1–12 字');
    if (D.hasControlChars(b.name)) return fail(res, 422, 'bad_chars', '房间名里有控制字符');
    const r = await repo.setRoomName(user.roomId, b.name.trim());
    return json(res, 200, { room: { id: r.id, name: r.name } });
  }));

  on('POST', '/v1/room/recode', guard(async (req, res, { user }) => {
    if (!user.roomId) return fail(res, 409, 'no_room', '还没有房间');
    // 有人注销过：换码会让人再进来，而位次没释放，最终撞唯一索引
    if (await repo.hasDeletedMember(user.roomId)) {
      return fail(res, 409, 'room_closed', '这间房不会再进人了');
    }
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
    if (!user || user.deletedAt) return fail(res, 401, 'unauthorized', '先登录');
    if (user.mustChangePassword) return fail(res, 403, 'must_change_password', '先改密码');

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

  // ---- 媒体 ----
  // 上传用原始字节（不搞 multipart）：kind 与元数据在 query 里，文件体就是文件本身。
  // 图片客户端先压到长边 1600；语音是 m4a/aac/mp3，单条 ≤60 秒。
  on('POST', '/v1/media', guard(async (req, res, { user }) => {
    if (!user.roomId) return fail(res, 409, 'no_room', '还没有房间');
    const url = new URL(req.url, 'http://x');
    const kind = String(url.searchParams.get('kind') || '');
    if (!D.validMediaKind(kind)) return fail(res, 422, 'bad_kind', 'kind 要是 image 或 voice');

    const doors = await repo.openDoors(user.roomId);
    if (doors.some((d) => d.byUser === user.id)) return fail(res, 409, 'door_closed', '关着门不能发消息');

    const ctype = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const ext = (kind === 'image' ? D.IMAGE_TYPES : D.VOICE_TYPES)[ctype];
    if (!ext) {
      return fail(res, 415, 'bad_type', kind === 'image' ? '只收 jpeg / png / webp' : '只收 m4a / aac / mp3');
    }

    const max = kind === 'image' ? D.MAX_IMAGE_BYTES : D.MAX_VOICE_BYTES;
    let bytes;
    try {
      bytes = await readRaw(req, max);
    } catch (e) {
      if (e.code === 'body_too_large') return fail(res, 413, 'media_too_large', '文件太大');
      throw e;
    }
    if (!bytes.length) return fail(res, 422, 'empty', '文件是空的');

    let voiceSec = null;
    if (kind === 'voice') {
      voiceSec = Number(url.searchParams.get('voiceSec'));
      if (!D.validVoiceSec(voiceSec)) return fail(res, 422, 'bad_voice_len', '语音 1–60 秒');
    }
    const num = (k) => {
      const v = Number(url.searchParams.get(k));
      return Number.isFinite(v) ? v : null;
    };

    let thumbBytes = null;
    if (kind === 'image') {
      try {
        thumbBytes = await sharp(bytes)
          .rotate()
          .resize({ width: 640, height: 640, fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 80 })
          .toBuffer();
      } catch {
        // 缩略图失败不影响原图上传
      }
    }

    const media = await repo.saveMedia({
      roomId: user.roomId,
      kind,
      contentType: ctype,
      ext,
      bytes,
      thumbBytes,
      thumbExt: thumbBytes ? 'jpg' : null,
      thumbContentType: thumbBytes ? 'image/jpeg' : null,
      width: kind === 'image' ? num('width') : null,
      height: kind === 'image' ? num('height') : null,
      place: url.searchParams.get('place') || null,
      takenAt: url.searchParams.get('takenAt') || null,
      voiceSec,
    });
    return json(res, 201, {
      media: {
        id: media.id,
        kind: media.kind,
        width: media.width ?? null,
        height: media.height ?? null,
        voiceSec: media.voiceSec ?? null,
        size: bytes.length,
      },
    });
  }));

  // 取图 / 取语音：鉴权按「调用者能看到的那条消息」判，不看 media 本身——
  // 否则关门期间拿到 media id 就能把图取走（DATA-MODEL 3.3 的口径）
  on('GET', '/v1/media/:id', guard(async (req, res, { user, params }) => {
    const url = new URL(req.url, 'http://x');
    const id = params.id;
    if (!D.validUuid(id)) return fail(res, 404, 'no_media', '没有这个文件');
    const media = await repo.getMedia(id);
    if (!media || media.roomId !== user.roomId) return fail(res, 404, 'no_media', '没有这个文件');

    const msg = await repo.messageByMedia(id);
    if (!msg || msg.roomId !== user.roomId) return fail(res, 404, 'no_media', '没有这个文件');
    if (msg.recalledAt) return fail(res, 410, 'recalled', '这条已经撤回');
    if (msg.senderId !== user.id) {
      const doors = await repo.openDoors(user.roomId);
      if (doors.some((d) => d.byUser === user.id)) return fail(res, 403, 'door_closed', '关着门看不到');
    }

    const useThumb = url.searchParams.get('thumb') === '1' && media.thumbBytes;
    const bytes = useThumb ? media.thumbBytes : media.bytes;
    const type = useThumb ? 'image/jpeg' : D.typeFromExt(media.ext);
    res.writeHead(200, {
      'content-type': type,
      'content-length': bytes.length,
      'cache-control': 'private, max-age=86400',
      ...CORS,
    });
    return res.end(bytes);
  }));

  // ---- 消息 ----
  on('POST', '/v1/messages', guard(async (req, res, { user }) => {
    const b = await body(req);
    if (!b) return fail(res, 400, 'bad_json', '请求体不是 JSON');
    if (!user.roomId) return fail(res, 409, 'no_room', '还没有房间');
    if (!D.validClientId(b.clientId)) return fail(res, 422, 'bad_client_id', 'clientId 要是 1–64 个字符');
    const doors = await repo.openDoors(user.roomId);
    if (doors.some((d) => d.byUser === user.id)) return fail(res, 409, 'door_closed', '关着门不能发消息');

    const kind = b.kind === 'image' || b.kind === 'voice' ? b.kind : 'text';
    let text = null;
    let mediaId = null;
    let voiceSec = null;

    if (kind === 'text') {
      text = typeof b.text === 'string' ? b.text.trim() : '';
      if (!text || !D.visibleText(text)) return fail(res, 422, 'empty', '说点什么');
      if (D.len(text) > 2000) return fail(res, 422, 'too_long', '太长了');
      if (D.hasControlChars(text)) return fail(res, 422, 'bad_chars', '正文里有控制字符');
    } else {
      // 图片 / 语音：先上传拿到 mediaId，再发一条消息把它带出去（一条一张）
      if (typeof b.mediaId !== 'string' || !D.validUuid(b.mediaId)) return fail(res, 422, 'no_media_id', '先传文件');
      const media = await repo.getMedia(b.mediaId);
      if (!media || media.roomId !== user.roomId) return fail(res, 422, 'bad_media', '文件不在这间房');
      if (media.kind !== kind) return fail(res, 422, 'bad_media', '文件类型对不上');
      mediaId = media.id;
      if (kind === 'voice') {
        voiceSec = Number.isInteger(b.voiceSec) ? b.voiceSec : media.voiceSec;
        if (!D.validVoiceSec(voiceSec)) return fail(res, 422, 'bad_voice_len', '语音 1–60 秒');
      }
    }

    const dup = await repo.findByClientId(user.roomId, user.id, b.clientId);
    if (dup) return json(res, 200, { message: (await attachQuotes(repo, [dup]))[0], duplicated: true });

    // 引用：必须在这间房、且没被撤回；指向空气的 quoteId 不许进库（PG 外键会 500）
    if (!D.validQuoteId(b.quoteId)) return fail(res, 422, 'bad_quote', '引用不合法');
    let quoteId = null;
    let quoteDay = null;
    if (b.quoteId !== undefined && b.quoteId !== null) {
      quoteId = Number(b.quoteId);
      const quoted = await repo.findMessage(quoteId);
      if (!quoted || quoted.roomId !== user.roomId) return fail(res, 422, 'bad_quote', '引用的消息不在这间房');
      if (quoted.recalledAt) return fail(res, 409, 'quote_recalled', '引用的消息已经撤回');
      quoteDay = quoted.day ? D.toYmd(quoted.day) : null;
    }

    const today = D.todayIn(TZ);
    const day = await repo.ensureDay(user.roomId, today);
    const seq = await repo.nextSeq(user.roomId);
    const msg = await repo.insertMessage({
      roomId: user.roomId, dayId: day.id, seq, senderId: user.id, kind,
      body: text, mediaId, voiceSec, clientId: b.clientId, quoteId, quoteDay,
    });
    const message = (await attachQuotes(repo, [msg]))[0];
    broadcast(user.roomId, { type: 'message', message }, { except: user.id });
    notifyPartner(repo, user, text, kind).catch(() => {});
    return json(res, 201, { message });
  }));

  on('GET', '/v1/feed', guard(async (req, res, { user }) => {
    const url = new URL(req.url, 'http://x');
    const rawAfter = url.searchParams.get('after');
    const after = rawAfter === null || rawAfter === '' ? 0 : Number(rawAfter);
    // 脏值别往下传：NaN 会让 maxSeq 变成 null，PG 里还会把 NaN 塞进 bigint
    if (!Number.isSafeInteger(after) || after < 0) {
      return fail(res, 422, 'bad_after', 'after 要是非负整数');
    }
    if (!user.roomId) return json(res, 200, { items: [], maxSeq: 0 });
    const doors = await repo.openDoors(user.roomId);
    if (doors.some((d) => d.byUser === user.id)) {
      // 关门的人收不到任何消息
      return json(res, 200, { items: [], maxSeq: after, door: 'closed' });
    }
    const limit = 200;
    let items = await repo.listMessages(user.roomId, after, limit);
    items = await attachQuotes(repo, items);
    items = await attachMarks(repo, user.roomId, user.id, items);
    const maxSeq = items.length ? items[items.length - 1].seq : after;
    await repo.touchSeen(user.id, maxSeq);
    return json(res, 200, { items, maxSeq, hasMore: items.length === limit });
  }));

  on('POST', '/v1/messages/:id/recall', guard(async (req, res, { user, params }) => {
    const id = Number(params.id);
    // 非数字 id 别往下传：PG 的 bigint 转换会 500
    if (!Number.isSafeInteger(id) || id <= 0) return fail(res, 404, 'no_such_message', '没有这条');
    const m = await repo.findMessage(id);
    if (!m) return fail(res, 404, 'no_such_message', '没有这条');
    // 卡片是开门的钥匙：撤掉会让门开在空卡上，PG 的 card_has_body 也会拒绝
    if (m.kind === 'card') return fail(res, 409, 'cannot_recall_card', '卡片不能撤回');
    if (m.roomId && m.roomId !== user.roomId) return fail(res, 404, 'no_such_message', '没有这条');
    const done = await repo.recallMessage(id, user.id);
    if (!done) return fail(res, 409, 'cannot_recall', '超过 2 分钟，或者不是你的');
    broadcast(user.roomId, { type: 'recall', id }, { except: user.id });
    return json(res, 200, { ok: true });
  }));

  // ---- 门 ----
  on('POST', '/v1/door/close', guard(async (req, res, { user }) => {
    const b = await body(req);
    const line = (b && b.line ? String(b.line) : '').trim();
    if (!line || !D.visibleText(line)) return fail(res, 422, 'empty_line', '说点什么再关');
    if (D.len(line) > 24) return fail(res, 422, 'line_too_long', '最多 24 字');
    if (D.hasControlChars(line)) return fail(res, 422, 'bad_chars', '那句话里有控制字符');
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
    if (!card || !D.visibleText(card)) return fail(res, 422, 'no_card', '先写一句');
    if (D.len(card) > 80) return fail(res, 422, 'card_too_long', '卡片最多 80 字');
    if (D.hasControlChars(card)) return fail(res, 422, 'bad_chars', '卡片里有控制字符');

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

  // ---- 通知偏好（推送通道还没接） ----
  on('GET', '/v1/notifications/prefs', guard(async (req, res, { user }) => {
    return json(res, 200, { prefs: await repo.getNotificationPrefs(user.id) });
  }));

  on('PUT', '/v1/notifications/prefs', guard(async (req, res, { user }) => {
    const b = await body(req);
    if (!b) return fail(res, 400, 'bad_json', '请求体不是 JSON');
    const prefs = {
      newMessage: !!b.newMessage,
      lockScreen: !!b.lockScreen,
      quietTonight: !!b.quietTonight,
    };
    await repo.setNotificationPrefs(user.id, prefs);
    return json(res, 200, { prefs });
  }));

  on('POST', '/v1/push/token', guard(async (req, res, { user }) => {
    const b = await body(req);
    if (!b) return fail(res, 400, 'bad_json', '请求体不是 JSON');
    const token = typeof b.token === 'string' ? b.token.trim() : '';
    if (token.length < 10 || token.length > 255) return fail(res, 422, 'bad_token', '推送 token 不合法');
    await repo.savePushToken(user.id, token, typeof b.platform === 'string' ? b.platform.slice(0, 16) : null);
    return json(res, 200, { ok: true });
  }));

  // ---- 导出 ----
  on('GET', '/v1/export', guard(async (req, res, { user }) => {
    if (!user.roomId) return fail(res, 409, 'no_room', '还没有房间');
    const url = new URL(req.url, 'http://x');
    const range = String(url.searchParams.get('range') || 'all');
    if (!['all', '30', '7'].includes(range)) return fail(res, 422, 'bad_range', 'range 要是 all / 30 / 7');
    const today = D.todayIn(TZ);
    const cutoff = range === 'all' ? null : D.dateMinusDays(today, range === '7' ? 6 : 29);
    const room = await repo.getRoom(user.roomId);
    const members = await repo.members(user.roomId);
    const days = (await repo.daysOf(user.roomId)).filter((d) => !cutoff || D.toYmd(d.day) >= cutoff);
    const lines = [
      `房间：${room.name}`,
      `成员：${members.map((m) => m.username).join(' / ')}`,
      `导出时间：${new Date().toISOString().slice(0, 10)}`,
      '',
    ];
    for (const day of days) {
      const cards = await repo.cardsOf(day.id);
      const mine = cards.filter((c) => c.forUser === user.id);
      const card = mine.sort((a, b) => a.rev - b.rev)[0] || cards[0];
      if (!card || !card.text) continue;
      const moments = await repo.momentsOf(day.id);
      lines.push(`## ${D.toYmd(day.day)}`);
      lines.push(card.text);
      for (const m of moments) {
        const who = members.find((u) => u.id === m.userId);
        lines.push(`此刻（${who ? who.username : '我'}）：${m.text}`);
      }
      lines.push('');
    }
    const text = lines.join('\n').trim() + '\n';
    res.writeHead(200, {
      'content-type': 'text/plain; charset=utf-8',
      'content-disposition': `attachment; filename="room-${today}.txt"`,
      'content-length': Buffer.byteLength(text),
      ...CORS,
    });
    return res.end(text);
  }));

  // ---- 相册 ----
  on('GET', '/v1/album', guard(async (req, res, { user }) => {
    if (!user.roomId) return json(res, 200, { month: null, days: [] });
    const url = new URL(req.url, 'http://x');
    const today = D.todayIn(TZ);
    const month = url.searchParams.get('month') || today.slice(0, 7);
    const range = monthRange(month);
    if (!range || !D.validDate(range.start)) return fail(res, 422, 'bad_month', 'month 要是 YYYY-MM');
    const days = await repo.daysInMonth(user.roomId, range.start, range.end);
    const out = [];
    for (const d of days) {
      const date = D.toYmd(d.day);
      const [cards, keeps] = await Promise.all([repo.cardsOf(d.id), repo.keepsOf(d.id)]);
      const mine = cards.find((c) => String(c.forUser) === String(user.id));
      const keptByMe = keeps.some((k) => String(k.userId) === String(user.id));
      const age = D.ageDays(date, today);
      out.push({
        date,
        age,
        hasCard: !!mine,
        cardRev: mine ? Number(mine.rev) : null,
        cardStatus: mine ? mine.status || 'ok' : null,
        photoCount: mine && Array.isArray(mine.photos) ? mine.photos.length : 0,
        coverMediaId: mine && Array.isArray(mine.photos) && mine.photos[0] ? mine.photos[0].mediaId : null,
        kept: keeps.length > 0,
        keptByMe,
        canKeep: D.canKeep(age) && !keptByMe,
        canUnkeep: D.canUnkeep(age) && keptByMe,
        closed: d.anchorSeq != null,
      });
    }
    return json(res, 200, { month, days: out });
  }));

  // ---- 一天 ----
  on('GET', '/v1/days/:date', guard(async (req, res, { user, params }) => {
    if (!user.roomId) return fail(res, 409, 'no_room', '还没有房间');
    const date = params.date;
    if (!D.validDate(date)) return fail(res, 422, 'bad_date', '日期要 YYYY-MM-DD');
    const day = await repo.getDay(user.roomId, date);
    if (!day) return json(res, 200, { date, exists: false });
    const age = D.ageDays(date, D.todayIn(TZ));
    const keeps = await repo.keepsOf(day.id);
    const cards = await repo.cardsOf(day.id);
    const moments = await repo.momentsOf(day.id);
    const kept = keeps.length > 0;
    const marks = await repo.marksOf(day.id, user.id);
    // 留过 → 取最详细那版（rev=1）；没留 → 取最新一版
    const mine = cards.filter((c) => c.forUser === user.id);
    const card = kept ? mine.find((c) => c.rev === 1) || mine[0] : mine.slice().sort((a, b) => b.rev - a.rev)[0];
    return json(res, 200, {
      date, exists: true, age, kept,
      closed: day.anchorSeq != null,
      canKeep: D.canKeep(age) && !keeps.some((k) => k.userId === user.id),
      canUnkeep: D.canUnkeep(age) && keeps.some((k) => k.userId === user.id),
      card: card ? { rev: card.rev, text: card.text, photos: card.photos || [], status: card.status || 'ok' } : null,
      // 原文页的小点：只看得到自己标的
      marks: marks.map((m) => ({ id: m.id, messageId: m.messageId, mediaId: m.mediaId, text: m.text })),
      moments, keeps: keeps.map((k) => k.userId),
    });
  }));

  // ---- 特别记忆：完全私人，只看得到自己的 ----
  on('GET', '/v1/days/:date/marks', guard(async (req, res, { user, params }) => {
    if (!user.roomId) return fail(res, 409, 'no_room', '还没有房间');
    if (!D.validDate(params.date)) return fail(res, 422, 'bad_date', '日期要 YYYY-MM-DD');
    const day = await repo.getDay(user.roomId, params.date);
    if (!day) return fail(res, 404, 'no_day', '没有这一天');
    const marks = await repo.marksOf(day.id, user.id);
    return json(res, 200, { date: params.date, marks });
  }));

  on('POST', '/v1/days/:date/marks', guard(async (req, res, { user, params }) => {
    if (!user.roomId) return fail(res, 409, 'no_room', '还没有房间');
    const b = await body(req);
    const messageId = b && b.messageId != null ? Number(b.messageId) : null;
    const text = b && b.text ? String(b.text).trim() : '';
    if (!messageId && !text) return fail(res, 422, 'empty', '要么给 messageId，要么给 text');
    if (text && D.len(text) > 500) return fail(res, 422, 'too_long', '最多 500 字');
    if (text && D.hasControlChars(text)) return fail(res, 422, 'bad_chars', '有控制字符');
    if (!D.validDate(params.date)) return fail(res, 422, 'bad_date', '日期要 YYYY-MM-DD');
    const day = await repo.getDay(user.roomId, params.date);
    if (!day) return fail(res, 404, 'no_day', '没有这一天');
    let msg = null;
    if (messageId) {
      const msgs = await repo.messagesOfDay(day.id);
      msg = msgs.find((m) => String(m.id) === String(messageId)) || null;
      if (!msg) return fail(res, 404, 'no_message', '没有这条消息');
      if (msg.recalledAt) return fail(res, 409, 'recalled', '这条已经撤回了');
    }
    const snapshot = text || (msg ? String(msg.body || '').slice(0, 500) : '');
    const row = await repo.putMark({
      dayId: day.id,
      userId: user.id,
      messageId: messageId || null,
      mediaId: msg ? msg.mediaId || null : null,
      text: snapshot || null,
    });
    return json(res, 201, { ok: true, mark: { id: row.id } });
  }));

  on('DELETE', '/v1/days/:date/marks/:id', guard(async (req, res, { user, params }) => {
    if (!user.roomId) return fail(res, 409, 'no_room', '还没有房间');
    if (!D.validDate(params.date)) return fail(res, 422, 'bad_date', '日期要 YYYY-MM-DD');
    const day = await repo.getDay(user.roomId, params.date);
    if (!day) return fail(res, 404, 'no_day', '没有这一天');
    const ok = await repo.deleteMark(String(params.id), user.id);
    if (!ok) return fail(res, 404, 'no_mark', '没有这条标记');
    return json(res, 200, { ok: true });
  }));

  // 房间时间线：还没收走的消息 + 「留过 / 已收进相册」的日期行，按 seq 排
  on('GET', '/v1/room/timeline', guard(async (req, res, { user }) => {
    if (!user.roomId) return json(res, 200, { items: [] });
    const url = new URL(req.url, 'http://x');
    const rawLimit = url.searchParams.get('limit');
    const limit = rawLimit === null || rawLimit === '' ? 100 : Number(rawLimit);
    if (!Number.isSafeInteger(limit) || limit < 1) return fail(res, 422, 'bad_limit', 'limit 要是正整数');
    const cap = Math.min(limit, 200);

    const msgs = await repo.listMessages(user.roomId, 0, 1000);
    const days = await repo.daysOf(user.roomId);
    const items = [];
    for (const m of msgs) items.push({ type: 'message', seq: m.seq, message: m });
    for (const d of days) {
      if (d.anchorSeq == null) continue;
      const keeps = await repo.keepsOf(d.id);
      items.push({
        type: 'day',
        seq: Number(d.anchorSeq),
        day: D.toYmd(d.day),
        state: keeps.length ? 'kept' : 'archived',
        keptByMe: keeps.some((k) => k.userId === user.id),
      });
    }
    items.sort((a, b) => a.seq - b.seq);
    return json(res, 200, { items: items.slice(-cap) });
  }));

  // 留过的那天才看得到原文（房间已经收走了，原文只从这里回来）
  on('GET', '/v1/days/:date/originals', guard(async (req, res, { user, params }) => {
    const date = params.date;
    if (!D.validDate(date)) return fail(res, 422, 'bad_date', '日期要 YYYY-MM-DD');
    const day = await repo.getDay(user.roomId, date);
    if (!day) return fail(res, 404, 'no_day', '没有这一天');
    const keeps = await repo.keepsOf(day.id);
    const myMarks = await repo.marksOf(day.id, user.id);
    // 留过能看全部原文；只标了特别记忆只能看自己标过的内容（不暴露给对方）
    if (!keeps.length && !myMarks.length) return fail(res, 409, 'not_kept', '这一天没有留过');
    const kept = keeps.length > 0;
    let messages = await repo.messagesOfDay(day.id);
    if (!kept) {
      const markedIds = new Set(myMarks.map((m) => (m.messageId == null ? '' : String(m.messageId))).filter(Boolean));
      messages = messages.filter((m) => markedIds.has(String(m.id)));
    }
    let items = messages.filter((m) => m.kind !== 'card');
    items = await attachQuotes(repo, items);
    items = await attachMarks(repo, user.roomId, user.id, items);
    return json(res, 200, { date, scope: kept ? 'kept' : 'marks', items });
  }));

  on('POST', '/v1/days/:date/keep', guard(async (req, res, { user, params }) => {
    const date = params.date;
    if (!D.validDate(date)) return fail(res, 422, 'bad_date', '日期要 YYYY-MM-DD');
    const age = D.ageDays(date, D.todayIn(TZ));
    if (!D.canKeep(age)) return fail(res, 409, 'window_closed', '这一天现在不能留');
    const day = await repo.getDay(user.roomId, date);
    if (!day) return fail(res, 404, 'no_day', '没有这一天');
    await repo.keep(day.id, user.id);
    // 留的当下就从房间收走：那天在时间线上变成一行「留过」
    const seq = await repo.currentSeq(user.roomId);
    await repo.closeDay(day.id, seq);
    broadcast(user.roomId, { type: 'day', state: 'kept', day: date, seq }, { except: user.id });
    return json(res, 200, { ok: true, kept: true });
  }));

  on('DELETE', '/v1/days/:date/keep', guard(async (req, res, { user, params }) => {
    const date = params.date;
    if (!D.validDate(date)) return fail(res, 422, 'bad_date', '日期要 YYYY-MM-DD');
    const age = D.ageDays(date, D.todayIn(TZ));
    if (!D.canUnkeep(age)) return fail(res, 409, 'locked', '第 21 天后就锁定了');
    const day = await repo.getDay(user.roomId, date);
    if (!day) return fail(res, 404, 'no_day', '没有这一天');
    await repo.unkeep(day.id, user.id);
    // 两个人都撤了：那一天放回房间（还没到期的话）
    const keeps = await repo.keepsOf(day.id);
    if (!keeps.length) {
      await repo.openDay(day.id);
      broadcast(user.roomId, { type: 'day', state: 'open', day: date }, { except: user.id });
    }
    return json(res, 200, { ok: true });
  }));

  on('PUT', '/v1/days/:date/moment', guard(async (req, res, { user, params }) => {
    const b = await body(req);
    const text = (b && b.text ? String(b.text) : '').trim();
    if (!text || !D.visibleText(text)) return fail(res, 422, 'empty', '写一句');
    if (D.len(text) > 60) return fail(res, 422, 'too_long', '最多 60 字');
    if (D.hasControlChars(text)) return fail(res, 422, 'bad_chars', '此刻里有控制字符');
    if (!D.validDate(params.date)) return fail(res, 422, 'bad_date', '日期要 YYYY-MM-DD');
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
      // 先看声明的长度：大包直接 413，不读、不解析。上传接口单独放宽到 10MB。
      const isUpload = req.method === 'POST' && url.pathname === '/v1/media';
      const limit = isUpload ? D.MAX_MEDIA_BYTES : MAX_BODY_BYTES;
      if (Number(req.headers['content-length'] || 0) > limit) {
        return fail(res, 413, 'body_too_large', '请求体太大');
      }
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
      if (e && e.code === 'body_too_large') return fail(res, 413, 'body_too_large', '请求体太大');
      console.error('[api]', e);
      return fail(res, 500, 'internal', '服务器出错了');
    }
  });

  // ---- 定时清理：注销到期 + 21 天原文 ----
  // 起服务先扫一次，之后每小时一次。单实例够用；多实例要换成分发锁。
  async function sweepDeletions() {
    try {
      const cutoff = new Date(Date.now() - DELETE_AFTER_SECONDS * 1000);
      const due = await repo.dueDeletions(cutoff);
      for (const u of due) {
        await repo.softDeleteUser(u.id);
        await repo.revokeUserSessions(u.id, null);
        sseCloseUser(u.id);
        console.log(`[api] 已执行注销：${u.id}`);
      }
    } catch (e) {
      console.error('[api] 注销扫描', e.message);
    }
  }

  // 每日卡 + 21 天清理：
  //   age>=1 的天补 1 / 7 / 14；到 21 天（没人留）先按人压出 rev=21，再删原文。
  //   顺序不能反：原文删了，rev21 就只能是模板。
  //   清理默认 dry-run：不删原文，也不写 rev21（写了等于把这一天提前定型）；
  //   dry-run 时照样补 1/7/14，老数据才不会「一张卡都没有」。
  async function sweepDays() {
    try {
      const today = D.todayIn(TZ);
      const yesterday = D.dateMinusDays(today, 1);
      const due = await repo.daysBefore(yesterday);
      if (!due.length) return;

      const dry = [];
      const budget = { left: CARD_LLM_MAX_PER_RUN };
      const strategy = String(process.env.CARD_STRATEGY || 'ladder').trim();
      const who = (u) => (u && (u.username || String(u.id).slice(0, 6))) || '?';
      let added = 0;
      let upgraded = 0;

      for (const d of due) {
        const day = D.toYmd(d.day);
        const age = D.ageDays(day, today);
        const keeps = await repo.keepsOf(d.id);
        const kept = keeps.length > 0;
        const users = await repo.members(d.roomId);

        if (age >= 21 && !kept && !PURGE_ENABLED) dry.push(day);
        if (!users.length) continue;

        // 该不该在这一轮定型：只有真的要删原文时才写 rev21
        const final = age >= 21 && !kept && PURGE_ENABLED;
        const res = await sweepDayCards(repo, {
          day: { ...d, day },
          age,
          today,
          users,
          final,
          budget,
          write: (args) => {
            const started = Date.now();
            return writeCard({ ...args, budget }).then((r) => {
              const len = [...(r.text || '')].length;
              const codes = r.codes && r.codes.length ? ` codes=${r.codes.join('+')}` : '';
              console.log(`[card] ${day} rev=${args.rev} user=${who(args.user)} strategy=${strategy} len=${len}/${r.L ?? '?'} status=${r.status} source=${r.source}${codes} ${Date.now() - started}ms`);
              return r;
            });
          },
        });
        added += res.sync.created.length;
        upgraded += res.sync.upgraded.length;

        if (res.purged && res.purged.purged) console.log(`[api] 已清理 ${day}`);
      }

      if (added || upgraded) console.log(`[api] 每日卡：新增 ${added}，升级 ${upgraded}`);
      if (budget.left <= 0) console.log('[api] 模型调用次数已用完，剩下的卡下一轮再补');

      if (dry.length) {
        const sample = dry.slice(0, 5).join(', ');
        console.log(`[api] (dry-run) ${dry.length} 天到期待清理：${sample}${dry.length > 5 ? ' …' : ''}`);
      }
    } catch (e) {
      console.error('[api] 清理扫描', e.message);
    }
  }

  // 先开端口再扫描：接了模型后一轮扫描可能几分钟，不能挡着 API 启动
  server.listen(PORT, () => console.log(`[api] http://127.0.0.1:${PORT}`));

  const runSweeps = async () => {
    await sweepDeletions();
    await sweepDays();
  };
  setTimeout(runSweeps, 500);
  setInterval(runSweeps, 60 * 60 * 1000).unref();
}

main().catch((e) => {
  console.error('[api] 启动失败：', e.message);
  process.exit(1);
});