# core/system-prompt — 提示词装配

## 职责

把 system 提示词按固定顺序拼装：**persona → 注册的 section → runtime context**。插件通过注册 section 把自己的指引（工具用法、领域规则）插进提示词。

## 不负责

- 不调用模型（只产出字符串）
- 不管理对话历史（历史来自 `ctx.sessions.messages()`）
- 不做 token 预算裁剪、不做摘要
- 不决定工具 schema（那由 `ctx.tools.schemas()` 提供，本模块只负责把它们纳入装配结果）

## 契约

- 服务：`ctx.systemPrompt`（`assemble()`）
- Config：
  - `persona?: string`，默认 `'You are a helpful assistant.'`
  - `includeRuntimeContext?: boolean`，默认 `true`

## 依赖

- inject：无
- 代码依赖：无
- 被依赖：`core/tools`（inject）、`fs/tool-fs`、`web/tool-web`（注入 guidance）

## 使用示例

```ts
const system = ctx.systemPrompt.assemble()
// persona + 各插件注册的 section + runtime context
```

## 注意事项

- 段顺序固定，注册顺序不影响相对位置（persona 永远在最前）
- runtime context 含工作目录、平台、Node 版本——这些值随环境变化，**不要把它当成缓存友好的前缀**；如果上层做提示词缓存，需要把动态段隔离到末尾
- 提示词内容直接决定模型行为，改动请同步跑 `tests/core.spec.ts` 里的装配顺序断言
