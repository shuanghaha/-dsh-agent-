/**
 * Web seam types: search and fetch requests over interchangeable providers,
 * with one selection and error policy.
 *
 * Leaf contract: depends on nothing.
 *
 * @module dsh-mini/web
 */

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
