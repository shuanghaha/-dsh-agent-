# crawl/crawl-deps-github — GitHub 核验适配器（核验方）

用 GitHub REST API 对主源已采的节点补字段：license、stars、最后推送时间、是否归档。`primary` 缺省（false）——它返回的 `children` 永远为空，不参与遍历决策。

> 定位：核验方，不是采集方。字段口径与主源不同（如 `lastPush` ≠ `lastRelease`），只有能对齐的字段（`license`）参与比对。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 94 | `parseRepo` / `toRecord` 纯函数 + `createProvider` 式 `createAdapter` + Cordis 装配 |

## 模块内部关系

```mermaid
flowchart LR
  pure["parseRepo / toRecord<br/>纯函数"]
  adapter["createAdapter<br/>CrawlAdapter（核验）"]
  http["util/http<br/>httpJson"]

  adapter -->|解析| pure
  adapter -->|请求仓库元数据| http
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `crawl/crawl/types.ts` | 代码 · type-only | `CrawlAdapter`、`CrawlNode`、`CrawlOutcome` |
| `crawl/crawl/index.ts` | inject `crawl` | `ctx.crawl.use` |
| `src/util/http.ts` | 代码 | `httpJson` |
| `process.env` | 代码 | 可选 token（`GITHUB_TOKEN`） |

**下游（依赖本模块）**

无。

## 职责

- 从 `options.context.repoUrl`（主源记录里由 PyPI/npm 适配器提取）解析 `owner/repo`
- 请求 `GET /repos/<owner>/<repo>`，返回 `license`（SPDX）、`stars`、`lastPush`、`archived`
- 与主源同名字段（`license`）参与 `mergeRecords` 的冲突比对
- 支持可选 token：`Config.tokenEnv`（默认 `GITHUB_TOKEN`），认证后额度 60/h → 5000/h

## 不负责

- 不决定子节点（`children` 恒为空）
- 不获取贡献者列表（PRD CR-10 的 `/contributors` 部分，v2）
- 不对 license 做规范化判断（口径差异由 `merge.ts` 的宽松比较 + `conflicts` 处理）

## 契约

- 导出适配器 `name: 'github'`、无 `primary`
- `key(node)` = 包名小写（仅形式要求，核验路径不走去重）
- `expand` 依赖 `options.context.repoUrl`——**必须与主源适配器成对使用**
- `Config`：`endpoint` / `tokenEnv` / `timeoutMs`

## 使用示例

```ts
const adapter = createAdapter({ endpoint: 'https://api.github.com', tokenEnv: 'GITHUB_TOKEN', timeoutMs: 20000 })

const outcome = await adapter.expand(
  { label: 'requests' },
  { context: { repoUrl: 'https://github.com/psf/requests' } },
)
// outcome.record ≈ { license: 'Apache-2.0', stars: 54732, lastPush: '2026-11-02T16:55:12Z', archived: false }

const skipped = await adapter.expand({ label: 'x' }, { context: {} })
// skipped.record → {}   ← 没有 repoUrl：该源不可用，返回空记录，不产生冲突
```

## 注意事项

- **没有 `repoUrl` 就返回空记录**：空记录在合并层只留 `sources` 痕迹，不影响 `verifiedBy`
- **核验失败不算「核验过」**：请求抛错时引擎把 `{ error }` 传给合并层，`verifiedBy` 不计入该源（曾因顺序错误谎报双源，已修并加了回归测试）
- **未认证限流 60/h**：跑 express（28 节点）一次就接近上限；正式使用配 `GITHUB_TOKEN`
- **仓库迁移会产生 301**：`httpJson` 会跟随重定向（`maxRedirects` 默认 5），跟随失败则记为该源错误
- 实测冲突案例：`once` npm 侧 ISC / GitHub 侧 BlueOak-1.0.0；`certifi` PyPI 侧 MPL-2.0 / GitHub 侧 NOASSERTION——都如实标记，不静默取一边
