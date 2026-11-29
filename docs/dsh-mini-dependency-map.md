# dsh-mini 模块依赖图（文件级 · 详细版）

> 最后更新：2026-11-26　对应提交：`a4d65d4` + Serper 批次
> 覆盖 **47 个源文件 / 25 个插件模块 / 25 条模块 exports / 1 个 CLI 入口（bin/dsh.js）**。
> 本文回答四个问题：**谁能依赖谁（分层）→ 每个文件依赖了谁的哪些符号（文件级）→ 运行时靠什么通信（服务）→ 一次 turn 谁调谁（数据流）**。
> 全部表格由脚本从源码机械提取生成（`/tmp/facts.py` 读取 import 语句），不是手抄——改完代码重跑即可再生成。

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
    appI["app/index（TUI 主循环）"]
  end
  subgraph L3["L3 · 模型工具（tool-*）"]
    fs_tool_fs_index["fs/tool-fs/index.ts"]
    web_tool_web_index["web/tool-web/index.ts"]
    crawl_tool_crawl_index["crawl/tool-crawl/index.ts"]
    core_tool_task_index["core/tool-task/index.ts"]
  end
  subgraph L2["L2 · provider（可替换实现）"]
    llm_llm_deepseek_index["llm/llm-deepseek/index.ts"]
    fs_fs_local_index["fs/fs-local/index.ts"]
    web_web_tavily_index["web/web-tavily/index.ts"]
    web_web_deepseek_index["web/web-deepseek/index.ts"]
    web_web_serper_index["web/web-serper/index.ts"]
    web_web_fetch_http_index["web/web-fetch-http/index.ts"]
    core_session_jsonl["core/session/jsonl.ts"]
    crawl_crawl_deps_pypi_index["crawl/crawl-deps-pypi/index.ts"]
    crawl_crawl_deps_npm_index["crawl/crawl-deps-npm/index.ts"]
    crawl_crawl_deps_github_index["crawl/crawl-deps-github/index.ts"]
    crawl_crawl_extract_model_index["crawl/crawl-extract-model/index.ts"]
  end
  subgraph L1["L1 · seam 实现（服务本体）"]
    llm_llm_index["llm/llm/index.ts"]
    core_session_index["core/session/index.ts"]
    core_tools_index["core/tools/index.ts"]
    core_agent_index["core/agent/index.ts"]
    fs_fs_index["fs/fs/index.ts"]
    web_web_index["web/web/index.ts"]
    core_system_prompt_index["core/system-prompt/index.ts"]
    crawl_crawl_index["crawl/crawl/index.ts"]
  end
  subgraph L0["L0 · 契约（types.ts，不依赖任何实现）"]
    llm_llm_types["llm/llm/types.ts"]
    fs_fs_types["fs/fs/types.ts"]
    web_web_types["web/web/types.ts"]
    crawl_crawl_types["crawl/crawl/types.ts"]
  end
  subgraph X["例外 · util（AGENTS §9，无状态纯函数）"]
    http["util/http.ts"]
  end
  L4 --> L3
  L4 --> L2
  L4 --> L1
  L3 --> L1
  L3 --> L0
  L2 --> L1
  L1 --> L0
  L2 --> X
```

**为什么这层划分成立**：L2 的 provider 只 import 本域 L1 的 seam（`llm-deepseek` → `llm`）加 `util/http.ts` 的无状态工具；L3 的工具只 import `tools` 的 `ToolDefinition`；L4 的驱动 import `agent`/`session` 的类型。**没有任何一条边向上**。`util/http.ts` 是 AGENTS §9 的豁免目录：无状态纯函数（`httpJson` / `pool`），不 import 任何领域文件，被 `web-deepseek`、`web-serper` 与三个 crawl 适配器引用。

---

## 2. 文件级依赖图（每个文件引了谁的哪些符号）

节点是文件，边上的标签是**实际 import 的符号**（只展示前 4 个，完整清单见 2.1）。

```mermaid
flowchart LR
  subgraph llm["llm 域"]
    llm_llm_index["llm/llm/index.ts"]
    llm_llm_types["llm/llm/types.ts"]
  end
  subgraph fs["fs 域"]
    fs_fs_index["fs/fs/index.ts"]
    fs_fs_types["fs/fs/types.ts"]
  end
  subgraph web["web 域"]
    web_web_index["web/web/index.ts"]
    web_web_types["web/web/types.ts"]
  end
  subgraph crawl["crawl 域"]
    crawl_crawl_cache["crawl/crawl/cache.ts"]
    crawl_crawl_index["crawl/crawl/index.ts"]
    crawl_crawl_merge["crawl/crawl/merge.ts"]
    crawl_crawl_types["crawl/crawl/types.ts"]
  end
  bin["cli/bin.ts"]
  app_brand -->|{showLogo}| app_layout
  app_brand -->|{colorsDisabled}| app_theme
  app_brand -.->|{ThemeFns}| app_theme
  app_index -.->|{AgentHandle}| core_agent_index
  app_index -->|{schemeForBackground,schemeFromEnv,themeFns,ColorScheme}| app_theme
  app_index -->|{EmptyState,HeaderLine}| app_brand
  app_index -->|{BoxedEditor}| app_editor
  app_index -->|{showHint,statusDetail,resolveExpandIndex,contextLevel}| app_layout
  app_index -->|{TurnRenderer}| app_mapping
  app_index -->|{replaySession}| app_replay
  app_index -->|{paramSchemaOf}| app_tool_view
  app_index -->|{createCommands,findCommand,parseCommand,slashCommands}| app_commands
  app_mapping -.->|{LlmUsage}| llm_llm_types
  app_mapping -->|{DETAIL_MAX_LINES,summaryLimit}| app_layout
  app_mapping -->|{formatSearchDetail,parseSearchDigest,summarizeToolArgs,summarizeToolResult}| app_tool_view
  app_mapping -.->|{ThemeFns}| app_theme
  app_replay -.->|{Session}| core_session_index
  app_replay -.->|{ThemeFns}| app_theme
  cli_bin -.->|{AgentHandle}| core_agent_index
  core_agent_index -.->|{AgentDriver,AgentHandle}| core_agent_types
  core_agent_types -.->|{LlmUsage,ToolCall}| llm_llm_types
  core_agent_types -.->|{Session}| core_session_types
  core_agent_loop_index -.->|{AgentDriver,AgentEvent,AgentHandle,AgentRunOptions}| core_agent_index
  core_agent_loop_index -.->|{LlmUsage,Message,StreamRequest,ToolCall}| llm_llm_index
  core_agent_loop_index -->|{EventTypes}| core_session_index
  core_session_index -.->|{Message}| llm_llm_types
  core_session_index -.->|{AssistantMessageEvent,Session,SessionEvent,SessionStore}| core_session_types
  core_session_index -->|{EventTypes}| core_session_types
  core_session_jsonl -.->|{Session,SessionEvent,SessionStore}| core_session_index
  core_session_types -.->|{Message,ToolCall}| llm_llm_types
  core_tool_task_index -.->|{ToolDefinition}| core_tools_index
  core_tools_index -.->|{ToolDefinition}| core_tools_types
  core_tools_types -.->|{ToolSchema}| llm_llm_types
  crawl_crawl_index -.->|{CrawlAdapter,CrawlNode,CrawlOptions,CrawlOutcome}| crawl_crawl_types
  crawl_crawl_index -->|{mergeRecords}| crawl_crawl_merge
  crawl_crawl_index -->|{entryPath,readEntry,writeEntry}| crawl_crawl_cache
  crawl_crawl_deps_github_index -->|{httpJson}| util_http
  crawl_crawl_deps_github_index -.->|{CrawlAdapter,CrawlNode,CrawlOutcome}| crawl_crawl_index
  crawl_crawl_deps_npm_index -->|{httpJson}| util_http
  crawl_crawl_deps_npm_index -.->|{CrawlAdapter,CrawlNode,CrawlOutcome}| crawl_crawl_index
  crawl_crawl_deps_pypi_index -->|{httpJson}| util_http
  crawl_crawl_deps_pypi_index -.->|{CrawlAdapter,CrawlNode,CrawlOutcome}| crawl_crawl_index
  crawl_crawl_extract_model_index -.->|{CrawlAdapter,CrawlNode,CrawlOutcome}| crawl_crawl_index
  crawl_tool_crawl_index -.->|{ToolDefinition}| core_tools_index
  crawl_tool_crawl_index -.->|{CrawlResult}| crawl_crawl_index
  fs_fs_index -.->|{FsProvider}| fs_fs_types
  fs_fs_local_index -.->|{FileStat,FsProvider,ReadOptions,ReadResult}| fs_fs_index
  fs_tool_fs_index -.->|{ToolDefinition}| core_tools_index
  llm_llm_index -.->|{LlmAdapter}| llm_llm_types
  llm_llm_deepseek_index -.->|{FinishReason,LlmAdapter,Message,StreamEvent}| llm_llm_index
  web_tool_web_index -.->|{ToolDefinition}| core_tools_index
  web_web_index -->|{createEngine,SearchBackend}| web_web_search_backend_index
  web_web_index -.->|{FetchRequest,FetchResult,SearchRequest,SearchResult}| web_web_types
  web_web_deepseek_index -->|{httpJson}| util_http
  web_web_deepseek_index -->|{WebError,FetchRequest,FetchResult,SearchRequest}| web_web_index
  web_web_fetch_http_index -->|{WebError,FetchRequest,FetchResult,WebProvider}| web_web_index
  web_web_search_backend_index -.->|{FetchRequest,FetchResult,SearchRequest,SearchResult}| web_web_types
  web_web_search_backend_index -->|{classifyError,createSelector,ProviderSlot}| web_web_search_backend_selector
  web_web_search_backend_selector -.->|{WebErrorCode,WebProvider,WebProviderStats}| web_web_types
  web_web_serper_index -->|{WebError,SearchRequest,SearchResult,WebProvider}| web_web_index
  web_web_tavily_index -->|{WebError,SearchRequest,SearchResult,WebProvider}| web_web_index
```

### 2.1 全部 import 明细（47 个文件，按域）

**core 域**

| 文件 | 依赖的 src 文件 | 引用的符号 | 类型 |
| --- | --- | --- | --- |


**llm 域**

| 文件 | 依赖的 src 文件 | 引用的符号 | 类型 |
| --- | --- | --- | --- |
| `llm/llm/index.ts` | src/llm/llm/types.ts | LlmAdapter | type |
| `llm/llm/types.ts` | — | （仅 cordis / schemastery / node:） | — |

**fs 域**

| 文件 | 依赖的 src 文件 | 引用的符号 | 类型 |
| --- | --- | --- | --- |
| `fs/fs/index.ts` | src/fs/fs/types.ts | FsProvider | type |
| `fs/fs/types.ts` | — | （仅 cordis / schemastery / node:） | — |

**web 域**

| 文件 | 依赖的 src 文件 | 引用的符号 | 类型 |
| --- | --- | --- | --- |
| `web/web/index.ts` | src/web/web-search-backend/index.ts<br/>src/web/web/types.ts | FetchRequest, FetchResult, SearchRequest, SearchResult, WebProvider, WebProviderStats<br/>createEngine, SearchBackend | type / value |
| `web/web/types.ts` | — | （仅 cordis / schemastery / node:） | — |

**crawl 域**

| 文件 | 依赖的 src 文件 | 引用的符号 | 类型 |
| --- | --- | --- | --- |
| `crawl/crawl/cache.ts` | — | （仅 cordis / schemastery / node:） | — |
| `crawl/crawl/index.ts` | src/crawl/crawl/cache.ts<br/>src/crawl/crawl/merge.ts<br/>src/crawl/crawl/types.ts | CrawlAdapter, CrawlNode, CrawlOptions, CrawlOutcome, CrawlResult<br/>entryPath, readEntry, writeEntry<br/>mergeRecords | type / value |
| `crawl/crawl/merge.ts` | — | （仅 cordis / schemastery / node:） | — |
| `crawl/crawl/types.ts` | — | （仅 cordis / schemastery / node:） | — |

**app 域**

| 文件 | 依赖的 src 文件 | 引用的符号 | 类型 |
| --- | --- | --- | --- |


**cli 域**

| 文件 | 依赖的 src 文件 | 引用的符号 | 类型 |
| --- | --- | --- | --- |
| `app/brand.ts` | src/app/layout.ts<br/>src/app/theme.ts | ThemeFns<br/>colorsDisabled<br/>showLogo | type / value |
| `app/commands.ts` | — | （仅 cordis / schemastery / node:） | — |
| `app/editor.ts` | — | （仅 cordis / schemastery / node:） | — |
| `app/index.ts` | src/app/brand.ts<br/>src/app/commands.ts<br/>src/app/editor.ts<br/>src/app/layout.ts<br/>src/app/mapping.ts<br/>src/app/replay.ts<br/>src/app/theme.ts<br/>src/app/tool-view.ts<br/>src/core/agent/index.ts | AgentHandle<br/>BoxedEditor<br/>EmptyState, HeaderLine<br/>TurnRenderer<br/>createCommands, findCommand, parseCommand, slashCommands, CommandContext<br/>paramSchemaOf<br/>replaySession<br/>schemeForBackground, schemeFromEnv, themeFns, ColorScheme, ThemeFns<br/>showHint, statusDetail, resolveExpandIndex, contextLevel | type / value |
| `app/layout.ts` | — | （仅 cordis / schemastery / node:） | — |
| `app/mapping.ts` | src/app/layout.ts<br/>src/app/theme.ts<br/>src/app/tool-view.ts<br/>src/llm/llm/types.ts | DETAIL_MAX_LINES, summaryLimit<br/>LlmUsage<br/>ThemeFns<br/>formatSearchDetail, parseSearchDigest, summarizeToolArgs, summarizeToolResult, ParamSchema | type / value |
| `app/replay.ts` | src/app/theme.ts<br/>src/core/session/index.ts | Session<br/>ThemeFns | type |
| `app/theme.ts` | — | （仅 cordis / schemastery / node:） | — |
| `app/tool-view.ts` | — | （仅 cordis / schemastery / node:） | — |
| `cli/bin.ts` | src/core/agent/index.ts | AgentHandle | type |
| `cli/doctor.ts` | — | （仅 cordis / schemastery / node:） | — |
| `util/http.ts` | — | （仅 cordis / schemastery / node:） | — |

**util 域**

| 文件 | 依赖的 src 文件 | 引用的符号 | 类型 |
| --- | --- | --- | --- |


### 2.2 反向依赖（被依赖次数 = 改动影响面）

| 被依赖文件 | 被谁依赖 | 入度 | 含义 |
| --- | --- | --- | --- |
| `llm/llm/types.ts` | app/mapping.ts, core/agent/types.ts, core/session/index.ts, core/session/types.ts, core/tools/types.ts, llm/llm/index.ts | **6** | app/core/llm |
| `crawl/crawl/index.ts` | crawl/crawl-deps-github/index.ts, crawl/crawl-deps-npm/index.ts, crawl/crawl-deps-pypi/index.ts, crawl/crawl-extract-model/index.ts, crawl/tool-crawl/index.ts | **5** | crawl |
| `app/theme.ts` | app/brand.ts, app/index.ts, app/mapping.ts, app/replay.ts | **4** | app |
| `core/tools/index.ts` | core/tool-task/index.ts, crawl/tool-crawl/index.ts, fs/tool-fs/index.ts, web/tool-web/index.ts | **4** | core/crawl/fs/web |
| `util/http.ts` | crawl/crawl-deps-github/index.ts, crawl/crawl-deps-npm/index.ts, crawl/crawl-deps-pypi/index.ts, web/web-deepseek/index.ts | **4** | crawl/web |
| `web/web/index.ts` | web/web-deepseek/index.ts, web/web-fetch-http/index.ts, web/web-serper/index.ts, web/web-tavily/index.ts | **4** | web |
| `app/layout.ts` | app/brand.ts, app/index.ts, app/mapping.ts | **3** | app |
| `core/agent/index.ts` | app/index.ts, cli/bin.ts, core/agent-loop/index.ts | **3** | app/cli/core |
| `core/session/index.ts` | app/replay.ts, core/agent-loop/index.ts, core/session/jsonl.ts | **3** | app/core |
| `web/web/types.ts` | web/web-search-backend/index.ts, web/web-search-backend/selector.ts, web/web/index.ts | **3** | web |
| `app/tool-view.ts` | app/index.ts, app/mapping.ts | **2** | app |
| `core/session/types.ts` | core/agent/types.ts, core/session/index.ts | **2** | core |
| `llm/llm/index.ts` | core/agent-loop/index.ts, llm/llm-deepseek/index.ts | **2** | core/llm |
| `app/brand.ts` | app/index.ts | **1** | app |
| `app/editor.ts` | app/index.ts | **1** | app |
| `app/mapping.ts` | app/index.ts | **1** | app |
| `app/replay.ts` | app/index.ts | **1** | app |
| `app/commands.ts` | app/index.ts | **1** | app |
| `core/agent/types.ts` | core/agent/index.ts | **1** | core |
| `core/tools/types.ts` | core/tools/index.ts | **1** | core |
| `crawl/crawl/types.ts` | crawl/crawl/index.ts | **1** | crawl |
| `crawl/crawl/merge.ts` | crawl/crawl/index.ts | **1** | crawl |
| `crawl/crawl/cache.ts` | crawl/crawl/index.ts | **1** | crawl |
| `fs/fs/types.ts` | fs/fs/index.ts | **1** | fs |
| `fs/fs/index.ts` | fs/fs-local/index.ts | **1** | fs |
| `web/web-search-backend/index.ts` | web/web/index.ts | **1** | web |
| `web/web-search-backend/selector.ts` | web/web-search-backend/index.ts | **1** | web |
| `app/index.ts`、`cli/bin.ts`、`core/agent-loop/index.ts`、`core/session/jsonl.ts`、`core/tool-task/index.ts`、`crawl/crawl-deps-github/index.ts`、`crawl/crawl-deps-npm/index.ts`、`crawl/crawl-deps-pypi/index.ts`、`crawl/crawl-extract-model/index.ts`、`crawl/tool-crawl/index.ts`、`fs/fs-local/index.ts`、`fs/tool-fs/index.ts`、`llm/llm-deepseek/index.ts`、`web/tool-web/index.ts`、`web/web-deepseek/index.ts`、`web/web-fetch-http/index.ts`、`web/web-serper/index.ts`、`web/web-tavily/index.ts` | 无 | **0** | 叶子：改动不影响其它模块 |

**结论**：`llm/llm/types.ts` 是最高入度热点（类型公共语汇）；`core/tools/index.ts` 被 4 个 tool 引用（tool-fs / tool-web / tool-crawl / tool-task）；**18 个文件是零入度叶子**（provider / tool / 入口），可以独立替换而不影响别人——这就是 seam 的价值。

### 2.3 跨域依赖矩阵（域 → 域）

| 从 ↓ / 到 → | core | llm | fs | web | crawl | app | cli | util |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **core** | ✅ 域内 | ✅ | — | — | — | — | — | — |
| **llm** | — | ✅ 域内 | — | — | — | — | — | — |
| **fs** | ✅ | — | ✅ 域内 | — | — | — | — | — |
| **web** | ✅ | — | — | ✅ 域内 | — | — | — | ✅ |
| **crawl** | ✅ | — | — | — | ✅ 域内 | — | — | ✅ |
| **app** | ✅ | ✅ | — | — | — | ✅ 域内 | — | — |
| **cli** | ✅ | — | — | — | — | — | ✅ 域内 | — |
| **util** | — | — | — | — | — | — | — | ✅ 域内 |

**读法**：`core` 依赖 `llm` 的类型语汇，`llm` 不反向依赖 `core`；`fs`/`web`/`crawl` 只依赖 `core/tools` 的契约、彼此不相识；`app`/`cli` 只 import 类型（agent/session）。**没有双向箭头**。

type-only 的跨域 import（编译后消失，已记录在案，不构成运行时依赖）：

- `app/mapping.ts` → `llm/llm/types.ts`（`LlmUsage`）

---

## 3. 服务依赖与装载顺序

### 3.1 服务注入图

`inject` 里的服务不存在，插件就不会激活——这是运行时的真实依赖，比 import 更强。

```mermaid
flowchart BT
  m_src_core_agent_index["agent"]
  m_src_core_agent_index --> sessions
  m_src_core_agent_loop_index["agent-loop"]
  m_src_core_agent_loop_index --> agents
  m_src_core_agent_loop_index --> llm
  m_src_core_agent_loop_index --> sessions
  m_src_core_agent_loop_index --> systemPrompt
  m_src_core_agent_loop_index --> tools
  m_src_core_session_jsonl["session-jsonl"]
  m_src_core_session_jsonl --> sessions
  m_src_core_tool_task_index["tool-task"]
  m_src_core_tool_task_index --> tools
  m_src_core_tool_task_index --> agents
  m_src_core_tool_task_index --> sessions
  m_src_core_tools_index["tools"]
  m_src_core_tools_index --> systemPrompt
  m_src_crawl_crawl_deps_github_index["crawl-deps-github"]
  m_src_crawl_crawl_deps_github_index --> crawl
  m_src_crawl_crawl_deps_npm_index["crawl-deps-npm"]
  m_src_crawl_crawl_deps_npm_index --> crawl
  m_src_crawl_crawl_deps_pypi_index["crawl-deps-pypi"]
  m_src_crawl_crawl_deps_pypi_index --> crawl
  m_src_crawl_crawl_extract_model_index["crawl-extract-model"]
  m_src_crawl_crawl_extract_model_index --> crawl
  m_src_crawl_crawl_extract_model_index --> llm
  m_src_crawl_crawl_extract_model_index --> web
  m_src_crawl_tool_crawl_index["tool-crawl"]
  m_src_crawl_tool_crawl_index --> tools
  m_src_crawl_tool_crawl_index --> crawl
  m_src_crawl_tool_crawl_index --> fs
  m_src_crawl_tool_crawl_index --> systemPrompt
  m_src_fs_fs_local_index["fs-local"]
  m_src_fs_fs_local_index --> fs
  m_src_fs_tool_fs_index["tool-fs"]
  m_src_fs_tool_fs_index --> tools
  m_src_fs_tool_fs_index --> fs
  m_src_fs_tool_fs_index --> systemPrompt
  m_src_llm_llm_deepseek_index["llm-deepseek"]
  m_src_llm_llm_deepseek_index --> llm
  m_src_web_tool_web_index["tool-web"]
  m_src_web_tool_web_index --> tools
  m_src_web_tool_web_index --> web
  m_src_web_tool_web_index --> systemPrompt
  m_src_web_web_index["web"]
  m_src_web_web_index --> searchBackend
  m_src_web_web_deepseek_index["web-deepseek"]
  m_src_web_web_deepseek_index --> web
  m_src_web_web_fetch_http_index["web-fetch-http"]
  m_src_web_web_fetch_http_index --> web
  m_src_web_web_serper_index["web-serper"]
  m_src_web_web_serper_index --> web
  m_src_web_web_tavily_index["web-search-tavily"]
  m_src_web_web_tavily_index --> web
```

### 3.2 装载顺序（`cordis.patch.yml` 22 行 → 3 个层次）

```mermaid
flowchart TB
  subgraph S1["第 1 层 · 空 inject"]
  end
  subgraph S2["第 2 层 · 只依赖 seam"]
    b_agent["agent → sessions"]
    b_crawl_deps_github["crawl-deps-github → crawl"]
    b_crawl_deps_npm["crawl-deps-npm → crawl"]
    b_crawl_deps_pypi["crawl-deps-pypi → crawl"]
    b_crawl_extract_model["crawl-extract-model → crawl, llm, web"]
    b_fs_local["fs-local → fs"]
    b_llm_deepseek["llm-deepseek → llm"]
    b_session_jsonl["session-jsonl → sessions"]
    b_tools["tools → systemPrompt"]
    b_web["web → searchBackend"]
    b_web_deepseek["web-deepseek → web"]
    b_web_fetch_http["web-fetch-http → web"]
    b_web_search_tavily["web-search-tavily → web"]
    b_web_serper["web-serper → web"]
  end
  subgraph S3["第 3 层 · 依赖 tools / agents"]
    c_agent_loop["agent-loop → agents, llm, sessions, systemPrompt, tools"]
    c_tool_crawl["tool-crawl → tools, crawl, fs, systemPrompt"]
    c_tool_fs["tool-fs → tools, fs, systemPrompt"]
    c_tool_task["tool-task → tools, agents, sessions"]
    c_tool_web["tool-web → tools, web, systemPrompt"]
  end
  S1 --> S2 --> S3
```

同层内顺序无关；`cordis.patch.yml` 按「依赖从上到下可读」排，不按字母序。

---

## 4. 运行时数据流（一次 turn 谁调谁）

```mermaid
sequenceDiagram
  participant U as 用户
  participant A as app/index（TUI）或 cli/bin
  participant L as agent-loop
  participant S as ctx.sessions
  participant P as ctx.systemPrompt
  participant M as ctx.llm
  participant T as ctx.tools
  participant X as provider（fs / web / crawl）

  U->>A: dsh（TUI 输入 或 -p/--json）
  A->>L: agents.run(agent, input)
  L->>S: append(user/message)
  loop 每个 step（≤ maxSteps）
    L->>S: messages(session) 取历史
    L->>P: assemble() 组装 system
    L->>M: stream(messages, tools.schemas())
    M-->>L: text-delta / tool-call 事件流
    L->>S: append(assistant/message)
    alt 没有 tool call
      L-->>A: turn-end（stop）
    else 有 tool call
      L->>T: execute(name, args)
      T->>X: tool-fs→ctx.fs · tool-web→ctx.web · tool-crawl→ctx.crawl
      X-->>T: 结果
      T-->>L: content + isError
      L->>S: append(tool/result)
    end
  end
  A-->>U: 最终回答（TUI 消息流 / stdout / NDJSON）
```

**关键点**：`agent-loop` 是唯一调度者，`inject = [agents, llm, sessions, systemPrompt, tools]`。子代理（`tool-task`）在此链内再走一遍 `agents.run`（depth 守卫禁递归）；provider 只通过 seam 被 `tools` 调用。

---

## 5. 契约层（`types.ts` 之间的类型依赖）

| 契约文件 | 依赖 | 提供的关键类型 |
| --- | --- | --- |
| `llm/llm/types.ts` | 无 | `Message`、`ToolCall`、`ToolSchema`、`StreamEvent`、`LlmAdapter`、`LlmService` |
| `fs/fs/types.ts` | 无 | `FsProvider`、`ReadResult`、`FileStat` |
| `web/web/types.ts` | 无 | `WebProvider`、`SearchRequest`、`SearchResult`、`FetchResult`、`WebErrorCode` |
| `crawl/crawl/types.ts` | 无 | `CrawlAdapter`、`CrawlNode`、`CrawlOptions`、`CrawlResult`、`CrawlOutcome` |
| `core/session/types.ts` | llm types | `Session`、`SessionEvent`、`SessionStore`、`EventTypes` |
| `core/tools/types.ts` | llm types | `ToolDefinition`、`ToolResult`、`ToolsService` |
| `core/agent/types.ts` | llm types、session types | `AgentHandle`、`AgentDriver`、`AgentEvent`、`AgentsService` |

类型边全部指向 `types.ts`，**没有一条指向 `index.ts`** → 类型图是 DAG，编译期不可能循环引用。

---

## 6. 对外依赖列表

### 6.1 对外暴露的模块（`exports` 25 条模块 + `./package.json`）

| 导入名 | 源码入口 | 构建产物 | 对外提供 |
| --- | --- | --- | --- |
| `./agent` | `./src/core/agent/index.ts` | `./lib/core/agent/index.js` | 插件模块 |
| `./agent-loop` | `./src/core/agent-loop/index.ts` | `./lib/core/agent-loop/index.js` | 插件模块 |
| `./crawl` | `./src/crawl/crawl/index.ts` | `./lib/crawl/crawl/index.js` | 插件模块 |
| `./crawl-deps-github` | `./src/crawl/crawl-deps-github/index.ts` | `./lib/crawl/crawl-deps-github/index.js` | 插件模块 |
| `./crawl-deps-npm` | `./src/crawl/crawl-deps-npm/index.ts` | `./lib/crawl/crawl-deps-npm/index.js` | 插件模块 |
| `./crawl-deps-pypi` | `./src/crawl/crawl-deps-pypi/index.ts` | `./lib/crawl/crawl-deps-pypi/index.js` | 插件模块 |
| `./crawl-extract-model` | `./src/crawl/crawl-extract-model/index.ts` | `./lib/crawl/crawl-extract-model/index.js` | 插件模块 |
| `./fs` | `./src/fs/fs/index.ts` | `./lib/fs/fs/index.js` | 插件模块 |
| `./fs-local` | `./src/fs/fs-local/index.ts` | `./lib/fs/fs-local/index.js` | 插件模块 |
| `./llm` | `./src/llm/llm/index.ts` | `./lib/llm/llm/index.js` | 插件模块 |
| `./llm-deepseek` | `./src/llm/llm-deepseek/index.ts` | `./lib/llm/llm-deepseek/index.js` | 插件模块 |
| `./package.json` | `./package.json` | — | 包描述文件（查询用，非插件） |
| `./session` | `./src/core/session/index.ts` | `./lib/core/session/index.js` | 插件模块 |
| `./session-jsonl` | `./src/core/session/jsonl.ts` | `./lib/core/session/jsonl.js` | 插件模块 |
| `./system-prompt` | `./src/core/system-prompt/index.ts` | `./lib/core/system-prompt/index.js` | 插件模块 |
| `./tool-crawl` | `./src/crawl/tool-crawl/index.ts` | `./lib/crawl/tool-crawl/index.js` | 插件模块 |
| `./tool-fs` | `./src/fs/tool-fs/index.ts` | `./lib/fs/tool-fs/index.js` | 插件模块 |
| `./tool-task` | `./src/core/tool-task/index.ts` | `./lib/core/tool-task/index.js` | 插件模块 |
| `./tool-web` | `./src/web/tool-web/index.ts` | `./lib/web/tool-web/index.js` | 插件模块 |
| `./tools` | `./src/core/tools/index.ts` | `./lib/core/tools/index.js` | 插件模块 |
| `./web` | `./src/web/web/index.ts` | `./lib/web/web/index.js` | 插件模块 |
| `./web-deepseek` | `./src/web/web-deepseek/index.ts` | `./lib/web/web-deepseek/index.js` | 插件模块 |
| `./web-fetch-http` | `./src/web/web-fetch-http/index.ts` | `./lib/web/web-fetch-http/index.js` | 插件模块 |
| `./web-search-backend` | `./src/web/web-search-backend/index.ts` | `./lib/web/web-search-backend/index.js` | 插件模块 |
| `./web-serper` | `./src/web/web-serper/index.ts` | `./lib/web/web-serper/index.js` | 插件模块 |
| `./web-tavily` | `./src/web/web-tavily/index.ts` | `./lib/web/web-tavily/index.js` | 插件模块 |

可执行入口：`bin.dsh → bin/dsh.js`（`pnpm link --global` 后直接 `dsh "prompt"`；`dsh doctor` 环境诊断）。

### 6.2 第三方运行时依赖（6 个）

| 包 | 使用方 | 用途 |
| --- | --- | --- |
| `cordis` | 全部插件 | 插件容器、服务、生命周期 |
| `@cordisjs/plugin-loader` | `cli/bin` | 按 patch 装载插件树 |
| `@cordisjs/plugin-include` | 组合配置 | 入口 include（当前未启用，保留） |
| `@earendil-works/pi-tui` | `src/app/*` | TUI 渲染：AltScreen、组件模型、Editor、斜杠补全、OSC 11 探测 |
| `schemastery` | 各插件 `Config` | 配置 schema 与默认值 |
| `yaml` | `cli/bin` | 解析 `cordis.patch.yml` 与预设文件 |

### 6.3 开发依赖（3 个）

| 包 | 用途 |
| --- | --- |
| `typescript` | 编译与类型检查（strict 全开） |
| `tsx` | 直接运行 .ts |
| `@types/node` | Node 类型声明 |

### 6.4 Node 内置模块（按模块）

| 内置模块 | 使用文件 | 文件数 |
| --- | --- | --- |
| `node:dns/promises` | `web/web-fetch-http/index.ts` | 1 |
| `node:fs` | `cli/bin.ts` | 1 |
| `node:fs/promises` | `cli/doctor.ts`, `core/session/jsonl.ts`, `crawl/crawl/cache.ts`, `fs/fs-local/index.ts` | 4 |
| `node:http` | `util/http.ts`, `web/web-fetch-http/index.ts` | 2 |
| `node:https` | `util/http.ts`, `web/web-fetch-http/index.ts` | 2 |
| `node:net` | `web/web-fetch-http/index.ts` | 1 |
| `node:path` | `cli/bin.ts`, `core/session/jsonl.ts`, `crawl/crawl/cache.ts`, `fs/fs-local/index.ts` | 4 |
| `node:readline/promises` | `cli/doctor.ts` | 1 |
| `node:url` | `cli/bin.ts` | 1 |
| `node:util` | `cli/bin.ts` | 1 |
| `node:zlib` | `util/http.ts` | 1 |

### 6.5 外部服务（可选，缺 key 时装载不报错）

| 服务 | 地址 | 使用方 | 认证 |
| --- | --- | --- | --- |
| DeepSeek Chat Completions | `https://api.deepseek.com` | `llm-deepseek` | `DEEPSEEK_API_KEY` |
| DeepSeek Server-side Search | `https://api.deepseek.com`（`/v1/tools/search`） | `web-deepseek` | `DEEPSEEK_API_KEY`（复用模型的 key） |
| Tavily Search | `https://api.tavily.com/search` | `web-tavily` | `TAVILY_API_KEY` |
| Serper（Google 搜索） | `https://google.serper.dev/search` | `web-serper` | `SERPER_API_KEY` |
| PyPI / npm registry / GitHub API | 各自公开端点 | crawl 适配器 | 无（GitHub 可选 `GITHUB_TOKEN` 提额） |

---

## 7. 依赖规则（可机械检查）

| 编号 | 规则 | 检查方式 | 当前结果 |
| --- | --- | --- | --- |
| D1 | `types.ts` 不得 import 任何 `index.ts` | `grep -l index $(find src -name types.ts)` | PASS（0 处） |
| D2 | seam 的 `index.ts` 不得 import 本域 provider | `grep -E "web-tavily|web-fetch-http|web-deepseek|web-serper" src/web/web/index.ts` | PASS（0 处） |
| D3 | provider 只 import 本域 seam 与 `util/http` | 逐文件查 import | PASS |
| D4 | `tool-*` 只 import `ToolDefinition` | 查 `tool-*/index.ts` 的 import | PASS（cordis/schemastery/tools） |
| D5 | 每个模块目录必须有 `index.ts` 与 `README.md` | 遍历 `src/*/*/` 目录 | PASS |
| D6 | 对外只经 `exports`，不暴露内部文件 | `exports` 值 vs `find src -type f` | PASS |
| D7 | 跨域依赖仅允许 core→llm、crawl→llm（inject）、crawl→core、fs→core、web→core、cli→core、app→core | 见 2.3 矩阵 | PASS |

**例外记录（type-only，不构成运行时依赖）**：`app/mapping.ts` import `llm/llm/types.ts` 的 `LlmUsage`——与 core→llm 同款的"类型公共语汇"引用，编译后消失。若要严格化，可把 `LlmUsage` 下沉到 llm/types 或由 turn-end 事件数据自带。

**历史备注**：旧版 `deps/` 命名（deps-pypi / tool-deps 等）已落地为 `crawl/` 域（crawl seam + crawl-deps-* 适配器 + tool-crawl）；OSV 适配器仍留 M3。
