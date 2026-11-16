# app — TUI 对话界面

> 状态：**规划中**（设计稿已定稿：[docs/tui.md](../../docs/tui.md) v3.0；实现里程碑 T0–T3 待开工）
> 视觉基准：Claude Code CLI 实拍（用户截图）· 实现载体：pi-tui（`@earendil-works/pi-tui`）

## 本次任务的目标与内容（2026-11-16 TUI 设计与实现）

**目标**：把 dsh-mini 的 REPL 升级为 Claude Code 风格的终端对话界面——简洁清爽、柔和配色、圆角元素、清晰视觉层次；**功能保持不变**（全部工具/子代理/会话/取消原样可用），core 域零改动。

**内容**：

| 阶段 | 内容 | 状态 |
| --- | --- | ---|
| 设计 | 基准切换（Claude Code CLI 实拍）、布局/组件/交互/配色规范、8 条决策记录 | ✅ `docs/tui.md` v3.0 定稿 |
| T0 | Node 22.14→22.19+、安装 pi-tui、品牌头部块（DSH 像素字）+ Editor 回显 | ⬜ |
| T1 | 事件映射：Loader → Markdown 流式、工具折叠条（Ctrl+O 展开） | ⬜ |
| T2 | 底部状态行（● 档位/耗时/命令词）、模式提示行（黄色）、通知行 | ⬜ |
| T3 | 会话回放、Ctrl+C 中断、`/help`、全按键矩阵 | ⬜ |

**已定稿的关键设计**（详见 tui.md）：

- logo：**DSH 像素字**（19×5 位图，浅蓝 `#7fb8ff`，`▀▄█` 半块渲染，无 `✳`）
- 消息：用户 `>` 前缀全宽左对齐（无框）、助手 `●` 橙 bullet + Markdown、工具灰底折叠条（Ctrl+O 展开）
- 底部：状态行（`●` 档位/费用/耗时 + 命令词）→ 输入线（`> `，无框）→ 黄色模式提示行（`▶▶`）

## 架构关系

### app 在项目中的位置

```
cli（入口壳）──分发──▶ app（TUI 交互壳）──────▶ core（agent/agent-loop/session/tools/system-prompt）
   │                        │                          │
   ├─ one-shot / stdin ─────┘（不经 TUI）               ├─▶ llm（deepseek）
   │                                                    ├─▶ fs（local）
   └─ --json / --mode                                   ├─▶ web（deepseek/tavily/fetch-http）
                                                        └─▶ crawl（pypi/npm/github/model）
```

- `app` 是与 `cli` 平级的**交互壳层域**：`cli/bin.ts` 在 REPL 模式下分发到 `app`；one-shot、stdin 管道、`--json` 模式不经 TUI
- `app` 通过 `ctx.agents.run()` 的 **`AgentEvent` 流**驱动渲染——`core` 域零改动，业务能力（crawl/task/web 等）以工具形态原样可用

### 依赖关系

| 方向 | 形式 | 引用 |
| --- | --- | ---|
| `app → core` | inject `agents` / `sessions` / `tools` / `systemPrompt` | 创建句柄、读事件、取摘要（**新增白名单**，见 AGENTS.md 第 6 条） |
| `app → pi-tui`（外部） | 代码 | `TuiMainScreen`、`Loader`、`Editor`、`Markdown`、`Container`、`matchesKey` |
| `core → app` | ❌ 禁止 | core 不知道界面的存在 |

## 模块关系图

### 整体数据流

```mermaid
flowchart LR
  user["用户按键/输入"] --> editor["Editor 组件<br/>（pi-tui）"]
  editor -->|onSubmit| loop["ctx.agents.run()<br/>agent-loop（core）"]
  loop -->|text-delta| md["Markdown 组件<br/>（流式追加）"]
  loop -->|tool-call / tool-result| toolrow["工具折叠条<br/>Container + Loader"]
  loop -->|turn-end| status["状态行 + Loader 移除"]
  md --- status
  subgraph core ["core 域（零改动）"]
    loop
    sess["sessions（事件日志）"]
    prompt["systemPrompt"]
  end
  loop --> sess
```

### app 内部文件

```mermaid
flowchart TD
  index["index.ts<br/>主循环：装配 pi-tui、事件映射、按键"]
  mapping["mapping.ts<br/>AgentEvent → 组件映射（状态机）"]
  replay["replay.ts<br/>deriveMessages → 静态组件序列"]
  theme["theme.ts<br/>9 个语义色位 + 三级降级"]
  brand["brand.ts<br/>DSH 像素位图 + 半块渲染"]

  index --> mapping
  index --> replay
  index --> brand
  mapping --> theme
  index --> theme
```

## 使用文档

### 启动

```bash
pnpm link --global                    # 首次：把 bin/dsh.js 链接为全局 dsh 命令（之后任意目录可用）
dsh                                   # TUI 交互对话
dsh --session work                    # 续聊（回放历史）
dsh doctor                            # 交互式环境诊断（keys/网络/目录/插件域 + 修复指引）
dsh -p "查 requests 依赖树"           # one-shot（不经 TUI）

# 未做全局链接时的等价形式：
node --import tsx/esm src/cli/bin.ts --session work
```

### 按键

| 按键 | 输入态 | turn 进行中 |
| --- | --- | ---|
| Enter | 发送 | — |
| Shift/Alt+Enter | 换行 | — |
| ↑/↓ | 历史 / 多行移动 | — |
| Esc | 清空输入 | 中断当前 turn |
| Ctrl+C | 清空；1s 内两次→退出 | abort |
| Ctrl+O | — | 展开/收起最近折叠的工具条 |
| Ctrl+D | 退出 | abort 后退出 |
| `/help` | 列出全部按键与命令 | — |

### 典型会话

```text
[DSH] dsh-mini v1.0.0        deepseek-v4-flash · session: work
                             ~/deepseekharness_demo01
⚠ session replayed · 14 messages loaded
> 查 requests 的依赖树 depth 1，告我哪些包 license 冲突
▓ crawl_seed {"seed":["requests"],"depth":1} (ctrl+o to expand)
● requests 树共 5 个节点，双源核验 100%，发现 3 处 license 冲突……
● full  $0.08  12s           tools sessions replay [/help]
> _
▶▶ tools auto · esc interrupt · ctrl+o expand
```

## 注意事项

- **core 域零改动**是硬约束：渲染层若需要新数据（如 token usage），必须先扩展契约再消费（v2）
- pi-tui 要求 Node ≥ 22.19；`.local/bin/node` 升级是 T0 第一步
- `@earendil-works/pi-tui` pin 精确版本（该库迭代活跃，fork 众多，认准官方线）
- 工具折叠条数据来自 session 事件，**不重复请求**；完整原始数据在 `.local/crawl/*.jsonl`
- 子代理（task）在各自 session 中运行，本轮不嵌套渲染 TUI——摘要回主界面（与 CLI 行为一致）
