import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import test from 'node:test'
import { createProvider } from '../src/web/web-deepseek/index.ts'
import { WebError } from '../src/web/web/index.ts'

// WebProvider 的 search / fetch 是可选的（seam 允许 provider 只实现一半）；
// 这些用例测的就是 deepseek provider，所以断言能力存在而不是到处用 `!`。
type Provider = ReturnType<typeof createProvider>
function requireSearch(provider: Provider): NonNullable<Provider['search']> {
  if (!provider.search) throw new Error('deepseek provider 缺少 search 能力')
  return provider.search
}
function requireFetch(provider: Provider): NonNullable<Provider['fetch']> {
  if (!provider.fetch) throw new Error('deepseek provider 缺少 fetch 能力')
  return provider.fetch
}

const SEARCH_FIXTURE = {
  results: [
    { title: 'A', url: 'https://a.example', summary: 'summary-a', content: 'full-a', snippet: 'snip-a' },
    { title: 'B', url: 'https://b.example', snippet: 'snip-b' },
    { url: 'https://c.example' },
    { title: 'no url here' },
  ],
}

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      assert.ok(address && typeof address === 'object')
      resolve(`http://127.0.0.1:${address.port}`)
    })
  })
}

async function withServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
  run: (base: string) => Promise<void>,
) {
  const server = createServer(handler)
  const base = await listen(server)
  try {
    await run(base)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

test('search 转发 query/count 并映射字段，无 url 的条目被丢弃', async () => {
  await withServer(
    (req, res) => {
      assert.equal(req.url, '/v1/tools/search')
      let body = ''
      req.on('data', (chunk) => (body += chunk))
      req.on('end', () => {
        const parsed = JSON.parse(body)
        assert.equal(parsed.query, 'imdb top')
        assert.equal(parsed.count, 3)
        assert.equal(parsed.need_content, true)
        assert.match(req.headers.authorization ?? '', /^Bearer test-key/)
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(SEARCH_FIXTURE))
      })
    },
    async (base) => {
      const provider = createProvider({ endpoint: base, apiKeyEnv: 'NO_SUCH', maxResults: 3, timeoutMs: 5000 })
      ;(process.env as Record<string, string | undefined>)['TEST_DEEPSEEK_KEY'] = 'test-key'
      const authProvider = createProvider({ endpoint: base, apiKeyEnv: 'TEST_DEEPSEEK_KEY', maxResults: 3, timeoutMs: 5000 })
      void provider

      const results = await requireSearch(authProvider)({ query: 'imdb top', maxResults: 3 })
      assert.deepEqual(results, [
        { title: 'A', url: 'https://a.example', content: 'summary-a' },
        { title: 'B', url: 'https://b.example', content: 'snip-b' },
        { title: 'https://c.example', url: 'https://c.example', content: '' },
      ])
      delete (process.env as Record<string, string | undefined>)['TEST_DEEPSEEK_KEY']
    },
  )
})

test('fetch 返回 markdown 正文', async () => {
  await withServer(
    (req, res) => {
      assert.equal(req.url, '/v1/tools/fetch')
      let body = ''
      req.on('data', (chunk) => (body += chunk))
      req.on('end', () => {
        assert.equal(JSON.parse(body).url, 'https://example.com')
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ title: 'Example', content: '# Example page' }))
      })
    },
    async (base) => {
      ;(process.env as Record<string, string | undefined>)['TEST_DEEPSEEK_KEY'] = 'test-key'
      const provider = createProvider({ endpoint: base, apiKeyEnv: 'TEST_DEEPSEEK_KEY', maxResults: 3, timeoutMs: 5000 })
      const result = await requireFetch(provider)({ url: 'https://example.com' })
      assert.deepEqual(result, {
        url: 'https://example.com',
        title: 'Example',
        content: '# Example page',
        contentType: 'text/markdown',
        truncated: false,
      })
      delete (process.env as Record<string, string | undefined>)['TEST_DEEPSEEK_KEY']
    },
  )
})

test('缺 key 时抛出明确错误', async () => {
  const provider = createProvider({ endpoint: 'http://127.0.0.1:1', apiKeyEnv: 'DEFINITELY_MISSING_KEY', maxResults: 3, timeoutMs: 1000 })
  assert.equal(provider.name, 'deepseek')
  await assert.rejects(
    () => requireSearch(provider)({ query: 'x' }),
    (error: unknown) =>
      error instanceof WebError &&
      error.code === 'unavailable' &&
      /Missing API key: set DEFINITELY_MISSING_KEY/.test(error.message),
  )
})
