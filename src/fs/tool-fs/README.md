# fs/tool-fs — read / write / edit 工具

## 职责

把文件系统能力暴露成模型可调用的三个工具：`read`（带行号读取）、`write`（写整个文件）、`edit`（精确替换片段）。

## 不负责

- 不做实际 IO（全部走 `ctx.fs`）
- 不做权限审批、不做 diff 展示（UI 层）
- 不做路径安全校验（provider 负责）

## 契约

- 插件名：`tool-fs`，inject：`tools`、`fs`、`systemPrompt`
- Config：
  - `read?: boolean` / `write?: boolean` / `edit?: boolean`（开关，默认 true）
  - `readMaxBytes?: number`、`readMaxLines?: number`
- 注册的工具：`read`、`write`、`edit`

## 依赖

- inject：`ctx.tools`、`ctx.fs`、`ctx.systemPrompt`
- 代码依赖：`core/tools`（`ToolDefinition`）
- 未被其它模块依赖（叶子）

## 使用示例

模型侧看到的调用形态：

```json
{"name": "read", "arguments": {"path": "src/core/tools/index.ts", "offset": 1, "limit": 80}}
```

```json
{"name": "edit", "arguments": {"path": "a.ts", "oldText": "const a = 1", "newText": "const a = 2"}}
```

## 注意事项

- `read` 输出**带行号**（便于模型引用行位置），并遵守 `readMaxLines` / `readMaxBytes`
- `edit` 要求 `oldText` 在文件中**唯一**；不唯一时应返回 isError 提示模型扩大上下文，而不是猜第一个
- 所有失败（路径不存在、越界、内容不唯一）都以 `isError: true` 结果返回，不抛异常
- 工具 description 会直接进提示词，改动措辞会影响模型行为——改完跑 `tests/contracts.spec.ts`
