# crawl/crawl-extract-model — 模型兜底适配器

没有专用适配器时，用 `ctx.web.fetch` 抓页面、`ctx.llm.stream` 提取结构化字段。结果**必须**带 `extractedBy: "model"` 标记。

> 定位：兜底，不是主力。同一页面两次提取可能不同，因此**不能当作可复现数据源**，默认不参与遍历（patch 里不装，`walk({ adapters: ['model'] })` 显式指定才用）。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 125 | `parseModelJson` / `normalizeExtraction` 纯函数 + `createAdapter`（web 抓取 → 模型提取 → 规范化）+ Cordis 装配 |

## 模块内部关系

```mermaid
flowchart LR
  web["ctx.web.fetch<br/>抓页面正文"]
  llm["ctx.llm.stream<br/>模型提取 JSON"]
  pure["parseModelJson<br/>normalizeExtraction"]
  adapter["createAdapter"]

  adapter --> web
  adapter --> llm
  llm --> pure
  adapter -->|组装 outcome| pure
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `crawl/crawl/types.ts` | 代码 · type-only | `CrawlAdapter`、`CrawlNode`、`CrawlOutcome` |
| `crawl/crawl/index.ts` | inject `crawl` | `ctx.crawl.use` |
| `llm/llm` | inject `llm` | `ctx.llm.stream`（**跨域 `crawl → llm`，AGENTS.md 白名单已记录理由**） |
| `web/web` | inject `web` | `ctx.web.fetch` |

**下游（依赖本模块）**

无。

## 职责

- 把节点 label 变成 URL（`http(s)://` 开头直接用，否则按 PyPI 项目页拼）
- 抓正文并截断到 `maxChars`（默认 4000），喂给模型
- 要求模型只输出 JSON，解析失败、缺字段都归一化为 null / 空数组
- 依赖列表规范化（小写、`[-_.]+` → `-`、去重）后作为 `children`
- 标记 `extractedBy: 'model'` 并附 `sourceUrl` / `fetchedAt`

## 不负责

- 不保证可复现（模型输出天然不稳定）
- 不进入默认组合（patch 不装它）
- 不做字段级校验以外的事实核查（提取结果可信度由调用方标注使用）

## 契约

- 导出适配器 `name: 'model'`、`primary: true`（作为「没有别的源」时的主源）
- `key(node)` = label 小写
- `Config`：`maxChars`（默认 4000）、`timeoutMs`（默认 30000）
- 需要环境：`DEEPSEEK_API_KEY`（经 `llm-deepseek` 生效）

## 使用示例

```ts
// patch 不装它；运行时显式指定
const result = await ctx.crawl.walk({
  seed: [{ label: 'some-unknown-site.com/pkg' }],
  adapters: ['model'],
  maxDepth: 0,
})
// result.records[0].extractedBy === 'model'
// 摘要层会输出：⚠ model 提取的结果不可复现，不应计入主数据集
```

## 注意事项

- **`parseModelJson` 容忍三种形态**：裸 JSON、```json 代码块、前后带说明文字；完全无 JSON 则抛错（引擎记为 error 节点）
- **`normalizeExtraction` 只保留契约字段**（package/version/license/maintainers/lastRelease/deps/repoUrl），模型幻觉出的多余字段一律丢弃——这是对模型输出的最小信任原则
- **依赖规范化与 PyPI 同规则**，方便并入同一棵树
- PRD 第 6 章规则：`extractedBy: "model"` 的节点默认不计入主数据集统计
