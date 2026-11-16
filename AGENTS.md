# 项目约定

## 文字与数学

- 中文表达专业、严谨、简洁，兼顾初学者。
- 行内数学用 `\(...\)`，行间数学用 `$$...$$`。
- 不输出流水式日记。

## 代码风格

1. 遵循 DeepSeek-Harness 的代码与注释风格，注释不复述代码。
2. 一切行为都是 Cordis 插件；注册用 `ctx.effect()` / `ctx.on()` 安装并返回 disposer，不留无法回滚的注册。
3. 服务用声明合并扩展 `interface Context`；seam 模块不导入同组的 provider 或 consumer。
4. 使用 pnpm 管理依赖，保持实现最小、清晰、可维护。

## 代码量控制（ponytail）

写任何代码前按决策阶梯取**第一个成立的选项**（完整规则见 `~/.workbuddy/skills/ponytail/SKILL.md`，源自 `DietrichGebert/ponytail`，MIT）：

1. 这个功能真的需要存在吗？（YAGNI；未要求的功能用一行说明跳过）
2. 本代码库里已有现成的？（helper / 类型 / 模式先复用）
3. 标准库能解决吗？
4. 原生平台能力能覆盖吗？
5. 已安装的依赖能解决吗？（不要为几行代码新增依赖）
6. 能一行写完吗？
7. 以上都不行：写最小可用实现。

硬约束：

- **对方案懒惰，对改动不懒惰**：任务涉及的调用方、测试、fixture 必须一起改完。
- **永不为简化而砍**：信任边界的校验、防止数据丢失的错误处理、安全、用户明确要求的功能。
- 不做未被要求的抽象（单实现不抽接口、单产品不抽工厂、不变的值不抽配置）。
- 删除优于新增；保持代码库既有分层与约定。
- 新增非平凡逻辑（分支、循环、解析器、涉及安全或金额、整个新脚本）留一个小测试或断言自检。
- 已知限制用 `shortcut: <限制>, <何时升级>` 注释标注。

## 模块结构

模块 = `src/<域>/<模块>/` 目录。能力域：`core` / `llm` / `fs` / `web` / `cli` / `crawl` / `app`（`app` 为 TUI 交互壳层，规划中）。

1. **一目录一模块**：每个模块目录必须有 `index.ts`，它是该模块唯一的聚合入口；模块外部只从 `index.ts` 引用，不引用目录内部其它文件。
2. **`types.ts` 是叶子契约**：只放接口、类型与 `declare module 'cordis'` 声明合并，**不得 import 任何 `index.ts`**；类型图必须是 DAG。
3. **seam 不反向依赖**：seam 模块（`llm` / `session` / `tools` / `agent` / `fs` / `web`）不导入同组的 provider 或 consumer。
4. **provider 只导入本域 seam**：如 `llm-deepseek` 只 import `llm`；`web-tavily` / `web-fetch-http` 只 import `web`。
5. **tool 只导入工具契约**：`tool-*` 模块只 import `core/tools` 的 `ToolDefinition`，不直接依赖 provider。
6. **跨域依赖方向固定**：只允许 `core → llm`、`crawl → llm`、`fs → core`、`web → core`、`cli → core`、`app → core`；禁止反向依赖与双向依赖。（`crawl → llm` 供模型兜底提取：适配器缺失时用模型解析页面，结果须标记 `extractedBy: model`。）
7. **对外只经 exports**：新增模块必须同时在 `package.json` 的 `exports` 增加 `dsh-mini/<模块>` 条目，不允许外部按路径引用 `lib/` 内部文件。
8. **结构自查**：改动后对照 `docs/dsh-mini-dependency-map.md` 的 D1–D7 检查；新增模块同受约束。

9. **`src/util/` 例外**：放无状态纯函数工具（如 `http.ts` 的 `httpJson` / `pool`），不是插件模块，不受 1–8 条约束；工具不得含领域知识（不认 PyPI/npm 字段）。

## 文档

1. 每个模块目录必须有 `README.md`，结构为：文件职责表（带行数）→ 模块内关系图 → 对外依赖（上游/下游）→ 职责 / 不负责 / 契约 / 使用示例 / 注意事项。
2. **改契约必须改文档**：改动 `Config` 字段、导出符号、`inject` 列表或错误语义时，同步更新该模块 `README.md`。
3. **README 不抄类型签名**：类型定义是唯一真相；README 只讲「为什么这么设计、什么时候用、有什么坑」。
4. 工具的实际调用案例（参数、真实输出、错误形态）统一放 `src/core/tools/tool-usage-examples.md`；新增工具时补充案例。
5. **全局约定变更随时提交**：本文件的改动与引发它的代码改动一起 commit，不允许长期停留在未提交状态。

## 依赖与环境

- pnpm 管理依赖；精简工具安装在 `.local/` 下，优先使用本地工具（如 `.local/bin/node`）。
- 本项目暂无 Python 部分；若需要脚本化，用 `uv` 管理独立环境，不污染系统 Python。

## 测试反馈

1. 测试放在 `tests/`，命名 `*.spec.ts`，使用 `node:test`。日常开发显式运行指定文件，例如 `.local/bin/node --import tsx --test tests/cordis.spec.ts`，不默认执行全量 `pnpm test`。
2. **分层测试**：
   - 纯函数（打分、图遍历等）→ 直接单测，无 IO、无网络；
   - provider（网络后端）→ 注入假 HTTP / 假响应，**禁止在单测里访问真网络**；
   - 端到端（CLI、整链）→ 起本地 fake server，不使用外部服务。
3. **例外**：改动跨模块路径、模块契约或插件组合时，交付前必须跑全量 `tests/*.spec.ts` 确认无遗漏。
4. 必须依赖真网络的验证单独成文件（如 `*.manual.spec.ts`），不进入默认测试集。

## CLI 接口约定

- 全局命令入口：`bin/dsh.js`（package.json `bin` 字段）——spawn `node --import tsx/esm src/cli/bin.ts`，cwd 固定 package root，退出码转发；子进程交互模式即 TUI（src/app）。
- 子命令：`dsh` = TUI 交互对话；`dsh doctor` = 交互式环境诊断（Node 版本 / API keys / 数据源连通性 / .local 目录 / 插件域装载，失败项给修复指引）；`dsh -p "..."` = one-shot；`--json` = 事件流。
- keys 只存 `.env`（gitignore 兜底），doctor 输出不得包含 key 值。
