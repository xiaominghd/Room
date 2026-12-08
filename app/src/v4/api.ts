// 只做一件事：把 server/api 的接口包成函数。
// 不在这里放业务规则（规则在后端，前端只显示结果）。

import Constants from 'expo-constants';
import * as FS from 'expo-file-system/legacy';

export type Quote = {
  state: 'available' | 'recalled' | 'archived';
  day: string | null;
  kind: string | null;
  body: string | null;
};

export type Msg = {
  id: string | number;
  seq: number;
  kind: 'text' | 'card' | 'image' | 'voice';
  body: string | null;
  senderId: string;
  mediaId?: string | null;
  voiceSec?: number | null;
  recalledAt?: string | null;
  createdAt?: string;
  day?: string;
  marked?: boolean;
  markId?: string | null;
  quoteId?: number | null;
  quoteDay?: string | null;
  quote?: Quote | null;
};

export type Room = { id: string; name: string; joinCode: string | null };
export type Me = { id: string; name: string };
export type Member = { id: string; name: string; slot?: number };
export type AlbumDay = {
  date: string;
  age: number;
  hasCard: boolean;
  cardRev: number | null;
  cardStatus: string | null;
  photoCount: number;
  coverMediaId: string | null;
  kept: boolean;
  keptByMe: boolean;
  canKeep: boolean;
  canUnkeep: boolean;
  closed: boolean;
};
export type DayData = {
  date: string;
  exists: boolean;
  age?: number;
  kept?: boolean;
  closed?: boolean;
  canKeep?: boolean;
  canUnkeep?: boolean;
  card?: { rev: number; text: string; photos: { mediaId: string; order: number }[]; status: string } | null;
  marks?: { id: string; messageId: number | null; mediaId: string | null; text: string | null }[];
  moments?: { userId: string; text: string }[];
  keeps?: string[];
};

// 手机调试：后端地址跟着 Expo 开发服务器的 host 走（同一台电脑、同一局域网，端口 8080）。
// 想手动指定就用 EXPO_PUBLIC_API_BASE。
const anyConst = Constants as any;
const devHost =
  Constants.expoConfig?.hostUri?.split(':')[0] ||
  anyConst.manifest2?.extra?.expoGo?.debuggerHost?.split(':')[0] ||
  anyConst.manifest?.debuggerHost?.split(':')[0];
let base =
  process.env.EXPO_PUBLIC_API_BASE ||
  (devHost ? `http://${devHost}:8080` : 'http://127.0.0.1:8080');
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
  register: (phone: string, password: string, code?: string, name?: string) =>
    call<{ token: string; user: Me; room: Room }>('POST', '/v1/auth/register', { phone, password, code, name }),
  login: (phone: string, password: string) =>
    call<{ token: string; user: Me; room?: Room }>('POST', '/v1/auth/login', { phone, password }),
  joinRoom: (code: string, name?: string) =>
    call<{ room: Room; me: Me }>('POST', '/v1/room/join', { code, ...(name ? { name } : {}) }),
  renameMe: (name: string) => call<{ user: Me }>('PATCH', '/v1/auth/name', { name }),
  changePassword: (oldPassword: string, newPassword: string) =>
    call<{ ok: true }>('POST', '/v1/auth/password', { oldPassword, newPassword }),
  changePhone: (phone: string, password: string) =>
    call<{ ok: true }>('POST', '/v1/auth/phone', { phone, password }),
  requestDelete: (password: string) =>
    call<{ ok: true; deletion: { deleteAt: string; daysLeft: number } }>('POST', '/v1/auth/delete', { password }),
  cancelDelete: () => call<{ ok: true }>('POST', '/v1/auth/delete/cancel'),
  notificationPrefs: () => call<{ prefs: Record<string, boolean> }>('GET', '/v1/notifications/prefs'),
  saveNotificationPrefs: (prefs: { newMessage: boolean; lockScreen: boolean; quietTonight: boolean }) =>
    call<{ prefs: Record<string, boolean> }>('PUT', '/v1/notifications/prefs', prefs),
  registerPushToken: (token: string, platform: string) =>
    call<{ ok: true }>('POST', '/v1/push/token', { token, platform }),
  state: () => call<{
    today: string;
    room: Room | null;
    me: Me & { phone?: string; joinedAt?: string; slot?: number };
    members?: Member[];
    doors: { by: string; line: string }[];
    account?: { mustChangePassword?: boolean; deletion?: { deleteAt: string; daysLeft: number } | null };
  }>('GET', '/v1/room/state'),
  feed: (after: number) => call<{ items: Msg[]; maxSeq: number; hasMore?: boolean; door?: string }>('GET', `/v1/feed?after=${after}`),
  send: (text: string, clientId: string, quoteId?: number | null) =>
    call<{ message: Msg }>('POST', '/v1/messages', { text, clientId, ...(quoteId ? { quoteId } : {}) }),
  sendImage: (mediaId: string, clientId: string, quoteId?: number | null) =>
    call<{ message: Msg }>('POST', '/v1/messages', {
      kind: 'image', mediaId, clientId, ...(quoteId ? { quoteId } : {}),
    }),
  sendVoice: (mediaId: string, voiceSec: number, clientId: string, quoteId?: number | null) =>
    call<{ message: Msg }>('POST', '/v1/messages', {
      kind: 'voice', mediaId, voiceSec, clientId, ...(quoteId ? { quoteId } : {}),
    }),
  recall: (id: string | number) => call<{ ok: true }>('POST', `/v1/messages/${id}/recall`),
  closeDoor: (line: string) => call<{ door: { by: string; line: string } }>('POST', '/v1/door/close', { line }),
  knock: (card: string) => call<{ message: Msg; opened: boolean }>('POST', '/v1/door/knock', { card }),
  logout: () => call<{ ok: true }>('POST', '/v1/auth/logout'),
  patchRoom: (name: string) => call<{ room: { id: string; name: string } }>('PATCH', '/v1/room', { name }),
  recode: () => call<{ joinCode: string }>('POST', '/v1/room/recode'),
  album: (month: string) => call<{ month: string; days: AlbumDay[] }>('GET', `/v1/album?month=${encodeURIComponent(month)}`),
  day: (date: string) => call<DayData>('GET', `/v1/days/${date}`),
  originals: (date: string) => call<{ date: string; scope?: 'kept' | 'marks'; items: Msg[] }>('GET', `/v1/days/${date}/originals`),
  addMark: (date: string, messageId: string | number) =>
    call<{ ok: true; mark: { id: string } }>('POST', `/v1/days/${date}/marks`, { messageId }),
  deleteMark: (date: string, markId: string) =>
    call<{ ok: true }>('DELETE', `/v1/days/${date}/marks/${markId}`),
  keep: (date: string) => call<{ kept: boolean }>('POST', `/v1/days/${date}/keep`),
  unkeep: (date: string) => call<{ ok: true }>('DELETE', `/v1/days/${date}/keep`),
  putMoment: (date: string, text: string) => call<{ ok: true }>('PUT', `/v1/days/${date}/moment`, { text }),
};

/**
 * 传图片：二进制直传（expo-file-system 的 uploadAsync），不走 FormData。
 * 服务端 /v1/media 收原始字节，content-type 决定格式。
 */
export async function uploadImage(uri: string, mimeType = 'image/jpeg'): Promise<{ id: string; kind: string; size?: number }> {
  return uploadMedia(uri, mimeType, 'image');
}

export async function uploadVoice(
  uri: string,
  mimeType = 'audio/mp4',
  voiceSec = 1,
): Promise<{ id: string; kind: string; size?: number }> {
  const sec = Math.max(1, Math.min(60, Math.round(voiceSec || 1)));
  return uploadMedia(uri, mimeType, 'voice', `&voiceSec=${sec}`);
}

/** 纯文本导出：后端直接回 text/plain */
export async function exportText(range: 'all' | '30' | '7'): Promise<string> {
  const r = await fetch(`${base}/v1/export?range=${range}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  if (!r.ok) {
    let code = String(r.status);
    try {
      const j = await r.json();
      code = j?.error?.code || code;
    } catch {}
    throw new ApiError(code, '导出失败');
  }
  return r.text();
}

async function uploadMedia(
  uri: string,
  mimeType: string,
  kind: 'image' | 'voice',
  extra = '',
): Promise<{ id: string; kind: string; size?: number }> {
  const res = await FS.uploadAsync(`${base}/v1/media?kind=${kind}${extra}`, uri, {
    httpMethod: 'POST',
    uploadType: FS.FileSystemUploadType.BINARY_CONTENT,
    headers: {
      'content-type': mimeType,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  let data: any = {};
  try {
    data = JSON.parse(res.body || '{}');
  } catch {}
  if (res.status >= 400) throw new ApiError(data?.error?.code || String(res.status), data?.error?.message);
  return data.media;
}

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
