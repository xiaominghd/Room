// 卡文写作器：把「某一天的消息」写成一张卡。
//
// 两种实现：
//   1. 配了大模型（LLM_BASE_URL / LLM_API_KEY / LLM_MODEL）→ 调模型总结；
//   2. 没配或调用失败 → 用 cards.js 的确定性摘要兜底，status='degraded'（以后可以重试升级）。
//
// 单独放一个文件的原因：模型、prompt、长度、失败策略、限次都要能单独调，不和调度逻辑搅在一起。

import { buildCardText } from './cards.js';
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

function ruleFor(rev) {
  if (rev >= 21) return RULES[21];
  if (rev >= 14) return RULES[14];
  if (rev >= 7) return RULES[7];
  return RULES[1];
}

/** 去掉代码围栏、包裹引号，压成一段；超长截断 */
export function cleanCardText(raw) {
  let t = String(raw || '');
  t = t.replace(/^```[a-zA-Z]*\s*/i, '').replace(/```\s*$/i, '').trim();
  t = t.replace(/^[「“"'‘]+/, '').replace(/[」”"'’]+$/, '').trim();
  t = t.replace(/\s*\n+\s*/g, ' ').replace(/[ \t]+/g, ' ').trim();
  return t.slice(0, 1200);
}

/** 拼 prompt：日期 + 档位 + 规矩 + 消息（我/TA） */
export function buildCardPrompt({ day, rev, messages, user }) {
  const max = llmConfig().maxInputChars;
  const lines = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || m.recalledAt) continue;
    if (m.kind !== 'text' || !m.body || !String(m.body).trim()) continue;
    lines.push(`${m.senderId === user.id ? '我' : 'TA'}：${String(m.body).trim()}`);
  }
  let body = lines.join('\n');
  let truncated = false;
  if (body.length > max) {
    body = body.slice(0, max);
    truncated = true;
  }
  const userPrompt = [
    `日期：${day}`,
    `版本：第 ${rev} 天`,
    `要求：${ruleFor(rev)}`,
    '如果这些消息里没有值得写的，就只写一行事实。',
    truncated ? '（消息太长，只给了前面一部分）' : '',
    '消息：',
    body || '（这一天没有文字消息）',
  ].filter(Boolean).join('\n');

  return { system: SYSTEM, user: userPrompt };
}

/**
 * 写一张卡。返回 { text, status: 'ok'|'degraded', source }。
 * budget 可选：{ left }，跨多次调用共享，用完就走降级，避免一次扫描打爆模型账单。
 */
export async function writeCard({ day, rev, messages, user, budget = null, deps = {} }) {
  const deterministic = buildCardText({ day, messages, rev });
  const fact = buildCardText({ day, messages, rev: 21 });
  const hasText = (Array.isArray(messages) ? messages : []).some(
    (m) => m && !m.recalledAt && m.kind === 'text' && m.body && String(m.body).trim()
  );

  if (!isLlmConfigured()) {
    return { text: deterministic, status: 'ok', source: 'deterministic' };
  }
  // 只有图片/语音、没有文字：没有可总结的内容，不浪费一次调用
  if (!hasText) {
    return { text: deterministic, status: 'ok', source: 'deterministic' };
  }
  if (budget && budget.left <= 0) {
    return { text: fact, status: 'degraded', source: 'budget' };
  }
  if (budget) budget.left -= 1;

  try {
    const prompt = buildCardPrompt({ day, rev, messages, user });
    const raw = await (deps.chat || chat)({
      system: prompt.system,
      user: prompt.user,
      maxTokens: rev >= 14 ? 120 : 400,
    });
    const text = cleanCardText(raw);
    if (!text) throw new LlmError('empty', '模型没有返回内容');
    return { text, status: 'ok', source: 'llm' };
  } catch (e) {
    return {
      text: fact,
      status: 'degraded',
      source: 'fallback',
      error: e && (e.code || e.message),
    };
  }
}
