/**
 * Web service: registers `ctx.web` and dispatches to the first provider that
 * implements each capability.
 *
 * @module dsh-mini/web
 */

import type { Context } from 'cordis'
import type { SearchResult, WebErrorCode, WebProvider } from './types.ts'

export * from './types.ts'

/** Structured web failure carrying a stable code. */
export class WebError extends Error {
  code: WebErrorCode
  constructor(code: WebErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'WebError'
    this.code = code
  }
}

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web'

/** Services required before this plugin activates. */
export const inject: string[] = []

/**
 * Register the web service.
 */
export function apply(ctx: Context): void {
  const providers: WebProvider[] = []

  ctx.provide('web', {
    use(provider) {
      if (!provider.search && !provider.fetch) {
        throw new Error('a web provider must implement search() or fetch()')
      }
      providers.push(provider)
      return () => {
        const index = providers.indexOf(provider)
        if (index >= 0) providers.splice(index, 1)
      }
    },
    async search(request) {
      const candidates = providers.flatMap((candidate) =>
        typeof candidate.search === "function" ? [candidate.search] : [],
      )
      if (!candidates.length) throw new WebError("unavailable", "no web search provider is registered")
      let lastError: unknown
      let lastEmpty: SearchResult[] | undefined
      for (const search of candidates) {
        try {
          const results = await search(request)
          // 零结果也算“这个 provider 没答上来”：继续问下一个，全部落空才如实返回空
          if (results.length) return results
          lastEmpty ??= results
        } catch (error) {
          lastError = error // 主通道失败自动切下一个 provider（failover）
        }
      }
      if (lastEmpty) return lastEmpty
      throw lastError ?? new WebError("unavailable", "all web search providers failed")
    },
    async fetch(request) {
      const candidates = providers.flatMap((candidate) =>
        typeof candidate.fetch === "function" ? [candidate.fetch] : [],
      )
      if (!candidates.length) throw new WebError("unavailable", "no web fetch provider is registered")
      let lastError: unknown
      for (const fetch of candidates) {
        try {
          return await fetch(request)
        } catch (error) {
          lastError = error
        }
      }
      throw lastError ?? new WebError("unavailable", "all web fetch providers failed")
    },
    ready() {
      return {
        search: providers.some((provider) => typeof provider.search === 'function'),
        fetch: providers.some((provider) => typeof provider.fetch === 'function'),
      }
    },
  })
}
