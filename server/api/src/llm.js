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
  };
}

export function isLlmConfigured() {
  const c = llmConfig();
  return !!(c.base && c.key && c.model);
}

/** 调一次模型；失败抛 LlmError。fetchImpl 可注入，方便测试。 */
export async function chat({ system, user, maxTokens = 400, temperature = 0.4, fetchImpl = fetch, timeoutMs }) {
  const c = llmConfig();
  if (!c.base || !c.key || !c.model) throw new LlmError('not_configured', '没有配置大模型');

  const body = {
    model: c.model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    temperature,
    max_tokens: maxTokens,
  };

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
