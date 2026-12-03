// 房间 · 网页真客户端
// 只做界面和交互：门、留、21 天这些规则都在 server/api 里，不在这里复制一份。
// 原生 ES module + fetch + EventSource，不依赖任何 npm 包。

import {
  ApiError,
  getBase,
  getToken,
  setToken,
  state as getRoomState,
  feed,
  sendText,
  sendImage,
  uploadImage,
  closeDoor,
  knock,
  openStream,
  logout,
} from './api.js';

const LOGIN_URL = 'login.html';
const MAX_TEXT = 2000;
const MAX_LINE = 24;
const MAX_CARD = 80;
const HISTORY_PAGE_GUARD = 30;

const $ = (id) => document.getElementById(id);

const els = {
  app: $('app'),
  roomName: $('roomName'),
  roomCode: $('roomCode'),
  logoutBtn: $('logoutBtn'),
  myDoorChip: $('myDoorChip'),
  theirDoorChip: $('theirDoorChip'),
  closeDoorBtn: $('closeDoorBtn'),
  netBanner: $('netBanner'),
  roomMain: $('roomMain'),
  feed: $('feed'),
  closedVeil: $('closedVeil'),
  closedLine: $('closedLine'),
  composerMain: $('composerMain'),
  imageBtn: $('imageBtn'),
  textInput: $('textInput'),
  sendBtn: $('sendBtn'),
  closedComposer: $('closedComposer'),
  knockOpenBtn: $('knockOpenBtn'),
  cardComposer: $('cardComposer'),
  cardInput: $('cardInput'),
  cardSendBtn: $('cardSendBtn'),
  cardCancelBtn: $('cardCancelBtn'),
  cardCount: $('cardCount'),
  imageFile: $('imageFile'),
  closeSheet: $('closeSheet'),
  closeLineInput: $('closeLineInput'),
  closeLineCount: $('closeLineCount'),
  closeCancelBtn: $('closeCancelBtn'),
  closeConfirmBtn: $('closeConfirmBtn'),
  toast: $('toast'),
};

const S = {
  me: null,
  room: null,
  members: [],
  doors: new Map(),        // userId -> 关门那句；在表里就是关着门
  messages: [],
  lastSeq: 0,
  loading: true,
  bootFailed: false,
  streamClose: null,
  resyncing: false,
  resyncAgain: false,
  imageUrls: new Map(),    // mediaId -> object URL
  imageLoads: new Map(),   // mediaId -> Promise<object URL>
  imageSending: false,
  knockMode: false,
  toastTimer: null,
  leaving: false,
};

/* ---------------- 小工具 ---------------- */

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESC[ch]);
}

function charLength(value) {
  return [...String(value || '')].length;
}

function redirectToLogin() {
  if (S.leaving) return;
  S.leaving = true;
  location.replace(LOGIN_URL);
}

function toTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function hhmm(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function dayKey(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function dayLabel(ts) {
  const d = new Date(ts);
  const now = new Date();
  const start = (value) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86400000);
  if (days === 0) return '今天';
  if (days === 1) return '昨天';
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

function newClientId() {
  return 'web-' + Date.now();
}

function isMine(message) {
  return !!(S.me && message && String(message.senderId) === String(S.me.id));
}

function partnerMember() {
  if (!S.me) return null;
  return S.members.find((member) => String(member.id) !== String(S.me.id)) || null;
}

function partnerName() {
  const partner = partnerMember();
  return (partner && partner.username) || '对方';
}

function isMyDoorClosed() {
  return !!(S.me && S.doors.has(String(S.me.id)));
}

function isTheirDoorClosed() {
  const partner = partnerMember();
  return !!(partner && S.doors.has(String(partner.id)));
}

function doorLine(userId) {
  return S.doors.get(String(userId)) || '';
}

function toast(text, duration = 1800) {
  els.toast.textContent = text;
  els.toast.classList.add('on');
  clearTimeout(S.toastTimer);
  S.toastTimer = setTimeout(() => els.toast.classList.remove('on'), duration);
}

function handleApiError(error, fallback) {
  if (error instanceof ApiError && error.code === 'unauthorized') {
    redirectToLogin();
    return true;
  }
  const message = error && error.message ? error.message : fallback;
  toast(message || fallback || '出错了');
  return false;
}

/* ---------------- 消息模型 ---------------- */

function normalizeMessage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const seq = raw.seq === null || raw.seq === undefined ? null : Number(raw.seq);
  return {
    id: raw.id === null || raw.id === undefined ? null : raw.id,
    seq: Number.isFinite(seq) ? seq : null,
    kind: raw.kind || 'text',
    text: typeof raw.body === 'string' ? raw.body : '',
    senderId: raw.senderId === null || raw.senderId === undefined ? null : raw.senderId,
    mediaId: raw.mediaId || null,
    recalled: !!(raw.recalledAt || raw.recalled),
    createdAt: toTimestamp(raw.createdAt),
    clientId: raw.clientId || '',
    status: 'sent',
    local: false,
  };
}

function sortMessages() {
  S.messages.sort((a, b) => {
    const sa = a.seq === null || a.seq === undefined ? Number.MAX_SAFE_INTEGER : a.seq;
    const sb = b.seq === null || b.seq === undefined ? Number.MAX_SAFE_INTEGER : b.seq;
    if (sa !== sb) return sa - sb;
    return (a.createdAt || 0) - (b.createdAt || 0);
  });
}

function mergeMessage(raw) {
  const message = normalizeMessage(raw);
  if (!message) return null;

  const existing = S.messages.find((item) =>
    (message.id !== null && item.id !== null && String(item.id) === String(message.id)) ||
    (message.seq !== null && item.seq !== null && item.seq === message.seq) ||
    (message.clientId && item.clientId && item.clientId === message.clientId)
  );

  if (existing) {
    Object.assign(existing, message);
    existing.local = false;
    existing.status = 'sent';
    existing.error = '';
    if (message.seq !== null) S.lastSeq = Math.max(S.lastSeq, message.seq);
    return existing;
  }

  S.messages.push(message);
  if (message.seq !== null) S.lastSeq = Math.max(S.lastSeq, message.seq);
  sortMessages();
  return message;
}

function removeLocal(clientId) {
  const index = S.messages.findIndex((item) => item.local && item.clientId === clientId);
  if (index >= 0) S.messages.splice(index, 1);
}

function replaceSentMessages(items) {
  const locals = S.messages.filter((item) => item.local);
  const next = (Array.isArray(items) ? items : []).map(normalizeMessage).filter(Boolean);
  const seen = new Set();
  const seenClient = new Set();
  S.messages = next.concat(locals).filter((item) => {
    const key = item.seq !== null
      ? `s:${item.seq}`
      : item.id !== null
        ? `i:${item.id}`
        : `l:${item.clientId}:${item.createdAt}`;
    if (seen.has(key)) return false;
    seen.add(key);
    if (item.clientId) {
      if (seenClient.has(item.clientId)) return false;
      seenClient.add(item.clientId);
    }
    return true;
  });
  for (const item of S.messages) {
    if (item.seq !== null) S.lastSeq = Math.max(S.lastSeq, item.seq);
  }
  sortMessages();
}

/* ---------------- 状态 ---------------- */

function applyState(data) {
  if (!data) return;
  if (data.me) S.me = data.me;
  S.room = data.room || null;
  S.members = Array.isArray(data.members) ? data.members.slice() : [];

  const doors = new Map();
  const list = Array.isArray(data.doors) ? data.doors : [];
  for (const door of list) {
    if (door && door.by !== null && door.by !== undefined) {
      doors.set(String(door.by), typeof door.line === 'string' ? door.line : '');
    }
  }
  S.doors = doors;
}

function applyFeed(data, { replace = false } = {}) {
  if (!data) return;
  const items = Array.isArray(data.items) ? data.items : [];
  if (replace) replaceSentMessages(items);
  else {
    for (const item of items) mergeMessage(item);
    sortMessages();
  }
  const maxSeq = Number(data.maxSeq);
  if (Number.isFinite(maxSeq)) S.lastSeq = Math.max(S.lastSeq, maxSeq);
  if (data.door === 'closed' && S.me && !S.doors.has(String(S.me.id))) {
    S.doors.set(String(S.me.id), '');
  }
}

/* ---------------- 渲染 ---------------- */

function renderHeader() {
  els.roomName.textContent = (S.room && S.room.name) || '房间';
  if (!S.room) {
    els.roomCode.textContent = '房间码 · —';
    els.roomCode.title = '';
    return;
  }
  if (S.room.joinCode) {
    els.roomCode.textContent = `房间码 · ${S.room.joinCode}`;
    els.roomCode.title = `房间码 ${S.room.joinCode}`;
  } else {
    els.roomCode.textContent = '房间码 · 已满员';
    els.roomCode.title = '房间满了，房间码不再展示';
  }
}

function renderDoorState() {
  const meClosed = isMyDoorClosed();
  const partner = partnerMember();

  els.myDoorChip.textContent = meClosed ? '我 · 关着门' : '我 · 门开着';
  els.myDoorChip.classList.toggle('closed', meClosed);
  els.myDoorChip.title = meClosed ? (doorLine(S.me && S.me.id) || '门关着') : '';

  if (partner) {
    const closed = isTheirDoorClosed();
    els.theirDoorChip.hidden = false;
    els.theirDoorChip.textContent = `${partner.username || '对方'} · ${closed ? '关着门' : '门开着'}`;
    els.theirDoorChip.classList.toggle('closed', closed);
    els.theirDoorChip.classList.remove('empty');
    els.theirDoorChip.title = closed ? (doorLine(partner.id) || '对方关着门') : '';
  } else {
    els.theirDoorChip.hidden = false;
    els.theirDoorChip.textContent = '还没人进来';
    els.theirDoorChip.classList.remove('closed');
    els.theirDoorChip.classList.add('empty');
    els.theirDoorChip.title = '';
  }

  els.closeDoorBtn.hidden = meClosed;
  els.app.classList.toggle('is-closed', meClosed);
  els.closedLine.textContent = meClosed ? (doorLine(S.me && S.me.id) || '门关着') : '门关着';
}

function renderComposer() {
  const closed = isMyDoorClosed();
  const hasRoom = !!S.room;
  if (!closed) S.knockMode = false;

  els.composerMain.hidden = closed || !hasRoom;
  els.closedComposer.hidden = !closed || !hasRoom || S.knockMode;
  els.cardComposer.hidden = !closed || !hasRoom || !S.knockMode;

  els.imageBtn.disabled = S.imageSending || !hasRoom;
  els.sendBtn.disabled = !S.me || !hasRoom;
  if (S.knockMode) updateCardCount();
}

function messageHtml(message) {
  if (message.kind === 'card') {
    const who = isMine(message) ? '我递出的卡片' : `${partnerName()} 递来的卡片`;
    const meta = message.recalled ? '已撤回' : `${who} · ${hhmm(message.createdAt)}`;
    return `<div class="msg card">
      <div class="card-bubble"><span class="msg-tag">卡片</span>${esc(message.text)}</div>
      <div class="meta">${esc(meta)}</div>
    </div>`;
  }

  const mine = isMine(message);
  const side = mine ? 'right' : 'left';
  let bubble;

  if (message.recalled) {
    bubble = '<div class="bubble recalled">已撤回</div>';
  } else if (message.kind === 'image') {
    bubble = `<div class="bubble img-bubble"><div class="img-box"><div class="img-placeholder">图片</div><img class="msg-img" data-media-id="${esc(message.mediaId || '')}" alt="图片" /></div></div>`;
  } else if (message.kind === 'voice') {
    bubble = '<div class="bubble">语音消息</div>';
  } else {
    bubble = `<div class="bubble">${esc(message.text)}</div>`;
  }

  const meta = message.recalled
    ? hhmm(message.createdAt)
    : message.local && message.status === 'sending'
      ? '发送中…'
      : hhmm(message.createdAt);
  const failed = message.local && message.status === 'failed' ? '<div class="fail">发送失败</div>' : '';

  return `<div class="msg ${side}">${bubble}<div class="meta">${esc(meta)}</div>${failed}</div>`;
}

function isNearBottom() {
  const el = els.feed;
  return el.scrollHeight - el.scrollTop - el.clientHeight < 90;
}

function renderFeed(forceBottom = false) {
  if (S.bootFailed) return;

  if (S.loading) {
    els.feed.innerHTML = '<div class="feed-empty">正在进入房间…</div>';
    return;
  }

  if (!S.messages.length) {
    els.feed.innerHTML = '<div class="feed-empty"><div>还没有消息</div><div class="empty-sub">说第一句，或者关上门留一句</div></div>';
    return;
  }

  const atBottom = isNearBottom();
  let html = '';
  let lastDay = '';
  for (const message of S.messages) {
    const key = dayKey(message.createdAt);
    if (key !== lastDay) {
      html += `<div class="sep">${esc(dayLabel(message.createdAt))}</div>`;
      lastDay = key;
    }
    html += messageHtml(message);
  }

  els.feed.innerHTML = html;
  loadFeedImages();
  if (forceBottom || atBottom) {
    requestAnimationFrame(() => {
      els.feed.scrollTop = els.feed.scrollHeight;
    });
  }
}

function renderBootError(error) {
  S.loading = false;
  S.bootFailed = true;
  const reason = error && error.message ? error.message : '连不上房间';
  els.feed.innerHTML = `<div class="feed-empty">
    <div>${esc(reason)}</div>
    <div class="empty-sub">检查后端 ${esc(getBase())} 是否在跑</div>
    <button class="retry-btn" type="button" data-retry>重新试试</button>
  </div>`;
}

/* ---------------- 图片 ---------------- */

function applyImage(img, box, url) {
  if (!img.isConnected) return;
  if (img.src !== url) img.src = url;
  img.classList.add('loaded');
  if (box) {
    box.classList.add('has-image');
    box.classList.remove('failed');
  }
}

function failImage(box, text) {
  if (!box) return;
  box.classList.add('failed');
  const placeholder = box.querySelector('.img-placeholder');
  if (placeholder) placeholder.textContent = text;
}

function loadImage(img) {
  const mediaId = img.getAttribute('data-media-id');
  const box = img.closest('.img-box');
  if (!mediaId) {
    failImage(box, '图片不可用');
    return;
  }

  if (S.imageUrls.has(mediaId)) {
    applyImage(img, box, S.imageUrls.get(mediaId));
    return;
  }

  let pending = S.imageLoads.get(mediaId);
  if (!pending) {
    pending = fetch(getBase() + '/v1/media/' + encodeURIComponent(mediaId), {
      headers: { authorization: 'Bearer ' + getToken() },
    })
      .then(async (res) => {
        if (res.status === 401) {
          setToken(null);
          redirectToLogin();
          throw new Error('unauthorized');
        }
        if (!res.ok) throw new Error('图片加载失败');
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        S.imageUrls.set(mediaId, url);
        return url;
      })
      .finally(() => {
        S.imageLoads.delete(mediaId);
      });
    S.imageLoads.set(mediaId, pending);
  }

  pending
    .then((url) => {
      // 渲染可能在请求回来前又发生一次；此时旧节点已经不在文档里。
      if (img.isConnected) applyImage(img, box, url);
    })
    .catch(() => {
      if (img.isConnected) failImage(box, '图片加载失败');
    });
}

function loadFeedImages() {
  const images = els.feed.querySelectorAll('img[data-media-id]');
  for (const img of images) loadImage(img);
}

/* ---------------- 拉取 / 同步 ---------------- */

async function refreshState() {
  try {
    const data = await getRoomState();
    applyState(data);
    renderHeader();
    renderDoorState();
    renderComposer();
  } catch (error) {
    if (error instanceof ApiError && error.code === 'unauthorized') redirectToLogin();
  }
}

async function loadMoreHistory(firstMaxSeq) {
  let cursor = Number(firstMaxSeq) || 0;
  let pages = 0;
  while (pages < HISTORY_PAGE_GUARD) {
    const data = await feed(cursor);
    if (data.door === 'closed') return;
    for (const item of Array.isArray(data.items) ? data.items : []) mergeMessage(item);
    const next = Number(data.maxSeq);
    if (Number.isFinite(next)) S.lastSeq = Math.max(S.lastSeq, next);
    if (!data.hasMore) return;
    if (!Number.isFinite(next) || next <= cursor) return;
    cursor = next;
    pages += 1;
  }
  sortMessages();
}

async function pullAfter(after) {
  try {
    const data = await feed(after);
    applyFeed(data);
    renderFeed();
  } catch (error) {
    if (error instanceof ApiError && error.code === 'unauthorized') {
      redirectToLogin();
      return;
    }
    if (!error || error.code !== 'network') handleApiError(error, '补拉失败');
  }
}

async function reloadHistory() {
  let cursor = 0;
  let maxSeq = 0;
  let pages = 0;
  const items = [];

  while (pages < HISTORY_PAGE_GUARD) {
    const data = await feed(cursor);
    if (data.door === 'closed') return;
    if (Array.isArray(data.items)) items.push(...data.items);
    const next = Number(data.maxSeq);
    if (Number.isFinite(next)) maxSeq = Math.max(maxSeq, next);
    if (!data.hasMore) break;
    if (!Number.isFinite(next) || next <= cursor) break;
    cursor = next;
    pages += 1;
  }

  replaceSentMessages(items);
  S.lastSeq = Math.max(S.lastSeq, maxSeq);
  renderFeed();
}

async function resync() {
  if (S.resyncing) {
    S.resyncAgain = true;
    return;
  }
  S.resyncing = true;
  try {
    const [stateData, delta] = await Promise.all([getRoomState(), feed(S.lastSeq)]);
    applyState(stateData);
    applyFeed(delta);
    renderHeader();
    renderDoorState();
    renderComposer();
    renderFeed();
  } catch (error) {
    if (error instanceof ApiError && error.code === 'unauthorized') {
      redirectToLogin();
      return;
    }
    if (!error || error.code !== 'network') handleApiError(error, '同步失败');
  } finally {
    S.resyncing = false;
    if (S.resyncAgain) {
      S.resyncAgain = false;
      resync();
    }
  }
}

/* ---------------- 发送 ---------------- */

function createLocalText(text, clientId) {
  return {
    id: `local-${clientId}`,
    seq: null,
    kind: 'text',
    text,
    senderId: S.me ? S.me.id : null,
    mediaId: null,
    recalled: false,
    createdAt: Date.now(),
    clientId,
    status: 'sending',
    local: true,
  };
}

async function sendCurrentText() {
  if (isMyDoorClosed()) {
    toast('门关着，先开门');
    return;
  }
  const text = els.textInput.value.trim();
  if (!text) return;
  if (charLength(text) > MAX_TEXT) {
    toast('太长了');
    return;
  }

  const clientId = newClientId();
  const local = createLocalText(text, clientId);
  els.textInput.value = '';
  S.messages.push(local);
  sortMessages();
  renderFeed(true);

  try {
    const data = await sendText(text, clientId);
    const message = data && data.message;
    if (message) {
      removeLocal(clientId);
      mergeMessage(message);
      sortMessages();
      renderFeed(true);
    } else {
      local.status = 'failed';
      renderFeed();
    }
  } catch (error) {
    local.status = 'failed';
    local.error = error && error.message ? error.message : '';
    if (error instanceof ApiError && error.code === 'door_closed') await refreshState();
    handleApiError(error, '发送失败');
    renderFeed();
  }
}

async function handleImageFile(file) {
  if (!file) return;
  if (!file.type || !file.type.startsWith('image/')) {
    toast('只能发图片');
    return;
  }
  if (isMyDoorClosed()) {
    toast('门关着，先开门');
    return;
  }
  if (S.imageSending) return;

  S.imageSending = true;
  renderComposer();

  try {
    const media = await uploadImage(file);
    if (!media || !media.id) throw new Error('图片上传失败');
    const data = await sendImage(media.id, newClientId());
    const message = data && data.message;
    if (message) {
      mergeMessage(message);
      sortMessages();
      renderFeed(true);
    } else {
      toast('图片没有发出去');
    }
  } catch (error) {
    if (error instanceof ApiError && error.code === 'door_closed') await refreshState();
    handleApiError(error, '图片发送失败');
  } finally {
    S.imageSending = false;
    renderComposer();
  }
}

/* ---------------- 关门 / 开门 ---------------- */

function updateCloseCount() {
  els.closeLineCount.textContent = `${charLength(els.closeLineInput.value)} / ${MAX_LINE}`;
}

function updateCardCount() {
  els.cardCount.textContent = `${charLength(els.cardInput.value)} / ${MAX_CARD}`;
}

function openCloseSheet() {
  if (!S.me || isMyDoorClosed()) return;
  els.closeLineInput.value = '';
  updateCloseCount();
  els.closeSheet.hidden = false;
  requestAnimationFrame(() => els.closeLineInput.focus());
}

function closeCloseSheet() {
  els.closeSheet.hidden = true;
}

async function submitCloseDoor() {
  if (!S.me) return;
  const line = els.closeLineInput.value.trim();
  if (!line) {
    toast('说点什么再关');
    return;
  }
  if (charLength(line) > MAX_LINE) {
    toast(`最多 ${MAX_LINE} 字`);
    return;
  }

  els.closeConfirmBtn.disabled = true;
  try {
    const data = await closeDoor(line);
    const door = data && data.door;
    S.doors.set(String(S.me.id), (door && door.line) || line);
    closeCloseSheet();
    renderDoorState();
    renderComposer();
    toast('门关上了');
  } catch (error) {
    handleApiError(error, '关不上门');
  } finally {
    els.closeConfirmBtn.disabled = false;
  }
}

function openKnockMode() {
  if (!isMyDoorClosed()) return;
  S.knockMode = true;
  els.cardInput.value = '';
  updateCardCount();
  renderComposer();
  requestAnimationFrame(() => els.cardInput.focus());
}

function cancelKnock() {
  S.knockMode = false;
  renderComposer();
}

async function submitKnock() {
  if (!S.me || !isMyDoorClosed()) return;
  const card = els.cardInput.value.trim();
  if (!card) {
    toast('先写一句');
    return;
  }
  if (charLength(card) > MAX_CARD) {
    toast(`最多 ${MAX_CARD} 字`);
    return;
  }

  // 关着门期间对方说的话 seq 都小于这张卡；补拉必须从卡片之前的水位开始。
  const after = S.lastSeq;
  els.cardSendBtn.disabled = true;

  try {
    const data = await knock(card);
    const message = data && data.message;
    if (!message) {
      toast('没有递出去，再试一次');
      return;
    }

    S.doors.delete(String(S.me.id));
    mergeMessage(message);
    sortMessages();
    S.knockMode = false;
    els.cardInput.value = '';
    updateCardCount();
    renderDoorState();
    renderComposer();
    renderFeed(true);
    toast('门开了');

    await pullAfter(after);
  } catch (error) {
    handleApiError(error, '开门失败');
  } finally {
    els.cardSendBtn.disabled = false;
  }
}

/* ---------------- 实时 ---------------- */

function handleStreamState(state) {
  if (S.leaving) return;
  if (state === 'open') {
    els.netBanner.hidden = true;
  } else {
    els.netBanner.hidden = false;
  }
}

function handleStreamEvent(event) {
  if (!event || typeof event !== 'object') return;

  if (event.type === 'message') {
    if (!event.message) return;
    const atBottom = isNearBottom();
    mergeMessage(event.message);
    sortMessages();
    renderFeed(atBottom || isMine(event.message));
    return;
  }

  if (event.type === 'door') {
    if (event.by !== null && event.by !== undefined) {
      if (event.state === 'closed') {
        S.doors.set(String(event.by), typeof event.line === 'string' ? event.line : '');
      } else if (event.state === 'open') {
        S.doors.delete(String(event.by));
      }
    }
    renderDoorState();
    renderComposer();
    return;
  }

  if (event.type === 'recall') {
    if (event.id === null || event.id === undefined) return;
    const target = S.messages.find((message) => message.id !== null && String(message.id) === String(event.id));
    if (target) {
      target.recalled = true;
      target.text = '';
      target.mediaId = null;
      renderFeed();
    }
    return;
  }

  if (event.type === 'day') {
    reloadHistory().catch((error) => {
      if (error instanceof ApiError && error.code === 'unauthorized') redirectToLogin();
    });
    return;
  }

  if (event.type === 'hello') {
    els.netBanner.hidden = true;
    resync();
  }
}

function connectStream() {
  if (S.streamClose) {
    S.streamClose();
    S.streamClose = null;
  }
  try {
    S.streamClose = openStream(handleStreamEvent, handleStreamState);
  } catch {
    els.netBanner.hidden = false;
  }
}

/* ---------------- 启动 / 退出 ---------------- */

async function bootRoom() {
  if (!getToken()) {
    redirectToLogin();
    return;
  }

  S.loading = true;
  S.bootFailed = false;
  renderFeed();

  try {
    // 先拉房间状态和历史消息；之后的增量靠 feed(lastSeq) + SSE。
    const [stateData, firstFeed] = await Promise.all([getRoomState(), feed(0)]);
    applyState(stateData);
    applyFeed(firstFeed, { replace: true });

    if (firstFeed.hasMore) await loadMoreHistory(firstFeed.maxSeq);
    sortMessages();

    S.loading = false;
    renderHeader();
    renderDoorState();
    renderComposer();
    renderFeed(true);

    if (!S.room) {
      els.feed.innerHTML = '<div class="feed-empty"><div>还没有房间</div><div class="empty-sub">先回登录页，注册或进一间房</div></div>';
      return;
    }

    connectStream();
  } catch (error) {
    if (error instanceof ApiError && error.code === 'unauthorized') {
      redirectToLogin();
      return;
    }
    renderBootError(error);
  }
}

async function doLogout() {
  els.logoutBtn.disabled = true;
  try {
    await logout();
  } catch {
    // logout() 一定会在 finally 里清 token，这里不再拦着页面走。
  } finally {
    redirectToLogin();
  }
}

/* ---------------- 事件 ---------------- */

els.logoutBtn.addEventListener('click', doLogout);

els.sendBtn.addEventListener('click', sendCurrentText);
els.textInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    sendCurrentText();
  }
});

els.imageBtn.addEventListener('click', () => {
  if (!isMyDoorClosed()) els.imageFile.click();
});
els.imageFile.addEventListener('change', () => {
  const file = els.imageFile.files && els.imageFile.files[0];
  els.imageFile.value = '';
  handleImageFile(file);
});

els.closeDoorBtn.addEventListener('click', openCloseSheet);
els.closeCancelBtn.addEventListener('click', closeCloseSheet);
els.closeSheet.querySelector('[data-close-sheet]').addEventListener('click', closeCloseSheet);
els.closeConfirmBtn.addEventListener('click', submitCloseDoor);
els.closeLineInput.addEventListener('input', updateCloseCount);
els.closeLineInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    submitCloseDoor();
  }
});

els.knockOpenBtn.addEventListener('click', openKnockMode);
els.cardCancelBtn.addEventListener('click', cancelKnock);
els.cardSendBtn.addEventListener('click', submitKnock);
els.cardInput.addEventListener('input', updateCardCount);
els.cardInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    submitKnock();
  }
});

document.addEventListener('click', (event) => {
  const retry = event.target.closest('[data-retry]');
  if (retry) bootRoom();
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (!els.closeSheet.hidden) {
    closeCloseSheet();
    return;
  }
  if (S.knockMode) cancelKnock();
});

window.addEventListener('pagehide', (event) => {
  // 进 bfcache 时页面可能原样回来，别把已经加载好的图片和实时连接一起拆掉。
  if (event.persisted) return;
  if (S.streamClose) {
    S.streamClose();
    S.streamClose = null;
  }
  for (const url of S.imageUrls.values()) URL.revokeObjectURL(url);
  S.imageUrls.clear();
});

bootRoom();
