# fs/fs-local — 本地文件系统 provider

把 `FsProvider` 落到本地磁盘，并承担安全边界：root 约束、路径规范化、symlink 逃逸拒绝、编码检测、读取上限。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 155 | 路径解析与越界检查、读写实现、编码检测、`createProvider`、`apply` |

单文件模块，无内部依赖。

## 模块内部关系

```text
单文件模块：createProvider（实现）与 apply（注册到 ctx.fs）在同文件
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `fs/fs` | 代码 · type-only | `FileStat`、`FsProvider`、`ReadOptions`、`ReadResult` |
| 服务 | inject | `fs` |
| Node 内置 | 运行时 | `node:fs/promises`、`node:path` |

**下游（依赖本模块）**

无——叶子（provider 不被任何模块 import）。

## 职责

- 把相对路径解析到 workspace root 下
- 拒绝越界路径与 symlink 逃逸
- 读写文件，超限截断并如实标记
- 编码检测（UTF-8 / UTF-16LE BOM）

## 不负责

- 不做工具层格式化（行号、提示文案）
- 不做文件监听、不做原子写保证
- 不解释 glob

## 契约

- Config：`root?: string`（默认 `.`）、`maxReadBytes?: number`（默认 200000）
- 导出：`createProvider`

## 使用示例

```yaml
- insert:
    - id: fs-local
      name: 'dsh-mini/fs-local'
      config: { root: ., maxReadBytes: 200000 }
```

## 注意事项

- 越界判定基于 **realpath + 最深已存在祖先**规范化，`a/../b`、`symlink -> /etc` 都能挡住
- symlink 单独检查：指向 root 外一律拒绝（不是解析后放行）
- 超 `maxReadBytes` 截断并置 `truncated: true`，不抛错
- 写入自动 `mkdir -p` 父目录
- **唯一**允许触碰真实磁盘的地方
