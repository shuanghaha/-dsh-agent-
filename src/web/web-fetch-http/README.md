# web/web-fetch-http — HTTP(S) 抓取 provider

实现 `WebProvider.fetch`：抓网页并按策略处理——SSRF 防护、重定向逐跳复核、体积与超时限制、HTML→markdown。

## 文件职责

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `index.ts` | 332 | URL 筛选、连接期 DNS 复核、重定向跟随、大小限制、HTML→markdown、`createProvider`、`apply` |

单文件模块，无内部依赖。

## 模块内部关系

```text
单文件模块：五组内部函数（assertAllowedUrl / guardedLookup / htmlToMarkdown / readCapped / createProvider）+ apply
```

## 对外依赖

**上游（本模块依赖）**

| 对象 | 形式 | 引用符号 |
| --- | --- | --- |
| `web/web` | 代码 · **运行时值** | `WebError` + `FetchRequest`、`FetchResult`、`WebProvider` |
| 服务 | inject | `web` |
| Node 内置 | 运行时 | `node:http`、`node:https`、`node:dns/promises`、`node:net` |

**下游（依赖本模块）**

无——叶子。

## 职责

- 拒绝 loopback / 私网目标（可配置放行）
- 在**连接建立时**复核 DNS 结果并直接使用校验过的地址
- 逐跳跟随重定向（每跳重新校验）
- 只接受文本类型，超限截断
- HTML → markdown 启发式转换

## 不负责

- 不做搜索
- 不执行 JavaScript（无浏览器渲染）
- 不做语义抽取（只做启发式去样板）
- 不做 untrusted 标记（`tool-web` 负责）

## 契约

- Config：`timeoutMs`、`maxBodyBytes`、`maxOutputChars`、`allowPrivateHosts`（默认 `false`）
- provider 的 `name` 为 `fetch-http`；只实现 `fetch`，不参与搜索统计
- 导出：`createProvider`、`assertAllowedUrl`、`guardedLookup`、`htmlToMarkdown`、`isPrivateAddress`

## 使用示例

```yaml
- insert:
    - id: web-fetch-http
      name: 'dsh-mini/web-fetch-http'
      config: { timeoutMs: 30000, maxBodyBytes: 2000000, maxOutputChars: 200000, allowPrivateHosts: false }
```

## 注意事项

- **SSRF 核心在 `guardedLookup`**：校验发生在 `lookup` 回调里、结果直接用于连接，不存在 DNS 重绑定窗口
- 每跳重定向都重新校验目标
- 非文本类型 → `WebError('unsupported')`
- `allowPrivateHosts: true` 只用于受控环境（测试里访问本地 server）
- HTML→markdown 是启发式，复杂页面仍可能有版式噪声
