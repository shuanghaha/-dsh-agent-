/**
 * Tavily search provider. This is the first concrete search backend; the web
 * service selects it without exposing Tavily to tools or the model.
 *
 * Planned modules: `provider.ts`, `wire.ts`.
 * @module dsh-mini/web-tavily
 */

import type { Context } from 'cordis'
import z from 'schemastery'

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

/**
 * Register this plugin's contributions.
 * TODO(phase 4): implement the behavior described in the module documentation.
 */
export function apply(_ctx: Context, _config: Config): void {
  // Intentionally empty in the skeleton.
}
