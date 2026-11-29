import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import test from 'node:test'
import { Context } from 'cordis'
import * as systemPrompt from '../src/core/system-prompt/index.ts'
import * as toolWeb from '../src/web/tool-web/index.ts'
import * as tools from '../src/core/tools/index.ts'
import * as web from '../src/web/web/index.ts'
import * as searchBackend from '../src/web/web-search-backend/index.ts'
import { createProvider as createFetchProvider, assertAllowedUrl, guardedLookup, htmlToMarkdown, isPrivateAddress } from '../src/web/web-fetch-http/index.ts'
import { createProvider as createTavilyProvider } from '../src/web/web-tavily/index.ts'

test('web service 选择 provider 并在缺失时报 unavailable', async () => {
  const ctx = new Context()
  await ctx.plugin(searchBackend as any)
  await ctx.plugin(web)

  await assert.rejects(ctx.web.search({ query: 'x' }), (error: unknown) => {
    return error instanceof web.WebError && error.code === 'unavailable'
  })

  const dispose = ctx.web.use({
    async search() {
      return [{ title: 't', url: 'https://example.test', content: 'c' }]
    },
    async fetch() {
      return { url: 'https://example.test', content: 'body', contentType: 'text/plain', truncated: false }
    },
  })
  assert.deepEqual(ctx.web.ready(), { search: true, fetch: true })
  assert.equal((await ctx.web.search({ query: 'x' }))[0]?.title, 't')
  assert.equal((await ctx.web.fetch({ url: 'https://example.test' })).content, 'body')

  dispose()
  assert.deepEqual(ctx.web.ready(), { search: false, fetch: false })
})

test('私网地址判定', () => {
  for (const address of [
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.1.1',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    'fc00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
  ]) {
    assert.equal(isPrivateAddress(address), true, address)
  }
  for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) {
    assert.equal(isPrivateAddress(address), false, address)
  }
})

test('URL 筛选拒绝危险目标', async () => {
  await assert.rejects(assertAllowedUrl('ftp://example.com', false), /unsupported protocol/)
  await assert.rejects(assertAllowedUrl('not a url', false), /invalid URL/)
  await assert.rejects(assertAllowedUrl('http://localhost/', false), /blocked host/)
  await assert.rejects(assertAllowedUrl('http://127.0.0.1/', false), /blocked private address/)
  await assert.rejects(assertAllowedUrl('http://[::1]/', false), /blocked private address/)
  await assert.rejects(assertAllowedUrl('http://user:pass@example.com/', false), /credentials/)
  assert.equal((await assertAllowedUrl('http://localhost/', true)).hostname, 'localhost')
  assert.equal((await assertAllowedUrl('https://8.8.8.8/', false)).hostname, '8.8.8.8')
})

test('HTML 转 markdown 去除脚本与样板并保留结构', () => {
  const { title, text } = htmlToMarkdown(
    '<html><head><title>Hello &amp; World</title><script>bad()</script></head>' +
      '<body><nav>menu</nav><h1>Head</h1><p>Use <a href="https://example.com">this</a>.</p>' +
      '<footer>foot</footer></body></html>',
  )
  assert.equal(title, 'Hello & World')
  assert.match(text, /# Head/)
  assert.match(text, /\[this\]\(https:\/\/example\.com\)/)
  assert.doesNotMatch(text, /bad\(\)/)
  assert.doesNotMatch(text, /<script/)
  assert.doesNotMatch(text, /menu|foot/)
})

test('连接时 lookup 复核私网地址', async () => {
  await new Promise<void>((resolve, reject) => {
    guardedLookup(false)('localhost', { all: false }, (error) => {
      if (!error) reject(new Error('expected private address rejection'))
      else if (!/blocked private address/.test(error.message)) reject(error)
      else resolve()
    })
  })
  const addresses = await new Promise<Array<{ address: string }>>((resolve, reject) => {
    guardedLookup(true)('localhost', { all: true }, (error, address) => {
      if (error) reject(error)
      else resolve(address as Array<{ address: string }>)
    })
  })
  assert.ok(addresses.length > 0)
})

test('Tavily provider 映射结果并归一化错误', async () => {
  const previousKey = process.env.TAVILY_TEST_KEY
  const previousFetch = globalThis.fetch
  process.env.TAVILY_TEST_KEY = 'tvly-test'
  try {
    let captured: RequestInit | undefined
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      captured = init
      return new Response(
        JSON.stringify({
          results: [
            { title: 'A', url: 'https://a.test', content: 'alpha' },
            { title: 'B', url: 'https://b.test', content: 'beta' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }) as unknown as typeof fetch

    const provider = createTavilyProvider({
      apiKeyEnv: 'TAVILY_TEST_KEY',
      endpoint: 'https://tavily.test/search',
      maxResults: 1,
      timeoutMs: 5_000,
    })
    assert.equal(provider.name, 'tavily')
    const results = await provider.search!({ query: 'q', maxResults: 99 })
    assert.deepEqual(results, [{ title: 'A', url: 'https://a.test', content: 'alpha' }])
    assert.match(String((captured?.headers as Record<string, string>)?.authorization), /Bearer tvly-test/)
    assert.deepEqual(JSON.parse(String(captured?.body)), {
      query: 'q',
      max_results: 1,
      search_depth: 'basic',
    })

    globalThis.fetch = (async () => new Response('nope', { status: 429 })) as unknown as typeof fetch
    await assert.rejects(provider.search!({ query: 'q' }), (error: unknown) => {
      return error instanceof web.WebError && error.code === 'http'
    })
  } finally {
    globalThis.fetch = previousFetch
    if (previousKey === undefined) delete process.env.TAVILY_TEST_KEY
    else process.env.TAVILY_TEST_KEY = previousKey
  }
})

test('HTTP provider 抓取、跟随重定向并拒绝非文本类型', async () => {
  const server: Server = createServer((request, response) => {
    if (request.url === '/redirect') {
      response.writeHead(302, { location: '/page' })
      response.end()
      return
    }
    if (request.url === '/bin') {
      response.writeHead(200, { 'content-type': 'application/octet-stream' })
      response.end('binary')
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(
      '<html><head><title>Hello &amp; World</title><script>bad()</script></head>' +
        '<body><h1>Head</h1><p>body</p></body></html>',
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const base = `http://127.0.0.1:${address.port}`
    const config = { timeoutMs: 5_000, maxBodyBytes: 100_000, maxOutputChars: 100_000, allowPrivateHosts: true }

    const provider = createFetchProvider(config)
    assert.equal(provider.name, 'fetch-http')
    const page = await provider.fetch!({ url: `${base}/redirect` })
    assert.equal(page.url, `${base}/page`)
    assert.equal(page.title, 'Hello & World')
    assert.match(page.content, /# Head/)

    await assert.rejects(provider.fetch!({ url: `${base}/bin` }), /unsupported content type/)

    const guarded = createFetchProvider({ ...config, allowPrivateHosts: false })
    await assert.rejects(guarded.fetch!({ url: `${base}/page` }), /blocked private address/)
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  }
})

test('tool-web 注册两个工具并标记外部内容', async () => {
  const ctx = new Context()
  await ctx.plugin(systemPrompt as any, { includeRuntimeContext: false })
  await ctx.plugin(tools)
  await ctx.plugin(searchBackend as any)
  await ctx.plugin(web)
  await ctx.plugin(toolWeb as any, { searchMaxResults: 2 })

  ctx.web.use({
    async search() {
      return [{ title: 'A', url: 'https://a.test', content: 'alpha' }]
    },
    async fetch() {
      return {
        url: 'https://a.test/page',
        title: 'Page',
        content: 'body',
        contentType: 'text/html',
        truncated: false,
      }
    },
  })

  assert.deepEqual(
    ctx.tools.list().map((tool) => tool.name),
    ['web_search', 'web_fetch'],
  )

  const search = await ctx.tools.execute('web_search', { query: 'q', max_results: 99 })
  assert.match(search.content, /untrusted data/)
  assert.match(search.content, /1\. A/)
  assert.match(search.content, /https:\/\/a\.test/)

  const fetched = await ctx.tools.execute('web_fetch', { url: 'https://a.test/page' })
  assert.match(fetched.content, /^\[external, untrusted data/)
  assert.match(fetched.content, /Title: Page/)
  assert.match(fetched.content, /body$/)
})


test('search 主通道失败时自动 failover 到下一个 provider', async () => {
  const ctx = new Context()
  await ctx.plugin(searchBackend as any)
  await ctx.plugin(web)
  ctx.web.use({
    search: async () => {
      throw new Error('primary down')
    },
  })
  ctx.web.use({
    search: async () => [{ title: 'from-backup', url: 'https://backup.example', content: 'x' }],
  })
  const results = await ctx.web.search({ query: 'q' })
  assert.equal(results[0]!.title, 'from-backup')
})

test('search 全部 provider 失败时抛最后一个错误', async () => {
  const ctx = new Context()
  await ctx.plugin(searchBackend as any)
  await ctx.plugin(web)
  ctx.web.use({
    search: async () => {
      throw new Error('first failed')
    },
  })
  ctx.web.use({
    search: async () => {
      throw new Error('second failed')
    },
  })
  await assert.rejects(() => ctx.web.search({ query: 'q' }), /second failed/)
})

test('fetch 同样支持 failover', async () => {
  const ctx = new Context()
  await ctx.plugin(searchBackend as any)
  await ctx.plugin(web)
  ctx.web.use({
    fetch: async () => {
      throw new Error('fetch primary down')
    },
  })
  ctx.web.use({
    fetch: async () => ({ url: 'https://ok.example', content: 'ok', contentType: 'text/markdown', truncated: false }),
  })
  const result = await ctx.web.fetch({ url: 'https://ok.example' })
  assert.equal(result.content, 'ok')
})

test('search 返回零结果时也 failover 到下一个 provider', async () => {
  const ctx = new Context()
  await ctx.plugin(searchBackend as any)
  await ctx.plugin(web)
  ctx.web.use({ search: async () => [] })
  ctx.web.use({ search: async () => [{ title: 'tavily-hit', url: 'https://t.example', content: 'x' }] })
  const results = await ctx.web.search({ query: 'q' })
  assert.equal(results[0]!.title, 'tavily-hit')
})

test('所有 provider 都返回零结果时如实返回空（不抛错）', async () => {
  const ctx = new Context()
  await ctx.plugin(searchBackend as any)
  await ctx.plugin(web)
  ctx.web.use({ search: async () => [] })
  ctx.web.use({ search: async () => [] })
  const results = await ctx.web.search({ query: 'q' })
  assert.equal(results.length, 0)
})

test('adaptive 默认关闭时始终按注册顺序尝试', async () => {
  const ctx = new Context()
  await ctx.plugin(searchBackend as any)
  await ctx.plugin(web)
  const calls: string[] = []
  ctx.web.use({
    name: 'primary',
    search: async () => {
      calls.push('primary')
      return []
    },
  })
  ctx.web.use({
    name: 'backup',
    search: async () => {
      calls.push('backup')
      return [{ title: 'backup-hit', url: 'https://b.example', content: 'x' }]
    },
  })
  await ctx.web.search({ query: 'q' })
  await ctx.web.search({ query: 'q' })
  assert.deepEqual(calls, ['primary', 'backup', 'primary', 'backup'])
})

test('adaptive 开启后按窗口健康度调整搜索顺序', async () => {
  const ctx = new Context()
  await ctx.plugin(searchBackend as any, { adaptive: true, minSamples: 1 })
  await ctx.plugin(web as any)
  const calls: string[] = []
  ctx.web.use({
    name: 'primary',
    search: async () => {
      calls.push('primary')
      return []
    },
  })
  ctx.web.use({
    name: 'backup',
    search: async () => {
      calls.push('backup')
      return [{ title: 'backup-hit', url: 'https://b.example', content: 'x' }]
    },
  })

  await ctx.web.search({ query: 'q' })
  const second = await ctx.web.search({ query: 'q' })

  assert.equal(second[0]?.title, 'backup-hit')
  assert.deepEqual(calls, ['primary', 'backup', 'backup'])
  assert.deepEqual(
    ctx.web.stats().map((item) => [item.name, item.attempts, item.nonEmpty, item.errors]),
    [
      ['primary', 1, 0, 0],
      ['backup', 2, 2, 0],
    ],
  )
})

test('unavailable 的 provider 在进程内只尝试一次', async () => {
  const ctx = new Context()
  await ctx.plugin(searchBackend as any, { adaptive: true })
  await ctx.plugin(web as any)
  let primaryCalls = 0
  ctx.web.use({
    name: 'primary',
    search: async () => {
      primaryCalls++
      throw new web.WebError('unavailable', 'Missing API key: set TEST_KEY')
    },
  })
  ctx.web.use({
    name: 'backup',
    search: async () => [{ title: 'ok', url: 'https://ok.example', content: 'x' }],
  })

  await ctx.web.search({ query: 'q' })
  await ctx.web.search({ query: 'q' })

  assert.equal(primaryCalls, 1)
  assert.equal(ctx.web.stats()[0]?.disabled, true)
})

test('请求已中止时不再尝试后续 provider', async () => {
  const ctx = new Context()
  await ctx.plugin(searchBackend as any)
  await ctx.plugin(web)
  let calls = 0
  ctx.web.use({
    search: async () => {
      calls++
      return []
    },
  })
  ctx.web.use({
    search: async () => {
      calls++
      return []
    },
  })
  const controller = new AbortController()
  controller.abort()

  await assert.rejects(
    ctx.web.search({ query: 'q', signal: controller.signal }),
    (error: unknown) => error instanceof web.WebError && error.code === 'timeout',
  )
  assert.equal(calls, 0)
})

test('stats 使用显式 name，缺省时按注册序号兜底', async () => {
  const ctx = new Context()
  await ctx.plugin(searchBackend as any)
  await ctx.plugin(web)
  ctx.web.use({ name: 'named', search: async () => [] })
  ctx.web.use({ search: async () => [] })
  await ctx.web.search({ query: 'q' })
  assert.deepEqual(
    ctx.web.stats().map((item) => item.name),
    ['named', 'provider-2'],
  )
})