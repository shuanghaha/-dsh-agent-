# core/session — 会话事件日志

## 职责

追加式（append-only）会话事件日志：记录每一条模型可见的内容，并能从日志**重建**模型消息历史（`deriveMessages`）。持久化通过可插拔的 `SessionStore` 挂载。

## 不负责

- 不调用模型、不执行工具（只记录事实）
- 不定义事件语义——`type` 是字符串，`data` 是 `unknown`，含义由写入方约定
- 不负责 JSONL 落盘（那是同目录 `jsonl.ts` 的 provider）
- 不做上下文压缩、摘要或裁剪

## 契约

- 服务：`ctx.sessions`（`SessionsService`）
- 方法：`create` / `get` / `list` / `append` / `messages` / `restore` / `use` / `flush`
- 类型：`Session`、`SessionEvent`、`SessionStore`、`UserMessageEvent`、`AssistantMessageEvent`、`ToolResultEvent`
- 常量：`EventTypes`（`user/message`、`assistant/message`、`tool/result`）——**运行时值**，被 `agent-loop` 直接引用
- 函数：`deriveMessages(events)` —— 事件日志 → `Message[]`

## 依赖

- inject：无
- 代码依赖：`llm/llm/types.ts`（`Message`、`ToolCall`）
- 被依赖：`core/agent`、`core/agent-loop`、`core/session/jsonl`

## 使用示例

```ts
ctx.sessions.append(session, EventTypes.userMessage, { text: '你好' })
ctx.sessions.append(session, EventTypes.assistantMessage, { text: 'hi' })

const messages = ctx.sessions.messages(session)   // 交给 ctx.llm.stream()
await ctx.sessions.flush()                        // 退出前等持久化写完
```

## 同目录 provider：JSONL 持久化（`jsonl.ts`）

`session/` 目录里还有第二个文件 `jsonl.ts` —— 它不是一个独立模块目录，而是本模块的可选持久化 provider，通过 `SessionStore` 接口挂到 `ctx.sessions.use()`。

- **插件名**：`session-jsonl`，inject：`sessions`
- **Config**：`dir?: string`，默认 `.local/sessions`
- **实现**：`load()`（启动重放）/ `append()`（逐条落盘）
- **文件布局**：一个会话一个 `<id>.jsonl`，一行一个事件
- **容错**：读取时坏行（半行、空行）跳过，不让单条脏数据拖垮整次恢复
- **默认不挂载**：一次性运行没有持久化收益；需要续聊时用 `dsh-mini --session <id> "…"`（CLI 会自动挂载），或在自定义 patch 里加一行：

```yaml
- insert:
    - id: session-jsonl
      name: 'dsh-mini/session-jsonl'
      config:
        dir: .local/sessions
```

- **只追加不重写**：文件只增不减，不压缩、不留快照

## 注意事项

- `seq` 从 1 递增、`time` 为 Unix 毫秒，二者由 `append` 自动填充，不要手写事件对象
- 持久化写入是**异步且失败不阻塞**：`store.append` 出错只记 `ctx.logger.error`，不中断 turn；需要强一致时在关键点手动 `flush()`
- `restore()` 只在会话不存在时并入，不会覆盖内存中的同名会话
- 事件增量投影（`messages()`）每次全量重放，O(n)；会话很长时注意调用频率
