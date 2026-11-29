# web/web-tavily — Tavily 搜索 provider

实现 `WebProvider.search`：查询 → Tavily → `SearchResult[]`（title / url / content）。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 114 | 请求构造、结果映射、超时与错误归一化、`createProvider`、`apply` |

单文件模块，无内部依赖。

## 模块内部关系

```text
单文件模块：createProvider（实现）与 apply（注册到 ctx.web）在同文件
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `web/web` | 代码 · **运行时值** | `WebError` + `SearchRequest`、`SearchResult`、`WebProvider` |
| 服务 | inject | `web` |
| 外部服务 | HTTPS | `https://api.tavily.com/search` |

**下游（依赖本模块）**

无——叶子。

## 职责

- 把查询转成 Tavily 请求（Bearer 鉴权）
- 映射响应为 `SearchResult[]`，按 `maxResults` 二次裁剪
- 归一化 429 / 超时 / 缺 key 为 `WebError`

## 不负责

- 不做 fetch、不做结果摘要、不做缓存

## 契约

- Config：`apiKeyEnv`（默认 `TAVILY_API_KEY`）、`endpoint`、`maxResults`、`timeoutMs`
- 导出：`createProvider`；provider 的 `name` 为 `tavily`

## 使用示例

```yaml
- insert:
    - id: web-search-tavily
      name: 'dsh-mini/web-tavily'
      config: { apiKeyEnv: TAVILY_API_KEY, maxResults: 8, timeoutMs: 30000 }
```

## 注意事项

- 缺 key 时**装载不报错**，调用期返回 `WebError('unavailable')`，`ctx.web` 随后在进程内将其降权
- 非 2xx → `WebError('http')`；超时 → `WebError('timeout')`
- key 只从环境变量读，不进日志
- 开启 `adaptive` 后可能因近期空结果/错误被排到 DeepSeek 之后或 Serper 之前；默认关闭时始终按组合顺序
