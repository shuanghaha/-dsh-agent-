# llm/llm — 模型适配器 seam

## 职责

定义模型交互的公共语汇（消息、工具调用、流事件）与适配器注册表：任何 provider 注册成 `LlmAdapter` 后，上层只通过 `ctx.llm.stream()` 消费；注册顺序决定默认适配器。

## 不负责

- 不实现任何 HTTP/SSE（provider 的职责）
- 不做重试、退避、超时管理（调用方或 provider 决定）
- 不管工具执行、会话记录
- 不做 token 计数与截断

## 契约

- 服务：`ctx.llm`（`LlmService`）
- 方法：`register(adapter)` / `adapters()` / `stream(request, options?)`
- 类型：`Message`（system/user/assistant/tool 四态）、`ToolCall`、`ToolSchema`、`StreamEvent`（text-delta / tool-call / finish）、`StreamRequest`、`FinishReason`、`LlmAdapter`
- 注意 `AssistantMessage.toolCalls` 与 `ToolMessage.toolCallId` 的配对语义

## 依赖

- inject：无
- 代码依赖：无
- 被依赖：`core/agent-loop`、`llm/llm-deepseek`、`core/session` / `tools` / `agent`（仅类型）

## 使用示例

```ts
const adapter: LlmAdapter = {
  name: 'fake',
  async *stream(request) {
    yield { type: 'text-delta', text: 'hello' }
    yield { type: 'finish', reason: 'stop' }
  },
}
ctx.llm.register(adapter)   // 返回 disposer

for await (const event of ctx.llm.stream({ messages })) { /* ... */ }
```

## 注意事项

- 没有注册适配器时调用 `stream()` 抛错，错误信息会列出可用适配器名——这是最容易排查的启动问题
- `request.signal` 必须一路传到 provider；取消语义由适配器落实
- 同一 `name` 重复注册抛错；要热替换先 dispose 再注册
- `finish` 事件是可选的语义提示，驱动不要依赖它判断结束——判断依据是「本轮有没有 tool call」
