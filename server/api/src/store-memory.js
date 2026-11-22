// 内存实现：把 Repo 的每个方法用数组做一遍。
// 用途：本地跑测试、演示；不落盘，重启就没了。
import { randomUUID } from 'node:crypto';

export function createMemoryRepo() {
  const db = {
    users: [],
    rooms: [],
    sessions: [],
    days: [],
    messages: [],
    keeps: [],
    cards: [],
    moments: [],
    marks: [],
    doors: [],
  };
  let seq = 0;
  const id = () => randomUUID();

  return {
    kind: 'memory',

    // ---- 账号 ----
    async createUser({ phone, passwordHash }) {
      const u = { id: id(), phone, passwordHash, roomId: null, slot: null, username: null, lastSeenSeq: 0, createdAt: Date.now() };
      db.users.push(u);
      return u;
    },
    async findUserByPhone(phone) {
      return db.users.find((u) => u.phone === phone) || null;
    },
    async findUserById(uid) {
      return db.users.find((u) => u.id === uid) || null;
    },
    async setUserRoom(uid, roomId, slot, username) {
      const u = db.users.find((x) => x.id === uid);
      Object.assign(u, { roomId, slot, username, joinedAt: Date.now() });
      return u;
    },
    async setUserName(uid, username) {
      const u = db.users.find((x) => x.id === uid);
      u.username = username;
      return u;
    },
    async touchSeen(uid, s) {
      const u = db.users.find((x) => x.id === uid);
      if (u) u.lastSeenSeq = s;
    },

    // ---- 会话 ----
    async createSession(uid, token) {
      db.sessions.push({ token, userId: uid, revokedAt: null });
      return token;
    },
    async findSession(token) {
      const s = db.sessions.find((x) => x.token === token && !x.revokedAt);
      return s ? { token: s.token, userId: s.userId } : null;
    },
    async revokeSession(token) {
      const s = db.sessions.find((x) => x.token === token);
      if (s) s.revokedAt = Date.now();
    },

    // ---- 房间 ----
    async createRoom({ name, joinCode }) {
      const r = { id: id(), name, joinCode, seqCounter: 0, createdAt: Date.now() };
      db.rooms.push(r);
      return r;
    },
    async getRoom(rid) {
      return db.rooms.find((r) => r.id === rid) || null;
    },
    async findRoomByCode(code) {
      return db.rooms.find((r) => r.joinCode === code) || null;
    },
    async setRoomName(rid, name) {
      const r = db.rooms.find((x) => x.id === rid);
      r.name = name;
      return r;
    },
    async setJoinCode(rid, code) {
      const r = db.rooms.find((x) => x.id === rid);
      r.joinCode = code;
      return r;
    },
    async members(rid) {
      return db.users.filter((u) => u.roomId === rid);
    },
    async nextSeq(rid) {
      const r = db.rooms.find((x) => x.id === rid);
      r.seqCounter += 1;
      return r.seqCounter;
    },

    // ---- 消息 ----
    async insertMessage(m) {
      const msg = { ...m, id: ++seq, createdAt: Date.now() };
      db.messages.push(msg);
      return msg;
    },
    async findByClientId(rid, senderId, clientId) {
      return db.messages.find((m) => m.roomId === rid && m.senderId === senderId && m.clientId === clientId) || null;
    },
    async listMessages(rid, afterSeq, limit) {
      return db.messages
        .filter((m) => m.roomId === rid && m.seq > afterSeq)
        .sort((a, b) => a.seq - b.seq)
        .slice(0, limit);
    },
    async markCardsDelivered(rid, uid) {
      for (const m of db.messages) {
        if (m.roomId === rid && (!uid || m.senderId === uid) && m.kind === 'card' && !m.cardDeliveredAt) {
          m.cardDeliveredAt = Date.now();
        }
      }
      return true;
    },

    async findMessage(id) {
      return db.messages.find((m) => m.id === id) || null;
    },
    async recallMessage(id, senderId) {
      const m = db.messages.find((x) => x.id === id && x.senderId === senderId);
      if (!m) return null;
      Object.assign(m, { body: null, mediaId: null, recalledAt: Date.now() });
      return m;
    },

    // ---- 门 ----
    async closeDoor(rid, uid, line) {
      const d = { id: id(), roomId: rid, byUser: uid, line, closedAt: Date.now(), openedAt: null, keyCardSeq: null };
      db.doors.push(d);
      return d;
    },
    async openDoors(rid) {
      return db.doors.filter((d) => d.roomId === rid && d.openedAt === null);
    },
    async openDoor(rid, uid, cardSeq) {
      // 把这人所有还没开的门都打开（历史脏数据也不留残）
      const list = db.doors.filter((x) => x.roomId === rid && x.byUser === uid && x.openedAt === null);
      if (!list.length) return null;
      for (const d of list) Object.assign(d, { openedAt: Date.now(), keyCardSeq: cardSeq });
      return list[0];
    },

    // ---- 一天 ----
    async ensureDay(rid, day) {
      let d = db.days.find((x) => x.roomId === rid && x.day === day);
      if (!d) {
        d = { id: db.days.length + 1, roomId: rid, day, anchorSeq: null };
        db.days.push(d);
      }
      return d;
    },
    async getDay(rid, day) {
      return db.days.find((x) => x.roomId === rid && x.day === day) || null;
    },
    async daysOf(rid) {
      return db.days.filter((d) => d.roomId === rid).sort((a, b) => a.day.localeCompare(b.day));
    },

    // ---- 留 ----
    async keep(dayId, uid) {
      if (!db.keeps.some((k) => k.dayId === dayId && k.userId === uid)) {
        db.keeps.push({ dayId, userId: uid, createdAt: Date.now() });
      }
      return true;
    },
    async unkeep(dayId, uid) {
      db.keeps = db.keeps.filter((k) => !(k.dayId === dayId && k.userId === uid));
      return true;
    },
    async keepsOf(dayId) {
      return db.keeps.filter((k) => k.dayId === dayId);
    },

    // ---- 日记 ----
    async cardsOf(dayId) {
      return db.cards.filter((c) => c.dayId === dayId);
    },
    async putCard({ dayId, forUser, rev, text, status = 'ok' }) {
      const old = db.cards.find((c) => c.dayId === dayId && c.forUser === forUser && c.rev === rev);
      if (old) Object.assign(old, { text, status });
      else db.cards.push({ dayId, forUser, rev, text, status });
    },

    // ---- 此刻 ----
    async putMoment(dayId, uid, text) {
      const m = db.moments.find((x) => x.dayId === dayId && x.userId === uid);
      if (m) Object.assign(m, { text, updatedAt: Date.now() });
      else db.moments.push({ dayId, userId: uid, text });
    },
    async momentsOf(dayId) {
      return db.moments.filter((m) => m.dayId === dayId);
    },

    // ---- 测试用 ----
    _db: db,
  };
}
