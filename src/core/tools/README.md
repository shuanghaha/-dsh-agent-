# core/tools — 工具注册表与执行管线

模型侧工具的注册表与执行管线：注册 → 投影 schema → 校验参数 → 执行 → 归一化失败。

> 工具的实际调用案例（真实输出、错误形态、新增工具模板）见同目录 [tool-usage-examples.md](./tool-usage-examples.md)。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 158 | `ctx.tools` 服务：注册表、`validateArguments`、执行管线与错误归一化 |
| `types.ts` | 43 | 叶子契约：`ToolDefinition`、`ToolResult`、`ToolContext`、`ToolsService` |
| `tool-usage-examples.md` | 275 | 5 个工具的真实调用输出与错误形态（文档） |

## 模块内部关系

```mermaid
flowchart LR
  types["types.ts<br/>叶子契约 43 行"]
  index["index.ts<br/>注册表与管线 158 行"]
  examples["tool-usage-examples.md<br/>案例文档"]

  index -.->|ToolDefinition| types
  index -.->|引用真实输出| examples
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `llm/llm/types.ts` | 代码 · type-only | `ToolSchema` |
| 服务 | inject | `systemPrompt` |

**下游（依赖本模块）**

| 使用方 | 形式 | 引用符号 |
| --- | --- | --- |
| `fs/tool-fs` | 代码 · type-only | `ToolDefinition` |
| `web/tool-web` | 代码 · type-only | `ToolDefinition` |
| `core/agent-loop` | inject `tools` | —（调用 `schemas()` / `execute()`） |

## 职责

- 工具注册与反注册（返回 disposer）
- 把工具契约投影成模型可见的 schema
- 在模型边界校验参数（JSON Schema 子集）
- 执行并统一失败为 `isError` 结果

## 不负责

- 不实现具体工具（`tool-fs` / `tool-web`）
- 不决定调哪个工具（模型决定，`agent-loop` 派发）
- 不做权限/审批策略（应用 `tools/*` 事件或前置守卫）
- 不组装提示词（只提供 schema）

## 契约

- 服务：`ctx.tools`
- 方法：`register` / `get` / `list` / `schemas` / `execute`
- 类型：`ToolDefinition`、`ToolResult`、`ToolContext`、`ToolsService`
- 函数：`validateArguments(schema, value, path?)`

## 使用示例

```ts
ctx.tools.register({
  name: 'echo',
  description: 'Echo the input text.',
  parameters: {
    type: 'object',
    properties: { text: { type: 'string' } },
    required: ['text'],
  },
  execute(args) {
    return { content: String(args.text) }
  },
})
```

## 注意事项

- 注册返回 disposer，配合 `ctx.effect()` 让卸载自动反注册
- 校验只覆盖 JSON Schema 的一部分：`type` / `required` / `properties` / `enum` / `items` / `min|max` / `minLength|maxLength` / `additionalProperties: false`；正则与跨字段规则由工具自己校验
- 失败一律 `isError: true` 结果，不抛异常（未知工具、坏 JSON、校验失败、`execute` 抛错）
- 同名工具重复注册直接抛错
- `execute` 收到的 `args` 可能是字符串，管线会先 parse 再校验
