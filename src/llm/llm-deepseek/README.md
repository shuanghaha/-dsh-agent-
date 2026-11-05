# llm/llm-deepseek — DeepSeek 适配器

把 DeepSeek Chat Completions（OpenAI 兼容 SSE）翻译成 `LlmAdapter`：文本增量 → `text-delta`，工具调用 → `tool-call`。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 213 | SSE 解析、tool call 拼接、错误与超时处理、`createAdapter`、`apply` 注册 |

单文件模块，无内部依赖。

## 模块内部关系

```text
单文件模块：createAdapter（协议适配）与 apply（注册到 ctx.llm）在同文件
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `llm/llm` | 代码 · type-only | `FinishReason`、`LlmAdapter`、`Message`、`StreamEvent`、`StreamRequest`、`ToolCall` |
| 服务 | inject | `llm` |
| 外部服务 | HTTPS | `https://api.deepseek.com` |

**下游（依赖本模块）**

无——叶子（provider 不被任何模块 import）。

## 职责

- 把 `StreamRequest` 转成 chat completions 请求体
- 增量解析 SSE：累积文本、拼接工具参数 JSON 片段
- 映射 `finish_reason`：`stop` / `tool_calls`→`tool-calls` / `length`

## 不负责

- 不做重试与故障转移
- 不做提示词构造（`system-prompt` 负责）
- 不做 token 统计与计费

## 契约

- Config：`apiKeyEnv`（默认 `DEEPSEEK_API_KEY`）、`baseUrl`（默认 `https://api.deepseek.com`）、`model`（默认 `deepseek-chat`）、`maxOutputTokens`、`streamIdleTimeoutMs`
- 导出：`createAdapter`、`ResolvedConfig`

## 使用示例

```yaml
- insert:
    - id: llm-deepseek
      name: 'dsh-mini/llm-deepseek'
      config: { apiKeyEnv: DEEPSEEK_API_KEY, model: deepseek-chat, maxOutputTokens: 8192 }
```

## 注意事项

- **API key 只从环境变量读**，不进 config、日志、session
- SSE 按块到达，必须缓冲到完整 `data:` 行再解析（`tests/core.spec.ts` 钉了这个）
- 工具参数是**字符串增量**，不要提前 parse（交给 `ctx.tools.execute`）
- `baseUrl` 可指向本地假服务器，排障首选这招
