# core/agent-loop — 默认 turn/step 驱动

把一次用户输入跑完：组装请求 → 流式收模型输出 → 派发工具 → 结果回填 → 直到收敛。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 124 | `runTurn` 生成器（step 循环、工具派发、取消传播）+ `apply` 注册 driver |

单文件模块，无内部依赖。

## 模块内部关系

```text
单文件模块：runTurn（驱动逻辑）与 apply（注册）在同文件
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `core/agent` | 代码 · type-only | `AgentDriver`、`AgentEvent`、`AgentHandle`、`AgentRunOptions` |
| `llm/llm` | 代码 · type-only | `Message`、`StreamRequest`、`ToolCall` |
| `core/session` | 代码 · **运行时值** | `EventTypes` |
| 服务 | inject | `agents`、`llm`、`sessions`、`systemPrompt`、`tools` |

**下游（依赖本模块）**

无——它是叶子（入口级模块），不被任何模块 import。

## 职责

- step 循环：每步组织 system + history + tools 请求
- 流式消费 `text-delta` / `tool-call`
- 逐个执行工具并把结果写回会话
- 收敛判定：无工具调用 / 达到 `maxSteps` / 被取消 / 出错

## 不负责

- 不定义 seam（只消费五个服务）
- 不实现工具与模型适配器
- 不做持久化、不做审批策略、不做上下文压缩

## 契约

- 不提供服务，只安装 driver
- Config：`maxSteps?: number`，默认 `32`
- 产出：`AsyncIterable<AgentEvent>`

## 使用示例

```yaml
- insert:
    - id: agent-loop
      name: 'dsh-mini/agent-loop'
      config:
        maxSteps: 32
```

## 注意事项

- 事件顺序：`turn-start` → (`text-delta` | `tool-call`)… → `tool-result`… → `turn-end`
- `turn-end.reason` 四值：`stop` / `max-steps` / `aborted` / `error`
- `turn-end.contextTokens`：**最近一步**请求的 `promptTokens`，即当前上下文长度。
  它与 `turn-end.usage.promptTokens`（整轮各步累加）不同，TUI 的"上下文"指标取前者
- 工具失败**不中断** turn：以 `isError` 写回，模型下一步自行调整
- 取消沿 `AbortSignal` 传到模型请求与工具执行
- 每个 step 都全量 `sessions.messages()` 投影，长会话时是主要开销
