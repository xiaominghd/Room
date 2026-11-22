// 连真后端：一个最小客户端，用来手动试 API。
// 不参与 demo 的假数据（S），只用 fetch 打 server/api。
(function () {
  const $ = (id) => document.getElementById(id);
  const state = { token: '', me: null, room: null, at: 0 };

  const base = () => ($('lvBase').value || '').replace(/\/+$/, '') || 'http://127.0.0.1:8080';

  function say(text, bad) {
    const el = $('lvStatus');
    if (!el) return;
    el.textContent = text;
    el.style.color = bad ? 'var(--rust)' : 'var(--ink3)';
  }

  async function api(method, path, body) {
    const r = await fetch(base() + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(state.token ? { authorization: 'Bearer ' + state.token } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((data.error && data.error.code) || r.statusText);
    return data;
  }

  function paint() {
    if (state.room) {
      $('lvRoom').textContent = state.room.name || '—';
      $('lvCode').textContent = state.room.joinCode || '已满员';
    }
  }

  async function refresh() {
    const feed = await api('GET', '/v1/feed?after=0');
    const box = $('lvFeed');
    if (feed.door === 'closed') {
      box.textContent = '门关着，收不到消息';
      $('lvDoor').textContent = '门：关着';
      return;
    }
    $('lvDoor').textContent = '门：开着';
    box.innerHTML = feed.items.length
      ? feed.items
          .map((m) => `<div class="lv-row"><b>#${m.seq}</b><span>${m.kind === 'card' ? '［卡片］' : ''}${(m.body || '').replace(/[<>&]/g, '')}</span></div>`)
          .join('')
      : '（还没有消息）';
  }

  async function afterLogin(data) {
    state.token = data.token;
    state.me = data.user;
    const st = await api('GET', '/v1/room/state');
    state.room = st.room;
    paint();
    say('已连上：' + (state.me.name || '') + ' / ' + base());
    await refresh();
  }

  function bind(id, fn) {
    const el = $(id);
    if (el) el.addEventListener('click', () => fn().catch((e) => say('出错：' + e.message, true)));
  }

  bind('lvRegister', async () => {
    const phone = $('lvPhone').value.trim();
    const password = $('lvPass').value;
    const data = await api('POST', '/v1/auth/register', { phone, password });
    await afterLogin(data);
  });

  bind('lvLogin', async () => {
    const phone = $('lvPhone').value.trim();
    const password = $('lvPass').value;
    const data = await api('POST', '/v1/auth/login', { phone, password });
    await afterLogin(data);
  });

  bind('lvSend', async () => {
    const text = $('lvText').value.trim();
    if (!text) return say('先写一句', true);
    await api('POST', '/v1/messages', { text, clientId: 'live-' + Date.now() });
    $('lvText').value = '';
    say('发出去了');
    await refresh();
  });

  bind('lvClose', async () => {
    const line = $('lvLine').value.trim();
    if (!line) return say('关门那句不能空', true);
    await api('POST', '/v1/door/close', { line });
    $('lvLine').value = '';
    say('门关上了');
    await refresh();
  });

  bind('lvKnock', async () => {
    const card = $('lvLine').value.trim();
    if (!card) return say('开门要先写一张卡', true);
    await api('POST', '/v1/door/knock', { card });
    $('lvLine').value = '';
    say('门开了，卡片进了消息流');
    await refresh();
  });

  bind('lvRefresh', refresh);
})();
