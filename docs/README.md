# 文档总索引

> 先看这一页，再决定读哪份。
> 目标：一个主题只有一份现行文档；过期内容进 `archive/`，不留在根目录。

---

## 一、先看三份

| 顺序 | 文档 | 为什么先看 |
|---|---|---|
| 1 | [PRD-v4.md](PRD-v4.md) | 产品规则唯一事实源（v4.8） |
| 2 | [DECISIONS.md](DECISIONS.md) | 已定的十件事，一页速查；有争议先看这页 |
| 3 | [NOW.md](NOW.md) | 现在什么是真的、什么是假的（快照，按日期看） |

---

## 二、现行文档

### 产品

| 文档 | 管什么 | 什么时候读 |
|---|---|---|
| [VISION.md](VISION.md) | 产品定义、四条规则、判断标准 | 判断一个新功能该不该做 |
| [PRD-v4.md](PRD-v4.md) | 房间、门、记忆、相册、账号、通知的完整规则 | 改产品行为前 |
| [DECISIONS.md](DECISIONS.md) | 已拍板的十件事 + 三条设计原则 | 遇到规则争议 |
| [AGREEMENTS.md](AGREEMENTS.md) | 工作约定与暂缓清单 | 动架构或换框架前 |

### 设计与页面

| 文档 | 管什么 | 什么时候读 |
|---|---|---|
| [APP-PAGES.md](APP-PAGES.md) | 页面清单、状态、跳转、错误提示 | 做导航、状态机、深链 |
| [UI-STRUCTURE.md](UI-STRUCTURE.md) | 每屏的区块、元素、状态、文案 | 做视觉与前端实现 |
| [COPY.md](COPY.md) | 全站文案 150+ 句 | 查一句文案怎么写 |

### 数据与后端

| 文档 | 管什么 | 什么时候读 |
|---|---|---|
| [DATA-MODEL.md](DATA-MODEL.md) | 表、字段、约束、函数 | 改数据库或写迁移 |
| [PLAIN-MODEL.md](PLAIN-MODEL.md) | 白话版数据流，无 SQL | 给非技术评审 |

### AI 每日卡

| 文档 | 管什么 | 什么时候读 |
|---|---|---|
| [CARD-STANDARD.md](CARD-STANDARD.md) | 写成什么样：口吻、内容、长度、验收 | 改写作 prompt 或评测前，**优先于算法文档** |
| [CARD-ALGORITHM.md](CARD-ALGORITHM.md) | 怎么选材、怎么压缩、prompt 与失败降级 | 改写卡流水线 |

### 运行、验收与计划

| 文档 | 管什么 | 什么时候读 |
|---|---|---|
| [ENVIRONMENT.md](ENVIRONMENT.md) | 从零起 Postgres + API + 容器 | 新机器/新人接手 |
| [VERIFY.md](VERIFY.md) | 怎么验证后端规则真的生效 | 每次改完后端 |
| [DEV-PLAN.md](DEV-PLAN.md) | 对照 PRD 的缺口与分阶段计划 | 排期、看下一步 |

### 体验走查

| 文档 | 管什么 | 什么时候读 |
|---|---|---|
| [TIMELINE.md](TIMELINE.md) | 第 0–40 天逐日体验 | 检查产品在时间上的手感 |

### 代码旁文档

| 文档 | 管什么 | 什么时候读 |
|---|---|---|
| [server/api/README.md](../server/api/README.md) | 29 个接口、环境变量、测试命令 | 接后端或改接口 |
| [demo/README.md](../demo/README.md) | 网页原型能走通的 40+ 条流程 | 走查交互 |
| [demo/real/README.md](../demo/real/README.md) | 网页真客户端的数据层契约 | 调接口 |
| [app/README.md](../app/README.md) | App 安装、运行与已知限制 | 跑真机 |

---

## 三、冲突时看谁

1. **产品规则**：`PRD-v4.md`。
2. **已拍板的决定**：`DECISIONS.md`；如果和 PRD 冲突，先改 PRD，再同步这页。
3. **每日卡写法**：`CARD-STANDARD.md`；`CARD-ALGORITHM.md` 只解释怎么实现。
4. **页面结构**：`APP-PAGES.md`；**具体文案**：`COPY.md`；两者不一致时以 `demo/` 的实际交互为准。
5. **数据模型**：`DATA-MODEL.md`；`PLAIN-MODEL.md` 只用于解释。
6. **现状**：`NOW.md` 是快照，不保证最新；以 `git log`、测试结果和 `DEV-PLAN.md` 的进度为准。

---

## 四、归档（不再维护）

| 文档 | 内容 | 归档原因 |
|---|---|---|
| [archive/STATE-2026-11-19.md](archive/STATE-2026-11-19.md) | 旧项目状态（v4.2） | 已被 `NOW.md` 取代 |
| [archive/BACKEND-v2-7天版.md](archive/BACKEND-v2-7天版.md) | 7 天 TTL 的后端方案 | 已被 21 天模型取代 |
| [archive/DATA-MODEL-REVIEW.md](archive/DATA-MODEL-REVIEW.md) | 数据模型 v0.1 的五份评审 | 已修进 v0.2 |
| [archive/ROADMAP-2026-11-22.md](archive/ROADMAP-2026-11-22.md) | 八个大项的旧路线图 | 已由 `DEV-PLAN.md` 的阶段计划取代 |
| [archive/FIRST-RUN-v1.md](archive/FIRST-RUN-v1.md) | 旧版首次使用走查（注册填用户名、输错锁定） | 与当前 PRD v4.8 不一致 |
| [archive/HANDOFF-v2.md](archive/HANDOFF-v2.md) | v2 设计交接（令牌/坐标） | 产品规格已废，视觉令牌仍有参考价值 |
| [archive/v3/](archive/v3)、[archive/v3-drafts/](archive/v3-drafts) | PRD v3 与各域草稿 | 历史版本 |
| [archive/PRD-v1.1.md](archive/PRD-v1.1.md)、[archive/DECISIONS-2026-11-10.md](archive/DECISIONS-2026-11-10.md) | 更早版本 | 历史版本 |
| [archive/demo-web-v1/](archive/demo-web-v1) | 旧网页原型 | 已被 `demo/` 取代 |

---

## 五、维护规则

1. **一个主题只留一份现行文档。** 能并入现有章节的，不新建文件。
2. **规则先改 `PRD-v4.md`。** 再同步 `DECISIONS.md`、数据模型、页面与文案。
3. **过期就归档，不留在根目录。** 归档文件名带版本或日期，例如 `STATE-2026-11-19.md`。
4. **每个里程碑更新 `NOW.md` 的日期**，并把已完成的项从「还没做」里删掉。
5. **归档文档不参与链接检查**；根目录文档之间必须能互相跳转。
