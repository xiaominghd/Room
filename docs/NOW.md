# 现状归档（2026-11-25，2026-12-06 补）

> 这份文件回答一个问题：**现在到底有什么是真的。**
> 文档总索引见 [README.md](README.md)。本文是 **2026-11-25 的快照**；之后每日卡、marks 等已继续推进，最新进度看 `DEV-PLAN.md` 与 `git log`。
> 上一次全面审查在 2026-11-22（五份审查 + 三份门逻辑审查），之后做了「接真接口第一批」和「账号与会话（后端）」。

## 一句话

**产品规则、界面形态、后端骨架都齐了；真能用的只有「登录注册 + 收发消息 + 开关门 + 留/取消留 + 账号管理（后端）」这一小段。**

---

## 一、产品与文档（做完）

| 文件 | 内容 |
|---|---|
| `PRD-v4.md` | v4.8，唯一的规则来源（21 天、日记、留、门、此刻、特别记忆） |
| `DECISIONS.md` | 已定的十件事 + 三条设计原则 + 推翻记录 |
| `TIMELINE.md` | 第 0–40 天逐日推演 |
| `UI-STRUCTURE.md` | 23 个页面逐屏结构、状态、文案 |
| `APP-PAGES.md` | 页面清单、状态机、错误提示 |
| `COPY.md` | 全站文案 150+ 句 |
| `DATA-MODEL.md` v0.2 | 10 张业务表 + sessions + 4 个函数 + 字段解释 |
| `PLAIN-MODEL.md` | 给非技术看的白话版数据模型 |
| `ENVIRONMENT.md` | 后端环境从零到验收 |
| `VERIFY.md` | 怎么自己验证 |
| `AGREEMENTS.md` / `VISION.md` | 工作约定、产品愿景 |

## 二、网页原型（做完，作为设计真源）

`demo/`：23 个页面 + 12 个弹层，无构建、双击即开。
配套：`_design/smoke.js`（116 项交互测试）、`check_dom.py`（结构检查）、`audit_elements.py`（死元素 0）。

**网页真客户端**：`demo/real/`（登录/注册、房间、文字/图片收发、SSE 实时、关门/写卡开门），接真后端；
入口在原型侧栏「打开网页真客户端」。必须用 http 打开（`http://主机:8090/real/login.html`），不能双击 file://。

## 三、后端（跑通，能真跑）

| 项 | 状态 |
|---|---|
| 数据库 | 11 张表、13 个索引、4 个函数，`schema.sql` |
| 种子/自检 | `seed.sql`（两篇日记）、`verify.sql`（11 条约束必须报错 + 2 条 `purge_day` 行为，实测全过） |
| API | 35 个路由，零依赖启动（无库时走内存模式） |
| 实时推送 | SSE，实测 350ms 内到达 |
| 容器 | `docker-compose.yml`：`room-db` + `room-api`，实测端到端通过 |
| 单测 | `server/api/test/api.test.js` 100 项 |
| 功能 / 对抗测试 | 42 条黑盒用例 + 21 个对抗探针；14 个问题已全部修复，对抗探针 0 BUG（见 `server/api/test/*.report.md`） |
| 账号与会话 | 改密 / 换手机号 / 注销（7 天冷却，登录即撤销，到期自动执行）/ 单设备顶号 / 登录限流 / 临时密码强制改密（2026-11-25 补） |
| 图片 / 语音 | 上传（图片 ≤10MB、语音 ≤5MB / 1–60 秒）→ 发消息 → 取址；按「可见消息」鉴权；媒体落本地盘；21 天删未标记原图，标记图保留（2026-12-06 补） |
| 定时任务 | 注销扫描 + 每日卡（1/7/14/21）+ 21 天清理；清理默认 dry-run（不写 rev21、不删原文），设 `PURGE_ENABLED=1` 才真删；容器里这两个开关由 `docker-compose.yml` 透传 |
| 每日卡 | 每天一人一篇，1/7/14/21 四档；`CARD_STRATEGY=ladder`（默认）：一天抽一次事实 JSON（两人共用）→ rev1 按事实写 → rev7/14/21 逐级压上一版；rev21 先写卡再删原文；写后校验（第三人称/提图词/评价词/因果/昵称/引用/长度），不过重写一次；没配模型用确定性兜底（引原话、不提图、不数条）；每档把图存进 `day_cards.photos`（6/3/1/0） |
| 特别记忆 | 不进卡文；`GET/POST /v1/days/:date/marks`、`DELETE /v1/days/:date/marks/:id`，只看得到自己的，原文页打小点 |
| 卡评测 | `server/api/test/fixtures/cards.fixtures.json` 20 个固定的一天；`node test/cards.eval.mjs --strategy direct,ladder` 输出指标表；`scripts/card-preview.mjs` 不动库看四档正文 |
| 业务规则验收 | `server/scripts/verify-story.ps1` 22 项 |
| 真库验收 | `check-all.ps1` 四套全过；`server/api/test/pg.check.mjs` 13 项全过（2026-12-01 实测，Postgres 16） |
| 时间线 | 留过/到期的天写 `anchor_seq`：房间只留一行日期；`/v1/room/timeline` 给日期行，`/v1/days/:date/originals` 给留过那天的原文（2026-12-01 补） |
| 假人 | `server/scripts/partner.mjs`：命令行扮演第二个人 |

## 四、App（形态齐，功能半真）

`app/`：Expo SDK 58 + RN 0.88，23 个页面 + 9 个弹层。

### 真的能用（连了后端）

| 功能 | 说明 |
|---|---|
| 注册 / 登录 | 不带码自动建房；注册可带房间码，登录后可进指定房 |
| 我的 / 个人资料 | 真实昵称、手机号、房间、加入时间；改名真接口 |
| 房间信息 | 真房间名 / 房间码；改名、换码、系统分享已接 |
| 保持登录 | SecureStore 存 token + 用户信息；冷启动校验 `/v1/room/state`，退出清除 |
| 发消息 | 幂等 `clientId`，顺序靠 `seq` |
| 发图片 | 相册选图 → `/v1/media` 上传 → 发图片消息（2026-12-02 补） |
| 发语音 | 按住麦克风录音 → 上传 → 发语音；点语音条播放（expo-audio） |
| 实时接收 | SSE，断线 3 秒重连，重连后按 `hello` 补拉 |
| 关门 | 那句不能空，≤24 字；关门后收不到也发不出 |
| 开门 | 写卡（≤80 字）→ 递出去 → 补拉排队消息 |
| 长按菜单 | 引用并回复、特别记忆标/取消（真接口） |
| 留 / 取消留 | 真调接口 |
| 账号三页 | 改密码 / 换手机号 / 注销 / 撤销注销已接 |
| 通知偏好 | 三个开关写服务端；本地测试通知可用；远程推送需要 EAS 项目配置 |
| 推送 | `POST /v1/push/token` + 发消息时按偏好/免打扰向另一个人发 Expo Push |
| 草稿 | 输入内容存 SecureStore；发送成功后清空 |
| 导出 | 纯文本导出已接（卡 + 此刻，系统分享）；PDF 未接 |
| 缩略图 | 上传时生成 640 JPEG，聊天/相册用缩略图，查看器取原图 |
| 退出登录 | 调 `/auth/logout` + 清栈回登录 |
| 撤回 | 长按自己 2 分钟内的消息，可撤回 |

### 假数据 / 只弹提示

反馈、邀请落地 H5、推送；图片查看器已能看图/留、左右滑，暂无缩放。

**小件未接**：真实推送设备验收、图片缩放。

> 注意：`docs/DECISIONS.md` 里「注销这一版做不做」还写着「和结束态一起推迟」；后端已按 PRD §6.5 先实现了冷却与撤销，UI 仍没接。

## 五、你能自己验的动作

```powershell
# 1. 后端
cd D:\Work\IM\server
docker compose up -d

# 2. App
cd D:\Work\IM\app
npx expo start           # 手机 Expo Go 扫码

# 3. 假人（另一个客户端）
cd D:\Work\IM\server\scripts
node partner.mjs join 你手机上的房间码
node partner.mjs send "你好"
node partner.mjs close "今晚到这儿"
```

四套自检：

```
node _design/smoke.js                        界面 116 项
node server/api/test/api.test.js             接口 100 项
powershell -File server/scripts/verify-story.ps1   业务规则 22 项
docker exec room-db psql -f /tmp/verify.sql  数据库约束 11 条 + 2 条行为
node server/api/test/pg.check.mjs             真库定向 13 项（需 docker compose）
node server/api/test/phase0.edge.mjs          阶段 0 边界 8 项（需 docker compose）
```

## 六、还没做的（按大小）

**大件**（见 `DEV-PLAN.md`）：消息完整性、相册与记忆、门与门口卡片、通知、导出、导航、设计系统。
（账号与会话后端已做，剩下的是 App 接线与跨实例限流。）

**小件**（随手可修）：
- 「发送失败 · 重发」不可点
- 房间信息显示写死的 `7K2M9X`
- 通知三个开关不保存
- 导出是假的
- 撤回没有入口
- 改密 / 换号 / 注销三个页面还只弹提示（接口已经能用）

## 七、归档信息

- 提交：见 `git log`（截至 2026-11-25 共 47 个）
- 文件：116 个
- 分支：`master`
- 本地开发环境：Windows + Docker Desktop（用完可关，数据卷保留）
