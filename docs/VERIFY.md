# 怎么检验后端逻辑对不对

> 给不写代码的人。核心思路：**不看代码，只看它做出来的事对不对**。
> 五个办法，从「一条命令」到「让另一个 AI 当裁判」。

---

## 最省事：一条命令，四个结论

### 第 1 步：打开 PowerShell

开始菜单 → 输入 `powershell` → 回车。会弹出一个蓝底窗口。

### 第 2 步：粘贴这一行，回车

```powershell
powershell -ExecutionPolicy Bypass -File D:\Work\IM\server\scripts\check-all.ps1
```

### 第 3 步：等 20–40 秒，看最后那张表

```
项目        结果     明细
界面交互    ✓ 通过   116 项
接口逻辑    ✓ 通过   11 通过 / 0 失败
业务规则    ✓ 通过   18 项
数据库约束  ✓ 通过   11 条按预期拒绝 / 留过剩 1 条 / 没留剩 0 条

四套全过。可以放心继续改。
```

**看到「四套全过」就是好的。** 有一行是 `✗ 不通过`，就把整张表复制给我。

### 前置条件

Docker Desktop 要开着（托盘里那个鲸鱼图标）。如果没开：

```powershell
cd D:\Work\IM\server
docker compose up -d
```

### 这个脚本安全吗

安全。它：

- 用**一个专用测试账号**（手机号 13600000099）
- 只动那个账号自己的房间
- 跑完把测试数据删掉
- 不碰你真实的房间和数据

---

## 办法一：单独跑「21 天故事」（看业务规则）

在仓库根目录：

```powershell
powershell -ExecutionPolicy Bypass -File server/scripts/verify-story.ps1
```

它会自己造数据、自己调接口、自己清理，最后打一张表：

```
检查                期望            实际            结论
21 天前的原文存在      3             3             ✓
接口算出的天数        21            21            ✓
还能不能留          False         False         ✓
第 21 天留一天       window_closed window_closed ✓
原文被删干净         0             0             ✓
留下了第 21 版日记     21            21            ✓
10 天前能不能留       True          True          ✓
留完之后是「留过」      True          True          ✓
取消之后回到没留       False         False         ✓
取消之后原文还在       1             1             ✓
关门时发消息         door_closed   door_closed   ✓
不带卡开门          no_card       no_card       ✓
带卡开门后能看到消息     True          True          ✓
```

**怎么读**：

- 全是 ✓ → 这些规则在跑
- 有一个 ✗ → 那一行的「期望」就是产品规则，「实际」就是它现在干的事，把这两列发给写代码的人

这个脚本是「验收清单的代码版」，它检查的都是 `DECISIONS.md` 里的规则，不是我临时编的。

---

## 办法二：时间旅行

后端里所有「第几天」都是从**那一天**算出来的，不是从今天算。所以可以造一个「21 天前」的日子，看它怎么算。

```powershell
# 看某一天在系统眼里是第几天
docker exec room-db psql -U room -d room -c "select day, current_date - day as age from days order by day;"
```

想手动造一天：

```sql
-- 在 psql 里
insert into days (room_id, day) values ('你的房间id', '2025-10-01');
insert into messages (room_id, day_id, seq, sender_id, kind, body, client_id)
select '你的房间id', (select id from days where day='2025-10-01'), 900, u.id, 'text', '测试一句话', 'test-1'
from users u where u.room_id='你的房间id' limit 1;
```

然后调接口看结果：

```powershell
# 换成你自己的 token
curl.exe -H "authorization: Bearer 你的token" http://127.0.0.1:8080/v1/days/2025-10-01
```

你会看到 `age`、`canKeep`、`canUnkeep`、`card`。**这三个值和 `DECISIONS.md` 对一遍就知道对不对。**

---

## 办法三：负向清单（做不该做的事）

规则对不对，有一半看「该拒的有没有拒」。下面这些**都应该失败**；有一条成功了就是 bug：

| 试试做 | 应该 |
|---|---|
| 关着门发消息 | 被拒（`door_closed`） |
| 不带卡片开门 | 被拒（`no_card`） |
| 第 21 天还想留一天 | 被拒（`window_closed`） |
| 第 21 天取消留 | 被拒（`locked`） |
| 用同一个手机号注册两次 | 被拒（`phone_taken`） |
| 第三个人输码进两个人的房间 | 被拒（`room_full`） |
| 关门那句留空 | 被拒（`empty_line`） |
| 发一条空消息 | 被拒（`empty`） |
| 撤一条 2 分钟前的消息 | 被拒（`cannot_recall`） |

`server/verify.sql` 里已经把「数据库层的 11 条约束 + 2 条 purge_day 行为」写好了，`verify-story.ps1` 覆盖了接口层的 7 条
（`window_closed`、`locked`、`door_closed`、`no_card`、`empty_line`、`cannot_recall`、`phone_taken`）。

---

## 办法四：和 demo 对照

同一个操作，在 `demo/index.html` 里点一遍，再调一次接口，两边结果应该一样：

```
demo: 关门 → 看不到消息 → 写卡 → 消息出现
接口: /v1/door/close → /v1/feed 返回空 → /v1/door/knock → /v1/feed 返回消息
```

不一样的地方，要么是 demo 错、要么是后端错——**至少要有一个错**，值得查。

---

## 办法五：直接看数据（最笨也最可靠）

不通过接口，直接看数据库里到底存了什么。字段名都是人话：

```sql
-- 这几天各是什么状态
select d.day,
       current_date - d.day as 几天了,
       (select count(*) from day_keeps k where k.day_id=d.id) as 几张票,
       (select count(*) from messages m where m.day_id=d.id and m.kind<>'card') as 原文几条,
       (select count(*) from day_cards c where c.day_id=d.id) as 日记几版
from days d order by d.day;
```

**期望的样子**：

| 情况 | 票 | 原文 | 日记 |
|---|---|---|---|
| 第 3 天，没留 | 0 | 有 | 1 版（rev=1） |
| 第 3 天，留过 | 1 | 有 | 1 版（rev=1） |
| 第 10 天，没留 | 0 | 有 | 2 版（1、7） |
| 第 25 天，没留 | 0 | **0** | 4 版（1、7、14、21） |
| 第 25 天，留过 | 1 | **有** | 停在 rev=1 |

---

## 办法六：让另一个 AI 当裁判

我既是写代码的人，又是写测试的人——这不算独立验证。

把这三样交给另一个 AI，让它**只写测试、不改代码**：

1. `DECISIONS.md`（十件已定的事）
2. `server/api/README.md`（接口清单）
3. `server/verify.sql`（数据库层的验收）

提示词：

```
你是验收方，不改业务代码。请按 DECISIONS.md 里的十条规则，为 server/api 写一套测试，
用 node:test，跑在内存模式（不要连数据库）。每个接口至少覆盖：正常、参数不对、状态不允许。
写完自己跑一遍，输出通过/失败清单。
```

它写出来的测试如果和我的测试冲突，**冲突本身就是线索**。

---

## 改完代码后的 30 秒自检

四个命令，全绿才算没弄坏东西：

```powershell
node _design/smoke.js                      # 界面：116 项
node server/api/test/api.test.js           # 接口：100 项
powershell -File server/scripts/verify-story.ps1   # 业务规则：22 项
docker cp server/verify.sql room-db:/tmp/ && docker exec room-db psql -U room -d room -f /tmp/verify.sql   # 约束：11 条 + 2 条行为
```

---

## 一句话

**规则写在文档里，测试就是文档的执行版。** 你不需要看懂代码，只需要看懂那张「期望 / 实际」的表——表里每一行的「期望」，都来自你自己定过的产品规则。
