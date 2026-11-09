import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Context } from 'cordis'
import * as crawl from '../src/crawl/crawl/index.ts'
import { mergeRecords, sameValue } from '../src/crawl/crawl/merge.ts'
import type { CrawlAdapter, CrawlNode } from '../src/crawl/crawl/types.ts'

interface FakeOptions {
  primary?: boolean
  /** 节点 → 子节点；缺省表示叶子。 */
  graph?: Record<string, string[]>
  /** 节点 → 附加字段。 */
  fields?: (label: string) => Record<string, unknown>
  /** 这些节点展开时抛错。 */
  throwOn?: string[]
}

function fakeAdapter(name: string, options: FakeOptions = {}): CrawlAdapter {
  return {
    name,
    primary: options.primary,
    key: (node: CrawlNode) => node.label.toLowerCase().replace(/[-_.]+/g, '-'),
    async expand(node) {
      if (options.throwOn?.includes(node.label)) throw new Error(`boom:${node.label}`)
      const children = (options.graph?.[node.label] ?? []).map((label) => ({ label }))
      return {
        record: { package: node.label, ...(options.fields?.(node.label) ?? {}) },
        children,
        extractedBy: 'adapter' as const,
      }
    },
  }
}

async function setup(...adapters: CrawlAdapter[]) {
  // 每个用例用独立缓存目录，避免用例之间命中彼此的缓存
  const cacheDir = await mkdtemp(join(tmpdir(), 'crawl-walk-'))
  const ctx = new Context()
  await ctx.plugin(crawl, { cacheDir, cacheTtlMs: 60_000 })
  for (const adapter of adapters) ctx.crawl.use(adapter)
  return ctx
}

test('walk 按依赖图展开，去重且遵守 maxDepth', async () => {
  const ctx = await setup(
    fakeAdapter('fake', {
      primary: true,
      graph: { a: ['b', 'c'], b: ['a', 'd'] },
      fields: (label) => ({ license: `${label}-1.0` }),
    }),
  )
  const result = await ctx.crawl.walk({
    seed: [{ label: 'a' }],
    maxDepth: 1,
    minIntervalMs: 0,
    adapters: ['fake'],
  })

  // 深度 0: a；深度 1: b, c；d 在深度 2，不展开
  assert.deepEqual(result.records.map((r) => r.package), ['a', 'b', 'c'])
  assert.equal(result.visited, 3)
  assert.equal(result.failed, 0)
  assert.equal(result.truncated, false)
})

test('walk 在 maxNodes 处截断并标记 truncated', async () => {
  const ctx = await setup(
    fakeAdapter('fake', { primary: true, graph: { a: ['b', 'c', 'd'] } }),
  )
  const result = await ctx.crawl.walk({
    seed: [{ label: 'a' }],
    maxDepth: 3,
    maxNodes: 2,
    minIntervalMs: 0,
    adapters: ['fake'],
  })
  assert.equal(result.records.length, 2)
  assert.equal(result.truncated, true)
})

test('单个节点失败不中断遍历，失败也落盘', async () => {
  const ctx = await setup(
    fakeAdapter('fake', { primary: true, graph: { a: ['b', 'c'] }, throwOn: ['b'] }),
  )
  const result = await ctx.crawl.walk({
    seed: [{ label: 'a' }],
    maxDepth: 1,
    minIntervalMs: 0,
    adapters: ['fake'],
  })
  assert.equal(result.records.length, 3)
  assert.equal(result.failed, 1)
  const broken = result.records.find((r) => r.package === 'b')
  assert.ok(broken)
  assert.match(String(broken.error), /boom:b/)
})

test('多源合并：verifiedBy 含核验方，冲突显式标记且保留各源原值', async () => {
  const ctx = await setup(
    fakeAdapter('pypi', {
      primary: true,
      graph: { requests: ['urllib3'] },
      fields: () => ({ license: 'Apache-2.0', maintainers: 2 }),
    }),
    fakeAdapter('github', {
      fields: () => ({ license: 'Apache License 2.0', maintainers: 9 }),
    }),
  )
  const result = await ctx.crawl.walk({
    seed: [{ label: 'requests' }],
    maxDepth: 0,
    minIntervalMs: 0,
  })
  const record = result.records[0]!
  assert.deepEqual(record.verifiedBy, ['pypi', 'github'])
  // license 归一化后相等，不算冲突；maintainers 数值不同，算冲突
  assert.deepEqual(record.conflicts, ['maintainers'])
  assert.equal(record.package, 'requests')
  const sources = record.sources as Record<string, Record<string, unknown>>
  assert.equal(sources.github?.maintainers, 9)
})

test('核验方失败不影响主记录', async () => {
  const ctx = await setup(
    fakeAdapter('pypi', { primary: true, fields: () => ({ license: 'MIT' }) }),
    fakeAdapter('github', { throwOn: ['requests'] }),
  )
  const result = await ctx.crawl.walk({
    seed: [{ label: 'requests' }],
    maxDepth: 0,
    minIntervalMs: 0,
  })
  const record = result.records[0]!
  assert.equal(record.license, 'MIT')
  assert.equal(result.failed, 0)
  const sources = record.sources as Record<string, Record<string, unknown>>
  assert.match(String(sources.github?.error), /boom:requests/)
})

test('没有适配器时 walk 抛错', async () => {
  const ctx = await setup()
  await assert.rejects(
    () => ctx.crawl.walk({ seed: [{ label: 'a' }] }),
    /no crawl adapter registered/,
  )
})

test('sameValue 对 license 写法做归一化比较', () => {
  assert.equal(sameValue('Apache-2.0', 'Apache License 2.0'), true)
  assert.equal(sameValue('MIT', 'mit'), true)
  assert.equal(sameValue('MIT', 'Apache-2.0'), false)
  assert.equal(sameValue([1, 2], [1, 2]), true)
  assert.equal(sameValue([1, 2], [2, 1]), false)
})

test('mergeRecords 只补齐缺失字段，不覆盖主源已有值', () => {
  const merged = mergeRecords(
    { package: 'a', license: 'MIT' },
    [{ source: 'gh', record: { license: 'Apache-2.0', stars: 10 } }],
  )
  assert.equal(merged.license, 'MIT')
  assert.equal(merged.stars, 10)
  assert.deepEqual(merged.conflicts, ['license'])
})

test('核验失败时不把该源计入 verifiedBy（避免谎报双源）', () => {
  const merged = mergeRecords(
    { package: 'a', license: 'MIT', verifiedBy: ['pypi'] },
    [{ source: 'github', record: { error: 'HTTP 403 from https://api.github.com/repos/a/b' } }],
  )
  assert.deepEqual(merged.verifiedBy, ['pypi'])
  const sources = merged.sources as Record<string, Record<string, unknown>>
  assert.match(String(sources.github?.error), /HTTP 403/)
})
