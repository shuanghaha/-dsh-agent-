# app — TUI 对话界面

> 状态：**设计 v4.10；P1–P11 全部已实现**
> 设计规范：[docs/tui.md](../../docs/tui.md)　实现载体：pi-tui（`@earendil-works/pi-tui@1.5.2`）

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 436 | TUI 主循环：配色探测、布局根、轮次登记（跨轮 expand）、会话切换/新建、preset 一致性、命令分发、终端信号 |
| `editor.ts` | 30 | `BoxedEditor`：把 `Editor` 的直线边框换成圆角对话框 `╭─╮ / ╰─╯` |
| `mapping.ts` | 273 | AgentEvent → 组件映射：Loader / Markdown 流式 / 工具折叠条 / 详情展开 / 错误三段式 |
| `tool-view.ts` | 191 | 工具结果呈现：参数摘要（内置措辞 + schema 兜底）、结果量、搜索结果解析与结构化排版 |
| `commands.ts` | 207 | 斜杠命令注册表：解析、查找、`/help` 生成、11 条内置命令（含 /new、/sessions、/session 切换） |
| `layout.ts` | 82 | 尺寸断点与行级预算：宽度档位、摘要长度、状态行档位、logo/提示行显隐、expand 跨轮定位与上下文水位（纯函数） |
| `theme.ts` | 186 | 暗、亮两套色板（含品牌渐变与 logo 专属色）；背景亮度判定；`NO_COLOR`；`paint()` / `paintCell()`；折叠条与详情块 |
| `brand.ts` | 280 | 品牌头（三段渐变 + 启动闪光）、半块像素 logo、空态引导；均按 `render(width)` 自适应 |
| `replay.ts` | 40 | 历史回放：session 事件 → 静态组件序列 |

行数为 2026-11-26 实测值，改动后请同步（AGENTS.md 文档约定）。

## 模块内关系图

```mermaid
flowchart TD
  index["index.ts<br/>主循环：装配、配色探测、命令分发"]
  mapping["mapping.ts<br/>AgentEvent → 组件映射（状态机）"]
  commands["commands.ts<br/>斜杠命令注册表"]
  replay["replay.ts<br/>session 事件 → 静态组件"]
  theme["theme.ts<br/>暗/亮色板 + 探测"]
  brand["brand.ts<br/>单行品牌头 + 位图"]

  index --> mapping
  index --> commands
  index --> replay
  index --> brand
  index --> theme
  mapping --> theme
  replay --> theme
```

一个 turn 的数据流（`app` 只是订阅者）：

```mermaid
flowchart LR
  user["用户按键"] --> editor["Editor（pi-tui）"]
  editor -->|onSubmit| loop["ctx.agents.run()<br/>agent-loop（core）"]
  loop -->|text-delta| md["Markdown 流式"]
  loop -->|tool-call / tool-result| row["工具折叠条"]
  loop -->|turn-end| dock["状态行"]
  subgraph core ["core 域（零改动）"]
    loop
    sess["sessions"]
  end
  loop --> sess
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用 |
| --- | --- | --- |
| `core/agent` | type-only | `AgentHandle` |
| `core/session` | type-only | `Session`（回放） |
| `llm/llm` | type-only | `LlmUsage`（统计行） |
| `@earendil-works/pi-tui` | 运行时 | `ProcessTerminal`、`TuiAltScreen`、`Editor`、`Markdown`、`Loader`、`Text`、`Container`、`ScrollView`、`VStack`、`matchesKey`、`styleText`、`parseColor`、`getTerminalColorMode` |

`app` 只依赖 `core` 的**类型**与 `ctx` 上的服务方法，不 import 任何 core 实现；`core → app` 是禁止方向（AGENTS.md 第 6 条）。

**下游（依赖本模块）**

| 对象 | 形式 |
| --- | --- |
| `cli/bin.ts` | 动态 import `startTui()`，仅在 REPL（TTY）模式 |

`app` 不在 `package.json` 的 `exports` 里——它不是可被外部引用的插件，只是 cli 的内部分支。

## 职责

- 把 `ctx.agents.run()` 产出的 `AgentEvent` 流渲染成终端界面（流式文本、工具条、状态行）
- 终端能力适配：配色探测、颜色模式降级、布局根（视口 / 追加式兜底）
- 输入交互：斜杠命令分发、Editor 提交、终端信号（中断 / 退出）、会话回放
- 退出前 `ctx.sessions.flush()`

## 不负责

- 不产生任何模型请求、不解析工具参数、不写 session 事件——渲染层只读事件
- 不定义插件组合（组合是 `cordis.patch.yml`）
- 不做 one-shot / stdin / `--json` 输出（这些在 `cli/bin.ts` 直接处理，不经 TUI）
- 不实现业务能力：命令只是入口，真正的动作仍走 `ctx.agents.run()` 与既有工具

## 契约

- `startTui(ctx, options)` 阻塞至用户退出，返回退出码；`options` 提供 agent、会话名、model、version、cwd
- **配色时序**：`tui.start()` → `queryTerminalColors(100ms)` → `themeFns(scheme)` → 建组件。顺序不可交换——组件构造时就把 ANSI 烘焙进字符串
- **配色兜底**：`DSH_THEME=dark|light` → 终端背景探测 → 暗底
- **功能入口即命令**：所有可执行动作都是 `commands.ts` 里注册的一条命令；不设功能快捷键，`/help` 由注册表生成
- **命令优先于模型**：提交内容若以 `/` 开头且能命中命令，就绝不发给模型；未知命令就地报错
- **core 零改动**：渲染需要的新数据必须先扩展 core 契约再消费（usage 已按此链路打通）
- 颜色只存在于 `theme.ts`；其余文件通过 `ThemeFns` 取色，不出现色值字面量

实现状态（详见 [tui.md §11.1](../../docs/tui.md)）：

| 批次 | 内容 | 状态 |
| --- | --- | --- |
| P1 | 双主题色板 + 背景探测 | ✅ 已实现 |
| P2 | header 1 行 + dock 去重（7→5 行）+ 删重复快捷键行 | ✅ 已实现 |
| P2b | 斜杠命令体系（注册表 / 补全 / 8 条命令 / 未知命令拦截） | ✅ 已实现 |
| P3 | 空态（品牌 + 引导） | ✅ 已实现 |
| P4 | 宽度 4 档 / 高度 3 档断点 | ✅ 已实现 |
| P5 | 组件状态补全（busy / truncated / 错误三段式） | ✅ 已实现 |
| P6 | 视觉打磨（编辑区去边线 → dock 3 行、工具条 `▌` 锚点、状态行三档灰、空态示例） | ✅ 已实现 |
| P7 | `NO_COLOR` 支持（自实现，pi-tui 不认） | ✅ 已实现 |
| P8 | 圆角对话框 + 品牌渐变/闪光 + 指标下移（tok / 缓存 / 上下文） | ✅ 已实现 |
| P9 | 工具结果按语义呈现（参数压扁 / 条数·耗时 / 搜索结果结构化） | ✅ 已实现 |
| P10 | 参数摘要 schema 驱动（新工具零改动）+ [使用文档](../../docs/usage.md) | ✅ 已实现 |
| P11 | /new、/sessions、/session 运行中切换、/expand 跨轮回溯、上下文水位提醒、preset 组合校验 | ✅ 已实现 |

## 使用示例

```bash
pnpm link --global                    # 首次：把 bin/dsh.js 链接为全局 dsh 命令
dsh                                   # TUI 交互对话
dsh --session work                    # 续聊（回放历史）
dsh doctor                            # 交互式环境诊断（keys/网络/目录/插件域）
dsh -p "查 requests 依赖树"           # one-shot（不经 TUI）

DSH_THEME=light dsh                   # 强制亮色板（探测失败时的逃生口）

# 未做全局链接时的等价形式：
node --import tsx/esm src/cli/bin.ts --session work
```

命令（输入 `/` 即弹候选）：

| 命令 | 参数 | 作用 |
| --- | --- | --- |
| `/help [命令]` | 可选 | 列出全部命令 |
| `/exit`（别名 `/quit`） | — | 退出并落盘会话 |
| `/clear` | — | 清屏并复位统计（不动会话历史） |
| `/expand [序号]` | 1 = 最近 | 展开/收起工具详情 |
| `/session` | — | 会话名与事件条数 |
| `/model` | — | 当前模型 |
| `/tools` | — | 已注册工具 |
| `/theme` | — | 当前配色方案 |

终端信号（不是功能入口，无法用命令替代）：`Esc` 清空/中断、`Ctrl+C` 中断（空闲时连按两次退出）、`Ctrl+D` 退出。

当前形态：

```text
▍dsh v0.1.0                          deepseek-v4-flash · work
/root/deepseekharness_demo01  · /help 查看命令

> 查 requests 的依赖树 depth 1，告我哪些包 license 冲突
▓ crawl_seed {"seed":["requests"],"depth":1}  1.8s  (/expand 查看)
● requests 树共 5 个节点，双源核验 100%，发现 3 处 license 冲突……

● idle  1 turns · 1 tools
────────────────────────────────────────────────────────────────
> ▏
────────────────────────────────────────────────────────────────
▶ esc 清空/中断 · /help 命令 · ctrl+c 中断，两次退出
```

## 注意事项

- **配色必须探测后再建组件**：`themeFns()` 默认暗底，直接调用会让亮底终端整体发灰（v3.1 的实际问题）
- **加功能就加命令**：改 `commands.ts` 的 `createCommands()`，不要在 `onSubmit` 里加 `if`；`/help` 与补全菜单会一起生效
- pi-tui 要求 Node ≥ 22.19；`.local/bin/node` 需相应版本
- `@earendil-works/pi-tui` pin 精确版本（该库迭代活跃、fork 众多，认准官方线）
- `Editor` 自绘上下两条细线（各占 1 行），dock 的 5 行预算里必须计入
- header 是 `Component`（`render(width)` 自适应），不要用 `terminal.columns` 烘焙——`ScrollView` 会预留边距，算出来的宽度会多 1 列导致折行
- **宽度/高度相关都要走 `render(width)`**：`terminal.columns` 只在构造时对，`ScrollView` 会预留边距；高度不够要让组件返回**零行**，别渲染空字符串（那仍然占 1 行）
- **退出必须用 `tui.stop({ preserveScreen: true })`**：默认 `stop()` 会把最后一帧整屏回写主缓冲区，每退出一次就在 scrollback 留一块残影（header/状态行/边线/提示行）
- **输入区用 `BoxedEditor`**：把 `Editor` 自绘的直线换成圆角；不要用 `slice(1,-1)` 去边线——底边线之后还会追加补全菜单行
- **必须 `tui.setFocus(editor)`**：`TUI.focusedComponent` 初始为 `null` 且不会自动聚焦，无焦点时 `handleTerminalInput` 直接丢弃按键——不设的话输入框永远打不进字
- **移除组件要对 `transcript` 调 `removeChild`**，不是对 `tui`：Loader 与详情块都挂在 transcript 容器里，
  对 tui 调用是空操作（AltScreen 的根是布局树）
- **`Text` 默认 `paddingX=1 / paddingY=1`**：整行输出必须传 `0, 0`，否则每条消息多 1 列缩进 + 上下空行
- **`/expand` 依赖 `current` 渲染器**：turn 结束后不要置空（否则回复一出现就"无可展开"）；只有 `/clear` 才清
- **详情块用 `transcript.children.splice` 插在工具行下方**，不要 `addChild` 追加——展开内容必须紧贴所展开的那一行
- **新增工具不要往 `tool-view.ts` 的 `TUNED` 里加特例**：默认路径会读工具的 `parameters` schema 取主字段；
  只有当摘要措辞确实需要定制（如 `web_search` 给查询词加引号）才加，加了就要有测试
- **折叠条必须带 `▌` 强调条**：底色块在亮/暗两种终端上都可能低到看不见，竖条是唯一在 16 色与 `NO_COLOR` 下仍成立的锚点
- **颜色一律经 `ThemeFns`，不要在模块里直拼 ANSI**：pi-tui 不处理 `NO_COLOR`，任何绕过主题层的 `styleText`/`\x1b[38;2` 都会让去色模式失效（logo 就踩过这个坑）
- 空态在首条消息与 `/clear` 之间增删，由 `index.ts` 的 `showEmpty` / `hideEmpty` 管理；`/clear` 后要重新加回
- logo 用**半块字符**逐格还原：上下两像素同色时 `█`（纯前景），异色时 `▀`（前景=上、背景=下，经 `paintCell` 组合）；1 像素 = 1 列 × 半行，24×16 位图渲染为 8 行。不要退回「每像素 2 列的前景 `█`」——那会丢掉描边转角与眼中高光（D30 修订）
- 工具折叠条数据来自 session 事件，**不重复请求**；完整原始数据在 `.local/crawl/*.jsonl`
- 子代理（task）在各自 session 中运行，本轮不嵌套渲染 TUI——摘要回主界面
- 运行时切换主题需要重建组件（颜色已烘焙），本版不做
