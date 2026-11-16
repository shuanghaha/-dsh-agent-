# dsh-mini TUI 对话界面设计

> 版本：3.1（待审核）　日期：2026-11-16　日期：2026-11-16
> 视觉基准：**Claude Code CLI 实拍界面**（用户截图，v2.1.312）——即 pi-tui 的真实渲染效果
> 实现载体：**pi-tui**（`@earendil-works/pi-tui`，Claude Code v2 同款渲染层）
> 状态：**设计稿，审核通过后再实现**
> 变更：v3 相对 v2 **切换设计基准**（桌面版复刻 → Claude Code CLI 同款），布局大幅简化

---

## 1. 概述

### 1.1 目标

把 dsh-mini 的 REPL 升级为 **Claude Code 风格的终端对话界面**：

- 简洁清爽：少框、多留白、层次靠**字重与语义色**而不是边框
- 柔和配色：暖黑背景、亮灰正文、克制的黄与橙
- 圆角与柔和元素：`●` 圆点、胶囊标签、无锐利边框
- 完整功能：现有全部能力（工具调用、子代理、搜索、会话、折叠查看）在新界面下**原样可用**——TUI 只是壳，core 零改动

### 1.2 设计原则

| 原则 | 含义 |
| --- | ---|
| **以 Claude Code 实拍为准** | 元素取舍以截图为唯一依据：头部品牌块、极简输入线、底部状态行、模式提示行 |
| **信息密度靠留白** | 不用重边框包裹消息；区域分隔用细线与空行 |
| **语义色克制** | 全界面只有 4 种彩色：品牌橙（装饰）、黄（系统提示/模式行）、红（错误）、绿（成功确认）——其余是灰阶 |
| **最小自研** | pi-tui 承担渲染/输入/Markdown/Loader；自研仅事件映射层与主题 |

### 1.3 非目标

- 不做鼠标支持；不做多主题；不右对齐消息（Claude Code 的消息流是全宽左对齐——**放弃 v2 的右对齐框**）
- 不改 `core/*`；one-shot / stdin 模式保持原样

---

## 2. 设计基准（Claude Code 实拍逐元素提取）

| 截图元素 | 提炼 |
| --- | ---|
| **头部品牌块** | 像素图标 + `Claude Code v2.1.312`（白粗）+ `deepseek-v4-flash with high effort · API Usage Billing`（灰）+ `~/deepseekharness_demo01`（灰）——三行，无框 |
| **系统通知行** | `⚠ Model "…" isn't recognized · context assumed 200k` —— **黄色**，一行，说明性文字接续灰色 |
| **底部状态行** | 左：`● full  $0.00  0s`（● 绿点 + effort 档位 + 费用 + 耗时）；右：`Review  Audit  Board  Details [-]`（功能词，灰白）+ 下行右对齐 `● high · /effort` |
| **输入行** | 一条细横线之下，`> ` 提示符 + 输入文本——**无框**，极简 |
| **模式提示行** | `▶▶ auto mode on (shift+tab to cycle) · ← for agents` —— **黄色**，位于输入行之下 |
| 整体 | 全宽左对齐、无右对齐元素、无日期线、无重边框；层次全部来自灰阶与两处彩色 |

**v2 → v3 的取舍变化**：右对齐框、日期分隔线、大圆角输入框**移除**（GUI 语言在终端里过重）；工具折叠条、流式 Loader、状态统计**保留**（两者是 pi/agent 通用机制）。

---

## 3. 技术选型

- 载体：**pi-tui**（`@earendil-works/pi-tui`，MIT）——与 Claude Code v2 同款渲染层
  - 用到的组件：`Text`、`Markdown`、`Loader`、`Editor`、`Container`、`Box`
  - 渲染器：`TuiMainScreen`（保留终端 scrollback；`TuiAltScreen` 留 v2）
  - 内置解决：差分渲染（无闪烁流式）、CJK 宽度、bracketed paste、快捷键解析（`matchesKey`）
- **前置条件**：Node ≥ 22.19（服务器当前 22.14.0 → 升级 `.local/bin/node`）
- 新增依赖：仅 pi-tui 一个（pin 精确版本；AGENTS.md 例外记录：TUI 基建换数百行高风险自研）

---

## 4. 界面布局（全景）

```
（TuiAltScreen：全屏布局——消息区 ScrollView 滚动、底部固定区；退出恢复主缓冲）

  [DSH] dsh-mini v1.0.0                                    ← 品牌块第 1 行（像素 logo 浅蓝 + 名 + 版本，白粗）
  deepseek-v4-flash · session: work                     ← 第 2 行（灰：模型 · 会话）
  ~/deepseekharness_demo01                              ← 第 3 行（灰：工作目录）

  ⚠ session replayed: 14 messages loaded                ← 系统通知行（黄，如有回放/警告）

  （消息流，全宽左对齐）
  > 查 requests 的依赖树 depth 1，告我哪些包 license 冲突     ← 用户消息（> 前缀，白）
  ▓ crawl_seed {"seed":["requests"],"depth":1} …(ctrl+o)    ← 工具折叠条（保留 v2 设计）
  ● requests 树共 5 个节点，双源核验 100%……                   ← 助手回复（● 橙点，Markdown 流式）

  （底部对话框区块，固定视口下沿）
  ● full  3 turns · 53 steps · 221 tok/s · 2.3M tok · 缓存 98% · 12s   ← 统计行（对话框上沿）
  ╭──────────────────────────────────────────────╮
  │ > 再看看 crawl 域的测试覆盖率_                          │   ← 输入框（圆角容器）
  ╰──────────────────────────────────────────────╯
  ▶▶ tools auto · esc interrupt · ctrl+o expand tools        ← 模式提示行（黄）
```

---

## 5. 组件规范

### 5.1 品牌头部块

| 行 | 内容 | 样式 |
| --- | --- | ---|
| 1 | **`DSH` 像素字 logo（浅蓝）**，右侧并排 `dsh-mini v<版本>` | logo 用 19×5 位图（D/S/H 三字母）+ `▀▄█` 半块字符渲染，色值 `#7fb8ff`；名称白粗；版本弱灰 |
| 2 | `<model> · session: <name>` | 弱灰；模型名白 |
| 3 | 工作目录 | 弱灰 |

- logo 位图定义（写入 `brand.ts`，渲染零歧义）：

```
D: [01111,10001,10001,10001,01111]
S: [01111,10000,01111,00001,01111]
H: [10001,10001,11111,10001,10001]
```

- 渲染（v3.1 修正）：位图每行 → **空格序列 + ANSI 24-bit 背景色段**（`1` 段蓝底、`0` 段无底）——背景色填满整个字符格，**无字形缝隙**（`█`/`▀▄` 字符方案在部分终端字体下像素间有缝，实测已弃用）
- 降级：无 truecolor 时渲染为纯文字 `DSH`
- **不使用 `✳` 装饰符**（v2 遗留，已移除）

### 5.2 系统通知行

- 触发：会话回放、模型未配置、缓存目录不可写等**一次性系统信息**
- 样式：`⚠ ` 前缀黄色（`#d4a72c`）+ 说明正文灰；出现在头部块之下、消息流之上

### 5.3 消息流（全宽左对齐 + 自动滚动）

- ScrollView 保存引用；**每次消息/工具组件追加后显式滚动到底部**——不依赖隐式 follow，杜绝「输出要手动滚动才可见」（v3.0 实测问题）
- 根因记录：v3.0 消息组件加在 Editor 之后的文档流位置；v3.1 AltScreen + ScrollView + 显式滚尾三重保证

| 消息 | 渲染 |
| --- | ---|
| **用户** | `> ` 前缀（弱灰）+ 正文（主色白）。**无框**——Claude Code 的用户输入即此形态；多行输入逐行以 `>` 起始 |
| **助手** | `● `（品牌橙圆点）+ `Markdown` 组件流式（pi-tui 差分渲染）；多段合并一个组件 |
| **Thinking** | `Loader`（`⠋ Thinking…`，斜体弱灰）；首个 delta 到达移除并创建 Markdown 组件 |
| **工具折叠条** | 保留 v2 设计：`▓ <tool> <参数摘要60字> (ctrl+o to expand)`——但背景改为**弱化灰底**（Claude Code 无绿条，用 `#232320`），执行中右侧 mini Loader；失败态红字红底 `▓ ⚠ …` |
| **工具展开** | Ctrl+O 展开最近折叠条：完整参数 + 结果正文（从 session 事件取） |
| **turn 统计** | 不再单独打印状态条（并入 5.4 底部状态行） |

### 5.4 底部对话框区块（统计行 + 圆角输入框 + 模式行）

```
● full  3 turns · 53 steps · 221 tok/s · 2.3M tok · 缓存 98% · 12s    tools sessions replay [/help]
```

- 左：`●`（绿=空闲/橙=工作中）+ **实时统计**：轮数 · 步数 · tok/s（输出 token ÷ 累计秒）· 累计 token · 缓存命中%（cache_hit ÷ prompt_tokens）· 本轮耗时
- **位置语义：统计行是对话框区块的上沿**，紧贴输入框——缓存命中/token 显示在对话框处（用户裁决）
- 数据来源：**core/llm 契约扩展**（v3.1）——`StreamEvent` 新增 `usage` 事件；`llm-deepseek` 请求加 `stream_options: { include_usage: true }`，解析流末尾 usage 块；`agent-loop` 聚合透出
- 右：**命令词** `tools` `sessions` `replay` `[/help]`——v1 仅 `[/help]` 可用（列出快捷键），其余显示"v2"
- 费用显示留 v2（需单价表配置）
- 下行右对齐：`● high · /effort`（thinking 级别，v1 静态显示 `medium`）

### 5.5 输入框（圆角容器）

- `Editor` 组件置于**细圆角边框容器**内（边色 `#3a3a38` 柔和；`EditorTheme.borderColor` 已就绪）——有容器感但不过度装饰
- 多行：Shift/Alt+Enter（Editor 原生）；行数无上限，超过视口 1/3 内部滚动
- placeholder（空态）：`type a message · enter to send`（弱灰）
- turn 进行中：Editor 禁用置灰，输入缓冲保留

### 5.6 模式提示行

- 位置：输入行之下（最底行），常驻
- 内容（黄）：`▶▶ ` 前缀 + 模式/提示信息
- v1 固定文案：`▶▶ esc interrupt · ctrl+o expand tools · /help commands`
- v2 演进为真实模式循环（shift+tab 切换工具确认策略）

---

## 6. 交互设计

### 6.1 生命周期

| 阶段 | 行为 |
| --- | ---|
| 启动 | 不清屏；打印品牌头部块；有 `--session` 则回放 + 黄色通知行 |
| 输入 | Editor 聚焦；Enter 发送 |
| turn 中 | Loader → Markdown 流式 → 工具折叠条（可 Ctrl+O）；状态行 `●` 变橙（工作中） |
| 取消 | Ctrl+C → abort → `● (cancelled)` 弱灰；Editor 恢复 |
| 退出 | Ctrl+D 或 `/exit` → `sessions.flush()` → pi-tui `stop()` → 退出 |

### 6.2 按键表

| 按键 | 输入态 | turn 中 |
| --- | --- | ---|
| Enter | 发送 | — |
| Shift/Alt+Enter | 换行（Editor 原生） | — |
| ↑/↓ | 历史 / 多行移动 | — |
| Esc | 清空输入 | abort |
| Ctrl+C | 清空；1s 内两次→退出 | abort |
| Ctrl+O | — | 展开/收起最近工具条 |
| Ctrl+D | 退出 | abort 后退出 |
| Ctrl+U | 清空当前行 | — |
| `/help` | 列出全部按键与命令 | — |

### 6.3 流式渲染

- pi-tui 差分渲染承担重绘；事件层将 `text-delta` 入缓冲、16ms 批量 append 到 Markdown 组件
- Thinking Loader 与正文组件的切换由 `tool-call`/首个 delta 事件触发

### 6.4 会话回放

- `deriveMessages()` → 静态渲染：用户 `> ` 行、助手 `●` 组件、工具折叠条
- 回放完：黄色通知行 `⚠ session replayed: N messages loaded`（5.2 形态）

---

## 7. 视觉规范（色值取自 Claude Code 实拍）

| 用途 | 色值 | 说明 |
| --- | --- | ---|
| 背景 | 终端原生（不改） | 用户自己的终端主题 |
| 主文本 | `#d4d4d4` | 正文/输入 |
| 白粗（品牌名、强调） | `#f4f4f4` bold | 头部第 1 行、工具名 |
| 次要灰 | `#8a8a8a` | 模型行、目录、参数摘要 |
| 弱灰 | `#5a5a5a` | 提示行、分隔线、placeholder |
| **品牌橙**（`●`、logo、装饰） | `#d97757` | 与桌面版一致的强调色 |
| **像素蓝**（DSH logo） | `#7fb8ff` | 111 | 仅品牌头部 logo；柔和浅蓝 |
| **黄**（`⚠` 通知、`▶▶` 模式行） | `#d4a72c` | 系统级信息专用 |
| 红（错误） | `#e5534b` | 工具失败、turn 失败 |
| 绿（状态点空闲） | `#28c840` | 状态行 `●` |
| 橙（状态点工作中） | `#d97757` | turn 进行中 |
| 分隔线 | `#2a2a28` | 输入线上方细线 |
| 工具条底 | `#232320` | 折叠条背景（弱化，不用 v2 的绿） |
| 工具条失败底 | `#2a1f1f` | 红字红底 |

降级：Truecolor → 256 → 16 自动；色值集中 `tui/theme.ts`。

### 7.1 排版规则（v3.1 收紧）

| 规则 | 值 |
| --- | ---|
| 行距 | **单倍**，组件间不自动插空行（v3.0 松散间距实测已修） |
| turn 间距 | 1 空行（仅 turn-end 与下一条用户消息之间） |
| Markdown 段落 | 由组件内部决定，不额外加 paddingY |
| 工具条 | 全宽背景条，上下不 padding，行首 `▓` |
| 宽字符 | pi-tui 内置处理 |

---

## 8. 实现计划

### 8.1 文件结构

```
src/cli/tui/
  index.ts     TUI 主循环（pi-tui 装配、AgentEvent→组件映射、按键）
  theme.ts     色值常量与降级
  mapping.ts   事件→组件映射（Loader/Markdown/工具条状态机/状态行）
  replay.ts    deriveMessages → 静态组件
  brand.ts     品牌头部块（DSH 像素位图 + 半块渲染 + 三行信息）
```

### 8.2 前置与改动

| 项 | 说明 |
| --- | ---|
| Node 22.14 → 22.19+ | 替换 `.local/bin/node`（官方二进制）；pnpm 锁文件不变 |
| `package.json` | + `@earendil-works/pi-tui`（pin 版本） |
| `cli/bin.ts` | REPL 分发到 TUI；one-shot/stdin 不变 |
| `AGENTS.md` | 依赖例外记录（TUI 基建理由） |

### 8.3 里程碑

| 里程碑 | 内容 | 验收 |
| --- | --- | ---|
| T0 | Node 升级 + 装 pi-tui + 品牌头部块 + Editor 回显 | 启动见三行头部 + 底部状态行 + 输入线 |
| T1 | 事件映射：Loader → Markdown 流式；工具折叠条 | 真跑一次 turn：流式无闪烁、折叠条可 Ctrl+O |
| T2 | 底部状态行（● 颜色态/计数/命令词）+ 模式提示行 + 通知行 | 状态行随 turn 更新；通知行触发正确 |
| T3 | 回放 + Ctrl+C 中断 + `/help` + 全按键矩阵 | `--session` 回放完整；中断恢复正常 |
| T4 | **logo 背景色块渲染**（修分割）+ ScrollView 显式滚尾（修手动滚动）+ 排版收紧 | logo 无缝；发送即显示；无松散空行 |
| T5 | **usage 透传链路**（llm 契约 → agent-loop → 状态行统计） | 状态行实时显示 tok/s / 累计 tok / 缓存命中% |

### 8.4 功能保持清单（"原有功能不变"的核对表）

| 功能 | 在 TUI 中的形态 |
| --- | ---|
| 全部工具（crawl_seed / read / write / web_* / task…） | 经 `ctx.agents.run()` 原样工作，界面只换壳 |
| 子代理（task） | 子代理在各自 session 渲染（本轮不嵌套 TUI，摘要回主界面） |
| 工具折叠查看 | Ctrl+O（新增交互，取代翻 jsonl） |
| 会话续聊 | `--session` + 回放 |
| 取消 | Ctrl+C（接 controller.abort） |
| one-shot / stdin / `--json` | 保持原 CLI 形态不变 |

---

## 9. 设计决策记录（v3）

| # | 议题 | 决策 | 理由 |
| --- | --- | --- | ---|
| D1 | 设计基准 | **Claude Code CLI 实拍**（弃桌面版复刻） | 用户裁决："这种设计确实更好看"——简洁 > 装饰 |
| D2 | 用户消息样式 | `> ` 前缀全宽左对齐，**无框**（弃 v2 右对齐框） | 与基准一致；终端里框是 GUI 语言 |
| D3 | 日期分隔线 | **移除** | 基准中不存在；时间信息由消息时间戳承担（v2 的时间戳也一并移除，消息流更干净） |
| D4 | 输入区 | 细横线 + `> `，**无大框**（弃 v2 圆角框） | 同 D1 |
| D5 | 工具折叠条 | **保留**，底色改弱化灰 | 折叠/展开是 pi 验证的最佳机制，底色随基准调性 |
| D6 | 载体 | pi-tui（TuiMainScreen） | Claude Code v2 同款；效果已被用户亲眼确认 |
| D7 | 费用显示 | **v3.1 修订：token/缓存统计进状态行**（usage 透传，见 D12）；费用（需单价表）仍留 v2 | 用户要求显示缓存命中与 token 消耗（参考图） |
| D8 | 模式提示行 | v1 静态快捷键提示（黄），v2 做真实模式循环 | 占位基准中的位置，先诚实显示现有能力 |
| D9 | logo | **DSH 像素字**（19×5 位图，浅蓝 `#7fb8ff`，半块渲染）；**移除 `✳`** | 用户裁决：✳ 无辨识度；文字 logo 零歧义，位图数据代码化渲染精确可控 |
| D10 | logo 渲染 | **空格 + ANSI 背景色块**（弃 `█`/`▀▄` 字符方案） | 字符字形在部分终端字体下不满格/有缝，背景色填满 cell 无缝 |
| D11 | 滚动 | ScrollView 显式滚尾（每次追加后 scrollTo end） | v3.0 出现「输出要手动滚动才可见」 |
| D12 | usage 透传 | **core/llm 契约扩展**：`StreamEvent.usage` 事件 + deepseek `stream_options.include_usage`；agent-loop 聚合透出 `turn-usage` | 状态行显示 token/缓存命中（用户要求，撤销 D7 的 v1 不做） |
| D13 | 对话框区块 | **统计行 + 圆角输入框 + 模式行组合为「对话框区块」**：统计行紧贴输入框上沿，输入框恢复圆角容器（边色柔和） | 用户裁决：缓存命中/token 显示在对话框处；输入区需要容器感（一条线太弱） |
