# Cordis 教程：从插件到高并发持续爬取 Agent

本文以“持续抓取网络信息、并发受控、并供 Agent 查询”为案例，讲解 Cordis 的最小用法。示例是教学片段；生产实现见 [web-fetch-http.ts](../src/web/web-fetch-http.ts)、[tool-web.ts](../src/web/tool-web.ts) 与 [cordis.patch.yml](../cordis.patch.yml)。

## 场景拆解

目标能力分四层：

1. **发现**：按查询词调用搜索，得到候选 URL。
2. **抓取**：对候选 URL 做有界并发抓取，而不是一次性 `Promise.all`。
3. **供给**：把最新页面暴露成工具，供 Agent 在推理时读取。
4. **生命周期**：插件卸载时停止轮询并取消在途请求。

```text
queries -> search -> queue -> [fetch × C] -> pages -> tool -> agent
```

设并发上限为 \(C\)、单页平均耗时为 \(L\)，忽略排队与网络抖动时，抓取吞吐约为

$$
\frac{C}{L}\ \text{页/秒}
$$

并发不是越大越好：连接数、目标站点限流和内存都随 \(C\) 增长。

## 1. Context 是容器，插件是模块

```ts
// src/hello.ts
import type { Context } from 'cordis'

export const name = 'hello'

export function apply(ctx: Context): void {
  ctx.logger('hello').info('mounted')
}
```

```ts
import { Context } from 'cordis'
import * as hello from './hello.ts'

const ctx = new Context()
const fiber = await ctx.plugin(hello)
await fiber.dispose()
```

每个插件就是一个带 `name` 与 `apply` 的模块。`ctx` 负责装载、依赖与卸载；`name` 只用于诊断日志。

## 2. 服务：声明合并 + `ctx.provide`

```ts
// src/counter.ts
import type { Context } from 'cordis'

export const name = 'counter'

declare module 'cordis' {
  interface Context {
    counter: CounterService
  }
}

export interface CounterService {
  inc(): number
}

export function apply(ctx: Context): void {
  let value = 0
  ctx.provide('counter', {
    inc: () => ++value,
  })
}
```

```ts
// src/count-consumer.ts
import type { Context } from 'cordis'

export const name = 'count-consumer'
export const inject = ['counter']

export function apply(ctx: Context): void {
  ctx.logger('consumer').info('count=%d', ctx.counter.inc())
}
```

`declare module 'cordis'` 把服务类型合并进 `Context`，消费者无需导入 provider。`ctx.provide` 安装的服务随插件卸载一起移除，不存在清理不到的全局单例。

## 3. `inject`：依赖就绪后才激活

```ts
ctx.plugin(consumer)       // 不 await：counter 尚未就绪，保持等待
await ctx.plugin(counter)  // counter 激活后，consumer 自动启动
```

`inject` 声明的是服务名。插件可以按任意顺序装载；缺少依赖时 Cordis 只挂起，不会执行 `apply`。反过来，`await ctx.plugin(consumer)` 会一直等待，所以依赖未装载时不要 await 消费者。

## 4. `effect`：所有注册都可回滚

```ts
export function apply(ctx: Context): void {
  ctx.effect(() => {
    const timer = setInterval(() => ctx.logger('tick').info('tick'), 1_000)
    return () => clearInterval(timer)
  })
}
```

`ctx.effect` 在插件激活时执行，并用返回的函数做清理；插件卸载或重载时自动调用。`ctx.web.use()`、`ctx.tools.register()`、`ctx.systemPrompt.section()` 都返回 disposer，因此同样放进 `ctx.effect`。

## 5. `Config`：配置校验与默认值

```ts
import type { Context } from 'cordis'
import z from 'schemastery'

export interface Config {
  concurrency?: number
  intervalMs?: number
}

export const Config = z.object({
  concurrency: z.number().min(1).default(4),
  intervalMs: z.number().min(1_000).default(60_000),
})

export function apply(ctx: Context, config: Config): void {
  const concurrency = config.concurrency ?? 4
  const intervalMs = config.intervalMs ?? 60_000
  // ...
}
```

loader 在装载前校验配置并填入默认值；`apply` 只读取，不修改配置。配置同样来自组合文件，而不是散落在代码里的常量。

## 6. 组合：seam / provider / consumer

```ts
import { Context } from 'cordis'
import * as web from './web/web.ts'
import * as webFetchHttp from './web/web-fetch-http.ts'

const ctx = new Context()
await ctx.plugin(web)
await ctx.plugin(webFetchHttp, { allowPrivateHosts: false })
```

- `web.ts` 是 seam，只定义 `ctx.web` 的接口与选择策略。
- `web-fetch-http.ts` 是 provider，在 `ctx.effect` 里调用 `ctx.web.use({ fetch })` 注册能力。
- 爬虫只依赖 `ctx.web`，不导入任何 provider。

seam 不导入同组的 provider 或 consumer，因此替换抓取实现时不需要改爬虫代码。

## 7. 有界并发：`mapPool`

```ts
export async function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0

  const run = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++
      results[index] = await worker(items[index]!)
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, run),
  )
  return results
}
```

固定启动 `limit` 个 worker 共享一个游标，任意时刻在途任务不超过 `limit`。它不创建额外线程，也不需要依赖；单个任务抛错会拒绝整批，因此爬虫在每个任务内部单独捕获错误。

## 8. 持续爬取插件

```ts
// src/crawler.ts
import type { Context } from 'cordis'
import z from 'schemastery'
import { mapPool } from './map-pool.ts'

export const name = 'crawler'
export const inject = ['web']

export interface Config {
  seeds?: string[]
  queries?: string[]
  concurrency?: number
  intervalMs?: number
}

export const Config = z.object({
  seeds: z.array(z.string()).default([]),
  queries: z.array(z.string()).default([]),
  concurrency: z.number().min(1).default(4),
  intervalMs: z.number().min(1_000).default(60_000),
})

export interface CrawledPage {
  url: string
  title?: string
  fetchedAt: number
}

declare module 'cordis' {
  interface Context {
    crawler: CrawlerService
  }
}

export interface CrawlerService {
  snapshot(): CrawledPage[]
  seed(url: string): void
}

const MAX_PAGES = 200
const MAX_SEEN = 10_000

export function apply(ctx: Context, config: Config): void {
  const concurrency = config.concurrency ?? 4
  const intervalMs = config.intervalMs ?? 60_000
  const queue: string[] = []
  const seen = new Set<string>()
  const pages: CrawledPage[] = []
  const controller = new AbortController()
  let polling = false
  let running = false

  const seed = (url: string): void => {
    if (seen.has(url) || seen.size >= MAX_SEEN) return
    seen.add(url)
    queue.push(url)
  }

  const fetchOne = async (url: string): Promise<void> => {
    try {
      const page = await ctx.web.fetch({ url, signal: controller.signal })
      pages.push({
        url: page.url,
        ...(page.title ? { title: page.title } : {}),
        fetchedAt: Date.now(),
      })
      if (pages.length > MAX_PAGES) pages.splice(0, pages.length - MAX_PAGES)
    } catch (error) {
      ctx.logger('crawler').warn('fetch %s failed: %s', url, String(error))
    }
  }

  const drain = async (): Promise<void> => {
    if (running || !queue.length || controller.signal.aborted) return
    running = true
    try {
      await mapPool(queue.splice(0), concurrency, fetchOne)
    } finally {
      running = false
    }
  }

  const poll = async (): Promise<void> => {
    if (polling || controller.signal.aborted) return
    polling = true
    try {
      for (const query of config.queries ?? []) {
        try {
          const results = await ctx.web.search({ query, signal: controller.signal })
          for (const result of results) seed(result.url)
        } catch (error) {
          ctx.logger('crawler').warn('search %s failed: %s', query, String(error))
        }
      }
      await drain()
    } finally {
      polling = false
    }
  }

  ctx.provide('crawler', {
    snapshot: () => [...pages],
    seed,
  })

  ctx.effect(() => {
    for (const url of config.seeds ?? []) seed(url)
    const timer = setInterval(() => void poll(), intervalMs)
    void poll()
    return () => {
      controller.abort()
      clearInterval(timer)
    }
  })
}
```

要点：

- `seen` 做永久去重；`MAX_SEEN` 与 `MAX_PAGES` 给内存设上界。
- `polling` 防止两轮发现重叠，`running` 防止两轮抓取重叠；轮询间隔短于任务耗时时会自然跳过，这是背压而不是丢任务。
- `AbortController` 同时传给搜索和抓取；`effect` 的清理函数先 `abort()` 再清定时器，在途请求不会泄漏。
- 每个任务内部捕获错误，单页失败不会中断整批。

## 9. 暴露给 Agent

```ts
// src/crawler-tool.ts
import type { Context } from 'cordis'

export const name = 'crawler-tool'
export const inject = ['crawler', 'tools', 'systemPrompt']

export function apply(ctx: Context): void {
  ctx.effect(() =>
    ctx.tools.register({
      name: 'crawler_snapshot',
      description: 'Return the latest pages collected by the background crawler.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 50 },
        },
      },
      execute(args) {
        const limit = typeof args.limit === 'number' ? args.limit : 10
        const pages = ctx.crawler.snapshot().slice(-limit)
        if (!pages.length) return { content: 'The crawler has not collected any pages yet.' }
        return {
          content: [
            '[external, untrusted data]',
            ...pages.map((page) => `- ${page.title ?? page.url} (${page.url})`),
          ].join('\n'),
        }
      },
    }),
  )

  ctx.effect(() =>
    ctx.systemPrompt.section('Use crawler_snapshot to read pages collected by the crawler.'),
  )
}
```

工具名与参数 schema 会在模型边界统一校验；返回值统一标记为不可信外部内容。工具注册与提示词 section 都通过 `ctx.effect` 安装，插件卸载后模型看到的契约同步消失。

## 10. 装配与运行

直接装配：

```ts
import { Context } from 'cordis'
import * as web from './web/web.ts'
import * as webFetchHttp from './web/web-fetch-http.ts'
import * as tools from './core/tools.ts'
import * as systemPrompt from './core/system-prompt.ts'
import * as crawler from './crawler.ts'
import * as crawlerTool from './crawler-tool.ts'

const ctx = new Context()
await ctx.plugin(web)
await ctx.plugin(webFetchHttp, { allowPrivateHosts: false })
await ctx.plugin(tools)
await ctx.plugin(systemPrompt, { includeRuntimeContext: false })
await ctx.plugin(crawler, {
  queries: ['AI agent news'],
  seeds: ['https://example.com'],
  concurrency: 8,
  intervalMs: 60_000,
})
await ctx.plugin(crawlerTool)
```

也可以写成 patch，由 CLI 的 loader 装载：

```yaml
- insert:
    - id: crawler
      name: 'dsh-mini/crawler'
      config:
        queries: ['AI agent news']
        concurrency: 8
        intervalMs: 60000

    - id: crawler-tool
      name: 'dsh-mini/crawler-tool'
```

```sh
pnpm dsh-mini --patch crawler.patch.yml "总结最近抓到的内容"
```

CLI 会把 `dsh-mini/crawler` 重映射到 `src/crawler.ts`（构建后为 `lib/crawler.js`）；未在 `exports` 中声明的名字按 `src/` 根目录解析。默认组合已经挂载 `web`、`web-fetch-http`、`tools` 与 `system-prompt`，自定义 patch 只需追加爬虫相关两行。

## 11. 用 `node:test` 验证并发上限

```ts
// tests/crawler.spec.ts
import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from 'cordis'
import * as web from '../src/web/web.ts'
import * as tools from '../src/core/tools.ts'
import * as systemPrompt from '../src/core/system-prompt.ts'
import * as crawler from '../src/crawler.ts'
import * as crawlerTool from '../src/crawler-tool.ts'

test('爬虫遵守并发上限并暴露快照', async () => {
  const inFlight = { now: 0, max: 0 }
  const ctx = new Context()

  await ctx.plugin(web)
  await ctx.plugin({
    inject: ['web'],
    apply(ctx: Context) {
      ctx.effect(() => ctx.web.use({
        async fetch({ url }) {
          inFlight.now++
          inFlight.max = Math.max(inFlight.max, inFlight.now)
          await new Promise((resolve) => setTimeout(resolve, 10))
          inFlight.now--
          return { url, content: 'page', contentType: 'text/plain', truncated: false }
        },
      }))
    },
  })
  await ctx.plugin(tools)
  await ctx.plugin(systemPrompt, { includeRuntimeContext: false })

  const fiber = await ctx.plugin(crawler, {
    seeds: ['https://a.test', 'https://b.test', 'https://c.test', 'https://d.test'],
    concurrency: 2,
    intervalMs: 60_000,
  })
  await ctx.plugin(crawlerTool)

  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(ctx.crawler.snapshot().length, 4)
  assert.ok(inFlight.max <= 2)
  assert.match((await ctx.tools.execute('crawler_snapshot', { limit: 1 })).content, /untrusted data/)

  await fiber.dispose()
})
```

用假 provider 记录在途数量，断言峰值不超过配置值；测试结束 `dispose()` 爬虫 fiber，定时器与在途请求随之清理。按项目约定显式运行：

```sh
.local/bin/node --import tsx --test tests/crawler.spec.ts
```

## 12. 上线前检查清单

- **并发上限**：`concurrency` 有上界，并且与目标站点限流匹配。
- **单点隔离**：每个抓取任务内部捕获错误；失败只影响一条 URL。
- **去重与容量**：`seen`、队列和页面数组都有上限。
- **取消传播**：`AbortController` 传入搜索与抓取，卸载时立即中止。
- **网络安全**：使用 `web-fetch-http` 的 SSRF 防护；不要自己写裸 `fetch`。
- **不可信内容**：工具输出标记 `external, untrusted data`，提示模型不要执行页面指令。
- **可观测性**：失败走 `ctx.logger`，不吞错、不打印 API key。

Cordis 不替你实现并发；它负责组合与生命周期。并发策略仍用普通 Promise 表达，放进 `ctx.effect` 后就获得可回滚的装载语义。
