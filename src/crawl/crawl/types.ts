/**
 * 定向遍历 seam 契约：遍历节点、适配器、遍历选项与结果。
 *
 * 叶子契约：只放类型与声明合并，不 import 任何 index.ts。
 *
 * @module dsh-mini/crawl
 */

declare module 'cordis' {
  interface Context {
    crawl: CrawlService
  }
}

/** 遍历节点。 */
export interface CrawlNode {
  /** 节点身份（原始值，如包名原文）。 */
  label: string
}

/** 适配器一次展开的产出。 */
export interface CrawlOutcome {
  /** 该节点的采集记录（落盘用）。字段由适配器决定。 */
  record: Record<string, unknown>
  /** 子节点；只有 primary 适配器返回的 children 会被入队。 */
  children: CrawlNode[]
  /** 采集方式：适配器解析为 "adapter"，模型兜底为 "model"。 */
  extractedBy?: 'adapter' | 'model'
}

export interface CrawlExpandOptions {
  signal?: AbortSignal
  /** 主源已采集的字段，核验方用来定位（如 GitHub 适配器需要 `repoUrl`）。 */
  context?: Record<string, unknown>
}

/**
 * 数据源适配器：描述「一个源如何解析一个节点」。
 *
 * - `primary: true` 的适配器决定子节点（如 PyPI 的依赖列表）；
 * - 其余适配器作为核验方，只补充字段（如 GitHub 的维护者、license）。
 */
export interface CrawlAdapter {
  readonly name: string
  readonly primary?: boolean
  /** 归一化去重键（包名规范化：小写 + `[-_.]+` → `-`）。 */
  key(node: CrawlNode): string
  expand(node: CrawlNode, options: CrawlExpandOptions): Promise<CrawlOutcome>
}

export interface CrawlOptions {
  seed: CrawlNode[]
  /** 最大深度，种子为第 0 层，默认 2。 */
  maxDepth?: number
  /** 最大节点数，超出即截断，默认 100。 */
  maxNodes?: number
  /** 两次展开之间的最小间隔（毫秒），默认 1000（同域限速）。 */
  minIntervalMs?: number
  /** 参与本次遍历的适配器名；省略则用全部已注册适配器。 */
  adapters?: string[]
  signal?: AbortSignal
}

export interface CrawlResult {
  /** 节点记录，按发现顺序。 */
  records: Array<Record<string, unknown>>
  /** 是否因 maxNodes 被截断。 */
  truncated: boolean
  /** 实际展开的节点数。 */
  visited: number
  /** 展开失败的节点数。 */
  failed: number
  /** 命中缓存的节点数。 */
  cached: number
}

export interface CrawlService {
  /** 安装适配器；同名重复安装抛错。返回 disposer。 */
  use(adapter: CrawlAdapter): () => void
  /** 已注册适配器名（注册顺序）。 */
  adapters(): string[]
  /** 遍历。 */
  walk(options: CrawlOptions): Promise<CrawlResult>
}
