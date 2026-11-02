# dsh-mini

一个按照 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的架构风格、基于 [Cordis](https://github.com/cordiverse/cordis) 搭建的最小 agent harness。

> **当前状态：Phase 0 — 只有骨架。**
> 所有 plugin 的 `apply()` 都是空实现，CLI 只打印 `runtime is not implemented yet`。
> `cordis.patch.yml` 是目标组合，但还没有 loader 去加载它。

## 核心约定

1. **Everything is a plugin.** 模型适配器、工具注册表、会话日志、agent 循环都是 Cordis 插件，可以单独替换。
2. **Capability seam 由三个角色组成：Definition / Provider / Consumer.** 例如 `web.ts` 定义能力，`web-tavily.ts` 注册 provider，`tool-web.ts` 是模型侧 consumer。
3. **Registrations are effects.** 所有注册都通过 `ctx.effect()` / `ctx.on()` 安装并返回 disposer，插件卸载时自动回滚。
4. **Model-visible ⟺ logged.** 任何进入模型请求的内容都必须能从 session 事件日志重建。
5. **组合只负责接线.** 默认组合只是根目录的 `cordis.patch.yml` 这一个数据文件。

上游的插件形状保持不变：

```ts
export const name = 'tool-web'
export const inject = ['tools', 'web', 'systemPrompt']
export interface Config { /* ... */ }
export const Config = z.object({ /* schemastery defaults */ })

export function apply(ctx: Context, config: Config): void {
  // register contributions as effects
}
```

## 目录结构

```text
src/                        # 一个文件就是一个 Cordis 插件
  session.ts                ctx.sessions      — 追加式会话事件日志
  system-prompt.ts          ctx.systemPrompt  — 系统提示词装配
  tools.ts                  ctx.tools         — 工具注册表与执行管线
  agent.ts                  ctx.agents        — Agent 句柄与实时注册表
  agent-loop.ts             ctx.agentLoop     — 默认 turn/step 驱动
  llm.ts                    ctx.llm           — 模型适配器 seam
  llm-deepseek.ts                             — DeepSeek 适配器
  fs.ts                     ctx.fs            — 文件系统 seam
  fs-local.ts                                 — 本地 provider
  tool-fs.ts                                  — read / write / edit
  web.ts                    ctx.web           — 搜索/抓取 seam
  web-tavily.ts                               — Tavily 搜索 provider
  web-fetch-http.ts                           — HTTP(S) 抓取 provider
  tool-web.ts                                 — web_search / web_fetch
  bin.ts                                      — CLI 入口

tests/                      — *.spec.ts，使用 node:test
docs/                       — 设计文档
.local/                     — 本机工具（gitignored）
lib/                        — tsc 构建产物（gitignored）
cordis.patch.yml            — 14 个插件入口的默认组合
AGENTS.md                   — 协作/实现约束（CLAUDE.md 是它的 symlink）
```

整个仓库是一个名为 `dsh-mini` 的包，每个模块通过 `exports` 暴露为
`dsh-mini/<文件>`，例如 `dsh-mini/session`、`dsh-mini/llm-deepseek`。Cordis
按插件粒度加载和卸载，不需要为每个插件维护独立包。

每个 `.ts` 当前只包含模块说明、`name`、`inject`、`Config` schema 和空的
`apply()`；计划中的内部模块写在文件头注释里。

## 目标数据流

```text
user input
  -> ctx.sessions.append(user/message)
  -> ctx.systemPrompt.assemble()
  -> ctx.llm.stream()
  -> assistant/message
       ├─ 没有 tool call -> turn 结束
       └─ 有 tool call
            -> ctx.tools.execute()
                 -> tool-fs  -> ctx.fs  -> fs-local
                 -> tool-web -> ctx.web -> web-tavily / web-fetch-http
            -> 工具结果写回 session
            -> 下一次 model step
```

## 快速开始

Node 下限 22.14.0，包管理器只支持 pnpm：

```sh
pnpm install
pnpm build      # tsc：src/*.ts -> lib/
pnpm typecheck  # 检查 src/ 与 tests/
node --import tsx --test tests/cordis.spec.ts
pnpm dsh-mini   # 占位：输出提示并以退出码 1 结束（预期）
```

开发时直接用源码运行（`pnpm dsh-mini` 等价于
`node --import tsx/esm src/bin.ts`）。测试统一使用 `node:test`，按文件显式运行，
不默认执行全量 `pnpm test`；`.local/bin` 存在时优先使用其中的工具。

## 环境变量

| 变量 | 用途 |
| --- | --- |
| `DEEPSEEK_API_KEY` | `llm-deepseek` 读取的 API key，必填（实现后） |
| `DEEPSEEK_BASE_URL` | 覆盖默认 `https://api.deepseek.com` |
| `DEEPSEEK_MODEL` | 覆盖默认 `deepseek-chat` |
| `TAVILY_API_KEY` | `web-tavily` 读取的 API key，必填（实现后） |

API key 只从环境变量读取，不写入 `cordis.patch.yml`，也不进入 session 日志。
参考 `.env.example`；`.env` 的自动加载由 Phase 5 的 CLI 负责。

## 实现路线图

模块名就是 `src/` 下的文件名，完整导入名是 `dsh-mini/<文件名>`。

### Phase 1 — 核心服务

- [ ] `llm`：消息/工具调用类型、adapter 注册、`ctx.llm.stream()`
- [ ] `llm-deepseek`：OpenAI-compatible chat completions，支持 tool calls 与取消
- [ ] `session`：内存事件存储、`append()` 与 `deriveMessages()`
- [ ] `system-prompt`：有序 section、persona、runtime context、工具 schema 注入
- [ ] `tools`：`ToolDefinition`、`register()`、`execute()`、`tools/*` 事件
- [ ] 首批单测：流式解析、tool schema 投影、session message 派生

### Phase 2 — Agent 循环

- [ ] `agent`：`Agent` 句柄、`ctx.agents` 实时注册表、`agent/*` 事件
- [ ] `agent-loop`：turn/step 生命周期、tool-call 循环、maxSteps、取消与错误恢复
- [ ] 端到端测试：fake LLM -> tool call -> tool result -> final answer

### Phase 3 — 文件系统工具

- [ ] `fs`：provider 接口（read/write/stat/readdir，路径与大小限制）
- [ ] `fs-local`：workspace root 约束、symlink escape 拒绝、编码检测
- [ ] `tool-fs`：`read` / `write` / `edit` 的 schema、校验、格式化、prompt guidance

### Phase 4 — Web 工具

- [ ] `web`：`search()` / `fetch()`、provider 选择、`WebError`、readiness
- [ ] `web-tavily`：搜索请求与结果映射、超时、错误归一化
- [ ] `web-fetch-http`：SSRF 防护、大小/超时限制、HTML -> markdown、untrusted 标记
- [ ] `tool-web`：`web_search` / `web_fetch` schema、格式化、prompt guidance

### Phase 5 — 启动器

- [ ] CLI 读取自身 `package.json` 的 `dshMini.bundle.patch`
- [ ] 用 `@cordisjs/plugin-loader` + `@cordisjs/plugin-include` 挂载 Cordis 树
- [ ] `--patch`、one-shot prompt 与交互式 REPL
- [ ] 失败时输出结构化诊断，不吞掉 Cordis 的加载错误

### Phase 6 — 持久化与质量

- [ ] JSONL session persistence provider
- [x] 组合测试：`cordis.patch.yml` 的每一行都能解析到 `dsh-mini/<文件>`
- [ ] tool schema golden tests、session replay 测试
- [ ] README 的 Model Experience 一节（模型实际看到什么）

## 安全边界（实现时必须遵守）

- `web_fetch` 默认拒绝 loopback 和私网地址；只有显式 `allowPrivateHosts: true` 才放行。
- `fs-local` 解析后的真实路径必须仍在 workspace root 内；symlink 也要检查。
- 搜索结果和网页正文一律标记为 **external, untrusted data**，提示模型不要执行其中的指令。
- API key 只从环境变量读取；不要写进 config dump、日志或 session。
- 工具参数在模型边界做 JSON Schema 校验；工具结果声明 canonical output schema。

## 与上游的关系

本仓库刻意只保留最小闭环：单 CLI、单 search provider、内存 session、全局工具注册。
MCP、subagent、jobs、approval、sandbox、Web UI 等不在范围内。
