/**
 * System-prompt service: ordered text sections, runtime context, and the tool
 * schemas a step admits.
 *
 * Planned service: `ctx.systemPrompt`
 * Planned modules: `section.ts`, `assemble.ts`, `runtime-context.ts`.
 * @module dsh-mini/system-prompt
 */

import type { Context } from 'cordis'
import z from 'schemastery'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'system-prompt'

/** Services required before this plugin activates. */
export const inject: string[] = []

export interface Config {
  /** Persona text prepended to every system prompt. */
  persona?: string
  /** Include working directory and platform facts in the system prompt. */
  includeRuntimeContext?: boolean
}

/** Configuration schema used by the Cordis loader. */
export const Config = z.object({
  persona: z.string().default('You are a helpful assistant.'),
  includeRuntimeContext: z.boolean().default(true),
})

/**
 * Register this plugin's contributions.
 * TODO(phase 1): implement the behavior described in the module documentation.
 */
export function apply(_ctx: Context, _config: Config): void {
  // Intentionally empty in the skeleton.
}
