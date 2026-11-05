# core/agent — Agent 句柄与注册表

## 职责

维护 Agent 句柄（id + 绑定的 session + 取消控制器）与实时注册表，并把 `run()` 委派给已安装的 driver。

## 不负责

- **不实现循环**——turn/step 的执行逻辑在 `core/agent-loop`
- 不调用模型、不执行工具
- 不管理会话内容（只持有 `Session` 引用）
- 不做会话持久化

## 契约

- 服务：`ctx.agents`（`AgentsService`）
- 方法：`create` / `get` / `list` / `use` / `run`
- 类型：`AgentHandle`（`id`、`session`、`controller`、`cancel()`）、`AgentDriver`、`AgentEvent`、`AgentRunOptions`、`AgentEndReason`
- 事件：`AgentEvent` 的 5 种（`turn-start`、`text-delta`、`tool-call`、`tool-result`、`turn-end`）

## 依赖

- inject：`ctx.sessions`
- 代码依赖：`agent/types.ts`（内部）、`llm/llm/types.ts`、`core/session/types.ts`
- 被依赖：`cli/bin`（`AgentHandle` 类型）、`core/agent-loop`

## 使用示例

```ts
const agent = ctx.agents.create({ id: 'work' })
for await (const event of ctx.agents.run(agent, '你好')) {
  if (event.type === 'text-delta') process.stdout.write(event.text)
}
```

## 注意事项

- **driver 只能注册一个**：重复 `use()` 抛错；这是刻意设计——一个运行时只有一个循环实现
- `create()` 时若同名 session 已存在则复用，否则新建；因此 `agents.create({ id })` 天然支持续聊
- `cancel()` 中止**当前** turn；下一次 `run()` 会换新的 `AbortController`
- `run()` 要求 driver 已装载，否则抛「no agent driver registered」——检查 `cordis.patch.yml` 里是否有 `agent-loop`
