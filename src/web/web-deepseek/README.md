# web/web-deepseek — DeepSeek 搜索/抓取 provider

用 DeepSeek 官方 `/v1/tools/search` 与 `/v1/tools/fetch` 实现 `WebProvider` 的两个能力。**抓取发生在 DeepSeek 的服务器上**，不受本机网络出口限制。

> 动机：境内服务器直连 Wikipedia 超时、IMDb 403（实测）。DeepSeek 的抓取服务不受此限，且复用现有 `DEEPSEEK_API_KEY`，不需要 Tavily 之类的第三方密钥。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 130 | `bearerKey` + `createProvider`（search / fetch 两个能力的实现）+ Cordis 装配 |

## 模块内部关系

```mermaid
flowchart LR
  provider["createProvider<br/>search + fetch"]
  http["util/http<br/>httpJson"]
  env["process.env<br/>DEEPSEEK_API_KEY"]

  provider --> http
  provider --> env
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `web/web` | inject `web` | `ctx.web.use` |
| `web/web/types.ts` | 代码 · type-only | `WebProvider`、`SearchResult`、`FetchResult` |
| `src/util/http.ts` | 代码 | `httpJson`（POST、自定义 headers） |
| `process.env` | 代码 | `DEEPSEEK_API_KEY` |

**下游（依赖本模块）**

无——`cordis.patch.yml` 装载后被 `ctx.web.search/fetch` 按能力匹配调用。

## 职责

- `search(query, maxResults)`：`POST /v1/tools/search`（`need_content: true`），把 `results[]` 映射成 `SearchResult[]`（`content` 取 `summary || content || snippet`）
- `fetch(url)`：`POST /v1/tools/fetch`，返回 `{ url, title, content, contentType: 'text/markdown', truncated: false }`
- 缺 key 时抛出明确错误：`WebError('unavailable')`，信息为 `Missing API key: set DEEPSEEK_API_KEY in the environment or .env file`

## 不负责

- 不做 HTML→markdown 转换（DeepSeek fetch 返回的已是 markdown 正文）
- 不做 SSRF 防护（不直接发 HTTP 抓目标站，目标站由 DeepSeek 服务端访问）
- 不做结果排序/去重（rerank_score 由 DeepSeek 侧给出）

## 契约

- 实现 `WebProvider`：`search` + `fetch` 都实现；`name: 'deepseek'`
- `Config`：`endpoint`（默认 `https://api.deepseek.com`）、`apiKeyEnv`（默认 `DEEPSEEK_API_KEY`）、`maxResults`（默认 8）、`timeoutMs`（默认 30000）

## 使用示例

```bash
# 直接验证 API（curl 层面）
curl -s https://api.deepseek.com/v1/tools/search \
  -H "Authorization: Bearer $DEEPSEEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"IMDb Top 250 movies","count":3,"need_content":true}'
```

通过模型触发（CLI 真实运行）：

```
用户: 搜索 IMDb Top 250，提取前 20 部电影写到 docs/demo/imdb-top20.md
[tool] web_search   ← 走本 provider
[tool] write        ← docs/demo/imdb-top20.md（含数据来源与不确定性说明）
```

## 注意事项

- **默认组合中排在 `web-tavily` 之前**：`ctx.web` 默认按注册顺序尝试，排前面即优先用 DeepSeek；Tavily / Serper 保留作后备（需各自的 key）。开启 `adaptive` 后，连续空结果或报错可让后备临时顶到前面
- **need_content 默认开**：search 结果带正文摘要，模型少一次 fetch；代价是响应更大
- DeepSeek fetch 返回的正文是**服务端渲染后的 markdown**，质量与目标站反爬策略有关（imdb.com 外壳页拿不到条目，实测）
- key 缺失在**执行时**才报错（provider 构造不读 env），错误信息指明要配哪个变量；错误码为 `unavailable`，`ctx.web` 据此在进程内降权该 provider
