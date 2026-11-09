import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Context } from 'cordis'
import * as crawl from '../src/crawl/crawl/index.ts'
import { entryPath, readEntry, sanitizeKey, writeEntry } from '../src/crawl/crawl/cache.ts'
import type { CrawlAdapter } from '../src/crawl/crawl/types.ts'

async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'crawl-cache-'))
}

test('sanitizeKey 处理 scoped 包名等非法字符', () => {
  assert.equal(sanitizeKey('@types/node'), '_types_node')
  assert.equal(sanitizeKey('python-dateutil'), 'python-dateutil')
  assert.ok(sanitizeKey('x'.repeat(300)).length <= 120)
})

test('entryPath 按源分目录', () => {
  const path = entryPath('/tmp/cache', 'pypi', 'requests')
  assert.match(path, /pypi[\\/]requests\.json$/)
})

test('readEntry：不存在 / 损坏 / 过期 都返回 null', async () => {
  const dir = await tempDir()
  const path = entryPath(dir, 'pypi', 'a')
  assert.equal(await readEntry(path, 60_000), null)

  await writeEntry(path, { at: new Date().toISOString(), record: { package: 'a' }, children: [] })
  assert.ok(await readEntry(path, 60_000))

  const broken = entryPath(dir, 'pypi', 'broken')
  await writeFile(broken, '{not json')
  assert.equal(await readEntry(broken, 60_000), null)

  const stale = entryPath(dir, 'pypi', 'stale')
  await writeEntry(stale, { at: new Date(Date.now() - 120_000).toISOString(), record: {}, children: [] })
  assert.equal(await readEntry(stale, 60_000), null)
  assert.ok(await readEntry(stale, 300_000))
})

function countingAdapter(): { adapter: CrawlAdapter; calls: () => number } {
  let calls = 0
  return {
    calls: () => calls,
    adapter: {
      name: 'fake',
      primary: true,
      key: (node) => node.label.toLowerCase(),
      async expand(node) {
        calls++
        return {
          record: { package: node.label, license: 'MIT' },
          children: node.label === 'root' ? [{ label: 'child' }] : [],
          extractedBy: 'adapter' as const,
        }
      },
    },
  }
}

test('第二次 walk 命中缓存，不再调用适配器', async () => {
  const dir = await tempDir()
  const ctx = new Context()
  await ctx.plugin(crawl, { cacheDir: dir, cacheTtlMs: 60_000 })
  const { adapter, calls } = countingAdapter()
  ctx.crawl.use(adapter)

  const first = await ctx.crawl.walk({ seed: [{ label: 'root' }], maxDepth: 1, minIntervalMs: 0 })
  assert.equal(calls(), 2) // root + child
  assert.equal(first.cached, 0)
  assert.equal(first.records.length, 2)

  const second = await ctx.crawl.walk({ seed: [{ label: 'root' }], maxDepth: 1, minIntervalMs: 0 })
  assert.equal(calls(), 2, '命中缓存后不应再调用适配器')
  assert.equal(second.cached, 2)
  assert.deepEqual(
    second.records.map((record) => record.package),
    ['root', 'child'],
  )
  // 缓存命中的记录应与首次完全一致（可复现）
  assert.deepEqual(second.records, first.records)
})

test('缓存过期后重新请求', async () => {
  const dir = await tempDir()
  const ctx = new Context()
  await ctx.plugin(crawl, { cacheDir: dir, cacheTtlMs: 1 })
  const { adapter, calls } = countingAdapter()
  ctx.crawl.use(adapter)

  await ctx.crawl.walk({ seed: [{ label: 'root' }], maxDepth: 0, minIntervalMs: 0 })
  assert.equal(calls(), 1)
  // TTL=1ms：等一下确保 age > ttl（同毫秒内 age=0 会被当成命中）
  await new Promise((resolve) => setTimeout(resolve, 10))
  await ctx.crawl.walk({ seed: [{ label: 'root' }], maxDepth: 0, minIntervalMs: 0 })
  assert.equal(calls(), 2, '超过 TTL 后应重新请求')
})
