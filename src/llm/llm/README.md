# llm/llm — 模型适配器 seam

定义模型交互的公共语汇（消息、工具调用、流事件）与适配器注册表：provider 注册成 `LlmAdapter` 后，上层只通过 `ctx.llm.stream()` 消费；注册顺序决定默认适配器。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 51 | `ctx.llm` 服务：适配器注册表与 `stream()` 选择 |
| `types.ts` | 81 | 叶子契约：`Message`、`ToolCall`、`StreamEvent`、`StreamRequest`、`LlmAdapter`、`LlmService` |

## 模块内部关系

```mermaid
flowchart LR
  types["types.ts<br/>叶子契约 81 行"]
  index["index.ts<br/>注册表 51 行"]
  index -.->|LlmAdapter| types
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| 服务 / 代码 | inject 无 · 代码无 | — |

**下游（依赖本模块）**

| 使用方 | 形式 | 引用符号 |
| --- | --- | --- |
| `llm/llm-deepseek` | 代码 · type-only + inject `llm` | `FinishReason`、`LlmAdapter`、`Message`、`StreamEvent`、`StreamRequest`、`ToolCall` |
| `core/agent-loop` | 代码 · type-only + inject `llm` | `Message`、`StreamRequest`、`ToolCall` |
| `core/session` / `core/tools` / `core/agent` | 代码 · type-only | `Message`、`ToolSchema`、`ToolCall` |

## 职责

- 维护适配器注册表与选择规则
- 把 `StreamRequest` 转发给适配器，返回统一的 `StreamEvent` 流

## 不负责

- 不实现 HTTP/SSE（provider 负责）
- 不做重试、退避、超时
- 不做 token 计数、截断、缓存

## 契约

- 服务：`ctx.llm`（`register` / `adapters` / `stream`）
- 类型：`Message`（system/user/assistant/tool 四态）、`ToolCall`、`ToolSchema`、`StreamEvent`、`StreamRequest`、`FinishReason`、`LlmAdapter`

## 使用示例

```ts
const adapter: LlmAdapter = {
  name: 'fake',
  async *stream() {
    yield { type: 'text-delta', text: 'hello' }
    yield { type: 'finish', reason: 'stop' }
  },
}
ctx.llm.register(adapter)   // 返回 disposer
for await (const event of ctx.llm.stream({ messages })) { /* ... */ }
```

## 注意事项

- 无适配器时 `stream()` 抛错并列出可用适配器名
- `request.signal` 必须传到 provider，取消语义由适配器落实
- 同名重复注册抛错；热替换要先 dispose
- `finish` 只是语义提示，判断轮次结束要看「有没有 tool call」
