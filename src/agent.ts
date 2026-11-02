/**
 * Agent handle and live registry. The `Agent` contract is the interface plugins
 * program against; `agent-loop` is its default implementation.
 *
 * Planned service: `ctx.agents`
 * Planned modules: `types.ts` (Agent handle), `registry.ts`, `events.ts`.
 * @module dsh-mini/agent
 */

import type { Context } from 'cordis'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'agent'

/** Services required before this plugin activates. */
export const inject = ['sessions']

/**
 * Register the live agent registry.
 * TODO(phase 2): provide `ctx.agents` and the `Agent` handle contract.
 */
export function apply(_ctx: Context): void {
  // Intentionally empty in the skeleton.
}
