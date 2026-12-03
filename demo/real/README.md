# 网页真客户端 · 数据层契约

`demo/real/api.js` 是登录页和房间页共用的唯一数据层：原生 ES module，只用 `fetch` + `EventSource`，
不依赖任何 npm 包。它只把 `server/api` 的接口包成函数，门的规则、21 天、幂等都由后端负责。

## 打开方式

ES module 不能走 `file://`，请从仓库根目录起一个静态服务器：

```bash
cd D:\Work\IM
python -m http.server 8090
```

然后访问 `http://<这台机器>:8090/real/login.html`（把 `<这台机器>` 换成 127.0.0.1 或局域网 IP）。
后端默认在 `8080`，`server/api` 已带 CORS，两个端口可以直连；页面里的「服务器」留空就会跟页面同主机。

## 地址与会话

| 存储键 | 内容 |
|---|---|
| `localStorage.room_base` | 后端地址，例如 `http://127.0.0.1:8080` |
| `localStorage.room_token` | 登录 token |

- `getBase()` 没设置过时返回 `http://${location.hostname}:8080`；`file://` 或拿不到 hostname 时回退
  `http://127.0.0.1:8080`。`setBase(v)` 会去掉末尾的 `/` 并持久化；传空字符串恢复默认。
- `register` / `login` 成功后会自动把返回的 `token` 写进 `room_token`，刷新页面后用 `getToken()` 恢复登录态。
  `setToken(null)` 或 `setToken('')` 清掉 token。
- 所有请求只要本地有 token，都会带 `authorization: Bearer <token>`。收到 HTTP 401 时统一清 token，
  抛 `new ApiError('unauthorized', '先登录')`；其它失败抛后端 `error.code` / `error.message`。
  网络不通时 code 是 `network`。
- `logout()` 一定会在 `finally` 里清 token；如果后端请求本身失败，错误仍会抛出来。

```js
try {
  await api.state();
} catch (e) {
  if (e instanceof api.ApiError && e.code === 'unauthorized') showLogin();
}
```

## 函数

| 导出 | 入参 | 返回 / 行为 |
|---|---|---|
| `ApiError` | `code, message` | `Error` 子类，带字符串 `code`；后端错误直接用后端码。 |
| `getBase()` | — | `string`，当前后端地址。 |
| `setBase(v)` | `string` | `void`，持久化 `room_base`；空值恢复默认。 |
| `getToken()` | — | `string`，没有 token 时是 `''`。 |
| `setToken(v)` | `string \| null` | `void`，持久化或清除 `room_token`。 |
| `register({phone, password, code})` | 手机号、密码；`code` 可选，填了就进那间房，不填就自动建房 | `{token, user:{id,name}, room:{id,name,joinCode}}`，并自动保存 token。满员后 `joinCode` 可能是 `null`。 |
| `login({phone, password})` | 手机号、密码 | `{token, user:{id,name}, mustChangePassword?}`，并自动保存 token。 |
| `logout()` | — | `Promise<void>`；POST `/v1/auth/logout`，无论成败都清 token。 |
| `state()` | — | `GET /v1/room/state`，原样返回 `{today, room, me, members, account, doors}` 等。 |
| `feed(after)` | `number`，已经收到的最大 `seq`；首次传 `0` | `{items, maxSeq, hasMore?, door?}`；关门时 `items=[]`、`door='closed'`。 |
| `sendText(text, clientId)` | 文字（后端 trim 后 1–2000 字）、1–64 字符幂等 id | `{message}`，文字消息对象。 |
| `sendImage(mediaId, clientId)` | `uploadImage` 返回的 id、幂等 id | `{message}`，图片消息对象。 |
| `uploadImage(file)` | 浏览器 `File` | `{id, kind}`；POST `/v1/media?kind=image`，body 是文件本身（不是 FormData），`content-type` 用 `file.type`。 |
| `closeDoor(line)` | 关门那句，1–24 字 | 后端返回 `{door}`；已经关着时返回 `alreadyClosed`。 |
| `knock(card)` | 开门卡片，1–80 字 | 后端返回 `{message, opened}`；卡片会进入消息流。 |
| `openStream(onEvent, onState)` | 两个回调 | 返回 `close()`。事件对象常见 `type`：`hello`、`message`、`door`、`recall`、`day`。 |

`openStream` 使用浏览器原生 `EventSource`，断线由浏览器自动重连；重连后会再收到 `hello`，
调用方应在这时用 `feed(lastSeq)` 补拉，避免断线期间漏消息。`onState` 会收到 `'open'` / `'closed'`；
主动调用返回的 `close()` 也会收到一次 `'closed'`，之后不再回调。

图片只能先传后发；`clientId` 请用 `crypto.randomUUID()` 或别的一次性字符串。

## 用法示例

```html
<script type="module">
  import * as api from './api.js';

  async function start() {
    api.setBase('http://127.0.0.1:8080');

    // 登录页：登录后 token 已自动存好
    const me = await api.login({ phone: '13800000001', password: '12345678' });
    console.log('进来了', me.user.name);

    // 房间页：先拉状态和补拉，再开实时
    const room = await api.state();
    console.log(room.room && room.room.name);
    const first = await api.feed(0);
    let lastSeq = first.maxSeq;

    const close = api.openStream(
      (ev) => {
        if (ev.type === 'message') lastSeq = Math.max(lastSeq, ev.message.seq);
        if (ev.type === 'door') console.log('门', ev.state);
      },
      (s) => console.log('实时', s)
    );

    await api.sendText('晚上吃什么？', crypto.randomUUID());
    const fileInput = document.querySelector('#file');
    const media = await api.uploadImage(fileInput.files[0]);
    await api.sendImage(media.id, crypto.randomUUID());

    // 关上门；再开门时必须递一张卡
    await api.closeDoor('今晚到这儿');
    await api.knock('我先睡了，明早再说');

    // 离开页面时
    close();
  }

  start().catch((e) => {
    console.error(e instanceof api.ApiError ? `${e.code}: ${e.message}` : e);
  });
</script>
```

`feed(after)` 的 `after` 用上次的 `maxSeq`；关着门时补拉不会拿到消息，这是后端的「关门真的收不到」，
前端不要自己缓存对方的消息绕过它。
