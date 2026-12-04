// 事实层：一天只抽一次，输出结构化事实 JSON，不写卡。
//
// 为什么要这一层：
//   - 写卡时模型只看到「能被指认的事实」，编造的空间更小；
//   - 事实 JSON 是机检的基准：卡里的数字/地名/物件要能在事实或原文里找到；
//   - 两个人共用同一天的抽取结果（消息和图片是同一份），抽一次写两篇。
//
// 失败一律不抛：返回 { ok:false, error }，调用方退回单次直写。

import { chat, isLlmConfigured } from './llm.js';
import { selectForCard } from './card-select.js';

const FACTS_SYSTEM = [
  '你只做信息抽取，不写卡。只输出 JSON，不要解释，不要代码围栏。',
  '只写能从消息和图片里确认的事实；不确定的字段填 null，不要猜。',
  '情绪只记录明确说出来的；氛围只记录能感知的；图片只写看见的东西，不读图中文字。',
].join('');

export function buildFactsPrompt({ day, messages, user, images = [], userName = '', partnerName = '' }) {
  const picked = selectForCard(messages, user && user.id, 3000);
  const lines = picked.map((m) => {
    const who = m.senderId === (user && user.id) ? userName || '我' : partnerName || 'TA';
    return `${who}：${String(m.body).trim()}`;
  });
  const hasImages = Array.isArray(images) && images.length > 0;
  const text = [
    `日期：${day}`,
    '消息（按时间）：',
    lines.join('\n') || (hasImages ? '（这一天没有文字，只有图片）' : '（这一天没有文字）'),
    hasImages ? `图片（按时间）：共 ${images.length} 张，编号 图 1…图 ${images.length}。只写画面里看得见的物件和动作，不读图中文字、不猜拍摄者、不补地点。` : '',
    '输出这个 JSON：',
    JSON.stringify({
      events: [{ who: '两个人|其中一个人', what: '...', where: null, when: null }],
      objects: ['...'],
      places: ['...'],
      numbers: ['...'],
      emotions: [{ who: '...', emotion: '...', evidence: '原话或动作' }],
      atmosphere: ['...'],
      quotes: [{ who: '...', text: '...' }],
      images: [{ order: 1, scene: '只写看见的', has_text: false }],
      uncertain: ['...'],
    }, null, 0),
    '约束：events ≤6，quotes ≤2，images 只写上面给的图，宁缺勿错。',
  ].filter(Boolean).join('\n');
  return {
    system: FACTS_SYSTEM,
    user: hasImages ? [{ type: 'text', text }, ...images] : text,
  };
}

const str = (v) => String(v == null ? '' : v).trim().slice(0, 120);
const arr = (v) => (Array.isArray(v) ? v : []);

/** 解析模型返回的事实 JSON。宽进严出：结构不对就当失败，不猜。 */
export function parseFacts(raw) {
  let s = String(raw || '');
  s = s.replace(/^```[a-zA-Z]*\s*/i, '').replace(/```\s*$/i, '').trim();
  const i = s.indexOf('{');
  const j = s.lastIndexOf('}');
  if (i < 0 || j <= i) return { ok: false, error: 'no_json' };
  let obj;
  try {
    obj = JSON.parse(s.slice(i, j + 1));
  } catch {
    return { ok: false, error: 'bad_json' };
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: 'bad_shape' };

  const facts = {
    events: arr(obj.events).slice(0, 6)
      .map((e) => ({ who: str(e && e.who), what: str(e && e.what), where: e && e.where ? str(e.where) : null, when: e && e.when ? str(e.when) : null }))
      .filter((e) => e.what),
    objects: arr(obj.objects).map(str).filter(Boolean).slice(0, 8),
    places: arr(obj.places).map(str).filter(Boolean).slice(0, 6),
    numbers: arr(obj.numbers).map(str).filter(Boolean).slice(0, 8),
    emotions: arr(obj.emotions).slice(0, 4)
      .map((e) => ({ who: str(e && e.who), emotion: str(e && e.emotion), evidence: str(e && e.evidence) }))
      .filter((e) => e.emotion),
    atmosphere: arr(obj.atmosphere).map(str).filter(Boolean).slice(0, 4),
    quotes: arr(obj.quotes).slice(0, 2)
      .map((q) => ({ who: str(q && q.who), text: str(q && q.text) }))
      .filter((q) => q.text),
    images: arr(obj.images).slice(0, 6)
      .map((im) => ({ order: Number(im && im.order) || 0, scene: str(im && im.scene), has_text: !!(im && im.has_text) }))
      .filter((im) => im.scene),
    uncertain: arr(obj.uncertain).map(str).filter(Boolean).slice(0, 6),
  };

  const any = facts.events.length || facts.objects.length || facts.quotes.length
    || facts.images.length || facts.places.length || facts.numbers.length;
  if (!any) return { ok: false, facts, error: 'empty_facts' };
  return { ok: true, facts };
}

/** 给写卡 prompt 用：压成一段紧凑 JSON，超预算按字段截。 */
export function factsToText(facts, maxChars = 1200) {
  if (!facts) return '{}';
  const s = JSON.stringify(facts);
  if (s.length <= maxChars) return s;
  // 先丢最不关键的字段，再退化成截断（宁少勿错）
  const slim = { ...facts, uncertain: [], atmosphere: [] };
  const s2 = JSON.stringify(slim);
  return s2.length <= maxChars ? s2 : s2.slice(0, maxChars);
}

/**
 * 抽一天的事实。失败不抛异常，交给调用方回退。
 * @returns {Promise<{ok:boolean, facts:object|null, error?:string}>}
 */
export async function extractDayFacts({ day, messages, user, images = [], userName = '', partnerName = '', deps = {} }) {
  if (!isLlmConfigured()) return { ok: false, facts: null, error: 'not_configured' };
  const hasText = (Array.isArray(messages) ? messages : []).some(
    (m) => m && !m.recalledAt && m.kind === 'text' && String(m.body || '').trim()
  );
  if (!hasText && !(Array.isArray(images) && images.length)) {
    return { ok: false, facts: null, error: 'no_material' };
  }
  try {
    const prompt = buildFactsPrompt({ day, messages, user, images, userName, partnerName });
    const raw = await (deps.chat || chat)({
      system: prompt.system,
      user: prompt.user,
      maxTokens: 900,
      temperature: 0.1,
    });
    const parsed = parseFacts(raw);
    return parsed.ok
      ? { ok: true, facts: parsed.facts, error: null }
      : { ok: false, facts: parsed.facts || null, error: parsed.error };
  } catch (e) {
    return { ok: false, facts: null, error: (e && (e.code || e.message)) || 'extract_failed' };
  }
}
