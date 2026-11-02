/**
 * Filesystem capability seam: path-addressed reads and writes that tools
 * consume without importing a concrete provider.
 *
 * Planned service: `ctx.fs`
 * Planned modules: `types.ts` (provider contract), `registry.ts`, `events.ts`.
 * @module dsh-mini/fs
 */

import type { Context } from 'cordis'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'fs'

/** Services required before this plugin activates. */
export const inject: string[] = []

/**
 * Register the filesystem service.
 * TODO(phase 3): provide `ctx.fs` and its provider registry.
 */
export function apply(_ctx: Context): void {
  // Intentionally empty in the skeleton.
}
