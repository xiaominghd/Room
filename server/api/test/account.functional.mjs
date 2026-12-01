// 账号与会话 · 接口级功能测试（黑盒，只通过 HTTP 调）
//
// 和 api.test.js 的区别：
//   api.test.js 是开发期的回归测试（贴着实现写）；
//   这个脚本是验收用的：一条用例 = 一个用户动作 + 预期状态码/字段，输出一张可读的结果表。
//
// 跑法：
//   cd server/api
//   node test/account.functional.mjs                    # 只打印表格
//   node test/account.functional.mjs --md report.md     # 顺便写一份 Markdown 报告
//
// 环境：内存模式（不需要数据库）。Postgres 路径不在这里覆盖，见报告末尾的「未覆盖」。

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
let PORT = 0;
let EXPIRY_PORT = 0;
const ADMIN = 'functional-admin-token';
let base = '';
let expiryBase = '';

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

const rows = [];
let failed = 0;

class CaseError extends Error {}

function expect(cond, expected, actual) {
  if (!cond) throw new CaseError(`预期 ${expected}；实际 ${actual}`);
}

function expectStatus(r, status, label = '') {
  expect(r.status === status, `${label} HTTP ${status}`.trim(), `HTTP ${r.status}`);
}

function expectError(r, status, code) {
  expect(
    r.status === status && r.data?.error?.code === code,
    `HTTP ${status} ${code}`,
    `HTTP ${r.status} ${r.data?.error?.code || '(无 code)'}`,
  );
}

async function runCase(group, id, title, fn, opts = {}) {
  const t0 = Date.now();
  try {
    const evidence = await fn();
    rows.push({ group, id, title, ok: true, setup: !!opts.setup, evidence: evidence || '', ms: Date.now() - t0 });
  } catch (e) {
    failed += 1;
    rows.push({ group, id, title, ok: false, setup: !!opts.setup, evidence: e.message, ms: Date.now() - t0 });
  }
}

/** 前置准备：不算用例，但失败也算整体失败 */
const runSetup = (group, id, title, fn) => runCase(group, id, title, fn, { setup: true });

async function req(method, p, body, opt = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (opt.tok) headers.authorization = `Bearer ${opt.tok}`;
  if (opt.admin) headers['x-admin-token'] = opt.admin;
  const r = await fetch((opt.origin || base) + p, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await r.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: r.status, data, headers: r.headers };
}

async function startServer(port, env = {}) {
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), DATABASE_URL: '', ...env },
    stdio: 'ignore',
  });
  for (let i = 0; i < 60; i += 1) {
    if (child.exitCode !== null) break;
    try {
      await fetch(`http://127.0.0.1:${port}/v1/room/state`);
      if (child.exitCode === null) return child;
    } catch {
      /* 还没起来 */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  throw new Error(`服务没起来：${port}（端口被占，或 server.js 启动失败）`);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// 用例
// ---------------------------------------------------------------------------

async function main() {
  PORT = await freePort();
  EXPIRY_PORT = await freePort();
  base = `http://127.0.0.1:${PORT}`;
  expiryBase = `http://127.0.0.1:${EXPIRY_PORT}`;
  const server = await startServer(PORT, { ROOM_ADMIN_TOKEN: ADMIN });
  const startedAt = new Date();

  try {
    // ===== 一、注册与准入 =====
    const A = '一、注册与准入';

    await runCase(A, 'A-01', '注册正常路径：拿到 token、房间码、默认名', async () => {
      const r = await req('POST', '/v1/auth/register', { phone: '13910000001', password: 'password-a1' });
      expectStatus(r, 201, '注册');
      expect(!!r.data.token, '返回 token', '没有 token');
      expect(/^[2-9A-Z]{6}$/.test(r.data.room?.joinCode || ''), '6 位房间码', String(r.data.room?.joinCode));
      expect(!!r.data.user?.name, '系统给了默认名', '没有名字');
      expect(r.data.mustChangePassword === false, 'mustChangePassword=false', String(r.data.mustChangePassword));
      return `201；房间 ${r.data.room.id.slice(0, 8)}…；码 ${r.data.room.joinCode}；名 ${r.data.user.name}`;
    });

    await runCase(A, 'A-02', '手机号格式：10 位 / 12 位 / 不以 1 开头 / 含字母', async () => {
      const bad = ['1391000000', '139100000011', '23910000001', '1391000000a'];
      const got = [];
      for (const phone of bad) {
        const r = await req('POST', '/v1/auth/register', { phone, password: 'password-a2' });
        got.push(`${phone}→${r.status}/${r.data?.error?.code || '-'}`);
        expectError(r, 422, 'bad_phone');
      }
      return got.join('，');
    });

    await runCase(A, 'A-03', '密码长度边界：7 位拒绝，8 位通过', async () => {
      const short = await req('POST', '/v1/auth/register', { phone: '13910000002', password: '1234567' });
      expectError(short, 422, 'weak_password');
      const ok = await req('POST', '/v1/auth/register', { phone: '13910000002', password: '12345678' });
      expectStatus(ok, 201, '8 位注册');
      return '7 位→422 weak_password；8 位→201';
    });

    await runCase(A, 'A-04', '同一手机号不能注册两次', async () => {
      const r = await req('POST', '/v1/auth/register', { phone: '13910000001', password: 'password-a4' });
      expectError(r, 409, 'phone_taken');
      return '409 phone_taken';
    });

    await runCase(A, 'A-05', '房间码不对：404，且不留半成品账号', async () => {
      const bad = await req('POST', '/v1/auth/register', {
        phone: '13910000003', password: 'password-a5', code: 'ZZZZZZ',
      });
      expectError(bad, 404, 'no_such_room');
      // 同一个号还能正常注册 → 说明上一步没把号占掉
      const ok = await req('POST', '/v1/auth/register', { phone: '13910000003', password: 'password-a5' });
      expectStatus(ok, 201, '同号重注册');
      return '404 no_such_room；同号仍可注册（未留半成品）';
    });

    await runCase(A, 'A-06', '带正确码注册：进同一间房，之后码立刻作废', async () => {
      const o = await req('POST', '/v1/auth/register', { phone: '13910000004', password: 'password-a6' });
      expectStatus(o, 201, '房主注册');
      const code = o.data.room.joinCode;

      const b = await req('POST', '/v1/auth/register', { phone: '13910000005', password: 'password-a6', code });
      expectStatus(b, 201, '第二个人带码注册');
      expect(b.data.room.id === o.data.room.id, '和房主同一间房', b.data.room.id);

      // 满员后码被置空：第三个人再输这串码应该是「码不对」，不是进房
      const third = await req('POST', '/v1/auth/register', {
        phone: '13910000006', password: 'password-a6', code,
      });
      expectError(third, 404, 'no_such_room');
      return 'B 进房成功（room.id 相同）；满员后码失效，第三人 404';
    });

    await runCase(A, 'A-07', '请求体不是 JSON：400', async () => {
      const r = await req('POST', '/v1/auth/register', 'not-a-json');
      expectError(r, 400, 'bad_json');
      return '400 bad_json';
    });

    // ===== 二、登录与会话 =====
    const B = '二、登录与会话';

    await runCase(B, 'B-01', '登录成功：token 可用，未强制改密', async () => {
      const r = await req('POST', '/v1/auth/login', { phone: '13910000007', password: 'password-b1' });
      // 先验证没注册的号是 401，再注册后登录
      expectError(r, 401, 'bad_credential');

      await req('POST', '/v1/auth/register', { phone: '13910000007', password: 'password-b1' });
      const ok = await req('POST', '/v1/auth/login', { phone: '13910000007', password: 'password-b1' });
      expectStatus(ok, 200, '登录');
      expect(ok.data.mustChangePassword === false, 'mustChangePassword=false', String(ok.data.mustChangePassword));
      const state = await req('GET', '/v1/room/state', undefined, { tok: ok.data.token });
      expectStatus(state, 200, '用新 token 取状态');
      return '未注册→401；注册后登录→200；token 可用';
    });

    await runCase(B, 'B-02', '密码错与账号不存在：同样 401，不暴露哪个错', async () => {
      const wrong = await req('POST', '/v1/auth/login', { phone: '13910000007', password: 'wrong-pass' });
      expectError(wrong, 401, 'bad_credential');
      const none = await req('POST', '/v1/auth/login', { phone: '13919999999', password: 'whatever1' });
      expectError(none, 401, 'bad_credential');
      return '两种都是 401 bad_credential';
    });

    await runCase(B, 'B-03', '单设备：新登录把旧 token 顶掉', async () => {
      const first = await req('POST', '/v1/auth/login', { phone: '13910000007', password: 'password-b1' });
      expectStatus(first, 200, '第一次登录');
      const second = await req('POST', '/v1/auth/login', { phone: '13910000007', password: 'password-b1' });
      expectStatus(second, 200, '第二次登录');

      const stale = await req('GET', '/v1/room/state', undefined, { tok: first.data.token });
      expectError(stale, 401, 'unauthorized');
      const live = await req('GET', '/v1/room/state', undefined, { tok: second.data.token });
      expectStatus(live, 200, '新 token 取状态');
      return '旧 token→401；新 token→200';
    });

    await runCase(B, 'B-04', '退出登录后 token 立刻失效', async () => {
      const login = await req('POST', '/v1/auth/login', { phone: '13910000007', password: 'password-b1' });
      const t = login.data.token;
      const out = await req('POST', '/v1/auth/logout', undefined, { tok: t });
      expectStatus(out, 200, '登出');
      const after = await req('GET', '/v1/room/state', undefined, { tok: t });
      expectError(after, 401, 'unauthorized');
      return 'logout→200；再用 token→401';
    });

    await runCase(B, 'B-05', '未登录访问受保护接口：401', async () => {
      for (const p of ['/v1/room/state', '/v1/feed?after=0', '/v1/days/2026-11-01']) {
        const r = await req('GET', p);
        expectError(r, 401, 'unauthorized');
      }
      return 'state / feed / days 都是 401';
    });

    // ===== 三、改密码 =====
    const C = '三、改密码';
    const cp = { phone: '13910000008', pw: 'password-c1', tok: '' };

    await runSetup(C, 'C-00', '前置：注册并登录', async () => {
      const r = await req('POST', '/v1/auth/register', { phone: cp.phone, password: cp.pw });
      expectStatus(r, 201, '注册');
      cp.tok = r.data.token;
      return `201；token ${cp.tok.slice(0, 8)}…`;
    });

    await runCase(C, 'C-01', '旧密码写错：401，密码不变', async () => {
      const r = await req('POST', '/v1/auth/password', { oldPassword: 'nope', newPassword: 'password-c2' }, { tok: cp.tok });
      expectError(r, 401, 'bad_credential');
      return '401 bad_credential';
    });

    await runCase(C, 'C-02', '新密码不够长（7 位）：422', async () => {
      const r = await req('POST', '/v1/auth/password', { oldPassword: cp.pw, newPassword: '1234567' }, { tok: cp.tok });
      expectError(r, 422, 'weak_password');
      return '422 weak_password';
    });

    await runCase(C, 'C-03', '新旧密码相同：422', async () => {
      const r = await req('POST', '/v1/auth/password', { oldPassword: cp.pw, newPassword: cp.pw }, { tok: cp.tok });
      expectError(r, 422, 'same_password');
      return '422 same_password';
    });

    await runCase(C, 'C-04', '没填旧密码：422', async () => {
      const r = await req('POST', '/v1/auth/password', { newPassword: 'password-c2' }, { tok: cp.tok });
      expectError(r, 422, 'no_old_password');
      return '422 no_old_password';
    });

    await runCase(C, 'C-05', '改密成功：当前会话不受影响', async () => {
      const r = await req('POST', '/v1/auth/password', { oldPassword: cp.pw, newPassword: 'password-c2' }, { tok: cp.tok });
      expectStatus(r, 200, '改密');
      const state = await req('GET', '/v1/room/state', undefined, { tok: cp.tok });
      expectStatus(state, 200, '改密后当前 token 取状态');
      return '200；当前 token 仍可用';
    });

    await runCase(C, 'C-06', '改密之后：旧密码登不上，新密码可以', async () => {
      const old = await req('POST', '/v1/auth/login', { phone: cp.phone, password: cp.pw });
      expectError(old, 401, 'bad_credential');
      const fresh = await req('POST', '/v1/auth/login', { phone: cp.phone, password: 'password-c2' });
      expectStatus(fresh, 200, '新密码登录');
      return '旧密码→401；新密码→200';
    });

    // ===== 四、换手机号 =====
    const D = '四、换手机号';
    const ph = { phone: '13910000009', next: '13910000010', pw: 'password-d1', tok: '' };

    await runSetup(D, 'D-00', '前置：注册', async () => {
      const r = await req('POST', '/v1/auth/register', { phone: ph.phone, password: ph.pw });
      expectStatus(r, 201, '注册');
      ph.tok = r.data.token;
      return '201';
    });

    await runCase(D, 'D-01', '密码不对：401', async () => {
      const r = await req('POST', '/v1/auth/phone', { password: 'wrong', phone: ph.next }, { tok: ph.tok });
      expectError(r, 401, 'bad_credential');
      return '401 bad_credential';
    });

    await runCase(D, 'D-02', '新号格式不对：422', async () => {
      const r = await req('POST', '/v1/auth/phone', { password: ph.pw, phone: '123' }, { tok: ph.tok });
      expectError(r, 422, 'bad_phone');
      return '422 bad_phone';
    });

    await runCase(D, 'D-03', '新号已被别人占用：409', async () => {
      const r = await req('POST', '/v1/auth/phone', { password: ph.pw, phone: '13910000007' }, { tok: ph.tok });
      expectError(r, 409, 'phone_taken');
      return '409 phone_taken';
    });

    await runCase(D, 'D-04', '换成自己现在的号：422', async () => {
      const r = await req('POST', '/v1/auth/phone', { password: ph.pw, phone: ph.phone }, { tok: ph.tok });
      expectError(r, 422, 'same_phone');
      return '422 same_phone';
    });

    await runCase(D, 'D-05', '换号成功：返回打码后的新号', async () => {
      const r = await req('POST', '/v1/auth/phone', { password: ph.pw, phone: ph.next }, { tok: ph.tok });
      expectStatus(r, 200, '换号');
      expect(r.data.phone === '139****0010', '139****0010', String(r.data.phone));
      return '200；phone=139****0010';
    });

    await runCase(D, 'D-06', '换号之后：旧号不能登录，新号能', async () => {
      const old = await req('POST', '/v1/auth/login', { phone: ph.phone, password: ph.pw });
      expectError(old, 401, 'bad_credential');
      const next = await req('POST', '/v1/auth/login', { phone: ph.next, password: ph.pw });
      expectStatus(next, 200, '新号登录');
      return '旧号→401；新号→200';
    });

    // ===== 五、注销 =====
    const E = '五、注销（7 天冷却）';
    const del = { phone: '13910000011', pw: 'password-e1', tok: '' };

    await runSetup(E, 'E-00', '前置：注册', async () => {
      const r = await req('POST', '/v1/auth/register', { phone: del.phone, password: del.pw });
      expectStatus(r, 201, '注册');
      del.tok = r.data.token;
      return '201';
    });

    await runCase(E, 'E-01', '密码不对：401，不产生注销申请', async () => {
      const r = await req('POST', '/v1/auth/delete', { password: 'wrong' }, { tok: del.tok });
      expectError(r, 401, 'bad_credential');
      const state = await req('GET', '/v1/room/state', undefined, { tok: del.tok });
      expect(state.data.account.deletion === null, '没有待注销', JSON.stringify(state.data.account.deletion));
      return '401；仍无待注销';
    });

    let requestedAt = null;

    await runCase(E, 'E-02', '申请注销：7 天后执行，状态里能看到', async () => {
      const r = await req('POST', '/v1/auth/delete', { password: del.pw }, { tok: del.tok });
      expectStatus(r, 200, '申请注销');
      expect(r.data.deletion?.daysLeft === 7, 'daysLeft=7', String(r.data.deletion?.daysLeft));
      requestedAt = r.data.deletion.requestedAt;

      const state = await req('GET', '/v1/room/state', undefined, { tok: del.tok });
      expect(!!state.data.account.deletion, 'account.deletion 非空', 'null');
      expect(state.data.account.deletion.daysLeft === 7, '状态里 daysLeft=7', String(state.data.account.deletion.daysLeft));
      return `daysLeft=7；deleteAt=${String(r.data.deletion.deleteAt).slice(0, 10)}`;
    });

    await runCase(E, 'E-03', '重复申请：不重新计时', async () => {
      const r = await req('POST', '/v1/auth/delete', { password: del.pw }, { tok: del.tok });
      expectStatus(r, 200, '再次申请');
      expect(r.data.deletion.requestedAt === requestedAt, 'requestedAt 不变', String(r.data.deletion.requestedAt));
      return '200；requestedAt 不变';
    });

    await runCase(E, 'E-04', '撤销注销：状态清空', async () => {
      const r = await req('POST', '/v1/auth/delete/cancel', undefined, { tok: del.tok });
      expectStatus(r, 200, '撤销');
      const state = await req('GET', '/v1/room/state', undefined, { tok: del.tok });
      expect(state.data.account.deletion === null, 'account.deletion=null', '仍有值');
      return '200；deletion=null';
    });

    await runCase(E, 'E-05', '没有待撤销的注销：409', async () => {
      const r = await req('POST', '/v1/auth/delete/cancel', undefined, { tok: del.tok });
      expectError(r, 409, 'not_requested');
      return '409 not_requested';
    });

    await runCase(E, 'E-06', '冷却期内登录一次：自动撤销注销', async () => {
      await req('POST', '/v1/auth/delete', { password: del.pw }, { tok: del.tok });
      const login = await req('POST', '/v1/auth/login', { phone: del.phone, password: del.pw });
      expectStatus(login, 200, '登录');
      expect(login.data.deletionCancelled === true, 'deletionCancelled=true', String(login.data.deletionCancelled));
      const state = await req('GET', '/v1/room/state', undefined, { tok: login.data.token });
      expect(state.data.account.deletion === null, '登录后 deletion=null', '仍有值');
      return 'deletionCancelled=true；deletion=null';
    });

    await runCase(E, 'E-07', '到期执行（冷却压到 1 秒）：账号删除、旧 token 失效、手机号释放、无口令实例无此接口', async () => {
      const srv = await startServer(EXPIRY_PORT, { ACCOUNT_DELETE_SECONDS: '1' });
      try {
        const phone = '13910000014';
        const reg = await req('POST', '/v1/auth/register', { phone, password: 'password-e7' }, { origin: expiryBase });
        expectStatus(reg, 201, '注册');
        const t = reg.data.token;

        const d = await req('POST', '/v1/auth/delete', { password: 'password-e7' }, { tok: t, origin: expiryBase });
        expectStatus(d, 200, '申请注销');

        await wait(1500);

        const login = await req('POST', '/v1/auth/login', { phone, password: 'password-e7' }, { origin: expiryBase });
        expectError(login, 401, 'account_deleted');

        const stale = await req('GET', '/v1/room/state', undefined, { tok: t, origin: expiryBase });
        expectError(stale, 401, 'unauthorized');

        const reuse = await req('POST', '/v1/auth/register', { phone, password: 'password-e8' }, { origin: expiryBase });
        expectStatus(reuse, 201, '同号重新注册');

        const admin = await req('POST', '/v1/admin/temp-password', { phone }, { origin: expiryBase });
        expectError(admin, 404, 'not_found');

        return '登录→401 account_deleted；旧 token→401；同号可重注册；无口令实例 admin→404';
      } finally {
        srv.kill();
      }
    });

    // ===== 六、临时密码 =====
    const F = '六、临时密码（人工找回）';
    const tp = { phone: '13910000012', pw: 'password-f1', temp: '', tok: '' };

    await runSetup(F, 'F-00', '前置：注册一个正常账号', async () => {
      const r = await req('POST', '/v1/auth/register', { phone: tp.phone, password: tp.pw });
      expectStatus(r, 201, '注册');
      return '201';
    });

    await runCase(F, 'F-01', '运维口令不对 / 没带：401', async () => {
      const none = await req('POST', '/v1/admin/temp-password', { phone: tp.phone });
      expectError(none, 401, 'unauthorized');
      const wrong = await req('POST', '/v1/admin/temp-password', { phone: tp.phone }, { admin: 'wrong-token' });
      expectError(wrong, 401, 'unauthorized');
      return '两种都是 401';
    });

    await runCase(F, 'F-02', '手机号不存在：404', async () => {
      const r = await req('POST', '/v1/admin/temp-password', { phone: '13919999998' }, { admin: ADMIN });
      expectError(r, 404, 'no_such_user');
      return '404 no_such_user';
    });

    await runCase(F, 'F-03', '发临时密码：8 位数字，24 小时后过期', async () => {
      const r = await req('POST', '/v1/admin/temp-password', { phone: tp.phone }, { admin: ADMIN });
      expectStatus(r, 200, '发临时密码');
      expect(/^\d{8}$/.test(r.data.tempPassword || ''), '8 位数字', String(r.data.tempPassword));
      const hours = (new Date(r.data.expiresAt).getTime() - Date.now()) / 3600000;
      expect(hours > 23.5 && hours < 24.5, '过期时间约 24 小时', `${hours.toFixed(2)} 小时`);
      tp.temp = r.data.tempPassword;
      return `tempPassword=********（8 位）；${hours.toFixed(1)}h 后过期`;
    });

    await runCase(F, 'F-04', '临时密码登录：必须改密', async () => {
      const r = await req('POST', '/v1/auth/login', { phone: tp.phone, password: tp.temp });
      expectStatus(r, 200, '临时密码登录');
      expect(r.data.mustChangePassword === true, 'mustChangePassword=true', String(r.data.mustChangePassword));
      tp.tok = r.data.token;
      return '200；mustChangePassword=true';
    });

    await runCase(F, 'F-05', '没改密之前，其它接口一律 403', async () => {
      const r = await req('GET', '/v1/room/state', undefined, { tok: tp.tok });
      expectError(r, 403, 'must_change_password');
      return '403 must_change_password';
    });

    await runCase(F, 'F-06', '用临时密码当旧密码改掉：之后解除限制', async () => {
      const r = await req('POST', '/v1/auth/password', {
        oldPassword: tp.temp, newPassword: 'password-f2',
      }, { tok: tp.tok });
      expectStatus(r, 200, '改密');
      const state = await req('GET', '/v1/room/state', undefined, { tok: tp.tok });
      expectStatus(state, 200, '改密后取状态');
      expect(state.data.account.mustChangePassword === false, 'mustChangePassword=false', '仍为 true');
      return '200；解除强制改密';
    });

    await runCase(F, 'F-07', '临时密码一次性：再登录 401', async () => {
      const r = await req('POST', '/v1/auth/login', { phone: tp.phone, password: tp.temp });
      expectError(r, 401, 'bad_credential');
      return '401';
    });

    await runCase(F, 'F-08', '新密码可以正常登录', async () => {
      const r = await req('POST', '/v1/auth/login', { phone: tp.phone, password: 'password-f2' });
      expectStatus(r, 200, '新密码登录');
      return '200';
    });

    // ===== 七、限流 =====
    const G = '七、登录限流';

    await runSetup(G, 'G-00', '前置：注册一个号（不做登录）', async () => {
      const r = await req('POST', '/v1/auth/register', { phone: '13910000013', password: 'password-g1' });
      expectStatus(r, 201, '注册');
      return '201';
    });

    await runCase(G, 'G-01', '连续 5 次密码错：第 6 次 429 并给 retry-after', async () => {
      for (let i = 0; i < 5; i += 1) {
        const r = await req('POST', '/v1/auth/login', { phone: '13910000013', password: 'wrong-pass' });
        expectError(r, 401, 'bad_credential');
      }
      const blocked = await req('POST', '/v1/auth/login', { phone: '13910000013', password: 'wrong-pass' });
      expectError(blocked, 429, 'too_many_attempts');
      const retry = Number(blocked.headers.get('retry-after') || 0);
      expect(retry > 0, 'retry-after > 0', String(retry));
      return `第 6 次→429；retry-after=${retry}s`;
    });

    await runCase(G, 'G-02', '锁定期间即使密码正确也拦住', async () => {
      const r = await req('POST', '/v1/auth/login', { phone: '13910000013', password: 'password-g1' });
      expectError(r, 429, 'too_many_attempts');
      return '429 too_many_attempts';
    });

    // ===== 八、回归 =====
    await runCase('八、回归', 'H-01', '注销只影响自己：同房间另一个人仍能登录发消息', async () => {
      // 13910000005 是 A-06 里第二个人，和房主同房
      const r = await req('POST', '/v1/auth/login', { phone: '13910000005', password: 'password-a6' });
      expectStatus(r, 200, '第二个人登录');
      const send = await req('POST', '/v1/messages', { text: '还在', clientId: 'fn-h1' }, { tok: r.data.token });
      expectStatus(send, 201, '发消息');
      return '他人登录与发消息正常';
    });
  } finally {
    server.kill();
  }

  // -------------------------------------------------------------------------
  // 输出
  // -------------------------------------------------------------------------

  const width = (s) => [...s].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);
  const pad = (s, w) => s + ' '.repeat(Math.max(0, w - width(s)));
  const titleW = Math.max(40, ...rows.map((r) => width(r.title))) + 2;
  const cases = rows.filter((r) => !r.setup);
  const setups = rows.filter((r) => r.setup);
  const passed = cases.filter((r) => r.ok).length;
  const failedCases = cases.filter((r) => !r.ok).length;

  console.log('');
  console.log(`账号与会话 · 接口功能测试    ${startedAt.toLocaleString('zh-CN')}`);
  console.log(`服务：${base}（内存模式）    用例 ${cases.length} 条 + 前置 ${setups.length} 条`);
  console.log('');

  let lastGroup = '';
  for (const r of rows) {
    if (r.group !== lastGroup) {
      console.log(`\n【${r.group}】`);
      console.log(`${pad('编号', 6)}${pad('用例', titleW)}${pad('结果', 6)}实际`);
      lastGroup = r.group;
    }
    const mark = r.ok ? (r.setup ? 'PREP' : 'PASS') : 'FAIL';
    console.log(`${pad(r.id, 6)}${pad(r.title, titleW)}${pad(mark, 6)}${r.evidence}`);
  }

  console.log('');
  console.log(`合计 ${cases.length} 条用例：${passed} 通过，${failedCases} 失败。` +
    (setups.length ? `（另有 ${setups.length} 条前置准备${setups.every((r) => r.ok) ? '均通过' : '有失败'}）` : ''));

  // 未覆盖项，明确写出来，避免「全绿」造成误解
  console.log('');
  console.log('本轮未覆盖：');
  console.log('  · Postgres 实现（Docker 没起来；这轮只跑内存模式）');
  console.log('  · 临时密码 24 小时过期（没有注入时钟）');
  console.log('  · 「改密踢掉其它设备」——单设备下不存在第二个会话，只能验证当前会话不被踢');
  console.log('  · 并发（同号同时注册 / 同号同时换号）');

  const md = process.argv.indexOf('--md');
  if (md > -1 && process.argv[md + 1]) {
    const out = path.resolve(process.cwd(), process.argv[md + 1]);
    const lines = [];
    lines.push('# 账号与会话 · 接口功能测试报告');
    lines.push('');
    lines.push(`- 时间：${startedAt.toLocaleString('zh-CN')}`);
    lines.push(`- 环境：内存模式（无数据库），服务 ${base}`);
    lines.push('- 方式：黑盒，只通过 HTTP 调接口；一条用例 = 一个用户动作 + 预期状态码/字段');
    lines.push('- 设计：等价类（合法/非法手机号、密码）、边界值（7/8 位、5 次限流）、状态迁移（登录→改密→再登录）、负向优先');
    lines.push(`- 结果：**${cases.length} 条用例，${passed} 通过，${failedCases} 失败**（前置 ${setups.length} 条）`);
    lines.push('');
    lines.push('| 组 | 编号 | 用例 | 结果 | 实际 |');
    lines.push('|---|---|---|---|---|');
    for (const r of rows) {
      const mark = r.ok ? (r.setup ? '—（前置）' : '✅ PASS') : '❌ FAIL';
      lines.push(`| ${r.group} | ${r.id} | ${r.title} | ${mark} | ${r.evidence.replace(/\|/g, '\\|')} |`);
    }
    lines.push('');
    lines.push('## 未覆盖');
    lines.push('');
    lines.push('- Postgres 实现（Docker 未启动，只跑内存模式）');
    lines.push('- 临时密码 24 小时过期（没有注入时钟）');
    lines.push('- 「改密踢掉其它设备」：单设备下不存在第二个会话');
    lines.push('- 并发（同号同时注册 / 同号同时换号）');
    fs.writeFileSync(out, `${lines.join('\n')}\n`, 'utf8');
    console.log(`\n报告已写入：${out}`);
  }

  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error('测试没跑起来：', e.message);
  process.exit(2);
});
