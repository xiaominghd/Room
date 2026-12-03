// 大模型客户端：只做一件事——把 system + user 发到 OpenAI 兼容的 /chat/completions，拿回文本。
// key 只从环境变量读，不写日志、不落库、不回传给客户端。

export class LlmError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'LlmError';
    this.code = code;
  }
}

export function llmConfig() {
  return {
    base: String(process.env.LLM_BASE_URL || '').trim().replace(/\/+$/, ''),
    key: String(process.env.LLM_API_KEY || '').trim(),
    model: String(process.env.LLM_MODEL || '').trim(),
    timeoutMs: Number(process.env.LLM_TIMEOUT_MS || 20000),
    maxInputChars: Number(process.env.LLM_MAX_INPUT_CHARS || 3000),
    // deepseek-flash 默认开思考模式，会把正文挤掉；写卡默认关掉
    thinking: String(process.env.LLM_THINKING || 'disabled'),
  };
}

export function isLlmConfigured() {
  const c = llmConfig();
  return !!(c.base && c.key && c.model);
}

/**
 * 调一次模型；失败抛 LlmError。fetchImpl 可注入，方便测试。
 * user 可以是字符串，也可以是 OpenAI 内容块数组（文字 + image_url）。
 */
export async function chat({ system, user, maxTokens = 400, temperature = 0.4, fetchImpl = fetch, timeoutMs }) {
  const c = llmConfig();
  if (!c.base || !c.key || !c.model) throw new LlmError('not_configured', '没有配置大模型');

  const body = {
    model: c.model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    max_tokens: maxTokens,
    thinking: { type: c.thinking === 'enabled' ? 'enabled' : 'disabled' },
  };
  // 思考模式不支持 temperature，只有关掉时才带
  if (c.thinking !== 'enabled') body.temperature = temperature;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || c.timeoutMs);

  try {
    let res;
    try {
      res = await fetchImpl(`${c.base}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${c.key}`,
        },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
    } catch (e) {
      if (e && e.name === 'AbortError') throw new LlmError('timeout', '模型接口超时');
      throw new LlmError('network', '连不上模型接口');
    }

    if (!res.ok) {
      let detail = '';
      try {
        detail = (await res.text()).slice(0, 120);
      } catch {
        /* 忽略 */
      }
      throw new LlmError(`http_${res.status}`, `模型接口 ${res.status}${detail ? `：${detail}` : ''}`);
    }

    const data = await res.json().catch(() => ({}));
    const text = data && data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content
      : '';
    if (!String(text || '').trim()) throw new LlmError('empty', '模型没有返回内容');
    return String(text).trim();
  } finally {
    clearTimeout(timer);
  }
}
