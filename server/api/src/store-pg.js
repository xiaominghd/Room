// Postgres 实现：语句和 server/schema.sql 对得上。
// 需要 `npm i pg`；没有装也能启动（打不开就报一句清楚的话）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// 媒体落本地盘：media 表里只存相对文件名，真字节不进库
const MEDIA_DIR = process.env.MEDIA_DIR || path.join(HERE, '..', 'data', 'media');

const q = (text, values) => ({ text, values });

export async function createPgRepo(connectionString) {
  let pg;
  try {
    pg = await import('pg');
  } catch {
    throw new Error('缺少 pg 依赖：在 server/api 里执行 npm install');
  }
  const pool = new pg.default.Pool({ connectionString, max: 4 });

  const one = async (text, values) => (await pool.query(text, values)).rows[0] || null;
  const many = async (text, values) => (await pool.query(text, values)).rows;

  /** 删 media 行 + 本地文件；没有这行就当已经删过 */
  const deleteMediaRow = async (mid) => {
    const row = await one(
      `delete from media where id=$1 returning orig_key as "origKey", thumb_key as "thumbKey"`, [mid]
    );
    if (!row) return false;
    for (const name of [row.origKey, row.thumbKey]) {
      if (!name) continue;
      try {
        fs.unlinkSync(path.join(MEDIA_DIR, name));
      } catch (e) {
        if (e && e.code !== 'ENOENT') console.error(`[media] 删除文件失败 ${name}: ${e.message}`);
      }
    }
    return true;
  };

  return {
    kind: 'pg',
    pool,

    // ---- 账号 ----
    async createUser({ phone, passwordHash }) {
      return one(
        `insert into users (phone, password_hash) values ($1,$2)
         returning id, phone, room_id as "roomId", slot, username`,
        [phone, passwordHash]
      );
    },
    async findUserByPhone(phone) {
      return one(
        `select id, phone, password_hash as "passwordHash", room_id as "roomId", slot, username,
                deleted_at as "deletedAt", must_change_password as "mustChangePassword",
                deletion_requested_at as "deletionRequestedAt"
         from users where phone = $1 and deleted_at is null`, [phone]
      );
    },
    async findUserById(uid) {
      return one(
        `select id, phone, room_id as "roomId", slot, username, created_at as "createdAt",
                deleted_at as "deletedAt", must_change_password as "mustChangePassword",
                deletion_requested_at as "deletionRequestedAt",
                temp_password_expires_at as "tempPasswordExpiresAt"
         from users where id = $1`, [uid]
      );
    },
    async setUserRoom(uid, roomId, slot, username) {
      return one(
        `update users set room_id=$2, slot=$3, username=$4, joined_at=now()
         where id=$1
         returning id, room_id as "roomId", slot, username`, [uid, roomId, slot, username]
      );
    },
    /** 离开一个还没有任何内容的单人空房；成功后空房会被删除 */
    async leaveEmptyRoom(uid, rid) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const m = await client.query(
          `select count(*)::int as n from users where room_id=$1 and deleted_at is null`, [rid]
        );
        const d = await client.query(`select count(*)::int as n from days where room_id=$1`, [rid]);
        const media = await client.query(`select count(*)::int as n from media where room_id=$1`, [rid]);
        if (m.rows[0].n > 1 || d.rows[0].n > 0 || media.rows[0].n > 0) {
          await client.query('rollback');
          return false;
        }
        await client.query(
          `update users set room_id=null, slot=null, username=null, joined_at=null
           where id=$1 and room_id=$2`, [uid, rid]
        );
        await client.query(
          `delete from rooms where id=$1 and not exists (select 1 from users where room_id=$1)`, [rid]
        );
        await client.query('commit');
        return true;
      } catch (e) {
        await client.query('rollback').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    async setUserName(uid, username) {
      return one(`update users set username=$2 where id=$1 returning id, username`, [uid, username]);
    },
    async getNotificationPrefs(uid) {
      const row = await one(`select notification_prefs as "prefs" from users where id=$1`, [uid]);
      return (row && row.prefs) || {};
    },
    async setNotificationPrefs(uid, prefs) {
      await pool.query(`update users set notification_prefs=$2::jsonb where id=$1`, [uid, JSON.stringify(prefs)]);
      return prefs;
    },
    async savePushToken(uid, token, platform = null) {
      await pool.query(
        `insert into push_tokens (user_id, token, platform)
         values ($1,$2,$3)
         on conflict (token) do update set user_id=excluded.user_id, platform=excluded.platform, updated_at=now()`,
        [uid, token, platform],
      );
      return true;
    },
    async pushTokensOfUser(uid) {
      const rows = await many(`select token from push_tokens where user_id=$1`, [uid]);
      return rows.map((r) => r.token);
    },
    async touchSeen(uid, s) {
      await pool.query(`update users set last_seen_seq = greatest(last_seen_seq, $2) where id=$1`, [uid, s]);
    },

    // ---- 会话（表在 schema 里没有：这里用一张小表，见 README「下一版要补」） ----
    async createSession(uid, token) {
      // 单设备：新登录顶掉旧会话
      await pool.query(`update sessions set revoked_at=now() where user_id=$1 and revoked_at is null`, [uid]);
      await pool.query(`insert into sessions (token, user_id) values ($1,$2)`, [token, uid]);
      return token;
    },
    async findSession(token) {
      const row = await one(
        `select token, user_id as "userId" from sessions
         where token=$1 and revoked_at is null`, [token]
      );
      return row;
    },
    async revokeSession(token) {
      await pool.query(`update sessions set revoked_at=now() where token=$1`, [token]);
    },
    async revokeUserSessions(uid, exceptToken = null) {
      await pool.query(
        `update sessions set revoked_at=now()
         where user_id=$1 and revoked_at is null and ($2::text is null or token <> $2)`,
        [uid, exceptToken]
      );
      return true;
    },

    // ---- 凭证 / 改密 ----
    async getPasswordHash(uid) {
      return one(
        `select password_hash as "passwordHash", must_change_password as "mustChangePassword",
                temp_password_expires_at as "tempPasswordExpiresAt"
         from users where id=$1`, [uid]
      );
    },
    async setTempPassword(uid, passwordHash, expiresAt) {
      return one(
        `update users set password_hash=$2, must_change_password=true, temp_password_expires_at=$3
         where id=$1 returning id`, [uid, passwordHash, expiresAt]
      );
    },
    async updatePassword(uid, passwordHash) {
      return one(
        `update users set password_hash=$2, must_change_password=false, temp_password_expires_at=null
         where id=$1 returning id`, [uid, passwordHash]
      );
    },
    async setPhone(uid, phone) {
      return one(`update users set phone=$2 where id=$1 returning id, phone`, [uid, phone]);
    },

    // ---- 注销（7 天冷却）----
    async requestDeletion(uid, at = new Date()) {
      const row = await one(
        `update users set deletion_requested_at = coalesce(deletion_requested_at, $2)
         where id=$1 returning deletion_requested_at as "requestedAt"`, [uid, at]
      );
      return row && row.requestedAt;
    },
    async cancelDeletion(uid) {
      await pool.query(`update users set deletion_requested_at=null where id=$1`, [uid]);
      return true;
    },
    async dueDeletions(cutoff) {
      return many(
        `select id, username from users
         where deletion_requested_at is not null and deletion_requested_at <= $1 and deleted_at is null`,
        [cutoff]
      );
    },
    async softDeleteUser(uid) {
      // 清凭证、留名字与房间位次：共同相册只读留给对方
      const row = await one(
        `update users set phone=null, password_hash='', temp_password_expires_at=null,
                must_change_password=false, deleted_at=now()
         where id=$1 and deleted_at is null returning id`, [uid]
      );
      return !!row;
    },

    // ---- 房间 ----
    async createRoom({ name, joinCode }) {
      return one(
        `insert into rooms (name, join_code) values ($1,$2)
         returning id, name, join_code as "joinCode", seq_counter as "seqCounter"`, [name, joinCode]
      );
    },
    async getRoom(rid) {
      return one(
        `select id, name, join_code as "joinCode", seq_counter as "seqCounter"
         from rooms where id=$1`, [rid]
      );
    },
    async findRoomByCode(code) {
      return one(
        `select id, name, join_code as "joinCode", seq_counter as "seqCounter"
         from rooms where join_code=$1`, [code]
      );
    },
    async setRoomName(rid, name) {
      return one(`update rooms set name=$2 where id=$1 returning id, name`, [rid, name]);
    },
    async setJoinCode(rid, code) {
      return one(`update rooms set join_code=$2 where id=$1 returning id, join_code as "joinCode"`, [rid, code]);
    },
    async members(rid) {
      return many(
        `select id, username, slot from users
         where room_id=$1 and deleted_at is null order by slot`, [rid]
      );
    },
    async hasDeletedMember(rid) {
      const row = await one(
        `select exists (select 1 from users where room_id=$1 and deleted_at is not null) as "has"`, [rid]
      );
      return !!(row && row.has);
    },
    async nextSeq(rid) {
      const row = await one(`update rooms set seq_counter = seq_counter + 1 where id=$1 returning seq_counter as s`, [rid]);
      return row.s;
    },
    async currentSeq(rid) {
      const row = await one(`select seq_counter as s from rooms where id=$1`, [rid]);
      return row ? Number(row.s) : 0;
    },

    // ---- 消息 ----
    async insertMessage(m) {
      return one(
        `insert into messages (room_id, day_id, seq, sender_id, kind, body, media_id, voice_sec, client_id, quote_id, quote_day)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         returning id, seq, kind, body, media_id as "mediaId", voice_sec as "voiceSec",
                   sender_id as "senderId", quote_id as "quoteId", quote_day as "quoteDay",
                   created_at as "createdAt"`,
        [m.roomId, m.dayId, m.seq, m.senderId, m.kind, m.body || null, m.mediaId || null, m.voiceSec || null,
          m.clientId, m.quoteId || null, m.quoteDay || null]
      );
    },
    async findByClientId(rid, senderId, clientId) {
      return one(
        `select id, seq, kind, body, media_id as "mediaId", voice_sec as "voiceSec",
                sender_id as "senderId", quote_id as "quoteId", quote_day as "quoteDay",
                created_at as "createdAt"
         from messages where room_id=$1 and sender_id=$2 and client_id=$3`, [rid, senderId, clientId]
      );
    },
    async listMessages(rid, afterSeq, limit) {
      // 留过 / 到期的那天已经收走，房间不再返回；撤回的也不返回
      return many(
        `select m.id, m.seq, m.kind, m.body, m.media_id as "mediaId", m.voice_sec as "voiceSec",
                m.sender_id as "senderId", m.recalled_at as "recalledAt",
                m.quote_id as "quoteId", m.quote_day as "quoteDay", d.day as "day",
                m.created_at as "createdAt"
         from messages m
         join days d on d.id = m.day_id
         where m.room_id=$1 and m.seq > $2
           and d.anchor_seq is null and m.recalled_at is null
         order by m.seq asc limit $3`, [rid, afterSeq, limit]
      );
    },
    /** 某一天的全部原文（含已收走的；看原文用） */
    async messagesOfDay(dayId) {
      return many(
        `select m.id, m.seq, m.kind, m.body, m.media_id as "mediaId", m.voice_sec as "voiceSec",
                m.sender_id as "senderId", m.recalled_at as "recalledAt",
                m.quote_id as "quoteId", m.quote_day as "quoteDay", d.day as "day",
                m.created_at as "createdAt"
         from messages m
         join days d on d.id = m.day_id
         where m.day_id=$1 order by m.seq asc`, [dayId]
      );
    },
    async markCardsDelivered(rid, uid) {
      // 卡被取走后让出 messages_door 唯一索引，否则第二次开门永远 500
      await pool.query(
        "update messages set card_delivered_at = now() where room_id=$1 and ($2::uuid is null or sender_id=$2) and kind='card' and card_delivered_at is null",
        [rid, uid]
      );
      return true;
    },

    async findMessage(id) {
      return one(
        `select m.id, m.seq, m.room_id as "roomId", m.day_id as "dayId", m.sender_id as "senderId",
                m.kind, m.body, m.recalled_at as "recalledAt",
                m.quote_id as "quoteId", m.quote_day as "quoteDay",
                d.day, d.anchor_seq as "anchorSeq"
         from messages m
         join days d on d.id = m.day_id
         where m.id=$1`, [id]
      );
    },
    async recallMessage(id, senderId) {
      return one(
        `update messages set recalled_at=now(), body=null, media_id=null
         where id=$1 and sender_id=$2 and recalled_at is null
           and now() - created_at <= interval '120 seconds'
         returning id`, [id, senderId]
      );
    },

    // ---- 媒体 ----
    async saveMedia(m) {
      const mid = m.id || randomUUID();
      const fileName = `${mid}.${m.ext}`;
      fs.mkdirSync(MEDIA_DIR, { recursive: true });
      fs.writeFileSync(path.join(MEDIA_DIR, fileName), m.bytes);
      let thumbName = null;
      if (m.thumbBytes) {
        thumbName = `${mid}-thumb.${m.thumbExt || 'jpg'}`;
        fs.writeFileSync(path.join(MEDIA_DIR, thumbName), m.thumbBytes);
      }
      const row = await one(
        `insert into media (id, room_id, kind, width, height, place, taken_at, orig_key, thumb_key)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         returning id, kind, width, height`,
        [mid, m.roomId, m.kind, m.width ?? null, m.height ?? null, m.place ?? null,
          m.takenAt ?? null, fileName, thumbName]
      );
      return { ...row, voiceSec: m.voiceSec ?? null, contentType: m.contentType, ext: m.ext };
    },
    async getMedia(mid) {
      const row = await one(
        `select id, room_id as "roomId", kind, orig_key as "origKey", thumb_key as "thumbKey"
         from media where id=$1`, [mid]
      );
      if (!row) return null;
      const ext = String(row.origKey).split('.').pop();
      let bytes;
      try {
        bytes = fs.readFileSync(path.join(MEDIA_DIR, row.origKey));
      } catch {
        return null; // 文件不在了（被清过）：当没有
      }
      let thumbBytes = null;
      if (row.thumbKey) {
        try { thumbBytes = fs.readFileSync(path.join(MEDIA_DIR, row.thumbKey)); } catch {}
      }
      return { ...row, ext, bytes, thumbBytes };
    },
    async deleteMedia(mid) {
      return deleteMediaRow(mid);
    },
    async messageByMedia(mid) {
      return one(
        `select id, room_id as "roomId", sender_id as "senderId", kind,
                recalled_at as "recalledAt"
         from messages where media_id=$1 order by id desc limit 1`, [mid]
      );
    },

    // ---- 门 ----
    async closeDoor(rid, uid, line) {
      return one(
        `insert into door_closures (room_id, by_user, line) values ($1,$2,$3)
         returning id, line, closed_at as "closedAt"`, [rid, uid, line]
      );
    },
    async openDoors(rid) {
      return many(
        `select id, by_user as "byUser", line, closed_at as "closedAt"
         from door_closures where room_id=$1 and opened_at is null`, [rid]
      );
    },
    async openDoor(rid, uid, cardSeq) {
      return one(
        `update door_closures set opened_at=now(), key_card_seq=$3
         where room_id=$1 and by_user=$2 and opened_at is null
         returning id`, [rid, uid, cardSeq]
      );
    },

    // ---- 一天 ----
    async ensureDay(rid, day) {
      return one(
        `insert into days (room_id, day) values ($1,$2)
         on conflict (room_id, day) do update set day = excluded.day
         returning id, day, anchor_seq as "anchorSeq"`, [rid, day]
      );
    },
    async getDay(rid, day) {
      return one(`select id, day, anchor_seq as "anchorSeq" from days where room_id=$1 and day=$2`, [rid, day]);
    },
    async daysOf(rid) {
      return many(`select id, day, anchor_seq as "anchorSeq" from days where room_id=$1 order by day`, [rid]);
    },
    async daysDueForPurge(cutoff) {
      return many(
        `select id, room_id as "roomId", day from days where day <= $1 order by day`, [cutoff]
      );
    },
    async daysBefore(cutoff) {
      return many(
        `select id, room_id as "roomId", day from days where day <= $1 order by day`, [cutoff]
      );
    },
    async daysInMonth(rid, from, to) {
      return many(
        `select id, day, anchor_seq as "anchorSeq" from days
         where room_id=$1 and day >= $2 and day < $3 order by day`,
        [rid, from, to]
      );
    },
    /** 直接调 schema 里的 purge_day：有人留不动，没人留定型 + 删原文 */
    async purgeDay(dayId, cardText = null) {
      // 原文删掉之前先记下这一天的媒体；特别记忆还引用着的图不能删
      const mediaRows = await many(
        `select distinct media_id as id from messages where day_id=$1 and media_id is not null`, [dayId]
      );
      const markedRows = await many(
        `select distinct media_id as id from day_marks where day_id=$1 and media_id is not null`, [dayId]
      );
      const marked = new Set(markedRows.map((r) => r.id));

      await pool.query(`select purge_day($1, $2)`, [dayId, cardText]);
      // purge_day 可能因为并发「留」提前返回；这时不能删媒体
      const kept = await one(`select 1 from day_keeps where day_id=$1 limit 1`, [dayId]);
      if (kept) return { purged: false, reason: 'kept' };

      // 到期那天要在房间里留一行：位置取房间当前水位
      await pool.query(
        `update days set anchor_seq = coalesce(anchor_seq, (select seq_counter from rooms r where r.id = days.room_id))
         where id=$1`, [dayId]
      );

      // 只删这一天、且没有被别的消息/特别记忆引用的图；标记图暂不缩略，先保留原图
      for (const { id } of mediaRows) {
        if (!id || marked.has(id)) continue;
        const usedByMessage = await one(`select 1 from messages where media_id=$1 limit 1`, [id]);
        if (usedByMessage) continue;
        const usedByMark = await one(`select 1 from day_marks where media_id=$1 limit 1`, [id]);
        if (usedByMark) continue;
        await deleteMediaRow(id);
      }
      return { purged: true };
    },
    /** 留过的当天把这一天收走：在时间线上留一个位置 */
    async closeDay(dayId, anchorSeq) {
      await pool.query(`update days set anchor_seq = coalesce(anchor_seq, $2) where id=$1`, [dayId, anchorSeq]);
      return true;
    },
    async openDay(dayId) {
      await pool.query(`update days set anchor_seq = null where id=$1`, [dayId]);
      return true;
    },

    // ---- 留 ----
    async keep(dayId, uid) {
      await pool.query(`insert into day_keeps (day_id, user_id) values ($1,$2) on conflict do nothing`, [dayId, uid]);
      return true;
    },
    async unkeep(dayId, uid) {
      await pool.query(`delete from day_keeps where day_id=$1 and user_id=$2`, [dayId, uid]);
      return true;
    },
    async keepsOf(dayId) {
      return many(`select user_id as "userId" from day_keeps where day_id=$1`, [dayId]);
    },

    // ---- 日记 ----
    async cardsOf(dayId) {
      return many(
        `select for_user as "forUser", rev, text, coalesce(photos, '[]'::jsonb) as photos, status
         from day_cards where day_id=$1 order by rev`, [dayId]
      );
    },
    async putCard({ dayId, forUser, rev, text, photos = null, status = 'ok' }) {
      await pool.query(
        `insert into day_cards (day_id, for_user, rev, text, photos, status)
         values ($1,$2,$3,$4,coalesce($5::jsonb,'[]'::jsonb),$6)
         on conflict (day_id, for_user, rev) do update
           set text = excluded.text,
               photos = case when $5::jsonb is null then day_cards.photos else excluded.photos end,
               status = excluded.status`,
        [dayId, forUser, rev, text, photos ? JSON.stringify(photos) : null, status]
      );
    },

    // ---- 特别记忆（只看得到自己的） ----
    async marksOf(dayId, userId) {
      return many(
        `select id, source_message_id as "messageId", media_id as "mediaId", text, created_at as "createdAt"
         from day_marks
         where day_id=$1 and by_user=$2 and deleted_at is null
         order by created_at`, [dayId, userId]
      );
    },
    async marksForUser(roomId, userId) {
      return many(
        `select m.id, m.source_message_id as "messageId"
         from day_marks m
         join days d on d.id = m.day_id
         where d.room_id=$1 and m.by_user=$2
           and m.deleted_at is null and m.source_message_id is not null`,
        [roomId, userId]
      );
    },
    async putMark({ dayId, userId, messageId = null, mediaId = null, text = null }) {
      // 同一条消息每个人只能有一条有效标记（marks_one_per_person）
      return one(
        `insert into day_marks (day_id, by_user, source_message_id, media_id, text)
         values ($1,$2,$3,$4,$5)
         on conflict (source_message_id, by_user) where source_message_id is not null and deleted_at is null
         do update set text = excluded.text
         returning id`, [dayId, userId, messageId, mediaId, text]
      );
    },
    async deleteMark(markId, userId) {
      const row = await one(
        `update day_marks set deleted_at = now()
         where id=$1 and by_user=$2 and deleted_at is null
         returning id`, [markId, userId]
      );
      return !!row;
    },

    // ---- 此刻 ----
    async putMoment(dayId, uid, text) {
      await pool.query(
        `insert into day_moments (day_id, user_id, text) values ($1,$2,$3)
         on conflict (day_id, user_id) do update set text = excluded.text, updated_at = now()`,
        [dayId, uid, text]
      );
    },
    async momentsOf(dayId) {
      return many(`select user_id as "userId", text from day_moments where day_id=$1`, [dayId]);
    },
  };
}
