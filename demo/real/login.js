// 房间 · 登录 / 注册入口
// 只调用 ./api.js 里的真实接口；token 的保存由 api.js 负责，成功后直接进房间。
import { register, login, setBase, getBase, getToken, ApiError } from './api.js';

const $ = (id) => document.getElementById(id);

const SUBMIT_LABELS = {
  login: '进入房间',
  register: '注册并进入',
};

// 把后端的 code 翻成人话。没列的 code 走兜底。
const MESSAGES = Object.freeze({
  phone_taken: '这个手机号注册过，直接登录就好。',
  bad_credential: '手机号或密码不对。',
  no_such_room: '房间码不对，再核对一下。',
  room_full: '房间满了，两个人已经到齐。',
  room_closed: '这间房已经不会再进人了。',
  bad_phone: '手机号格式不对，要 11 位、1 开头。',
  weak_password: '密码至少 8 位，不能全是空格。',
  network: '连不上服务器，检查一下服务器地址和网络。',
  too_many_attempts: '试太多次了，过一会儿再试。',
  account_deleted: '这个账号已经注销。',
  temp_password_expired: '临时密码过期了，找运营者再要一个。',
  must_change_password: '先用临时密码改一下密码。',
  bad_json: '请求格式不对，刷新页面再试。',
  unauthorized: '登录过期了，请重新登录。',
  http_401: '登录过期了，请重新登录。',
});

const state = {
  mode: 'login',
  busy: false,
};

const els = {
  tabs: $('authTabs'),
  tabLogin: $('tab-login'),
  tabRegister: $('tab-register'),
  loginForm: $('loginForm'),
  registerForm: $('registerForm'),
  loginPhone: $('loginPhone'),
  loginPassword: $('loginPassword'),
  loginSubmit: $('loginSubmit'),
  registerPhone: $('registerPhone'),
  registerPassword: $('registerPassword'),
  registerCode: $('registerCode'),
  registerSubmit: $('registerSubmit'),
  error: $('authError'),
  errorText: $('authErrorText'),
  serverDetails: $('serverDetails'),
  serverBase: $('serverBase'),
  serverSave: $('serverSave'),
  serverNow: $('serverNow'),
  serverHint: $('serverHint'),
};

/* ---------------- 错误 ---------------- */

function clearError() {
  els.error.hidden = true;
  els.errorText.textContent = '';
}

function showError(message) {
  els.errorText.textContent = message;
  els.error.hidden = false;
}

function describe(error, mode) {
  const code = error instanceof ApiError ? error.code : '';

  // api.js 把所有 401 统一收成 unauthorized；登录页上的 401 就是账号密码不对。
  if (mode === 'login' && (code === 'unauthorized' || code === 'http_401')) {
    return MESSAGES.bad_credential;
  }

  if (code && MESSAGES[code]) return MESSAGES[code];

  if (code.startsWith('http_5')) return '服务器开了个小差，过一会儿再试。';
  if (code.startsWith('http_4')) return '这个地址不像是房间的后端，检查一下底部的「服务器」。';

  if (error instanceof ApiError && /[\u4e00-\u9fa5]/.test(error.message || '')) {
    return error.message;
  }

  return '出了点问题，再试一次。';
}

function fieldForError(error, mode) {
  const code = error instanceof ApiError ? error.code : '';

  if (code === 'bad_phone' || code === 'phone_taken') {
    return mode === 'register' ? els.registerPhone : els.loginPhone;
  }
  if (code === 'weak_password') return els.registerPassword;
  if (code === 'bad_credential' || code === 'unauthorized' || code === 'http_401') {
    return els.loginPassword;
  }
  if (code === 'no_such_room') return els.registerCode;

  return null;
}

/* ---------------- 登录 / 注册 tab ---------------- */

function setMode(mode, { writeHash = true, carryPhone = true } = {}) {
  const next = mode === 'register' ? 'register' : 'login';
  const isRegister = next === 'register';
  state.mode = next;

  if (carryPhone) {
    const from = isRegister ? els.loginPhone : els.registerPhone;
    const to = isRegister ? els.registerPhone : els.loginPhone;
    if (!to.value && from.value) to.value = from.value;
  }

  els.tabs.dataset.active = next;
  els.tabLogin.setAttribute('aria-selected', String(!isRegister));
  els.tabRegister.setAttribute('aria-selected', String(isRegister));
  els.tabLogin.tabIndex = isRegister ? -1 : 0;
  els.tabRegister.tabIndex = isRegister ? 0 : -1;

  els.loginForm.hidden = isRegister;
  els.registerForm.hidden = !isRegister;
  clearError();

  if (writeHash) {
    try {
      history.replaceState(null, '', isRegister ? '#register' : '#login');
    } catch {
      /* file:// 等环境不让改 history 时忽略，页面照常用 */
    }
  }
}

function moveTab(direction) {
  if (state.busy) return;

  if (direction === 'home') {
    setMode('login');
    els.tabLogin.focus();
    return;
  }
  if (direction === 'end') {
    setMode('register');
    els.tabRegister.focus();
    return;
  }

  const next = state.mode === 'login' ? 'register' : 'login';
  setMode(next);
  (next === 'login' ? els.tabLogin : els.tabRegister).focus();
}

function initTabs() {
  els.tabLogin.addEventListener('click', () => {
    if (!state.busy) setMode('login');
  });
  els.tabRegister.addEventListener('click', () => {
    if (!state.busy) setMode('register');
  });

  for (const tab of [els.tabLogin, els.tabRegister]) {
    tab.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        moveTab('next');
      } else if (event.key === 'Home') {
        event.preventDefault();
        moveTab('home');
      } else if (event.key === 'End') {
        event.preventDefault();
        moveTab('end');
      }
    });
  }

  window.addEventListener('hashchange', () => {
    if (state.busy) return;
    const mode = location.hash === '#register' ? 'register' : 'login';
    if (mode !== state.mode) setMode(mode, { writeHash: false });
  });
}

/* ---------------- 提交 ---------------- */

function setBusy(busy) {
  state.busy = busy;

  const submit = state.mode === 'register' ? els.registerSubmit : els.loginSubmit;
  els.loginSubmit.disabled = busy;
  els.registerSubmit.disabled = busy;

  submit.querySelector('.auth-submit-label').textContent = busy
    ? (state.mode === 'register' ? '正在注册…' : '正在进入…')
    : SUBMIT_LABELS[state.mode];

  const form = state.mode === 'register' ? els.registerForm : els.loginForm;
  form.setAttribute('aria-busy', busy ? 'true' : 'false');
}

async function submit(mode, event) {
  event.preventDefault();
  if (state.busy) return;

  clearError();

  const isRegister = mode === 'register';
  const phoneInput = isRegister ? els.registerPhone : els.loginPhone;
  const passwordInput = isRegister ? els.registerPassword : els.loginPassword;
  const phone = phoneInput.value.trim();
  const password = passwordInput.value;
  const code = isRegister
    ? els.registerCode.value.replace(/\s+/g, '').toUpperCase()
    : '';

  if (!phone) {
    showError('先填手机号。');
    phoneInput.focus();
    return;
  }
  if (!password) {
    showError('先填密码。');
    passwordInput.focus();
    return;
  }

  if (isRegister && code) els.registerCode.value = code;

  // 地址框里改了但还没点「保存」时，也按新地址提交。
  if (!applyServerAddress({ announce: false })) {
    els.serverDetails.open = true;
    els.serverBase.focus();
    showError('先检查一下底部的「服务器」地址。');
    return;
  }

  setBusy(true);

  try {
    if (isRegister) {
      await register({ phone, password, code: code || undefined });
    } else {
      await login({ phone, password });
    }
    // token 已经由 api.js 存好；用 replace 是为了别让「后退」回到登录页。
    location.replace('room.html');
  } catch (error) {
    showError(describe(error, mode));
    const field = fieldForError(error, mode);
    if (field) field.focus();
    setBusy(false);
  }
}

function initForms() {
  els.loginForm.addEventListener('submit', (event) => submit('login', event));
  els.registerForm.addEventListener('submit', (event) => submit('register', event));

  for (const input of document.querySelectorAll('.auth-form input')) {
    input.addEventListener('input', clearError);
  }

  // 手机号里粘进来的空格 / 短横线顺手去掉；密码不动。
  for (const input of [els.loginPhone, els.registerPhone]) {
    input.addEventListener('blur', () => {
      const cleaned = input.value.replace(/[\s-]/g, '');
      if (cleaned !== input.value) input.value = cleaned;
    });
  }

  els.registerCode.addEventListener('blur', () => {
    const cleaned = els.registerCode.value.trim().toUpperCase();
    if (cleaned !== els.registerCode.value) els.registerCode.value = cleaned;
  });
}

/* ---------------- 密码显示 / 隐藏 ---------------- */

function initPasswordToggles() {
  for (const button of document.querySelectorAll('[data-eye]')) {
    const input = $(button.dataset.eye);
    if (!input) continue;

    button.setAttribute('aria-label', '显示密码');
    button.addEventListener('click', () => {
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      button.textContent = showing ? '显示' : '隐藏';
      button.setAttribute('aria-pressed', String(!showing));
      button.setAttribute('aria-label', showing ? '显示密码' : '隐藏密码');
      input.focus({ preventScroll: true });

      const end = input.value.length;
      try {
        input.setSelectionRange(end, end);
      } catch {
        /* 某些输入类型不支持选区，忽略 */
      }
    });
  }
}

/* ---------------- 服务器地址 ---------------- */

function pageDefaultBase() {
  let host = '127.0.0.1';
  try {
    if (location.protocol !== 'file:' && location.hostname) {
      host = location.hostname;
      if (host.includes(':') && !host.startsWith('[')) host = `[${host}]`;
    }
  } catch {
    /* 没有 location 时用本机 */
  }
  return `http://${host}:8080`;
}

function shortBase(base) {
  try {
    const url = new URL(base);
    const path = url.pathname && url.pathname !== '/' ? url.pathname.replace(/\/+$/, '') : '';
    return url.host + path;
  } catch {
    return base.replace(/^https?:\/\//i, '');
  }
}

function setServerNote(text, bad = false) {
  els.serverHint.textContent = text;
  els.serverHint.classList.toggle('is-bad', Boolean(bad));
}

function paintServer() {
  const base = getBase();
  const custom = base !== pageDefaultBase();

  els.serverNow.textContent = custom ? shortBase(base) : '同主机 :8080';
  setServerNote(`现在连接 ${base}。留空就跟随当前网页的主机。`);
}

function readServerAddress() {
  const raw = els.serverBase.value.trim();
  if (!raw) return { ok: true, value: '' };

  const candidate = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;

  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('protocol');
    if (url.search || url.hash) throw new Error('query');
    return { ok: true, value: url.href };
  } catch {
    return { ok: false, value: '' };
  }
}

function applyServerAddress({ announce = true } = {}) {
  const read = readServerAddress();

  if (!read.ok) {
    setServerNote('地址要像 http://127.0.0.1:8080。', true);
    return false;
  }

  setBase(read.value);
  els.serverBase.value = read.value ? getBase() : '';
  paintServer();

  if (announce) {
    setServerNote(
      read.value
        ? `已保存，刷新后仍会用这个地址。现在连接 ${getBase()}。`
        : `已恢复默认，跟随当前网页的主机。现在连接 ${getBase()}。`
    );
  }

  return true;
}

function initServer() {
  const base = getBase();
  const custom = base !== pageDefaultBase();

  // 输入框默认留空；只有存过自定义地址时才把它显示出来，方便改。
  els.serverBase.value = custom ? base : '';
  paintServer();

  els.serverSave.addEventListener('click', () => {
    applyServerAddress({ announce: true });
  });

  els.serverBase.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      applyServerAddress({ announce: true });
    }
  });

  els.serverBase.addEventListener('input', () => {
    if (els.serverHint.classList.contains('is-bad')) paintServer();
  });
}

/* ---------------- 启动 ---------------- */

function boot() {
  if (getToken()) {
    // 已经登录：不再问一次，直接进房间。
    location.replace('room.html');
    return;
  }

  initServer();
  initTabs();
  initForms();
  initPasswordToggles();

  const initial = location.hash === '#register' ? 'register' : 'login';
  setMode(initial, { writeHash: false });
}

boot();
