# dsh-mini 模块依赖图与对外接口

> 最后更新：2026-11-05　对应提交：`4dfbd14`
> 本文描述 **15 个插件模块 + 1 个 CLI 入口**的代码依赖、服务依赖与对外暴露面。
> 模块采用「一目录一模块 + `types.ts` 叶子契约」的组织方式。

## 0. 一句话结论

依赖方向是**单向**的：`seam(types) ← seam(index) ← provider ← tool`，consumer 只依赖 seam 的契约。
代码级 import **几乎全是 type-only**（虚线），运行时的真实耦合走 Cordis 服务（`inject`）——这正是插件架构与「按层 import」的传统分层代码的根本区别。

---

## 1. 代码依赖图（import 关系）

实线 = 运行时 import（引用了值，如常量、类）；虚线 = type-only import（只引类型，编译后消失）。

```mermaid
flowchart LR
  subgraph cli["cli"]
    bin["bin.ts"]
  end
  subgraph core["core 域"]
    session["session<br/>ctx.sessions"]
    systemPrompt["system-prompt<br/>ctx.systemPrompt"]
    tools["tools<br/>ctx.tools"]
    agent["agent<br/>ctx.agents"]
    agentLoop["agent-loop"]
  end
  subgraph llm["llm 域"]
    llmSeam["llm<br/>ctx.llm"]
    llmDeepseek["llm-deepseek"]
  end
  subgraph fs["fs 域"]
    fsSeam["fs<br/>ctx.fs"]
    fsLocal["fs-local"]
    toolFs["tool-fs"]
  end
  subgraph web["web 域"]
    webSeam["web<br/>ctx.web"]
    webTavily["web-tavily"]
    webFetch["web-fetch-http"]
    toolWeb["tool-web"]
  end

  bin -.-> agent
  agentLoop -.-> agent
  agentLoop -.-> llmSeam
  agentLoop --> session
  agent -.-> session
  agent -.-> llmSeam
  session -.-> llmSeam
  llmDeepseek -.-> llmSeam
  fsLocal -.-> fsSeam
  toolFs -.-> tools
  webTavily --> webSeam
  webFetch --> webSeam
  toolWeb -.-> tools
```

**仅有的 3 条运行时 import（实线）**：

| 来源 | 目标 | 引用的值 | 为什么不能用类型 |
|---|---|---|---|
| `core/agent-loop` | `core/session` | `EventTypes` 常量 | 写事件日志要用字符串常量 |
| `web/web-tavily` | `web/web` | `WebError` 类 | provider 要把失败包成统一错误类型 |
| `web/web-fetch-http` | `web/web` | `WebError` 类 | 同上 |

其余 13 条全部是 type-only，编译后不留任何运行时引用——模块之间没有实例耦合。

---

## 2. 服务依赖图（plugin `inject`）

这才是运行时的真实依赖：`inject` 中的服务不存在，插件就不激活。

```mermaid
flowchart BT
  systemPrompt["systemPrompt"]
  sessions["sessions"]
  llm["llm"]
  tools["tools"]
  agents["agents"]
  fs["fs"]
  web["web"]

  tools --> systemPrompt
  agent["agent"] --> sessions
  agentLoop["agent-loop"] --> agents
  agentLoop --> llm
  agentLoop --> sessions
  agentLoop --> systemPrompt
  agentLoop --> tools
  sessionJsonl["session-jsonl"] --> sessions
  llmDeepseek["llm-deepseek"] --> llm
  fsLocal["fs-local"] --> fs
  toolFs["tool-fs"] --> tools
  toolFs --> fs
  toolFs --> systemPrompt
  webTavily["web-tavily"] --> web
  webFetch["web-fetch-http"] --> web
  toolWeb["tool-web"] --> tools
  toolWeb --> web
  toolWeb --> systemPrompt
```

### 服务注入一览表

| 模块 | inject（启动前置服务） | 提供的服务 |
| --- | --- | --- |
| `session` | — | `ctx.sessions` |
| `session-jsonl` | `sessions` | —（挂 store） |
| `system-prompt` | — | `ctx.systemPrompt` |
| `tools` | `systemPrompt` | `ctx.tools` |
| `agent` | `sessions` | `ctx.agents` |
| `agent-loop` | `agents` `llm` `sessions` `systemPrompt` `tools` | —（装 driver） |
| `llm` | — | `ctx.llm` |
| `llm-deepseek` | `llm` | —（装 adapter） |
| `fs` | — | `ctx.fs` |
| `fs-local` | `fs` | —（装 provider） |
| `tool-fs` | `tools` `fs` `systemPrompt` | —（注册工具） |
| `web` | — | `ctx.web` |
| `web-tavily` | `web` | —（装 search provider） |
| `web-fetch-http` | `web` | —（装 fetch provider） |
| `tool-web` | `tools` `web` `systemPrompt` | —（注册工具） |

**两个空 inject 的模块**是纯服务定义（`session` / `system-prompt` / `llm` / `fs` / `web`）——它们不依赖任何东西，因此可以最先装载，也正是 patch 里排在前面的原因。

---

## 3. 契约层（`types.ts` 叶子依赖）

```mermaid
flowchart BT
  llmTypes["llm/llm/types.ts"]
  sessionTypes["core/session/types.ts"]
  toolsTypes["core/tools/types.ts"]
  agentTypes["core/agent/types.ts"]
  fsTypes["fs/fs/types.ts<br/>（零依赖）"]
  webTypes["web/web/types.ts<br/>（零依赖）"]

  sessionTypes -.->|Message, ToolCall| llmTypes
  toolsTypes -.->|ToolSchema| llmTypes
  agentTypes -.->|ToolCall| llmTypes
  agentTypes -.->|Session| sessionTypes
```

| 契约文件 | 依赖 | 被谁依赖 |
| --- | --- | --- |
| `llm/llm/types.ts` | 无 | session、tools、agent 的 types |
| `fs/fs/types.ts` | 无 | — |
| `web/web/types.ts` | 无 | — |
| `core/session/types.ts` | llm types | agent types |
| `core/tools/types.ts` | llm types | — |
| `core/agent/types.ts` | llm types、session types | — |

**硬规则：`types.ts` 永远不 import `index.ts`。** 六条依赖全部指向其它 `types.ts`，所以类型图是 DAG，编译期不可能出现循环引用。

---

## 4. 逐模块明细

| 模块 | 路径 | 职责 | ctx key | 代码依赖 |
| --- | --- | --- | --- | --- |
| `cli/bin` | `src/cli/bin.ts` | CLI 入口：读 patch、装 loader、REPL/one-shot/stdin | — | agent（type） |
| `session` | `src/core/session/index.ts`<br/>`types.ts`<br/>`jsonl.ts` | 追加式会话事件日志；JSONL 持久化 provider 同目录 | `ctx.sessions` | llm types |
| `system-prompt` | `src/core/system-prompt/index.ts` | 提示词分段装配与 runtime context | `ctx.systemPrompt` | 无 |
| `tools` | `src/core/tools/index.ts`<br/>`types.ts` | 工具注册表、JSON Schema 校验、执行管线 | `ctx.tools` | llm types |
| `agent` | `src/core/agent/index.ts`<br/>`types.ts` | Agent 句柄与实时注册表 | `ctx.agents` | llm types、session types |
| `agent-loop` | `src/core/agent-loop/index.ts` | 默认 turn/step 驱动：流式 → 工具 → 回填 | — | agent、llm、session |
| `llm` | `src/llm/llm/index.ts`<br/>`types.ts` | 模型适配器 seam：消息/流事件/registry | `ctx.llm` | 无 |
| `llm-deepseek` | `src/llm/llm-deepseek/index.ts` | DeepSeek Chat Completions 适配器（SSE 解析） | — | llm |
| `fs` | `src/fs/fs/index.ts`<br/>`types.ts` | 文件系统 seam（read/write/stat/readdir） | `ctx.fs` | 无 |
| `fs-local` | `src/fs/fs-local/index.ts` | 本地磁盘 provider：root 约束、symlink 检查、编码检测 | — | fs |
| `tool-fs` | `src/fs/tool-fs/index.ts` | `read` / `write` / `edit` 工具 | — | tools（type） |
| `web` | `src/web/web/index.ts`<br/>`types.ts` | 搜索/抓取 seam、provider 选择与 `WebError` | `ctx.web` | 无 |
| `web-tavily` | `src/web/web-tavily/index.ts` | Tavily 搜索 provider | — | web（`WebError`） |
| `web-fetch-http` | `src/web/web-fetch-http/index.ts` | HTTP(S) 抓取：SSRF 防护、DNS 复核、HTML→markdown | — | web（`WebError`） |
| `tool-web` | `src/web/tool-web/index.ts` | `web_search` / `web_fetch` 工具 | — | tools（type） |

---

## 5. 对外依赖列表

### 5.1 对外暴露的模块（`package.json` → `exports`，15 条）

| 导入名 | 源码入口 | 构建产物 | 对外提供 |
| --- | --- | --- | --- |
| `dsh-mini/session` | `src/core/session/index.ts` | `lib/core/session/index.js` | `ctx.sessions`、`deriveMessages`、Session 类型 |
| `dsh-mini/session-jsonl` | `src/core/session/jsonl.ts` | `lib/core/session/jsonl.js` | JSONL 持久化插件 |
| `dsh-mini/system-prompt` | `src/core/system-prompt/index.ts` | `lib/core/system-prompt/index.js` | `ctx.systemPrompt` |
| `dsh-mini/tools` | `src/core/tools/index.ts` | `lib/core/tools/index.js` | `ctx.tools`、`validateArguments`、Tool 类型 |
| `dsh-mini/agent` | `src/core/agent/index.ts` | `lib/core/agent/index.js` | `ctx.agents`、Agent 类型 |
| `dsh-mini/agent-loop` | `src/core/agent-loop/index.ts` | `lib/core/agent-loop/index.js` | 默认 turn 驱动插件 |
| `dsh-mini/llm` | `src/llm/llm/index.ts` | `lib/llm/llm/index.js` | `ctx.llm`、Message/StreamEvent 类型 |
| `dsh-mini/llm-deepseek` | `src/llm/llm-deepseek/index.ts` | `lib/llm/llm-deepseek/index.js` | DeepSeek 适配器插件 |
| `dsh-mini/fs` | `src/fs/fs/index.ts` | `lib/fs/fs/index.js` | `ctx.fs`、Fs 类型 |
| `dsh-mini/fs-local` | `src/fs/fs-local/index.ts` | `lib/fs/fs-local/index.js` | 本地文件系统 provider |
| `dsh-mini/tool-fs` | `src/fs/tool-fs/index.ts` | `lib/fs/tool-fs/index.js` | read/write/edit 工具 |
| `dsh-mini/web` | `src/web/web/index.ts` | `lib/web/web/index.js` | `ctx.web`、`WebError`、Web 类型 |
| `dsh-mini/web-tavily` | `src/web/web-tavily/index.ts` | `lib/web/web-tavily/index.js` | Tavily 搜索 provider |
| `dsh-mini/web-fetch-http` | `src/web/web-fetch-http/index.ts` | `lib/web/web-fetch-http/index.js` | HTTP(S) 抓取 provider |
| `dsh-mini/tool-web` | `src/web/tool-web/index.ts` | `lib/web/tool-web/index.js` | web_search / web_fetch 工具 |

另有 `dsh-mini/bin` 可执行入口：`bin.dsh-mini → lib/cli/bin.js`，安装后可直接 `dsh-mini "prompt"`。

### 5.2 第三方运行时依赖（5 个）

| 包 | 版本 | 被谁使用 | 用途 |
| --- | --- | --- | --- |
| `cordis` | `^4.0.0-rc.12` | 全部插件 | 插件容器、服务、生命周期 |
| `@cordisjs/plugin-loader` | `^1.0.0-rc.9` | `cli/bin` | 按 patch 装载插件树 |
| `@cordisjs/plugin-include` | `^1.2.0` | 组合配置 | 入口列表 include（当前未使用，保留） |
| `schemastery` | `^3.18.0` | 各插件的 `Config` | 配置 schema 与默认值 |
| `yaml` | `^2.9.1` | `cli/bin` | 解析 `cordis.patch.yml` |

### 5.3 开发依赖（3 个）

| 包 | 版本 | 用途 |
| --- | --- | --- |
| `typescript` | `^6.0.3` | 编译与类型检查（strict 全开） |
| `tsx` | `^4.23.13` | 直接运行 .ts（开发与测试） |
| `@types/node` | `^22.20.1` | Node 类型声明 |

### 5.4 Node 内置模块依赖

| 内置模块 | 使用方 | 用途 |
| --- | --- | --- |
| `node:fs/promises` | session-jsonl、fs-local | 文件读写 |
| `node:path` | bin、session-jsonl、fs-local | 路径处理 |
| `node:url` | bin | `fileURLToPath` 解析入口路径 |
| `node:readline/promises` | bin | REPL |
| `node:util` | bin | `inspect` 打印 |
| `node:http` / `node:https` | web-fetch-http | 自定义 `lookup` 的抓取请求 |
| `node:dns/promises` | web-fetch-http | 连接时 DNS 复核（SSRF 防护） |
| `node:net` | web-fetch-http | `isIP` 判断与 `LookupFunction` 类型 |

另有 2 个全局能力隐式依赖：`crypto.randomUUID()`（session/agent 生成 id）、`AbortSignal`（取消传播）。

### 5.5 外部服务依赖

| 服务 | 地址 | 使用方 | 认证 |
| --- | --- | --- | --- |
| DeepSeek Chat Completions | `https://api.deepseek.com`（可覆盖） | `llm-deepseek` | `DEEPSEEK_API_KEY` |
| Tavily Search | `https://api.tavily.com/search` | `web-tavily` | `TAVILY_API_KEY` |

两者都是**可选**的：没有 key 时插件仍然装载，调用时才返回结构化错误。

### 5.6 插件组合（`cordis.patch.yml`，14 行）

```
llm → llm-deepseek → session → system-prompt → tools → agent → agent-loop
    → fs → fs-local → tool-fs
    → web → web-tavily → web-fetch-http → tool-web
```

顺序即依赖顺序：先空的 seam（llm/session/fs/web），再 provider，最后 consumer（tools/agent-loop）。

---

## 6. 依赖规则（可机械检查）

| 编号 | 规则 | 如何检查 |
| --- | --- | --- |
| D1 | `types.ts` 不 import 任何 `index.ts` | `grep -E "^import.*index" $(find src -name types.ts)` 应为空 |
| D2 | seam 的 `index.ts` 不 import 同域 provider | 例如 `src/web/web/index.ts` 不得出现 `web-tavily` |
| D3 | provider 只 import 本域 seam | 例如 `web-tavily` 只 import `../web/index.ts` |
| D4 | tool 只 import `core/tools` 的 `ToolDefinition` | `tool-*.ts` 的 import 只有 `cordis`、`schemastery`、`tools` |
| D5 | 每个模块目录必须有 `index.ts` | `find src -mindepth 2 -maxdepth 3 -type d` 逐个检查 |
| D6 | 对外只经 `exports` 暴露，不暴露目录内部文件 | `package.json` 的 `exports` 值与 `find src -name "*.ts"` 对照 |
