/**
 * npm 适配器：把一个包名展开成它的依赖列表与元数据。
 *
 * 与 PyPI 的差异（M0 实测）：
 * - 依赖是 `{ name: range }` 对象，不是字符串数组；
 * - `time` 字典含 `created` / `modified` 两个非版本键，必须排除；
 * - 许可证通常在 `versions[latest].license`，可能是字符串或 `{ type }` 对象。
 *
 * @module dsh-mini/crawl-deps-npm
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import { httpJson } from '../../util/http.ts'
import type { CrawlAdapter, CrawlNode, CrawlOutcome } from '../crawl/index.ts'

export const name = 'crawl-deps-npm'

export const inject = ['crawl']

export interface Config {
  endpoint?: string
  timeoutMs?: number
}

export const Config = z.object({
  endpoint: z.string().default('https://registry.npmjs.org'),
  timeoutMs: z.number().default(20_000),
})

export interface ResolvedConfig {
  endpoint: string
  timeoutMs: number
}

interface NpmVersion {
  license?: string | { type?: string } | null
  dependencies?: Record<string, string> | null
  repository?: { url?: string } | string | null
}

interface NpmMeta {
  name?: string
  'dist-tags'?: { latest?: string } | null
  versions?: Record<string, NpmVersion> | null
  time?: Record<string, string> | null
  maintainers?: Array<{ name?: string; email?: string }> | null
  license?: string | { type?: string } | null
  repository?: { url?: string } | string | null
}

/** npm 包名：保留 scope，去空白并小写。 */
export function normalize(name: string): string {
  return name.trim().toLowerCase()
}

/** scoped 包名在路径里要转义 `@scope/name` → `@scope%2Fname`。 */
export function packagePath(name: string): string {
  return encodeURIComponent(normalize(name))
}

export function latestVersion(meta: NpmMeta): string | undefined {
  return meta['dist-tags']?.latest ?? undefined
}

/** `time` 里排除 `created` / `modified` 后取最大值。 */
export function lastRelease(meta: NpmMeta): string | undefined {
  let latest: string | undefined
  for (const [version, time] of Object.entries(meta.time ?? {})) {
    if (version === 'created' || version === 'modified') continue
    if (typeof time !== 'string') continue
    if (!latest || time > latest) latest = time
  }
  return latest
}

function licenseText(value: NpmVersion['license'] | NpmMeta['license']): string | null {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && typeof value.type === 'string') return value.type
  return null
}

export function licenseOf(meta: NpmMeta): string | null {
  const version = latestVersion(meta)
  const fromVersion = version ? meta.versions?.[version]?.license : undefined
  return licenseText(fromVersion) ?? licenseText(meta.license)
}

/** 运行时依赖名（`dependencies` 的键），不含 devDependencies。 */
export function depsOf(meta: NpmMeta): string[] {
  const version = latestVersion(meta)
  const deps = version ? meta.versions?.[version]?.dependencies : undefined
  return Object.keys(deps ?? {}).map(normalize)
}

/** 从 `repository`（字符串或对象）里提取 GitHub 地址。 */
export function repoUrlOf(meta: NpmMeta): string | undefined {
  const version = latestVersion(meta)
  const raw = version ? meta.versions?.[version]?.repository : undefined
  const value = typeof raw === 'string' ? raw : raw?.url ?? undefined
  const source = value ?? (typeof meta.repository === 'string' ? meta.repository : meta.repository?.url)
  if (!source) return undefined
  const match = /github\.com[/:]([^/\s]+)\/([^/\s.#?]+)/.exec(source)
  if (!match) return undefined
  return `https://github.com/${match[1]}/${match[2]!.replace(/\.git$/, '')}`
}

export function toRecord(meta: NpmMeta, sourceUrl: string): Record<string, unknown> {
  return {
    package: normalize(meta.name ?? ''),
    version: latestVersion(meta) ?? null,
    license: licenseOf(meta),
    maintainers: (meta.maintainers ?? []).length,
    lastRelease: lastRelease(meta) ?? null,
    deps: depsOf(meta),
    repoUrl: repoUrlOf(meta) ?? null,
    sourceUrl,
    fetchedAt: new Date().toISOString(),
  }
}

export function createAdapter(config: ResolvedConfig): CrawlAdapter {
  return {
    name: 'npm',
    primary: true,
    key: (node: CrawlNode) => normalize(node.label),
    async expand(node: CrawlNode): Promise<CrawlOutcome> {
      const pkg = normalize(node.label)
      const sourceUrl = `${config.endpoint}/${packagePath(pkg)}`
      const meta = await httpJson<NpmMeta>(sourceUrl, { timeoutMs: config.timeoutMs })
      const record = toRecord(meta, sourceUrl)
      const children = (record.deps as string[]).map((label) => ({ label }))
      return { record, children, extractedBy: 'adapter' }
    },
  }
}

export function apply(ctx: Context, config: Config): void {
  const resolved: ResolvedConfig = {
    endpoint: (config.endpoint ?? 'https://registry.npmjs.org').replace(/\/+$/, ''),
    timeoutMs: config.timeoutMs ?? 20_000,
  }
  const adapter = createAdapter(resolved)
  ctx.effect(() => ctx.crawl.use(adapter))
}
