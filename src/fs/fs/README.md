# fs/fs — 文件系统 seam

## 职责

定义文件访问的四个基本操作（`read` / `write` / `stat` / `readdir`）与 provider 注册点，让工具层不依赖任何具体存储。

## 不负责

- 不做路径策略（root 约束、symlink 检查由 provider 负责）
- 不做工具 schema 与格式化（`tool-fs` 负责）
- 不做缓存、不监听文件变化
- 不支持并发写保护

## 契约

- 服务：`ctx.fs`（`FsService`）
- 方法：`use(provider)` / `read` / `write` / `stat` / `readdir`
- 类型：`FsProvider`、`ReadOptions`、`ReadResult`（含 `content` / `encoding` / `size` / `truncated`）、`FileStat`

## 依赖

- inject：无
- 代码依赖：无
- 被依赖：`fs/fs-local`（实现）、`fs/tool-fs`（经 ctx 调用）

## 使用示例

```ts
const result = await ctx.fs.read('README.md', { maxBytes: 20_000 })
console.log(result.content, result.encoding, result.truncated)
```

## 注意事项

- **单 provider**：重复 `use()` 抛错；替换实现要先 dispose
- 未注册 provider 时任何调用都抛「no filesystem provider registered; load dsh-mini/fs-local」
- 路径语义由 provider 定义（`fs-local` 里是 workspace root 相对路径），seam 本身不解释路径
- `ReadResult.truncated` 必须如实反映「是否因为上限被截断」，工具层依赖它提示模型
