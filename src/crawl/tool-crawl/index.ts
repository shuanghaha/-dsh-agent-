/**
 * 爬虫工具：把 ctx.crawl 的遍历能力暴露给模型，并把结果落到工作区。
 *
 * 工具只做「参数 → 调用 → 摘要 + 落盘」，遍历逻辑在 `crawl`，解析在适配器。
 *
 * @module dsh-mini/tool-crawl
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import type { ToolDefinition } from '../../core/tools/index.ts'
import type { CrawlResult } from '../crawl/index.ts'

export const name = 'tool-crawl'

export const inject = ['tools', 'crawl', 'fs', 'systemPrompt']

export interface Config {
  seed?: boolean
  /** 摘要里最多列出的冲突节点数。 */
  maxConflicts?: number
}

export const Config = z.object({
  seed: z.boolean().default(true),
  maxConflicts: z.number().default(5),
})

interface WalkInput {
  seed: string[]
  depth?: number
  maxNodes?: number
  source?: 'pypi' | 'npm'
}

/** 把遍历结果压成模型看得懂的摘要（完整数据落盘）。 */
export function summarize(result: CrawlResult, maxConflicts = 5): string {
  const modeled = result.records.filter((record) => record.extractedBy === 'model').length
  const lines = [
    `nodes: ${result.records.length}（adapter ${result.records.length - modeled}，model ${modeled}；visited ${result.visited}，failed ${result.failed}，truncated ${result.truncated}）`,
    modeled ? '⚠ model 提取的结果不可复现，不应计入主数据集' : '',
  ].filter(Boolean)
  const verified = result.records.filter((record) => {
    const by = record.verifiedBy
    return Array.isArray(by) && by.length >= 2
  })
  lines.push(`verifiedBy>=2: ${verified.length}`)
  const conflicted = result.records.filter((record) => {
    const conflicts = record.conflicts
    return Array.isArray(conflicts) && conflicts.length > 0
  })
  lines.push(`conflicts: ${conflicted.length}`)
  for (const record of conflicted.slice(0, maxConflicts)) {
    lines.push(`- ${String(record.package)}: ${(record.conflicts as string[]).join(', ')}`)
  }
  const failed = result.records.filter((record) => record.error !== undefined)
  for (const record of failed.slice(0, maxConflicts)) {
    lines.push(`! ${String(record.package ?? record.key)}: ${String(record.error).slice(0, 80)}`)
  }
  return lines.join('\n')
}

/** 结果转 JSONL（一行一个节点）。 */
export function toJsonl(records: ReadonlyArray<Record<string, unknown>>): string {
  return records.map((record) => JSON.stringify(record)).join('\n') + '\n'
}

export function createTool(ctx: Context, maxConflicts: number): ToolDefinition {
  return {
    name: 'crawl_seed',
    description:
      'Crawl a package dependency tree from a public registry (pypi or npm, with GitHub as verifier) and write nodes.jsonl. Use when the user asks for a dependency tree or package metadata.',
    parameters: {
      type: 'object',
      properties: {
        seed: {
          type: 'array',
          items: { type: 'string' },
          description: 'Package names to start from, e.g. ["requests"]',
        },
        depth: { type: 'number', minimum: 0, maximum: 5, description: 'Traversal depth, default 2' },
        maxNodes: { type: 'number', minimum: 1, maximum: 500, description: 'Node cap, default 100' },
        source: {
          type: 'string',
          enum: ['pypi', 'npm'],
          description: 'Registry to crawl, default pypi',
        },
      },
      required: ['seed'],
      additionalProperties: false,
    },
    async execute(args) {
      const input = args as unknown as WalkInput
      const seed = (Array.isArray(input.seed) ? input.seed : []).map((label) => ({ label }))
      if (!seed.length) return { content: 'crawl_seed requires a non-empty seed array', isError: true }

      const source = input.source === 'npm' ? 'npm' : 'pypi'
      const result = await ctx.crawl.walk({
        seed,
        maxDepth: typeof input.depth === 'number' ? input.depth : 2,
        maxNodes: typeof input.maxNodes === 'number' ? input.maxNodes : 100,
        adapters: [source, 'github'],
      })

      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const path = `.local/crawl/${stamp}.jsonl`
      await ctx.fs.write(path, toJsonl(result.records))
      return { content: `${summarize(result, maxConflicts)}\nwritten: ${path}` }
    },
  }
}

export function apply(ctx: Context, config: Config): void {
  if (config.seed === false) return
  const tool = createTool(ctx, config.maxConflicts ?? 5)
  ctx.effect(() => ctx.tools.register(tool))
  ctx.effect(() => ctx.systemPrompt.section('crawl_seed 抓取依赖树；完整结果写入 .local/crawl/*.jsonl。'))
}
