// 每日卡与压缩：纯规则，不碰数据库。
//
// 产品规则（PRD §4.1/§4.2）：
//   第 1 天：那天的原文收成一张卡（一人一篇）
//   第 7 / 14 天：各压一次，越来越短
//   第 21 天：压最后一次，原文删除；留过的那天停在最详细那版
//
// 这里只放「调度 + 确定性兜底」；交给模型写的那部分在 card-writer.js。
// 兜底文本也必须符合标准：不提图、不数条、不写第一人称——它是用户真的会看到的卡。

import { loadDayImageBlocks, pickDayPhotos, photoLimitFor } from './card-images.js';
import { extractDayFacts } from './card-facts.js';
import { contentUnits, scoreMessage } from './card-select.js';

const DAY_MS = 86400000;

/** 2026-12-03 → 「12 月 3 日」 */
export function dateLabel(day) {
  const [, m, d] = String(day).split('-');
  return `${Number(m)} 月 ${Number(d)} 日`;
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

/**
 * 当天四个目标长度。C 用「选中的文字」算（不是全部消息）——否则刷屏日
 * 会被抬高目标，模型只能凑字。CARD-STANDARD §5。
 * 下限按「一句完整话」定：rev14 装得下「人 + 地点 + 动作 + 一样东西」。
 */
export function cardLengths(messages) {
  const C = contentUnits(messages);
  const L1 = clamp(Math.round(0.45 * C), 16, 320);
  const L7 = clamp(Math.round(0.6 * L1), 16, 180);
  const L14 = clamp(Math.round(0.55 * L7), 14, 90);
  // 12 字是「一行事实」的下限：再短就只能截出半个词
  const L21 = clamp(Math.round(0.4 * L14), 12, 30);
  return { C, L1, L7, L14, L21 };
}

export function lengthFor(rev, lengths) {
  if (rev >= 21) return lengths.L21;
  if (rev >= 14) return lengths.L14;
  if (rev >= 7) return lengths.L7;
  return lengths.L1;
}

export function rangeFor(L) {
  return { min: Math.max(6, Math.round(L * 0.8)), max: Math.round(L * 1.2) };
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

/** 引用原话：引用不计入口吻违规，所以兜底最忠实的写法就是引原话 */
function quote(text, max) {
  const s = clip(text, max);
  return s ? `「${s}」` : '';
}

/** 挑出最值得当「一行事实」的那句（分数最高，同分取早的） */
function bestLine(lines) {
  let best = '';
  let bestScore = -Infinity;
  for (const t of lines) {
    const s = scoreMessage({ body: t });
    if (s > bestScore) { best = t; bestScore = s; }
  }
  return best;
}

// 每一档引一句原话，长度递减；不数条、不提图、不写第一人称。
// 只有 rev21 带日期前缀（标准要求），其余靠卡页标题显示日期。
const QUOTE_CAP = { 1: 64, 7: 40, 14: 24, 21: 16 };

/**
 * 生成一版卡文（确定性兜底）。rev 越大越短；无论多短都至少留一行事实。
 * 不写「N 条」「发了 X 张图」——那是标准里的反例。
 * messages 是那天的原始消息（repo.messagesOfDay 的返回）。
 */
export function buildCardText({ day, messages, rev }) {
  const when = dateLabel(day);
  const { lines, count, images, voices } = collectDay(messages);
  const best = bestLine(lines);

  if (!count) {
    return rev >= 21 ? `${when} · 这一天没有留下话` : '这一天没有留下话。';
  }
  if (!lines.length) {
    // 只有语音：不编造语音内容，也不数条；至少说清楚「只有语音」
    if (voices && !images) {
      return rev >= 21 ? `${when} · 那天有几段语音` : '那天有几段语音，还没有转成文字。';
    }
    // 只有图：不提「图」，也不数条
    return rev >= 21 ? `${when} · 那天没有留下话` : '那天没有留下话。';
  }

  const L = lengthFor(rev, cardLengths(messages));
  const hardCap = rev >= 21 ? QUOTE_CAP[21] : rev >= 14 ? QUOTE_CAP[14] : rev >= 7 ? QUOTE_CAP[7] : QUOTE_CAP[1];
  const cap = Math.max(6, Math.min(L, hardCap));
  // 两个「」也算进这一档的预算，否则 rev14/21 会稳定超一点
  const body = quote(best, Math.max(2, cap - 2));
  return rev >= 21 ? `${when} · ${body}` : body;
}

/**
 * 该压到哪几版（和 domain.targetRev 同口径）。
 * final=false 时不出 21：清理还是 dry-run 的时候，不能把这一天提前定型。
 */
export function revsFor(age, kept, final = true) {
  if (kept) return [1]; // 留过：停在最详细那版，不再压
  const revs = [1];
  if (age >= 7) revs.push(7);
  if (age >= 14) revs.push(14);
  if (final && age >= 21) revs.push(21);
  return revs;
}

/**
 * 把一天缺的卡补齐（一人一篇）；已有的版本不覆盖，但「降级卡」可以升级成 ok。
 * write 由调度器注入（大模型写作器）；不传就用确定性摘要。
 * extract 同理（事实层用的模型调用），默认用 card-facts.js。
 *
 * final=false 时只补到 rev14，不写 rev21——21 版意味着这一天定型，
 * 必须和「删原文」一起发生。
 */
export async function syncDayCards(repo, {
  day, age, today, users, write = null, extract = null, final = true, budget = null,
}) {
  const messages = await repo.messagesOfDay(day.id);
  const keeps = await repo.keepsOf(day.id);
  const kept = keeps.length > 0;
  const existing = await repo.cardsOf(day.id);
  // 已经定型：这一天的卡不再动（day_cards_guard 也会拒绝非 21 版插入）
  if (existing.some((c) => Number(c.rev) >= 21)) {
    return { kept, created: [], upgraded: [], finalized: true };
  }

  const revs = revsFor(age, kept, final);
  const created = [];
  const upgraded = [];
  const written = new Map(); // `${userId}:${rev}` → { text, status }
  let imageBlocks = null;
  const getImages = async () => {
    if (!imageBlocks) imageBlocks = await loadDayImageBlocks(repo, messages);
    return imageBlocks;
  };

  // 事实层：一天抽一次，两个人共用（消息和图片是同一份）。
  // 只有「真的还需要 rev1」时才抽：否则 rev1 已好、只缺 rev7/14 时白调一次模型。
  const strategy = String(process.env.CARD_STRATEGY || 'ladder').trim();
  const needsFirstRevision = users.some((u) => {
    const c = existing.find((x) => String(x.forUser) === String(u.id) && Number(x.rev) === 1);
    return !c || c.status === 'degraded';
  });
  const wantFacts = !!write && strategy !== 'direct'
    && String(process.env.CARD_EXTRACT ?? '1') !== '0'
    && revs.includes(1) && needsFirstRevision;
  let facts = null;
  if (wantFacts) {
    if (budget && budget.left <= 0) {
      facts = null;
    } else {
      const first = users[0];
      const partner = users.find((x) => x.id !== first.id);
      const images = await getImages();
      const doExtract = extract || extractDayFacts;
      facts = await doExtract({
        day: day.day, messages, user: first, images,
        userName: (first && first.username) || '',
        partnerName: (partner && partner.username) || '',
        budget,
      });
    }
  }
  const factsUsable = !!(facts && facts.ok);

  for (const rev of revs) {
    // 两篇共用同一份事实和同一批消息：每一档只写一次，再原样落到两个人。
    // 这样不会为「几乎一样的第二篇」多付一次模型费用。
    const targets = [];
    for (const u of users) {
      const key = `${u.id}:${rev}`;
      const current = written.get(key) || existing.find((c) => c.forUser === u.id && c.rev === rev);
      // 已经有正常卡：跳过；降级卡：再给模型一次机会
      if (current && current.status !== 'degraded') continue;
      targets.push({ u, key, current });
    }
    if (!targets.length) continue;

    const lead = targets[0];
    const prevRev = rev >= 21 ? 14 : rev >= 14 ? 7 : rev >= 7 ? 1 : null;
    const prev = prevRev
      ? written.get(`${lead.u.id}:${prevRev}`) || existing.find((c) => c.forUser === lead.u.id && c.rev === prevRev)
      : null;

    // 有事实时 rev1 不再看图；没有事实就走原文 + 图
    const images = rev === 1 && write && !factsUsable ? await getImages() : [];
    const partner = users.find((x) => x.id !== lead.u.id);
    const result = write
      ? await write({
        day: day.day, rev, messages, user: lead.u, age, dayId: day.id,
        previousText: prev ? prev.text : null,
        previousStatus: prev ? prev.status : 'ok',
        images, facts, strategy,
        userName: lead.u.username || '', partnerName: partner ? partner.username : '',
      })
      : { text: buildCardText({ day: day.day, messages, rev }), status: 'ok' };
    if (!result || !result.text) continue;

    // 每一档存自己那一档的图（6 / 3 / 1 / 0）
    const photos = pickDayPhotos(messages, { max: photoLimitFor(rev) });
    for (const { u, key, current } of targets) {
      // 降级卡不拿降级文覆盖，省一次写
      if (current && current.status === 'degraded' && result.status !== 'ok') continue;
      await repo.putCard({
        dayId: day.id,
        forUser: u.id,
        rev,
        text: result.text,
        photos,
        status: result.status === 'degraded' ? 'degraded' : 'ok',
      });
      written.set(key, { text: result.text, status: result.status });
      const row = {
        userId: u.id,
        rev,
        source: result.source || 'deterministic',
        status: result.status === 'degraded' ? 'degraded' : 'ok',
        codes: result.codes || [],
      };
      if (current) upgraded.push(row);
      else created.push(row);
    }
  }
  return { kept, created, upgraded, finalized: false, facts: factsUsable };
}

/**
 * 扫一天：补卡；到了定型日，无论 sync 是否认为已定型，都再跑一次 purge。
 * purge_day 是幂等的（缺的 rev21 补上、原文再删一次），所以重复调用安全。
 * 这样即使「rev21 写成功、purge 失败」也不会把这一天永久卡在未收尾状态。
 */
export async function sweepDayCards(repo, {
  day, age, today, users, final = false, write = null, extract = null, budget = null,
}) {
  const sync = await syncDayCards(repo, { day, age, today, users, final, write, extract, budget });
  let purged = null;
  if (final) {
    const messages = await repo.messagesOfDay(day.id);
    purged = await repo.purgeDay(day.id, finalCardText(day.day, messages));
  }
  return { sync, purged };
}

/** 给 21 天清理用：原文删掉之后还有一行能看的（兜底，正常由模型先写好 rev21） */
export function finalCardText(day, messages) {
  return buildCardText({ day, messages, rev: 21 });
}

export { DAY_MS };
