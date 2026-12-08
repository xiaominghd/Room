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
    media: [],
    keeps: [],
    cards: [],
    moments: [],
    marks: [],
    doors: [],
    pushTokens: [],
  };
  let seq = 0;
  const id = () => randomUUID();

  return {
    kind: 'memory',

    // ---- 账号 ----
    async createUser({ phone, passwordHash }) {
      const u = {
        id: id(), phone, passwordHash, roomId: null, slot: null, username: null, lastSeenSeq: 0,
        notificationPrefs: {},
        mustChangePassword: false, tempPasswordExpiresAt: null,
        deletionRequestedAt: null, deletedAt: null,
        createdAt: Date.now(),
      };
      db.users.push(u);
      return u;
    },
    async findUserByPhone(phone) {
      // 注销之后手机号已经释放（null），这里天然查不到
      return db.users.find((u) => u.phone === phone && !u.deletedAt) || null;
    },
    async findUserById(uid) {
      return db.users.find((u) => u.id === uid) || null;
    },
    async setUserRoom(uid, roomId, slot, username) {
      const u = db.users.find((x) => x.id === uid);
      Object.assign(u, { roomId, slot, username, joinedAt: Date.now() });
      return u;
    },
    async leaveEmptyRoom(uid, rid) {
      const members = db.users.filter((u) => u.roomId === rid && !u.deletedAt);
      if (members.length > 1) return false;
      if (db.days.some((d) => d.roomId === rid)) return false;
      if (db.media.some((m) => m.roomId === rid)) return false;
      const u = db.users.find((x) => x.id === uid);
      if (!u) return false;
      Object.assign(u, { roomId: null, slot: null, username: null, joinedAt: null });
      if (!db.users.some((x) => x.roomId === rid)) db.rooms = db.rooms.filter((r) => r.id !== rid);
      return true;
    },
    async setUserName(uid, username) {
      const u = db.users.find((x) => x.id === uid);
      u.username = username;
      return u;
    },
    async getNotificationPrefs(uid) {
      return db.users.find((x) => x.id === uid)?.notificationPrefs || {};
    },
    async setNotificationPrefs(uid, prefs) {
      const u = db.users.find((x) => x.id === uid);
      if (u) u.notificationPrefs = prefs;
      return prefs;
    },
    async savePushToken(uid, token, platform = null) {
      const row = db.pushTokens.find((x) => x.token === token);
      if (row) Object.assign(row, { userId: uid, platform, updatedAt: Date.now() });
      else db.pushTokens.push({ id: id(), userId: uid, token, platform, createdAt: Date.now(), updatedAt: Date.now() });
      return true;
    },
    async pushTokensOfUser(uid) {
      return db.pushTokens.filter((x) => x.userId === uid).map((x) => x.token);
    },
    async touchSeen(uid, s) {
      const u = db.users.find((x) => x.id === uid);
      if (u) u.lastSeenSeq = s;
    },

    // ---- 会话 ----
    async createSession(uid, token) {
      // 单设备：新登录顶掉旧会话（PG 靠 sessions_one_active 保证，这里手动对齐）
      for (const s of db.sessions) {
        if (s.userId === uid && !s.revokedAt) s.revokedAt = Date.now();
      }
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
    async revokeUserSessions(uid, exceptToken = null) {
      for (const s of db.sessions) {
        if (s.userId === uid && !s.revokedAt && s.token !== exceptToken) s.revokedAt = Date.now();
      }
      return true;
    },

    // ---- 凭证 / 改密 ----
    async getPasswordHash(uid) {
      const u = db.users.find((x) => x.id === uid);
      if (!u) return null;
      return {
        passwordHash: u.passwordHash,
        mustChangePassword: !!u.mustChangePassword,
        tempPasswordExpiresAt: u.tempPasswordExpiresAt || null,
      };
    },
    async setTempPassword(uid, passwordHash, expiresAt) {
      const u = db.users.find((x) => x.id === uid);
      Object.assign(u, { passwordHash, mustChangePassword: true, tempPasswordExpiresAt: expiresAt });
      return u;
    },
    async updatePassword(uid, passwordHash) {
      const u = db.users.find((x) => x.id === uid);
      Object.assign(u, { passwordHash, mustChangePassword: false, tempPasswordExpiresAt: null });
      return u;
    },
    async setPhone(uid, phone) {
      const u = db.users.find((x) => x.id === uid);
      if (db.users.some((x) => x.id !== uid && x.phone === phone)) throw new Error('phone_taken');
      u.phone = phone;
      return u;
    },

    // ---- 注销（7 天冷却）----
    async requestDeletion(uid, at = new Date()) {
      const u = db.users.find((x) => x.id === uid);
      if (!u.deletionRequestedAt) u.deletionRequestedAt = at;
      return u.deletionRequestedAt;
    },
    async cancelDeletion(uid) {
      const u = db.users.find((x) => x.id === uid);
      u.deletionRequestedAt = null;
      return true;
    },
    async dueDeletions(cutoff) {
      return db.users.filter(
        (u) => u.deletionRequestedAt && !u.deletedAt && new Date(u.deletionRequestedAt) <= new Date(cutoff),
      );
    },
    async softDeleteUser(uid) {
      const u = db.users.find((x) => x.id === uid);
      if (!u || u.deletedAt) return false;
      // 按 schema 的约定：清凭证、留名字与房间位次（共同相册只读留给对方）
      Object.assign(u, {
        phone: null, passwordHash: '', tempPasswordExpiresAt: null,
        mustChangePassword: false, deletedAt: new Date(),
      });
      return true;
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
      // 只给房间需要的三个字段：整个 user 对象里有 passwordHash / phone，绝不能吐给客户端
      return db.users
        .filter((u) => u.roomId === rid && !u.deletedAt)
        .map((u) => ({ id: u.id, username: u.username, slot: u.slot }));
    },
    async hasDeletedMember(rid) {
      return db.users.some((u) => u.roomId === rid && u.deletedAt);
    },
    async nextSeq(rid) {
      const r = db.rooms.find((x) => x.id === rid);
      r.seqCounter += 1;
      return r.seqCounter;
    },
    async currentSeq(rid) {
      const r = db.rooms.find((x) => x.id === rid);
      return r ? r.seqCounter : 0;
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
      // 留过 / 到期的那天已经收走，房间不再返回；撤回的也不返回
      const closed = new Set(db.days.filter((d) => d.anchorSeq != null).map((d) => d.id));
      return db.messages
        .filter((m) => m.roomId === rid && m.seq > afterSeq && !closed.has(m.dayId) && !m.recalledAt)
        .sort((a, b) => a.seq - b.seq)
        .slice(0, limit)
        .map((m) => {
          const d = db.days.find((x) => x.id === m.dayId);
          return { ...m, day: d && d.day };
        });
    },
    /** 某一天的全部原文（含已收走的；看原文用） */
    async messagesOfDay(dayId) {
      const d = db.days.find((x) => x.id === dayId);
      return db.messages
        .filter((m) => m.dayId === dayId)
        .sort((a, b) => a.seq - b.seq)
        .map((m) => ({ ...m, day: d && d.day }));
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
      const m = db.messages.find((x) => x.id === id);
      if (!m) return null;
      const d = db.days.find((x) => x.id === m.dayId);
      return { ...m, day: d && d.day, anchorSeq: d && d.anchorSeq };
    },
    async recallMessage(id, senderId, now = Date.now()) {
      const m = db.messages.find((x) => x.id === id && x.senderId === senderId);
      if (!m || m.recalledAt) return null;
      // 2 分钟窗口：和 PG 的 SQL 判断对齐，别只在真库上有这条规则
      if (now - new Date(m.createdAt).getTime() > 2 * 60 * 1000) return null;
      Object.assign(m, { body: null, mediaId: null, recalledAt: now });
      return m;
    },

    // ---- 媒体 ----
    async saveMedia(m) {
      const row = {
        id: m.id || id(),
        roomId: m.roomId,
        kind: m.kind,
        width: m.width ?? null,
        height: m.height ?? null,
        voiceSec: m.voiceSec ?? null,
        place: m.place ?? null,
        takenAt: m.takenAt ?? null,
        contentType: m.contentType,
        ext: m.ext,
        bytes: m.bytes,
        thumbBytes: m.thumbBytes || null,
        thumbExt: m.thumbExt || null,
        thumbContentType: m.thumbContentType || null,
        createdAt: Date.now(),
      };
      db.media.push(row);
      return row;
    },
    async getMedia(mid) {
      return db.media.find((m) => m.id === mid) || null;
    },
    async deleteMedia(mid) {
      const before = db.media.length;
      db.media = db.media.filter((m) => m.id !== mid);
      return db.media.length < before;
    },
    /** 哪条消息在用这张图 / 这段语音（取图鉴权靠它） */
    async messageByMedia(mid) {
      return db.messages.find((m) => m.mediaId === mid) || null;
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
    async daysDueForPurge(cutoff) {
      return db.days
        .filter((d) => d.day <= cutoff)
        .sort((a, b) => a.day.localeCompare(b.day))
        .map((d) => ({ id: d.id, roomId: d.roomId, day: d.day }));
    },
    /** 所有 <= cutoff 的天（每日卡要覆盖 1..20 天，不只是到期） */
    async daysBefore(cutoff) {
      return db.days
        .filter((d) => d.day <= cutoff)
        .sort((a, b) => a.day.localeCompare(b.day))
        .map((d) => ({ id: d.id, roomId: d.roomId, day: d.day }));
    },
    async daysInMonth(rid, from, to) {
      return db.days
        .filter((d) => d.roomId === rid && d.day >= from && d.day < to)
        .sort((a, b) => a.day.localeCompare(b.day))
        .map((d) => ({ id: d.id, day: d.day, anchorSeq: d.anchorSeq }));
    },
    /** 把一天收走：在房间时间线上留下一个位置（anchor_seq） */
    async closeDay(dayId, anchorSeq) {
      const d = db.days.find((x) => x.id === dayId);
      if (d && d.anchorSeq == null) d.anchorSeq = anchorSeq;
      return d;
    },
    async openDay(dayId) {
      const d = db.days.find((x) => x.id === dayId);
      if (d) d.anchorSeq = null;
      return d;
    },
    /** 和 PG 的 purge_day() 同一套语义：有人留 → 不动；没人留 → 定型 rev=21 + 删原文 */
    async purgeDay(dayId, cardText = null) {
      const day = db.days.find((d) => d.id === dayId);
      if (!day) return { purged: false, reason: 'no_day' };
      if (db.keeps.some((k) => k.dayId === dayId)) return { purged: false, reason: 'kept' };

      const users = db.users.filter((u) => u.roomId === day.roomId && !u.deletedAt);
      const mediaIds = [...new Set(db.messages
        .filter((m) => m.dayId === dayId && m.mediaId)
        .map((m) => m.mediaId))];
      for (const u of users) {
        const exists = db.cards.some((c) => c.dayId === dayId && c.forUser === u.id && c.rev === 21);
        if (!exists) {
          db.cards.push({
            dayId, forUser: u.id, rev: 21, text: cardText,
            status: cardText ? 'ok' : 'degraded',
          });
        }
      }
      // 只留最终版：旧版卡的正文和 photos 不再保留
      db.cards = db.cards.filter((c) => !(c.dayId === dayId && c.rev !== 21));
      db.messages = db.messages.filter((m) => !(m.dayId === dayId && m.kind !== 'card'));
      // 未被特别记忆或别的消息引用的图，到期一起删；标记图先保留原图
      for (const mid of mediaIds) {
        if (db.marks.some((m) => m.mediaId === mid)) continue;
        if (db.messages.some((m) => m.mediaId === mid)) continue;
        db.media = db.media.filter((m) => m.id !== mid);
      }
      const room = db.rooms.find((r) => r.id === day.roomId);
      if (day.anchorSeq == null) day.anchorSeq = room ? room.seqCounter : 0;
      return { purged: true };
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
      return db.cards
        .filter((c) => c.dayId === dayId)
        .map((c) => ({ ...c, photos: Array.isArray(c.photos) ? c.photos : [] }));
    },
    async putCard({ dayId, forUser, rev, text, photos = null, status = 'ok' }) {
      const old = db.cards.find((c) => c.dayId === dayId && c.forUser === forUser && c.rev === rev);
      if (old) {
        old.text = text;
        old.status = status;
        if (Array.isArray(photos)) old.photos = photos;
        else if (!Array.isArray(old.photos)) old.photos = [];
      } else {
        db.cards.push({ dayId, forUser, rev, text, photos: Array.isArray(photos) ? photos : [], status });
      }
    },

    // ---- 特别记忆（只看得到自己的） ----
    async marksOf(dayId, userId) {
      return db.marks
        .filter((m) => m.dayId === dayId && m.byUser === userId && !m.deletedAt)
        .map((m) => ({
          id: m.id,
          messageId: m.sourceMessageId == null ? null : m.sourceMessageId,
          mediaId: m.mediaId == null ? null : m.mediaId,
          text: m.text == null ? null : m.text,
          createdAt: m.createdAt,
        }));
    },
    async marksForUser(roomId, userId) {
      return db.marks
        .filter((m) => !m.deletedAt && m.sourceMessageId != null && m.byUser === userId)
        .filter((m) => {
          const d = db.days.find((x) => x.id === m.dayId);
          return d && d.roomId === roomId;
        })
        .map((m) => ({ id: m.id, messageId: m.sourceMessageId }));
    },
    async putMark({ dayId, userId, messageId = null, mediaId = null, text = null }) {
      const markId = id();
      db.marks.push({
        id: markId, dayId, byUser: userId, sourceMessageId: messageId, mediaId, text,
        createdAt: Date.now(), deletedAt: null,
      });
      return { id: markId };
    },
    async deleteMark(markId, userId) {
      const m = db.marks.find((x) => x.id === markId && x.byUser === userId);
      if (!m) return false;
      m.deletedAt = Date.now();
      return true;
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
