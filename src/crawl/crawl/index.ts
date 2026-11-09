/**
 * 定向遍历服务：待处理队列、去重、深度与数量上限、同域限速、失败不中断、落盘缓存。
 *
 * 适配器负责「一个节点怎么解析」，本模块负责「按什么顺序、走多深、走多少个、能不能复用上次结果」。
 *
 * @module dsh-mini/crawl
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import type { CrawlAdapter, CrawlNode, CrawlOptions, CrawlOutcome, CrawlResult } from './types.ts'
import { mergeRecords } from './merge.ts'
import { entryPath, readEntry, writeEntry } from './cache.ts'

export * from './types.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'crawl'

/** Services required before this plugin activates. */
export const inject: string[] = []

export interface Config {
  /** 缓存目录，相对工作区。 */
  cacheDir?: string
  /** 缓存有效期（毫秒），默认 24 小时。 */
  cacheTtlMs?: number
}

export const Config = z.object({
  cacheDir: z.string().default('.local/crawl-cache'),
  cacheTtlMs: z.number().default(86_400_000),
})

interface CacheOptions {
  dir: string
  ttlMs: number
}

interface Task {
  node: CrawlNode
  depth: number
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 注册遍历服务。
 */
export function apply(ctx: Context, config: Config): void {
  const adapters = new Map<string, CrawlAdapter>()
  const cache: CacheOptions = {
    dir: config.cacheDir ?? '.local/crawl-cache',
    ttlMs: config.cacheTtlMs ?? 86_400_000,
  }

  ctx.provide('crawl', {
    use(adapter) {
      if (adapters.has(adapter.name)) {
        throw new Error(`crawl adapter "${adapter.name}" is already registered`)
      }
      adapters.set(adapter.name, adapter)
      return () => {
        if (adapters.get(adapter.name) === adapter) adapters.delete(adapter.name)
      }
    },
    adapters() {
      return [...adapters.keys()]
    },
    async walk(options) {
      const names = options.adapters ?? [...adapters.keys()]
      const selected = names
        .map((adapterName) => adapters.get(adapterName))
        .filter((adapter): adapter is CrawlAdapter => adapter !== undefined)
      if (!selected.length) {
        throw new Error('no crawl adapter registered; load dsh-mini/crawl-deps-pypi')
      }
      const primary = selected.find((adapter) => adapter.primary) ?? selected[0]!
      const verifiers = selected.filter((adapter) => adapter !== primary)
      return walkWith(primary, verifiers, options, cache)
    },
  })
}

/**
 * 遍历主循环。
 *
 * shortcut: 串行展开（同域限速要求 1 req/s），未命中缓存时约 2–15s/节点；并发池留到 M2 之后。
 */
async function walkWith(
  primary: CrawlAdapter,
  verifiers: readonly CrawlAdapter[],
  options: CrawlOptions,
  cache: CacheOptions,
): Promise<CrawlResult> {
  const maxDepth = options.maxDepth ?? 2
  const maxNodes = options.maxNodes ?? 100
  const minIntervalMs = options.minIntervalMs ?? 1000
  const signal = options.signal

  const queue: Task[] = options.seed.map((node) => ({ node, depth: 0 }))
  const visited = new Set<string>()
  const records: Array<Record<string, unknown>> = []
  let truncated = false
  let failed = 0
  let cached = 0

  while (queue.length) {
    if (visited.size >= maxNodes) {
      truncated = true
      break
    }
    const task = queue.shift()!
    const key = primary.key(task.node)
    if (visited.has(key)) continue
    visited.add(key)

    if (records.length && minIntervalMs) await sleep(minIntervalMs)
    if (signal?.aborted) break

    try {
      const expansion = await expandPrimary(primary, task.node, key, signal, cache)
      if (expansion.fromCache) cached++
      const contributions = await verify(verifiers, task.node, signal, expansion.value.record)
      const merged = mergeRecords(
        {
          ...expansion.value.record,
          key,
          extractedBy: expansion.value.extractedBy ?? 'adapter',
          verifiedBy: [primary.name],
        },
        contributions,
      )
      records.push(merged)

      if (task.depth < maxDepth) {
        for (const child of expansion.value.children) {
          queue.push({ node: child, depth: task.depth + 1 })
        }
      }
    } catch (error) {
      failed++
      const contributions = await verify(verifiers, task.node, signal, { package: key })
      records.push(
        mergeRecords(
          {
            key,
            package: key,
            error: errorMessage(error),
            fetchedAt: new Date().toISOString(),
            extractedBy: 'adapter',
            verifiedBy: [primary.name],
          },
          contributions,
        ),
      )
    }
  }

  return { records, truncated, visited: visited.size, failed, cached }
}

interface Expansion {
  value: CrawlOutcome
  fromCache: boolean
}

/** 主源：先查缓存，未命中才请求并回写；回写失败不影响遍历。 */
async function expandPrimary(
  primary: CrawlAdapter,
  node: CrawlNode,
  key: string,
  signal: AbortSignal | undefined,
  cache: CacheOptions,
): Promise<Expansion> {
  const path = entryPath(cache.dir, primary.name, key)
  const hit = await readEntry(path, cache.ttlMs)
  if (hit) {
    return {
      value: { record: hit.record, children: asNodes(hit.children), extractedBy: 'adapter' },
      fromCache: true,
    }
  }

  const value = await primary.expand(node, signal ? { signal } : {})
  try {
    await writeEntry(path, {
      at: new Date().toISOString(),
      record: value.record,
      children: value.children,
    })
  } catch {
    // 缓存写失败只影响下次命中，不影响本次结果
  }
  return { value, fromCache: false }
}

function asNodes(value: unknown): CrawlNode[] {
  if (!Array.isArray(value)) return []
  return value
    .filter(
      (item): item is CrawlNode =>
        !!item && typeof item === 'object' && typeof (item as CrawlNode).label === 'string',
    )
    .map((item) => ({ label: item.label }))
}

/** 核验方只补字段：单个核验失败不影响主记录。 */
async function verify(
  verifiers: readonly CrawlAdapter[],
  node: CrawlNode,
  signal: AbortSignal | undefined,
  context?: Record<string, unknown>,
): Promise<Array<{ source: string; record: Record<string, unknown> }>> {
  const contributions: Array<{ source: string; record: Record<string, unknown> }> = []
  for (const verifier of verifiers) {
    try {
      const outcome = await verifier.expand(node, {
        ...(signal ? { signal } : {}),
        ...(context ? { context } : {}),
      })
      contributions.push({ source: verifier.name, record: outcome.record })
    } catch (error) {
      contributions.push({ source: verifier.name, record: { error: errorMessage(error) } })
    }
  }
  return contributions
}
