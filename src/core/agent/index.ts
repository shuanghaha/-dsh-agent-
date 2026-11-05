/**
 * Live agent registry: creates handles, binds sessions, and dispatches turns
 * to the installed driver.
 *
 * @module dsh-mini/agent
 */

import type { Context } from 'cordis'
import type { AgentDriver, AgentHandle } from './types.ts'

export * from './types.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'agent'

/** Services required before this plugin activates. */
export const inject = ['sessions']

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
