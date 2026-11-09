/**
 * GitHub 核验适配器：只补字段，不决定子节点。
 *
 * 从主源记录的 `repoUrl` 定位仓库，取 license / stars / 最后推送时间，
 * 与 PyPI 的字段做交叉核验（license 可比，其余字段口径不同不比对）。
 *
 * @module dsh-mini/crawl-deps-github
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import { httpJson } from '../../util/http.ts'
import type { CrawlAdapter, CrawlNode, CrawlOutcome } from '../crawl/index.ts'

export const name = 'crawl-deps-github'

export const inject = ['crawl']

export interface Config {
  endpoint?: string
  /** 存放 token 的环境变量名；未设置时走未认证请求（60 req/h）。 */
  tokenEnv?: string
  timeoutMs?: number
}

export const Config = z.object({
  endpoint: z.string().default('https://api.github.com'),
  tokenEnv: z.string().default('GITHUB_TOKEN'),
  timeoutMs: z.number().default(20_000),
})

export interface ResolvedConfig {
  endpoint: string
  tokenEnv: string
  timeoutMs: number
}

interface GithubRepo {
  license?: { spdx_id?: string | null } | null
  stargazers_count?: number
  pushed_at?: string
  archived?: boolean
}

/** 从任意 GitHub URL 解析 owner/repo。 */
export function parseRepo(url: string): { owner: string; repo: string } | null {
  const match = /github\.com\/([^/\s]+)\/([^/#?\s]+)/.exec(url)
  if (!match) return null
  return { owner: match[1]!, repo: match[2]!.replace(/\.git$/, '') }
}

export function toRecord(meta: GithubRepo): Record<string, unknown> {
  return {
    license: meta.license?.spdx_id ?? null,
    stars: meta.stargazers_count ?? null,
    lastPush: meta.pushed_at ?? null,
    archived: meta.archived ?? false,
  }
}

export function createAdapter(config: ResolvedConfig): CrawlAdapter {
  const token = process.env[config.tokenEnv]
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  }

  return {
    name: 'github',
    key: (node: CrawlNode) => node.label.trim().toLowerCase(),
    async expand(_node: CrawlNode, options): Promise<CrawlOutcome> {
      const repoUrl = typeof options.context?.repoUrl === 'string' ? options.context.repoUrl : ''
      const repo = parseRepo(repoUrl)
      // 没有 GitHub 仓库：视为该源不可用，返回空记录（不产生冲突）
      if (!repo) return { record: {}, children: [], extractedBy: 'adapter' }
      const url = `${config.endpoint}/repos/${repo.owner}/${repo.repo}`
      const meta = await httpJson<GithubRepo>(url, {
        headers,
        timeoutMs: config.timeoutMs,
        ...(options.signal ? { signal: options.signal } : {}),
      })
      return { record: toRecord(meta), children: [], extractedBy: 'adapter' }
    },
  }
}

export function apply(ctx: Context, config: Config): void {
  const resolved: ResolvedConfig = {
    endpoint: (config.endpoint ?? 'https://api.github.com').replace(/\/+$/, ''),
    tokenEnv: config.tokenEnv ?? 'GITHUB_TOKEN',
    timeoutMs: config.timeoutMs ?? 20_000,
  }
  ctx.effect(() => ctx.crawl.use(createAdapter(resolved)))
}
