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
