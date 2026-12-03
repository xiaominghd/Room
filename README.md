# 房间

> 一个只属于两个人的房间，和一本按天留着的相册。

话会收起来，照片可以留下。房间只有两个人；说过的话留 21 天，第 1 天起收成一张图文卡进相册，第 21 天原文消失、卡留下。想停就把门关上，想回来就写一张卡片。

---

## 仓库里有什么

| 目录 | 是什么 |
|---|---|
| [docs/](docs) | 文档。产品规则的唯一事实源是 [docs/PRD-v4.md](docs/PRD-v4.md)（v4.7） |
| [demo/](demo) | **网页版原型**：24 屏、房间 18 个状态、12 个弹层，双击就能跑，交互已按 PRD 串通 |
| [app/](app) | 旧的 React Native / Expo 原型（v2 模型，未按 v4 改，只作工程骨架参考） |
| [_design/](_design) | 设计源 `room-app-wireframe.kui.fig`（34 个画板）与解析产物 |

## 先看 demo

```
双击 demo/index.html
```

没有构建、没有依赖。左边是跳转与调试（时间 +7/+21 天、让对方关门、对方递卡、模拟发送失败），右边是 402×874 的手机。

能走通的流程和每一步的预期，写在 [demo/README.md](demo/README.md)。

## 文档索引

| 文件 | 内容 |
|---|---|
| [docs/PRD-v4.md](docs/PRD-v4.md) | 产品规则（房间 / 门 / 记忆 / 相册 / 账号 / 通知 / 未定） |
| [docs/DECISIONS.md](docs/DECISIONS.md) | **已定的十件事**：一页，遇到争议先看这页 |
| [docs/VISION.md](docs/VISION.md) | 产品定义、四条规则、判断标准 |
| [docs/UI-STRUCTURE.md](docs/UI-STRUCTURE.md) | 每屏的元素结构、状态、文案（给设计用） |
| [docs/APP-PAGES.md](docs/APP-PAGES.md) | 页面清单与跳转 |
| [docs/BACKEND.md](docs/BACKEND.md) | 后端清单（**落后于 v4，待重写**） |
| [docs/NOW.md](docs/NOW.md) | **现状归档**：现在到底什么是真的、什么是假的 |
| [docs/DEV-PLAN.md](docs/DEV-PLAN.md) | **开发计划**：对照 PRD 的 79 条差异与六个阶段 |
| [docs/STATE.md](docs/STATE.md) | 进度与待办 |
| [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md) | 后端环境搭建（Docker + Postgres，可交给别人执行） |
| [server/api/README.md](server/api/README.md) | API：26 个接口、零依赖启动、48 项测试 |
| [docs/VERIFY.md](docs/VERIFY.md) | **怎么检验后端对不对**：一条命令跑 21 天故事 + 五个办法 |
| [docs/AGREEMENTS.md](docs/AGREEMENTS.md) | 工作约定 |

## 自测

```
node _design/smoke.js        # 逻辑：页面切换、门、卡片、21 天、留一天、特别记忆
python _design/check_dom.py  # 结构：页面/弹层必须都在 #screen 里
```

## 状态

- 产品规则：`docs/PRD-v4.md` v4.7 已定，§13 还剩两条未定
- 界面：网页原型可用；真机 App 按 v4 搭完形态，功能只接通一部分（见 `docs/NOW.md`）
- 后端：`server/` 跑通（26 个路由、48 项测试；账号与会话、图片/语音、21 天清理与日期行都齐了）
