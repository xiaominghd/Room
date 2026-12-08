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

已有库升级：按顺序执行 `server/migrations/` 里尚未跑过的 SQL；本次新增 `002_purge_day_rev21_only.sql`。

## 跑测试

```bash
cd server/api
node test/api.test.js
```

100 项，覆盖：注册 / 登录 / 鉴权 / 发消息 / 幂等 / 补拉 / 关门 / 开门带卡 / 撤回 / 留的窗口 / 此刻 /
改密码 / 换手机号 / 注销冷却与撤销 / 单设备顶号 / 登录限流 / 临时密码强制改密 / 图片与语音 / 21 天清理 /
每日卡与 7/14/21 压缩 / 选句与逐级压缩 / 大模型写卡（成功、降级、限次、清洗） /
以及对抗性测试找出的 14 个问题的回归（非字符串密码、超长 clientId、脏 quoteId、控制字符、零宽字符、
撤卡、重名、非数字 id、假日期、空格密码、members 泄露、脏 after、请求体上限）。

> 为什么不是 `node --test`：沙箱里 spawn 子进程会被拒。`node test/api.test.js` 直接在进程里跑，一样用 `node:test`。

### 功能测试（验收用，黑盒）

```bash
node test/account.functional.mjs                                  # 42 条用例 + 5 条前置，打印表格
node test/account.functional.mjs --md test/account-functional.report.md   # 顺便出报告
```

和上面那份的区别：`api.test.js` 贴着实现写、跑得快；这份只通过 HTTP 调，一条用例 = 一个用户动作 +
预期状态码/字段，输出「编号 / 用例 / 结果 / 实际」，报告可以直接给人看。最近一次结果见
[`test/account-functional.report.md`](test/account-functional.report.md)。

### 对抗性测试（专找 bug）

```bash
node test/adversarial.mjs                                  # 21 个探针：非字符串 / 超长 / 零宽 / NUL / 并发 / 状态错位
node test/adversarial.mjs --md test/adversarial.report.md  # 出报告
```

不预设标准答案，只检查不变量；发现的问题标 `BUG`。最近一次 21 个探针全部通过（0 BUG，1 条 INFO），
报告见 [`test/adversarial.report.md`](test/adversarial.report.md)。

### 真库定向验收（必须有 Postgres）

```bash
cd server && docker compose up -d     # 先起 room-db + room-api
cd api && node test/pg.check.mjs      # 默认 http://127.0.0.1:8080
```

13 项：默认名撞车、撤回门卡、脏 `quoteId`、NUL/控制字符、`clientId` 长度、非字符串密码、
假日期、脏 `after`、注销后的房间、并发关门、图片上传与取回、留过收走与原文。这些只有真库能证明
（唯一索引、复合外键、UTF-8 编码、bigint 转换），内存模式测不出来。

### 阶段 0 的极端案例（真库）

```bash
cd server/api
node test/phase0.edge.mjs     # 8 项：空白/零宽、120 秒边界、第 20/21 天、手机号类型、并发、端口、BOM、文档数字
```

负向检查的边界值：关门那句 24/25 字、撤回 119/121 秒、留的窗口第 20/21 天、手机号传数字/带空格/
冷却期/软删后复用、10 个并发抢注同号；另外两项是基础设施：PowerShell 脚本的 UTF-8 BOM、
测试端口被占用时能不能照常跑。

## 环境变量

| 变量 | 默认 | 作用 |
|---|---|---|
| `PORT` | `8080` | 监听端口 |
| `DATABASE_URL` | 空 | 空 = 内存模式（重启清空）；填了走 Postgres |
| `ROOM_TZ` | `Asia/Shanghai` | 房间时区（只影响「今天」） |
| `ACCOUNT_DELETE_SECONDS` | `604800`（7 天） | 注销冷却期；测试里用 `1` 把它压成一秒 |
| `ROOM_ADMIN_TOKEN` | 空 | 运维口令；设了才有 `/v1/admin/temp-password`，不设等于接口不存在 |
| `MEDIA_DIR` | `data/media` | 图片 / 语音落盘目录（`media` 表只存文件名） |
| `PURGE_ENABLED` | 空 | 设 `1` 才真执行 21 天清理；不设 = dry-run，只打日志（也不写 rev21） |
| `LLM_BASE_URL` | 空 | OpenAI 兼容接口的根地址，如 `https://api.deepseek.com/v1` |
| `LLM_API_KEY` | 空 | 模型 key；只从环境变量读，不写日志、不回传 |
| `LLM_MODEL` | 空 | 模型名，如 `deepseek-chat`；三项都填才会调模型 |
| `LLM_TIMEOUT_MS` | `20000` | 单次调用超时 |
| `LLM_MAX_INPUT_CHARS` | `3000` | 一次能给模型多少字的消息（超出的句子不进上下文） |
| `LLM_THINKING` | `disabled` | `enabled` 才开思考模式；写卡默认关（会把正文挤掉） |
| `CARD_LLM_MAX_PER_RUN` | `30` | 每轮扫描最多调几次模型，防止首次启动把历史天数全打一遍 |
| `CARD_STRATEGY` | `ladder` | `ladder` = 逐级压缩（默认）；`direct` = 每档重看原文（只用于对照） |
| `CARD_EXTRACT` | `1` | `1` = rev1 先抽事实 JSON 再写；`0` = 关掉事实层 |
| `CARD_MAX_IMAGES` | `6` | 每天最多带几张图给模型（按会话轮转 + 连拍合并，不是「最近几张」） |
| `CARD_IMAGE_MAX_BYTES` | `4 MiB` | 单张图上限，超过跳过 |
| `CARD_IMAGES_TOTAL_BYTES` | `8 MiB` | 一天图片总量上限，超过跳过（base64 后约 11 MiB） |

---

## 大模型写卡（可选）

每日卡默认用确定性兜底（引原话、不提图、不数条）。配了模型后，改成让模型写：

```bash
# server/.env（不要提交）
LLM_BASE_URL=https://api.deepseek.com/v1
LLM_API_KEY=sk-xxxx
LLM_MODEL=deepseek-chat
```

流水线（`CARD_STRATEGY=ladder` 默认）：

```
当天消息 + 图片
  ↓ ① 选材：文字分桶选句；图片按会话轮转 + 连拍合并（6 / 3 / 1 / 0）
  ↓ ② 抽取：一天一次，输出事实 JSON（两人共用，不落库）
  ↓ ③ 写 rev1：只按事实 JSON 写，不再看图
  ↓ ④ 压缩：rev7 压 rev1、rev14 压 rev7、rev21 压 rev14（先写卡，再删原文）
  ↓ ⑤ 校验：第三人称 / 提图词 / 评价词 / 因果 / 昵称 / 引用数 / 长度 → 不过就重写一次
```

规则：

- **只依据当天消息**：prompt 里逐条给「昵称：…」，要求不编造、不评价、不写标题、不用感叹号；材料里没有的动作/道具（收好手机、屏幕亮着）一律不许写。
- **四档长度**：按当天「选中的」文字量算 C，`L1=0.45C`、`L7=0.6L1`、`L14=0.55L7`、`L21=0.4L14`；rev21 是「日期 · 一句事实」，含日期 ≤45 字。
- **压缩是真的在压**：rev7/14/21 只拿上一版；压出来的字有 30% 以上要能在上一版里找到，否则重来一次，再不行就裁上一版（绝不用重写的那版）；结果不许比上一版长。
- **失败降级**：超时 / 4xx / 5xx / 空返回 / 两次校验都不过 → 落一行事实（引原话），`status='degraded'`；下一轮扫描会拿模型结果把它升级成 `ok`（rev21 除外：定型后原文已删）。
- **限次**：一轮扫描最多 `CARD_LLM_MAX_PER_RUN` 次（抽取 + 写卡合计）；用完的卡留在下一轮。同一张卡已有 `ok` 就不再调用。
- **省钱**：事实层一天只抽一次，两个人共用；rev1 已经好、只缺后面档位时不再抽。只有语音、没有文字/图片的一天不调模型；只有图片的一天先用图片抽事实，再按事实写卡。
- **隐私**：消息正文会发给模型服务方；接第三方前先确认这件事能接受。

调模型的上限、重试、清洗、校验都在 `src/card-writer.js`，事实层在 `src/card-facts.js`，与调度（`server.js` 的 sweep）分开。

想看真实输出又不想写库（脚本默认读 `server/.env`，也就是真模型）：

```bash
cd server/api
node scripts/card-preview.mjs --fixture 01-normal                        # 四档正文 + 字数/状态/违规码
node scripts/card-preview.mjs --fixture 01-normal --strategy direct     # 对照：每档重看原文
node scripts/card-preview.mjs --all --json > out/preview.json           # 20 个固定样例全跑
node scripts/card-preview.mjs --fixture 01-normal --no-env             # 故意不读 .env：看兜底长什么样
```

评测（20 天 × 任意策略）：

```bash
node test/cards.eval.mjs --strategy ladder,direct --out out/cards.csv
```

### 换模型 / 换规则之后：把旧卡重做一遍

老的 `ok` 卡会被「已有正常卡就不再动」跳过，所以换模型后要一次性重做（默认 dry-run）：

```bash
docker cp server/api/scripts/recard.mjs room-api:/app/scripts/recard.mjs
docker exec room-api node scripts/recard.mjs                    # 只报告：会重做哪些天
docker exec room-api node scripts/recard.mjs --room <uuid> --apply --limit 10
```

只动「没人留、还没有 rev21」的天；留过的停在 rev1，定型的不再改。

卡的写作标准（口吻、情绪边界、动态长度、验收）见 [`docs/CARD-STANDARD.md`](../../docs/CARD-STANDARD.md)。

---

## 已经有的接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/v1/auth/register` | 手机号 + 密码 + 可选 `name`（1–5 字）；**不带码就自动建房**（坐 1 号位），**带 `code` 就进那间房**；码不对不会留下半成品账号 |
| POST | `/v1/auth/login` | 单设备：新登录顶掉旧会话；冷却期内登录 = 撤销注销 |
| POST | `/v1/auth/logout` | 清会话 |
| POST | `/v1/auth/password` | 改密码：旧密码验过才改；顺手踢掉其他设备；清掉强制改密 |
| PATCH | `/v1/auth/name` | 改昵称：1–5 字；立刻写回 `/v1/room/state` |
| POST | `/v1/auth/phone` | 换手机号：密码 + 新号；旧号立刻释放 |
| POST | `/v1/auth/delete` | 申请注销：7 天后执行；期间登录一次就撤销 |
| POST | `/v1/auth/delete/cancel` | 撤销注销（没有待撤销的就 409） |
| POST | `/v1/admin/temp-password` | 运维发临时密码：8 位数字 / 24 小时 / 一次性；要 `x-admin-token` |
| GET | `/v1/room/state` | 房间名、房间码、水位、成员、门的状态、`account`（强制改密 / 待注销） |
| POST | `/v1/room/join` | 输码进房（满员 409） |
| PATCH | `/v1/room` | 改房间名（1–12 字） |
| POST | `/v1/room/recode` | 换房间码（满员不许） |
| POST | `/v1/messages` | 发消息：`kind=text`（≤2000 字）/ `image`（带 `mediaId`）/ `voice`（`mediaId` + 1–60 秒）；`clientId` 幂等；可带 `quoteId` 引用；关门时 409 |
| POST | `/v1/media?kind=image\|voice` | 传图片 / 语音：body 就是文件本身，`content-type` 决定格式；图片 ≤10MB、语音 ≤5MB；返回 `media.id` |
| GET | `/v1/media/:id` | 取图 / 取语音：按「调用者能看到的那条消息」鉴权；撤回 404，关门的人 403 |
| GET | `/v1/feed?after=` | 补拉；**关门的人返回空**；图片 / 语音带 `mediaId`、`voiceSec`；带 `marked/markId` 和引用 `quote`；留过/到期的天不再返回 |
| GET | `/v1/album?month=YYYY-MM` | 相册月历：每天 `hasCard / cardRev / kept / keptByMe / photoCount / coverMediaId / canKeep / canUnkeep` |
| GET | `/v1/export?range=all\|30\|7` | 纯文本导出（卡 + 此刻）；`text/plain` |
| GET | `/v1/notifications/prefs` | 通知偏好；推送通道还没接 |
| PUT | `/v1/notifications/prefs` | 保存 `newMessage / lockScreen / quietTonight` |
| POST | `/v1/push/token` | 注册 Expo Push token；发消息时按通知偏好/免打扰推送 |
| GET | `/v1/room/timeline?limit=` | 房间时间线：消息 + 「留过 / 已收进相册」的日期行，按 seq 排 |
| GET | `/v1/stream?token=` | **实时推送（SSE）**：对方发消息、门开关、撤回、某天收走都会推过来；关门的人不推 |
| POST | `/v1/messages/:id/recall` | 2 分钟内可撤 |
| POST | `/v1/door/close` | 关门那句不能空、≤24 字 |
| POST | `/v1/door/knock` | 开门必须带卡，卡片进消息流 |
| GET | `/v1/days/:date` | 那一天的日记（`rev` / `text` / `photos` / `status`）、此刻、留的状态、自己的 `marks`、`closed`（那天是否已收走） |
| GET | `/v1/days/:date/originals` | 留过的日子返回全部原文（`scope=kept`）；只标过特别记忆的日子只返回自己标过的消息（`scope=marks`） |
| GET | `/v1/days/:date/marks` | 自己的特别记忆（含 `messageId` 与文字快照） |
| POST | `/v1/days/:date/marks` | 标一条：`messageId` 或 `text`；同一条消息每人只有一条 |
| DELETE | `/v1/days/:date/marks/:id` | 删自己那条；别人的删不到（404） |
| POST | `/v1/days/:date/keep` | 留（第 1–20 天）；留的当下那天从房间收走 |
| DELETE | `/v1/days/:date/keep` | 取消自己那一票（第 21 天后锁定）；两人都撤就放回房间 |
| PUT | `/v1/days/:date/moment` | 此刻，一人一条 |

## 还没做

| 项 | 说明 |
|---|---|
| 图片 / 语音的后续处理 | 缩略图、长边校验与压缩还没做；21 天到期会删未标记原图，标记图保留原图 |
| AI 写卡的进阶 | 文本与图片都已接（每天最多 6 张、detail low）；语音转写还没做 |
| 推送 | 只推新消息 |
| 导出 | PDF / 纯文本 |
| 注销的界面 | 后端有申请 / 撤销 / 到期扫描，App 还没接 |
| 限流跨实例 | 现在是进程内计数，重启清零；多实例要换 Redis 或一张表 |
| 审计日志 | 改密 / 换号 / 注销只打了 console，没有落库 |
| 临时密码的送达 | 接口只负责生成，谁发给用户还是人工 |
| 弱网重连 | SSE 由浏览器自动重连；补拉靠 `/v1/feed?after=` |

---

## 代码结构

```
src/
  server.js        路由表 + 处理函数（一个文件，够读）
  domain.js        纯规则：时区、21 天、能不能留、注销冷却、校验
  store-memory.js  内存实现（测试用）
  store-pg.js      Postgres 实现（语句和 schema.sql 对得上）
test/
  api.test.js      100 项接口测试（内存模式，不需要数据库）
```

## 三条约定

1. **算「哪一天」只有一个入口**：`domain.todayIn(tz)`；算「几点」才用 `new Date()`。注销冷却、临时密码过期都属于后者。
2. **写操作返回新水位**：客户端靠 `seq` 对齐，不靠自己数。
3. **门的判断在写路径也有**：不只是读的时候过滤；关门的人发消息会被 409。
