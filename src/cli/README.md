# cli — 命令行入口

`dsh-mini` 可执行入口：读 `package.json` 的 `dshMini.bundle.patch`，用 loader 装载插件树，把 patch 的 `insert` 行插进空树，再按参数进入 one-shot / stdin / REPL。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `bin.ts` | 307 | 参数解析、`.env` 加载、插件名解析（`dsh-mini/<模块>` → 源码/产物）、装载、三种运行模式、结构化错误输出 |

单文件模块，无内部依赖。

## 模块内部关系

```text
单文件模块：parseArgs / loadEnvFile / resolveEntry / mount / run 全部在 bin.ts
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `core/agent` | 代码 · type-only | `AgentHandle` |
| 第三方 | 运行时 | `cordis`、`@cordisjs/plugin-loader`、`yaml` |
| Node 内置 | 运行时 | `node:fs`、`node:path`、`node:url`、`node:readline/promises`、`node:util` |

**下游（依赖本模块）**

无——它是顶层入口。

## 职责

- 解析 CLI 参数与 `.env`
- 把 patch 的 `dsh-mini/<模块>` 解析到源码或 `lib/` 产物
- 装载 Cordis 树并驱动 agent
- REPL / stdin / one-shot 三种模式

## 不负责

- 不做业务逻辑
- 不定义插件组合（组合是 `cordis.patch.yml`）
- 不管理会话内容

## 契约

- `bin.dsh-mini → lib/cli/bin.js`；源码模式跑 `src/cli/bin.ts`
- 参数：`-p/--prompt <text>`（one-shot）、`--patch <file>`、`--session <id>`、`--session-dir <dir>`、`--help`、`--version`
- 无参数 + TTY → REPL；管道 → stdin；带 prompt → 一次执行

## 使用示例

```bash
dsh-mini "总结 README.md"
dsh-mini -p "总结 README.md"
dsh-mini --session work "继续上次的话题"
echo "解释这段代码" | dsh-mini
dsh-mini --patch extra.yml "任务"
```

## 注意事项

- `sourceMode` 靠入口 URL 后缀判断（`.ts` 直跑 vs `lib/*.js`），改路径常量会影响所有插件装载
- **新增模块必须同时加 `package.json` exports 条目**，否则这里解析不到
- 加载失败输出结构化诊断，不吞 loader 错误
- 已显式挂载 `session-jsonl` 时 `--session` 不重复挂载
