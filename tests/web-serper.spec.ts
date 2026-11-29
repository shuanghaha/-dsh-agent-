import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import test from 'node:test'
import { createProvider } from '../src/web/web-serper/index.ts'

// WebProvider 的 search 是可选的；这里只测 serper，所以断言能力存在而不是用 `!`。
type Provider = ReturnType<typeof createProvider>
function requireSearch(provider: Provider): NonNullable<Provider['search']> {
  if (!provider.search) throw new Error('serper provider 缺少 search 能力')
  return provider.search
}

const SERPER_FIXTURE = {
  organic: [
    { title: 'A', link: 'https://a.example', snippet: 'snip-a' },
    { title: 'B', link: 'https://b.example', snippet: 'snip-b' },
    { link: 'https://c.example' },
    { title: 'no link here' },
  ],
  knowledgeGraph: { title: 'ignored' },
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

function withKey(run: () => Promise<void>): Promise<void> {
  ;(process.env as Record<string, string | undefined>)['TEST_SERPER_KEY'] = 'test-key'
  return run().finally(() => {
    delete (process.env as Record<string, string | undefined>)['TEST_SERPER_KEY']
  })
}

test('search 转发 q/num 并映射 organic 字段，无 link 的条目被丢弃', async () => {
  await withServer(
    (req, res) => {
      assert.equal(req.url, '/search')
      assert.equal(req.headers['x-api-key'], 'test-key')
      let body = ''
      req.on('data', (chunk) => (body += chunk))
      req.on('end', () => {
        const parsed = JSON.parse(body)
        assert.equal(parsed.q, 'imdb top')
        assert.equal(parsed.num, 3)
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(SERPER_FIXTURE))
      })
    },
    async (base) => {
      await withKey(async () => {
        const provider = createProvider({ endpoint: `${base}/search`, apiKeyEnv: 'TEST_SERPER_KEY', maxResults: 3, timeoutMs: 5000 })
        const results = await requireSearch(provider)({ query: 'imdb top', maxResults: 3 })
        assert.deepEqual(results, [
          { title: 'A', url: 'https://a.example', content: 'snip-a' },
          { title: 'B', url: 'https://b.example', content: 'snip-b' },
          { title: '', url: 'https://c.example', content: '' },
        ])
      })
    },
  )
})

test('HTTP 错误归一化为 WebError(http)', async () => {
  await withServer(
    (_req, res) => {
      res.writeHead(403)
      res.end('forbidden')
    },
    async (base) => {
      await withKey(async () => {
        const provider = createProvider({ endpoint: base, apiKeyEnv: 'TEST_SERPER_KEY', maxResults: 3, timeoutMs: 5000 })
        await assert.rejects(() => requireSearch(provider)({ query: 'x' }), /Serper returned 403/)
      })
    },
  )
})

test('缺 key 时抛出明确错误，不发起请求', async () => {
  const provider = createProvider({ endpoint: 'http://127.0.0.1:1', apiKeyEnv: 'DEFINITELY_MISSING_KEY', maxResults: 3, timeoutMs: 1000 })
  assert.equal(provider.name, 'serper')
  await assert.rejects(
    () => requireSearch(provider)({ query: 'x' }),
    /Missing API key: set DEFINITELY_MISSING_KEY/,
  )
})
