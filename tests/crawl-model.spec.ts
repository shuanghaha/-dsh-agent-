import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from 'cordis'
import * as crawl from '../src/crawl/crawl/index.ts'
import * as model from '../src/crawl/crawl-extract-model/index.ts'
import type { LlmAdapter, StreamEvent, StreamRequest } from '../src/llm/llm/index.ts'

/** 假模型：按固定内容回复，并记录收到的请求。 */
function fakeLlm(reply: string): { adapter: LlmAdapter; requests: StreamRequest[] } {
  const requests: StreamRequest[] = []
  return {
    requests,
    adapter: {
      name: 'fake',
      async *stream(request: StreamRequest): AsyncGenerator<StreamEvent> {
        requests.push(request)
        yield { type: 'text-delta', text: reply }
        yield { type: 'finish', reason: 'stop' }
      },
    },
  }
}

/** 假 Web 服务：直接返回固定正文。 */
function fakeWeb(text: string) {
  return {
    async fetch() {
      return { url: 'https://example.com/pkg', title: 'pkg', content: text, contentType: 'text/html', truncated: false }
    },
    async search() {
      return []
    },
    ready() {
      return { search: false, fetch: true }
    },
  }
}

test('parseModelJson 容忍代码块与前后废话', () => {
  assert.deepEqual(model.parseModelJson('{"a":1}'), { a: 1 })
  assert.deepEqual(model.parseModelJson('```json\n{"a":2}\n```'), { a: 2 })
  assert.deepEqual(model.parseModelJson('好的，结果如下：{"a":3} 以上。'), { a: 3 })
  assert.throws(() => model.parseModelJson('no json here'), /no JSON object/)
})

test('normalizeExtraction 规范字段并去重依赖', () => {
  const record = model.normalizeExtraction(
    {
      package: ' Requests ',
      version: '2.34.2',
      license: '',
      maintainers: 2,
      deps: ['charset_normalizer', 'charset-normalizer', 'IDNA'],
    },
    'requests',
  )
  assert.equal(record.package, 'Requests')
  assert.equal(record.license, null)
  assert.deepEqual(record.deps, ['charset-normalizer', 'idna'])
  assert.equal(record.version, '2.34.2')
})

test('模型兜底适配器：调用 web 抓取 + llm 提取，标记 extractedBy=model', async () => {
  const ctx = new Context()
  await ctx.provide('web', fakeWeb('requests 2.34.2, Apache-2.0, deps: urllib3, idna') as never)
  const { adapter: llmAdapter, requests } = fakeLlm(
    '{"package":"requests","version":"2.34.2","license":"Apache-2.0","maintainers":2,"lastRelease":"2026-05-14","deps":["urllib3","idna"],"repoUrl":"https://github.com/psf/requests"}',
  )
  await ctx.provide('llm', { register: () => () => {}, adapters: () => ['fake'], stream: (request: StreamRequest) => llmAdapter.stream(request) } as never)

  const adapter = model.createAdapter(ctx, { maxChars: 1000, timeoutMs: 5000 })
  assert.equal(adapter.name, 'model')
  assert.equal(adapter.primary, true)

  const outcome = await adapter.expand({ label: 'requests' }, {})
  assert.equal(outcome.extractedBy, 'model')
  assert.equal(outcome.record.package, 'requests')
  assert.equal(outcome.record.license, 'Apache-2.0')
  assert.deepEqual(outcome.children.map((child) => child.label), ['urllib3', 'idna'])
  assert.equal(requests.length, 1)
  assert.match(String((requests[0]!.messages[1] as { content: string }).content), /requests 2\.34\.2/)
})

test('模型输出非 JSON 时抛错（由引擎记录为 error 节点）', async () => {
  const ctx = new Context()
  await ctx.provide('web', fakeWeb('some page') as never)
  const { adapter: llmAdapter } = fakeLlm('I cannot help with that.')
  await ctx.provide('llm', { register: () => () => {}, adapters: () => ['fake'], stream: (request: StreamRequest) => llmAdapter.stream(request) } as never)

  const adapter = model.createAdapter(ctx, { maxChars: 1000, timeoutMs: 5000 })
  await assert.rejects(() => adapter.expand({ label: 'x' }, {}), /no JSON object/)
})

test('引擎遍历时保留 extractedBy=model 标记', async () => {
  const ctx = new Context()
  await ctx.provide('web', fakeWeb('page') as never)
  const { adapter: llmAdapter } = fakeLlm('{"package":"a","version":"1.0.0","license":"MIT","deps":["b"]}')
  await ctx.provide('llm', { register: () => () => {}, adapters: () => ['fake'], stream: (request: StreamRequest) => llmAdapter.stream(request) } as never)

  await ctx.plugin(crawl, { cacheDir: '/tmp/crawl-model-test', cacheTtlMs: 0 })
  const adapter = model.createAdapter(ctx, { maxChars: 500, timeoutMs: 5000 })
  ctx.crawl.use(adapter)

  const result = await ctx.crawl.walk({ seed: [{ label: 'a' }], maxDepth: 0, minIntervalMs: 0 })
  assert.equal(result.records.length, 1)
  assert.equal(result.records[0]!.extractedBy, 'model')
})
