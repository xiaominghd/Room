// 每日卡与压缩：纯规则，不碰数据库。
//
// 产品规则（PRD §4.1/§4.2）：
//   第 1 天：那天的原文收成一张卡（一人一篇）
//   第 7 / 14 天：各压一次，越来越短
//   第 21 天：压最后一次，原文删除；留过的那天停在最详细那版
// 现在没有 AI：用确定性摘要兜底（文字取原句、图片/语音给数量），
// 以后接模型时只换 buildCardText 的实现，调度和存储不动。

import { loadDayImageBlocks } from './card-images.js';

const DAY_MS = 86400000;

/** 2026-12-03 → 「12 月 3 日」 */
export function dateLabel(day) {
  const [, m, d] = String(day).split('-');
  return `${Number(m)} 月 ${Number(d)} 日`;
}

function clip(text, max) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** 从一天的消息里抽出能写进卡的东西 */
export function collectDay(messages) {
  const list = Array.isArray(messages) ? messages : [];
  const lines = [];
  let images = 0;
  let voices = 0;
  for (const m of list) {
    if (!m || m.recalledAt) continue;
    if (m.kind === 'image') images += 1;
    else if (m.kind === 'voice') voices += 1;
    else if (m.kind === 'text' && m.body && String(m.body).trim()) lines.push(String(m.body).trim());
  }
  return { lines, images, voices, count: lines.length + images + voices };
}

function mediaNote(images, voices) {
  const parts = [];
  if (images) parts.push(`${images} 张图`);
  if (voices) parts.push(`${voices} 段语音`);
  return parts.length ? parts.join('、') : '';
}

/**
 * 生成一版卡文。rev 越大越短；无论多短都至少留一行事实。
 * messages 是那天的原始消息（repo.messagesOfDay 的返回）。
 */
export function buildCardText({ day, messages, rev }) {
  const when = dateLabel(day);
  const { lines, images, voices, count } = collectDay(messages);
  const media = mediaNote(images, voices);

  if (rev >= 21) {
    if (!count) return `${when} · 这一天没有留下话`;
    return `${when} · ${count} 条${media ? `（${media}）` : ''}`;
  }

  if (rev >= 14) {
    if (!count) return `${when} · 没有留下话`;
    return `${when} · 说了 ${lines.length} 句${media ? `，${media}` : ''}`;
  }

  if (rev >= 7) {
    if (!count) return `${when}。这一天没有留下话。`;
    const first = lines[0] ? `「${clip(lines[0], 24)}」` : '';
    return `${when}。${first}共 ${count} 条${media ? `，${media}` : ''}。`;
  }

  // rev = 1：最详细的一版
  if (!count) return `${when}。这一天没有留下话。`;
  const picked = lines.slice(0, 3).map((t) => `「${clip(t, 32)}」`);
  let text = `${when}。${picked.join('')}`;
  if (lines.length > picked.length) text += `还有 ${lines.length - picked.length} 句。`;
  if (media) text += `发了 ${media}。`;
  return text;
}

/** 该不该压到这一版（和 domain.targetRev 同口径，但这里只管卡的档位） */
export function revsFor(age, kept) {
  if (kept) return [1]; // 留过：停在最详细那版，不再压
  const revs = [1];
  if (age >= 7) revs.push(7);
  if (age >= 14) revs.push(14);
  return revs;
}

/**
 * 把一天缺的卡补齐（一人一篇）；已有的版本不覆盖，但「降级卡」可以升级成 ok。
 * write 由调度器注入（大模型写作器）；不传就用确定性摘要。
 * ladder 模式下会把上一档正文传给 write，保证逐级压缩。
 */
export async function syncDayCards(repo, { day, age, today, users, write = null }) {
  const messages = await repo.messagesOfDay(day.id);
  const keeps = await repo.keepsOf(day.id);
  const kept = keeps.length > 0;
  const existing = await repo.cardsOf(day.id);
  const revs = revsFor(age, kept);
  const created = [];
  const upgraded = [];
  const written = new Map(); // `${userId}:${rev}` → { text, status }
  let imageBlocks = null;
  const getImages = async () => {
    if (!imageBlocks) imageBlocks = await loadDayImageBlocks(repo, messages);
    return imageBlocks;
  };

  for (const rev of revs) {
    for (const u of users) {
      const key = `${u.id}:${rev}`;
      const current = written.get(key) || existing.find((c) => c.forUser === u.id && c.rev === rev);
      // 已经有正常卡：跳过；降级卡：再给模型一次机会
      if (current && current.status !== 'degraded') continue;

      const prevRev = rev >= 21 ? 14 : rev >= 14 ? 7 : rev >= 7 ? 1 : null;
      const prev = prevRev
        ? written.get(`${u.id}:${prevRev}`) || existing.find((c) => c.forUser === u.id && c.rev === prevRev)
        : null;

      // 图片只进最详细的一版；后几档压上一版文字
      const images = rev === 1 && write ? await getImages() : [];
      const partner = users.find((x) => x.id !== u.id);
      const result = write
        ? await write({
          day: day.day, rev, messages, user: u, age, dayId: day.id,
          previousText: prev ? prev.text : null, images,
          userName: u.username || '', partnerName: partner ? partner.username : '',
        })
        : { text: buildCardText({ day: day.day, messages, rev }), status: 'ok' };
      if (!result || !result.text) continue;
      // 降级卡不拿降级文覆盖，省一次写
      if (current && current.status === 'degraded' && result.status !== 'ok') continue;

      await repo.putCard({
        dayId: day.id,
        forUser: u.id,
        rev,
        text: result.text,
        status: result.status === 'degraded' ? 'degraded' : 'ok',
      });
      written.set(key, { text: result.text, status: result.status });
      const row = { userId: u.id, rev, source: result.source || 'deterministic' };
      if (current) upgraded.push(row);
      else created.push(row);
    }
  }
  return { kept, created, upgraded };
}

/** 给 21 天清理用的最后一版文字（purge_day 会把它写进 rev=21） */
export function finalCardText(day, messages) {
  return buildCardText({ day, messages, rev: 21 });
}

export { DAY_MS };
