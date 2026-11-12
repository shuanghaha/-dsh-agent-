# crawl/tool-crawl — crawl_seed 模型工具

把 `ctx.crawl` 的遍历能力包成模型可调用的工具：参数校验交给 `ctx.tools`，全量结果落盘、摘要返回给模型。

> 设计原则：**全量落盘、摘要回话**。28 个节点的 JSON 会撑爆模型上下文，摘要（节点数/核验数/冲突清单/错误列表）才是模型需要的。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 118 | `summarize` / `toJsonl` 纯函数 + `createTool`（crawl_seed 定义与执行）+ Cordis 装配（注册工具 + 注册提示词段） |

## 模块内部关系

```mermaid
flowchart LR
  tool["createTool<br/>ToolDefinition"]
  walk["ctx.crawl.walk"]
  fs["ctx.fs.write<br/>nodes.jsonl"]
  sum["summarize / toJsonl<br/>纯函数"]

  tool --> walk
  tool --> fs
  tool --> sum
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `core/tools` | 代码 · type-only | `ToolDefinition`（**tool 只 import 工具契约**，AGENTS.md 规则 5） |
| `crawl/crawl` | inject `crawl` | `ctx.crawl.walk` |
| `fs/fs` | inject `fs` | `ctx.fs.write` |
| `core/system-prompt` | inject `systemPrompt` | `ctx.systemPrompt.section` |

**下游（依赖本模块）**

无——`cordis.patch.yml` 装载后由模型经 `ctx.tools.execute` 调用。

## 职责

- 暴露 `crawl_seed` 工具：`seed: string[]`（必填）、`depth`（0-5，默认 2）、`maxNodes`（1-500，默认 100）、`source`（`pypi` | `npm`，默认 pypi）
- 以 `adapters: [source, 'github']` 发起遍历（主源 + GitHub 核验成对出现）
- 把 `records` 写成 JSONL 到 `.local/crawl/<时间戳>.jsonl`
- 生成摘要：节点数（adapter/model 分列）、`verifiedBy>=2` 数量、冲突节点清单、失败节点、落盘路径
- 在 system prompt 里注册一句工具说明

## 不负责

- 不实现遍历逻辑（`crawl` 引擎的事）
- 不解析任何数据源（适配器的事）
- 不做结果分析（模型拿到摘要后自己判断）

## 契约

- 工具名：`crawl_seed`
- 返回：`{ content: string }`——摘要文本 + `written: <path>`
- `Config`：`seed`（是否注册，默认 true）、`maxConflicts`（摘要里列出的冲突上限，默认 5）

## 使用示例

模型视角的实际调用（CLI 真实运行记录）：

```
用户: 查 requests 的依赖树 depth 1，告我哪些包 license 冲突
[tool] crawl_seed { "seed": ["requests"], "depth": 1, "source": "pypi" }
→ nodes: 5（adapter 5，model 0；visited 5，failed 0，truncated false）
  verifiedBy>=2: 5
  conflicts: 3
  - idna: license
  - urllib3: license
  - certifi: license
  written: .local/crawl/2026-11-09T07-20-40-091Z.jsonl
```

之后模型通常会调 `read` 读 jsonl，再输出依赖树与分析。

## 注意事项

- **`source` 参数是必须的**：pypi 与 npm 都是 `primary` 适配器，同时注册时引擎会取第一个；工具内部显式传 `adapters: [source, 'github']` 避免歧义
- **npm 树很大**（express 一层 28 个依赖）：模型自行决定 depth/maxNodes，一般先 depth 1 再深入
- 摘要里 model 数量非零时会附「⚠ model 提取的结果不可复现，不应计入主数据集」
- 写盘路径固定在 `.local/crawl/`（工作区内），不进 git
