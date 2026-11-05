# core/session — 会话事件日志

追加式（append-only）会话事件日志：记录每条模型可见内容，并能从日志**重建**模型消息历史。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 112 | `ctx.sessions` 服务本体：内存事件存储、`deriveMessages` 投影、持久化任务调度与 `flush` |
| `types.ts` | 74 | 叶子契约：`Session`、`SessionEvent`、`SessionStore`、`SessionsService`、`EventTypes` |
| `jsonl.ts` | 99 | 可选持久化 provider：一会话一 `.jsonl`，启动重放、坏行跳过 |

## 模块内部关系

```mermaid
flowchart LR
  types["types.ts<br/>叶子契约 74 行"]
  index["index.ts<br/>服务与投影 112 行"]
  jsonl["jsonl.ts<br/>JSONL provider 99 行"]

  index -.->|Session · SessionEvent · SessionStore · EventTypes| types
  jsonl -.->|Session · SessionEvent · SessionStore| index
```

约定：`types.ts` 不 import 任何实现；`jsonl.ts` 通过 `index.ts` 拿契约而不直接引 `types.ts`——模块对外只有一个入口。

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `llm/llm/types.ts` | 代码 · type-only | `Message`、`ToolCall` |
| 服务 | inject | 无 |

**下游（依赖本模块）**

| 使用方 | 形式 | 引用符号 |
| --- | --- | --- |
| `core/agent` | inject `sessions` | — |
| `core/agent-loop` | 代码 · 运行时值 | `EventTypes` |
| `core/session/jsonl` | inject `sessions` + 类型 | `Session`、`SessionEvent`、`SessionStore` |

## 职责

记录模型可见的每一条事实，并保证「模型看到的历史」可以从日志重建：

- `append(session, type, data)` 追加事件（自动补 `seq`、`time`）
- `messages(session)` → `deriveMessages(events)` 投影成 `Message[]`
- `use(store)` 挂持久化后端，`flush()` 等写入落盘

## 不负责

- 不调用模型、不执行工具
- 不定义事件语义（`type` 是字符串、`data` 是 `unknown`）
- 不做上下文压缩、摘要、裁剪
- 不负责落盘细节（`jsonl.ts` 负责）

## 契约

- 服务：`ctx.sessions`
- 方法：`create` / `get` / `list` / `append` / `messages` / `restore` / `use` / `flush`
- 常量：`EventTypes`（`user/message`、`assistant/message`、`tool/result`）
- 函数：`deriveMessages(events)`

## 使用示例

```ts
ctx.sessions.append(session, EventTypes.userMessage, { text: '你好' })
const messages = ctx.sessions.messages(session)   // 交给 ctx.llm.stream()
await ctx.sessions.flush()                        // 退出前等持久化
```

## 注意事项

- `seq` 从 1 递增、`time` 为毫秒时间戳，`append` 自动填，不要手写事件对象
- 持久化失败**不阻塞**：只记 `ctx.logger.error`；需要强一致时在关键点手动 `flush()`
- `restore()` 只在会话不存在时并入，不覆盖内存中的同名会话
- `messages()` 每次全量重放，会话很长时是主要开销
