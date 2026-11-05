# web/web-tavily — Tavily 搜索 provider

## 职责

实现 `WebProvider.search`：把查询发给 Tavily，映射成 `SearchResult[]`（title / url / content）。

## 不负责

- 不做抓取（`fetch` 能力不由本 provider 提供）
- 不做结果重排、摘要生成
- 不做缓存

## 契约

- 插件名：`web-tavily`，inject：`web`
- Config：
  - `apiKeyEnv?: string`，默认 `TAVILY_API_KEY`
  - `endpoint?: string`，默认 `https://api.tavily.com/search`
  - `maxResults?: number`
  - `timeoutMs?: number`
- 对外（测试用）：`createProvider`

## 依赖

- inject：`ctx.web`
- 代码依赖：`web/web`（`WebError` 值 + `SearchRequest`/`SearchResult`/`WebProvider` 类型）
- 外部服务：`https://api.tavily.com/search`
- 未被其它模块依赖（叶子）

## 使用示例

```yaml
- insert:
    - id: web-search-tavily
      name: 'dsh-mini/web-tavily'
      config:
        apiKeyEnv: TAVILY_API_KEY
        maxResults: 8
        timeoutMs: 30000
```

## 注意事项

- 缺 key 时**装载不报错**，调用期返回 `WebError('unavailable')` —— 保证没有搜索需求时也能正常跑
- 非 2xx 统一映射为 `WebError('http')`；超时映射为 `WebError('timeout')`
- `maxResults` 在客户端再裁一次，防止上游返回超出配置的数量
- 请求头带 `Authorization: Bearer <key>`；key 不出现在日志里
