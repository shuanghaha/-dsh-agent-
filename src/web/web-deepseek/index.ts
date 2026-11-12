/**
 * DeepSeek 搜索/抓取 provider：官方 `/v1/tools/search` 与 `/v1/tools/fetch`。
 *
 * 关键性质：抓取发生在 DeepSeek 的服务器上，不受本机网络出口限制——
 * 本机连不上的站点（Wikipedia、IMDb 等）由它代抓。使用现有 DEEPSEEK_API_KEY。
 *
 * @module dsh-mini/web-deepseek
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import { httpJson } from '../../util/http.ts'
import type {
  FetchRequest,
  FetchResult,
  SearchRequest,
  SearchResult,
  WebProvider,
} from '../web/index.ts'

export const name = 'web-deepseek'

export const inject = ['web']

export interface Config {
  endpoint?: string
  /** 存放 DeepSeek key 的环境变量名。 */
  apiKeyEnv?: string
  maxResults?: number
  timeoutMs?: number
}

export const Config = z.object({
  endpoint: z.string().default('https://api.deepseek.com'),
  apiKeyEnv: z.string().default('DEEPSEEK_API_KEY'),
  maxResults: z.number().default(8),
  timeoutMs: z.number().default(30_000),
})

export interface ResolvedConfig {
  endpoint: string
  apiKeyEnv: string
  maxResults: number
  timeoutMs: number
}

interface DeepseekSearchResult {
  title?: string
  url?: string
  snippet?: string
  summary?: string
  content?: string
}

interface DeepseekFetchResult {
  title?: string
  content?: string
}

function bearerKey(envName: string): string {
  const key = process.env[envName]
  if (!key) {
    throw new Error(`Missing API key: set ${envName} in the environment or .env file`)
  }
  return key
}

export function createProvider(config: ResolvedConfig): WebProvider {
  const headers = () => ({
    authorization: `Bearer ${bearerKey(config.apiKeyEnv)}`,
    'content-type': 'application/json',
  })

  return {
    async search(request: SearchRequest): Promise<SearchResult[]> {
      const data = await httpJson<{ results?: DeepseekSearchResult[] }>(
        `${config.endpoint}/v1/tools/search`,
        {
          method: 'POST',
          headers: headers(),
          body: {
            query: request.query,
            count: request.maxResults ?? config.maxResults,
            need_content: true,
          },
          timeoutMs: config.timeoutMs,
          ...(request.signal ? { signal: request.signal } : {}),
        },
      )
      return (data.results ?? [])
        .filter((item): item is DeepseekSearchResult & { url: string } => typeof item.url === 'string')
        .map((item) => ({
          title: item.title ?? item.url,
          url: item.url,
          content: item.summary || item.content || item.snippet || '',
        }))
    },
    async fetch(request: FetchRequest): Promise<FetchResult> {
      const data = await httpJson<DeepseekFetchResult>(
        `${config.endpoint}/v1/tools/fetch`,
        {
          method: 'POST',
          headers: headers(),
          body: { url: request.url },
          timeoutMs: config.timeoutMs,
          ...(request.signal ? { signal: request.signal } : {}),
        },
      )
      return {
        url: request.url,
        ...(data.title !== undefined ? { title: data.title } : {}),
        content: data.content ?? '',
        contentType: 'text/markdown',
        truncated: false,
      }
    },
  }
}

export function apply(ctx: Context, config: Config): void {
  const resolved: ResolvedConfig = {
    endpoint: (config.endpoint ?? 'https://api.deepseek.com').replace(/\/+$/, ''),
    apiKeyEnv: config.apiKeyEnv ?? 'DEEPSEEK_API_KEY',
    maxResults: config.maxResults ?? 8,
    timeoutMs: config.timeoutMs ?? 30_000,
  }
  ctx.effect(() => ctx.web.use(createProvider(resolved)))
}
