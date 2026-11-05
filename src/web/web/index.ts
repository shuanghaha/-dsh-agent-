/**
 * Web service: registers `ctx.web` and dispatches to the first provider that
 * implements each capability.
 *
 * @module dsh-mini/web
 */

import type { Context } from 'cordis'
import type { WebErrorCode, WebProvider } from './types.ts'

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
      const provider = providers.find((candidate) => typeof candidate.search === 'function')
      if (!provider?.search) throw new WebError('unavailable', 'no web search provider is registered')
      return provider.search(request)
    },
    async fetch(request) {
      const provider = providers.find((candidate) => typeof candidate.fetch === 'function')
      if (!provider?.fetch) throw new WebError('unavailable', 'no web fetch provider is registered')
      return provider.fetch(request)
    },
    ready() {
      return {
        search: providers.some((provider) => typeof provider.search === 'function'),
        fetch: providers.some((provider) => typeof provider.fetch === 'function'),
      }
    },
  })
}
