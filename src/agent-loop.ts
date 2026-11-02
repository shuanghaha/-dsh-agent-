/**
 * Default agent driver: claims input, assembles a request, streams the model,
 * dispatches tools, and repeats until the turn is done.
 *
 * Planned service: `ctx.agentLoop`
 * Planned modules: `loop.ts`, `turn.ts`, `request.ts`, `inbox.ts`.
 * @module dsh-mini/agent-loop
 */

import type { Context } from 'cordis'
import z from 'schemastery'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'agent-loop'

/** Services required before this plugin activates. */
export const inject = ['agents', 'llm', 'sessions', 'systemPrompt', 'tools']

export interface Config {
  /** Maximum model steps in one turn before the loop stops. */
  maxSteps?: number
}

/** Configuration schema used by the Cordis loader. */
export const Config = z.object({
  maxSteps: z.number().default(32),
})

/**
 * Register this plugin's contributions.
 * TODO(phase 2): implement the behavior described in the module documentation.
 */
export function apply(_ctx: Context, _config: Config): void {
  // Intentionally empty in the skeleton.
}
