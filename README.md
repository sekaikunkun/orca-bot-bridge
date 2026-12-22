# Orca Bot Bridge

通过企业微信私聊或群聊查询 Orca 自动化任务，按需启动任务，或与指定的 Orca 聊天 Agent 对话。社区独立项目，使用企业微信 SDK 长连接和本机 Orca CLI。

```text
企业微信 → 机器人长连接 → 群与用户校验 → 消息去重 → Orca CLI
   ↑                                              │
   └──────────── 等待提示、最终答复或长任务续发 ───────┘
```

## 先试用

需要 Node.js 24 或更新版本及 npm。安装依赖后，演示和测试均可离线运行，无需账号或密钥。

```sh
npm ci --ignore-scripts
npm run demo
npm test
```

演示模拟一条私聊。发送 `/help` 可查看任务名，`/status demo` 返回模拟状态 `completed`，`/run demo` 会提示未开放启动权限。

## 接入真实环境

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

## 按需授权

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

`src/router.mjs` 负责路由与去重，`src/orca.mjs` 封装命令及回执核对，`src/wecom.mjs` 负责消息流，`src/main.mjs` 连接服务。提交变更前运行 `npm test`，样例使用虚构数据。

## 许可

[Apache License 2.0](LICENSE)。通过 npm 安装的依赖各自沿用其许可证。项目与 Orca 和企业微信官方无隶属关系。
