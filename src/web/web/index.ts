/**
 * Web seam facade: stable model-facing contract (`ctx.web`) over the search
 * backend engine in `../web-search-backend`. When the engine plugin is loaded
 * its service is reused; otherwise a standalone engine is created from this
 * plugin's config, so single-plugin usage stays identical to before.
 *
 * @module dsh-mini/web
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import { createEngine, type SearchBackend } from '../web-search-backend/index.ts'

export { WebError } from '../web-search-backend/index.ts'
export * from './types.ts'
import type {
  FetchRequest,
  FetchResult,
  SearchRequest,
  SearchResult,
  WebProvider,
  WebProviderStats,
} from './types.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web'

/** Services required before this plugin activates. */
export const inject = ['searchBackend']

export interface Config {
  /** Reorder search candidates by recent health instead of registration order. */
  adaptive?: boolean
  /** Number of recent attempts kept per provider. */
  windowSize?: number
  /** Attempts required before a provider's score can reorder it. */
  minSamples?: number
  /** Every Nth search uses the static order to probe degraded providers. */
  probeEvery?: number
}

/** Configuration schema used by the Cordis loader. */
export const Config = z.object({
  adaptive: z.boolean().default(false),
  windowSize: z.number().default(20),
  minSamples: z.number().default(5),
  probeEvery: z.number().default(10),
})

export type ResolvedConfig = Required<Config>

/**
 * Register the web service. Delegates to `ctx.searchBackend` when the engine
 * plugin is mounted; standalone engines are created from `config` otherwise.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const backend: SearchBackend =
    (ctx as Context & { searchBackend?: SearchBackend }).searchBackend ?? createEngine(config)

  ctx.provide('web', {
    use: (provider: WebProvider) => backend.use(provider),
    search: (request: SearchRequest): Promise<SearchResult[]> => backend.search(request),
    fetch: (request: FetchRequest): Promise<FetchResult> => backend.fetch(request),
    ready: () => backend.ready(),
    stats: (): WebProviderStats[] => backend.stats(),
  })
}
