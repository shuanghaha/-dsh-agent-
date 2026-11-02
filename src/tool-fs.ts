/**
 * Model-facing filesystem tools over `ctx.fs`: `read`, `write`, and `edit`.
 * This package owns schemas, validation, formatting, and prompt guidance,
 * never a concrete filesystem provider.
 *
 * Planned modules: `read.ts`, `write.ts`, `edit.ts`, `render.ts`.
 * @module dsh-mini/tool-fs
 */

import type { Context } from 'cordis'
import z from 'schemastery'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tool-fs'

/** Services required before this plugin activates. */
export const inject = ['tools', 'fs', 'systemPrompt']

export interface Config {
  /** Register `read`. */
  read?: boolean
  /** Register `write`. */
  write?: boolean
  /** Register `edit`. */
  edit?: boolean
  /** Maximum bytes returned by one `read` call. */
  readMaxBytes?: number
  /** Maximum lines returned by one `read` call. */
  readMaxLines?: number
}

/** Configuration schema used by the Cordis loader. */
export const Config = z.object({
  read: z.boolean().default(true),
  write: z.boolean().default(true),
  edit: z.boolean().default(true),
  readMaxBytes: z.number().default(200_000),
  readMaxLines: z.number().default(2_000),
})

/**
 * Register this plugin's contributions.
 * TODO(phase 3): implement the behavior described in the module documentation.
 */
export function apply(_ctx: Context, _config: Config): void {
  // Intentionally empty in the skeleton.
}
