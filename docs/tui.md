# dsh-mini TUI 对话界面设计

> 版本：2.0（待审核）　日期：2026-11-16
> 视觉参考：Claude 桌面客户端（排版语言）+ pi coding agent（交互机制）
> 实现载体：**pi-tui**（`@earendil-works/pi-tui`）
> 状态：**设计稿，审核通过后再实现**

---

## 1. 概述

### 1.1 目标

把 dsh-mini 的「一行式 REPL」升级为有完整视觉层级的**终端对话界面**：

- 三区分明的布局：消息流 / 常驻状态栏 / 输入区
- Claude 的排版语言：右对齐描边框的用户消息、`●` bullet 的助手消息、弱化的时间戳与日期分隔线、品牌橙强调
- pi 的交互机制：工具输出**默认折叠、按键展开**、常驻 footer 状态栏、无闪烁流式
- 完整对接现有事件流：`ctx.agents.run()` 的 `AgentEvent` 直接驱动渲染，**core 域零改动**
- `--session` 历史回放

### 1.2 设计原则

| 原则 | 含义 |
| --- | --- |
| 对话用 Claude 语言 | 用户消息=右对齐描边框，助手消息=`●` bullet——这是产品的"签名" |
| 系统活动用 pi 语言 | 工具调用/执行过程=全宽背景条+折叠——信息密度高且可展开 |
| 终端习惯优先 | 保留原生滚动（scrollback）；Ctrl+C/退出行为与常见 CLI 一致 |
| 最小自研 | 布局、渲染、输入编辑、Markdown 全部交给 pi-tui；我们只写**事件映射层 + 主题** |

### 1.3 非目标

- 不做鼠标支持（v2 可由 pi-tui 的 MouseRegion 升级）
- 不做多主题切换（色值集中管理，扩展只改 theme 文件）
- 不做全屏编辑器之外的花哨组件（图片内联、autocomplete 留给 pi-tui 原生能力，按需开）
- 不改 `core/*` 任何模块

---

## 2. 设计参考

### 2.1 Claude 桌面客户端（排版语言）

| 元素 | 提炼 |
| --- | --- |
| 用户消息 | 右对齐 + 细描边圆角框（非填充气泡） |
| 助手消息 | `●` bullet 起始；Thinking 为斜体弱灰的中间状态 |
| 时间戳 | 右对齐，`h:mm AM/PM`，弱化灰 |
| 日期分隔 | `~~~~ Mon, Nov 16 ~~~~` 居中弱化 |
| 强调色 | 品牌橙（logo、发送键）——仅装饰符使用 |
| 输入区 | 大圆角框 + placeholder 快捷键提示 + 底部模型标签 |

### 2.2 pi coding agent（交互机制，实拍截图见 docs/images 或 pi 仓库）

| 元素 | 提炼 |
| --- | --- |
| 工具调用 | **全宽背景条，默认折叠一行**：`read docs docs/extensions.md (ctrl+o to expand)`；ctrl+o 展开全量 |
| 长输出 | `... (3 earlier lines, ctrl+o to expand)` 折叠 |
| Footer 状态栏 | 常驻底部：工作目录 · token 统计 · 费用 · 模型 · thinking 级别 |
| 头部 | 版本 + 快捷键一览 + 资源清单（`[Skills]` `[Extensions]`… 分节） |
| Spinner | `─ ⋯ Woolgathering... ──` 居中线 + 实心光标块 |
| 会话树 | `/tree`：树形缩进回放历史，工具折叠为 `[bash: git status]`，可跳回任意节点 |

**采用 3 项：折叠展开、常驻 footer、工具块背景条。** 其余（会话树、资源清单）留 v2。

---

## 3. 技术选型

### 3.1 载体：pi-tui

[`@earendil-works/pi-tui`](https://github.com/earendil-works/pi/tree/main/packages/tui)（MIT）——pi coding agent 的终端 UI 框架，专为 AI 聊天 TUI 设计：

| 我们需要的能力 | pi-tui 对应 |
| --- | --- |
| 流式正文无闪烁 | 差分渲染 + CSI 2026 同步输出 |
| Thinking spinner | `Loader` 组件 |
| 多行输入框（历史/粘贴/编辑） | `Editor` 组件（onSubmit / bracketed paste / 快捷键） |
| Markdown 正文 | `Markdown` 组件（marked + CJK 友好换行） |
| CJK 显示宽度 | 内置（get-east-asian-width） |
| 用户消息框 / 状态条 / 工具条 | `Box` / `Container` / `Text` + 主题 |
| 按键解析（Ctrl+C / Esc / 组合键） | `matchesKey()` |
| 终端原生滚动 vs 全屏 | `TuiMainScreen`（选定） / `TuiAltScreen`（备选） |

传递依赖仅 3 个（get-east-asian-width / marked / marked-cjk-friendly），均轻量专一。

### 3.2 前置条件

- **Node ≥ 22.19**：服务器当前 22.14.0，需升级 `.local/bin/node`（同 LTS 小版本，pnpm 锁文件不受影响）
- 新增依赖：仅 `@earendil-works/pi-tui` 一个（pin 精确版本）——这是 ponytail 的例外，理由：换取差分渲染/粘贴模式/CJK 宽度等数百行高风险基建

### 3.3 渲染模式

选定 **`TuiMainScreen`**：消息写入主缓冲，终端原生滚动保留，Ctrl+C/退出语义自然。`TuiAltScreen`（全屏接管 + 应用托管滚动）记为 v2 可选——若未来要做截图那种"固定输入框 + 内滚动消息区"的全屏布局，pi-tui 侧无需改代码，只换 renderer。

---

## 4. 界面布局（全景）

```
（MainScreen：以下内容写入终端主缓冲，原生滚动）
  ✳ dsh-mini · session: work · deepseek-v4-flash          ← 头部信息行（启动打印一次）
~~~~ Mon, Nov 16 ~~~~                                      ← 日期分隔线（跨天时）
                                       2:25 PM             ← 时间戳（右对齐，弱灰）
                                     ╭─────────────╮
                                     │ 你好         │            ← 用户消息（右对齐描边框）
                                     ╰─────────────╯
  ⠋ Thinking…                                              ← Loader（首个 delta 到达后消失）
  ● 你好，有什么需要我做的?                                   ← 助手回复（Markdown 流式）
                                       2:26 PM
  ▓ crawl_seed {seed:["requests"], depth:1} …(ctrl+o)      ← 工具条（背景条，折叠）
  ▓ ⚠ web_fetch failed: HTTP 403 …(ctrl+o)                 ← 失败的工具条（红边）
──────────────────────────────────────────────
  ● 1 turn · 2 tools · 12s                                 ← 状态条（turn 结束打印）
╭──────────────────────────────────────────────╮
│ > type a message · enter to send                       │  ← 输入区（常驻）
╰──────────────────────────────────────────────╯
  ~/deepseekharness_demo01 · work · deepseek-v4-flash      ← footer（常驻，见 5.6）
```

---

## 5. 组件规范

### 5.1 头部信息行

- `✳ dsh-mini · session: <name|default> · <model>`，`✳` 品牌橙
- 启动打印一次；下方紧跟快捷键速览一行（弱灰）：`esc interrupt · ctrl+c cancel/exit · ctrl+o expand tools`

### 5.2 日期分隔线

- `~~~~ Mon, Nov 16 ~~~~`，波浪线按终端宽度自适应
- 启动时一次；回放历史时跨 UTC 日期插一条

### 5.3 用户消息

- 右对齐描边框（`╭─╮│╰─╯`），内边距左右 1 格；框宽 `min(内容宽+4, 终端宽-8)`
- 多行输入按行拆分渲染；时间戳置于框上方右对齐
- pi-tui 实现：`Container`（右对齐）内嵌 `Box`

### 5.4 助手消息

- `● `（品牌橙）起始；正文用 `Markdown` 组件（流式追加，pi-tui 差分渲染保证不闪）
- Thinking：请求发出后显示 `Loader`（`⠋ Thinking…`）；首个 `text-delta` 到达即移除 Loader、创建 Markdown 组件
- 一个 turn 的多段 text 合并为一个 Markdown 组件（bullet 唯一）
- 时间戳：`turn-end` 后右对齐补一行

### 5.5 工具活动区（pi 风格，本期新设计）

- **调用**：全宽背景条（BG_TOOL，深灰绿）一行：`▓ <tool_name> <参数摘要60字> (ctrl+o to expand)`
- **展开**：ctrl+o 在「最近一条折叠的工具条」上切换——展开显示该工具的完整参数与结果（从 session 事件取），再按收起
- **失败**：背景条换红边 + `⚠ <tool_name> failed: <前80字>`，同样可展开
- **执行中**：工具条右侧挂 mini Loader（工具跑 30s 时用户知道没卡死）
- 位置：按事件实际顺序插在当前 turn 的消息流中，归属当前 turn

### 5.6 状态条与 footer

- **turn 状态条**（turn-end 后打印一行，随消息滚动）：
  `● 1 turn · 2 tools · 12s`
- **footer**（pi-tui 常驻组件，固定视口底部，随终端 resize 自适应）：
  ```
  ~/deepseekharness_demo01 · session:work · turn 3 · deepseek-v4-flash
  ```
  - 左：工作目录 + 会话名；中：累计 turn/工具计数；右：模型名
  - token 与费用：DeepSeek 响应含 `usage`，**v1 不透传**（llm 契约改动超范围）→ footer 本期不显示费用，v2 在 `LlmAdapter` 层透传 usage 后加入
- footer 内容变化（新 turn、切 session）时差分更新

### 5.7 输入区

- pi-tui `Editor` 组件：多行（1–5 行自适应，超出内部滚动）、placeholder `type a message · enter to send`、↑/↓ 历史（50 条）、bracketed paste 原生支持
- 下方信息行：左 `+ deepseek-v4-flash`（模型胶囊，只读），右 `⏎ send · esc cancel`（弱灰）
- turn 进行中：Editor 禁用置灰（输入缓冲保留，turn 结束自动恢复）

---

## 6. 交互设计

### 6.1 生命周期

| 阶段 | 行为 |
| --- | --- |
| 启动 | 不清屏（MainScreen 保留 scrollback）；头部信息行 + 快捷键速览；回放历史（如有） |
| 输入 | Editor 聚焦；Enter 发送 |
| turn 中 | Loader → Markdown 流式 → 工具条 → 状态条；Editor 禁用 |
| 取消 | Ctrl+C → `agent.controller.abort()` → 打印 `● (cancelled)`；Editor 恢复 |
| 退出 | Ctrl+D 或 `/exit` → `sessions.flush()` → pi-tui `stop()` → 退出 |

### 6.2 按键表

| 按键 | 输入态 | turn 中 |
| --- | --- | --- |
| Enter | 发送 | — |
| Shift/Alt+Enter | 换行（Editor 原生） | — |
| ↑/↓ | 输入历史 / 多行内移动 | — |
| Esc | 清空输入 | abort 当前 turn |
| Ctrl+C | 清空；1s 内两次→退出 | abort；输入态 1s 内两次→退出 |
| Ctrl+O | — | 展开/收起最近折叠的工具条 |
| Ctrl+D | 退出 | abort 后退出 |
| Ctrl+U | 清空当前行 | — |

### 6.3 流式渲染

- pi-tui 差分渲染承担"只重绘变化行"；我们仅在**事件层**做合并：`text-delta` 入缓冲，16ms 定时器批量 append 到 Markdown 组件（每秒 ≤60 次 requestRender）
- 不手写软换行——Markdown 组件按终端宽度自行换行（CJK 已处理）

### 6.4 会话回放

- `--session name` 有历史：`deriveMessages()` → 逐条静态渲染（用户框 / 助手 bullet / 工具条折叠态 / 日期分隔）
- 回放完打印 `── replay ends ──` 弱化线，进入输入态

---

## 7. 视觉规范

### 7.1 配色（Truecolor → 256 → 16 三级降级；集中 `tui/theme.ts`）

| 用途 | Truecolor | 256 | 说明 |
| --- | --- | --- | --- |
| 主文本 | `#d4d4d4` | 250 | 正文 |
| 次要（时间戳、参数摘要） | `#8a8a8a` | 244 | |
| 弱化（分隔线、placeholder、快捷键速览） | `#5a5a5a` | 240 | |
| 品牌橙（`✳` `●`、装饰符） | `#d97757` | 173 | 不用于正文 |
| 用户框边 | `#4a4a4a` | 238 | |
| 错误（`⚠` `✖`） | `#e5534b` | 203 | |
| 工具条背景（BG_TOOL） | `#1f2a24`（深灰绿） | 236 | pi 同款语义：系统活动区块 |
| 工具条错误背景 | `#2a1f1f`（深红灰） | 237 | 红边 + 红字 |
| footer | FG_DIM | 240 | |

### 7.2 排版

| 规则 | 值 |
| --- | ---|
| 助手消息缩进 | 2 空格（续行对齐 bullet 后） |
| turn 间距 | 空一行 |
| 工具条 | 全宽背景条，上下不 padding，行首 `▓` |
| 宽字符 | pi-tui 内置处理（无需自研） |

---

## 8. 实现计划

### 8.1 文件结构（一目录一模块）

```
src/cli/tui/
  index.ts     TUI 主循环：装配 pi-tui、事件映射、按键处理
  theme.ts     色值常量与降级逻辑
  mapping.ts   AgentEvent → pi-tui 组件的映射（Loader/Markdown/工具条状态机）
  replay.ts    deriveMessages → 静态组件序列
```

预计自研 ~150 行（事件映射 + 主题）；其余由 pi-tui 承担。

### 8.2 对现有代码的改动

| 文件 | 改动 |
| --- | --- |
| `cli/bin.ts` | REPL 分发到 `tui/index.ts`；one-shot / stdin 不变 |
| `.local/bin/node` | 22.14.0 → 22.19+（下载官方二进制替换） |
| `package.json` | 新增依赖 `@earendil-works/pi-tui`（pin 精确版本） |
| `AGENTS.md` | 依赖例外记录一条（TUI 基建理由） |

### 8.3 里程碑

| 里程碑 | 内容 | 验收 |
| --- | --- | ---|
| T0 | Node 升级 + pi-tui 安装 + 最小骨架（头部行 + Editor 回显） | 启动即见输入区，Enter 回显 |
| T1 | 事件映射：Loader → Markdown 流式 → 状态条 | 真跑一次 turn 全程无闪烁 |
| T2 | 工具条折叠/展开 + 失败态 + mini Loader | crawl_seed 演示：折叠行可 ctrl+o 展开 |
| T3 | 回放 + footer + 按键表全量 | `--session` 回放 + Ctrl+C 中断 + 历史上下键 |

---

## 9. 设计决策记录

| # | 议题 | 决策 | 理由 |
| --- | --- | --- | ---|
| D1 | 启动清屏？ | **不清屏** | MainScreen 保留 scrollback，接续终端历史更自然 |
| D2 | 工具全量输出 | **默认折叠一行，Ctrl+O 展开**（取代 --verbose） | pi 验证过的方案；jsonl 仍是完整数据源 |
| D3 | 费用/token 显示 | **footer 本期不含费用**，仅 turn/工具计数；费用需 llm 契约透传 usage，留 v2 | 避免 v1 动 `core/llm` 契约 |
| D4 | 运行时切模型 | **本期只读显示**，`/model` 留 v2 | 模型切换涉及会话内 provider 热替换 |
| D5 | 渲染模式 | **TuiMainScreen**（行式） | 保留终端滚动与 Ctrl+C 语义；AltScreen 留 v2 |
| D6 | 实现载体 | **pi-tui（官方线 @earendil-works）** | 差分渲染/CJK/粘贴/Editor/Markdown 内置，自研缩至事件映射层 |
