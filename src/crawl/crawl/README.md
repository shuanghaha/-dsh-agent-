# crawl/crawl — 定向遍历契约与引擎

「给种子与规则，按可控策略遍历数据关系并落盘」的 seam 与默认实现：队列、去重、深度与数量上限、同域限速、失败不中断、落盘缓存、多源合并。

> 适配器负责「一个节点怎么解析」，本模块负责「按什么顺序、走多深、走多少个、能不能复用上次结果」。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `types.ts` | 84 | 叶子契约：`CrawlNode`、`CrawlAdapter`、`CrawlOutcome`、`CrawlOptions`、`CrawlResult`、`CrawlService` |
| `merge.ts` | 82 | 多源合并纯函数：补齐缺失、冲突标记（`conflicts`）、失败源不计入 `verifiedBy` |
| `cache.ts` | 50 | 落盘缓存：`sanitizeKey` / `entryPath` / `readEntry`（TTL、损坏当未命中）/ `writeEntry` |
| `index.ts` | 234 | `ctx.crawl` 服务与遍历主循环 `walkWith` |

## 模块内部关系

```mermaid
flowchart LR
  types["types.ts<br/>叶子契约 84 行"]
  merge["merge.ts<br/>合并纯函数 82 行"]
  cache["cache.ts<br/>落盘缓存 50 行"]
  index["index.ts<br/>引擎 234 行"]

  index -->|mergeRecords| merge
  index -->|readEntry / writeEntry| cache
  index -.->|契约| types
  merge -.->|Contribution| types
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 说明 |
| --- | --- | --- |
| `node:fs/promises`、`node:path` | 代码 | 仅 `cache.ts` 读写缓存文件 |
| `schemastery` | 代码 | `Config` schema（cacheDir / cacheTtlMs） |
| `cordis` | 代码 | `ctx.provide` |

**下游（依赖本模块）**

| 使用方 | 形式 | 引用符号 |
| --- | --- | --- |
| `crawl/crawl-deps-pypi` 等 4 个适配器 | inject `crawl` | `CrawlAdapter` 契约、注册入口 |
| `crawl/tool-crawl` | inject `crawl` | `ctx.crawl.walk()` |

## 职责

- 维护待处理队列（BFS）与 `visited` 去重集合
- 深度（`maxDepth`，种子为第 0 层）与数量（`maxNodes`，超出截断并标记）控制
- 同域限速（两次展开之间 `sleep(minIntervalMs)`，默认 1000ms）
- 主源缓存：未命中才请求，命中则复用 `record` 与 `children`
- 核验方派发（`verify`）：单个核验失败不影响主记录
- 多源合并（调 `mergeRecords`）：主源 `verifiedBy` 起始、核验方补字段
- 失败也落盘：`error` 非空的节点保留，不静默丢弃
- 结果确定性：`records` 按发现顺序排列

## 不负责

- 不知道任何具体数据源（PyPI/npm/GitHub 的解析全部在适配器）
- 不做健康度评分或风险判断（PRD 非目标）
- 不做并发池（shortcut: 串行遍历满足限速要求，20 节点约 40–60s；并发留 M2 之后）
- 不处理 HTML/网页语义（那是 `crawl-extract-model` 与 `web` 域的事）

## 契约

- 服务：`ctx.crawl`
- 方法：`use(adapter)`（返回 disposer）/ `adapters()` / `walk(options)`
- 关键类型：
  - `CrawlAdapter`：`name` / `primary?` / `key(node)` / `expand(node, options)`
  - `CrawlOptions`：`seed` / `maxDepth` / `maxNodes` / `minIntervalMs` / `adapters` / `signal`
  - `CrawlResult`：`records` / `truncated` / `visited` / `failed` / `cached`
  - `CrawlExpandOptions`：`signal?` / `context?`（主源已采字段，核验方用来定位，如 `repoUrl`）

## 使用示例

```ts
// 注册一个假适配器（真实适配器见 crawl-deps-*）
ctx.crawl.use({
  name: 'fake',
  primary: true,
  key: (node) => node.label.toLowerCase(),
  async expand(node) {
    return {
      record: { package: node.label, license: 'MIT' },
      children: node.label === 'a' ? [{ label: 'b' }, { label: 'c' }] : [],
      extractedBy: 'adapter',
    }
  },
})

const result = await ctx.crawl.walk({
  seed: [{ label: 'a' }],
  maxDepth: 1,
  maxNodes: 100,
  minIntervalMs: 0,
  adapters: ['fake'],
})
// result.records → [{ package: 'a', ... }, { package: 'b', ... }, { package: 'c', ... }]
```

## 注意事项

- **去重键由适配器提供**：不同源身份规则不同（PyPI 包名要规范化，URL 要去 query），引擎不该知道这些
- **缓存条目必须存 `children`**：命中后还要继续往下遍历，只存 record 会走不下去
- **缓存一切异常都当未命中**：文件不存在、JSON 损坏、超期一律返回 `null` 重新请求，绝不因缓存问题让遍历失败
- **单源不算核验**：`verifiedBy` 只有主源时视为「未核验」；核验失败的源只留在 `sources` 里备查（曾因先 push 后判 error 导致谎报双源，已修）
- **冲突不覆盖**：多源同字段不一致时记入 `conflicts` 并在 `sources` 保留各源原值，取值按权威源（Python 包以 PyPI 为准）
- `Config.cacheDir` 默认 `.local/crawl-cache`，测试必须用 `mkdtemp` 隔离（曾因共享目录导致用例间命中彼此缓存）
