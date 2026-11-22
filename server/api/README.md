# API 骨架

零依赖启动：不装数据库也能跑（内存模式），装了数据库就切过去。

---

## 跑起来

```bash
cd server/api
node src/server.js                 # 内存模式，重启即清空
```

带数据库：

```bash
DATABASE_URL=postgres://room:room_dev_pw@127.0.0.1:5432/room node src/server.js
# Windows PowerShell:
$env:DATABASE_URL="postgres://room:room_dev_pw@127.0.0.1:5432/room"; node src/server.js
```

第一次用 Postgres，要先跑 `server/schema.sql`（见 `docs/ENVIRONMENT.md`）。

## 跑测试

```bash
cd server/api
node test/api.test.js
```

11 项，覆盖：注册 / 登录 / 鉴权 / 发消息 / 幂等 / 补拉 / 关门 / 开门带卡 / 撤回 / 留的窗口 / 此刻。

> 为什么不是 `node --test`：沙箱里 spawn 子进程会被拒。`node test/api.test.js` 直接在进程里跑，一样用 `node:test`。

---

## 已经有的接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/v1/auth/register` | 手机号 + 密码；**不带码就自动建房**（坐 1 号位），**带 `code` 就进那间房** |
| POST | `/v1/auth/login` | 单设备：新登录顶掉旧会话 |
| POST | `/v1/auth/logout` | 清会话 |
| GET | `/v1/room/state` | 房间名、房间码、水位、成员、门的状态 |
| POST | `/v1/room/join` | 输码进房（满员 409） |
| PATCH | `/v1/room` | 改房间名（1–12 字） |
| POST | `/v1/room/recode` | 换房间码（满员不许） |
| POST | `/v1/messages` | 发文字；带 `clientId` 幂等；关门时 409 |
| GET | `/v1/feed?after=` | 补拉；**关门的人返回空** |
| GET | `/v1/stream?token=` | **实时推送（SSE）**：对方发消息、门开关、撤回都会推过来；关门的人不推 |
| POST | `/v1/messages/:id/recall` | 2 分钟内可撤 |
| POST | `/v1/door/close` | 关门那句不能空、≤24 字 |
| POST | `/v1/door/knock` | 开门必须带卡，卡片进消息流 |
| GET | `/v1/days/:date` | 那一天的日记、此刻、留的状态 |
| POST | `/v1/days/:date/keep` | 留（第 1–20 天） |
| DELETE | `/v1/days/:date/keep` | 取消自己那一票（第 21 天后锁定） |
| PUT | `/v1/days/:date/moment` | 此刻，一人一条 |

## 还没做

| 项 | 说明 |
|---|---|
| 特别记忆 | 增删查（表已建） |
| 图片 / 语音 | 上传、`media`、看图取址 |
| 加密日记任务 | 第 7/14/21 天压卡（`purge_day` 已在 SQL 里） |
| AI | 写日记；写不出来落降级卡 |
| 推送 | 只推新消息 |
| 导出 | PDF / 纯文本 |
| 弱网重连 | SSE 由浏览器自动重连；补拉靠 `/v1/feed?after=` |
| 限流 | 进房码尝试次数（安全，建议后补） |

---

## 代码结构

```
src/
  server.js        路由表 + 处理函数（一个文件，够读）
  domain.js        纯规则：时区、21 天、能不能留、校验
  store-memory.js  内存实现（测试用）
  store-pg.js      Postgres 实现（语句和 schema.sql 对得上）
test/
  api.test.js      11 项接口测试（内存模式，不需要数据库）
```

## 三条约定

1. **时间只有一个入口**：`domain.todayIn(tz)`。业务代码里不写 `new Date()` 算日期。
2. **写操作返回新水位**：客户端靠 `seq` 对齐，不靠自己数。
3. **门的判断在写路径也有**：不只是读的时候过滤；关门的人发消息会被 409。
