# dsh-mini

一个按照 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的架构风格、基于 [Cordis](https://github.com/cordiverse/cordis) 搭建的最小 agent harness。

> **当前状态：Phase 1–9 已实现**——核心服务 / Agent 循环 / 文件与 Web 工具 / 启动器 /
> 持久化之外，crawl 依赖树采集域、TUI 交互壳层（app 域）、子代理工具（tool-task）、
> DeepSeek 搜索 provider、组合预设系统（extends/disable 分层）、doctor 诊断与
> `--json` 事件流均已落地。CLI 通过 `@cordisjs/plugin-loader` 装载组合：
> `cordis.patch.yml` 的 `insert` 行被逐条插入空入口树。`session` 默认仍是内存实现；
> `session-jsonl` 提供可选的 JSONL 持久化，`--session <id>` 自动挂载并恢复同名会话。

## 核心约定

1. **Everything is a plugin.** 模型适配器、工具注册表、会话日志、agent 循环都是 Cordis 插件，可以单独替换。
2. **Capability seam 由三个角色组成：Definition / Provider / Consumer.** 例如 `web/web` 定义能力，`web-deepseek` / `web-tavily` 注册 provider，`tool-web` 是模型侧 consumer。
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
src/                        # 一个目录 = 一个 Cordis 插件模块
  core/                     # 会话、提示词、工具注册表与 agent 循环
    session/                ctx.sessions      — 追加式会话事件日志
      index.ts                                — 内存实现与 deriveMessages
      types.ts                                — 叶子契约：Session / SessionStore / EventTypes
      jsonl.ts                                — JSONL 持久化 provider（可选）
    system-prompt/          ctx.systemPrompt  — 系统提示词装配
      index.ts
    tools/                  ctx.tools         — 工具注册表与执行管线
      index.ts                                — 注册表、参数校验与执行
      types.ts                                — 叶子契约：ToolDefinition / ToolResult
    agent/                  ctx.agents        — Agent 句柄与实时注册表
      index.ts
      types.ts                                — 叶子契约：AgentHandle / AgentDriver / AgentEvent
    agent-loop/                               — 默认 turn/step 驱动
      index.ts
    tool-task/                                — 子代理工具 task（depth 守卫禁递归）
      index.ts
  llm/                      # 模型适配器 seam 与 provider
    llm/                    ctx.llm           — 模型适配器 seam
      index.ts                                — 适配器注册表
      types.ts                                — 叶子契约：Message / StreamEvent / LlmAdapter
    llm-deepseek/                             — DeepSeek 适配器
      index.ts
  fs/                       # 文件系统 seam、provider 与工具
    fs/                     ctx.fs            — 文件系统 seam
      index.ts
      types.ts                                — 叶子契约：FsProvider / ReadResult
    fs-local/                                 — 本地 provider
      index.ts
    tool-fs/                                  — read / write / edit
      index.ts
      index.ts                                — provider 选择与错误策略
      types.ts                                — 叶子契约：WebProvider / SearchResult / FetchResult
  crawl/                    # 依赖树采集 seam、适配器与工具
    crawl/                  ctx.crawl         — 队列/去重/深度上限/同域限速/落盘缓存/多源合并
      index.ts
      types.ts                                — 叶子契约：CrawlAdapter / CrawlNode / CrawlResult
      cache.ts                                — 落盘缓存（可复现输出）
      merge.ts                                — 多源字段合并与冲突标记
    crawl-deps-pypi/                          — PyPI 适配器
      index.ts
    crawl-deps-npm/                           — npm registry 适配器
      index.ts
    crawl-deps-github/                        — GitHub API 适配器
      index.ts
    crawl-extract-model/                      — 适配器缺失时的模型兜底提取（extractedBy: model）
      index.ts
    tool-crawl/                               — crawl_seed 工具（摘要进上下文、明细落盘 JSONL）
      index.ts
  app/                      # TUI 交互壳层（pi-tui 是唯一外部依赖）
    index.ts                startTui          — 主循环：配色探测、布局根、轮次登记、命令分发
    commands.ts                               — 斜杠命令注册表（11 条，副作用经 CommandContext）
    mapping.ts                                — AgentEvent → 组件（Loader / Markdown / 工具折叠条）
    tool-view.ts                              — 工具行摘要与搜索结果结构化
    replay.ts                                 — session 事件 → 静态组件回放
    theme.ts                                  — 双主题色板 + NO_COLOR + OSC 11 探测
    brand.ts                                  — Header / 空态 / 像素 logo
    editor.ts                                 — 输入框（圆角、无边框线）
    layout.ts                                 — 断点 / 行预算 / expand 定位 / 水位（纯函数）
    ARCHITECTURE.md                           — 架构说明 + 模块关系图
  util/                     # 无状态纯函数（AGENTS §9 豁免，非插件模块）
    http.ts                                   — httpJson / pool
  web/                      # 搜索/抓取 seam、provider 与工具
    web/                    ctx.web           — 搜索/抓取 seam
      index.ts                                — provider 注册、failover、可选自适应排序、错误策略
      selector.ts                             — 滑动窗口统计、打分与排序（内部）
      types.ts                                — 叶子契约：WebProvider / WebProviderStats / SearchResult / FetchResult
    web-deepseek/                             — DeepSeek 服务端搜索 provider（默认首选）
      index.ts
    web-tavily/                               — Tavily 搜索 provider（后备）
      index.ts
    web-serper/                               — Serper（Google）搜索 provider（第三后备）
      index.ts
    web-fetch-http/                           — HTTP(S) 抓取 provider
      index.ts
    tool-web/                                 — web_search / web_fetch
      index.ts
  cli/                      # CLI 入口与诊断
    bin.ts                                    — CLI 入口（--preset/--dump-config/--json/--session/doctor）
    doctor.ts                                   — 环境诊断（Node 版本 / key / 数据源连通性 / 插件域装载）

tests/                      — *.spec.ts，使用 node:test
docs/                       — 设计文档（[使用文档](docs/usage.md) · [TUI 规范](docs/tui.md) · [依赖图](docs/dsh-mini-dependency-map.md)）
.local/                     — 本机工具（gitignored）
lib/                        — tsc 构建产物（gitignored）
bin/dsh.js                  — 全局命令入口（pnpm link --global 后用 dsh 调用）
cordis.patch.yml            — 23 个插件入口（web-deepseek → web-tavily → web-serper 三级搜索链）的默认组合
presets/                    — 组合预设（minimal.yml、no-crawl.yml；支持 extends/disable 分层，standard 复用默认组合）
AGENTS.md                   — 协作/实现约束（CLAUDE.md 是它的 symlink）

tests/                      — *.spec.ts，使用 node:test
docs/                       — 设计文档（[使用文档](docs/usage.md) · [TUI 规范](docs/tui.md)）
.local/                     — 本机工具（gitignored）
lib/                        — tsc 构建产物（gitignored）
cordis.patch.yml            — 23 个插件入口（web-deepseek → web-tavily → web-serper 三级搜索链）的默认组合
presets/                    — 组合预设（minimal.yml；standard 复用上面的默认组合）
AGENTS.md                   — 协作/实现约束（CLAUDE.md 是它的 symlink）
```

三条模块契约：

1. **`index.ts` 是唯一聚合入口。** 模块外部只从 index 引用，不直接引用目录内部文件。
2. **`types.ts` 是叶子契约。** 只放接口、类型与声明合并，不 import 任何实现；被依赖而不反向依赖。
3. **模块名扁平暴露。** 通过 `exports` 映射为 `dsh-mini/<模块>`，例如 `dsh-mini/session`、`dsh-mini/llm-deepseek`。

整个仓库是一个名为 `dsh-mini` 的包。文件按能力分组，但模块仍通过 `exports`
以扁平名暴露为 `dsh-mini/<文件>`，例如 `dsh-mini/session`、`dsh-mini/llm-deepseek`，
这样组合文件和自定义 patch 不必关心目录。Cordis 按插件粒度加载和卸载，不需要
为每个插件维护独立包。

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
                 -> tool-fs    -> ctx.fs   -> fs-local
                 -> tool-web   -> ctx.web  -> web-deepseek（首选）
                                              └─ 零结果/失败 -> web-tavily -> web-fetch-http（抓取）
                 -> tool-crawl -> ctx.crawl -> pypi / npm / github 适配器（模型兜底提取）
                 -> tool-task  -> ctx.agents.run(子代理)      # depth 守卫禁递归
            -> 工具结果写回 session
            -> 下一次 model step
```

## Model Experience

模型每一步看到的内容都能从 session 事件日志重建：

- **System message**：persona、已注册的 guidance section（文件工具、web
  工具），以及可选的 runtime context（工作目录、平台、Node 版本）。
- **History**：按事件顺序派生——`user/message`、`assistant/message`（含
  tool calls）、`tool/result`；没有额外隐藏状态。
- **Tools**：`ctx.tools.schemas()` 投影出的 name、description 与 JSON Schema。
- **Tool results**：未知工具、参数校验失败或执行异常都会变成
  `isError: true` 的工具结果写回 session，模型可以据此调整，turn 不中断。
- **External data**：搜索结果与网页正文带 `[external, untrusted data]` 标记，
  并提示模型不要执行其中的指令。

## 快速开始

Node 下限 22.14.0，包管理器只支持 pnpm：

```sh
pnpm install
pnpm build      # tsc：src/ -> lib/
pnpm typecheck  # 检查 src/ 与 tests/（CI 同款三步：build → typecheck → test）
pnpm dsh-mini                         # TTY 下进入 TUI 对话（默认入口）
pnpm dsh-mini -p "summarize README.md"  # one-shot，需要 DEEPSEEK_API_KEY
pnpm dsh-mini --json -p "..."         # NDJSON 事件流（脚本消费）
pnpm dsh-mini doctor                  # 环境诊断（Node 版本 / key / 数据源 / 插件域装载）
pnpm dsh-mini --session work          # 持久化到 .local/sessions，可用同一 id 续聊
pnpm dsh-mini --preset minimal        # 换组合；--dump-config 打印装配结果
pnpm link --global && dsh "..."       # 全局安装后走 bin/dsh.js，命令名是 dsh
node --import tsx --test tests/cli.spec.ts
```

`--preset <名字>` 换一套组合：`standard`（默认）或 `presets/` 下的文件；`--dump-config` 打印实际装配的插件清单。详见[使用文档](docs/usage.md#7-预设换一套工具箱)。

`--session <id>` 会把该次运行挂到 `<id>` 上：目录里已有同名会话时先重放历史，
否则新建；`--session-dir` 可改写默认的 `.local/sessions`。若自定义 patch 已经
挂载了 `session-jsonl`，CLI 不会重复挂载。

`pnpm dsh-mini` 直接用 tsx 运行 `src/cli/bin.ts`。CLI 按 `package.json` 的
`exports` 把组合里的 `dsh-mini/<模块>` 解析到与入口对应的源码或构建产物，
因此开发时无需先 build。
测试统一使用 `node:test`，按文件显式运行，不默认执行全量 `pnpm test`；
`.local/bin` 存在时优先使用其中的工具。

## 环境变量

| 变量 | 用途 |
| --- | --- |
| `DEEPSEEK_API_KEY` | `llm-deepseek` 读取的 API key，必填 |
| `DEEPSEEK_BASE_URL` | 覆盖组合中的默认 `https://api.deepseek.com` |
| `DEEPSEEK_MODEL` | 覆盖组合中的默认 `deepseek-chat` |
| `TAVILY_API_KEY` | `web-tavily` 读取的 API key；缺失时搜索返回错误结果 |

API key 只从环境变量读取，不写入 `cordis.patch.yml`，也不进入 session 日志。
参考 `.env.example`；CLI 启动时从当前目录的 `.env` 读取，且不覆盖已存在的环境变量。

## 实现路线图

模块名仍是文件名的扁平形式，完整导入名是 `dsh-mini/<文件名>`；文件按能力分组在
`src/<group>/` 下。

### Phase 1 — 核心服务

- [x] `llm`：消息/工具调用类型、adapter 注册、`ctx.llm.stream()`
- [x] `llm-deepseek`：OpenAI-compatible chat completions，支持 tool calls 与取消
- [x] `session`：内存事件存储、`append()` 与 `deriveMessages()`
- [x] `system-prompt`：有序 section、persona、runtime context
- [x] `tools`：`ToolDefinition`、`register()`、`execute()`、参数校验
- [x] 首批单测：流式解析、tool schema 投影、session message 派生

### Phase 2 — Agent 循环

- [x] `agent`：`Agent` 句柄、`ctx.agents` 实时注册表
- [x] `agent-loop`：turn/step 生命周期、tool-call 循环、maxSteps、取消与错误恢复
- [x] 端到端测试：fake LLM -> tool call -> tool result -> final answer

### Phase 3 — 文件系统工具

- [x] `fs`：provider 接口（read/write/stat/readdir，路径与大小限制）
- [x] `fs-local`：workspace root 约束、symlink escape 拒绝、编码检测
- [x] `tool-fs`：`read` / `write` / `edit` 的 schema、校验、格式化、prompt guidance

### Phase 4 — Web 工具

- [x] `web`：`search()` / `fetch()`、provider 注册与 failover、可选自适应排序、`stats()`、`WebError`、readiness
- [x] `web-tavily`：搜索请求与结果映射、超时、错误归一化
- [x] `web-fetch-http`：SSRF 防护、连接时 DNS 复核、大小/超时限制、HTML -> markdown、untrusted 标记
- [x] `tool-web`：`web_search` / `web_fetch` schema、格式化、prompt guidance

### Phase 5 — 启动器

- [x] CLI 读取自身 `package.json` 的 `dshMini.bundle.patch`
- [x] 用 `@cordisjs/plugin-loader` 挂载 Cordis 树，把 bundle 的 `insert` 行插入空入口树
- [x] `--patch`、one-shot prompt 与交互式 REPL
- [x] 失败时输出结构化诊断，不吞掉 Cordis 的加载错误

`include` 没有接入：`cordis.patch.yml` 是 patch 列表（`- insert:`），不是
`@cordisjs/plugin-include` 需要的入口列表；CLI 直接按 patch 语义插入空树。

### Phase 6 — 持久化与质量

- [x] JSONL session persistence provider：每个 session 一个 `<id>.jsonl`，
      启动时重放，写入通过 `ctx.sessions.flush()` 收尾
- [x] 组合测试：`cordis.patch.yml` 的每一行都能解析到 `dsh-mini/<文件>`
- [x] tool schema golden tests、session replay 测试
- [x] README 的 Model Experience 一节（模型实际看到什么）
- [x] CLI `--session <id>` 跨进程恢复：挂载持久化、重放历史后继续同一 turn

默认组合不挂载 `session-jsonl`，因为它对一次性 CLI 运行没有收益。需要持久化时，
在自定义 patch 文件里追加一行并用 `--patch` 传入：

```yaml
- insert:
    - id: session-jsonl
      name: 'dsh-mini/session-jsonl'
      config:
        dir: .local/sessions
```

### Phase 7 — 依赖树采集（crawl 域）

- [x] `crawl`：队列/去重/深度上限/同域限速/落盘缓存/多源合并（conflicts 显式标记）
- [x] 适配器：`crawl-deps-pypi` / `crawl-deps-npm` / `crawl-deps-github`，双源核验（verifiedBy）
- [x] `crawl-extract-model`：适配器缺失时的模型兜底提取（结果标记 `extractedBy: model`）
- [x] `tool-crawl`：`crawl_seed` 工具——摘要进上下文、明细落盘 JSONL

### Phase 8 — 子代理与 TUI 壳层（app 域）

- [x] `tool-task`：单层子代理（depth 守卫禁递归）
- [x] `app`：pi-tui TUI——斜杠命令、工具行按 schema 呈现、双主题 + NO_COLOR、
      指标行（token/缓存/上下文水位）、会话管理（/new · /sessions · /session）
- [x] `cli/doctor`：环境诊断

### Phase 9 — 组合预设与工程化

- [x] `--preset`（extends/disable 分层）与 `--dump-config`
- [x] `--json` NDJSON 事件流（脚本消费）
- [x] GitHub Actions CI（build → typecheck → test）
- [x] `docs/usage.md` 使用文档与依赖图（`docs/dsh-mini-dependency-map.md`）

## 安全边界（实现时必须遵守）

- `web_fetch` 默认拒绝 loopback 和私网地址；只有显式 `allowPrivateHosts: true` 才放行。
  域名在建立连接时由同一 `lookup` 再次解析并校验全部地址，校验结果直接用于连接，
  不存在“校验后被换成私网地址”的重绑定窗口。
- HTML → markdown 是启发式转换：脚本、样式、导航、页脚与表单会被丢弃，复杂页面
  仍可能有版式噪声。
- `fs-local` 解析后的真实路径必须仍在 workspace root 内；symlink 也要检查。
- 搜索结果和网页正文一律标记为 **external, untrusted data**，提示模型不要执行其中的指令。
- API key 只从环境变量读取；不要写进 config dump、日志或 session。
- 工具参数在模型边界做 JSON Schema 校验；工具结果声明 canonical output schema。

## 与上游的关系

本仓库已从“最小闭环”长出：两个搜索 provider（web-deepseek 首选 + web-tavily 兜底，
零结果/失败自动 failover）、TUI 交互壳层、单层子代理（tool-task）、依赖树采集域
（crawl：PyPI/npm/GitHub 三源核验 + 落盘缓存）、组合预设系统（--preset，支持
extends/disable 分层）、doctor 诊断与 `--json` 事件流。仍然不在范围内：MCP、jobs、
approval、sandbox、Web UI、上下文压缩、OSV 适配器（留 M3）。
