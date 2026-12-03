// 卡文写作器：把「某一天的消息」写成一张卡。
//
// 算法分三层：
//   1. 选句（card-select）：从一天里挑值得进卡的句子，控制上下文预算；
//   2. 写作（direct / ladder）：
//        direct —— 每档都从原始选句写；
//        ladder —— rev=1 从原文写，rev=7 压 rev=1，rev=14 压 rev=7，rev=21 压 rev=14。
//                  逐级压保证「越来越短、不新增事实」，也省 token。
//   3. 校验：清洗、长度硬上限；失败落一行事实（degraded），下一轮可升级。
//
// 没有配模型时，整条链退回 cards.js 的确定性摘要。

import { buildCardText } from './cards.js';
import { selectForCard } from './card-select.js';
import { chat, isLlmConfigured, llmConfig, LlmError } from './llm.js';

const SYSTEM = [
  '你在为一间只有两个人的私密房间写「当天的卡」。',
  '只依据用户给出的消息，不编造、不评价、不给建议、不写标题、不加引号、不用 emoji。',
  '用中文，语气克制，像当事人自己留下的一句话，不要写成心灵鸡汤。',
  '只输出卡片正文，不要任何解释。',
].join('');

const RULES = {
  1: '写 2–4 句、80–180 字；保留具体的人、地点、事和数字。',
  7: '写 1–2 句、40–80 字；只留最值得记住的一个细节。',
  14: '只写一行、不超过 40 字；像一句旁白。',
  21: '只写一行事实、不超过 30 字；例如「12 月 3 日 · 说了 12 句」。',
};

// 硬上限：模型不听话时兜底；DB 上限是 1200
const HARD_MAX = { 1: 400, 7: 200, 14: 80, 21: 40 };

function ruleFor(rev) {
  if (rev >= 21) return RULES[21];
  if (rev >= 14) return RULES[14];
  if (rev >= 7) return RULES[7];
  return RULES[1];
}

function hardMax(rev) {
  if (rev >= 21) return HARD_MAX[21];
  if (rev >= 14) return HARD_MAX[14];
  if (rev >= 7) return HARD_MAX[7];
  return HARD_MAX[1];
}

/** 上一档是哪一版（direct 时不用） */
export function previousRev(rev) {
  if (rev >= 21) return 14;
  if (rev >= 14) return 7;
  if (rev >= 7) return 1;
  return null;
}

/** 去掉代码围栏、包裹引号，压成一段；超长按句子截断 */
export function cleanCardText(raw, rev = 1) {
  let t = String(raw || '');
  t = t.replace(/^```[a-zA-Z]*\s*/i, '').replace(/```\s*$/i, '').trim();
  t = t.replace(/^[「“"'‘]+/, '').replace(/[」”"'’]+$/, '').trim();
  t = t.replace(/\s*\n+\s*/g, ' ').replace(/[ \t]+/g, ' ').trim();

  const max = hardMax(rev);
  if (t.length > max) {
    const cut = t.slice(0, max);
    const at = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'));
    t = at >= max * 0.5 ? cut.slice(0, at + 1) : `${cut.replace(/[，、；,:：\s]+$/, '')}…`;
  }
  return t.slice(0, 1200);
}

/** 从原文写：选句 + 标注「我/TA」；有图就带图（最多 6 张，detail low） */
export function buildCardPrompt({ day, rev, messages, user, images = [] }) {
  const max = llmConfig().maxInputChars;
  const picked = selectForCard(messages, user.id, max);
  const lines = picked.map((m) => `${m.senderId === user.id ? '我' : 'TA'}：${String(m.body).trim()}`);
  const body = lines.join('\n');
  const hasImages = Array.isArray(images) && images.length > 0;

  const userPrompt = [
    `日期：${day}`,
    `版本：第 ${rev} 天`,
    `要求：${ruleFor(rev)}`,
    hasImages ? '图片只写画面里能确认的东西：人物、物品、颜色、动作、场景；不猜地点、关系、心情，不读图里的文字。' : '',
    '如果这些消息里没有值得写的，就只写一行事实。',
    '消息：',
    body || (hasImages ? '（这一天没有文字消息，只有图片）' : '（这一天没有文字消息）'),
  ].filter(Boolean).join('\n');

  return {
    system: SYSTEM,
    user: hasImages ? [{ type: 'text', text: userPrompt }, ...images] : userPrompt,
  };
}

/** 从上一版压：只给上一版，防止每档重新总结导致漂移 */
export function buildCompressPrompt({ day, rev, previousText }) {
  return {
    system: SYSTEM,
    user: [
      `日期：${day}`,
      `版本：第 ${rev} 天`,
      `这是上一版（第 ${previousRev(rev)} 天）：`,
      String(previousText || '').trim(),
      `要求：把上一版压得更短。${ruleFor(rev)}不要新增上一版没有的事实。`,
    ].join('\n'),
  };
}

/**
 * 写一张卡。返回 { text, status: 'ok'|'degraded', source }。
 * images：当天图片块（loadDayImageBlocks 的返回），只有 rev=1 直写时用。
 * previousText：ladder 模式下上一档的正文。
 * budget：{ left }，跨多次调用共享。
 */
export async function writeCard({ day, rev, messages, user, previousText = null, images = [], budget = null, deps = {} }) {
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
  // 没有文字也没有图（且不是压上一版）：没有可总结的内容，不浪费一次调用
  if (!hasText && !hasImages && !useLadder) {
    return { text: deterministic, status: 'ok', source: 'deterministic' };
  }
  if (budget && budget.left <= 0) {
    return { text: fact, status: 'degraded', source: 'budget' };
  }

  if (budget) budget.left -= 1;

  try {
    const prompt = useLadder
      ? buildCompressPrompt({ day, rev, previousText })
      : buildCardPrompt({ day, rev, messages, user, images });
    const raw = await (deps.chat || chat)({
      system: prompt.system,
      user: prompt.user,
      maxTokens: rev >= 14 ? 120 : hasImages ? 600 : 400,
    });
    const text = cleanCardText(raw, rev);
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
