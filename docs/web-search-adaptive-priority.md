# Web 搜索后端自适应优先级（需求与设计）

> 状态：**Phase 0 + Phase 1 已实现，`adaptive` 默认关闭**；Phase 2 / Phase 3 未实现。
> 2026-11-29：selector 与调度已拆入引擎模块 `src/web/web-search-backend/`（`ctx.searchBackend`），`ctx.web` 门面契约不变；`adaptive` 配置写在 `web-search-backend` 注册行上。
> 日期：2026-11-26（实现后更新）
> 关联：[Web 搜索后端与优先级现状](web-search-backends.md) · [模块依赖图](dsh-mini-dependency-map.md)
> 范围：`src/web/web/`（选源与统计）、`src/web/tool-web/`（工具侧反馈，Phase 2）

## 1. 目标

一句话：**不改 provider 实现、不改模型可见的工具签名**，让 `ctx.web` 根据最近一段时间的调用结果，动态调整搜索后端的尝试顺序。

要解决的问题：

- 当前顺序固定为 DeepSeek → Tavily → Serper，只按装载顺序；
- 只有**单次调用内**的 failover（抛错/零结果切下一个），没有跨调用记忆；
- 主通道连续空结果、超时或报错时，每次调用仍然先浪费一次主通道；
- 结果里没有后端标识，无法统计「谁命中得多」，也无法据此调序。

验收目标：

| # | 目标 | 验收方式 |
| --- | --- | --- |
| G1 | 主通道连续空/错后，下一次优先健康后端 | 假 provider 单测：连续 N 次空结果后调用顺序改变 |
| G2 | 关闭自适应时行为与当前完全一致 | `adaptive: false` 回归用例；静态顺序断言 |
| G3 | 开启自适应时，缺 key 的后端在进程内只尝试一次 | 首个 `unavailable` 后该 provider 进入 disabled，后续排在最后 |
| G4 | 调序依据可观测 | `ctx.web.stats()` 返回每个后端的尝试、命中、错误、延迟与分数 |
| G5 | 测试不访问真网络 | 全部用假 provider / 假时钟 |

## 2. 术语与判定口径

「检索质量」没有真值标签，代码只能观测代理信号。本文把需求拆成两层，避免把不可计算的目标写成可实现的需求。

| 术语 | 定义 | 本方案是否采用 |
| --- | --- | --- |
| 短窗口 | 每个 provider 最近 `windowSize` 次尝试（默认 20），近似「短时间内」 | ✅ Phase 1 |
| 命中 | provider 返回**非空结果数组** | ✅ Phase 1 |
| 空结果 | provider 正常返回 `[]` | ✅ Phase 1，计入命中率分母，不计入错误 |
| 错误 | provider 抛错（超时/网络/HTTP/格式异常） | ✅ Phase 1 |
| 质量 | 结果是否真正相关、是否帮助模型得到正确答案 | ❌ 无自动信号，不做 |
| 工具精准度 | 搜索结果是否被后续 `web_fetch` 使用、是否立刻重复搜索 | ⚠️ Phase 2，启发式 |
| 用户反馈 | 用户显式评价答案质量 | ❌ 非目标 |

> 结论：Phase 1 的「质量」只能近似为「非空命中率 + 错误率 + 延迟」；真正的相关性判断不在本期。

## 3. 需求

### 3.1 功能需求

| # | 需求 | 优先级 | 验收标准 |
| --- | --- | --- | --- |
| AR-01 | 新增 `adaptive` 开关，默认 `false` | P0 | 关闭时 `search()` 的候选顺序与当前完全一致 |
| AR-02 | 每个 provider 维护滑动窗口统计：尝试数、非空数、空数、错误数、平均延迟 | P0 | 窗口满后旧记录被淘汰；统计不跨进程 |
| AR-03 | 每次搜索按窗口分数重排候选，分数相同按注册顺序稳定排序 | P0 | 连续空/错后，下一个 provider 被优先尝试 |
| AR-04 | 错误分类：`unavailable` 在自适应模式下禁用该 provider；`invalid-request` 不计罚；超时/网络/HTTP 计错误 | P0 | 开启自适应时缺 key 只尝试一次；参数错误不降低后端分数 |
| AR-05 | 定期探测：每 `probeEvery` 次调用按静态顺序尝试一次，防止永久降权 | P0 | 故障恢复后该 provider 能重新获得样本 |
| AR-06 | 提供 `ctx.web.stats()` 返回每后端统计与当前分数 | P0 | 可被 doctor / 测试读取；不进入模型上下文 |
| AR-07 | 搜索的最终返回语义保持不变：首个非空即返回；全空返回首个空；全错抛最后错误 | P0 | 现有 `tests/web.spec.ts` 语义用例仍通过 |
| AR-08 | 外层 signal 已中止时不再尝试后续 provider | P0 | 慢超时不会让后备拿到已中止的信号后继续空转 |
| AR-09 | 成本保护：付费后端被提升时受上限约束（见 5.6） | P1 | **未实现**；已在 `selector.ts` 用 `shortcut:` 标注，默认关闭自适应 |
| AR-10 | Phase 2：工具侧反馈（搜索结果是否被下一步使用） | P2 | 需要 provider 标识；本期只做设计与接口预留 |
| AR-11 | `WebProvider` 增加可选 `name`，用于统计与诊断 | P0 | 未提供时用 `provider-<序号>` 兜底 |
| AR-12 | 契约、README、测试、依赖图同步更新 | P0 | 按 AGENTS.md 文档规则检查 |

### 3.2 非功能需求

| # | 要求 |
| --- | --- |
| NFR-01 | 不新增第三方依赖；不引入跨域 import（`web` 域仍只依赖 `core` 与 `util`） |
| NFR-02 | 统计状态常驻内存，大小上界为 `providers × windowSize`，不落盘 |
| NFR-03 | 纯函数（打分、窗口、排序）可独立单测，不依赖网络与真实时间 |
| NFR-04 | 关闭自适应时零行为变化；开启后允许顺序变化，但返回语义不变 |
| NFR-05 | 并发搜索下不抛错；顺序在调用开始时确定，统计按完成顺序追加 |

### 3.3 非目标

- 不判断最终答案是否正确（需要人工标注或用户反馈）；
- 不做 LLM rerank、不做搜索结果缓存；
- 不修改三个 provider 的请求/映射逻辑（除统一错误码与补充 `name`）；
- 不把统计持久化到磁盘、不跨进程继承；
- 不改变 `web_search` / `web_fetch` 的模型可见 schema；
- 不对 `fetch` 做自适应排序（本期只作用于 `search`）；
- 不新增模块或 `package.json` exports。

## 4. 现状与差距

| 维度 | 当前实现 | 本方案目标 |
| --- | --- | --- |
| 顺序 | 固定注册顺序 | 可配置自适应排序，默认关闭 |
| 跨调用记忆 | 无 | 每 provider 一个滑动窗口 |
| 失败分类 | 全部等价，抛错即切下一个 | `unavailable` / `invalid-request` / 健康错误分开 |
| 命中统计 | 无 | `ctx.web.stats()` |
| 后端标识 | `WebProvider` 无 `name` | 可选 `name`，用于统计 |
| 超时预算 | 工具层一个 signal 贯穿所有 provider | 中止后不再尝试后续 provider |
| 结果语义 | 首个非空 / 首个空 / 最后错误 | 保持不变 |

## 5. 模块设计

### 5.1 文件职责

| 文件 | 当前行数 | 职责 |
| --- | --- | --- |
| `src/web/web-search-backend/index.ts` | 178 | 引擎：`createEngine` 纯工厂 + `WebError` + `Config` + `ctx.searchBackend` 插件 |
| `src/web/web/index.ts` | 71 | `ctx.web` 门面：委托 `ctx.searchBackend`；未挂引擎时按自身 Config 独立创建（行为不变） |
| `src/web/web-search-backend/selector.ts` | 166 | 纯逻辑：滑动窗口、错误分类、打分、排序、探测；不 import provider |
| `src/web/web/types.ts` | 80 | 叶子契约：`WebProvider.name?`、`WebProviderStats`、`WebService.stats()` |
| `src/web/web-deepseek/index.ts` | 130 | 补 `name`；缺 key 改为抛 `WebError('unavailable')` |
| `src/web/web-tavily/index.ts` | 114 | 补 `name` |
| `src/web/web-serper/index.ts` | 113 | 补 `name` |
| `src/web/web-fetch-http/index.ts` | 332 | 补 `name`；fetch-only，不参与搜索统计 |
| `src/web/tool-web/index.ts` | 145 | Phase 1 不变；Phase 2 才记录工具侧反馈 |
| `tests/web-selector.spec.ts` | 133（新增） | 窗口、分类、打分、排序、探测、恢复的纯函数测试 |
| `tests/web.spec.ts` | 405 | 自适应顺序、禁用、中止、统计与既有语义的集成测试 |

模块结构不变：仍是 `src/web/web/` 一个模块，`index.ts` 是唯一聚合入口；`selector.ts` 只被同目录 `index.ts` 引用，不对外暴露。

### 5.2 模块内部关系图

```mermaid
flowchart LR
  subgraph engine["src/web/web-search-backend（引擎模块）"]
    bindex["index.ts<br/>createEngine · WebError · Config"]
    bselector["selector.ts<br/>窗口 · 分类 · 打分 · 排序"]
    bindex -->|order/record/stats| bselector
  end
  subgraph seam["src/web/web（契约 + 门面）"]
    index["index.ts<br/>ctx.web 门面"]
    types["types.ts<br/>叶子契约"]
    index -.->|委托 createEngine| bindex
    index -.->|WebProvider / WebService| types
  end

  tool["web/tool-web<br/>web_search / web_fetch"]
  deepseek["web-deepseek<br/>search + fetch"]
  tavily["web-tavily<br/>search"]
  serper["web-serper<br/>search"]
  fetcher["web-fetch-http<br/>fetch"]

  tool -->|"ctx.web.search/fetch"| index
  deepseek -.->|"ctx.web.use(provider)"| index
  tavily -.->|"ctx.web.use(provider)"| index
  serper -.->|"ctx.web.use(provider)"| index
  fetcher -.->|"ctx.web.use(provider)"| index
```

读法：实线是同模块 import；虚线是运行时注册/调用。`selector.ts` 不 import 任何 provider，provider 也不感知 selector。

### 5.3 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 说明 |
| --- | --- | --- |
| `web/web/types.ts` | 同模块 type-only | `WebProvider`、`WebProviderStats`、请求/结果类型 |
| 无新增外部依赖 | — | selector 只用标准语言能力；时间通过注入的 `now()` 读取 |

**下游（依赖本模块）**

| 使用方 | 形式 | 引用符号 |
| --- | --- | --- |
| `web/web-deepseek` 等 4 个 provider | 运行时 + inject `web` | `ctx.web.use`、`WebError` |
| `web/tool-web` | inject `web` | `ctx.web.search/fetch` |
| `cli/doctor`（可选） | inject `web` | `ctx.web.stats()`（本期可不接） |
| `tests/*` | 直接 import | `createSelector` 等纯函数 |

### 5.4 职责与不负责

**职责**

- 维护每个 provider 的滑动窗口统计；
- 对错误做分类，决定是否禁用或计罚；
- 每次搜索计算候选顺序，保持稳定 tie-break；
- 定期按静态顺序探测，避免永久降权；
- 暴露只读统计供诊断。

**不负责**

- 不发请求、不解析响应（provider 的事）；
- 不判断结果相关性、不调用模型 rerank；
- 不持久化统计、不跨进程学习；
- 不改变 `tool-web` 的输出格式（Phase 1）；
- 不处理 `fetch` 的自适应排序。

### 5.5 契约

**`WebProvider`（types.ts，增量）**

- 新增可选 `name?: string`；用于统计与诊断。未提供时 `ctx.web` 以 `provider-<注册序号>` 兜底。
- 其余方法签名不变。

**`WebService`（types.ts，增量）**

- 新增 `stats(): WebProviderStats[]`，只读；不进入模型上下文。
- `search` / `fetch` / `use` / `ready` 签名不变。

**`WebProviderStats`（types.ts，新增）**

- 字段：`name`、`attempts`、`nonEmpty`、`empty`、`errors`、`disabled`、`averageLatencyMs`、`score`。
- 顺序与当前注册顺序一致，便于诊断对比。

**`Config`（index.ts，增量）**

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `adaptive` | `false` | 是否启用自适应排序 |
| `windowSize` | `20` | 每个 provider 保留的最近尝试数 |
| `minSamples` | `5` | 低于该样本数按中性 0 分参与排序，单次抖动不翻盘 |
| `probeEvery` | `10` | 每 N 次搜索按静态顺序探测一次 |

以下常量放在 `selector.ts`，不进入 Config，避免配置膨胀：

- `HIT_WEIGHT = 1`、`ERROR_WEIGHT = 1.5`、`LATENCY_WEIGHT = 0.5`；
- `LATENCY_CAP_MS = 5000`；
- 空结果只通过命中率体现，不单独加罚。

**错误码约定（provider 契约）**

| 条件 | 期望错误码 | 处理 |
| --- | --- | --- |
| 缺 key | `unavailable` | 该 provider 在进程内 disabled，排到最后 |
| 调用方参数错误 | `invalid-request` | 不计入统计 |
| 超时 | `timeout` | 计错误 |
| DNS/连接失败 | `network` | 计错误 |
| 非 2xx | `http` | 计错误 |
| 响应格式异常 | `network` | 计错误 |
| 外层 signal 已中止 | — | 不尝试、不计罚 |

> 现状不一致：`web-deepseek` 缺 key 抛的是普通 `Error`，`web-tavily` / `web-serper` 抛 `WebError('unavailable')`。落地时必须统一，否则缺 key 会被误判为网络错误。

### 5.6 选择算法

```text
order(providers):
    if not adaptive or providers.length <= 1:
        return 静态顺序

    if callCount % probeEvery == 0:
        return 静态顺序                    # 探测，给恢复/新 provider 机会

    active = [p for p in providers if not p.disabled]
    disabled = [p for p in providers if p.disabled]

    sort active by score desc, staticIndex asc   # 样本不足者按 0 分参与
    return active + disabled（静态序）
```

打分（`attempts` 为窗口内尝试数）：

\[
\text{score} =
\begin{cases}
0, & \text{attempts} < \text{minSamples} \\
w_h \cdot \frac{\text{nonEmpty}}{\text{attempts}}
- w_e \cdot \frac{\text{errors}}{\text{attempts}}
- w_l \cdot \min\left(\frac{\text{averageLatencyMs}}{\text{LATENCY\_CAP\_MS}}, 1\right), & \text{otherwise}
\end{cases}
\]

约束与边界：

- **样本不足 `minSamples` 的 provider 按中性 0 分参与排序**，而不是强制排在后面：否则持续失败的主源只要还有样本，就永远压过尚未尝试的后备，自适应无法生效；一次错误也不足以翻盘（默认 `minSamples = 5`）；
- 所有 provider 分数相同 → 按静态顺序，保证可预测；
- 所有 provider 都 disabled → `active` 为空，返回静态顺序，仍尝试并如实抛错；
- 探测调用不改变统计，只改变顺序；
- 成功返回非空后不再尝试后续 provider，未尝试者不记样本；
- 全部为空 → 返回**当前顺序下第一个**空结果（与现有语义一致，但「第一个」可能不再是 DeepSeek）；
- 全部报错 → 抛**最后尝试**的错误；
- 外层 signal 已中止 → 立即停止，不再尝试后续 provider。

错误记录规则：

| 结果 | attempts | nonEmpty | empty | errors | 备注 |
| --- | --- | --- | --- | --- | --- |
| 非空结果 | +1 | +1 | — | — | 记录延迟 |
| 空结果 | +1 | — | +1 | — | 记录延迟 |
| `timeout` / `network` / `http` | +1 | — | — | +1 | 记录延迟可选 |
| `invalid-request` | — | — | — | — | 调用方问题，不计罚 |
| `unavailable` | +1 | — | — | — | 标记 disabled，后续排最后；之后成功返回（非空或空结果）会解除禁用 |
| 外层 signal 中止 | — | — | — | — | 未真正尝试，不计 |

成本保护（AR-09，未实现）：

- 设计上给 provider 增加可选 `costRank?: number`（默认 0；数值越大越贵），仅在自适应排序时作为**上限约束**：付费后端不得因为一次探测/短窗口分数被提升到所有免费后端之前。
- Phase 1 只实现 `disabled` 与静态兜底；`selector.ts` 已用 `shortcut:` 标注该缺口，等 Serper 计费成为实际问题或新增付费源时再升级。

### 5.7 状态生命周期与并发

- 统计随 `ctx.web` 插件实例创建，随 dispose 清空；插件重载即归零。
- TUI 进程内跨会话共享；one-shot 进程每次启动都是空统计，等价于静态顺序。
- 不写文件，不进入 session 日志，不改变「Model-visible ⟺ logged」。
- 并发搜索：顺序在调用开始时快照；统计按每次 attempt 完成后追加。JS 单线程，不需要锁。
- 同一次调用中，已失败的 provider 不会在同一次调用里重试（保持现有语义）。

### 5.8 工具侧反馈（Phase 2，预留）

目标：把「工具调用过程的精准程度」变成一个可计算的信号，而不是只看结果条数。

可用的启发式：

1. **正向**：`web_search` 返回的 URL 在紧随其后的 `web_fetch` 中被使用 → 记为一次有效命中；
2. **负向**：同一查询在短时间内再次 `web_search`，且没有中间的 `web_fetch` → 记为疑似未命中；
3. **中性**：结果被模型直接总结、没有继续抓取 → 无法判断。

落点与代价：

- `tool-web` 需要知道本次搜索由哪个 provider 完成 → 依赖 5.5 的 `name` 与一种带 provider 的返回方式（例如新增 `ctx.web.searchDetail()`，保持 `search()` 兼容）；
- 需要保存「上一次搜索」的 URL 集合与时间戳，跨工具状态放在 `tool-web`，不放 seam；
- 启发式会误判：模型可能抓取无关 URL、可能跨多轮才使用结果、可能并行发起多个搜索；
- 因此 Phase 2 默认关闭，且只作为**低权重**信号，不覆盖 Phase 1 的健康统计。

本期只预留接口设计，不实现。

### 5.9 使用示例

开启自适应（默认关闭，显式写在组合里以便审查）：

```yaml
- insert:
    - id: web-search-backend
      name: 'dsh-mini/web-search-backend'
      config:
        adaptive: true
        windowSize: 20
        minSamples: 5
        probeEvery: 10
```

读取诊断统计（不进入模型上下文）：

```ts
const stats = ctx.web.stats()
// [{ name: 'deepseek', attempts: 12, nonEmpty: 9, empty: 1, errors: 2,
//    disabled: false, averageLatencyMs: 830, score: 0.42 }, ...]
```

关闭时保持现有行为：

```ts
// 不配置 adaptive，或显式 adaptive: false
const hits = await ctx.web.search({ query: 'cordis plugin', maxResults: 5 })
```

### 5.10 注意事项

- **默认关闭**：不配置时行为与当前完全一致；自适应是可选增强，不是默认策略。
- **空结果不等于质量差**：长尾查询可能三家都空；空结果只降低命中率，不加额外重罚。
- **统计是进程内的**：one-shot 每次启动归零；TUI 跨会话共享；不落盘、不跨进程继承。
- **`name` 是统计的身份**：provider 不提供时用 `provider-<序号>` 兜底，诊断价值有限，建议各 provider 显式补。
- **缺 key 错误码已统一**：四个 provider 缺 key 均抛 `WebError('unavailable')`；新增 provider 必须遵守，否则会被误判为网络错误。
- **共享 signal 仍会限制 failover**：Phase 1 至少在中止后停止尝试；真正的每后端预算放 Phase 3。
- **付费后端要设上限**：Serper 免费额度用完后计费，自适应不应静默把请求导向付费源。
- **探测不可省**：没有 `probeEvery`，一次故障可能让某个 provider 永久排在最后。

## 6. 时序图

```mermaid
sequenceDiagram
  participant M as 模型
  participant T as tool-web
  participant W as ctx.web
  participant S as selector
  participant P as providers

  M->>T: web_search(query)
  T->>W: search({query, signal})
  W->>S: order()
  S-->>W: 候选顺序
  loop 每个候选（直到非空或中止）
    W->>P: provider.search()
    alt 非空结果
      P-->>W: results
      W->>S: record(provider, nonEmpty, latency)
      W-->>T: results
    else 空结果
      P-->>W: []
      W->>S: record(provider, empty, latency)
    else 错误
      P-->>W: throw
      W->>S: record(provider, error.code)
    end
  end
  W-->>T: 首个非空 / 首个空 / 最后错误
  T-->>M: 格式化后的结果（Phase 1 不含 provider 标识）
```

## 7. 兼容性与影响

| 变更 | 类型 | 影响 |
| --- | --- | --- |
| `WebProvider.name?` | 增量 | 4 个 provider 补字段；旧 provider 未提供时兜底 |
| `WebService.stats()` | 增量 | 新方法；不破坏现有调用方 |
| `Config.adaptive` 等 4 项 | 增量 | 默认关闭；`cordis.patch.yml` 可不改 |
| DeepSeek 缺 key 错误码 | 行为修正 | 从普通 `Error` 改为 `WebError('unavailable')`；测试与 README 同步 |
| 搜索顺序 | 行为变化（仅开启时） | 同一查询可能走不同后端；返回语义不变 |
| `SearchResult` | 不变 | Phase 1 不增加 provider 字段，避免牵动 TUI 与工具输出 |
| `fetch` 行为 | 不变 | 本期不做自适应 |
| 包导出 | 不变 | 无新增模块、无新 exports |

## 8. 测试要求

| 层级 | 文件 | 用例 |
| --- | --- | --- |
| 纯函数 | `tests/web-selector.spec.ts`（新增） | 窗口淘汰、命中率/错误率打分、稳定排序、minSamples、probeEvery、disabled、并发追加 |
| 集成 | `tests/web.spec.ts` | `adaptive=false` 回归；连续空/错后换源；缺 key 只试一次；全空返回首个空；全错抛最后错误；中止后不再尝试 |
| provider | `tests/web-deepseek.spec.ts` | 缺 key 抛 `WebError('unavailable')`；`name` 存在 |
| provider | `tests/web-serper.spec.ts`、`tests/web-tavily`（现有） | `name` 存在 |
| 工具 | `tests/llm-web.spec.ts` | Phase 1 工具输出不变；Phase 2 再补使用反馈 |

按 AGENTS.md：日常显式运行上述文件；改动跨模块契约或组合时跑全量 `tests/*.spec.ts`。

## 9. 文档与组合变更

| 文件 | 变更 |
| --- | --- |
| `src/web/web/README.md` | 文件职责表加 `selector.ts`；内部关系图；Config；`stats()`；注意事项改为「默认静态、可选自适应」 |
| `src/web/web-deepseek/README.md` | 缺 key 错误码；`name`；优先级说明改为「默认首选，自适应开启后可被调整」 |
| `src/web/web-tavily/README.md` | `name`；与自适应链的关系 |
| `src/web/web-serper/README.md` | `name`；成本提示与自适应上限 |
| `docs/dsh-mini-dependency-map.md` | 新增内部文件 `selector.ts`、import 明细、行数；无新模块 exports |
| `docs/usage.md` | 如何开启 `adaptive`、如何看 `stats()` |
| `src/core/tools/tool-usage-examples.md` | 仅 Phase 2 工具输出变化时更新 |
| `cordis.patch.yml` | 可选显式写 `adaptive: false`；默认不启用 |
| `README.md` | 若启用方式需要用户可见，补一句入口；否则不改 |

## 10. 风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 非确定性增加 | 同一查询可能走不同后端，调试变难 | 默认关闭；`stats()` + 探测；日志记录本次顺序 |
| 小样本抖动 | 一次空结果导致错误降权 | `minSamples`、滑动窗口、探测 |
| 空结果不等于质量差 | 长尾查询误伤 provider | 空结果只降低命中率，不加额外重罚 |
| 付费后端被提升 | 成本不可控 | `costRank` 上限或默认不提升付费源；观察后再开 |
| 缺 key 被误判 | 每次调用浪费一次超时 | 统一 `WebError('unavailable')` 并 disabled |
| 共享超时预算 | 主通道慢超时导致后备无机会 | 中止后立即停止；后续单列 provider 预算 |
| 架构漂移 | selector 反向依赖 provider | selector 只依赖 types；provider 不感知 selector |
| 契约漂移 | 文档与实现不一致 | 按 AGENTS.md 同步 README、测试、依赖图 |

## 11. 分阶段落地

| 阶段 | 内容 | 状态与验收 |
| --- | --- | --- |
| Phase 0 | provider 补 `name`；统一缺 key 错误码；`ctx.web.stats()`（只统计，不调序） | **已实现**；现有测试全过；stats 可读 |
| Phase 1 | selector 纯函数 + `adaptive` 开关 + 静态兜底 + 探测 + 中止后停止 | **已实现**；G1–G5 达成；默认关闭 |
| Phase 2 | `tool-web` 记录搜索与后续 `web_fetch`，接入低权重精准度信号 | 未实现；默认关闭；不覆盖 Phase 1 |
| Phase 3 | per-provider 超时预算（可独立于本需求先做） | 未实现 |

实际落地顺序为 Phase 0 → Phase 1；Phase 3 仍未做，Phase 2 的收益最不确定，留待最后验证。

## 12. 已确认问题

| # | 问题 | 结论 |
| --- | --- | --- |
| Q1 | 「短时间」用最近 N 次还是最近 T 分钟？ | 最近 `windowSize` 次（默认 20），可测试、无时钟依赖 |
| Q2 | 「命中」只算非空，还是要求结果被后续使用？ | Phase 1 只算非空；工具链信号留 Phase 2 |
| Q3 | 自适应默认开还是关？ | 默认关，`adaptive: true` 显式开启 |
| Q4 | 统计是否跨进程持久化？ | 否，进程内，插件重载归零 |
| Q5 | 付费后端是否允许被提升？ | 当前允许（未实现 `costRank`），已用 `shortcut:` 标注；默认关闭降低暴露面 |
| Q6 | `fetch` 是否也要自适应？ | 否，本期只做 search |
| Q7 | `WebProvider.name` 设为可选还是必填？ | 可选，缺省按注册序号补 `provider-<n>` |

## 13. 验收清单

- [x] `adaptive: false` 时 `tests/web.spec.ts` 全部通过，候选顺序与当前一致
- [x] 连续空/错达到窗口阈值后，下一次优先健康 provider（假 provider 测试）
- [x] 缺 key provider 首个 `unavailable` 后进入 disabled，后续不再优先尝试
- [x] 全空返回首个空、全错抛最后错误、首个非空立即返回
- [x] 外层 signal 中止后不再尝试后续 provider
- [x] `ctx.web.stats()` 字段完整且顺序与注册一致
- [x] 无真网络、无新依赖、无跨域 import、无新 exports
- [x] `src/web/web/README.md`、provider README、依赖图、usage 同步
- [x] web 相关测试全部通过；全量 171 项全部通过（此前 `tests/app.spec.ts` 的 logo WIP 已收尾）
