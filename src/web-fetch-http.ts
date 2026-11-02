/**
 * Anonymous HTTP(S) fetch provider. Loopback and private-network destinations
 * are rejected unless `allowPrivateHosts` is enabled. Every returned page is
 * untrusted external content; `tool-web` labels it for the model.
 *
 * @module dsh-mini/web-fetch-http
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { WebError, type FetchRequest, type FetchResult, type WebProvider } from './web.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-fetch-http'

/** Services required before this plugin activates. */
export const inject = ['web']

export interface Config {
  /** Request timeout budget. */
  timeoutMs?: number
  /** Maximum response body bytes read before truncation. */
  maxBodyBytes?: number
  /** Maximum characters converted and returned to the tool. */
  maxOutputChars?: number
  /** Allow requests to loopback and private-network hosts. */
  allowPrivateHosts?: boolean
}

/** Configuration schema used by the Cordis loader. */
export const Config = z.object({
  timeoutMs: z.number().default(30_000),
  maxBodyBytes: z.number().default(2_000_000),
  maxOutputChars: z.number().default(200_000),
  allowPrivateHosts: z.boolean().default(false),
})

export type ResolvedConfig = Required<Config>

const MAX_REDIRECTS = 5
const TEXT_TYPES = new Set(['text/html', 'application/xhtml+xml', 'text/plain', 'text/markdown'])

/** Reject loopback, link-local, private, and non-routable addresses. */
export function isPrivateAddress(address: string): boolean {
  const value = address.toLowerCase()
  if (value === '::1' || value === '::') return true
  if (value.startsWith('::ffff:')) return isPrivateAddress(value.slice(7))
  if (value.includes(':')) {
    return (
      value.startsWith('fc') ||
      value.startsWith('fd') ||
      value.startsWith('fe8') ||
      value.startsWith('fe9') ||
      value.startsWith('fea') ||
      value.startsWith('feb') ||
      value.startsWith('ff')
    )
  }
  const parts = value.split('.').map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true
  }
  const [a = -1, b = -1] = parts
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 2 || b === 168)) ||
    (a === 198 && (b === 18 || b === 19 || b === 51)) ||
    (a === 203 && b === 0) ||
    a >= 224
  )
}

/** Parse and screen a URL before any network access. */
export async function assertAllowedUrl(input: string, allowPrivateHosts: boolean): Promise<URL> {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw new WebError('invalid-request', `invalid URL: ${input}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new WebError('invalid-request', `unsupported protocol: ${url.protocol}`)
  }
  if (url.username || url.password) throw new WebError('invalid-request', 'URLs with credentials are not allowed')
  if (allowPrivateHosts) return url

  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    throw new WebError('invalid-request', `blocked host: ${hostname}`)
  }
  const addresses = isIP(hostname)
    ? [{ address: hostname }]
    : await lookup(hostname, { all: true, verbatim: true }).catch((error: Error) => {
        throw new WebError('network', `DNS lookup failed for ${hostname}: ${error.message}`, { cause: error })
      })
  if (!addresses.length) throw new WebError('network', `DNS lookup returned no addresses for ${hostname}`)
  for (const { address } of addresses) {
    if (isPrivateAddress(address)) {
      throw new WebError('invalid-request', `blocked private address ${address} for host ${hostname}`)
    }
  }
  return url
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity.startsWith('#')) {
      const hex = entity[1]?.toLowerCase() === 'x'
      const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : match
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match
  })
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
}

/** Convert HTML into a small, readable markdown subset. */
export function htmlToMarkdown(html: string): { title?: string; text: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  const title = titleMatch?.[1] ? stripTags(titleMatch[1]) : undefined

  let body = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|template)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<head[^>]*>[\s\S]*?<\/head>/gi, ' ')
  body = body
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<h([1-6])[^>]*>/gi, (_match, level: string) => `\n${'#'.repeat(Number(level))} `)
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|section|article|header|footer|aside|tr|li|h[1-6]|blockquote|pre)>/gi, '\n')
    .replace(/<a[^>]*href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (_match, href: string, text: string) => {
      const label = stripTags(text)
      return label ? `[${label}](${href})` : ''
    })
    .replace(/<[^>]+>/g, ' ')
  body = decodeEntities(body)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return title ? { title, text: body } : { text: body }
}

async function readCapped(response: Response, limit: number): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  if (!response.body) return { bytes: new Uint8Array(), truncated: false }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  let truncated = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      const remaining = limit - total
      if (value.byteLength > remaining) {
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining))
          total += remaining
        }
        truncated = true
        await reader.cancel().catch(() => {})
        break
      }
      chunks.push(value)
      total += value.byteLength
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { bytes, truncated }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createProvider(config: ResolvedConfig): WebProvider {
  return {
    async fetch(request: FetchRequest): Promise<FetchResult> {
      let current = request.url
      for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
        const url = await assertAllowedUrl(current, config.allowPrivateHosts)
        const signals = [AbortSignal.timeout(config.timeoutMs)]
        if (request.signal) signals.push(request.signal)

        let response: Response
        try {
          response = await fetch(url, {
            redirect: 'manual',
            signal: AbortSignal.any(signals),
            headers: {
              accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
              'user-agent': 'dsh-mini/0.1',
            },
          })
        } catch (error) {
          if (error instanceof WebError) throw error
          const name = (error as Error)?.name
          if (name === 'AbortError' || name === 'TimeoutError') {
            throw new WebError('timeout', `web fetch timed out after ${config.timeoutMs}ms`, { cause: error })
          }
          throw new WebError('network', `web fetch failed: ${errorMessage(error)}`, { cause: error })
        }

        if ([301, 302, 303, 307, 308].includes(response.status)) {
          const location = response.headers.get('location')
          if (!location) throw new WebError('http', `redirect without a location from ${url.href}`)
          if (redirects === MAX_REDIRECTS) throw new WebError('http', 'too many redirects')
          current = new URL(location, url).href
          continue
        }
        if (!response.ok) throw new WebError('http', `fetch returned ${response.status} for ${url.href}`)

        const contentType = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
        if (!TEXT_TYPES.has(contentType)) {
          throw new WebError('unsupported', `unsupported content type: ${contentType || 'unknown'}`)
        }
        const { bytes, truncated } = await readCapped(response, config.maxBodyBytes)
        const raw = new TextDecoder('utf-8').decode(bytes)

        if (contentType === 'text/html' || contentType === 'application/xhtml+xml') {
          const { title, text } = htmlToMarkdown(raw)
          const content = text.slice(0, config.maxOutputChars)
          return {
            url: url.href,
            ...(title ? { title } : {}),
            content,
            contentType,
            truncated: truncated || text.length > content.length,
          }
        }
        const content = raw.slice(0, config.maxOutputChars)
        return { url: url.href, content, contentType, truncated: truncated || raw.length > content.length }
      }
      throw new WebError('http', 'too many redirects')
    },
  }
}

/**
 * Register this plugin's contributions.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved: ResolvedConfig = {
    timeoutMs: config.timeoutMs ?? 30_000,
    maxBodyBytes: config.maxBodyBytes ?? 2_000_000,
    maxOutputChars: config.maxOutputChars ?? 200_000,
    allowPrivateHosts: config.allowPrivateHosts ?? false,
  }
  ctx.effect(() => ctx.web.use(createProvider(resolved)))
}
