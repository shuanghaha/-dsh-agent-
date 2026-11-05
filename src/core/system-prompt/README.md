# core/system-prompt — 提示词装配

把 system 提示词按固定顺序拼装：**persona → 注册的 section → runtime context**。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 75 | `ctx.systemPrompt` 服务：段注册、persona、runtime context、`assemble()` |

单文件模块，无内部依赖。

## 模块内部关系

```text
单文件模块：无内部 import，只对外提供 ctx.systemPrompt
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| 服务 | inject | 无 |
| 代码 | — | 无 |

**下游（依赖本模块）**

| 使用方 | 形式 | 说明 |
| --- | --- | --- |
| `core/tools` | inject `systemPrompt` | 工具 schema 要进提示词 |
| `fs/tool-fs` | inject `systemPrompt` | 注册文件工具的使用指引 |
| `web/tool-web` | inject `systemPrompt` | 注册 Web 工具的使用指引 |
| `core/agent-loop` | inject `systemPrompt` | 每个 step 调 `assemble()` |

## 职责

- 维护有序段落（persona + 各插件注册的 section）
- 可选拼接 runtime context（工作目录、平台、Node 版本）
- 输出单一字符串给模型

## 不负责

- 不调用模型、不管对话历史
- 不做 token 预算裁剪、不做摘要
- 不决定工具 schema 内容（只负责纳入装配）

## 契约

- 服务：`ctx.systemPrompt`（`assemble()`、`section()`）
- Config：`persona?: string`（默认 `You are a helpful assistant.`）、`includeRuntimeContext?: boolean`（默认 `true`）

## 使用示例

```ts
const system = ctx.systemPrompt.assemble()
```

## 注意事项

- 段顺序固定，注册顺序不影响相对位置（persona 永远最前）
- runtime context 随环境变化，**不要把它当缓存友好的前缀**；做提示词缓存时需把动态段隔离到末尾
- 改动装配顺序会影响模型行为，改完跑 `tests/core.spec.ts` 的装配断言
