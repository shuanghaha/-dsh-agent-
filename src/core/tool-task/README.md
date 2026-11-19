# core/tool-task — 子代理工具（`task`）

给模型一个「派活」的出口：把一件自洽的子任务交给全新上下文的子代理跑完，只要它的最终答案。
子代理**看不到**当前对话，所以调用方必须在指令里写全所需信息。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 83 | `task` 工具定义（参数 schema、depth 守卫、子代理驱动）+ Cordis 装配 |

## 模块内关系

```text
apply(ctx, config)
  └─ ctx.effect(() => ctx.tools.register(createTool(ctx, maxDepth)))
        └─ execute(args, context)
              ├─ depth > maxDepth → 返回 isError（拒绝嵌套）
              ├─ ctx.agents.create()          新 AgentHandle = 新事件日志
              ├─ ctx.agents.run(child, task, { depth, signal })
              │     └─ 事件全部吞掉，不透传给主代理
              └─ ctx.sessions.messages(child.session) 取最后一条 assistant 文本
```

## 对外依赖

| 方向 | 依赖 | 用途 |
| --- | --- | --- |
| 上游（本模块注入） | `core/tools` | 注册 `ToolDefinition` |
| | `core/agent` | `ctx.agents.create` / `run` 驱动子代理 |
| | `core/session` | 读子代理的事件日志，取最终回答 |
| 下游 | 无 | 工具通过 `ctx.tools` 被 agent-loop 调用 |

## 职责

- 定义 `task` 工具的参数与描述（模型据此决定何时派活）
- 用 `depth` 守卫阻止无限递归
- 把子代理的**最终回答**作为工具结果返回；中间过程不污染主对话

## 不负责

- 不做并发调度：一次调用 = 一个子代理顺序跑完（并行是模型自己发起多次 `task`）
- 不做结果摘要：子代理说了什么就返回什么，摘要交给主模型
- 不传事件：子代理的 `text-delta` / `tool-call` 不进主 transcript，也不进 TUI

## 契约

- 工具名 `task`，唯一必填参数 `task: string`（非空）
- `inject = ['tools', 'agents', 'sessions']`，三者缺一不装配
- `maxDepth` 默认 1：主代理 depth 0 → 工具内 depth 1 → 子代理再调本工具 depth 2 → **拒绝**
- 失败一律返回 `{ isError: true }` 而不是抛错：`nested sub-agents are not allowed` / `task must be a non-empty string` / `sub-agent failed: <原因>`
- 子代理没有任何文本输出时返回 `(sub-agent produced no text output)`

## 使用示例

模型侧（自动发生，无需用户操作）：

```json
{ "task": "只做一件事：读取 src/app/reading 下的 index.ts，用一句话说明它导出了什么。" }
```

TUI 里表现为一行工具条，结果量是返回文本的行数：

```text
▌ task 只做一件事：读取 src/app/reading 下的 index.ts…  · 2 行 · 1340 ms  (/expand)
```

## 注意事项

- **子代理没有记忆**：指令必须自洽（"按上面的结论" 这类指代会让子代理跑偏）。
- **成本翻倍**：一次 `task` 是一次完整的模型调用链，适合"独立且可并行"，不适合把小事拆碎。
- **事件不透传**：调试子代理要看它自己的 session，而不是主会话的 transcript。
- `depth` 来自 `ToolContext.depth`，由 agent-loop 在派发工具时写入；绕过 `ctx.tools.execute` 直接调 `createTool` 会失去这层保护。
