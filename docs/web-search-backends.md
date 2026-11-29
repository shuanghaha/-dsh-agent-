# Web 搜索后端与优先级现状

> 核查日期：2026-11-26　更新：自适应选择器已落地，默认关闭（见 [设计文档](web-search-adaptive-priority.md)）
> 2026-11-29：调度引擎拆分为独立模块 **`src/web/web-search-backend/`**（`ctx.searchBackend` 服务），`ctx.web` 门面契约不变；下文 `src/web/web/index.ts` / `selector.ts` 的引用已指向新位置。
> 范围：`src/web/`、`cordis.patch.yml`、`presets/`、`docs/usage.md`
> 结论先行：默认组合有 **3 个搜索后端**（DeepSeek / Tavily / Serper），默认优先级是**静态装载顺序**；`ctx.web` 现支持可选的滑动窗口自适应调序（`adaptive: true`），但**默认关闭**，不按检索质量或工具调用精准度调序。

## 0. 结论

| 问题 | 核查结果 |
| --- | --- |
| 是否存在 `web-search-backend` 模块？ | **不存在**。聚合点是 `src/web/web/` 的 `ctx.web` seam；三个后端是平级 provider 插件 |
| 默认组合有几个搜索后端？ | **3 个**：`web-deepseek` → `web-tavily` → `web-serper` |
| Tavily 是「额外加入」的吗？ | **不是额外塞进某个后端**。Tavily 是 Phase 4 最早的搜索 provider；后来加入的是 DeepSeek（排在首位）与 Serper（排在末位） |
| 优先级由什么决定？ | 插件在 `cordis.patch.yml` 中的**相对顺序**；`ctx.web.use()` 按注册顺序追加，不排序 |
| 是否按检索质量调序？ | **否**。`SearchResult` 只有 title / url / content，没有分数；DeepSeek 返回的 `rerank_score` 在映射时被丢弃 |
| 是否按工具调用精准度调序？ | **否**。工具层只发起一次 `ctx.web.search()`，不感知也不记录是哪个后端答的 |
| 是否按短时命中率/冷却/熔断调序？ | **默认否**。无跨调用状态；开启 `adaptive: true` 后，`ctx.web` 按最近 `windowSize` 次非空率、错误率与平均延迟重排搜索候选（默认关闭，无熔断/冷却） |
| 唯一的结果感知机制？ | 默认：**单次调用内** provider 抛错或返回零结果时切下一个，下一次仍从第一个开始 |

## 1. 后端清单

默认组合 [cordis.patch.yml](../cordis.patch.yml) 中的装载顺序：

| # | 插件 id | 模块 | 能力 | 外部服务 | Key | 在链中的角色 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `web-deepseek` | `src/web/web-deepseek/` | search + fetch | `api.deepseek.com/v1/tools/{search,fetch}` | `DEEPSEEK_API_KEY` | 首选；复用模型 key，服务端代抓 |
| 2 | `web-search-tavily` | `src/web/web-tavily/` | search | `api.tavily.com/search` | `TAVILY_API_KEY` | 搜索第一后备 |
| 3 | `web-serper` | `src/web/web-serper/` | search | `google.serper.dev/search` | `SERPER_API_KEY` | 搜索第二后备（Google 结果） |
| — | `web-fetch-http` | `src/web/web-fetch-http/` | fetch | 目标站点直连 | 无 | 抓取后备；带 SSRF 防护 |

要点：

- **搜索候选** = 实现 `search()` 的 provider，按注册顺序：DeepSeek → Tavily → Serper。
- **抓取候选** = 实现 `fetch()` 的 provider，按注册顺序：DeepSeek → `web-fetch-http`。
- Tavily 与 Serper **都只实现 search**，不参与 `web_fetch`；`web-deepseek` 两个能力都实现。
- 缺 key 不会导致装载失败；provider 在**调用时**才检查环境变量并抛错。

## 2. 聚合点：没有 `web-search-backend`

模型侧只看到两个工具（[src/web/tool-web/index.ts](../src/web/tool-web/index.ts)）：

- `web_search` → `ctx.web.search()`
- `web_fetch` → `ctx.web.fetch()`

选源逻辑在引擎模块 [src/web/web-search-backend/index.ts](../src/web/web-search-backend/index.ts)（`ctx.web` 门面委托给它）。provider 只做「把一次请求翻译成某个外部 API 的请求并映射结果」，不参与排序，也无法感知自己排第几。`web-serper` 的 README 明确写了这一点：

> 不感知 failover 顺序——优先级由组合装载顺序决定，本模块只注册自己。

因此「web-search-backend」只是三个搜索 provider 的功能集合，不是代码实体；没有单独的配置项、注册表或调度器。

## 3. 当前选择算法

以下描述**默认配置**（`adaptive: false`）；自适应分支见 3.4。

### 3.1 搜索

`ctx.web.search(request)` 的实现（引擎 [src/web/web-search-backend/index.ts](../src/web/web-search-backend/index.ts) 的 `search` 方法）等价于：

```text
candidates = providers 中实现了 search 的，按注册顺序
lastError = undefined
lastEmpty = undefined

for provider in candidates:
    try:
        results = await provider.search(request)
        if results 非空: return results      # 第一个非空结果直接返回
        lastEmpty ??= results                # 只记住第一次空结果
    catch error:
        lastError = error

if lastEmpty: return lastEmpty               # 全部为空 → 如实返回空
throw lastError ?? unavailable               # 全部抛错 → 抛最后一个错误
```

触发切换的条件只有两类：

1. **抛错**：缺 key、超时、HTTP 非 2xx、网络错误、响应格式异常；
2. **零结果**：返回空数组（`cddd176` 加入）。

### 3.2 抓取

`ctx.web.fetch(request)` 同样按注册顺序尝试，但只有成功/抛错两种结果，没有「空结果」概念。全部失败时抛最后一个错误。

### 3.3 优先级的来源

优先级 = 注册顺序 = `cordis.patch.yml` 中 provider 行的顺序。CLI 逐行 `loader.create`，provider 的 `apply` 在 `ctx.effect(() => ctx.web.use(...))` 中同步追加到 `providers` 数组。

这意味着：

- 调换 `cordis.patch.yml` 中三行的相对顺序，就调换了默认优先级；
- `--patch` 追加的行只能排在链尾，**不能**把新 provider 提升为首选；
- 要更换首选，需改标准组合，或用预设的 `disable` 移除后重新插入（`--patch` 本身只支持 `insert`，不支持 `disable`）；
- `--preset minimal` 摘掉整个 web 域；`no-crawl` 不影响三个搜索后端。

### 3.4 可选自适应（默认关闭）

引擎 `Config`（`adaptive` 默认 `false`、`windowSize` 20、`minSamples` 5、`probeEvery` 10）——**写在 `web-search-backend` 注册行上**；`web` 门面仅在未挂引擎的独立模式下使用自身同名 Config。开启后：

- 每次 `search()` 按每个 provider 最近窗口内的非空率、错误率、平均延迟打分排序；
- `WebError('unavailable')`（如缺 key）会把该 provider 在进程内排到最后；
- 每 `probeEvery` 次搜索回退一次静态顺序，避免永久降权；
- 全部为空 / 全部失败的返回语义不变；
- `ctx.web.stats()` 始终可用（即使关闭自适应），用于诊断。

详细算法与验收见 [Web 搜索后端自适应优先级](web-search-adaptive-priority.md)。

## 4. 是否存在质量/精准度/命中率驱动

### 4.1 结论

**默认配置下没有；开启 `adaptive` 后存在健康统计与调序，但仍没有真正的检索质量信号。** 具体如下：

| 能力 | 默认行为 | 代码证据 |
| --- | --- | --- |
| 跨调用记住上次成功的 provider | 否 | 无「上次成功」状态；`adaptive` 用窗口统计而非单次结果 |
| 成功率 / 命中率统计 | **有统计，不调序** | `selector.ts` 滑窗记录；`ctx.web.stats()` 可读 |
| 延迟加权 | 默认不参与排序 | 窗口内有平均延迟；仅 `adaptive: true` 时进入打分 |
| 结果质量分 | 否 | `SearchResult` 只有 `title/url/content`（[types.ts:31-35](../src/web/web/types.ts#L31-L35)） |
| 使用上游 rerank 分 | 否 | DeepSeek 的 `rerank_score` 在结果映射时未保留 |
| 熔断 / 冷却 / 降级窗口 | 否 | 只有 `unavailable` 的进程内禁用与定期探测，无时间窗口 |
| 结果缓存 / 命中缓存 | 否 | web 域无缓存；只有 crawl 域有落盘缓存 |
| 后端身份可观测 | 部分 | `stats().name` 可读；`web_search` 输出仍不含 provider 名称 |

### 4.2 「短时间检索命中」最接近的机制

默认配置下，如果指的是「某次搜索很快返回空/失败，就换下一个」，现有机制只覆盖了**单次调用内**的零结果与抛错，且不记忆：

- 某次 DeepSeek 返回空 → 本次调用继续问 Tavily；
- 下一次调用仍然**先问 DeepSeek**，不会因为上次空了就降低它的顺位。

开启 `adaptive: true` 后，每个 provider 维护最近 `windowSize` 次尝试的窗口，下次调用按非空率、错误率与平均延迟重排。窗口按调用次数而不是时间计算，因此「短时间」是近似，不是严格的 T 分钟窗口。

如果指的是「缓存命中」，web 域根本没有缓存层。

### 4.3 一个影响 failover 实效的细节

`tool-web` 给整次 `web_search` 传的是**一个共享的 30s `AbortSignal`**（[tool-web/index.ts:63-67](../src/web/tool-web/index.ts#L63-L67)）。seam 把同一个 request 依次交给各 provider：

- 主通道**快速失败**（缺 key、4xx、连接拒绝）时，后备能正常接管；
- 主通道**耗尽整个超时预算**时，信号已经 abort；`ctx.web` 现在会在每次尝试前检查中止状态并停止，但后备仍拿不到剩余时间。也就是说，慢超时场景下 failover 实际上没有第二次机会；per-provider 预算尚未实现。

另外 `web-deepseek` 走 `httpJson`，默认对失败重试 2 次（400ms / 800ms 退避）；Tavily 与 Serper 直接 `fetch`，不重试。两者的失败耗时特征不同，但当前没有据此做任何调度。

## 5. 历史核查：Tavily 与 Serper 是怎么进来的

| 提交 | 内容 | 对优先级的影响 |
| --- | --- | --- |
| `152f3a3` | Phase 4：web seam + Tavily + `web-fetch-http` | Tavily 是**最早的搜索 provider**，当时是唯一搜索源 |
| `a5381ae` | 新增 `web-deepseek`（search + fetch） | 排在 Tavily 之前，成为首选；理由是复用 `DEEPSEEK_API_KEY`、服务端出口 |
| `24ef76d` | 搜索/抓取 failover（主通道失败 → 下一个） | 引入「按注册顺序逐个尝试」的链式调用 |
| `cddd176` | 零结果也 failover | 切换条件从「抛错」扩展到「空结果」 |
| `72da6cb` | 新增 `web-serper`（Google） | 排在链尾，成为第三后备 |

所以：

- **Tavily 不是额外加入的**——它是原始搜索后端；
- **额外加入的是 DeepSeek 与 Serper**，且都是通过组合新增 provider 的方式接入，没有改动选源算法；
- 三个后端都是 `WebProvider` 的平级实现，不存在嵌套或「后端聚合器」。

## 6. 现有机制的边界与代价

| 维度 | 默认现状 | 代价 |
| --- | --- | --- |
| 顺序固定 | 永远 DeepSeek 优先；开启 `adaptive` 才按窗口调序 | DeepSeek 持续慢/空时，Tavily/Serper 的调用频率被主通道拖累 |
| 无时间窗熔断 | 每次调用重试主通道；只有 `unavailable` 会在进程内降权 | 主通道故障会持续消耗每次调用的时间预算 |
| 零结果即切换 | 空数组触发后备 | 某些长尾查询三家都空时，会串行消耗三次请求 |
| 后端标识有限 | `stats().name` 可读；模型输出仍不知道谁答的 | 无法从会话日志做人工质量对比 |
| Key 缺失自动跳过 | 缺 key 抛 `unavailable`，开启自适应后排最后 | 日志只留最后一个错误，早期失败原因会丢失 |
| 成本顺序 | DeepSeek（复用模型 key）→ Tavily → Serper（免费额度后计费） | 自适应没有付费上限，可能临时提升 Serper |
| 共享超时预算 | 一个 30s signal 贯穿整条链 | 主通道耗尽预算后，后备没有实际机会 |

## 7. 可选动态优先级（已实现，默认关闭）

> 当前实现只覆盖可计算的健康信号；真正的检索质量评估仍未做。完整设计与验收见 [Web 搜索后端自适应优先级](web-search-adaptive-priority.md)。

### 7.1 可观测性

`ctx.web.stats()` 按注册顺序返回每个 provider 的 `name`、`attempts`、`nonEmpty`、`empty`、`errors`、`disabled`、`averageLatencyMs`、`score`。它不进入模型上下文；`SearchResult` 仍未增加 provider 字段，因此工具输出与 TUI 不变。

### 7.2 「质量」仍是代理指标

seam 能观测到的只有：是否抛错、是否零结果、结果条数、耗时。这些都不是真正的「检索质量」：

- 零结果可能只是查询长尾，不等于 provider 差；
- 结果条数多不代表相关；
- 「工具调用过程的精准程度」需要模型或用户的反馈，当前链路没有任何回传通道。

因此 Phase 1 的打分只使用非空率、错误率与平均延迟：

\[
s_i = w_1 \cdot \text{nonEmptyRate}_i - w_2 \cdot \text{errorRate}_i - w_3 \cdot \min\left(\frac{\text{averageLatencyMs}_i}{\text{5000}}, 1\right)
\]

已实现的约束：

- **探索/利用**：每 `probeEvery` 次搜索回退静态顺序；
- **单次抖动保护**：样本不足 `minSamples` 时按 0 分参与排序；
- **禁用**：`unavailable` 的 provider 在进程内排最后，避免每次浪费一次调用；
- **中止**：外层 signal 已中止时立即停止，不再把已中止信号交给后备；
- **状态边界**：只放内存，不落盘、不跨进程。

仍未实现：付费/免费上限（`costRank`）、per-provider 超时预算、基于后续 `web_fetch` 的使用反馈。

### 7.3 建议

默认保持静态顺序：依赖树采集更看重可解释性与成本确定性。需要观察后端健康状况时，先读 `stats()`；只有在确认主通道长期抖动、且能接受顺序变化时，再开启 `adaptive`。

## 8. 验证方式

本次核查与实现用到的命令：

```sh
# 1. 搜索选源、failover 与自适应分支
sed -n '52,130p' src/web/web-search-backend/index.ts

# 2. selector 纯函数
sed -n '1,166p' src/web/web-search-backend/selector.ts

# 3. 默认组合顺序
sed -n '64,99p' cordis.patch.yml

# 4. 自适应与 failover 行为
node --import tsx --test tests/web-selector.spec.ts tests/web.spec.ts

# 5. 各 provider 的映射与错误归一化测试
node --import tsx --test tests/web-deepseek.spec.ts tests/web-serper.spec.ts
```

测试覆盖：静态顺序回归、连续空/错后调序、`unavailable` 只尝试一次、请求中止、`stats()`、主通道抛错切换、全部失败抛最后一个错误、零结果切换、全部零结果返回空、fetch failover（[tests/web.spec.ts](../tests/web.spec.ts)）。

## 9. 文档漂移（更新）

| 位置 | 问题 | 状态 |
| --- | --- | --- |
| `src/web/web/README.md` 首段 | 仍写「每个能力取第一个实现的 provider」，与底部 failover 说明及代码不符 | **已修正** |
| `src/web/web-deepseek/README.md` 注意事项 | 仍以「取第一个」描述优先级 | **已修正** |
| `docs/usage.md` 的 key 错误说明 | 只提 DeepSeek + Tavily，缺 Serper，且「全缺 key 报 no provider」不准确 | **已修正** |
| `src/core/tools/tool-usage-examples.md` 的 `web_search` 错误示例 | 只提 `TAVILY_API_KEY`，未反映当前首选 DeepSeek、第三 Serper 的链路 | **已修正** |
| `docs/product-requirements.md` FR-06 | 只写 DeepSeek + Tavily 双 provider，未包含 Serper | **已修正** |
| `docs/usage.md` 的指标说明 | 「缓存命中率」指模型 token 缓存，与 web 搜索缓存无关，易混淆 | 待修正 |
