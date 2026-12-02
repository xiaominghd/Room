// 连真后端：一个最小客户端，用来手动试 API。
// 不参与 demo 的假数据（S），只用 fetch + EventSource 打 server/api。
(function () {
  const $ = (id) => document.getElementById(id);
  const state = { token: '', me: null, room: null, items: [], es: null };

  // 后端地址：留空就跟页面同主机（从 10.x 打开就连 10.x:8080，从本机打开就连本机）。
  const base = () => {
    const v = ($('lvBase').value || '').trim().replace(/\/+$/, '');
    if (v) return v;
    const host = (typeof location !== 'undefined' && location.hostname) || '127.0.0.1';
    return `http://${host}:8080`;
  };
  const esc = (s) => String(s || '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));

  function say(text, bad) {
    const el = $('lvStatus');
    if (!el) return;
    el.textContent = text;
    el.style.color = bad ? 'var(--rust)' : 'var(--ink3)';
  }

  function door(text) {
    const el = $('lvDoor');
    if (el) el.textContent = text;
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

  function render() {
    const box = $('lvFeed');
    if (!box) return;
    if (!state.items.length) {
      box.textContent = '（还没有消息）';
      return;
    }
    box.innerHTML = state.items
      .map((m) => {
        const card = m.kind === 'card' ? '［卡片］' : '';
        const body = m.recalledAt ? '（已撤回）' : esc(m.body || '');
        return `<div class="lv-row"><b>#${m.seq}</b><span>${card}${body}</span></div>`;
      })
      .join('');
    box.scrollTop = box.scrollHeight;
  }

  function merge(items) {
    const map = new Map(state.items.map((m) => [m.seq, m]));
    for (const m of items) map.set(m.seq, { ...(map.get(m.seq) || {}), ...m });
    state.items = [...map.values()].sort((a, b) => a.seq - b.seq);
    render();
  }

  function paintRoom() {
    if (!state.room) return;
    $('lvRoom').textContent = state.room.name || '—';
    $('lvCode').textContent = state.room.joinCode || '已满员';
  }

  async function refresh() {
    const feed = await api('GET', '/v1/feed?after=0');
    if (feed.door === 'closed') {
      door('门：关着（收不到消息）');
      return;
    }
    door('门：开着');
    merge(feed.items);
  }

  // 实时推送：对方一发就出现，不用刷新
  function openStream() {
    if (state.es) state.es.close();
    const es = new EventSource(base() + '/v1/stream?token=' + encodeURIComponent(state.token));
    state.es = es;
    es.onopen = () => say('实时已连接 · ' + (state.me && state.me.name ? state.me.name : ''));
    es.onerror = () => say('实时断开，正在自动重连…', true);
    es.onmessage = (ev) => {
      let o;
      try { o = JSON.parse(ev.data); } catch { return; }
      if (o.type === 'hello') return;
      if (o.type === 'message') {
        merge([o.message]);
        return;
      }
      if (o.type === 'recall') {
        const m = state.items.find((x) => x.seq === o.id || x.id === o.id);
        if (m) { m.recalledAt = 'now'; m.body = null; render(); }
        return;
      }
      if (o.type === 'door') {
        door(o.state === 'closed' ? '门：关着（对方关的）' : '门：开着');
      }
    };
  }

  async function afterLogin(data) {
    state.token = data.token;
    state.me = data.user;
    const st = await api('GET', '/v1/room/state');
    state.room = st.room;
    paintRoom();
    say('已连上：' + (state.me.name || ''));
    await refresh();
    openStream();
  }

  function bind(id, fn) {
    const el = $(id);
    if (el) el.addEventListener('click', () => fn().catch((e) => say('出错：' + e.message, true)));
  }

  bind('lvRegister', async () => {
    const phone = $('lvPhone').value.trim();
    const password = $('lvPass').value;
    const code = ($('lvCodeInput') ? $('lvCodeInput').value.trim() : '');
    const data = await api('POST', '/v1/auth/register', { phone, password, code: code || undefined });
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
    const box = $('lvText');
    box.value = '';
    say('发送中…');
    await api('POST', '/v1/messages', { text, clientId: 'live-' + Date.now() });
    say('已发送');
    await refresh();
  });

  bind('lvClose', async () => {
    const line = $('lvLine').value.trim();
    if (!line) return say('关门那句不能空', true);
    await api('POST', '/v1/door/close', { line });
    $('lvLine').value = '';
    say('门关上了');
    door('门：关着（你关的）');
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

  // 回车直接登录，省得以为没反应
  ['lvPhone', 'lvPass'].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('lvLogin').click(); });
  });
})();
