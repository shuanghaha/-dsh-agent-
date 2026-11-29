# dsh-mini 使用文档

面向**使用者**：怎么启动、命令怎么用、界面每一行是什么意思、出问题怎么查。
想改代码的看 [src/app/README.md](../src/app/README.md)（模块职责）与 [tui.md](./tui.md)（视觉规范）。

---

## 1. 启动

```bash
pnpm link --global                 # 首次：把 bin/dsh.js 链接成全局 dsh
dsh                                # 进入 TUI 对话
dsh --session work                 # 续聊（回放历史）
dsh -p "查 requests 依赖树"        # one-shot：不走 TUI，直接打印结果
dsh doctor                         # 环境诊断：key / 网络 / 目录 / 插件域
```

没做全局链接时用 `node --import tsx/esm src/cli/bin.ts` 代替 `dsh`。

### 1.1 脚本化：`--json`

`--json` 把 `AgentEvent` 按 **NDJSON**（一行一个 JSON）写到 stdout，不带任何给人读的文本，适合管道消费：

```bash
dsh --json -p "查 requests 的依赖树" | jq -c 'select(.type == "tool-result")'
```

| 特性 | 说明 |
| --- | --- |
| 事件覆盖面 | `turn-start` / `text-delta` / `tool-call` / `tool-result` / `turn-end`（与 TUI 看到的完全一致） |
| `turn-end` 附带 | `reason`、`usage`（整轮累计）、`contextTokens`（最后一步的上下文长度） |
| 退出码 | 正常 `0` / 模型或工具出错 `1` / 被中断 `130` |
| 限制 | 必须配合 `-p` 或管道输入；TUI 无法输出 NDJSON，所以 `--json` 不带 prompt 会直接报错退出 |

```console
$ dsh --json -p "hi" | head -2
{"type":"turn-start"}
{"type":"text-delta","text":"Hello"}
```

---

## 2. 界面每一行是什么

```text
▍dsh v0.1.0                              deepseek-v4-flash · default   ← ① 品牌与模型
/root/deepseekharness_demo01                                           ← ② 工作目录（会随消息滚走）

> 用 web_search 查湛江明天天气                                          ← ③ 你的消息
▌ web_search "湛江明天天气" · 8 条 · 394 ms  (/expand)                  ← ④ 工具调用
● 查到 8 条结果。                                                       ← ⑤ 模型回答

╭────────────────────────────────────────────────────────────────────╮
│ ▏                                                                  │  ← ⑥ 输入框（在这里打字）
╰────────────────────────────────────────────────────────────────────╯
● idle  1 turns · 1 tools  4.5K tok · 18 tok/s · 缓存 55% · 上下文 3.1K  ← ⑦ 指标
▶ esc 清空 · /help 命令 · ctrl+c 两次退出                               ← ⑧ 提示
```

| # | 含义 |
| --- | --- |
| ① | `▍dsh` 是三段渐变的品牌标记，启动时有一道高光扫过；右侧是模型与会话名 |
| ② | 当前工作目录，工具的相对路径以它为基准 |
| ③ | 你发出的原文，`>` 前缀 |
| ④ | 工具调用行，见下一节 |
| ⑤ | 模型回答，Markdown 渲染（标题/列表/代码块/链接） |
| ⑥ | 输入框；Enter 发送，Shift/Alt+Enter 换行 |
| ⑦ | 指标：状态、轮数、工具次数、累计 token、输出速度、缓存命中率、当前上下文长度 |
| ⑧ | 三个终端信号（不是功能命令） |

指标按终端宽度自动裁剪：窄屏只留 `● 状态 · 轮数`，宽屏才显示速度与缓存。

---

## 3. 命令

输入 `/` 会弹出候选，`Tab` 补全，Enter 执行。**没有隐藏快捷键**——功能都在命令里。

| 命令 | 参数 | 作用 |
| --- | --- | --- |
| `/help` | `[命令]` | 列出全部命令；带命令名只看这一条 |
| `/exit`（别名 `/quit`） | — | 退出并落盘会话 |
| `/clear` | — | 清屏并复位统计（**不删会话历史**，模型仍记得上下文） |
| `/expand` | `[序号]` | 展开/收起工具详情，`1` = 最近一条；**跨轮有效**（序号按全部轮次累计） |
| `/session` | `[会话名]` | 无参数显示当前会话；**带会话名则切换并回放历史** |
| `/sessions` | — | 列出全部会话（▶ = 当前），含事件数与最后活跃时间 |
| `/new` | — | 结束当前对话，开全新会话（上下文归零；旧会话保留可切回） |
| `/model` | — | 当前模型 |
| `/tools` | — | 已注册的工具清单 |
| `/theme` | — | 当前配色方案 |

终端信号（命令替代不了，因为它们是终端语义）：

| 键 | 作用 |
| --- | --- |
| `Esc` | 清空输入 / 中断当前轮 |
| `Ctrl+C` | 中断当前轮；空闲时连按两次退出 |
| `Ctrl+D` | 退出 |

---

## 4. 工具调用怎么读

### 4.1 一行看懂

```text
▌ web_search "湛江明天天气" · 8 条 · 394 ms  (/expand)
  │            │              │      │        └ 有详情可展开时才出现
  │            │              │      └ 本次耗时
  │            │              └ 结果量（搜索=条数 / 抓取=字数 / 其余=行数）
  │            └ 关键参数（不是裸 JSON）
  └ 左侧竖条：橙色=成功，红色=失败
```

参数摘要按工具语义压扁，不会把整串 JSON 铺在屏幕上：

| 工具 | 显示的参数 |
| --- | --- |
| `web_search` | `"查询词"` |
| `web_fetch` | `host/…/文件名` |
| `read` / `write` / `edit` | 路径 |
| `crawl_seed` | 前三个 seed `+N` |
| **其他（含插件新增的）** | 按工具自己的 JSON Schema 挑主字段 |

最后一行是关键：**新加的工具不需要改渲染层**。它会读工具声明的参数 schema，取 `required` 里第一个能取到值的字段；如果连 schema 都没有，退回参数里的第一个字符串；再不行才显示原始 JSON（截断）。

### 4.2 展开详情

```text
/expand          # 展开最近一条
/expand 2        # 展开倒数第二条
/expand          # 再执行一次同一条 = 收起
```

搜索类工具会重排成「查询 + 每条一行」，域名可点击（终端支持 OSC 8 时 Ctrl+点击打开）：

```text
▌ web_search "湛江明天天气" · 8 条 · 394 ms  (/expand)
查询  湛江明天天气
1. 湛江市天气预报_查询            m.moji.com
2. 湛江市穿衣指数_东方天气        mtianqi.eastday.com
3. 湛江当前天气                  pc.weathercn.com
…
```

详情块插在**工具行正下方**，最多 12 行；超出以 `… (+N 行)` 收尾，不会一次吃掉整屏。

### 4.3 失败长什么样

```text
▌ web_search 失败：Missing API key: set DEEPSEEK_API_KEY …  (/expand)
```

竖条变红、只显示首行错误。展开看完整报错；`/expand` 后如果还看不懂，先把 `.env` 里的 key 补齐再试。

---

## 5. 配色

默认**跟随终端背景**：启动时问一次终端默认背景色，亮底用深色文字、暗底用浅色文字。

| 需求 | 做法 |
| --- | --- |
| 强制亮色板 | `DSH_THEME=light dsh` |
| 强制暗色板 | `DSH_THEME=dark dsh` |
| 完全去色（脚本/录屏/无障碍） | `NO_COLOR=1 dsh` |

`NO_COLOR` 下所有前景/背景色关闭，层级靠符号承担：`▌` 是工具、`●` 是回答、`▸` 是示例、`>` 是用户输入。

---

## 6. 退出

`/exit`、`/quit`、`Ctrl+D`，或空闲时连按两次 `Ctrl+C`。

退出会先落盘会话再走，**不会**把画面回写到终端滚动缓冲（所以退出后屏幕上不会留残影）。想回看历史用 `dsh --session <名字>`。

---

## 7. 预设：换一套工具箱

一个预设 = **一份组合清单**（Cordis 的 `insert` 补丁），决定这次会话装哪些插件、
Agent 手里有哪些工具。切换预设不改一行代码。

```bash
dsh --preset minimal                  # 只留 read / write / edit
dsh --preset standard                 # 默认组合（= 根目录 cordis.patch.yml）
dsh --preset ./my.yml                 # 任意文件
dsh --preset minimal --dump-config    # 只打印装配结果，不启动
```

| 预设 | 装了的工具 | 适合 |
| --- | --- | --- |
| `standard`（默认） | read / write / edit / web_search / web_fetch / task / crawl_seed | 日常 |
| `minimal` | read / write / edit | 离线、跑基准、排查"工具太多导致选错" |
| `no-crawl` | read / write / edit / web_search / web_fetch / task | 只要联网检索、不要依赖树采集 |

`--dump-config` 会打印真正装上的插件清单（含每个插件的 config 键），排查"为什么这个工具没出现"最直接：

```text
组合来源  presets/minimal.yml
插件      10
  tool-fs             dsh-mini/tool-fs  [read, write, edit, readMaxBytes, readMaxLines]
```

### 关系图

```mermaid
flowchart LR
  cli["dsh --preset minimal"] --> resolve{解析预设}
  resolve -->|"standard 或缺省"| base["cordis.patch.yml<br/>21 个插件"]
  resolve -->|"其他名字"| dir["presets/NAME.yml"]
  resolve -->|"含路径"| file["自定义 .yml"]
  base --> loader["Cordis loader<br/>按 inject 依赖顺序装配"]
  dir --> loader
  file --> loader
  patch["--patch extra.yml"] -.->|"叠加：追加/覆盖单个条目"| loader
  loader --> core["core：agent / agent-loop / session / tools"]
  loader --> plugins["工具插件：tool-fs / tool-web / tool-task / tool-crawl"]
  plugins --> registry["ctx.tools 注册表"]
  registry --> tui["TUI 工具行<br/>name + 参数 · 条数 · 耗时"]
```

- 预设有两种写法：**裸数组**（自成一档，如 `minimal`）或 **`extends` 分层**（如 `no-crawl`：继承 `standard` 再 `disable` 掉爬虫）
- `disable` 是唯一能做"减法"的手段——Cordis 补丁只能追加条目
- `--patch` 仍是**叠加**覆盖，顺序固定为「先铺预设（含 extends 链），再盖 patch」
- 新增预设：丢一个 `presets/<名字>.yml` 就行，`--preset` 会自动找到它（格式见 [presets/README.md](../presets/README.md)）
- 会话一旦开始对话就不要再换预设：历史里的工具调用在新工具集下无法解释

---

## 8. 常见问题

**打字没反应？**
确认窗口高度 ≥ 20 行、且当前焦点在终端。若 `dsh` 在管道/CI 里运行（stdin 不是 TTY），会走 one-shot 分支而不是 TUI，用 `-p` 显式传 prompt。

**搜索报 key 错误？**
`web_search` 默认按顺序试 provider：DeepSeek（`DEEPSEEK_API_KEY`）→ Tavily（`TAVILY_API_KEY`）→ Serper（`SERPER_API_KEY`）。某个后端缺 key 会抛 `unavailable` 并自动切下一个；全部缺 key 时最终报最后一个缺 key 错误。把对应 key 写进 `.env` 或环境变量。`dsh-mini/web` 可选开启 `adaptive: true`，按每个后端最近 `windowSize` 次结果调序（默认关闭，见 `src/web/web/README.md`）。

**中文和其他字符对不齐？**
终端字体需要等宽且 CJK 宽度为 2。`▍ ╭ ╰ ▌` 这类符号在 Nerd Font 与常见等宽字体里都正常；若出现错位，先换字体再排查。

**指标里没有「上下文」？**
它来自模型返回的 usage；模型/网关不返回 usage 时不显示，而不是显示 0。

**/expand 说"没有可展开的工具详情"？**
只有返回过结果的工具才有详情；刚发出调用、结果还没回来时就是这句话。另外 `/clear` 之后也清空了。

---

## 9. 已知限制

- `/expand` 只能展开**最近一轮**的工具详情（多轮回溯尚未做）。
- 输入框没有 placeholder（`Editor` 组件不提供该 API），空态用引导行代偿。
- 工具结果默认折叠；agent-harness 那样"全铺开"的写法需要每轮占 8 行以上，与本项目常驻 dock 的取舍冲突。
- 上下文水位：`上下文` 达到告警阈值（默认 120K，`DSH_CONTEXT_WARN` 可改）会变橙并带 ⚠——提醒快撞模型窗口了，及时 `/clear`（保留会话）或 `/new`（上下文归零）。
- `--preset` 与 `--session` 同用时：会话记录的 preset 与本次不一致，启动会打 ⚠ 告警（历史里的工具调用在新工具集下可能无法执行）。
- 品牌闪光只在启动时跑一次（常驻动画会持续占 CPU）。
