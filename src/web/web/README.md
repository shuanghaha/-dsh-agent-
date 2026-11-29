# web/web — 搜索/抓取契约与门面

定义 `search` / `fetch` 两个能力契约（`types.ts` 叶子契约）与 `ctx.web` 服务门面。调度引擎（provider 注册、failover、自适应排序、窗口统计）已拆入 [`web/web-search-backend`](../web-search-backend/README.md)；本门面在引擎已装载时委托给它，未装载时按自身 Config 独立创建引擎——两种模式下 `ctx.web` 的 API 完全一致。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 71 | `ctx.web` 门面：委托 `ctx.searchBackend`；未挂引擎时 `createEngine(config)` 独立创建；re-export `WebError` 与全部契约类型 |
| `types.ts` | 80 | 叶子契约：`WebProvider`、`WebProviderStats`、`Search*`/`Fetch*`、`WebErrorCode`、`WebService` |

## 模块内部关系

```mermaid
flowchart LR
  types["types.ts<br/>叶子契约 80 行"]
  facade["index.ts<br/>ctx.web 门面 71 行"]
  engine["web-search-backend/index.ts<br/>createEngine · WebError · Config"]
  facade -.->|"ctx.searchBackend ?? createEngine"| engine
  engine -->|"re-export WebError"| facade
  facade -.->|WebProvider · WebService| types
  engine -.->|WebProvider · WebProviderStats| types
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `web/web-search-backend` | 代码 · **运行时值** | `createEngine`、`WebError`（re-export） |

**下游（依赖本模块）**

| 使用方 | 形式 | 引用符号 |
| --- | --- | --- |
| `web/web-deepseek` | 代码 · **运行时值** + inject `web` | `WebError`、`SearchRequest`、`SearchResult`、`FetchRequest`、`FetchResult`、`WebProvider` |
| `web/web-tavily` | 代码 · **运行时值** + inject `web` | `WebError`、`SearchRequest`、`SearchResult`、`WebProvider` |
| `web/web-serper` | 代码 · **运行时值** + inject `web` | `WebError`、`SearchRequest`、`SearchResult`、`WebProvider` |
| `web/web-fetch-http` | 代码 · **运行时值** + inject `web` | `WebError`、`FetchRequest`、`FetchResult`、`WebProvider` |
| `web/tool-web` | inject `web` | —（经 ctx 调用） |

## 职责

- 保持 `ctx.web` 契约稳定（`use` / `search` / `fetch` / `ready` / `stats`）
- 把 provider 注册与调用转发给引擎；统一 re-export `WebError` 与类型
- 独立模式（未挂引擎）下按自身 Config 创建引擎，行为与拆分前一致

## 不负责

- 不做候选排序、打分与窗口统计（`web-search-backend` 引擎负责）
- 不做 HTML 解析、HTTP 请求、重定向、SSRF 防护（`web-fetch-http` 负责）
- 不做格式化与 untrusted 标记（`tool-web` 负责）
- 不判断搜索结果相关性，不持久化统计

## 契约

- 服务：`ctx.web`（`use` / `search` / `fetch` / `ready` / `stats`）
- 运行时值：`WebError` 类（引擎定义，此处 re-export）
- 错误码：`unavailable` / `invalid-request` / `network` / `timeout` / `http` / `too-large` / `unsupported`
- `WebProvider.name?`：统计身份；省略时引擎按注册序号补 `provider-<n>`

`Config`（与引擎一致；**引擎已挂载时本 Config 不生效**，写引擎注册行）：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `adaptive` | `false` | 按窗口健康度重排搜索候选 |
| `windowSize` | `20` | 每个 provider 保留的最近尝试数 |
| `minSamples` | `5` | 样本不足时按中性 0 分参与排序 |
| `probeEvery` | `10` | 每 N 次搜索回退一次静态顺序 |

## 使用示例

```ts
const hits = await ctx.web.search({ query: 'cordis plugin', maxResults: 5 })
const page = await ctx.web.fetch({ url: 'https://example.com' })
const stats = ctx.web.stats() // 诊断用，不进入模型上下文
```

开启自适应（组合里写在引擎注册行上）：

```yaml
- insert:
    - id: web-search-backend
      name: 'dsh-mini/web-search-backend'
      config: { adaptive: true, windowSize: 20, minSamples: 5, probeEvery: 10 }
```

## 注意事项

- **门面 + 引擎分工**：模型可见契约、provider 注册方式、错误码语义在拆分前后完全不变
- **inject `searchBackend`**：cordis 纪律要求读服务必须声明依赖；单测须先 `ctx.plugin(searchBackend)` 再 `ctx.plugin(web)`
- **每个能力不再只取第一个**：provider 抛错或返回零结果都会继续尝试下一个；全部为空返回首个空结果，全部失败抛最后一个错误
- 开启 `adaptive` 后，缺 key 的 provider 抛 `WebError('unavailable')` 会进入 disabled 并排在最后；`probeEvery` 仍会定期给它一次机会，成功返回（含空结果）后解除禁用
- 外层 signal 已中止时立即停止尝试，不再把已中止的信号交给后备 provider
- `stats()` 只统计搜索尝试，抓取不参与；状态仅在进程内，插件重载即归零
- `WebErrorCode` 是稳定契约，上层按码分支，不匹配 message 文本
- 一个 provider 可同时实现 search 与 fetch
