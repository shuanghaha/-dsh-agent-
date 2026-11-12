/**
 * Tool seam types: the model-facing tool contract and registry surface.
 *
 * Leaf contract: depends only on the llm seam types.
 *
 * @module dsh-mini/tools
 */

import type { ToolSchema } from '../../llm/llm/types.ts'

declare module 'cordis' {
  interface Context {
    tools: ToolsService
  }
}

export interface ToolContext {
  signal?: AbortSignal
  /** 调用链深度：主代理派发的工具为 1，其子代理派发的工具为 2。用于限制子代理嵌套。 */
  depth?: number
}

export interface ToolResult {
  content: string
  isError?: boolean
}

export interface ToolDefinition {
  name: string
  description: string
  /** JSON Schema describing the model-visible arguments. */
  parameters: Record<string, unknown>
  execute(args: Record<string, unknown>, context: ToolContext): ToolResult | Promise<ToolResult>
}

export interface ToolsService {
  /** Install a tool; the returned disposer removes it. */
  register(tool: ToolDefinition): () => void
  get(name: string): ToolDefinition | undefined
  list(): ToolDefinition[]
  /** Tool contracts projected for a model request. */
  schemas(): ToolSchema[]
  /** Validate and run a tool call; failures are returned, never thrown. */
  execute(name: string, args: unknown, context?: ToolContext): Promise<ToolResult>
}
