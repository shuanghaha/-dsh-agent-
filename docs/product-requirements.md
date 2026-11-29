# dsh-mini 产品需求文档（PRD）

> 版本：1.0　日期：2026-11-09　状态：产品线已实现，业务线待开发
> 上游参考：DeepSeek-Harness（agent-harness）、Cordis 插件体系
> 本文替代 `docs/archive/product-requirements-anime.md`（动漫数据资产项目已终止）

## 1. 产品概述

**一句话**：一个基于极简 Cordis agent harness 的**定向遍历（爬虫）agent**——输入种子与遍历规则，输出结构化数据集。

**产品形态**：

| 形态 | 说明 |
| --- | --- |
| CLI | TUI（默认，TTY 下进入）、`-p "任务"`（one-shot）、管道输入、`--json`（NDJSON 事件流） |
| 库 | 25 个模块、26 条 exports，以 `dsh-mini/<模块>` 暴露，可被其他项目引用 |
| 组合 | 全部能力是 Cordis 插件：`cordis.patch.yml` 为默认组合，`--preset` 换整套、`--patch` 叠加覆盖、`--dump-config` 打印装配结果 |

**当前状态**：harness、爬虫域、Web 域与 TUI 壳层均已实现并通过验证（25 个模块、48 个源文件、6795 行、171 个测试全过、26 条 exports（25 个模块 + ./package.json））。爬虫域支持 **PyPI + npm + GitHub 三源采集与交叉核验**、落盘缓存与可复现输出；Web 域支持 **DeepSeek 搜索/抓取 + Tavily + Serper 三级搜索链 failover**（引擎模块 `web-search-backend` 支持可选自适应调序）；新增**单层子代理（task 工具）**用于任务级并行；TUI 壳层（`src/app`）提供斜杠命令入口、按 schema 渲染的工具行、`NO_COLOR` 与双主题；CLI 另有 `--json` 事件流供脚本消费。OSV 适配器留 M3。

## 2. 背景与问题

**已解决的问题**：上游 DeepSeek-Harness 规模庞大（数十个包、数十万行），不适合作为课程项目的起点。本项目用最小实现保留了它的核心闭环与结构约定（seam / provider / consumer、事件日志驱动、插件化组合），并在 2710 行内跑通。

**待解决的问题**：需要一份**结构化、可复现**的依赖数据，用于后续分析。现有手段都不合适：

| 手段 | 问题 |
| --- | --- |
| 手工整理 | 30+ 个包、上百个节点，人工不可行且易错 |
| 通用深爬（顺网页链接） | 目标站点多禁止（robots）、结果不可复现、无法控制深度 |
| 直接读 `pip freeze` | 只有本机已装版本，没有依赖关系与元数据 |

**结论**：需要一套**可控的定向遍历**——遍历对象是数据关系（依赖图），不是网页链接；每个数据源的解析规则隔离在适配器里。

### 2.1 与上游 PRD 的关系（采集对象的特化）

上游 PRD 的定位是「面向深度网络信息获取与事件逻辑归因」，采集对象为新闻网站与公开网页。本项目将其**特化**为软件供应链：

| 上游 PRD | 本项目 | 保留了什么 |
| --- | --- | --- |
| 大量网站并发采集 | 4 个公开 API 并发采集（PyPI / npm / GitHub / OSV） | 多源 + 并发 |
| 交叉核验 | 同一字段多源比对，冲突显式标记 `conflicts` | 核验机制 |
| 数据清理与分析（清洗、去重、整合） | 包名规范化去重、extra 过滤、字段提取 | 清洗链路 |
| 事件溯源与因果推理 | **不做**（不在本期） | — |
| 数据资产 / 报表 | `nodes.jsonl` + 数据字典 + 来源清单 | 资产形态 |

**特化的理由**：数据源是公开只读 API（合规零风险）；对象关系有限且可复现（依赖图）；字段可机械核验（license / maintainers / 发布时间在多个源上可对比）。

## 3. 目标与非目标

### 3.1 产品目标

| # | 目标 | 验收方式 | 状态 |
| --- | --- | --- | --- |
| G1 | 最小闭环：一次 turn 从输入到回答，期间可调工具 | CLI 端到端测试 | ✅ 已达成 |
| G2 | 可组合：所有能力是 Cordis 插件，可按 patch 增删 | 契约测试、替换 provider 测试 | ✅ 已达成 |
| G3 | 可信边界：路径、私网、密钥、不可信内容有默认防护 | 安全测试与代码审查 | ✅ 已达成 |
| G4 | 可验证：类型严格、测试可独立运行 | `tsc` 与 `node:test`（35 用例） | ✅ 已达成 |
| G5 | 定向遍历：给种子与规则，按可控策略遍历并落盘 | `requests` 深度 2 得到 5 节点；`pandas` 的 `tzdata` 去重后只记一次 | 待开发 |
| G6 | **多源交叉核验**：≥2 个源对同一事实比对，不一致显式标记 | 至少一个节点 `verifiedBy` 含 ≥2 源；冲突能被 `conflicts` 标记 | 待开发 |
| G7 | 可复现：同输入 + 同缓存 = 同输出 | 两次运行 `diff` 为空 | 待开发 |
| G8 | 可插拔解析：解析逻辑隔离在适配器，新增源不改引擎 | 新增适配器 ≤100 行 | 待开发 |

### 3.2 非目标

- **不做评分/健康度判断**：只采集事实，不判断"好坏"（评分属于下游分析）
- **不做通用深爬**：不跟随网页超链接；遍历对象是数据关系
- **不做实时监控**：一次性采集，不做定时增量
- **不做 Web UI**：CLI 与文件产出足够
- **不做分布式**：单机单进程
- **不做深层子代理编排**：v1 支持**单层**子代理（`task` 工具，子代理不能再派生），不做 scope 权限隔离与多级派生
- **不做登录态采集**：只访问公开只读接口

## 4. 用户与场景

### 4.1 用户角色

| 角色 | 需求 |
| --- | --- |
| 学习者 | 通过读代码理解 agent harness 的最小闭环与插件化设计 |
| 二次开发者 | 复用模块、替换 provider、新增适配器 |
| 数据使用者 | 拿到 `nodes.jsonl` 做后续分析 |

### 4.2 核心场景

| # | 场景 | 输入 → 输出 | 状态 |
| --- | --- | --- | --- |
| S1 | 本地问答 | `dsh-mini "解释 README"` → 回答 | ✅ |
| S2 | 文件操作 | 模型调用 read/write/edit | ✅ |
| S3 | 联网检索 | 模型调用 web_search / web_fetch | ✅ |
| S4 | 会话续聊 | `--session work` → 重放历史 | ✅ |
| S5 | 采集依赖树 | `crawl_seed("requests", depth=2)` → 节点列表 | 待开发 |
| S6 | 产出数据集 | 遍历结果 → `nodes.jsonl` | 待开发 |
| S7 | 新增数据源 | 写一个适配器（`key` + `expand`） | 待开发 |
| S8 | 复现采集 | 同规则重跑 → 命中缓存 → 结果一致 | 待开发 |

## 5. 功能需求

### 5.1 基础设施能力（已实现）

| # | 需求 | 实现位置 |
| --- | --- | --- |
| FR-01 | CLI：one-shot / REPL / stdin，`--patch` `--session` | `cli/bin.ts` |
| FR-02 | 模型适配：DeepSeek Chat Completions（SSE 流式） | `llm/llm-deepseek` |
| FR-03 | 工具注册与执行：schema 投影、JSON Schema 子集校验、失败归一化 | `core/tools` |
| FR-04 | 文件工具：read / write / edit | `fs/tool-fs` |
| FR-05 | 文件系统 seam：root 约束、symlink 拒绝、编码检测 | `fs/fs` + `fs/fs-local` |
| FR-06 | Web 能力：搜索与抓取，**DeepSeek（主力，服务端代抓）→ Tavily → Serper 三级 failover；可选按近期健康度自适应调序（默认关闭）**；直抓路径含 SSRF 防护 + HTML→markdown | `web/web` + 4 provider + `tool-web` |
| FR-07 | 会话：追加式事件日志、消息投影、JSONL 持久化 | `core/session` |
| FR-08 | 组合：`cordis.patch.yml` 14 行插件组合、loader 解析 | `cli/bin` + patch |
| FR-09 | 提示词装配：persona + 插件注册段 + runtime context | `core/system-prompt` |
| FR-10 | Agent 循环：turn/step、工具派发、取消传播 | `core/agent` + `core/agent-loop` |
| FR-11 | JSON HTTP 客户端：gzip、IPv4 优先、超时重试、重定向跟随 | `src/util/http.ts` |
| FR-12 | DeepSeek 搜索/抓取 provider：服务端代抓，绕开本机网络出口限制；复用 DEEPSEEK_API_KEY | `web/web-deepseek` |
| FR-13 | 搜索/抓取 provider 自动 failover：主通道失败切换下一个，全部失败抛最后错误 | `web/web/index.ts` |
| FR-14 | 单层子代理：`task` 工具派生新 Agent（新 session 隔离）执行子任务并回传摘要，深度守卫防递归 | `core/tool-task` |

### 5.2 爬虫能力（本期）

| # | 需求 | 说明 | 优先级 |
| --- | --- | --- | --- |
| CR-01 | 种子与规则输入 | `seed: string[]`、`maxDepth`、`maxNodes` | P0 |
| CR-02 | 遍历引擎 | 待处理队列、去重、深度/数量上限、同域限速、失败不中断 | P0 |
| CR-03 | 适配器接口 | `key(node)` 归一化去重键；`expand(node)` → 子节点 | P0 |
| CR-04 | PyPI 适配器 | 读 `pypi.org/pypi/<name>/json`，提取 8 字段 + 依赖列表（过滤 extra） | P0 |
| CR-05 | 结构化落盘 | `nodes.jsonl`，一行一节点 | P0 |
| CR-06 | 缓存 | 落盘缓存，TTL 24h，命中则不发请求 | P1 |
| CR-07 | 模型兜底 | 无适配器时用 `ctx.llm` 提取，结果标记 `extractedBy: "model"` | P1 |
| CR-08 | 模型工具 | `crawl_seed` / `crawl_status` / `crawl_report` | P1 |
| CR-09 | npm 适配器 | 读 `registry.npmjs.org/<name>`，`time` 排除 `created`/`modified` | P0 |
| CR-10 | GitHub 适配器 | 读 `api.github.com/repos/<owner>/<repo>` 与 `/contributors`，补 license、维护者、最后提交 | P0 |
| CR-11 | 交叉核验 | 同一节点的 `license` / `maintainers` / `lastRelease` 多源比对；不一致写入 `conflicts`，不静默覆盖 | P0 |
| CR-12 | OSV 适配器 | 读 `api.osv.dev/v1/query`，补漏洞计数（只记录，不做评分） | P1 |

## 6. 数据契约

### 6.1 节点字段（`nodes.jsonl` 每行）

| 字段 | 类型 | 来源 | 说明 |
| --- | --- | --- | --- |
| `package` | string | 输入/上游依赖 | 规范化包名（`[-_.]+` → `-`，小写） |
| `version` | string | `info.version` | 采集时的最新版本 |
| `license` | string \| null | `info.license` | SPDX 标识；缺失记 null |
| `maintainers` | number | `info.maintainer_email` | 数 `<` 的个数（`maintainer` 字段常为 null） |
| `lastRelease` | string \| null | `releases[*][*].upload_time` 的 max | ISO 8601 |
| `deps` | string[] | `info.requires_dist` | 过滤 `extra ==` 后取包名并规范化 |
| `sourceUrl` | string | 请求地址 | 可追溯 |
| `fetchedAt` | string | 采集时刻 | ISO 8601 带时区 |
| `verifiedBy` | string[] | 参与核验的源 | 如 `["pypi","github"]`；单源时为 1 个 |
| `conflicts` | string[] | 多源不一致的字段名 | 如 `["license"]`；无冲突为空数组 |
| `sources` | object | 各源原始取值 | `{ "pypi": {...}, "github": {...} }`，只存参与核验的字段 |
| `extractedBy` | `"adapter"` \| `"model"` | 采集方式 | **模型兜底时必须为 `"model"`** |
| `error` | string \| null | 失败原因 | 失败节点也落盘，便于复现 |

### 6.2 不可妥协的规则

1. **可复现**：同输入 + 同缓存 ⇒ 字段值逐字节相同（`fetchedAt` 除外，按采集批次记录）。
2. **模型结果隔离**：`extractedBy: "model"` 的节点**默认不计入主数据集统计**，必须显式开启才纳入。
3. **去重键**：包名规范化后的字符串；同一包的不同版本视为同一节点（本期只取最新）。
4. **失败也要落盘**：`error` 非空的节点保留，不允许静默丢弃。
5. **核验优先于取值**：同一字段多源不一致时，按「权威源」取值（Python 包以 PyPI 为准、npm 包以 registry 为准），同时把不一致写入 `conflicts` 并在 `sources` 中保留各源原值——**不静默覆盖，不让读者以为只有一种说法**。
6. **单源不算核验**：`verifiedBy` 只有一个源时，视为「未核验」，统计时区分「已核验 / 未核验」两组。

## 7. 非功能需求

| # | 类别 | 要求 | 现状 |
| --- | --- | --- | --- |
| NFR-01 | 性能 | 单节点采集 ≤2s；100 节点（8 并发）≤30s | 实测 PyPI 1279ms、OSV 1075ms |
| NFR-02 | 可靠性 | 单节点失败不中断遍历；重试 2 次（400/800ms 退避） | 已实现（util/http） |
| NFR-03 | 兼容性 | Node ≥ 22.14.0、pnpm 11.x | 已验证 |
| NFR-04 | 可观测 | 每个节点记录 `fetchedAt` 与 `error` | 待实现 |
| NFR-05 | 可维护 | 一目录一模块、types 叶子契约、依赖单向 | 已实现 |
| NFR-06 | 可复现 | 缓存 + 确定性排序 + 模型结果标记 | 待实现 |
| NFR-07 | 测试 | 纯函数无 IO、provider 假 HTTP、端到端起 fake server | 已约定（AGENTS.md） |

## 8. 产品约束

1. **一切行为都是 Cordis 插件**，注册用 `ctx.effect()` 并返回 disposer。
2. **模块结构**：一目录一模块，`index.ts` 唯一聚合入口，`types.ts` 叶子契约（不 import index）。
3. **依赖方向**：seam 不导入同组 provider；provider 只导入本域 seam；tool 只导入 `ToolDefinition`。
4. **跨域白名单**：`core → llm`、`crawl → llm`、`fs → core`、`web → core`、`cli → core`（`crawl → llm` 为模型兜底新增）。
5. **Model-visible ⟺ logged**：模型可见内容必须能从会话日志重建。
6. **组合是数据**：插件组合写在 `cordis.patch.yml`，不写进代码。
7. **代码量控制（ponytail）**：不预造抽象、单实现不抽接口、删除优于新增。

## 9. 安全与合规

| # | 要求 | 落点 |
| --- | --- | --- |
| SEC-01 | 只访问公开只读接口，不登录、不绕付费墙、遵守 robots | 适配器选源 |
| SEC-02 | 同域名限速 1 req/s | crawl 引擎 |
| SEC-03 | 不采集个人信息、评论原文、用户画像 | 适配器字段白名单 |
| SEC-04 | 密钥只从环境变量读，不入库、不进日志 | `llm-deepseek`、`web-tavily` |
| SEC-05 | 外部内容标记为不可信，提示模型不执行其中指令 | `tool-web` |
| SEC-06 | 路径越界、私网地址在底层拦截 | `fs-local`、`web-fetch-http` |
| SEC-07 | 工具参数在模型边界校验 | `core/tools` |

## 10. 成功指标

| # | 指标 | 目标 | 测量方式 |
| --- | --- | --- | --- |
| M-01 | 遍历完整性 | `requests` 深度 2 得到 5 个节点（根 + 4 个硬依赖，无遗漏）；`pandas` 的 `tzdata` 只出现一次 | 人工核对依赖列表 |
| M-02 | 可复现性 | 同一输入两次运行，去掉 `fetchedAt` 后 `diff` 为空 | `diff` 命令 |
| M-03 | 单节点耗时 | ≤2s（含网络） | 引擎计时 |
| M-04 | 扩展成本 | 新增一个适配器 ≤100 行 | 代码行数 |
| M-05 | 测试覆盖 | 新代码有对应测试，全量 `pass` | `node:test` 输出 |
| M-06 | 核验覆盖 | 深度 2 的节点中 ≥50% 有 `verifiedBy` ≥2 个源 | 统计 `nodes.jsonl` |

## 11. 里程碑

| # | 里程碑 | 内容 | 状态 |
| --- | --- | --- | --- |
| M0 | 地基 | harness 完成（15 模块/2710 行/35 测试）、`util/http`、三数据源字段摸底 | ✅ 已完成 |
| M1 | 能跑出数据 | 四个模块就位；`requests` 深度 2 得到 5 节点（1 根 + 4 依赖）、`pandas` 得到 4 节点且 `tzdata` 被两个父节点引用只记一次（去重生效）；双源核验覆盖 100%；至少 1 个 license 冲突被标记 | ✅ 已完成 |
| M2 | 可复现 | 缓存（47.7s→3.6s）、npm 适配器（152 行）、模型兜底（`extractedBy: model`）、两次运行排除 `fetchedAt` 后逐字节相同；另完成 DeepSeek 搜索/抓取、provider failover、单层子代理（task） | ✅ 已完成（OSV 留 M3） |
| M3 | 扩展 | 更多适配器、`docs/<域>/<文件>.md` 文件级文档 | v2 |

## 12. 风险与开放问题

| # | 类型 | 风险 | 缓解 |
| --- | --- | --- | --- |
| R1 | 外部 | PyPI / OSV 接口改版或限流 | 缓存 + 字段缺失记 null 不崩 |
| R2 | 数据 | 依赖树爆炸（热门包一层几十个） | `maxNodes=100` 截断并标记 `truncated` |
| R3 | 质量 | 模型兜底结果不可复现 | `extractedBy: "model"` 标记，默认不进主数据集 |
| R4 | 语义 | 包名规范化歧义（`charset_normalizer` vs `charset-normalizer`） | 统一 `[-_.]+` → `-` + 小写 |
| R5 | 环境 | 服务器 DNS 只回 IPv6 | `httpJson` 强制 `family: 4` |
| R6 | 合规 | 目标站点禁止爬取 | 只用公开 API；不跟随网页链接 |
| R7 | 外部 | GitHub 未认证限流（60 req/h） | 支持可选 token；超限跳过并记 `error` |
| R8 | 数据 | 多源字段口径不同（`Apache-2.0` vs `Apache License 2.0`） | 规范化后比对，仍不一致则记 `conflicts` 并保留原值 |

**开放问题**（需在 M1 前定）：

| # | 问题 | 建议默认 |
| --- | --- | --- |
| Q1 | 缓存存放位置与格式 | `.local/cache/<源>/<key>.json`，TTL 24h |
| Q2 | 是否支持 `requirements.txt` 作为多包种子 | v2 支持，v1 只接受包名数组 |
| Q3 | 遍历结果是否需要同时输出 CSV | 不需要，JSONL 可一行命令转换 |

## 附录：术语

| 术语 | 含义 |
| --- | --- |
| 定向遍历 | 按数据关系（依赖图）逐层展开，不跟随网页链接 |
| 适配器 | 描述"某数据源如何解析"的插件，提供 `key` 与 `expand` |
| 种子 | 遍历起点（包名数组） |
| 节点 | 遍历中的一个数据单元（一个包） |
| 模型兜底 | 无适配器时用 `ctx.llm` 提取，结果标记 `extractedBy: "model"` |
