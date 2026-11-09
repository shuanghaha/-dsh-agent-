/**
 * 模型兜底适配器：没有专用适配器时，用模型从页面正文里提取结构化字段。
 *
 * 与专用适配器的区别：
 * - 结果必须标记 `extractedBy: "model"`，统计时与适配器结果分开计数；
 * - 同一页面两次提取可能不同，因此**不能当作可复现数据源**；
 * - 只在 `adapters` 里显式指定时使用，不参与默认遍历。
 *
 * @module dsh-mini/crawl-extract-model
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import type { CrawlAdapter, CrawlNode, CrawlOutcome } from '../crawl/index.ts'

export const name = 'crawl-extract-model'

export const inject = ['crawl', 'llm', 'web']

export interface Config {
  /** 喂给模型的正文上限（字符）。 */
  maxChars?: number
  /** 抓取超时。 */
  timeoutMs?: number
}

export const Config = z.object({
  maxChars: z.number().default(4000),
  timeoutMs: z.number().default(30_000),
})

export interface ResolvedConfig {
  maxChars: number
  timeoutMs: number
}

const SYSTEM_PROMPT =
  'You extract structured package metadata from a web page. Reply with JSON only, no prose, no markdown fences.'

/** 从模型输出里取出 JSON（容忍 ```json 代码块与前后废话）。 */
export function parseModelJson(text: string): Record<string, unknown> {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)
  const candidate = (fenced?.[1] ?? text).trim()
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('model reply contained no JSON object')
  const parsed = JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>
  if (!parsed || typeof parsed !== 'object') throw new Error('model reply is not a JSON object')
  return parsed
}

/** 规范化模型输出：只保留契约字段，缺失记为 null / 空数组。 */
export function normalizeExtraction(
  raw: Record<string, unknown>,
  fallbackName: string,
): Record<string, unknown> {
  const asString = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() ? value.trim() : null
  const deps = Array.isArray(raw.deps)
    ? raw.deps
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim().toLowerCase().replace(/[-_.]+/g, '-'))
    : []
  return {
    package: asString(raw.package) ?? fallbackName,
    version: asString(raw.version),
    license: asString(raw.license),
    maintainers: typeof raw.maintainers === 'number' ? raw.maintainers : null,
    lastRelease: asString(raw.lastRelease),
    deps: [...new Set(deps)],
    repoUrl: asString(raw.repoUrl),
  }
}

export function createAdapter(ctx: Context, config: ResolvedConfig): CrawlAdapter {
  return {
    name: 'model',
    primary: true,
    key: (node: CrawlNode) => node.label.trim().toLowerCase(),
    async expand(node: CrawlNode, options): Promise<CrawlOutcome> {
      const url = /^https?:\/\//.test(node.label)
        ? node.label
        : `https://pypi.org/project/${encodeURIComponent(node.label)}/`
      const page = await ctx.web.fetch({
        url,
        ...(options.signal ? { signal: options.signal } : {}),
      })
      const body = page.content.slice(0, config.maxChars)

      let reply = ''
      for await (const event of ctx.llm.stream({
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content:
              `Extract package metadata from this page. Fields: package, version, license, ` +
              `maintainers (number), lastRelease (ISO date), deps (array of package names), repoUrl. ` +
              `Use null when unknown. Page URL: ${url}\n\n${body}`,
          },
        ],
        ...(options.signal ? { signal: options.signal } : {}),
      })) {
        if (event.type === 'text-delta') reply += event.text
      }

      const extracted = normalizeExtraction(parseModelJson(reply), node.label)
      const children = (extracted.deps as string[]).map((label) => ({ label }))
      return {
        record: { ...extracted, sourceUrl: url, fetchedAt: new Date().toISOString() },
        children,
        extractedBy: 'model',
      }
    },
  }
}

export function apply(ctx: Context, config: Config): void {
  const resolved: ResolvedConfig = {
    maxChars: config.maxChars ?? 4000,
    timeoutMs: config.timeoutMs ?? 30_000,
  }
  const adapter = createAdapter(ctx, resolved)
  ctx.effect(() => ctx.crawl.use(adapter))
}
