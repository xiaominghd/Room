// 网页真客户端的数据层。
// 只负责把 server/api 的 HTTP 接口包成函数；业务规则（门、留、21 天）都在后端。
// 浏览器原生 ES module，不依赖任何 npm 包。

const BASE_KEY = 'room_base';
const TOKEN_KEY = 'room_token';

// localStorage 不可用时（隐私模式、Node 里做语法检查等）退回进程内存储。
const memory = new Map();

function readStored(key) {
  try {
    const value = globalThis.localStorage?.getItem(key);
    if (value !== null && value !== undefined) return value;
  } catch {
    /* localStorage 被禁用时用内存兜底 */
  }
  return memory.get(key) || '';
}

function writeStored(key, value) {
  try {
    if (!globalThis.localStorage) {
      memory.set(key, value);
      return;
    }
    globalThis.localStorage.setItem(key, value);
    memory.delete(key);
  } catch {
    // 存不进去也不能让请求挂掉；本次会话用内存继续。
    memory.set(key, value);
  }
}

function removeStored(key) {
  memory.delete(key);
  try {
    globalThis.localStorage?.removeItem(key);
  } catch {
    /* 同上 */
  }
}

function defaultBase() {
  let host = '127.0.0.1';
  try {
    if (typeof location !== 'undefined' && location.protocol !== 'file:' && location.hostname) {
      host = location.hostname;
      // location.hostname 对 IPv6 通常已经带方括号；没带时补上，拼出来才是合法 URL。
      if (host.includes(':') && !host.startsWith('[')) host = `[${host}]`;
    }
  } catch {
    /* 没有 location：本地回退 */
  }
  return `http://${host}:8080`;
}

function normalizeBase(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

export class ApiError extends Error {
  constructor(code, message) {
    super(message || code || '请求失败');
    this.name = 'ApiError';
    this.code = String(code || 'unknown');
  }
}

/** 当前后端地址；优先 localStorage 里的 room_base，否则按页面主机推断。 */
export function getBase() {
  return normalizeBase(readStored(BASE_KEY)) || defaultBase();
}

/** 设置后端地址并存进 localStorage 的 room_base；传空字符串恢复默认。 */
export function setBase(v) {
  const next = normalizeBase(v);
  if (!next) {
    removeStored(BASE_KEY);
    return;
  }
  writeStored(BASE_KEY, next);
}

/** 当前 token；没有就是空字符串。 */
export function getToken() {
  return readStored(TOKEN_KEY);
}

/** 设置 token 并存进 localStorage 的 room_token；传 null / 空字符串就清掉。 */
export function setToken(v) {
  if (v === null || v === undefined || v === '') {
    removeStored(TOKEN_KEY);
    return;
  }
  writeStored(TOKEN_KEY, String(v));
}

async function parseJson(res) {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

/**
 * 所有请求的公共出口：补 authorization、统一错误、401 清会话。
 * options.body 已经是 fetch 能直接发送的形式（JSON 字符串或 File）。
 */
async function request(method, path, options = {}) {
  const token = getToken();
  const headers = { ...(options.headers || {}) };
  if (token) headers.authorization = `Bearer ${token}`;

  let res;
  try {
    res = await fetch(getBase() + path, {
      method,
      headers,
      body: options.body,
    });
  } catch {
    throw new ApiError('network', '连不上服务器');
  }

  const data = await parseJson(res);

  if (res.status === 401) {
    const error = data && data.error ? data.error : null;
    // 登录 / 注册接口的 401 是「密码不对」，不是「会话失效」，不能清 token 也不能改错误码
    const isAuthCall = path.startsWith('/v1/auth/login') || path.startsWith('/v1/auth/register');
    if (!isAuthCall) setToken(null);
    throw new ApiError(
      (error && error.code) || (isAuthCall ? 'bad_credential' : 'unauthorized'),
      (error && error.message) || (isAuthCall ? '手机号或密码不对' : '先登录')
    );
  }

  if (!res.ok) {
    const error = data && data.error ? data.error : null;
    throw new ApiError(
      (error && error.code) || `http_${res.status}`,
      (error && error.message) || res.statusText || `请求失败（${res.status}）`
    );
  }

  return data;
}

function requestJson(method, path, payload) {
  const hasBody = payload !== undefined;
  return request(method, path, {
    headers: hasBody ? { 'content-type': 'application/json' } : {},
    body: hasBody ? JSON.stringify(payload) : undefined,
  });
}

/** 注册；带 code 就进那间房，不带就自动建一间。成功后 token 会写进 localStorage。 */
export async function register({ phone, password, code }) {
  const data = await requestJson('POST', '/v1/auth/register', { phone, password, code });
  if (data && data.token) setToken(data.token);
  return data;
}

/** 登录；成功后 token 会写进 localStorage。 */
export async function login({ phone, password }) {
  const data = await requestJson('POST', '/v1/auth/login', { phone, password });
  if (data && data.token) setToken(data.token);
  return data;
}

/** 注销：先请求后端，无论成功与否都清掉本地 token。 */
export async function logout() {
  try {
    await requestJson('POST', '/v1/auth/logout');
  } finally {
    setToken(null);
  }
}

/** 房间当前状态：room / me / members / doors / account / today。 */
export async function state() {
  return requestJson('GET', '/v1/room/state');
}

/** 补拉 after 之后的消息；关门时 items 为空、door 为 'closed'。 */
export async function feed(after) {
  return requestJson('GET', `/v1/feed?after=${encodeURIComponent(String(after))}`);
}

/** 发一条文字消息。clientId 用于幂等，重试时请用同一个。 */
export async function sendText(text, clientId) {
  return requestJson('POST', '/v1/messages', { text, clientId });
}

/** 发一条图片消息；mediaId 来自 uploadImage。 */
export async function sendImage(mediaId, clientId) {
  return requestJson('POST', '/v1/messages', { kind: 'image', mediaId, clientId });
}

/**
 * 上传图片：body 就是 File 本身（不是 FormData），content-type 用 file.type。
 * 服务端返回 { media: { id, kind, ... } }，这里只把 { id, kind } 交给调用方。
 */
export async function uploadImage(file) {
  const data = await request('POST', '/v1/media?kind=image', {
    headers: { 'content-type': file.type },
    body: file,
  });
  const media = data && data.media ? data.media : {};
  return { id: media.id, kind: media.kind };
}

/** 关门，line 最多 24 字；已经关着时后端幂等返回。 */
export async function closeDoor(line) {
  return requestJson('POST', '/v1/door/close', { line });
}

/** 带卡开门：card 最多 80 字，卡片会进入消息流。 */
export async function knock(card) {
  return requestJson('POST', '/v1/door/knock', { card });
}

/**
 * SSE 实时推送。EventSource 不能带自定义 header，所以 token 放在 query 里。
 * 回调：onEvent(事件对象)、onState('open' | 'closed')。返回关闭函数。
 */
export function openStream(onEvent, onState) {
  const token = getToken();
  const url = getBase() + '/v1/stream?token=' + encodeURIComponent(token);
  const es = new EventSource(url);
  let closed = false;

  es.onopen = () => {
    if (!closed) onState('open');
  };

  es.onmessage = (ev) => {
    if (closed) return;
    let event;
    try {
      event = JSON.parse(ev.data);
    } catch {
      return;
    }
    onEvent(event);
  };

  es.onerror = () => {
    if (!closed) onState('closed');
  };

  return function close() {
    if (closed) return;
    closed = true;
    es.close();
    onState('closed');
  };
}
