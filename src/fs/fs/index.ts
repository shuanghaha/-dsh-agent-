/**
 * Filesystem service: registers `ctx.fs` and forwards to the installed
 * provider.
 *
 * @module dsh-mini/fs
 */

import type { Context } from 'cordis'
import type { FsProvider } from './types.ts'

export * from './types.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'fs'

/** Services required before this plugin activates. */
export const inject: string[] = []

/**
 * Register the filesystem service.
 */
export function apply(ctx: Context): void {
  let provider: FsProvider | undefined

  const current = (): FsProvider => {
    if (!provider) throw new Error('no filesystem provider registered; load dsh-mini/fs-local')
    return provider
  }

  ctx.provide('fs', {
    use(next) {
      if (provider) throw new Error('a filesystem provider is already registered')
      provider = next
      return () => {
        if (provider === next) provider = undefined
      }
    },
    read(path, options) {
      return current().read(path, options)
    },
    write(path, data) {
      return current().write(path, data)
    },
    stat(path) {
      return current().stat(path)
    },
    readdir(path) {
      return current().readdir(path)
    },
  })
}
