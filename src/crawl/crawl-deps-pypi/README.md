# crawl/crawl-deps-pypi — PyPI 适配器（主源）

把一个 Python 包名展开成它的依赖列表与元数据。`primary: true`——只有它返回的 `children` 会被引擎入队。

> 字段提取规则全部来自 M0 实测（见 `docs/` 下的依赖图与数据源摸底记录），不是按文档想象写的。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 158 | 纯函数（`canonical` / `parseDeps` / `findRepoUrl` / `lastRelease` / `maintainerCount` / `toRecord`）+ `createAdapter` + Cordis 装配 |

## 模块内部关系

```mermaid
flowchart LR
  pure["纯函数群<br/>解析与规范化"]
  adapter["createAdapter<br/>CrawlAdapter 实现"]
  http["util/http<br/>httpJson"]

  adapter -->|解析| pure
  adapter -->|请求元数据| http
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `crawl/crawl/types.ts` | 代码 · type-only | `CrawlAdapter`、`CrawlNode`、`CrawlOutcome` |
| `crawl/crawl/index.ts` | inject `crawl` | `ctx.crawl.use` |
| `src/util/http.ts` | 代码 | `httpJson` |

**下游（依赖本模块）**

无——它是被 `ctx.crawl` 调用的叶子，`cordis.patch.yml` 装载。

## 职责

- 请求 `GET {endpoint}/pypi/<包名>/json` 并解析
- 提取 PRD 第 6 章约定的 8 个字段：`package` / `version` / `license` / `maintainers` / `lastRelease` / `deps` / `repoUrl` / `sourceUrl` / `fetchedAt`
- 依赖解析：跳过 `; extra == "..."` 可选依赖、去掉版本约束、包名规范化并去重
- 从 `project_urls` 还原 GitHub 仓库根地址（供核验方定位）

## 不负责

- 不遍历、不去重、不缓存（引擎的事）
- 不核验（GitHub 适配器的事）
- 不做评分

## 契约

- 导出适配器 `name: 'pypi'`、`primary: true`
- `key(node)` = 包名规范化：小写 + `[-_.]+` → `-`（PyPI 官方规范）
- `Config`：`endpoint`（默认 `https://pypi.org`）、`timeoutMs`（默认 20000）

## 使用示例

```ts
const adapter = createAdapter({ endpoint: 'https://pypi.org', timeoutMs: 20000 })

const outcome = await adapter.expand({ label: 'requests' }, {})
// outcome.record ≈ {
//   package: 'requests', version: '2.34.2', license: 'Apache-2.0',
//   maintainers: 2, lastRelease: '2026-05-14T19:25:27',
//   deps: ['charset-normalizer', 'idna', 'urllib3', 'certifi'],
//   repoUrl: 'https://github.com/psf/requests',
//   sourceUrl: 'https://pypi.org/pypi/requests/json',
//   fetchedAt: '2026-11-09T07:14:21.596Z',
// }
// outcome.children → [{ label: 'charset-normalizer' }, ...]
```

## 注意事项

- **`maintainers` 有回退链**：`maintainer` → `maintainer_email` → `author_email`。单人项目（如 idna）只填 `author`，只看 maintainer 会系统性记 0（实测修复过）；`名字 <email>` 格式数 `<`，纯 `a@x, b@x` 格式按逗号数
- **`license` 经常是 null**（idna、urllib3 实测）：不是 bug，是 PyPI 元数据缺失——这正是需要 GitHub 核验的原因
- **`repoUrl` 必须还原成仓库根**：`project_urls` 里常有 `Changelog: .../blob/main/CHANGELOG.md` 这类文件路径，直接返回会让 GitHub 核验 404；解析时只取 `owner/repo` 两段重建，并优先看 `Source` / `Repository` / `Homepage`
- **`lastRelease` 取所有版本 `upload_time` 的 max**：`releases` 字典的键序不可靠，必须逐个比较
- 404（包不存在）会抛错，由引擎记为 `error` 节点，不中断遍历
