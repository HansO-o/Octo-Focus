# 专注间（Octo Focus）

专注间是一个可独立复制、安装、构建和部署的 Cloudflare Pages 项目，包含番茄钟、
任务列表、每日统计和 AI 专注教练。项目没有源码级 Octo 依赖，也不读取 Octo Core
的文件或 `node_modules`。

## 独立边界

- 运行形态：Cloudflare Pages 静态资源 + Pages Functions（Workers runtime）。
- 本机数据：计时、任务、统计和网页聊天记录保存在浏览器 `localStorage`。
- 服务端职责：验证有限大小的聊天请求，注入专注教练 prompt，再转发到模型。
- Octo 依赖：仅依赖 HTTP 层的非流式 Chat Completions App 协议。

跨项目 wire contract 以 [Octo-Protocol](https://github.com/HansO-o/Octo-Protocol) 发布版本为准；本项目不引用任何 Core 源文件。

复制本目录后可直接执行：

前置条件为 Node.js 22 或更高版本。

```bash
npm ci
npm run types
npm run check
npm run dev
```

## 配置

本地开发使用不提交到 Git 的 `.dev.vars`：

```text
OPENAI_API_KEY=模型提供商密钥
OPENAI_MODEL=gpt-5.6-luna
APP_ACCESS_KEY=Octo或其他服务端调用此App时使用的Bearer密钥
```

生产环境中的 `OPENAI_API_KEY` 与 `APP_ACCESS_KEY` 必须设置为 Cloudflare Secret。
`OPENAI_MODEL` 可省略，默认值为 `gpt-5.6-luna`。密钥不会进入前端、响应或日志。

## HTTP 输入与输出

### `POST /api/chat`

网页专用同源接口。输入包含完整 `messages`，并可带只读专注状态：

```json
{
  "messages": [
    { "role": "user", "content": "帮我拆一个 15 分钟步骤" }
  ],
  "context": {
    "mode": "focus",
    "currentTask": "整理产品需求",
    "remainingSeconds": 900,
    "completedSessions": 2,
    "focusedMinutes": 50
  }
}
```

成功输出是标准、非流式 Chat Completions JSON。`context` 只会转成一条不可信的
只读 developer message，不会直接修改计时器或任务。

### `POST /v1/chat/completions`

服务端/Octo 使用的非流式兼容接口。请求必须包含：

```http
Authorization: Bearer <APP_ACCESS_KEY>
Content-Type: application/json
```

- 输入：标准 `messages`（1–500 条）及通用 Chat Completions 采样选项。
- 固定行为：拒绝 `stream: true`；服务端在历史前注入专注教练 system prompt；实际
  模型固定取自 `OPENAI_MODEL`。
- 输出：成功时返回标准 Chat Completions JSON；失败时返回
  `{"error":{"message","type","param","code"}}`。
- 边界：请求最大 512 KiB，单条消息最大 64 KiB，上游响应最大 2 MiB。

## 接入 Octo

本项目是“私有模型 App”：Octo 管理 installation 和 App 聊天历史，本服务保留自己
的领域 prompt 和模型凭证。建议安装参数：

```json
{
  "appid": "Focus",
  "description": "拆分任务、规划专注时段、复盘分心原因并提出可立即执行的下一步。",
  "url": "https://octo-focus.o3o3o.com/v1/chat/completions",
  "apiKey": "与APP_ACCESS_KEY相同的值",
  "requestBody": { "model": "focus-private-model" },
  "prompt": "把自然语言专注任务交给专注教练处理。",
  "contents": [],
  "tools": []
}
```

`requestBody.model` 是 Octo 选择远端 URL 所需的非空标识，真正模型由本服务配置。
Octo 可能额外发送 installation 身份头 `X-Octo-App-Key` 以及 Notify/Tool Call
关联头；当前版本以 `Authorization: Bearer <APP_ACCESS_KEY>` 鉴权，不把这些头
作为授权依据。

## 构建与部署

```bash
npm run check
npm run deploy
```

Cloudflare Pages 项目名为 `octo-focus-app`，输出目录为 `public`，预期自定义域名
为 `octo-focus.o3o3o.com`。域名和 Secrets 由该项目自己的 Cloudflare 配置管理，
不会修改其他 Worker 或 Pages 项目。
