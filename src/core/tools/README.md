# core/tools — 工具注册表与执行管线

> 工具的实际调用案例（真实输出、错误形态、新增工具模板）见同目录 [tool-usage-examples.md](./tool-usage-examples.md)。

## 职责

模型侧工具的统一注册表与执行管线：注册 `ToolDefinition`、把工具契约投影成模型可见的 schema、在模型边界校验参数、执行并归一化失败。

## 不负责

- 不实现任何具体工具（`fs/tool-fs`、`web/tool-web` 的职责）
- 不决定「该调哪个工具」（模型的选择，`agent-loop` 负责派发）
- 不做权限/审批策略——策略应通过 `tools/*` 事件或前置守卫实现，不要写进工具内部
- 不负责提示词组装（只把 schema 交给 `system-prompt`）

## 契约

- 服务：`ctx.tools`（`ToolsService`）
- 方法：`register` / `get` / `list` / `schemas` / `execute`
- 类型：`ToolDefinition`、`ToolResult`、`ToolContext`、`ToolsService`
- 函数：`validateArguments(schema, value, path?)` —— JSON Schema 子集校验，导出以便测试钉住信任边界

## 依赖

- inject：`ctx.systemPrompt`（工具 guidance 要进提示词）
- 代码依赖：`llm/llm/types.ts`（`ToolSchema`）
- 被依赖：`fs/tool-fs`、`web/tool-web`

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

- 注册返回 disposer，配合 `ctx.effect()` 使用，插件卸载时自动反注册
- 参数校验只覆盖 JSON Schema 的一部分：`type` / `required` / `properties` / `enum` / `items` / `minimum|maximum` / `minLength|maxLength` / `additionalProperties: false`；**正则、跨字段规则需要工具自己校验**
- 执行异常**一律不抛出**：未知工具、非法 JSON、校验失败、`execute` 抛错，全部转成 `isError: true` 的结果写回会话，turn 不中断
- 同名工具重复注册直接抛错（启动期暴露，不是运行时静默覆盖）
- `execute` 收到的 `args` 可能是字符串（模型给的原始 JSON），管线会先 parse 再校验
