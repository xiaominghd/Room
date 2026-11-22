# 房间 · 安卓 App（v4 最小可用）

Expo + React Native。现在只有三件事：**注册/登录 → 聊天（实时、关门）→ 退出**。
别的屏（相册、日记、导出、特别记忆）还没做；旧界面在 `legacy/`，只作参考。

---

## 一、装到手机上（不需要 Google Play）

你的 Google 账号封了，所以不用应用商店，直接装 APK：

**手机浏览器打开这个地址**（Expo Go 58.0.5，216 MB）：

```
https://ghfast.top/https://github.com/expo/expo-go-releases/releases/download/Expo-Go-58.0.5/Expo-Go-58.0.5.apk
```

> 直连 GitHub 的地址在国内经常被重置，所以用这个加速前缀；失效的话把前缀换成
> `https://gh-proxy.com/` 或 `https://ghproxy.net/` 再试。

下载完点安装。安卓会提示「不允许安装未知来源应用」：

- 小米：设置 → 应用设置 → 应用管理 → 浏览器 → 允许安装未知应用
- 华为：设置 → 安全 → 更多安全设置 → 外部来源应用下载
- OPPO/vivo：安装时按提示走「继续安装」

装好之后，桌面会出现一个 **Expo Go**。

## 二、把 App 跑起来

电脑上（这个目录）：

```powershell
cd D:\Work\IM\app
npx expo start
```

会出来一个二维码。**手机上的 Expo Go 扫它**（手机和电脑要连同一个 Wi-Fi）。

如果扫码一直转圈，说明局域网被隔离，换这条：

```powershell
npx expo start --tunnel
```

## 三、后端要一起跑

App 默认连 `http://192.168.1.144:8080`（这台电脑的局域网地址）。所以：

```powershell
cd D:\Work\IM\server
docker compose up -d
```

**手机连不上时先查这三样**：

1. 手机和电脑是不是同一个 Wi-Fi
2. Windows 防火墙有没有放行 8080（第一次可能弹窗，要选「允许」）
3. 登录页最上面那个地址，是不是你这台电脑现在的 IP（`ipconfig` 看 WLAN 的 IPv4）

## 四、能试什么

| 动作 | 结果 |
|---|---|
| 填手机号 + 密码 → 注册并建房 | 真的建一间房，头部显示房间码 |
| 另一个手机号 + 填那个房间码 → 注册 | 两个人进同一间房 |
| A 发消息 | B 的手机上**立刻**出现（不用刷新） |
| 输入框空着时点右侧「关门」 | 门关上，界面变成写卡才能说话 |
| 在关门那行写一句话 → 关 | 门关；对方的消息不再推给你 |
| 写一张卡 → 开门 | 门开，卡片作为一条消息出现在两人的聊天里 |

## 五、代码在哪

```
App.tsx              入口：没登录显示 Auth，登录后显示 Chat
src/v4/api.ts        接口封装 + SSE（用 XHR 读流，RN 没有 EventSource）
src/v4/Auth.tsx      注册/登录（服务器地址可改）
src/v4/Chat.tsx      消息列表、发送三态、关门/开门、实时接收
src/v4/theme.ts      配色（和 demo/styles.css 一致）
legacy/              旧的「7 天版」界面，不参与编译，只作参考
```

## 六、已知没做的

- 撤回：接口有（`POST /v1/messages/:id/recall`），界面上还没做长按菜单
- 图片 / 语音：没有上传
- 登录状态不持久：重启 App 要重新登录（token 只在内存）
- 断线重连后补拉：现在断线会退回每 3 秒拉一次，够用但不精致
