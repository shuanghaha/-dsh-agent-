/**
 * Local filesystem provider. Confines every resolved path to the configured
 * workspace root; symlink escapes are rejected at implementation time.
 *
 * Planned modules: `provider.ts`, `paths.ts`.
 * @module dsh-mini/fs-local
 */

import type { Context } from 'cordis'
import z from 'schemastery'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'fs-local'

/** Services required before this plugin activates. */
export const inject = ['fs']

export interface Config {
  /** Workspace root; relative paths resolve against it. */
  root?: string
  /** Largest file the provider reads into memory for one call. */
  maxReadBytes?: number
}

/** Configuration schema used by the Cordis loader. */
export const Config = z.object({
  root: z.string().default('.'),
  maxReadBytes: z.number().default(200_000),
})

/**
 * Register this plugin's contributions.
 * TODO(phase 3): implement the behavior described in the module documentation.
 */
export function apply(_ctx: Context, _config: Config): void {
  // Intentionally empty in the skeleton.
}
