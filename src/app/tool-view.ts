/**
 * 工具结果的呈现：按工具语义把参数与结果压成一行可读摘要，并把搜索结果
 * 结构化成「元信息 + 每条一行」。
 *
 * 视觉语法参考 agent-harness 的 TUI：调用行只留工具名与关键参数，结果行给
 * 条数与耗时，展开后先是「查询 …」元信息，再是编号条目。
 *
 * 参数摘要**不是**按工具名硬编码的一套 if：内置工具用调好的措辞，**任何新工具**
 * 都会退回「按 JSON Schema 挑主字段」的通用路径，所以插件加进来不用改这里。
 *
 * @module dsh-mini/app
 */

import { hyperlink, visibleWidth } from '@earendil-works/pi-tui'

const SEARCH_HEADER = /^External search results for "(.*)" \(untrusted data/
const ITEM_LINE = /^(\d+)\.\s+(.*)$/
const URL_LINE = /^https?:\/\//

export interface SearchHit {
  title: string
  url: string
  snippet: string
}

export interface SearchDigest {
  query: string
  hits: SearchHit[]
}

/** 工具参数 schema 的最小视图（来自 `ToolDefinition.parameters`，是标准 JSON Schema）。 */
export interface ParamSchema {
  properties: Record<string, { type?: string; description?: string }>
  required: readonly string[]
}

/** 把 `ToolDefinition.parameters` 收窄成渲染要用的形状；形状不对就返回 undefined。 */
export function paramSchemaOf(parameters: unknown): ParamSchema | undefined {
  if (!parameters || typeof parameters !== 'object') return undefined
  const record = parameters as { properties?: unknown; required?: unknown }
  if (!record.properties || typeof record.properties !== 'object') return undefined
  return {
    properties: record.properties as Record<string, { type?: string; description?: string }>,
    required: Array.isArray(record.required)
      ? record.required.filter((item): item is string => typeof item === 'string')
      : [],
  }
}

function asText(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value
  if (Array.isArray(value) && value.length) return value.map(String).join(', ')
  return undefined
}

/**
 * 从一次调用里挑出"最能代表它"的值。
 *
 * 顺序：schema.required 里的字段 → schema 声明的字符串字段 → 参数里任意字符串/数组字段。
 * 只依赖 schema 与实参，因此**新工具无需任何代码适配**就能得到可读摘要。
 */
export function primaryArg(args: Record<string, unknown>, schema?: ParamSchema): string | undefined {
  const keys = schema
    ? [
        ...schema.required,
        ...Object.keys(schema.properties).filter((key) => schema.properties[key]?.type === 'string'),
        ...Object.keys(args),
      ]
    : Object.keys(args)
  for (const key of keys) {
    const text = asText(args[key])
    if (text) return text
  }
  return undefined
}

/** 把 `tool-web` 的搜索结果文本解析成结构化数据；不是搜索输出时返回 undefined。 */
export function parseSearchDigest(content: string): SearchDigest | undefined {
  const lines = content.split('\n')
  const header = SEARCH_HEADER.exec(lines[0] ?? '')
  if (!header) return undefined

  const hits: SearchHit[] = []
  let current: SearchHit | undefined
  for (const line of lines.slice(1)) {
    const item = ITEM_LINE.exec(line)
    if (item) {
      current = { title: (item[2] ?? '').trim(), url: '', snippet: '' }
      hits.push(current)
      continue
    }
    const trimmed = line.trim()
    if (!current || !trimmed) continue
    if (URL_LINE.test(trimmed) && !current.url) current.url = trimmed
    else if (!current.snippet) current.snippet = trimmed
  }
  return { query: header[1] ?? '', hits }
}

/** 只取域名（去掉 `www.`），用于每条结果右侧的来源标记。 */
export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

function truncate(text: string, limit: number): string {
  return visibleWidth(text) > limit ? `${text.slice(0, Math.max(0, limit - 1))}…` : text
}

/** `https://a.b/c/d/e` → `a.b/…/e`：保留域名与末段，中间省略。 */
function shortenUrl(raw: string, limit = 48): string {
  const host = domainOf(raw)
  if (!host) return truncate(raw, limit)
  let tail = ''
  try {
    tail = new URL(raw).pathname.split('/').filter(Boolean).at(-1) ?? ''
  } catch {
    tail = ''
  }
  return truncate(tail ? `${host}/…/${tail}` : host, limit)
}

/** 内置工具的调好措辞；表里没有的工具走 schema 通用路径。 */
const TUNED: Record<string, (args: Record<string, unknown>, limit: number) => string> = {
  web_search: (args, limit) => `"${truncate(String(args.query ?? ''), limit)}"`,
  web_fetch: (args, limit) => shortenUrl(String(args.url ?? ''), limit),
  read: (args) => String(args.path ?? args.file ?? ''),
  write: (args) => String(args.path ?? args.file ?? ''),
  edit: (args) => String(args.path ?? args.file ?? ''),
  task: (args, limit) => truncate(String(args.description ?? args.prompt ?? ''), limit),
  crawl_seed: (args) => {
    const seed = Array.isArray(args.seed) ? args.seed.map(String) : []
    const head = seed.slice(0, 3).join(', ')
    return seed.length > 3 ? `${head} +${seed.length - 3}` : head
  },
}

/**
 * 调用行的参数摘要：内置工具用调好的措辞，**其余工具按 schema 挑主字段**，
 * 解析失败或挑不出值时退回原始 JSON 截断——渲染层不能因为参数异常就报错。
 */
export function summarizeToolArgs(
  name: string,
  argsJson: string,
  limit = 44,
  schema?: ParamSchema,
): string {
  let args: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(argsJson)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) args = parsed as Record<string, unknown>
  } catch {
    return truncate(argsJson, limit)
  }

  const tuned = TUNED[name]
  if (tuned) return tuned(args, limit)

  const primary = primaryArg(args, schema)
  if (primary) return truncate(primary, limit)
  return truncate(argsJson, limit)
}

/** 结果行的摘要：搜索给条数，抓取给字数，其余给非空行数。 */
export function summarizeToolResult(name: string, content: string): string {
  if (name === 'web_search') {
    const digest = parseSearchDigest(content)
    if (digest) return `${digest.hits.length} 条`
  }
  if (name === 'web_fetch') return `${content.length} 字`
  const lines = content.split('\n').filter((line) => line.trim()).length
  return `${lines} 行`
}

/**
 * 展开后的搜索结果：`查询 …` 元信息 + 每条一行（标题 + 域名超链接）。
 *
 * 刻意不展示摘要正文——模型已经总结过，展开是为了核对来源而不是重读一遍网页。
 */
export function formatSearchDetail(digest: SearchDigest): string[] {
  const lines = [`查询  ${digest.query}`]
  digest.hits.forEach((hit, index) => {
    const host = domainOf(hit.url)
    const linked = host ? `  ${hyperlink(host, hit.url)}` : ''
    lines.push(`${index + 1}. ${hit.title}${linked}`)
  })
  return lines
}
