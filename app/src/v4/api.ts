// 只做一件事：把 server/api 的接口包成函数。
// 不在这里放业务规则（规则在后端，前端只显示结果）。

export type Msg = {
  id: string | number;
  seq: number;
  kind: 'text' | 'card' | 'image' | 'voice';
  body: string | null;
  senderId: string;
  recalledAt?: string | null;
  createdAt?: string;
};

export type Room = { id: string; name: string; joinCode: string | null };
export type Me = { id: string; name: string };

let base = 'http://192.168.1.144:8080';
let token = '';

export const getBase = () => base;
export const setBase = (v: string) => {
  base = v.trim().replace(/\/+$/, '') || base;
};
export const getToken = () => token;
export const setToken = (v: string) => {
  token = v;
};

export class ApiError extends Error {
  code: string;
  constructor(code: string, message?: string) {
    super(message || code);
    this.code = code;
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new ApiError('network', '连不上服务器');
  }
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data?.error?.code || String(res.status), data?.error?.message);
  return data as T;
}

export const api = {
  register: (phone: string, password: string, code?: string) =>
    call<{ token: string; user: Me; room: Room }>('POST', '/v1/auth/register', { phone, password, code }),
  login: (phone: string, password: string) =>
    call<{ token: string; user: Me; room?: Room }>('POST', '/v1/auth/login', { phone, password }),
  state: () => call<{ today: string; room: Room | null; me: Me; doors: { by: string; line: string }[] }>('GET', '/v1/room/state'),
  feed: (after: number) => call<{ items: Msg[]; maxSeq: number; hasMore?: boolean; door?: string }>('GET', `/v1/feed?after=${after}`),
  send: (text: string, clientId: string) => call<{ message: Msg }>('POST', '/v1/messages', { text, clientId }),
  recall: (id: string | number) => call<{ ok: true }>('POST', `/v1/messages/${id}/recall`),
  closeDoor: (line: string) => call<{ door: { by: string; line: string } }>('POST', '/v1/door/close', { line }),
  knock: (card: string) => call<{ message: Msg; opened: boolean }>('POST', '/v1/door/knock', { card }),
  logout: () => call<{ ok: true }>('POST', '/v1/auth/logout'),
  patchRoom: (name: string) => call<{ room: { id: string; name: string } }>('PATCH', '/v1/room', { name }),
  recode: () => call<{ joinCode: string }>('POST', '/v1/room/recode'),
  day: (date: string) => call<any>('GET', `/v1/days/${date}`),
  keep: (date: string) => call<{ kept: boolean }>('POST', `/v1/days/${date}/keep`),
  unkeep: (date: string) => call<{ ok: true }>('DELETE', `/v1/days/${date}/keep`),
  putMoment: (date: string, text: string) => call<{ ok: true }>('PUT', `/v1/days/${date}/moment`, { text }),
};

/**
 * 实时推送。React Native 没有 EventSource，这里用 XMLHttpRequest 读流。
 * 每读到一个完整的 "data: {...}\n\n" 就回调一次。
 * 返回一个关闭函数。
 */
export function openStream(onEvent: (e: any) => void, onState: (s: 'open' | 'closed') => void): () => void {
  let xhr: XMLHttpRequest;
  let seen = 0;
  let buf = '';
  let closed = false;
  let retry: any = null;

  const close = () => {
    if (closed) return;
    closed = true;
    try {
      xhr.abort();
    } catch {}
    onState('closed');
  };

  function start() {
    xhr = new XMLHttpRequest();
    xhr.open('GET', base + '/v1/stream?token=' + encodeURIComponent(token));
    xhr.setRequestHeader('Accept', 'text/event-stream');
    xhr.onreadystatechange = () => {
      if (xhr.readyState === 3) onState('open');
      if (xhr.readyState === 4 && !closed) retryLater();
    };
    xhr.onprogress = () => {
      const text = xhr.responseText || '';
      if (text.length <= seen) return;
      buf += text.slice(seen);
      seen = text.length;
      const parts = buf.split('\n\n');
      buf = parts.pop() || '';
      for (const part of parts) {
        const line = part.split('\n').find((l) => l.startsWith('data: '));
        if (!line) continue;
        try {
          onEvent(JSON.parse(line.slice(6)));
        } catch {}
      }
    };
    xhr.onerror = () => retryLater();
    xhr.ontimeout = () => retryLater();
    try {
      xhr.send();
    } catch {
      retryLater();
    }
  }

  // 断线：3 秒后重连。连上之后由调用方按 hello 补拉，避免中间漏事件。
  function retryLater() {
    onState('closed');
    if (closed) return;
    if (retry) clearTimeout(retry);
    retry = setTimeout(() => {
      if (closed) return;
      seen = 0;
      buf = '';
      start();
    }, 3000);
  }

  start();

  return close;
}
