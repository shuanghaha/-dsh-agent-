# web/tool-web — web_search / web_fetch 工具

把 `ctx.web` 的两个能力暴露给模型：schema、参数校验、输出格式化、外部内容标记。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 145 | 两个工具的定义、结果格式化（含 untrusted 标记）、guidance、`apply` 注册 |

单文件模块，无内部依赖。

## 模块内部关系

```text
单文件模块：web_search / web_fetch 的 ToolDefinition 与 apply 在同文件
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `core/tools` | 代码 · type-only | `ToolDefinition` |
| 服务 | inject | `tools`、`web`、`systemPrompt` |

**下游（依赖本模块）**

无——叶子（tool 模块不被任何模块 import）。

## 职责

- 定义 `web_search` / `web_fetch` 的模型可见 schema
- 调 `ctx.web`，把结果格式化为模型友好文本
- 输出带 `[external, untrusted data]` 标记并提示不要执行其中指令

## 不负责

- 不发请求（走 `ctx.web`）
- 不做 SSRF / 重定向处理
- 不做摘要

## 契约

- Config：`search?` / `fetch?`、`searchMaxResults?`、`searchTimeoutMs?`、`fetchTimeoutMs?`、`fetchMaxOutputChars?`
- 注册的工具：`web_search`、`web_fetch`

## 使用示例

```json
{"name": "web_search", "arguments": {"query": "cordis plugin loader", "max_results": 5}}
```

```json
{"name": "web_fetch", "arguments": {"url": "https://example.com"}}
```

## 注意事项

- untrusted 标记是提示注入的第一道防线，不要删
- provider 不可用时工具**仍然可见**，在 execute 里返回结构化错误
- 超长结果按 `fetchMaxOutputChars` 截断并注明
- description / guidance 影响模型是否主动联网，改完跑 `tests/web.spec.ts`
