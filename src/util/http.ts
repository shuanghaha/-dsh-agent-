/**
 * 无状态工具：JSON HTTP 请求与并发池。三个 deps provider 共用，
 * 不含任何领域知识（不认 PyPI / npm / OSV 的字段）。
 *
 * @module dsh-mini/util/http
 */

import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { createGunzip } from 'node:zlib'

export interface HttpJsonOptions {
  method?: 'GET' | 'POST'
  body?: unknown
  headers?: Record<string, string>
  timeoutMs?: number
  signal?: AbortSignal
  /** 额外重试次数，默认 2（合计最多 3 次）。 */
  retries?: number
  /** 跟随重定向的最大跳数，默认 5；0 表示不跟随。 */
  maxRedirects?: number
}

/** 一次请求：解压 gzip、读满 body、解析 JSON。 */
function once<T>(url: string, options: HttpJsonOptions): Promise<T> {
  const { method = 'GET', body, headers = {}, timeoutMs = 20_000, signal } = options
  const redirects = options.maxRedirects ?? 5
  return new Promise<T>((resolve, reject) => {
    const target = new URL(url)
    const send = target.protocol === 'http:' ? httpRequest : httpsRequest
    const payload = body === undefined ? undefined : JSON.stringify(body)

    const req = send(
      target,
      {
        method,
        // 服务器 DNS 只返回 IPv6 地址，强制 IPv4 避免连接超时。
        family: 4,
        headers: {
          accept: 'application/json',
          'accept-encoding': 'gzip',
          'user-agent': 'dep-radar/1.0',
          ...(payload === undefined
            ? {}
            : { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(payload)) }),
          ...headers,
        },
      },
      (res) => {
        const status = res.statusCode ?? 0
        if (status >= 300 && status < 400) {
          const location = res.headers.location
          res.resume()
          if (!location || redirects <= 0) {
            reject(new Error(`HTTP ${status} (no redirect followed) from ${url}`))
            return
          }
          resolve(once<T>(new URL(location, url).toString(), { ...options, maxRedirects: redirects - 1 }))
          return
        }
        if (status < 200 || status >= 300) {
          res.resume()
          reject(new Error(`HTTP ${status} from ${url}`))
          return
        }
        const stream = res.headers['content-encoding'] === 'gzip' ? res.pipe(createGunzip()) : res
        const chunks: Buffer[] = []
        stream.on('data', (chunk: Buffer) => chunks.push(chunk))
        stream.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as T)
          } catch {
            reject(new Error(`invalid JSON from ${url}`))
          }
        })
        stream.on('error', reject)
      },
    )

    req.setTimeout(timeoutMs, () => req.destroy(new Error(`timeout after ${timeoutMs}ms: ${url}`)))
    signal?.addEventListener('abort', () => req.destroy(new Error(`aborted: ${url}`)), { once: true })
    req.on('error', reject)
    if (payload !== undefined) req.write(payload)
    req.end()
  })
}

/**
 * 请求 JSON 接口：gzip、超时、有限重试。非 2xx 或非 JSON 一律抛错。
 * 指数退避 400ms / 800ms，重试耗尽后抛出最后一次错误。
 */
export async function httpJson<T>(url: string, options: HttpJsonOptions = {}): Promise<T> {
  const retries = options.retries ?? 2
  let lastError: unknown
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await once<T>(url, options)
    } catch (error) {
      lastError = error
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)))
      }
    }
  }
  throw lastError
}

/**
 * 并发池：最多 limit 个任务同时执行，结果顺序与 items 一致。
 * 单个任务抛错会中断整池——调用方需要逐项容错时请自行 try/catch。
 */
export async function pool<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0

  const worker = async (): Promise<void> => {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await fn(items[index] as T, index)
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}
