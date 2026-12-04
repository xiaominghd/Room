// 产品规则里跟「时间」有关的那几条，都放这儿。
// 原则：全库只有一个地方把「现在」变成「房间里的一天」。

/** 房间时区里的「今天」，返回 YYYY-MM-DD */
export function todayIn(tz = 'Asia/Shanghai', now = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(now);
}

/** 两个 YYYY-MM-DD 之间差几天 */
export function daysBetween(from, to) {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86400000);
}

/** 某一天到今天几天了 */
export function ageDays(day, today) {
  return daysBetween(day, today);
}

/** 从 YYYY-MM-DD 往前推 n 天（给「到期日」算截止线） */
export function dateMinusDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/** 该不该进「21 天清除」：到期当天就清 */
export function shouldPurge(age) {
  return age >= 21;
}

/** 把 date 列（PG 会回来成 Date）统一成 YYYY-MM-DD */
export function toYmd(v) {
  if (typeof v === 'string') return v.slice(0, 10);
  const dt = new Date(v);
  const p = (n) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}

/** 能不能留：第 1 天到第 20 天（窗口 [D+1, D+21)） */
export function canKeep(age) {
  return age >= 1 && age < 21;
}

/** 能不能取消留：同一窗口 */
export function canUnkeep(age) {
  return age >= 1 && age < 21;
}

/** 该不该压这一版：第 7、14、21 天 */
export function targetRev(age) {
  if (age >= 21) return 21;
  if (age >= 14) return 14;
  if (age >= 7) return 7;
  if (age >= 1) return 1;
  return 0;
}

/** 文字长度（按字符算，不按字节） */
export function len(s) {
  return [...(s || '')].length;
}

/** 控制字符：Postgres 的 text 不接受 0x00，其它 C0 也没理由出现在正文里。
 *  换行 / 制表 / 回车放行（客户端可能带过来）。 */
export function hasControlChars(s) {
  return /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(String(s || ''));
}

// 零宽字符、方向控制符、BOM：trim() 不认它们，但它们「看起来什么都没有」
const ZERO_WIDTH = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/g;

/** 去掉零宽字符后还剩什么：只剩这些字符等于没说 */
export function visibleText(s) {
  return String(s || '').replace(ZERO_WIDTH, '').trim();
}

/** 真实存在的日历日：不接受 2026-02-31 / 2026-13-45 */
export function validDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  if (y < 1970 || y > 9999) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** clientId：客户端生成，1–64 个字符（UUID 36 位；PG 唯一索引单行上限约 2704 字节） */
export function validClientId(s) {
  return typeof s === 'string' && s.length >= 1 && len(s) <= 64;
}

/** quoteId：不引用返回 true；引用则必须是正整数 */
export function validQuoteId(v) {
  if (v === undefined || v === null) return true;
  return Number.isSafeInteger(Number(v)) && Number(v) > 0;
}

// ---- 默认显示名 ----
// 房间内名字要唯一（schema 的 users_name 唯一索引）；池子只有 8 个，用完就加序号。
export const NAME_POOL = ['小满', '青禾', '南风', '白露', '阿灯', '小岛', '北岸', '麦子'];

/** 从池子里挑一个这间房还没人用的名字；round>0 时直接加序号（给唯一冲突重试用） */
export function pickName(taken = [], round = 0) {
  const used = new Set((taken || []).map((n) => String(n || '').trim().toLowerCase()));
  const free = NAME_POOL.filter((n) => !used.has(n.toLowerCase()));
  if (round === 0 && free.length) return free[Math.floor(Math.random() * free.length)];
  const base = free[0] || NAME_POOL[0];
  const roomForSuffix = Math.max(1, 5 - len(base)); // 名字总长不超过 5
  for (let i = 2 + round; ; i += 1) {
    const candidate = `${base}${String(i).slice(-roomForSuffix)}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

/** 简单校验：房间名 1–12 字（只接受字符串；数字/对象不该把 trim 打崩） */
export function validRoomName(name) {
  if (typeof name !== 'string') return false;
  const t = name.trim();
  return t.length > 0 && len(t) <= 12;
}

/** 用户名（卡里会用到）：1–5 个字符，不能有空白/控制字符 */
export function validUserName(name) {
  if (typeof name !== 'string') return false;
  const t = name.trim();
  if (!t || len(t) > 5) return false;
  if (/\s/.test(t)) return false;
  return true;
}

/** 房间码：6 位，字母+数字，去掉 0/1/I/O/L */
export function validJoinCode(code) {
  return /^[2-9A-Z]{6}$/.test(code || '') && !/[01IOL]/.test(code);
}

/** 手机号（只收字符串：数字 13680000001 不该被正则 coerce 成合法号） */
export function validPhone(p) {
  return typeof p === 'string' && /^1[3-9]\d{9}$/.test(p);
}

/** 密码至少 8 位，且不能全是空白 */
export function validPassword(p) {
  return typeof p === 'string' && len(p) >= 8 && /\S/.test(p);
}

// ---- 账号：注销冷却 ----
// 注销不是立刻执行：申请之后 7 天内登录一次就能撤销，7 天后才真正删掉身份。
export const DELETE_AFTER_SECONDS = 7 * 24 * 60 * 60;
export const TEMP_PASSWORD_HOURS = 24;

/** 申请注销之后，什么时候执行 */
export function deletionDeadline(requestedAt, seconds = DELETE_AFTER_SECONDS) {
  return new Date(new Date(requestedAt).getTime() + seconds * 1000);
}

/** 到点没有：到点就该删 */
export function isDeletionDue(requestedAt, now = new Date(), seconds = DELETE_AFTER_SECONDS) {
  if (!requestedAt) return false;
  return new Date(requestedAt).getTime() + seconds * 1000 <= now.getTime();
}

/** 还剩几天（向上取整，到点给 0） */
export function deletionDaysLeft(requestedAt, now = new Date(), seconds = DELETE_AFTER_SECONDS) {
  const ms = new Date(requestedAt).getTime() + seconds * 1000 - now.getTime();
  return ms <= 0 ? 0 : Math.ceil(ms / 86400000);
}

/** 临时密码什么时候过期 */
export function tempPasswordExpiry(now = new Date(), hours = TEMP_PASSWORD_HOURS) {
  return new Date(now.getTime() + hours * 3600 * 1000);
}

/** 手机号打码：138****8000（只在返回值里用，不落库） */
export function maskPhone(p) {
  const s = String(p || '');
  return s.length === 11 ? `${s.slice(0, 3)}****${s.slice(7)}` : s;
}

// ---- 媒体（图片 / 语音）----
// 图片客户端压到长边 1600 再传；语音单条 ≤60 秒。服务端只做上限与格式白名单。
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_VOICE_BYTES = 5 * 1024 * 1024;
export const MAX_MEDIA_BYTES = Math.max(MAX_IMAGE_BYTES, MAX_VOICE_BYTES);

export const IMAGE_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
export const VOICE_TYPES = {
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/mpeg': 'mp3',
};

const TYPE_BY_EXT = {
  jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  m4a: 'audio/mp4', aac: 'audio/aac', mp3: 'audio/mpeg',
};

/** 存的是扩展名，取回来要还原成 content-type */
export function typeFromExt(ext) {
  return TYPE_BY_EXT[String(ext || '').toLowerCase()] || 'application/octet-stream';
}

export function validMediaKind(k) {
  return k === 'image' || k === 'voice';
}

/** 语音秒数：1–60 的整数 */
export function validVoiceSec(n) {
  return Number.isInteger(n) && n >= 1 && n <= 60;
}

/** uuid（media id）：先验形状再查库，别把非法 uuid 交给 PG 去 22P02 */
export function validUuid(s) {
  return typeof s === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}
