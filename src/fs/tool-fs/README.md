# fs/tool-fs — read / write / edit 工具

把文件能力暴露成模型可调用的三个工具：`read`（带行号）、`write`（整文件覆盖）、`edit`（精确替换）。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 162 | 三个工具的 schema、参数二次校验、输出格式化、prompt guidance、`apply` 注册 |

单文件模块，无内部依赖。

## 模块内部关系

```text
单文件模块：三个 ToolDefinition 与 apply 在同文件（共享格式化函数）
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `core/tools` | 代码 · type-only | `ToolDefinition` |
| 服务 | inject | `tools`、`fs`、`systemPrompt` |

**下游（依赖本模块）**

无——叶子（tool 模块不被任何模块 import）。

## 职责

- 定义 `read` / `write` / `edit` 的模型可见 schema
- 调 `ctx.fs` 执行，把结果格式化成模型友好文本（带行号、字节数、截断提示）
- 注册使用指引到 `systemPrompt`

## 不负责

- 不做实际 IO（走 `ctx.fs`）
- 不做权限审批、不做 diff 展示
- 不做路径安全校验（provider 负责）

## 契约

- Config：`read?` / `write?` / `edit?`（开关）、`readMaxBytes?`、`readMaxLines?`
- 注册的工具：`read`、`write`、`edit`

## 使用示例

```json
{"name": "read", "arguments": {"path": "src/core/tools/index.ts", "offset": 1, "limit": 80}}
```

```json
{"name": "edit", "arguments": {"path": "a.ts", "oldText": "const a = 1", "newText": "const a = 2"}}
```

## 注意事项

- `read` 输出带行号，末尾给 `(showing lines X-Y of Z)`
- `edit` 要求 `oldText` 在文件中**唯一**；不唯一应返回 isError，提示扩大上下文
- 所有失败都以 `isError` 结果返回，不抛异常
- description 与 guidance 直接进提示词，改措辞会影响模型行为，改完跑 `tests/contracts.spec.ts`
