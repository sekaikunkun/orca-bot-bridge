# WeCom Bot Bridge for Orca

通过企业微信私聊或群聊查询 Orca 自动化任务，按需启动任务，或与指定的 Orca 聊天 Agent 对话。社区独立项目，使用企业微信 SDK 长连接和本机 Orca CLI。

```text
企业微信 → 机器人长连接 → 群与用户校验 → 消息去重 → Orca CLI
   ↑                                              │
   └──────────── 等待提示、最终答复或长任务续发 ───────┘
```

![Bot Bridge 侧边栏示例，使用模拟数据](plugin/cover.png)

## 安装 Orca 原生插件

需要 Orca 桌面版 1.4.306 或更新版本、本机 Orca CLI 和支持加密存储的系统密钥环。插件内置企微 SDK，无需运行 npm。社区插件标识为 `sekaikunkun.wecom-agent-bridge`。

在 Orca 的插件设置中搜索 **WeCom Bot Bridge for Orca**。目录同步期间也可以从 GitHub 安装指定版本，在 Orca 终端中运行以下命令（Linux 外部终端使用 Orca 桌面版提供的 `orca-ide`）。

```sh
orca plugin install sekaikunkun/orca-bot-bridge@v0.2.1 --json
```

核对发布者、仓库、版本和权限，按 Orca 显示的审批步骤完成安装。此插件使用 **trusted-worker**，以你的本机账号权限运行 Node.js 代码，调用本机 CLI 并连接企业微信。使用前请阅读 [安全说明](SECURITY.md)。

1. 在右侧栏打开 **Bot Bridge**，填写专用企微机器人的 Bot ID 和 Secret。避免与其他客户端共用同一个机器人。
2. 先选私聊并填写允许访问的用户 ID。群聊还需指定群 ID 和群内允许发信的用户，群内所有人都能看到答复。
3. 点击「授权自动化任务」，选择任务并填写别名，例如 `build`。只查询状态时保持启动开关关闭。需要自由对话时，单独绑定低权限的专用聊天 Agent。
4. 点击「保存并连接」，等状态变为「已连接」后，在企微发送 `/help` 或 `/status build`。首次使用不要直接启动生产任务。
5. 网络中断后 SDK 会尝试重连。手动断开或 Orca 重启后，重新打开面板点击「保存并连接」即可复用已存密钥。更换机器人时重新填写密钥。

**常见问题**　列表为空时，确认本机 CLI 可用且有聊天会话或自动化任务，再点击「刷新列表」。插件优先使用 Orca 提供的 CLI 路径，Linux 回退到 `orca-ide`。密钥环不可用时无法保存，请先解锁系统密钥环。近期活动仅在内存中保留最近 20 条时间和事件类型。

## 独立运行版 · 离线试用

需要 Node.js 24 或更新版本及 npm。安装依赖后，演示和测试均可离线运行，无需账号或密钥。

```sh
npm ci --ignore-scripts
npm run demo
npm test
```

演示模拟一条私聊。发送 `/help` 可查看任务名，`/status demo` 返回模拟状态 `completed`，`/run demo` 会提示未开放启动权限。

## 独立运行版 · 接入真实环境

1. 准备独立的企业微信智能机器人，启用长连接并限制可用范围。不要让其他客户端同时使用同一组凭证。
2. 在运行桥接服务的账号下登录 Orca，确认能够运行 Orca 桌面端 CLI。Linux 上请核实可执行文件的实际路径，避免误用同名的屏幕阅读器。
3. 在项目根目录运行以下命令。用任务列表中的 `id` 替换示例中的 `example-automation-id`，将两处 `example-user` 替换为同一个企微用户 ID。列表只在本机查看。

```bash
cp config.example.json config.json
chmod 600 config.json
export ORCA_BIN=/absolute/path/to/orca-ide
"$ORCA_BIN" automations list --json
```

4. 通过服务管理器注入环境变量，或在 Bash 中临时输入。保持当前目录为项目根目录。

```bash
read -r -p 'Bot ID > ' WECOM_BOT_ID
read -rs -p 'Secret > ' WECOM_SECRET
echo
export WECOM_BOT_ID WECOM_SECRET
npm start
```

5. 看到 `WeCom connected` 后，使用允许的私聊账号发送 `/help` 和 `/status demo`。修改配置后重启服务。

## 独立运行版 · 按需授权

每个会话对应 `routes` 数组中的一项。私聊的 `id` 和唯一的 `users` 成员必须相同。群聊同时校验群 ID 和发信人 ID，回复会对全群可见。以下为可追加的群聊示例。

```json
{
  "type": "group",
  "id": "example-group",
  "users": ["example-operator"],
  "jobs": {"build": "example-build-id"},
  "allowRun": false
}
```

- `jobs` 将公开别名映射到本机任务 ID。别名支持英文字母、数字、下划线和连字符。群里可用 `@Bot /status build`。状态仅表示最近一次运行的记录。
- `allowRun: true` 开放 `/run build`。收到提交回执后请用 `/status build` 查看状态。不同消息即使文字相同也可能各启动一次。
- 可选字段 `session` 填写专用 Orca 聊天会话的 `orcaSessionId` 原值，无需前缀。用 `"$ORCA_BIN" agent list --json` 在本机查找类型为 chat 的会话。每条路由须使用不同会话。启用后，普通文本会转交该 Agent。**任务白名单无法限制 Agent 自身的工具权限。** 详见 [安全说明](SECURITY.md)。

## 运行行为

- 单实例运行。每条路由同时处理一轮请求，忙时提示稍后重试。相同消息 ID 在原会话内去重 24 小时，重启后继续有效。
- 等待中定时更新耗时。超过 270 秒后结束短消息流，最终结果续发到原会话。等待 Agent 约 15 分钟后停止轮询，底层任务可能仍在运行。回执不明时先核实状态，避免重复提交。
- 仅处理文本，输入上限 16 KiB。未授权消息静默忽略。只发送与本次请求匹配的最终助手回复，不转发原始工具记录。
- 本版提供企微与 Orca 的通用桥接。第三方插件、外部 Agent 部署、文件上传和业务工作流均由使用者独立配置。仓库不包含 Orca 客户端。

## 开发

插件后台入口为 `src/plugin.mjs`。修改后台或依赖后运行 `npm ci`、`npm run build`、`npm test`、`npm run test:socket` 及 `npm run test:panel`。后两项分别使用本地 WebSocket 测试服务器和 Chromium 模拟宿主，可用 `CHROME_BIN` 指定浏览器。请一并提交生成的 `plugin/worker.mjs` 和 [依赖许可](THIRD_PARTY.txt)。用全新检出目录运行 Orca 的插件校验，避免开发依赖中的符号链接影响检查。

`src/router.mjs` 负责路由与去重，`src/orca.mjs` 封装命令及回执核对，`src/wecom.mjs` 负责消息流，`src/main.mjs` 连接服务。提交变更前运行 `npm test`，样例使用虚构数据。

## 许可

[Apache License 2.0](LICENSE)。通过 npm 安装的依赖各自沿用其许可证。项目与 Orca 和企业微信官方无隶属关系。
