# web/web-search-backend — 搜索后端引擎（SearchBackend）

搜索/抓取的调度引擎：provider 注册、候选排序（静态或自适应）、search/fetch failover、窗口统计。以 `ctx.searchBackend` 服务暴露；`web/web` 的 `ctx.web` 门面在引擎已装载时委托给它，未装载时按自身配置独立创建引擎。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 168 | `createEngine(config)` 纯工厂（注册/failover/统计）+ `WebError` 类 + `Config` + `ctx.searchBackend` 插件 |
| `selector.ts` | 166 | 纯逻辑：滑动窗口、错误分类、打分、排序、探测；不 import 任何 provider |

## 模块内部关系

```mermaid
flowchart LR
  types["web/web/types.ts<br/>叶子契约"]
  selector["selector.ts<br/>窗口 · 分类 · 打分 · 排序"]
  index["index.ts<br/>createEngine · WebError · Config"]
  index -->|"{createSelector, classifyError}"| selector
  index -.->|WebProvider · WebProviderStats| types
  selector -.->|WebProvider · WebProviderStats| types
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `web/web/types.ts` | type-only | `SearchRequest`、`SearchResult`、`FetchRequest`、`FetchResult`、`WebErrorCode`、`WebProvider`、`WebProviderStats` |

**下游（依赖本模块）**

| 使用方 | 形式 | 引用符号 |
| --- | --- | --- |
| `web/web` | 代码 · **运行时值** | `createEngine`、`WebError`（经门面 re-export） |
| `web/web`（运行时服务） | inject 无（可选代理） | `ctx.searchBackend` |

## 职责

- 创建引擎：注册 provider、按能力筛选候选并执行 failover
- 搜索按 `adaptive` 决定静态或自适应顺序；抓取始终按注册顺序
- 记录每个 provider 的搜索窗口统计，经 `stats()` 只读暴露
- 用 `WebError` + 稳定错误码统一失败

## 不负责

- 不提供 `ctx.web` 门面（`web/web` 负责）；provider 与工具层仍面向 `ctx.web`
- 不发 HTTP 请求、不做 SSRF 防护、不格式化工具输出
- 不判断搜索结果相关性，不持久化统计

## 契约

- 服务：`ctx.searchBackend`（`use` / `search` / `fetch` / `ready` / `stats`，与 `ctx.web` 同构）
- 运行时值：`WebError` 类、`createEngine(config)` 纯工厂
- `Config` 与 `web/web` 门面一致：`adaptive`（false）/ `windowSize`（20）/ `minSamples`（5）/ `probeEvery`（10）

## 与 web/web 门面的关系

- **引擎已装载**（组合里注册了本模块）：`ctx.web` 全部方法委托给 `ctx.searchBackend`，此时 `adaptive` 等 Config 应写在本模块的注册行上，门面上的同名 Config 不生效
- **引擎未装载**（单测、`ctx.plugin(web)` 单挂）：门面用自身 Config `createEngine`，行为与拆分前完全一致

## 使用示例

```yaml
# 组合里注册（排在 web 之前）：
- insert:
    - id: web-search-backend
      name: 'dsh-mini/web-search-backend'
      config: { adaptive: true, windowSize: 20, minSamples: 5, probeEvery: 10 }
```

```ts
const engine = ctx.searchBackend        // 或经 ctx.web 间接使用
const stats = engine.stats()            // 诊断用，不进入模型上下文
```

## 注意事项

- 本模块与 `web/web` 是「引擎 + 门面」分工：**模型可见契约、provider 注册方式、错误码语义都不变**
- `adaptive` 默认关闭；不配置时顺序与既往完全一致
- 统计仅在进程内，插件重载即归零；抓取不参与统计
