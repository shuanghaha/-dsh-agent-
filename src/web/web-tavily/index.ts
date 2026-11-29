/**
 * Tavily search provider. This is the first concrete search backend; the web
 * service selects it without exposing Tavily to tools or the model.
 *
 * @module dsh-mini/web-tavily
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import { WebError, type SearchRequest, type SearchResult, type WebProvider } from '../web/index.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-search-tavily'

/** Services required before this plugin activates. */
export const inject = ['web']

export interface Config {
  /** Environment variable that holds the Tavily API key. */
  apiKeyEnv?: string
  /** Tavily search endpoint. */
  endpoint?: string
  /** Maximum sources requested from the provider. */
  maxResults?: number
  /** Request timeout budget. */
  timeoutMs?: number
}

/** Configuration schema used by the Cordis loader. */
export const Config = z.object({
  apiKeyEnv: z.string().default('TAVILY_API_KEY'),
  endpoint: z.string().default('https://api.tavily.com/search'),
  maxResults: z.number().default(8),
  timeoutMs: z.number().default(30_000),
})

export type ResolvedConfig = Required<Config>

interface TavilyResult {
  title?: unknown
  url?: unknown
  content?: unknown
}

interface TavilyResponse {
  results?: TavilyResult[]
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createProvider(config: ResolvedConfig): WebProvider {
  return {
    name: 'tavily',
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
            authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            query: request.query,
            max_results: maxResults,
            search_depth: 'basic',
          }),
          signal: AbortSignal.any(signals),
        })
        if (!response.ok) {
          const detail = await response.text().catch(() => '')
          throw new WebError('http', `Tavily returned ${response.status}: ${detail.slice(0, 300)}`)
        }
        const data = (await response.json()) as TavilyResponse
        if (!Array.isArray(data.results)) {
          throw new WebError('network', 'Tavily response did not contain a results array')
        }
        return data.results.slice(0, maxResults).map((result) => ({
          title: String(result.title ?? ''),
          url: String(result.url ?? ''),
          content: String(result.content ?? ''),
        }))
      } catch (error) {
        if (error instanceof WebError) throw error
        const name = (error as Error)?.name
        if (name === 'AbortError' || name === 'TimeoutError') {
          throw new WebError('timeout', `Tavily search timed out after ${config.timeoutMs}ms`, { cause: error })
        }
        throw new WebError('network', `Tavily search failed: ${errorMessage(error)}`, { cause: error })
      }
    },
  }
}

/**
 * Register this plugin's contributions.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved: ResolvedConfig = {
    apiKeyEnv: config.apiKeyEnv ?? 'TAVILY_API_KEY',
    endpoint: config.endpoint ?? 'https://api.tavily.com/search',
    maxResults: config.maxResults ?? 8,
    timeoutMs: config.timeoutMs ?? 30_000,
  }
  ctx.effect(() => ctx.web.use(createProvider(resolved)))
}
