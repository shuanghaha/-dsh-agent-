# web/web — 搜索/抓取 seam

定义 `search` / `fetch` 两个能力契约与 provider 注册点，统一错误类型与错误码；每个能力取第一个实现的 provider。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 63 | `ctx.web` 服务：provider 注册、能力选择、`WebError` 类（运行时值） |
| `types.ts` | 64 | 叶子契约：`WebProvider`、`Search*`/`Fetch*`、`WebErrorCode`、`WebService` |

## 模块内部关系

```mermaid
flowchart LR
  types["types.ts<br/>叶子契约 64 行"]
  index["index.ts<br/>服务与 WebError 63 行"]
  index -.->|WebErrorCode · WebProvider| types
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| 服务 / 代码 | inject 无 · 代码无 | — |

**下游（依赖本模块）**

| 使用方 | 形式 | 引用符号 |
| --- | --- | --- |
| `web/web-tavily` | 代码 · **运行时值** + inject `web` | `WebError`、`SearchRequest`、`SearchResult`、`WebProvider` |
| `web/web-fetch-http` | 代码 · **运行时值** + inject `web` | `WebError`、`FetchRequest`、`FetchResult`、`WebProvider` |
| `web/tool-web` | inject `web` | —（经 ctx 调用） |

## 职责

- 注册 provider 并按能力选择（search / fetch）
- 暴露 `ready()` 供上层判断当前可用能力
- 用 `WebError` + 稳定错误码统一失败

## 不负责

- 不做 HTML 解析、不做 HTTP 请求
- 不做重定向处理、不做 SSRF 防护（`web-fetch-http` 负责）
- 不做格式化与 untrusted 标记（`tool-web` 负责）

## 契约

- 服务：`ctx.web`（`use` / `search` / `fetch` / `ready`）
- 运行时值：`WebError` 类
- 错误码：`unavailable` / `invalid-request` / `network` / `timeout` / `http` / `too-large` / `unsupported`

## 使用示例

```ts
const hits = await ctx.web.search({ query: 'cordis plugin', maxResults: 5 })
const page = await ctx.web.fetch({ url: 'https://example.com' })
```

## 注意事项

- 每个能力**只取第一个**实现的 provider；换实现要先 dispose
- 无可用 provider 抛 `WebError('unavailable')`，不返回空数组
- `WebErrorCode` 是稳定契约，上层按码分支，不匹配 message 文本
- 一个 provider 可同时实现 search 与 fetch

> 搜索的 failover 触发条件包含两类：provider **抛错**（网络/超时/HTTP）与 provider **返回零结果**——前者向上抛最后一个错误，后者继续问下一个 provider，全部落空才如实返回空数组。
