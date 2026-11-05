/**
 * Agent handle and live registry. The `Agent` contract is the interface plugins
 * program against; `agent-loop` is its default implementation.
 *
 * @module dsh-mini/agent
 */

import type { Context } from 'cordis'
import type { ToolCall } from '../../llm/llm/index.ts'
import type { Session } from '../session/index.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'agent'

/** Services required before this plugin activates. */
export const inject = ['sessions']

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
  | { type: 'turn-end'; reason: AgentEndReason; error?: string }

export interface AgentRunOptions {
  signal?: AbortSignal
  model?: string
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

/**
 * Register the live agent registry.
 */
export function apply(ctx: Context): void {
  const registry = new Map<string, AgentHandle>()
  let driver: AgentDriver | undefined

  ctx.provide('agents', {
    create(options) {
      const id = options?.id ?? crypto.randomUUID()
      if (registry.has(id)) throw new Error(`agent "${id}" already exists`)
      const controller = new AbortController()
      const agent: AgentHandle = {
        id,
        session: ctx.sessions.get(id) ?? ctx.sessions.create(id),
        controller,
        cancel() {
          agent.controller.abort()
        },
      }
      registry.set(id, agent)
      return agent
    },
    get(id) {
      return registry.get(id)
    },
    list() {
      return [...registry.values()]
    },
    use(next) {
      if (driver) throw new Error('an agent driver is already registered')
      driver = next
      return () => {
        if (driver === next) driver = undefined
      }
    },
    run(agent, input, options) {
      if (!driver) throw new Error('no agent driver registered; load dsh-mini/agent-loop')
      return driver.run(agent, input, options)
    },
  })
}
