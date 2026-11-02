/**
 * Model adapter seam: provider-neutral messages, tool-call blocks, streaming
 * events, and the adapter registry.
 *
 * Planned service: `ctx.llm`
 * Planned modules: `messages.ts`, `adapter.ts`, `stream.ts`, `events.ts`.
 * @module dsh-mini/llm
 */

import type { Context } from 'cordis'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'llm'

/** Services required before this plugin activates. */
export const inject: string[] = []

/**
 * Register the model adapter registry.
 * TODO(phase 1): provide `ctx.llm` with `stream()` and adapter registration.
 */
export function apply(_ctx: Context): void {
  // Intentionally empty in the skeleton.
}
