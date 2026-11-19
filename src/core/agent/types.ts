/**
 * Agent seam types: the handle contract plugins program against, plus the
 * live registry surface. `agent-loop` is the default driver implementation.
 *
 * Leaf contract: depends only on llm and session seam types.
 *
 * @module dsh-mini/agent
 */

import type { LlmUsage, ToolCall } from '../../llm/llm/types.ts'
import type { Session } from '../session/types.ts'

declare module 'cordis' {
  interface Context {
    agents: AgentsService
  }
}

export type AgentEndReason = 'stop' | 'max-steps' | 'aborted' | 'error'

export type AgentEvent =
  | { type: 'turn-start' }
  | { type: 'text-delta'; text: string }
  | { type: 'tool-call'; toolCall: ToolCall }
  | { type: 'tool-result'; toolCallId: string; name: string; content: string; isError: boolean }
  /**
   * `contextTokens` 是**最近一次**模型请求的 prompt token 数，即当前上下文长度；
   * 与 `usage.promptTokens`（整轮各步之和，随步数累加）不是一回事。
   */
  | { type: 'turn-end'; reason: AgentEndReason; error?: string; usage?: LlmUsage; contextTokens?: number }

export interface AgentRunOptions {
  signal?: AbortSignal
  model?: string
  /** 本轮调用的嵌套深度：主代理为 0（缺省），其派生的子代理为 1。 */
  depth?: number
}

export interface AgentHandle {
  readonly id: string
  readonly session: Session
  /** Controller for the active turn; replaced at the start of every run. */
  controller: AbortController
  cancel(): void
}

export interface AgentDriver {
  run(agent: AgentHandle, input: string, options?: AgentRunOptions): AsyncIterable<AgentEvent>
}

export interface AgentsService {
  create(options?: { id?: string }): AgentHandle
  get(id: string): AgentHandle | undefined
  list(): AgentHandle[]
  /** Install the default driver; the returned disposer removes it. */
  use(driver: AgentDriver): () => void
  run(agent: AgentHandle, input: string, options?: AgentRunOptions): AsyncIterable<AgentEvent>
}
