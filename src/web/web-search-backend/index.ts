/**
 * Search backend engine: provider registry, adaptive ordering and failover
 * dispatch for web search/fetch. Exposed as the `ctx.searchBackend` service;
 * the `ctx.web` facade in `../web` delegates here when this plugin is loaded
 * and otherwise creates a standalone engine from its own config.
 *
 * @module dsh-mini/web-search-backend
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import type {
  FetchRequest,
  FetchResult,
  SearchRequest,
  SearchResult,
  WebErrorCode,
  WebProvider,
  WebProviderStats,
} from '../web/types.ts'
import { classifyError, createSelector, type ProviderSlot } from './selector.ts'

/** Structured web failure carrying a stable code. */
export class WebError extends Error {
  code: WebErrorCode
  constructor(code: WebErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'WebError'
    this.code = code
  }
}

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

/** The engine behind `ctx.web`: registry, dispatch and window statistics. */
export interface SearchBackend {
  /** Install a provider; the returned disposer removes it. */
  use(provider: WebProvider): () => void
  search(request: SearchRequest): Promise<SearchResult[]>
  fetch(request: FetchRequest): Promise<FetchResult>
  /** Which capabilities currently have a provider. */
  ready(): { search: boolean; fetch: boolean }
  /** 当前注册顺序与窗口统计。 */
  stats(): WebProviderStats[]
}

declare module 'cordis' {
  interface Context {
    searchBackend: SearchBackend
  }
}

/**
 * Build a standalone engine. Pure factory — no cordis types involved, so the
 * `ctx.web` facade and tests can create one without registering this plugin.
 */
export function createEngine(config: Config = {}): SearchBackend {
  const resolved: ResolvedConfig = {
    adaptive: config.adaptive ?? false,
    windowSize: config.windowSize ?? 20,
    minSamples: config.minSamples ?? 5,
    probeEvery: config.probeEvery ?? 10,
  }
  const selector = createSelector(resolved)
  const providers: ProviderSlot[] = []
  let nextId = 1

  return {
    use(provider: WebProvider) {
      if (!provider.search && !provider.fetch) {
        throw new Error('a web provider must implement search() or fetch()')
      }
      const slot: ProviderSlot = {
        id: nextId,
        name: provider.name ?? `provider-${nextId}`,
        provider,
      }
      nextId++
      providers.push(slot)
      return () => {
        const index = providers.indexOf(slot)
        if (index >= 0) providers.splice(index, 1)
        selector.forget(slot.id)
      }
    },

    async search(request) {
      const candidates = selector.order(providers).flatMap((slot) => {
        const search = slot.provider.search
        return search ? [{ slot, search }] : []
      })
      if (!candidates.length) throw new WebError('unavailable', 'no web search provider is registered')
      let lastError: unknown
      let lastEmpty: SearchResult[] | undefined
      for (const { slot, search } of candidates) {
        if (request.signal?.aborted) break
        const started = Date.now()
        try {
          const results = await search(request)
          selector.record(slot.id, {
            kind: results.length ? 'hit' : 'empty',
            latencyMs: Date.now() - started,
          })
          // 零结果也算「这个 provider 没答上来」：继续问下一个，全部落空才如实返回空
          if (results.length) return results
          lastEmpty ??= results
        } catch (error) {
          lastError = error // 主通道失败自动切下一个 provider（failover）
          const kind = classifyError(error instanceof WebError ? error.code : undefined)
          if (kind) selector.record(slot.id, { kind, latencyMs: Date.now() - started })
        }
      }
      if (lastEmpty) return lastEmpty
      if (lastError) throw lastError
      throw new WebError('timeout', 'web search aborted before any provider was attempted')
    },

    async fetch(request) {
      const candidates = providers.flatMap((slot) => {
        const fetch = slot.provider.fetch
        return fetch ? [fetch] : []
      })
      if (!candidates.length) throw new WebError('unavailable', 'no web fetch provider is registered')
      let lastError: unknown
      for (const fetch of candidates) {
        try {
          return await fetch(request)
        } catch (error) {
          lastError = error
        }
      }
      throw lastError ?? new WebError('unavailable', 'all web fetch providers failed')
    },

    ready() {
      return {
        search: providers.some((slot) => typeof slot.provider.search === 'function'),
        fetch: providers.some((slot) => typeof slot.provider.fetch === 'function'),
      }
    },

    stats() {
      return selector.stats(providers)
    },
  }
}

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-search-backend'

/** Services required before this plugin activates. */
export const inject: string[] = []

/**
 * Register the search backend engine as `ctx.searchBackend`.
 */
export function apply(ctx: Context, config: Config = {}): void {
  ctx.provide('searchBackend', createEngine(config))
}
