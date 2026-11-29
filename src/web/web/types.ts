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
  /** 稳定标识，用于统计与诊断；省略时由服务按注册序号兜底。 */
  name?: string
  search?(request: SearchRequest): Promise<SearchResult[]>
  fetch?(request: FetchRequest): Promise<FetchResult>
}

/** 单个 provider 的窗口统计；只读快照，不进入模型上下文。 */
export interface WebProviderStats {
  name: string
  attempts: number
  nonEmpty: number
  empty: number
  errors: number
  disabled: boolean
  averageLatencyMs: number
  score: number
}

export interface WebService {
  /** Install a provider; the returned disposer removes it. */
  use(provider: WebProvider): () => void
  search(request: SearchRequest): Promise<SearchResult[]>
  fetch(request: FetchRequest): Promise<FetchResult>
  /** Which capabilities currently have a provider. */
  ready(): { search: boolean; fetch: boolean }
  /** 当前注册顺序与窗口统计。 */
  stats(): WebProviderStats[]
}
