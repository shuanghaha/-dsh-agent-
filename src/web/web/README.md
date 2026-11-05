# web/web — 搜索/抓取 seam

## 职责

定义 `search` / `fetch` 两个能力契约与 provider 注册点，并统一错误类型（`WebError`）与错误码；一个服务同时服务多个 provider，每个能力取第一个实现的 provider。

## 不负责

- 不做 HTML 解析、不做 HTTP 请求（provider 负责）
- 不做重定向处理、不做 SSRF 防护（`web-fetch-http` 负责）
- 不做结果格式化与 untrusted 标记（`tool-web` 负责）
- 不做缓存

## 契约

- 服务：`ctx.web`（`WebService`）
- 方法：`use(provider)` / `search(request)` / `fetch(request)` / `ready()`
- 类型：`WebProvider`（`search?` / `fetch?`，二者实现其一即可）、`SearchRequest`、`SearchResult`、`FetchRequest`、`FetchResult`、`WebErrorCode`
- **运行时值**：`WebError` 类（provider 用它包装失败）

## 依赖

- inject：无
- 代码依赖：无
- 被依赖：`web/web-tavily`、`web/web-fetch-http`（都引用 `WebError` 与请求/结果类型）

## 使用示例

```ts
const hits = await ctx.web.search({ query: 'cordis plugin', maxResults: 5 })
const page = await ctx.web.fetch({ url: 'https://example.com' })
const { search, fetch } = ctx.web.ready()   // 给 UI / step 判断用
```

## 注意事项

- 每个能力**只取第一个**实现的 provider；想换实现要先 dispose 旧的
- 没有可用 provider 时抛 `WebError('unavailable', …)`，不是静默返回空数组
- `WebErrorCode` 是稳定契约：`unavailable` / `invalid-request` / `network` / `timeout` / `http` / `too-large` / `unsupported`——上层按码分支，不匹配 message 文本
- 同一 provider 可同时实现 search 和 fetch（如 DeepSeek 的 search+fetch API）
