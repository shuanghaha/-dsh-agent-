/**
 * PyPI 适配器：把一个包名展开成它的依赖列表与元数据。
 *
 * 主源（primary）：决定子节点（依赖）。字段按 PRD 第 6 章的数据契约提取。
 *
 * @module dsh-mini/crawl-deps-pypi
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import { httpJson } from '../../util/http.ts'
import type { CrawlAdapter, CrawlNode, CrawlOutcome } from '../crawl/index.ts'

export const name = 'crawl-deps-pypi'

export const inject = ['crawl']

export interface Config {
  /** PyPI 基地址，可指向镜像或测试服务器。 */
  endpoint?: string
  timeoutMs?: number
}

export const Config = z.object({
  endpoint: z.string().default('https://pypi.org'),
  timeoutMs: z.number().default(20_000),
})

export interface ResolvedConfig {
  endpoint: string
  timeoutMs: number
}

interface PypiMeta {
  info: {
    name?: string
    version?: string
    license?: string | null
    maintainer?: string | null
    maintainer_email?: string | null
    author?: string | null
    author_email?: string | null
    requires_dist?: string[] | null
    project_urls?: Record<string, string | null> | null
  }
  releases?: Record<string, Array<{ upload_time?: string }>>
}

/** 包名规范化：小写 + `[-_.]+` → `-`（PyPI 官方规范）。 */
export function canonical(name: string): string {
  return name.trim().toLowerCase().replace(/[-_.]+/g, '-')
}

/**
 * 从 `requires_dist` 提取依赖名。
 *
 * - 跳过带 `; extra == "..."` 的可选依赖（M0 实测：requests 有 6 条，其中 2 条是 extra）；
 * - 去掉版本约束，只保留包名并规范化。
 */
export function parseDeps(requires: string[] | null | undefined): string[] {
  const names: string[] = []
  for (const line of requires ?? []) {
    const [spec = '', marker = ''] = line.split(';', 2)
    if (marker.includes('extra ==')) continue
    const match = /^([A-Za-z0-9._-]+)/.exec(spec.trim())
    if (match) names.push(canonical(match[1]!))
  }
  return [...new Set(names)]
}

/**
 * 从项目链接里找 GitHub 仓库根地址（供核验方使用）。
 *
 * 注意：`project_urls` 里常有 `Changelog: .../blob/main/CHANGELOG.md` 这类文件路径，
 * 直接返回会让核验方按文件路径查仓库（404/403）。因此只取 owner/repo 两段重建根地址，
 * 并优先看 `Source` / `Repository` / `Homepage` / `Code`。
 */
export function findRepoUrl(projectUrls: Record<string, string | null> | null | undefined): string | undefined {
  const entries = Object.entries(projectUrls ?? {})
  const preferred = [/^(source|repository|homepage|code|git)$/i, /./]
  for (const pattern of preferred) {
    for (const [key, value] of entries) {
      if (!pattern.test(key) || typeof value !== 'string') continue
      const match = /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+)/.exec(value)
      if (match) return `https://github.com/${match[1]}/${match[2]!.replace(/\.git$/, '')}`
    }
  }
  return undefined
}

/** 最近一次上传时间（`releases` 里所有文件的 `upload_time` 的 max）。 */
export function lastRelease(releases: PypiMeta['releases']): string | undefined {
  let latest: string | undefined
  for (const files of Object.values(releases ?? {})) {
    for (const file of files ?? []) {
      if (file.upload_time && (!latest || file.upload_time > latest)) latest = file.upload_time
    }
  }
  return latest
}

/**
 * 维护者数量。
 *
 * 回退链：`maintainer` → `maintainer_email` → `author_email`。
 * 单人项目（如 idna）通常只填 `author` / `author_email`，只看 maintainer 会系统性记 0。
 */
export function maintainerCount(info: PypiMeta['info']): number {
  if (info.maintainer) {
    return info.maintainer.split(',').map((item) => item.trim()).filter(Boolean).length
  }
  const raw = info.maintainer_email || info.author_email || ''
  if (!raw.trim()) return 0
  // 标准格式是 `名字 <email>, 名字 <email>`；也有只填 `a@x.com, b@x.com` 的包
  const byAngle = (raw.match(/</g) ?? []).length
  if (byAngle) return byAngle
  return raw.split(',').map((item) => item.trim()).filter(Boolean).length
}

export function toRecord(meta: PypiMeta, sourceUrl: string): Record<string, unknown> {
  const info = meta.info ?? {}
  return {
    package: canonical(info.name ?? ''),
    version: info.version ?? null,
    license: info.license ?? null,
    maintainers: maintainerCount(info),
    lastRelease: lastRelease(meta.releases) ?? null,
    deps: parseDeps(info.requires_dist),
    repoUrl: findRepoUrl(info.project_urls) ?? null,
    sourceUrl,
    fetchedAt: new Date().toISOString(),
  }
}

export function createAdapter(config: ResolvedConfig): CrawlAdapter {
  return {
    name: 'pypi',
    primary: true,
    key: (node: CrawlNode) => canonical(node.label),
    async expand(node: CrawlNode): Promise<CrawlOutcome> {
      const pkg = canonical(node.label)
      const sourceUrl = `${config.endpoint}/pypi/${encodeURIComponent(pkg)}/json`
      const meta = await httpJson<PypiMeta>(sourceUrl, { timeoutMs: config.timeoutMs })
      const record = toRecord(meta, sourceUrl)
      const children = (record.deps as string[]).map((label) => ({ label }))
      return { record, children, extractedBy: 'adapter' }
    },
  }
}

export function apply(ctx: Context, config: Config): void {
  const resolved: ResolvedConfig = {
    endpoint: (config.endpoint ?? 'https://pypi.org').replace(/\/+$/, ''),
    timeoutMs: config.timeoutMs ?? 20_000,
  }
  const adapter = createAdapter(resolved)
  ctx.effect(() => ctx.crawl.use(adapter))
}
