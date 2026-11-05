# fs/fs — 文件系统 seam

定义文件访问四个基本操作（`read` / `write` / `stat` / `readdir`）与 provider 注册点，让工具层不依赖具体存储。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 51 | `ctx.fs` 服务：单 provider 注册与四操作转发 |
| `types.ts` | 52 | 叶子契约：`FsProvider`、`ReadOptions`、`ReadResult`、`FileStat`、`FsService` |

## 模块内部关系

```mermaid
flowchart LR
  types["types.ts<br/>叶子契约 52 行"]
  index["index.ts<br/>服务 51 行"]
  index -.->|FsProvider| types
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| 服务 / 代码 | inject 无 · 代码无 | — |

**下游（依赖本模块）**

| 使用方 | 形式 | 引用符号 |
| --- | --- | --- |
| `fs/fs-local` | 代码 · type-only + inject `fs` | `FileStat`、`FsProvider`、`ReadOptions`、`ReadResult` |
| `fs/tool-fs` | inject `fs` | —（经 ctx 调用） |

## 职责

- 注册唯一 provider 并转发四个操作
- 统一「没有 provider」的错误提示

## 不负责

- 不做路径策略（root、symlink 由 provider 负责）
- 不做工具 schema、不做缓存、不监听文件变化

## 契约

- 服务：`ctx.fs`（`use` / `read` / `write` / `stat` / `readdir`）
- `ReadResult` 必须如实给出 `content` / `encoding` / `size` / `truncated`

## 使用示例

```ts
const r = await ctx.fs.read('README.md', { maxBytes: 20_000 })
```

## 注意事项

- **单 provider**：重复 `use()` 抛错；替换要先 dispose
- 未注册时调用抛「no filesystem provider registered; load dsh-mini/fs-local」
- 路径语义由 provider 定义，seam 不解释路径
- `truncated` 必须真实，工具层靠它提示模型
