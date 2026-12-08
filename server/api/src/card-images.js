// 选图 + 把图片读成模型能吃的 image_url 块。
//
// 选图规则（CARD-ALGORITHM §3 的落地版，尽量简单可测）：
//   - 只取 kind=image、未撤回、有 mediaId 的消息
//   - 相邻消息间隔 > 30 分钟算一个新会话（一天通常 2–4 段）
//   - 同一会话里连拍（间隔 ≤ 2 分钟）合成一个簇，只留第一张
//   - 有文字：每会话最多 2 张，不够 max 再按分数补齐；只有图片：每会话只取 1 张
//   - 排序后按时间升序编号，返回 [{ mediaId, order }]
//
// 特别记忆不进卡，也不参与选图；标记只在原文页打点。
//
// 读字节时的限制（防止请求体超限）：
//   - 最多 CARD_MAX_IMAGES 张（默认 6），单张 4MiB、总量 8MiB
//   - detail=low：判断「画面里有什么」够用，token 更省
//   - 读不到文件就跳过，不让一张坏图拖垮整张卡

import { scoreMessage } from './card-select.js';

const MIME = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
};

const MAX_IMAGES = Number(process.env.CARD_MAX_IMAGES || 6);
const MAX_ONE_BYTES = Number(process.env.CARD_IMAGE_MAX_BYTES || 4 * 1024 * 1024);
// base64 会再放大约 1.33 倍；总量压到 8MiB，避免一次请求把模型接口打爆
const MAX_TOTAL_BYTES = Number(process.env.CARD_IMAGES_TOTAL_BYTES || 8 * 1024 * 1024);

const SESSION_GAP_MS = 30 * 60 * 1000;
const BURST_GAP_MS = 2 * 60 * 1000;
const WINDOW_MS = 10 * 60 * 1000;
const REPLY_MS = 2 * 60 * 1000;
const PER_SESSION = 2;

function timeOf(m) {
  const raw = m && (m.createdAt || m.created_at);
  if (!raw) return null;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : null;
}

/** 每个簇的分：窗口内文字密度 + 选句分 + 有没有人接话 */
function scoreClusters(messages, clusters) {
  const texts = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && !m.recalledAt && m.kind === 'text' && String(m.body || '').trim())
    .map((m) => ({ t: timeOf(m), score: scoreMessage(m) }));
  for (const c of clusters) {
    const t = c.t;
    if (t == null) { c.rank = 0; continue; }
    let density = 0;
    let talk = 0;
    for (const x of texts) {
      if (x.t == null) continue;
      if (Math.abs(x.t - t) <= WINDOW_MS) { density += 1; talk += Math.max(0, x.score); }
    }
    const reply = texts.some((x) => x.t != null && x.t > t && x.t - t <= REPLY_MS) ? 2 : 0;
    c.rank = density * 2 + talk + reply;
  }
}

/**
 * 选出这一天要展示/要发给模型的图。
 * @returns {Array<{mediaId:string, order:number}>}
 */
export function pickDayPhotos(messages, { max = MAX_IMAGES, markIds = [] } = {}) {
  const cap = Math.max(0, Number(max) || 0);
  const list = Array.isArray(messages) ? messages : [];
  const marks = new Set(Array.isArray(markIds) ? markIds.filter(Boolean) : []);

  const items = [];
  list.forEach((m, i) => {
    if (!m || m.recalledAt || m.kind !== 'image' || !m.mediaId) return;
    items.push({ mediaId: m.mediaId, t: timeOf(m), seq: Number(m.seq) || i, mark: marks.has(m.mediaId) });
  });
  if (!items.length || !cap) return [];

  // 1) 切会话
  const sessions = [];
  let cur = null;
  for (const it of items) {
    const gap = cur && cur.lastT != null && it.t != null ? it.t - cur.lastT : null;
    if (!cur || (gap != null && gap > SESSION_GAP_MS)) {
      cur = { index: sessions.length, lastT: it.t, items: [] };
      sessions.push(cur);
    }
    cur.items.push(it);
    if (it.t != null) cur.lastT = it.t;
  }

  // 2) 连拍合并成簇（同会话、相邻 ≤2 分钟只留第一张）
  const clusters = [];
  for (const s of sessions) {
    let c = null;
    for (const it of s.items) {
      const burst = c && c.lastT != null && it.t != null && it.t - c.lastT <= BURST_GAP_MS;
      if (!c || !burst) {
        c = { session: s.index, mediaId: it.mediaId, t: it.t, seq: it.seq, mark: it.mark, lastT: it.t };
        clusters.push(c);
      } else {
        c.lastT = it.t != null ? it.t : c.lastT;
      }
    }
  }
  scoreClusters(list, clusters);

  // 3) 特别记忆图全部保留，不占普通名额
  const marked = clusters.filter((c) => c.mark);
  const normal = clusters.filter((c) => !c.mark).sort((a, b) => a.seq - b.seq);
  const picked = marked.map((c) => c.mediaId);
  const taken = new Set(picked);

  // 4) 普通图：按会话轮转。有文字时每会话最多 2 张；
  //    只有图片的一天每会话只取 1 张（CARD-ALGORITHM §3），不拿补齐把同一会话的连拍又拉回来。
  const hasText = list.some((m) => m && !m.recalledAt && m.kind === 'text' && String(m.body || '').trim());
  const perSession = hasText ? PER_SESSION : 1;
  const bySession = new Map();
  for (const c of normal) {
    if (!bySession.has(c.session)) bySession.set(c.session, []);
    bySession.get(c.session).push(c);
  }
  for (const arr of bySession.values()) arr.sort((a, b) => b.rank - a.rank || a.seq - b.seq);
  const sessionOrder = [...bySession.keys()].sort((a, b) => a - b);
  for (let round = 0; round < perSession && picked.length < cap; round += 1) {
    for (const s of sessionOrder) {
      if (picked.length >= cap) break;
      const c = bySession.get(s)[round];
      if (c && !taken.has(c.mediaId)) { taken.add(c.mediaId); picked.push(c.mediaId); }
    }
  }
  // 5) 有文字的日子还没到 cap：按分数补齐（一天只有一个会话时，轮转只给 2 张）
  if (hasText && picked.length < cap) {
    const rest = normal
      .filter((c) => !taken.has(c.mediaId))
      .sort((a, b) => b.rank - a.rank || a.seq - b.seq);
    for (const c of rest) {
      if (picked.length >= cap) break;
      taken.add(c.mediaId);
      picked.push(c.mediaId);
    }
  }

  // 6) 按时间升序编号
  const seqOf = new Map(items.map((it) => [it.mediaId, it.seq]));
  const unique = [...new Set(picked)];
  const ordered = unique.length > 1
    ? [...unique].sort((a, b) => (seqOf.get(a) ?? 0) - (seqOf.get(b) ?? 0))
    : unique;
  return ordered.map((mediaId, i) => ({ mediaId, order: i + 1 }));
}

/** 每档最多几张普通图（CARD-STANDARD §3） */
export function photoLimitFor(rev) {
  if (rev >= 21) return 0;
  if (rev >= 14) return 1;
  if (rev >= 7) return 3;
  return 6;
}

/**
 * @param repo  store（需要 getMedia）
 * @param messages 当天消息（messagesOfDay 的返回）
 * @returns [{ type:'image_url', image_url:{ url, detail:'low' } }]
 */
export async function loadDayImageBlocks(repo, messages, options = {}) {
  const max = Number(options.max || MAX_IMAGES);
  const picked = pickDayPhotos(messages, { max, markIds: options.markIds || [] });

  const blocks = [];
  let total = 0;
  for (const { mediaId } of picked) {
    const media = await repo.getMedia(mediaId);
    if (!media || !media.bytes) continue;
    const bytes = Buffer.from(media.bytes);
    if (!bytes.length || bytes.length > MAX_ONE_BYTES) continue;
    if (total + bytes.length > MAX_TOTAL_BYTES) continue;
    const ext = String(media.ext || '').toLowerCase();
    const mime = media.contentType || MIME[ext] || '';
    if (!mime.startsWith('image/')) continue;
    total += bytes.length;
    blocks.push({
      type: 'image_url',
      image_url: { url: `data:${mime};base64,${bytes.toString('base64')}`, detail: 'low' },
    });
  }
  return blocks;
}
