# core/agent-loop — 默认 turn/step 驱动

## 职责

把一次用户输入跑完：组装请求 → 流式接收模型输出 → 派发工具 → 结果回填 → 直到模型不再调用工具（或达到步数上限 / 被取消）。

## 不负责

- 不定义 seam（只消费 `agents` / `llm` / `sessions` / `systemPrompt` / `tools`）
- 不实现工具、不实现模型适配器
- 不做持久化（`session` 负责）、不做审批策略
- 不做上下文压缩

## 契约

- 插件名：`agent-loop`，不提供 ctx 服务，只安装 driver
- Config：`maxSteps?: number`，默认 `32`
- 产出：`AsyncIterable<AgentEvent>`（由 `agent-loop` 自己 `yield`）

## 依赖

- inject：`agents`、`llm`、`sessions`、`systemPrompt`、`tools`（五个，全项目最长）
- 代码依赖：`core/agent`（`AgentDriver` 等类型）、`llm/llm`（`Message`/`StreamRequest`/`ToolCall`）、`core/session`（`EventTypes`，**运行时值**）
- 未被其它模块依赖

## 使用示例

```yaml
- insert:
    - id: agent-loop
      name: 'dsh-mini/agent-loop'
      config:
        maxSteps: 32
```

## 注意事项

- 事件顺序固定：`turn-start` → (`text-delta` | `tool-call`)… → `tool-result`… → `turn-end`
- **没有 `finish` 事件**：`turn-end.reason` 取 `stop` / `max-steps` / `aborted` / `error` 四值之一
- 工具结果以 `tool/result` 事件写回会话，`toolCallId` 必须与 `assistant/message.toolCalls[].id` 对应
- 工具执行失败**不会中断 turn**：错误以 `isError: true` 写回，模型下一 step 能看到并自行调整
- 取消（`agent.cancel()`）会沿 `AbortSignal` 传到模型请求与工具执行；正在进行的 step 以 `aborted` 收尾
- 每个 step 都重新 `sessions.messages()` 全量投影历史——会话很长时这是主要开销
