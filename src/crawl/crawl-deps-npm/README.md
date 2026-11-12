# crawl/crawl-deps-npm — npm 适配器（主源）

把一个 npm 包名展开成它的依赖列表与元数据。与 PyPI 适配器同为 `primary`，通过 `walk({ adapters: ['npm', 'github'] })` 显式选用。

> 与 PyPI 的差异来自 M0 实测：依赖是 `{ name: range }` 对象；`time` 字典含 `created` / `modified` 两个非版本键；许可证通常在 `versions[latest].license`。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 145 | 纯函数（`normalize` / `packagePath` / `lastRelease` / `licenseOf` / `depsOf` / `repoUrlOf` / `toRecord`）+ `createAdapter` + Cordis 装配 |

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

无——被 `ctx.crawl` 调用的叶子。

## 职责

- 请求 `GET {endpoint}/<包名>`（scoped 包名转义为 `@scope%2Fname`）并解析
- 提取与 PyPI 对齐的 8 个字段（`deps` 为运行时依赖，不含 devDependencies）
- `lastRelease` 取 `time` 字典中排除 `created` / `modified` 后的最大值
- `license` 从 `versions[dist-tags.latest].license` 取，兼容字符串与 `{ type }` 对象形式，回退顶层
- 从 `repository`（字符串 / `git+https://` / 对象）提取 GitHub 仓库根

## 不负责

- 不遍历、不去重、不缓存、不核验
- 不解析 devDependencies / peerDependencies（本期只要运行时依赖）

## 契约

- 导出适配器 `name: 'npm'`、`primary: true`
- `key(node)` = 包名去空白并小写（**保留 scope**，`@types/node` 与 `types/node` 是两个包）
- `Config`：`endpoint`（默认 `https://registry.npmjs.org`）、`timeoutMs`

## 使用示例

```ts
const adapter = createAdapter({ endpoint: 'https://registry.npmjs.org', timeoutMs: 20000 })

const outcome = await adapter.expand({ label: 'express' }, {})
// outcome.record ≈ {
//   package: 'express', version: '5.1.0', license: 'MIT',
//   maintainers: 3, lastRelease: '2026-09-15T00:00:00.000Z',
//   deps: ['qs', 'depd', 'etag', 'once', 'send'],
//   repoUrl: 'https://github.com/expressjs/express', ...
// }
// outcome.children.length → 5
```

## 注意事项

- **`time` 必须排除 `created` / `modified`**（M0 实测）：否则 `lastRelease` 会取到「元数据修改时间」而不是「最近发版」
- **scoped 包名要转义**：`@types/node` 的请求路径是 `/@types%2Fnode`，不转义会被当成两层路径 404
- **npm 树比 PyPI 大得多**：express 一层就有 28 个直接依赖（requests 只有 4 个），`maxNodes` 默认 100 通常够但要有心理预期
- 实测发现 `once` 的 license 在 npm（ISC）与 GitHub（BlueOak-1.0.0）不一致——这类冲突由核验层标记，本模块只如实取值
