/**
 * 工具结果的呈现：按工具语义把参数与结果压成一行可读摘要，并把搜索结果
 * 结构化成「元信息 + 每条一行」。
 *
 * 视觉语法参考 agent-harness 的 TUI：调用行只留工具名与关键参数，结果行给
 * 条数与耗时，展开后先是「查询 …」元信息，再是编号条目（不带 URL 正文，只留域名）。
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
  let path = ''
  try {
    path = new URL(raw).pathname
  } catch {
    path = ''
  }
  const tail = path.split('/').filter(Boolean).at(-1) ?? ''
  const short = tail ? `${host}/…/${tail}` : host
  return truncate(short, limit)
}

/**
 * 调用行的参数摘要：按工具名取最有辨识度的一两个字段，去掉 JSON 外壳。
 *
 * 解析失败时退回原始 JSON 截断——渲染层不能因为参数格式异常就报错。
 */
export function summarizeToolArgs(name: string, argsJson: string, limit = 44): string {
  let args: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(argsJson)
    if (parsed && typeof parsed === 'object') args = parsed as Record<string, unknown>
  } catch {
    return truncate(argsJson, limit)
  }

  switch (name) {
    case 'web_search':
      return `"${truncate(String(args.query ?? ''), limit)}"`
    case 'web_fetch':
      return shortenUrl(String(args.url ?? ''), limit)
    case 'read':
    case 'write':
    case 'edit':
      return String(args.path ?? args.file ?? '')
    case 'task':
      return truncate(String(args.description ?? args.prompt ?? ''), limit)
    case 'crawl_seed': {
      const seed = Array.isArray(args.seed) ? args.seed.map(String) : []
      const head = seed.slice(0, 3).join(', ')
      return seed.length > 3 ? `${head} +${seed.length - 3}` : head
    }
    default:
      return truncate(argsJson, limit)
  }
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
