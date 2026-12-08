# 房间

> 一个只属于两个人的房间，和一本按天留着的相册。

话会收起来，照片可以留下。房间只有两个人；说过的话留 21 天，第 1 天起收成一张图文卡进相册，第 21 天原文消失、卡留下。想停就把门关上，想回来就写一张卡片。

---

## 现在能做什么

- **两个人进同一间房**：注册可以带房间码；已经有空房的人也可以输码加入对方
- **实时聊天**：文字、图片、语音、引用回复、特别记忆、撤回、失败重发、本机草稿
- **门**：关门后收不到消息；写一张卡才能开门
- **相册**：真实月历、每日卡、留/取消留、此刻、原文、特别记忆、缩略图、图片左右滑
- **账号**：保持登录、个人资料、改名、房间名/房间码/分享、改密码、换手机号、注销
- **导出**：纯文本、PDF
- **电脑和手机**：Expo App（手机）和 Expo Web（电脑）共用一套页面和后端

## 还没做

- **后台/锁屏推送**：后端和 App 的推送路径已有，但需要 EAS 项目、正式安装包和推送凭证；Expo Go 里测不到真正的远程推送
- 图片缩放
- 正式打包、上架和推送凭证
- AI 每日卡的质量还在打磨（漏关键句、压缩过头、图片日偶发编造场景）

---

## 仓库里有什么

| 目录 | 是什么 |
|---|---|
| [docs/](docs) | 文档。先看 [docs/README.md](docs/README.md)；产品规则唯一事实源是 [docs/PRD-v4.md](docs/PRD-v4.md)（v4.8） |
| [demo/](demo) | **网页版原型**：23 屏、房间 18 个状态、12 个弹层，双击就能跑，交互已按 PRD 串通 |
| [demo/real/](demo/real) | 轻量网页真客户端：登录、聊天、开关门，直接连后端 |
| [app/](app) | **Expo App**：23 页；聊天、进房、账号、相册、语音、特别记忆、引用、导出都已接后端 |
| [server/](server) | Node 后端 + Postgres schema + Docker Compose；35 个路由、100 项接口测试 |
| [_design/](_design) | 设计源 `room-app-wireframe.kui.fig`（34 个画板）与解析产物 |

## 快速开始

### 后端

```bash
cd server
docker compose up -d
```

默认 API：`http://127.0.0.1:8080`。环境变量和数据库说明见 [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md)。

### 手机 App

```bash
cd app
npx expo start
```

用 Expo Go 扫码；App 会自动连到同一台电脑的 `8080`。

### 电脑 Web

```bash
cd app
npx expo start --web
```

浏览器打开终端给出的地址即可。电脑和手机登录同一间房的两个账号，就可以对聊。

### 网页原型

```bash
双击 demo/index.html
```

没有构建、没有依赖。左边是跳转与调试（时间 +7/+21 天、让对方关门、对方递卡、模拟发送失败），右边是 402×874 的手机。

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

```bash
node _design/smoke.js        # 网页原型的页面/弹层/交互
cd server/api && node test/api.test.js   # 后端 100 项
cd app && npx tsc --noEmit -p tsconfig.json
```

## 状态

- 产品规则：`docs/PRD-v4.md` v4.8 已定；未定项见 §13
- 界面：手机 Expo、电脑 Expo Web、网页原型和网页真客户端都在
- 后端：`server/` 跑通（35 个路由、100 项测试；账号会话、图片/语音、21 天清理、每日卡 1/7/14/21 与 AI 写作）
- 每日卡：写作标准见 `docs/CARD-STANDARD.md`，流水线与评测见 `docs/CARD-ALGORITHM.md`
- 推送：后端 push token 与发送路径已接；真正的手机推送等正式打包和 EAS 配置
