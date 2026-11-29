/**
 * Serper search provider: Google search via the serper.dev API. Search-only;
 * the web service selects it last in the failover chain.
 *
 * @module dsh-mini/web-serper
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import { WebError, type SearchRequest, type SearchResult, type WebProvider } from '../web/index.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-serper'

/** Services required before this plugin activates. */
export const inject = ['web']

export interface Config {
  /** Environment variable that holds the Serper API key. */
  apiKeyEnv?: string
  /** Serper search endpoint. */
  endpoint?: string
  /** Maximum sources requested from the provider. */
  maxResults?: number
  /** Request timeout budget. */
  timeoutMs?: number
}

/** Configuration schema used by the Cordis loader. */
export const Config = z.object({
  apiKeyEnv: z.string().default('SERPER_API_KEY'),
  endpoint: z.string().default('https://google.serper.dev/search'),
  maxResults: z.number().default(8),
  timeoutMs: z.number().default(30_000),
})

export type ResolvedConfig = Required<Config>

interface SerperResult {
  title?: unknown
  link?: unknown
  snippet?: unknown
}

interface SerperResponse {
  organic?: SerperResult[]
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createProvider(config: ResolvedConfig): WebProvider {
  return {
    name: 'serper',
    async search(request: SearchRequest): Promise<SearchResult[]> {
      const apiKey = process.env[config.apiKeyEnv]
      if (!apiKey) {
        throw new WebError('unavailable', `Missing API key: set ${config.apiKeyEnv} in the environment or .env file`)
      }
      const maxResults = Math.max(1, Math.min(request.maxResults ?? config.maxResults, config.maxResults))
      const signals = [AbortSignal.timeout(config.timeoutMs)]
      if (request.signal) signals.push(request.signal)
      try {
        const response = await fetch(config.endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'X-API-KEY': apiKey,
          },
          body: JSON.stringify({
            q: request.query,
            num: maxResults,
          }),
          signal: AbortSignal.any(signals),
        })
        if (!response.ok) {
          const detail = await response.text().catch(() => '')
          throw new WebError('http', `Serper returned ${response.status}: ${detail.slice(0, 300)}`)
        }
        const data = (await response.json()) as SerperResponse
        if (!Array.isArray(data.organic)) {
          throw new WebError('network', 'Serper response did not contain an organic array')
        }
        return data.organic.slice(0, maxResults).map((result) => ({
          title: String(result.title ?? ''),
          url: String(result.link ?? ''),
          content: String(result.snippet ?? ''),
        }))
      } catch (error) {
        if (error instanceof WebError) throw error
        const name = (error as Error)?.name
        if (name === 'AbortError' || name === 'TimeoutError') {
          throw new WebError('timeout', `Serper search timed out after ${config.timeoutMs}ms`, { cause: error })
        }
        throw new WebError('network', `Serper search failed: ${errorMessage(error)}`, { cause: error })
      }
    },
  }
}

/**
 * Register this plugin's contributions.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved: ResolvedConfig = {
    apiKeyEnv: config.apiKeyEnv ?? 'SERPER_API_KEY',
    endpoint: config.endpoint ?? 'https://google.serper.dev/search',
    maxResults: config.maxResults ?? 8,
    timeoutMs: config.timeoutMs ?? 30_000,
  }
  ctx.effect(() => ctx.web.use(createProvider(resolved)))
}
