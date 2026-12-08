# 房间

> 一个只属于两个人的房间，和一本按天留着的相册。

话会收起来，照片可以留下。房间只有两个人；说过的话留 21 天，第 1 天起收成一张图文卡进相册，第 21 天原文消失、卡留下。想停就把门关上，想回来就写一张卡片。

---

## 仓库里有什么

| 目录 | 是什么 |
|---|---|
| [docs/](docs) | 文档。先看 [docs/README.md](docs/README.md)；产品规则唯一事实源是 [docs/PRD-v4.md](docs/PRD-v4.md)（v4.8） |
| [demo/](demo) | **网页版原型**：23 屏、房间 18 个状态、12 个弹层，双击就能跑，交互已按 PRD 串通 |
| [app/](app) | **Expo App**：23 页形态齐全；登录、聊天、门、留、相册、引用/特别记忆已接后端，部分资料页仍是壳 |
| [server/](server) | Node 后端 + Postgres schema + Docker Compose；35 个路由、99 项接口测试 |
| [_design/](_design) | 设计源 `room-app-wireframe.kui.fig`（34 个画板）与解析产物 |

## 先看 demo

```
双击 demo/index.html
```

没有构建、没有依赖。左边是跳转与调试（时间 +7/+21 天、让对方关门、对方递卡、模拟发送失败），右边是 402×874 的手机。

能走通的流程和每一步的预期，写在 [demo/README.md](demo/README.md)。

## 文档索引

先看 [docs/README.md](docs/README.md)：一页说清哪份管什么、冲突时看谁、哪些已经归档。

| 文件 | 内容 |
|---|---|
| [docs/PRD-v4.md](docs/PRD-v4.md) | 产品规则唯一事实源（v4.8） |
| [docs/DECISIONS.md](docs/DECISIONS.md) | **已定的十件事**，一页 |
| [docs/NOW.md](docs/NOW.md) | **现状快照**：现在到底什么是真的 |
| [docs/VISION.md](docs/VISION.md) | 产品定义、四条规则、判断标准 |
| [docs/DATA-MODEL.md](docs/DATA-MODEL.md) | 数据模型（表、字段、约束） |
| [docs/APP-PAGES.md](docs/APP-PAGES.md) | 页面清单与跳转 |
| [docs/UI-STRUCTURE.md](docs/UI-STRUCTURE.md) | 每屏的元素、状态、文案 |
| [docs/CARD-STANDARD.md](docs/CARD-STANDARD.md) | 每日卡写作标准 |
| [docs/DEV-PLAN.md](docs/DEV-PLAN.md) | 缺口与开发计划 |
| [docs/VERIFY.md](docs/VERIFY.md) | 怎么验证后端对不对 |
| [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md) | 后端环境搭建（Docker + Postgres） |

其余文档、归档与维护规则都在 [docs/README.md](docs/README.md)。

## 自测

```
node _design/smoke.js        # 逻辑：页面切换、门、卡片、21 天、留一天、特别记忆
python _design/check_dom.py  # 结构：页面/弹层必须都在 #screen 里
```

## 状态

- 产品规则：`docs/PRD-v4.md` v4.8 已定；未定项见 §13
- 界面：网页原型可用；App 按 v4 搭完形态，登录/聊天/门/留已接后端，其余见 `docs/NOW.md`
- 后端：`server/` 跑通（35 个路由、99 项测试；账号会话、图片/语音、21 天清理、每日卡 1/7/14/21 与 AI 写作都齐了）
- 每日卡：写作标准见 `docs/CARD-STANDARD.md`，流水线与评测见 `docs/CARD-ALGORITHM.md`
