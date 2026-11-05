# cli — 命令行入口

## 职责

`dsh-mini` 可执行入口：读取自身 package.json 中的 `dshMini.bundle.patch`，用 `@cordisjs/plugin-loader` 装载插件树，然后把 patch 的 `insert` 行插进空入口树，最后按参数进入 one-shot / stdin / REPL。

## 不负责

- 不做任何业务逻辑（全部委托给已装载的 agent）
- 不定义插件组合（组合是 `cordis.patch.yml` 这个数据文件）
- 不做会话内容管理

## 契约

- 可执行：`bin.dsh-mini → lib/cli/bin.js`，源码模式跑 `src/cli/bin.ts`
- 参数：
  - `--patch <file>` / `--patch=<file>` —— 追加自定义 patch 行
  - `--session <id>` —— 续聊或命名会话（自动挂 JSONL 持久化）
  - `--session-dir <dir>` —— 会话目录，默认 `.local/sessions`
  - `--help` / `-h`、`--version` / `-v`
- 无参数且 TTY → REPL；管道输入 → 读 stdin；带 prompt → 一次执行

## 依赖

- 代码依赖：`core/agent`（`AgentHandle` 类型）
- 第三方：`cordis`、`@cordisjs/plugin-loader`、`yaml`
- Node 内置：`node:fs`、`node:path`、`node:url`、`node:readline/promises`、`node:util`

## 使用示例

```bash
dsh-mini "总结 README.md"                  # one-shot
dsh-mini --session work "继续上次的话题"   # 续聊
echo "解释这段代码" | dsh-mini             # stdin
dsh-mini --patch extra.yml "任务"          # 追加插件
```

## 注意事项

- `sourceMode` 依据入口 URL 后缀判断（`.ts` 直跑 or `lib/*.js` 构建产物），两条路径的模块解析规则不同；改动路径常量会影响所有插件的装载
- 插件名 `dsh-mini/<模块>` 通过 `package.json` 的 `exports` 解析到源码或构建产物，所以新增模块**必须同时加 exports 条目**
- 加载失败要输出结构化诊断（loader 的错误不能吞），便于定位是哪一行 patch 出错
- 已显式挂载 `session-jsonl` 时，`--session` 不会重复挂载
