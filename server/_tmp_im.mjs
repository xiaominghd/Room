const base = 'http://127.0.0.1:8080';
const j = (r) => r.json();
const ph = () => '137' + Math.floor(10000000 + Math.random() * 89999999);
const a = await fetch(base + '/v1/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: ph(), password: '12345678' }) }).then(j);
const b = await fetch(base + '/v1/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: ph(), password: '12345678', code: a.room.joinCode }) }).then(j);
console.log('同一间房:', a.room.id === b.room.id, '| B 的码:', b.room.joinCode);
const res = await fetch(base + '/v1/stream?token=' + b.token);
const reader = res.body.getReader(); const dec = new TextDecoder();
const got = [];
const pump = (async () => {
  const t0 = Date.now();
  while (Date.now() - t0 < 3000) {
    const { value } = await reader.read();
    if (!value) break;
    for (const chunk of dec.decode(value).split('\n\n')) {
      if (!chunk.startsWith('data: ')) continue;
      const o = JSON.parse(chunk.slice(6));
      if (o.type === 'message') got.push(o.message.body);
    }
  }
})();
const h = { 'content-type': 'application/json', authorization: 'Bearer ' + a.token };
await new Promise(r => setTimeout(r, 200));
await fetch(base + '/v1/messages', { method: 'POST', headers: h, body: JSON.stringify({ text: '第一条', clientId: 'c1' }) });
await fetch(base + '/v1/messages', { method: 'POST', headers: h, body: JSON.stringify({ text: '第二条', clientId: 'c2' }) });
await new Promise(r => setTimeout(r, 300));
await fetch(base + '/v1/door/close', { method: 'POST', headers: { ...h, authorization: 'Bearer ' + b.token }, body: JSON.stringify({ line: '睡了' }) });
await fetch(base + '/v1/messages', { method: 'POST', headers: h, body: JSON.stringify({ text: '关门之后这条', clientId: 'c3' }) });
await new Promise(r => setTimeout(r, 600));
console.log('B 实时收到:', JSON.stringify(got));
console.log('关门后那条被挡:', !got.includes('关门之后这条'));
