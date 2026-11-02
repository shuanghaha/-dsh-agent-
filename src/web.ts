/**
 * Web capability seam: search and fetch requests over interchangeable
 * providers, with one selection and error policy.
 *
 * @module dsh-mini/web
 */

import type { Context } from 'cordis'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web'

/** Services required before this plugin activates. */
export const inject: string[] = []

declare module 'cordis' {
  interface Context {
    web: WebService
  }
}

export type WebErrorCode =
  | 'unavailable'
  | 'invalid-request'
  | 'network'
  | 'timeout'
  | 'http'
  | 'too-large'
  | 'unsupported'

export class WebError extends Error {
  code: WebErrorCode
  constructor(code: WebErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'WebError'
    this.code = code
  }
}

export interface SearchRequest {
  query: string
  maxResults?: number
  signal?: AbortSignal
}

export interface SearchResult {
  title: string
  url: string
  content: string
}

export interface FetchRequest {
  url: string
  signal?: AbortSignal
}

export interface FetchResult {
  /** Final URL after redirects. */
  url: string
  title?: string
  content: string
  contentType: string
  truncated: boolean
}

/** A concrete web backend. A provider may implement either capability. */
export interface WebProvider {
  search?(request: SearchRequest): Promise<SearchResult[]>
  fetch?(request: FetchRequest): Promise<FetchResult>
}

export interface WebService {
  /** Install a provider; the returned disposer removes it. */
  use(provider: WebProvider): () => void
  search(request: SearchRequest): Promise<SearchResult[]>
  fetch(request: FetchRequest): Promise<FetchResult>
  /** Which capabilities currently have a provider. */
  ready(): { search: boolean; fetch: boolean }
}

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
