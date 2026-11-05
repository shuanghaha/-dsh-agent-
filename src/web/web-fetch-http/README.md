# web/web-fetch-http — HTTP(S) 抓取 provider

## 职责

实现 `WebProvider.fetch`：抓取网页并按策略处理——SSRF 防护（拒绝私网/loopback）、重定向逐跳复核、体积与超时限制、HTML → markdown 正文提取。

## 不负责

- 不做搜索
- 不执行 JavaScript（不做浏览器渲染）
- 不做正文语义抽取（只做启发式：去脚本/样式/导航/页脚）
- 不做 untrusted 标记（`tool-web` 负责）

## 契约

- 插件名：`web-fetch-http`，inject：`web`
- Config：
  - `timeoutMs?: number`
  - `maxBodyBytes?: number`
  - `maxOutputChars?: number`
  - `allowPrivateHosts?: boolean`，默认 `false`
- 对外（测试用）：`createProvider`、`assertAllowedUrl`、`guardedLookup`、`htmlToMarkdown`、`isPrivateAddress`

## 依赖

- inject：`ctx.web`
- 代码依赖：`web/web`（`WebError` 值 + `FetchRequest`/`FetchResult`/`WebProvider` 类型）
- Node 内置：`node:http`、`node:https`、`node:dns/promises`、`node:net`
- 未被其它模块依赖（叶子）

## 使用示例

```yaml
- insert:
    - id: web-fetch-http
      name: 'dsh-mini/web-fetch-http'
      config:
        timeoutMs: 30000
        maxBodyBytes: 2000000
        maxOutputChars: 200000
        allowPrivateHosts: false
```

## 注意事项

- **SSRF 的核心在 `guardedLookup`**：DNS 解析与校验发生在连接建立时（`lookup` 回调里），校验通过的地址**直接用于连接**——不存在「先校验后被换成私网」的重绑定窗口
- 每跳重定向都重新校验目标 URL；跨域跳转同样受限
- 只接受文本类 content-type（html / xhtml / plain），二进进制返回 `WebError('unsupported')`
- 超过 `maxBodyBytes` 截断并标记 `truncated: true`；`maxOutputChars` 再对输出做二次上限
- `allowPrivateHosts: true` 只应在受控环境（本地测试）打开，测试里的做法正是用它访问本地 server
- HTML→markdown 是**启发式**：去 `script/style/noscript/svg/iframe/object`、`nav/aside/footer/form`，保留标题/列表/链接结构；复杂页面仍可能有版式噪声
