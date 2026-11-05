# dsh-mini 模块依赖图（文件级 · 详细版）

> 最后更新：2026-11-05　对应提交：`b5010b3`
> 覆盖 **22 个源文件 / 15 个插件模块 / 1 个 CLI 入口**。
> 本文回答四个问题：**谁能依赖谁（分层）→ 每个文件依赖了谁的哪些符号（文件级）→ 运行时靠什么通信（服务）→ 一次 turn 谁调谁（数据流）**。

## 0. 读图约定

| 记号 | 含义 |
| --- | --- |
| `-.->` 虚线 | **type-only import**，编译后消失，无运行时引用 |
| `-->` 实线 | **运行时 import**，引用了值（常量、类） |
| `L0`–`L4` | 依赖层次，箭头只允许从高指向低（低层不知道高层存在） |
| `ctx.xxx` | Cordis 服务，通过 `inject` 等待，不靠 import |

---

## 1. 分层约束图（允许的依赖方向）

这是整个结构的"宪法"：**箭头只能从上往下**。L0 不知道 L1 存在，L1 不知道 L2 存在。

```mermaid
flowchart TB
  subgraph L4["L4 · 入口与驱动"]
    bin["cli/bin"]
    loop["agent-loop"]
  end
  subgraph L3["L3 · 模型工具"]
    toolFs["tool-fs"]
    toolWeb["tool-web"]
  end
  subgraph L2["L2 · provider（可替换实现）"]
    ds["llm-deepseek"]
    fsLocal["fs-local"]
    tavily["web-tavily"]
    fetchHttp["web-fetch-http"]
    jsonl["session/jsonl"]
  end
  subgraph L1["L1 · seam 实现（服务本体）"]
    llmI["llm"]
    sessI["session"]
    toolsI["tools"]
    agentI["agent"]
    fsI["fs"]
    webI["web"]
    spI["system-prompt"]
  end
  subgraph L0["L0 · 契约（types.ts，不依赖任何实现）"]
    llmT["llm/types"]
    sessT["session/types"]
    toolsT["tools/types"]
    agentT["agent/types"]
    fsT["fs/types"]
    webT["web/types"]
  end

  L4 --> L3
  L4 --> L2
  L4 --> L1
  L3 --> L1
  L2 --> L1
  L1 --> L0
```

**为什么这层划分成立**：L2 的 provider 只 import 本域 L1 的 seam（`llm-deepseek` → `llm`），L3 的工具只 import `tools` 的 `ToolDefinition`，L4 的驱动 import `agent`/`llm`/`session` 的类型。**没有任何一条边向上**。

---

## 2. 文件级依赖图（每个文件引了谁的哪些符号）

节点是文件，边上的标签是**实际 import 的符号**。

```mermaid
flowchart LR
  subgraph core["core 域"]
    agentT["agent/types.ts"]
    agentI["agent/index.ts"]
    sessT["session/types.ts"]
    sessI["session/index.ts"]
    jsonl["session/jsonl.ts"]
    toolsT["tools/types.ts"]
    toolsI["tools/index.ts"]
    spI["system-prompt/index.ts"]
    loop["agent-loop/index.ts"]
  end
  subgraph llm["llm 域"]
    llmT["llm/types.ts"]
    llmI["llm/index.ts"]
    ds["llm-deepseek/index.ts"]
  end
  subgraph fs["fs 域"]
    fsT["fs/types.ts"]
    fsI["fs/index.ts"]
    fsLocal["fs-local/index.ts"]
    toolFs["tool-fs/index.ts"]
  end
  subgraph web["web 域"]
    webT["web/types.ts"]
    webI["web/index.ts"]
    tavily["web-tavily/index.ts"]
    fetchHttp["web-fetch-http/index.ts"]
    toolWeb["tool-web/index.ts"]
  end
  bin["cli/bin.ts"]

  agentT -.->|ToolCall| llmT
  sessT -.->|Message, ToolCall| llmT
  toolsT -.->|ToolSchema| llmT
  agentT -.->|Session| sessT
  sessI -.->|Message| llmT
  llmI -.->|LlmAdapter| llmT
  toolsI -.->|ToolDefinition| toolsT
  agentI -.->|AgentDriver, AgentHandle| agentT
  fsI -.->|FsProvider| fsT
  webI -.->|WebErrorCode, WebProvider| webT

  ds -.->|6 个类型| llmI
  fsLocal -.->|4 个类型| fsI
  jsonl -.->|3 个类型| sessI
  tavily -->|WebError + 3 类型| webI
  fetchHttp -->|WebError + 3 类型| webI
  toolFs -.->|ToolDefinition| toolsI
  toolWeb -.->|ToolDefinition| toolsI

  loop -.->|4 个类型| agentI
  loop -.->|3 个类型| llmI
  loop -->|EventTypes| sessI
  bin -.->|AgentHandle| agentI
```

### 2.1 全部 import 明细（22 个文件，按域）

**core 域**

| 文件 | 依赖的 src 文件 | 引用的符号 | 类型 |
| --- | --- | --- | --- |
| `core/session/types.ts` | `llm/llm/types.ts` | `Message`, `ToolCall` | type |
| `core/session/index.ts` | `llm/llm/types.ts`<br/>`core/session/types.ts` | `Message`<br/>`AssistantMessageEvent`, `Session`, `SessionEvent`, `SessionStore`, `ToolResultEvent`, `UserMessageEvent`（type）+ `EventTypes`（**值**） | type / value |
| `core/session/jsonl.ts` | `core/session/index.ts` | `Session`, `SessionEvent`, `SessionStore` | type |
| `core/system-prompt/index.ts` | — | （仅 cordis / schemastery） | — |
| `core/tools/types.ts` | `llm/llm/types.ts` | `ToolSchema` | type |
| `core/tools/index.ts` | `core/tools/types.ts` | `ToolDefinition` | type |
| `core/agent/types.ts` | `llm/llm/types.ts`<br/>`core/session/types.ts` | `ToolCall`<br/>`Session` | type |
| `core/agent/index.ts` | `core/agent/types.ts` | `AgentDriver`, `AgentHandle` | type |
| `core/agent-loop/index.ts` | `core/agent/index.ts`<br/>`llm/llm/index.ts`<br/>`core/session/index.ts` | `AgentDriver`, `AgentEvent`, `AgentHandle`, `AgentRunOptions`<br/>`Message`, `StreamRequest`, `ToolCall`<br/>`EventTypes`（**值**） | type / **value** |

**llm 域**

| 文件 | 依赖的 src 文件 | 引用的符号 | 类型 |
| --- | --- | --- | --- |
| `llm/llm/types.ts` | — | （零依赖） | — |
| `llm/llm/index.ts` | `llm/llm/types.ts` | `LlmAdapter` | type |
| `llm/llm-deepseek/index.ts` | `llm/llm/index.ts` | `FinishReason`, `LlmAdapter`, `Message`, `StreamEvent`, `StreamRequest`, `ToolCall` | type |

**fs 域**

| 文件 | 依赖的 src 文件 | 引用的符号 | 类型 |
| --- | --- | --- | --- |
| `fs/fs/types.ts` | — | （零依赖） | — |
| `fs/fs/index.ts` | `fs/fs/types.ts` | `FsProvider` | type |
| `fs/fs-local/index.ts` | `fs/fs/index.ts` | `FileStat`, `FsProvider`, `ReadOptions`, `ReadResult` | type |
| `fs/tool-fs/index.ts` | `core/tools/index.ts` | `ToolDefinition` | type |

**web 域**

| 文件 | 依赖的 src 文件 | 引用的符号 | 类型 |
| --- | --- | --- | --- |
| `web/web/types.ts` | — | （零依赖） | — |
| `web/web/index.ts` | `web/web/types.ts` | `WebErrorCode`, `WebProvider` | type |
| `web/web-tavily/index.ts` | `web/web/index.ts` | `WebError`（**值**）, `SearchRequest`, `SearchResult`, `WebProvider` | **value** / type |
| `web/web-fetch-http/index.ts` | `web/web/index.ts` | `WebError`（**值**）, `FetchRequest`, `FetchResult`, `WebProvider` | **value** / type |
| `web/tool-web/index.ts` | `core/tools/index.ts` | `ToolDefinition` | type |

**入口**

| 文件 | 依赖的 src 文件 | 引用的符号 | 类型 |
| --- | --- | --- | --- |
| `cli/bin.ts` | `core/agent/index.ts` | `AgentHandle` | type |

### 2.2 反向依赖（被依赖次数 = 改动影响面）

| 被依赖文件 | 被谁依赖 | 入度 | 含义 |
| --- | --- | --- | --- |
| `llm/llm/types.ts` | agent/types、session/types、tools/types、session/index | **4** | 消息与流事件是全系统公共语汇，改动影响最大 |
| `llm/llm/index.ts` | agent-loop、llm-deepseek | 2 | 模型 seam |
| `core/session/index.ts` | agent-loop、session/jsonl | 2 | 会话 seam |
| `core/tools/index.ts` | tool-fs、tool-web | 2 | 工具契约 |
| `core/agent/index.ts` | bin、agent-loop | 2 | Agent 契约 |
| `web/web/index.ts` | web-tavily、web-fetch-http | 2 | Web seam |
| `fs/fs/index.ts` | fs-local | 1 | 文件系统 seam |
| `core/session/types.ts` | agent/types | 1 | 会话类型 |
| `core/tools/types.ts` | tools/index | 1 | 工具类型 |
| `core/agent/types.ts` | agent/index | 1 | Agent 类型 |
| `fs/fs/types.ts` | fs/index | 1 | — |
| `web/web/types.ts` | web/index | 1 | — |
| `session/jsonl`、`system-prompt`、`llm-deepseek`、`fs-local`、`tool-fs`、`web-tavily`、`web-fetch-http`、`tool-web`、`cli/bin` | 无 | **0** | 叶子：改动不影响其它模块 |

**结论**：`llm/types.ts` 是唯一的 4 入度热点；9 个文件是零入度叶子（provider / tool / 入口），可以独立替换而不影响别人——这就是 seam 的价值。

### 2.3 跨域依赖矩阵（域 → 域）

| 从 ↓ / 到 → | core | llm | fs | web | cli |
| --- | --- | --- | --- | --- | --- |
| **core** | ✅ 域内 | ✅ llm/types、llm/index | — | — | — |
| **llm** | — | ✅ 域内 | — | — | — |
| **fs** | ✅ core/tools | — | ✅ 域内 | — | — |
| **web** | ✅ core/tools | — | — | ✅ 域内 | — |
| **cli** | ✅ core/agent | — | — | — | — |

**读法**：`core` 依赖 `llm` 的类型语汇，但 `llm` 不反向依赖 `core`；`fs`/`web` 只依赖 `core/tools` 的契约、彼此不相识；`cli` 只认识 `core/agent`。**没有任何双向箭头**。

---

## 3. 服务依赖与装载顺序

### 3.1 服务注入图

`inject` 里的服务不存在，插件就不会激活——这是运行时的真实依赖，比 import 更强。

```mermaid
flowchart BT
  systemPrompt["ctx.systemPrompt"]
  sessions["ctx.sessions"]
  llm["ctx.llm"]
  tools["ctx.tools"]
  agents["ctx.agents"]
  fs["ctx.fs"]
  web["ctx.web"]

  mTools["tools 插件"] --> systemPrompt
  mAgent["agent 插件"] --> sessions
  mLoop["agent-loop 插件"] --> agents
  mLoop --> llm
  mLoop --> sessions
  mLoop --> systemPrompt
  mLoop --> tools
  mJsonl["session-jsonl"] --> sessions
  mDs["llm-deepseek"] --> llm
  mFsLocal["fs-local"] --> fs
  mToolFs["tool-fs"] --> tools
  mToolFs --> fs
  mToolFs --> systemPrompt
  mTavily["web-tavily"] --> web
  mFetch["web-fetch-http"] --> web
  mToolWeb["tool-web"] --> tools
  mToolWeb --> web
  mToolWeb --> systemPrompt
```

### 3.2 装载顺序（`cordis.patch.yml` 14 行 → 3 个层次）

```mermaid
flowchart TB
  subgraph S1["第 1 层 · 空 inject，可最先装"]
    a1["llm"]
    a2["session"]
    a3["system-prompt"]
    a4["fs"]
    a5["web"]
  end
  subgraph S2["第 2 层 · 依赖 seam"]
    b1["llm-deepseek → llm"]
    b2["fs-local → fs"]
    b3["web-tavily → web"]
    b4["web-fetch-http → web"]
    b5["tools → system-prompt"]
    b6["agent → sessions"]
  end
  subgraph S3["第 3 层 · 依赖 tools / agents"]
    c1["tool-fs → tools, fs, system-prompt"]
    c2["tool-web → tools, web, system-prompt"]
    c3["agent-loop → agents, llm, sessions, system-prompt, tools"]
  end
  S1 --> S2 --> S3
```

同层内顺序无关；`cordis.patch.yml` 按「依赖从上到下可读」排，不按字母序。

---

## 4. 运行时数据流（一次 turn 谁调谁）

静态依赖之外的第二个视角：**一次用户输入在模块间怎么走**。

```mermaid
sequenceDiagram
  participant U as 用户
  participant B as cli/bin
  participant L as agent-loop
  participant S as ctx.sessions
  participant P as ctx.systemPrompt
  participant M as ctx.llm
  participant T as ctx.tools
  participant X as provider（fs/web）

  U->>B: dsh-mini "任务描述"
  B->>L: agents.run(agent, input)
  L->>S: append(user/message)
  loop 每个 step（≤ maxSteps）
    L->>S: messages(session) 取历史
    L->>P: assemble() 组装 system
    L->>M: stream(messages, tools.schemas())
    M-->>L: text-delta / tool-call 事件流
    L->>S: append(assistant/message)
    alt 没有 tool call
      L-->>B: turn-end（stop）
    else 有 tool call
      L->>T: execute(name, args)
      T->>X: 经 ctx.fs / ctx.web
      X-->>T: 结果
      T-->>L: content + isError
      L->>S: append(tool/result)
    end
  end
  B-->>U: 最终回答（stdout）
```

**关键点**：`agent-loop` 是唯一调度者，同时依赖 `sessions`、`systemPrompt`、`llm`、`tools` 四个服务——这是它 inject 最长的原因。任何 provider 都不在这条链上出现，只通过 seam 被 `tools` 调用。

---

## 5. 契约层（`types.ts` 之间的类型依赖）

```mermaid
flowchart BT
  llmT["llm/types.ts<br/>零依赖"]
  fsT["fs/types.ts<br/>零依赖"]
  webT["web/types.ts<br/>零依赖"]
  sessT["session/types.ts"]
  toolsT["tools/types.ts"]
  agentT["agent/types.ts"]

  sessT -.->|Message, ToolCall| llmT
  toolsT -.->|ToolSchema| llmT
  agentT -.->|ToolCall| llmT
  agentT -.->|Session| sessT
```

| 契约文件 | 依赖 | 提供的关键类型 |
| --- | --- | --- |
| `llm/llm/types.ts` | 无 | `Message`、`ToolCall`、`ToolSchema`、`StreamEvent`、`LlmAdapter`、`LlmService` |
| `fs/fs/types.ts` | 无 | `FsProvider`、`ReadResult`、`FileStat` |
| `web/web/types.ts` | 无 | `WebProvider`、`SearchResult`、`FetchResult`、`WebErrorCode` |
| `core/session/types.ts` | llm types | `Session`、`SessionEvent`、`SessionStore`、`EventTypes` |
| `core/tools/types.ts` | llm types | `ToolDefinition`、`ToolResult`、`ToolsService` |
| `core/agent/types.ts` | llm types、session types | `AgentHandle`、`AgentDriver`、`AgentEvent`、`AgentsService` |

六条边全部指向 `types.ts`，**没有一条指向 `index.ts`** → 类型图是 DAG，编译期不可能循环引用。

---

## 6. 对外依赖列表

### 6.1 对外暴露的模块（`exports` 15 条）

| 导入名 | 源码入口 | 构建产物 | 对外提供 |
| --- | --- | --- | --- |
| `dsh-mini/session` | `src/core/session/index.ts` | `lib/core/session/index.js` | `ctx.sessions`、`deriveMessages`、Session 类型 |
| `dsh-mini/session-jsonl` | `src/core/session/jsonl.ts` | `lib/core/session/jsonl.js` | JSONL 持久化插件 |
| `dsh-mini/system-prompt` | `src/core/system-prompt/index.ts` | `lib/core/system-prompt/index.js` | `ctx.systemPrompt` |
| `dsh-mini/tools` | `src/core/tools/index.ts` | `lib/core/tools/index.js` | `ctx.tools`、`validateArguments`、Tool 类型 |
| `dsh-mini/agent` | `src/core/agent/index.ts` | `lib/core/agent/index.js` | `ctx.agents`、Agent 类型 |
| `dsh-mini/agent-loop` | `src/core/agent-loop/index.ts` | `lib/core/agent-loop/index.js` | 默认 turn 驱动 |
| `dsh-mini/llm` | `src/llm/llm/index.ts` | `lib/llm/llm/index.js` | `ctx.llm`、Message/StreamEvent 类型 |
| `dsh-mini/llm-deepseek` | `src/llm/llm-deepseek/index.ts` | `lib/llm/llm-deepseek/index.js` | DeepSeek 适配器 |
| `dsh-mini/fs` | `src/fs/fs/index.ts` | `lib/fs/fs/index.js` | `ctx.fs`、Fs 类型 |
| `dsh-mini/fs-local` | `src/fs/fs-local/index.ts` | `lib/fs/fs-local/index.js` | 本地文件系统 provider |
| `dsh-mini/tool-fs` | `src/fs/tool-fs/index.ts` | `lib/fs/tool-fs/index.js` | read/write/edit 工具 |
| `dsh-mini/web` | `src/web/web/index.ts` | `lib/web/web/index.js` | `ctx.web`、`WebError`、Web 类型 |
| `dsh-mini/web-tavily` | `src/web/web-tavily/index.ts` | `lib/web/web-tavily/index.js` | Tavily 搜索 provider |
| `dsh-mini/web-fetch-http` | `src/web/web-fetch-http/index.ts` | `lib/web/web-fetch-http/index.js` | HTTP(S) 抓取 provider |
| `dsh-mini/tool-web` | `src/web/tool-web/index.ts` | `lib/web/tool-web/index.js` | web_search / web_fetch 工具 |

可执行入口：`bin.dsh-mini → lib/cli/bin.js`（安装后直接 `dsh-mini "prompt"`）。

### 6.2 第三方运行时依赖（5 个）

| 包 | 版本 | 使用方 | 用途 |
| --- | --- | --- | --- |
| `cordis` | `^4.0.0-rc.12` | 全部插件 | 插件容器、服务、生命周期 |
| `@cordisjs/plugin-loader` | `^1.0.0-rc.9` | `cli/bin` | 按 patch 装载插件树 |
| `@cordisjs/plugin-include` | `^1.2.0` | 组合配置 | 入口 include（当前未启用，保留） |
| `schemastery` | `^3.18.0` | 各插件 `Config` | 配置 schema 与默认值 |
| `yaml` | `^2.9.1` | `cli/bin` | 解析 `cordis.patch.yml` |

### 6.3 开发依赖（3 个）

| 包 | 版本 | 用途 |
| --- | --- | --- |
| `typescript` | `^6.0.3` | 编译与类型检查（strict 全开） |
| `tsx` | `^4.23.13` | 直接运行 .ts |
| `@types/node` | `^22.20.1` | Node 类型声明 |

### 6.4 Node 内置模块（按文件）

| 内置模块 | 使用文件 | 用途 |
| --- | --- | --- |
| `node:fs` / `node:fs/promises` | `cli/bin`、`session/jsonl`、`fs-local` | 文件读写 |
| `node:path` | `cli/bin`、`session/jsonl`、`fs-local` | 路径处理 |
| `node:url` | `cli/bin` | `fileURLToPath` 解析入口 |
| `node:readline/promises` | `cli/bin` | REPL |
| `node:util` | `cli/bin` | `inspect` 输出 |
| `node:http` / `node:https` | `web-fetch-http` | 自定义 `lookup` 的抓取请求 |
| `node:dns/promises` | `web-fetch-http` | 连接时 DNS 复核（SSRF 防护） |
| `node:net` | `web-fetch-http` | `isIP`、`LookupFunction` |
| 全局能力 | `session`、`agent` | `crypto.randomUUID()`、`AbortSignal` |

### 6.5 外部服务（可选，缺 key 时装载不报错）

| 服务 | 地址 | 使用方 | 认证 |
| --- | --- | --- | --- |
| DeepSeek Chat Completions | `https://api.deepseek.com` | `llm-deepseek` | `DEEPSEEK_API_KEY` |
| Tavily Search | `https://api.tavily.com/search` | `web-tavily` | `TAVILY_API_KEY` |

---

## 7. 依赖规则（可机械检查）

| 编号 | 规则 | 检查方式 | 当前结果 |
| --- | --- | --- | --- |
| D1 | `types.ts` 不得 import 任何 `index.ts` | `grep -l index $(find src -name types.ts)` | PASS（0 处） |
| D2 | seam 的 `index.ts` 不得 import 本域 provider | `grep -E "web-tavily|web-fetch-http" src/web/web/index.ts` | PASS（0 处） |
| D3 | provider 只 import 本域 seam | 逐文件查 import | PASS |
| D4 | `tool-*` 只 import `ToolDefinition` | 查 `tool-*/index.ts` 的 import | PASS（cordis/schemastery/tools） |
| D5 | 每个模块目录必须有 `index.ts` | 遍历 `src/*/*/` 目录 | PASS |
| D6 | 对外只经 `exports`，不暴露内部文件 | `exports` 值 vs `find src -type f` | PASS |
| D7 | 跨域依赖仅允许 core→llm、fs→core、web→core、cli→core | 见 2.3 矩阵 | PASS |

新增 `src/deps/` 时同样受约束：`deps`（seam）不 import provider；`deps-pypi/npm/osv` 只 import `deps`；`deps-walk` 依赖 `deps` 的契约；`tool-deps` 只 import `core/tools` 的 `ToolDefinition`。
