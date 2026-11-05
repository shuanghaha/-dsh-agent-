# fs/fs-local — 本地文件系统 provider

## 职责

把 `FsProvider` 落到本地磁盘，并承担安全边界：workspace root 约束、路径规范化、symlink 逃逸拒绝、编码检测、读取上限。

## 不负责

- 不做工具层格式化（行号、截断提示由 `tool-fs` 负责）
- 不做文件监听、不做原子写保证
- 不解释 glob / 通配符

## 契约

- 插件名：`fs-local`，inject：`fs`
- Config：
  - `root?: string`，默认 `'.'`
  - `maxReadBytes?: number`，默认 `200_000`
- 对外（测试用）：`createProvider`、`FsProvider` 实现

## 依赖

- inject：`ctx.fs`
- 代码依赖：`fs/fs`（`FileStat`/`FsProvider`/`ReadOptions`/`ReadResult`）
- 未被其它模块依赖（叶子）

## 使用示例

```yaml
- insert:
    - id: fs-local
      name: 'dsh-mini/fs-local'
      config:
        root: .
        maxReadBytes: 200000
```

## 注意事项

- 越界拒绝基于 **realpath**，并用「最深的已存在祖先」规范化后再比较——这样 `a/../b`、`symlink -> /etc` 都能挡住
- symlink 逃逸单独检查：指向 root 之外的软链接一律拒绝（不是解析后放行）
- 编码检测：UTF-8 默认，识别 UTF-16LE BOM；其它编码按 UTF-8 容错解码
- 超过 `maxReadBytes` 时**截断并返回 `truncated: true`**，不抛错
- 写入会自动 `mkdir -p` 父目录
- 这是**唯一**允许触碰真实磁盘的地方；其它模块想要文件能力必须走 `ctx.fs`
