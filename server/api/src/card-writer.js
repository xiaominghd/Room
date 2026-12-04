// 卡文写作器：文字在上，照片在下；正文不提图，图只作参考。
//
// 四档：
//   rev1  一天：主场景 + 1–2 个次场景 + 具体细节
//   rev7  一段：一个场景 + 一个细节
//   rev14 一帧：人 + 地点 + 动作 + 一样看得见的东西
//   rev21 一行：日期 + 一个事实 + 一点温度
//
// 称呼：rev1/rev7 可以用昵称（第一次「小满和阿澄」，之后「两个人」）；
//       rev14/rev21 省略名字。
// 长度：按当天内容量 C 动态给目标，上限硬、下限软，不凑字。
// 图：模型可以看图补充细节，但正文不许出现「图/照片/拍/画面里」。

import { buildCardText } from './cards.js';
import { selectForCard, contentUnits } from './card-select.js';
import { chat, isLlmConfigured, llmConfig, LlmError } from './llm.js';

const SYSTEM = [
  '你在为两个人写「那一天」的卡。第三人称，像事后回看，不像当场直播。',
  '只写消息和图片里能确认的事；不编造、不解释原因、不替任何人下心情结论、不写心理活动、不写道理。',
  '可以补生活里显然的下一步动作（面煮好了 → 吃面），但不补新的事件、地点、人物、情绪、因果或结局。',
  '正文用「两个人」或昵称；不出现「我 / 我们 / 你」（引用原话除外）。',
  '正文不要提图：不写「图」「照片」「拍」「画面里」；图片只作参考。',
  '不写评价词（幸福 / 美好 / 难忘 / 治愈 / 温暖 / 珍贵），不用比喻，不用感叹号，不写标题，不分点。',
  '只输出卡片正文。',
].join('');

const RULES = {
  1: '写那天的一段回放：一个主场景 + 最多两个次场景；保留 2–4 个具体细节（数字、物件、地点、动作）；最多一句原话。',
  7: '只写一个场景 + 一个能看见的细节；删掉其他场景、引用、时间跨度。',
  14: '只写一个画面：人 + 地点 + 动作 + 一样看得见的东西；必须是完整句；不写情绪词、引用、因果。',
  21: '只写一行：日期 + 一个具体事实 + 一点温度；没有温度就只写事实。',
};

function ruleFor(rev) {
  if (rev >= 21) return RULES[21];
  if (rev >= 14) return RULES[14];
  if (rev >= 7) return RULES[7];
  return RULES[1];
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

/** 当天四个目标长度 */
export function cardLengths(messages) {
  const C = contentUnits(messages);
  const L1 = clamp(Math.round(0.45 * C), 16, 320);
  const L7 = clamp(Math.round(0.6 * L1), 14, 180);
  const L14 = clamp(Math.round(0.55 * L7), 10, 90);
  const L21 = clamp(Math.round(0.4 * L14), 8, 45);
  return { C, L1, L7, L14, L21 };
}

export function lengthFor(rev, lengths) {
  if (rev >= 21) return lengths.L21;
  if (rev >= 14) return lengths.L14;
  if (rev >= 7) return lengths.L7;
  return lengths.L1;
}

function rangeFor(L) {
  return { min: Math.max(6, Math.round(L * 0.7)), max: Math.round(L * 1.2) };
}

/** 昵称：1–5 字；两个都在且不同才用「A和B」，否则「两个人」 */
export function personNames(userName = '', partnerName = '') {
  const ok = (s) => s && [...s].length <= 5 && !/\s/.test(s);
  const a = String(userName || '').trim();
  const b = String(partnerName || '').trim();
  if (ok(a) && ok(b) && a !== b) return `${a}和${b}`;
  if (ok(a)) return a;
  return '两个人';
}

/** 上一档是哪一版（direct 时不用） */
export function previousRev(rev) {
  if (rev >= 21) return 14;
  if (rev >= 14) return 7;
  if (rev >= 7) return 1;
  return null;
}

/** 去掉代码围栏、包裹引号，压成一段；超长按句子截断 */
export function cleanCardText(raw, rev = 1, maxChars = null) {
  let t = String(raw || '');
  t = t.replace(/^```[a-zA-Z]*\s*/i, '').replace(/```\s*$/i, '').trim();
  t = t.replace(/^[「“"'‘]+/, '').replace(/[」”"'’]+$/, '').trim();
  t = t.replace(/\s*\n+\s*/g, ' ').replace(/[ \t]+/g, ' ').trim();

  const HARD = { 1: 400, 7: 200, 14: 90, 21: 60 };
  const max = maxChars || HARD[rev] || 400;
  if (t.length > max) {
    const cut = t.slice(0, max);
    const at = Math.max(
      cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('；')
    );
    if (at >= max * 0.4) {
      t = cut.slice(0, at + 1);
    } else {
      const comma = Math.max(cut.lastIndexOf('，'), cut.lastIndexOf('、'));
      t = comma >= max * 0.5 ? cut.slice(0, comma + 1) : `${cut.replace(/[，、；,:：\s]+$/, '')}…`;
    }
  }
  return t.slice(0, 1200);
}

function speaker(m, user, userName, partnerName) {
  if (m.senderId === user.id) return userName || '其中一个人';
  return partnerName || '另一个人';
}

/** 从原文写 rev1：文字在上，图只作参考 */
export function buildCardPrompt({ day, rev, messages, user, images = [], lengths, userName = '', partnerName = '' }) {
  const max = llmConfig().maxInputChars;
  const picked = selectForCard(messages, user.id, max);
  const lines = picked.map((m) => `${speaker(m, user, userName, partnerName)}：${String(m.body).trim()}`);
  const body = lines.join('\n');
  const hasImages = Array.isArray(images) && images.length > 0;
  const L = lengthFor(rev, lengths || cardLengths(messages));
  const r = rangeFor(L);
  const names = personNames(userName, partnerName);

  const userPrompt = [
    `日期：${day}`,
    `目标：约 ${L} 字（${r.min}–${r.max}，不足就短，不要凑）`,
    `称呼：${names}（第一次用昵称，之后用「两个人」；没有昵称就用「两个人」）`,
    `要求：${ruleFor(rev)}`,
    '最多一句引用，用「」；没有就不写。',
    '情绪只写明确说出来的；氛围只写能感知的。',
    '图片只作参考，正文不要提图、照片、拍。',
    '平淡就写平淡，不总结、不评价。',
    '消息（按时间）：',
    body || (hasImages ? '（这一天没有文字，只有图片）' : '（这一天没有文字）'),
  ].join('\n');

  return {
    system: SYSTEM,
    user: hasImages ? [{ type: 'text', text: userPrompt }, ...images] : userPrompt,
  };
}

/** 从上一版压：只给上一版，防止每档重新总结导致漂移 */
export function buildCompressPrompt({ day, rev, previousText, lengths, userName = '', partnerName = '' }) {
  const L = lengthFor(rev, lengths || { L1: 60, L7: 36, L14: 20, L21: 10 });
  const r = rangeFor(L);
  const names = personNames(userName, partnerName);
  const nameRule = rev >= 14
    ? '不要用昵称，用「两个人」或省略主语。'
    : `可以保留一次昵称（${names}），之后用「两个人」。`;

  return {
    system: SYSTEM,
    user: [
      `日期：${day}`,
      `上一版（第 ${previousRev(rev)} 天）：`,
      String(previousText || '').trim(),
      `目标：约 ${L} 字（${r.min}–${r.max}，必须少于上一版；不足就短，不要凑）`,
      `要求：${ruleFor(rev)}`,
      nameRule,
      '只做减法：不新增上一版没有的事实、不换事件、不换同义词、不升华。',
      '不补因果/转折：不写因为、所以、但是、其实、后来、终于。',
      '正文不要提图、照片、拍。',
      '只输出正文。',
    ].join('\n'),
  };
}

/**
 * 写一张卡。返回 { text, status: 'ok'|'degraded', source }。
 * images：当天图片块（只有 rev=1 直写时用）。
 * previousText：ladder 模式下上一档的正文。
 * budget：{ left }，跨多次调用共享。
 */
export async function writeCard({
  day, rev, messages, user, previousText = null, images = [], budget = null,
  userName = '', partnerName = '', deps = {},
}) {
  const lengths = cardLengths(messages);
  const L = lengthFor(rev, lengths);
  const deterministic = buildCardText({ day, messages, rev });
  const fact = buildCardText({ day, messages, rev: 21 });
  const hasText = (Array.isArray(messages) ? messages : []).some(
    (m) => m && !m.recalledAt && m.kind === 'text' && m.body && String(m.body).trim()
  );
  const hasImages = Array.isArray(images) && images.length > 0;
  const strategy = deps.strategy || process.env.CARD_STRATEGY || 'direct';
  const useLadder = strategy === 'ladder' && rev > 1 && String(previousText || '').trim();

  if (!isLlmConfigured()) {
    return { text: deterministic, status: 'ok', source: 'deterministic' };
  }
  if (!hasText && !hasImages && !useLadder) {
    return { text: deterministic, status: 'ok', source: 'deterministic' };
  }
  if (budget && budget.left <= 0) {
    return { text: fact, status: 'degraded', source: 'budget' };
  }

  if (budget) budget.left -= 1;

  try {
    const prompt = useLadder
      ? buildCompressPrompt({ day, rev, previousText, lengths, userName, partnerName })
      : buildCardPrompt({ day, rev, messages, user, images, lengths, userName, partnerName });
    const raw = await (deps.chat || chat)({
      system: prompt.system,
      user: prompt.user,
      maxTokens: rev >= 21 ? 160 : rev >= 14 ? 200 : hasImages ? 700 : 500,
    });
    const base = rev >= 14 ? Math.round(L * 1.6) : Math.round(L * 1.8);
    const maxChars = rev >= 21 ? Math.max(45, L + 12) : Math.max(rev >= 14 ? 40 : 60, base);
    const text = cleanCardText(raw, rev, maxChars);
    if (!text) throw new LlmError('empty', '模型没有返回内容');
    return { text, status: 'ok', source: useLadder ? 'llm-ladder' : 'llm' };
  } catch (e) {
    return {
      text: fact,
      status: 'degraded',
      source: 'fallback',
      error: e && (e.code || e.message),
    };
  }
}
