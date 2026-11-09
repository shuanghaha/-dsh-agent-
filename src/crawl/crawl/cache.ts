/**
 * 落盘缓存：一个节点一个 JSON 文件，按源分目录，带 TTL。
 *
 * 作用有两个：① 避免重复请求（PyPI 大包一次要 10s+）；② 支撑「同输入 + 同缓存 = 同输出」。
 *
 * @module dsh-mini/crawl
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export interface CacheEntry {
  /** 写入时刻（ISO 8601）。 */
  at: string
  /** 主源采集记录。 */
  record: Record<string, unknown>
  /** 子节点（命中缓存后继续遍历需要）。 */
  children: unknown
}

/** 把节点 key 压成安全文件名（scoped 包名里的 `/` 等字符要替换）。 */
export function sanitizeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120)
}

/** 缓存文件路径：`<dir>/<source>/<key>.json`。 */
export function entryPath(dir: string, source: string, key: string): string {
  return join(dir, source, `${sanitizeKey(key)}.json`)
}

/**
 * 读缓存。文件不存在、内容损坏、超过 TTL 都返回 `null`（当作未命中）。
 */
export async function readEntry(path: string, ttlMs: number, now = Date.now()): Promise<CacheEntry | null> {
  try {
    const raw = await readFile(path, 'utf8')
    const entry = JSON.parse(raw) as CacheEntry
    if (!entry?.at) return null
    const age = now - Date.parse(entry.at)
    if (!Number.isFinite(age) || age > ttlMs) return null
    return entry
  } catch {
    return null
  }
}

export async function writeEntry(path: string, entry: CacheEntry): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(entry), 'utf8')
}
