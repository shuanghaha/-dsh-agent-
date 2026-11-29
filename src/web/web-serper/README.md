# web-serper

Serper（serper.dev）搜索 provider：Google 搜索结果，作为 `ctx.web` 搜索 failover 链的一员。

## 文件职责表

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 113 | search-only `WebProvider`：POST `{endpoint}`（`X-API-KEY` 头），映射 `organic[].{title,link,snippet}` → `SearchResult` |

## 模块内关系图

```text
index.ts  （单文件模块）
```

## 对外依赖

- **上游**：`web`（seam：`WebProvider`、`WebError`、`SearchRequest` / `SearchResult`）、schemastery、cordis
- **下游**：无（叶子 provider，可独立替换/卸载）

## 职责

- 把 `SearchRequest` 转成 Serper 的 `{q, num}` 请求，把 `organic` 数组映射为统一的 `SearchResult[]`。

## 不负责

- 不做抓取（Serper 的 scrape 端点未接，抓取走 `web-fetch-http` / `web-deepseek`）。
- 不感知 failover 顺序——默认优先级由组合装载顺序决定，本模块只注册自己（`name: 'serper'`）。开启 `adaptive` 后由 `ctx.web` 按窗口统计调序。

## 契约

- `Config`：`apiKeyEnv`（默认 `SERPER_API_KEY`）、`endpoint`、`maxResults`、`timeoutMs`。
- 缺 key 抛 `WebError('unavailable')`，由 `ctx.web` 的 failover 机制切到其它 provider。

## 使用示例

```yaml
- insert:
    - id: web-serper
      name: 'dsh-mini/web-serper'
```

环境变量：`SERPER_API_KEY=`（serper.dev 注册获取，免费额度 2500 次）。

## 注意事项

- 免费 2500 次后按次计费，适合作为第三通道兜底而非主通道。
- 当前 `adaptive` 没有付费/免费上限，理论上可把 Serper 临时提升到免费源之前；这是已知取舍，等计费成为实际问题再加 `costRank` 约束。
- 响应里 `knowledgeGraph` / `answerBox` 等附加字段未映射，只取 `organic`。
