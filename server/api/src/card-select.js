// 选句：从一天的消息里挑「值得进卡」的句子。
// 目标不是摘要，而是给模型一份更干净的上下文：少而准，保留具体的人/事/数字。
//
// 规则（可单独调，不影响存储和调度）：
//   1. 只取文字消息（图片/语音只计数，不进上下文）
//   2. 双方等权（卡是「两个人的一天」，第三人称回顾）
//   3. 有数字、时间词、地点、完整句子的加分；太短、纯语气词的减分/剔除
//   4. 近似重复的句子只留一句（字符二元组 Jaccard）
//   5. 按时间顺序输出，受字符预算约束

const TIME_WORDS = ['今天', '昨天', '晚上', '早上', '中午', '下午', '刚刚', '后来', '然后', '明天', '刚才'];
const PLACE_WORDS = [
  '江边', '海边', '公园', '山上', '路上', '家里', '公司', '学校', '店里', '地铁',
  '公交', '餐厅', '医院', '超市', '菜市场', '楼下', '门口', '厨房', '阳台', '车站',
];
const PUNCT = /[，。！？!?、；;…]/;
// 纯语气 / 纯应答：不占上下文预算
const FILLER = /^(好|好的|嗯|哦|噢|啊|行|可以|收到|在吗|晚安|早安|哈哈+|哈哈哈+|在|是|对|没事)[。！!？?~～]*$/;

export function bigrams(text) {
  const s = String(text || '').replace(/\s+/g, '');
  const set = new Set();
  for (let i = 0; i < s.length - 1; i += 1) set.add(s.slice(i, i + 2));
  return set;
}

export function similarity(a, b) {
  const A = bigrams(a);
  const B = bigrams(b);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const g of A) if (B.has(g)) hit += 1;
  return hit / (A.size + B.size - hit);
}

/** 一句话的「记忆价值」；双方等权，不按发送者加分 */
export function scoreMessage(message) {
  const text = String((message && message.body) || '').trim();
  if (!text) return -Infinity;
  if (FILLER.test(text)) return -2;

  let score = Math.min(text.length, 40) / 12; // 有点内容，但不奖励长篇
  if (/[0-9０-９]/.test(text)) score += 1.2;
  if (TIME_WORDS.some((w) => text.includes(w))) score += 0.8;
  if (PLACE_WORDS.some((w) => text.includes(w))) score += 0.7;
  if (PUNCT.test(text)) score += 0.3;
  if (text.length < 4) score -= 1;
  return score;
}

/**
 * 内容量 C：**选中的**文字字数 + 8×图 + 12×语音（CARD-STANDARD §5）。
 * 用「选中的」而不是「全部的」：否则一整屏「哈哈哈」会把目标长度抬高，
 * 模型只能凑字。用于长度预算，不决定选哪句。
 */
export function contentUnits(messages) {
  const list = Array.isArray(messages) ? messages : [];
  let units = 0;
  for (const m of selectForCard(list, null, 3000)) units += String(m.body || '').trim().length;
  for (const m of list) {
    if (!m || m.recalledAt) continue;
    if (m.kind === 'image') units += 8;
    else if (m.kind === 'voice') units += 12;
  }
  return units;
}

/**
 * 选句。返回按 seq 升序的消息数组。
 * maxChars 是给模型的字符预算（不是卡的字数）。
 */
export function selectForCard(messages, userId, maxChars = 800) {
  const texts = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && !m.recalledAt && m.kind === 'text' && String(m.body || '').trim())
    .map((m) => ({ ...m, _score: scoreMessage(m) }))
    .sort((a, b) => b._score - a._score || Number(a.seq) - Number(b.seq));

  const picked = [];
  let used = 0;
  for (const m of texts) {
    if (m._score <= 0) continue; // 「好」「嗯」这种不占预算
    const text = String(m.body).trim();
    if (used + text.length > maxChars) continue;
    if (picked.some((p) => similarity(p.body, text) >= 0.55)) continue;
    picked.push(m);
    used += text.length;
  }
  // 一天只有「晚安」这种话时不能返回空：那也是一天的内容（标准：一句晚安也能是一张卡）。
  // 兜底只放一句，且仍然受预算约束。
  if (!picked.length) {
    const fallback = texts.find((m) => String(m.body).trim().length <= maxChars);
    if (fallback) picked.push(fallback);
  }
  return picked.sort((a, b) => Number(a.seq) - Number(b.seq));
}
