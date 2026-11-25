# 账号与会话 · 对抗性测试报告

- 时间：2026/11/25 15:59:46
- 环境：内存模式（无数据库），服务 http://127.0.0.1:18092
- 思路：不预设「标准答案」，只检查不变量；输入用非字符串 / 超长 / 零宽 / NUL / 非法日期，状态用并发与顺序错位
- 结果：**8 个 BUG / 12 个符合预期 / 1 个待确认**

| 编号 | 探针 | 结论 | 证据 |
|---|---|---|---|
| P-01 | 登录密码传数字 / null / 对象，会不会打崩 | ✅ OK | 12345678→401/bad_credential，null→401/bad_credential，{}→401/bad_credential，[]→401/bad_credential，true→401/bad_credential |
| P-02 | room/state 的 members 是否泄露 passwordHash / phone | ❌ BUG | members 里有 2 个对象带 passwordHash/phone：id,phone,passwordHash,roomId,slot,username,lastSeenSeq,mustChangePassword,tempPasswordExpiresAt,deletionRequestedAt,deletedAt,createdAt,joinedAt |
| P-03 | 10 个并发注册抢同一个手机号 | ✅ OK | 201×1，其他：409 |
| P-04 | 10 个并发登录，最后有几个 token 还活着 | ✅ OK | 登录成功 10 个，仍有效 1 个 |
| P-05 | 5 个并发关门，状态里有几道门 | ✅ OK | 属于我的门 1 道 |
| P-06 | 20 条并发消息，seq 是否唯一且递增 | ✅ OK | 201×20，唯一 seq 20 个，范围 1–20 |
| P-07 | 60 间房，看默认名会不会在房里撞车 | ✅ OK | 60 间房都没有同名 |
| P-08 | feed?after=abc / 1e400 会返回什么 | ❌ BUG | after=abc→200 {"items":[],"maxSeq":null,"hasMore":false}；after=1e400→200 {"items":[],"maxSeq":null,"hasMore":false} |
| P-09 | 零宽字符当消息 / 门牌 / 房间名 | ❌ BUG | 消息 201、改房名 200、关门那句 201（应被 trim 成空拒绝） |
| P-10 | 8MB 请求体：有没有 413 上限 | ❌ BUG | 8.0MB 被完整读入并解析，43ms 后返回 401（无 413、无大小上限） |
| P-11 | 开门卡能不能撤回 | ✅ OK | 撤回被拒 409/cannot_recall_card；卡正文还在；门正常开着 |
| P-12 | quoteId 指向不存在的消息 | ✅ OK | 被拒 422/bad_quote |
| P-13 | 消息正文带 NUL（\u0000） | ✅ OK | 被拒 422/bad_chars |
| P-14 | 2026-02-31 / 2026-13-45 这种日期 | ❌ BUG | GET 2026-02-31→200 {"date":"2026-02-31","exists":false}；keep→409/window_closed；GET 2026-13-45→200 |
| P-15 | 密码用 8 个空格 | ❌ BUG | 注册 201，用 8 个空格登录 200（规则只查长度，没有别的要求） |
| P-16 | 退出登录后，旧 SSE 连接是否还收推送 | ❌ BUG | 已退出登录，旧 SSE 仍然收到消息推送（服务端没有按会话关流） |
| P-17 | clientId 塞 100KB | ✅ OK | 被拒 422/bad_client_id（PG 的唯一索引单行上限约 2704 字节） |
| P-18 | 正文 2000 / 2001 字边界 | ✅ OK | 2000→201；2001→422/too_long |
| P-19 | 此刻 60 / 61 字边界 | ✅ OK | 60→200；61→422/too_long |
| P-20 | 注销申请后（冷却期）还能不能发消息 | ℹ️ INFO | 冷却期内发消息 201，对方仍看到我（2 人在房）——行为符合「7 天内登录可撤销」，确认一下是不是要的 |
| P-21 | 注销到期后，对方看到的房间人数 | ❌ BUG | 内存：已注销的人仍在 members 里（小满、阿灯，带 deletedAt）；PG 过滤 deleted_at，人数会是 1 |

## 说明

- 标「PG」的结论来自 `schema.sql` 与 `store-pg.js` 的推导（约束、唯一索引、编码），本轮没有连数据库，未在 PG 上实测。
- 内存模式本身就是开发/测试用的实现，它与 PG 的差异本身就是风险：同一个请求在两种模式下行为不同。
