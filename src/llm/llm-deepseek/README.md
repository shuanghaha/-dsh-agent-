# llm/llm-deepseek — DeepSeek 适配器

## 职责

把 DeepSeek 的 Chat Completions（OpenAI 兼容协议，SSE 流式）翻译成 `LlmAdapter`：文本增量 → `text-delta`，工具调用 → `tool-call`，结束原因 → `finish`。

## 不负责

- 不做重试与故障转移
- 不做提示词构造（来自 `system-prompt`）
- 不做 token 统计与费用计算
- 不缓存响应

## 契约

- 插件名：`llm-deepseek`，inject：`llm`
- Config：
  - `apiKeyEnv?: string`，默认 `DEEPSEEK_API_KEY`
  - `baseUrl?: string`，默认 `https://api.deepseek.com`
  - `model?: string`，默认 `deepseek-chat`
  - `maxOutputTokens?: number`
  - `streamIdleTimeoutMs?: number`（流式空闲超时）
- 对外（测试用）：`createAdapter`、`ResolvedConfig` 类型

## 依赖

- inject：`ctx.llm`
- 代码依赖：`llm/llm`（`Message`/`StreamEvent`/`StreamRequest`/`ToolCall`/`FinishReason`/`LlmAdapter` 类型）
- 外部服务：`https://api.deepseek.com`
- 未被其它模块依赖（叶子）

## 使用示例

```yaml
- insert:
    - id: llm-deepseek
      name: 'dsh-mini/llm-deepseek'
      config:
        apiKeyEnv: DEEPSEEK_API_KEY
        model: deepseek-chat
        maxOutputTokens: 8192
```

```bash
export DEEPSEEK_API_KEY=sk-...
dsh-mini "用一句话解释 Cordis"
```

## 注意事项

- **API key 只从环境变量读取**，不写进 config、日志或 session；缺失时请求期报错，不在装载期崩
- SSE 是按块到达的，必须缓冲到完整 `data:` 行再解析——半行 JSON 直接 parse 会炸（`tests/core.spec.ts` 钉了这个行为）
- `finish_reason` 映射：`stop` → `stop`、`tool_calls` → `tool-calls`、`length` → `length`
- 工具调用的 `arguments` 是**字符串**（增量拼接），不要提前 parse；parse 由 `ctx.tools.execute` 统一做
- `baseUrl` 可指向本地假服务器（`tests/llm-web.spec.ts` 就是这么测的），排障时优先用这招
