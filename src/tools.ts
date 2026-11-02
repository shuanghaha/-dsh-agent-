/**
 * Tool registry and execution pipeline. Tool packages register model-facing
 * definitions here; providers never appear in the model contract.
 *
 * Planned service: `ctx.tools`
 * Planned modules: `contracts.ts` (ToolDefinition, ToolExecution),
 * `registry.ts`, `executor.ts`, `events.ts`.
 * @module dsh-mini/tools
 */

import type { Context } from 'cordis'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tools'

/** Services required before this plugin activates. */
export const inject = ['systemPrompt']

/**
 * Register the tool registry.
 * TODO(phase 1): provide `ctx.tools` with `register()` and `execute()`.
 */
export function apply(_ctx: Context): void {
  // Intentionally empty in the skeleton.
}
