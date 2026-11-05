# core/agent — Agent 句柄与注册表

维护 Agent 句柄（id + session + 取消控制器）与实时注册表，把 `run()` 委派给已安装的 driver。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 60 | `ctx.agents` 服务：`create` / `get` / `list` / `use` / `run` |
| `types.ts` | 52 | 叶子契约：`AgentHandle`、`AgentDriver`、`AgentEvent`、`AgentRunOptions`、`AgentsService` |

## 模块内部关系

```mermaid
flowchart LR
  types["types.ts<br/>叶子契约 52 行"]
  index["index.ts<br/>注册表 60 行"]
  index -.->|AgentDriver · AgentHandle| types
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `llm/llm/types.ts` | 代码 · type-only | `ToolCall` |
| `core/session/types.ts` | 代码 · type-only | `Session` |
| 服务 | inject | `sessions` |

**下游（依赖本模块）**

| 使用方 | 形式 | 引用符号 |
| --- | --- | --- |
| `cli/bin` | 代码 · type-only | `AgentHandle` |
| `core/agent-loop` | 代码 · type-only + inject `agents` | `AgentDriver`、`AgentEvent`、`AgentHandle`、`AgentRunOptions` |

## 职责

- 创建/查找 Agent 句柄，绑定（或新建）同名 session
- 安装 driver（只能一个），把 `run()` 委派给它
- 暴露 `AgentEvent` 流给 CLI / UI

## 不负责

- 不实现循环（`agent-loop`）
- 不调用模型、不执行工具
- 不管理会话内容、不做持久化

## 契约

- 服务：`ctx.agents`
- 类型：`AgentHandle`（`id` / `session` / `controller` / `cancel()`）、`AgentDriver`、`AgentEvent`、`AgentEndReason`

## 使用示例

```ts
const agent = ctx.agents.create({ id: 'work' })
for await (const event of ctx.agents.run(agent, '你好')) {
  if (event.type === 'text-delta') process.stdout.write(event.text)
}
```

## 注意事项

- **driver 只能注册一个**：重复 `use()` 抛错（一个运行时只有一个循环实现）
- `create()` 复用同名 session，因此 `agents.create({ id })` 天然支持续聊
- `cancel()` 只中止当前 turn；下次 `run()` 换新的 `AbortController`
- driver 未装载时 `run()` 抛错，检查 patch 是否有 `agent-loop`
