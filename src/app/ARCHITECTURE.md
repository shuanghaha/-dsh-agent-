# dsh-mini TUI 实现架构

> 本文说明 `src/app/` 的整体架构、模块划分、数据流与关键实现方式。
> 设计规范见 [docs/tui.md](../../docs/tui.md)（v3，基准：Claude Code CLI）。
> 域规则见 [AGENTS.md](../../AGENTS.md)（`app` 域、`app → core` 白名单）。

## 1. 整体架构

### 1.1 位置与角色

```
cli/bin.ts（入口）── REPL 模式 ──▶ src/app/index.ts（TUI 壳）──订阅──▶ core/agent-loop（事件流）
        │                                                   │
        ├─ one-shot（-p）：直接 runTurn 打印，不经 TUI        │ 事件来自
        ├─ stdin 管道：同上                                  ├─ llm（deepseek 流式）
        └─ --json：事件流透传                                ├─ tools（fs/web/crawl/task）
                                                            └─ session（事件日志）
```

**核心契约**：`core → app` 禁止（AGENTS.md 第 6 条）——agent-loop 只产出 `AgentEvent`，渲染是订阅者的决定。因此 TUI 是纯消费者：core 零改动，业务工具（crawl/task/web…）以事件形态自动进入界面。

### 1.2 模块划分（8 文件，自研 ~1167 行）

| 文件 | 职责 | 关键导出 |
| --- | --- | ---|
| `index.ts` | TUI 主循环：配色探测、布局根、命令分发、Editor 提交、终端信号、退出 | `startTui(ctx, options)` |
| `mapping.ts` | **AgentEvent → 组件映射**（一个 turn 的渲染状态机） | `TurnRenderer`、`markdownTheme`、`summarizeJson` |
| `commands.ts` | **斜杠命令注册表**：解析、查找、`/help` 生成、11 条内置命令（含会话管理，副作用经 CommandContext） | `createCommands()`、`parseCommand()`、`findCommand()`、`slashCommands()` |
| `layout.ts` | **尺寸断点与行级预算**（纯函数）：宽度档位、摘要长度、状态行档位、logo/提示行显示条件 | `widthClass()`、`summaryLimit()`、`statusDetail()`、`showLogo()`、`showHint()` |
| `editor.ts` | **输入区定制**：`BoxedEditor` 把 `Editor` 的直线边框换成圆角对话框 | `BoxedEditor` |
| `tool-view.ts` | **工具结果的呈现**：参数摘要（内置措辞 + schema 兜底）、结果量、搜索结果解析与结构化排版 | `summarizeToolArgs()`、`paramSchemaOf()`、`primaryArg()`、`summarizeToolResult()`、`parseSearchDigest()`、`formatSearchDetail()` |
| `replay.ts` | 历史回放：`session.events` → 静态组件序列 | `replaySession()` |
| `theme.ts` | 暗/亮两套色板 + 背景亮度判定 + `NO_COLOR` + 三级降级 + 折叠条/详情块样式 | `themeFns()`、`PALETTES`、`schemeForBackground()`、`schemeFromEnv()`、`colorsDisabled()` |
| `brand.ts` | 单行品牌头组件（`render(width)` 自适应）+ 空态像素位图 | `HeaderLine`、`bitmapToBlocks()`、`logoLines()` |

外部依赖仅 **pi-tui 一个**（`@earendil-works/pi-tui@1.5.2`，MIT，Claude Code v2 同款渲染层）。

## 2. 数据流

### 2.1 一个 turn 的完整数据流

```
用户在 Editor 输入 → Enter
  │ onSubmit(text)
  ├─▶ transcript.addChild(Text('> ' + text))          ← 用户消息立即显示（修复②）
  ├─▶ TurnRenderer 启动：Loader（⠋ Thinking…）
  └─▶ for await (AgentEvent of ctx.agents.run(...))
        text-delta   ─▶ 缓冲 + 16ms 批量 ─▶ Markdown.setText（差分渲染，无闪烁）
        tool-call    ─▶ 关闭当前 Markdown 段 ─▶ 工具折叠条（背景条，默认折叠）
        tool-result  ─▶ 更新折叠条（失败转红）；完整内容存入折叠条状态供展开
        turn-end     ─▶ 刷新缓冲 → 清 Loader → 状态行统计
  finally：turnCount/totalTools 累计 → 状态行 setText
```

### 2.2 布局数据流（为什么输入区能吸底）

```
TuiAltScreen（全屏接管，退出时恢复主缓冲并打印完整文档）
  └─ setLayoutRoot(VStack)
       ├─ ScrollView(transcript, { follow: 'end' })   basis:0, grow:1  ← 消息区伸展占满
       └─ VStack[状态行, 命令行, effort行, Editor, 提示行]  basis:'auto' ← 固定底部
```

消息组件一律 `transcript.addChild(...)`（不直接加到 tui）——ScrollView 托管滚动并自动跟随末尾，**输入区与消息区在布局上隔离**，这是"发送即显示 + 输入吸底"的结构保证（修复①②）。

## 3. 关键实现方式

### 3.1 流式渲染（无闪烁）

- `text-delta` 事件入缓冲，**16ms 定时器**批量 `Markdown.setText()`（每秒 ≤60 次渲染）
- 实际重绘由 pi-tui 的**差分渲染**完成：只更新变化的行；`CSI 2026` 同步输出避免撕裂
- 工具调用会"关闭"当前 Markdown 段（`closeSection`），下一段 delta 开新组件——保证工具条在消息流中的**位置正确**（不会跳回上方）

### 3.2 工具折叠条状态机

```
tool-call 事件 ─▶ 关闭当前段 ─▶ 背景 Text（▓ tool {参数摘要60字} (/expand 查看)）─▶ 入 toolEntries[]
tool-result 事件 ─▶ 回查 toolEntries（按 toolCallId 精确匹配，name 兜底）─▶ isError 时换红底红字
/expand [n] ─▶ 展开第 n 条（详情 Text 插入 transcript；再执行同一条即收起 removeChild）
```

完整内容始终存于折叠条状态与 `.local/crawl/*.jsonl`（不重复请求）。

### 3.3 品牌像素 logo（DSH）

- 位图：D/S/H 三字母各 5×5 像素 + 2 列间隙 = **19×5 的 0/1 矩阵**，硬编码于 `brand.ts`
- 渲染：**全块字符**（`1 → █`、`0 → 空格`）——每像素一个完整字符块，任何等宽字体下无缝（半块字符 `▀▄` 在部分终端有 1px 缝隙，已弃用）
- 真彩色：`#7fb8ff`（浅蓝）；`COLORTERM` 不支持时自动降级 256/16 色

### 3.4 会话回放

- `--session` 启动时若存在历史：`session.events` 直接遍历渲染（用户 `>` 行、助手 `●` 行、工具折叠条）
- 回放结束打黄色通知行 `⚠ session replayed — N messages loaded`
- 渲染与实时 turn 共用同一套组件形态（回放无 Loader/流式，纯静态）

### 3.5 取消与退出

- Ctrl+C（turn 中）→ `controller.abort()` → agent-loop 产出 `turn-end(reason: 'aborted')` → 打印 `● (cancelled)` → Editor 恢复
- Ctrl+D / `/exit` → `ctx.sessions.flush()` → `tui.stop({ preserveScreen: true })` → 进程退出

`preserveScreen` 在这里的含义是**不要回写画面**：默认 `stop()` 会把最后一帧整屏重新打印到主缓冲区
（`afterTerminalStop` 里逐行 `\r\x1b[2K` + 内容），退出后 scrollback 会多出 header / 状态行 /
输入框边线 / 提示行。终端模式恢复与这个开关无关，两种模式都由 `terminal.stop()` 负责。

### 3.6 配色自适应（暗 / 亮）

组件在构造时就把 ANSI 烘焙进字符串，所以配色必须**先定后建**。`startTui` 的时序因此是：

```text
tui.start()                      // 进 AltScreen，开始接收输入
  → queryTerminalColors(100ms)   // OSC 11 取终端默认背景
  → schemeForBackground(bg)      // 相对亮度 > 0.179 → light，否则 dark
  → themeFns(scheme)             // 取该色板的 9 个前景色函数
  → 建 header / replay / Editor / dock
```

- 兜底顺序：`DSH_THEME` 环境变量 → 探测结果 → 暗底
- 探测失败（不回 OSC 11、tmux 未透传、重定向）不阻塞启动，100ms 后按暗底继续
- 色值只存在于 `theme.ts`；`mapping` / `replay` 通过 `fns.toolRow()` 与 `fns.palette` 取背景色，不再 import 常量
- 运行时切换主题需重建组件（颜色已烘焙），本版不做

### 3.7 斜杠命令（唯一的功能入口）

功能不绑按键：输入 `/` 弹候选，提交时先过命令表，命中就地执行、绝不发给模型。

```text
Enter
  → parseCommand(text)           // '/expand 2' → { name: 'expand', args: ['2'] }
  → findCommand(commands, name)  // 名字或别名命中
  ├─ 命中  → command.run(ctx, args)   // 副作用经 CommandContext 注入
  └─ 未命中 → 报 '✗ 未知命令'，不进模型
  → 否则交给 ctx.agents.run()
```

- `createCommands()` 返回命令数组，顺序即 `/help` 与补全菜单的顺序；`/help` 由注册表生成，不手写
- `slashCommands()` 投影成 pi-tui 的 `SlashCommand`（**名字不带斜杠**），交给 `CombinedAutocompleteProvider` + `editor.setAutocompleteProvider()`
- `CommandContext` 把 transcript、退出、清屏、展开等副作用注入进来，命令本身是纯逻辑，可直接单测
- 命令**优先于 busy 判断**：turn 进行中仍可 `/expand`、`/help`、`/exit`
- 不设功能快捷键；只保留 Esc / Ctrl+C / Ctrl+D 三个终端信号（`Ctrl+O` 已移除）

### 3.8 空态与尺寸断点

随宽度变化的部分一律实现 `Component.render(width)`，构造时**不烘焙**宽度——`ScrollView` 会预留边距，`terminal.columns` 算出来的值会多 1 列。高度不够时组件返回**零行**（空数组），VStack 自动让出高度。

| 断点 | 影响 |
| --- | --- |
| 宽度 `<72` | header 只留左半；状态行只留 `● 状态 · 轮数`；摘要 24 字；提示行只留 `/help` |
| 宽度 `72–99` | 状态行加工具数与 token；摘要 40 字 |
| 宽度 `100–139` | 状态行加 tok/s 与缓存命中；摘要 60 字 |
| 宽度 `≥140` | 同上（不额外加内边距，终端里居中会破坏左对齐阅读线） |
| 高度 `<20` | 提示行返回零行，dock 由 5 行降为 4 行 |
| 高度 `<28` 或 宽度 `<44` | 空态跳过像素 logo，只留 2 行引导 |

空态由 `EmptyState` 组件承担（身份 + 能力 + 入口），首条消息前与 `/clear` 后出现；
logo 是 19×5 位图、每像素 2 列（38 列宽），用前景 `█` 渲染——背景色块会被行合成器吃掉（D30）。

## 4. 扩展点（预留）

| 方向 | 路径 |
| --- | --- |
| 新命令 | `commands.ts` 的 `createCommands()` 加一条；`/help` 与补全自动生效 |
| 新事件类型（如 diff 预览） | `mapping.ts` 加一个分支 + 组件 |
| 亮色主题 | 已实现（`theme.ts` 双色板 + OSC 11 探测）；运行时切换需重建组件 |
| 全屏切换回追加式 | `TuiAltScreen` → `TuiMainScreen`（渲染器已隔离） |
| 图片内联（视频帧） | pi-tui `Image` 组件（Kitty/iTerm2 协议终端） |
| token/费用实时显示 | 需先在 `core/llm` 契约透传 usage（v2） |

## 5. 测试

| 测试 | 覆盖 |
| --- | ---|
| `tests/app.spec.ts` | 位图尺寸/形状、全块渲染字符集、参数摘要截断 |
| `tests/theme.spec.ts` | 背景→色板判定、`DSH_THEME` 覆盖、两套色板对比度下限（G1） |
| `tests/commands.spec.ts` | 命令解析/别名/`/help` 对齐、各命令副作用、`/expand` 参数校验、`/` 补全回填；另含 /sessions 标记当前、/new busy 拒绝、/session 切换与不存在提示 |
| `tests/layout.spec.ts` | 宽度档位边界（72/100/140）、摘要长度、状态行档位、提示行与 logo 的显示条件；另含 `resolveExpandIndex`（跨轮定位）与 `contextLevel`（水位） |
| `tests/editor.spec.ts` | 圆角边线（`╭ ╮ ╰ ╯`）、边线宽度等于视口、窄视口退化不超宽 |
| `tests/theme.spec.ts` | 另含：`NO_COLOR` 下所有颜色函数恒等、锚点保留、未设时确实出 ANSI |
| `tests/agent.spec.ts` | 另含：`turn-end.contextTokens` 取最后一步 `promptTokens`，而 `usage` 仍是累加 |
| `tests/tool-view.spec.ts` | 搜索解析（含非搜索输出返回 undefined）、参数压扁、结果量、详情排版；另含 schema 兜底路径（虚构工具 `weather_query`） |
| pty 冒烟 | `script -qec "timeout 4 node bin.ts --session smoke"`——4 秒不崩（exit 124） |
| 交互验证 | 真机 TTY 手测（流式/折叠/取消/回放/命令） |

## 模块关系图

```mermaid
flowchart LR
    subgraph cli["cli 域"]
        bin["bin.ts<br/>参数解析 · 组合装配 · preset 链"]
    end
    subgraph app["app 域（TUI 交互壳层）"]
        index["index.ts<br/>startTui 主循环：<br/>配色探测 → 布局根 → 事件泵"]
        commands["commands.ts<br/>斜杠命令注册表<br/>（纯描述，副作用经 CommandContext）"]
        mapping["mapping.ts<br/>AgentEvent → 组件<br/>TurnRenderer（含 detailCount）"]
        toolview["tool-view.ts<br/>工具行摘要 / 搜索结构化"]
        replay["replay.ts<br/>session 事件 → 静态组件"]
        brand["brand.ts<br/>Header / 空态 / logo"]
        editor["editor.ts<br/>BoxedEditor"]
        theme["theme.ts<br/>色板 / NO_COLOR"]
        layout["layout.ts<br/>断点 / 水位 / expand 定位（纯函数）"]
    end
    subgraph core["core 域（只经 index.ts 引用）"]
        sessions["session<br/>事件日志 + list()"]
        agents["agent<br/>create / get / run"]
        tools["tools<br/>注册表 + schema"]
    end

    bin -->|"startTui(ctx, options)<br/>传入 agent / presetChain"| index
    index -->|"createCommands() 注册<br/>CommandContext 注入副作用"| commands
    commands -->|"/new · /sessions · /session"| index
    index -->|"AgentEvent"| mapping
    mapping --> toolview
    index -->|"--session 启动 / /session 切换"| replay
    index --> layout
    index --> brand
    index --> editor
    theme -.->|"fns 注入全部组件"| mapping
    theme -.-> brand
    index -->|"sessions.list / get / append<br/>agents.create / get / run"| core
    mapping -.->|"永不 import"| core
```

要点：`commands.ts` 是纯命令描述，副作用全部经 `CommandContext` 由 `index.ts` 注入——单测只需要一个 stub。
`mapping.ts` 与 `replay.ts` 都只订阅事件，不 import core 内部文件（模块契约第 1 条）。
