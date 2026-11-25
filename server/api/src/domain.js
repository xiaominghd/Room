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

/** 简单校验：房间名 1–12 字 */
export function validRoomName(name) {
  const t = (name || '').trim();
  return t.length > 0 && len(t) <= 12;
}

/** 房间码：6 位，字母+数字，去掉 0/1/I/O/L */
export function validJoinCode(code) {
  return /^[2-9A-Z]{6}$/.test(code || '') && !/[01IOL]/.test(code);
}

/** 手机号 */
export function validPhone(p) {
  return /^1[3-9]\d{9}$/.test(p || '');
}

/** 密码至少 8 位 */
export function validPassword(p) {
  return typeof p === 'string' && len(p) >= 8;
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
