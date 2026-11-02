/**
 * Filesystem capability seam: path-addressed reads and writes that tools
 * consume without importing a concrete provider.
 *
 * @module dsh-mini/fs
 */

import type { Context } from 'cordis'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'fs'

/** Services required before this plugin activates. */
export const inject: string[] = []

declare module 'cordis' {
  interface Context {
    fs: FsService
  }
}

export interface FileStat {
  size: number
  isFile: boolean
  isDirectory: boolean
  mtimeMs: number
}

export interface ReadOptions {
  /** Hard cap on bytes read for this call. */
  maxBytes?: number
}

export interface ReadResult {
  content: string
  /** Detected source encoding of the returned bytes. */
  encoding: string
  /** Size of the file on disk, even when the read was truncated. */
  size: number
  truncated: boolean
}

/** A concrete filesystem backend. Paths are provider-relative. */
export interface FsProvider {
  read(path: string, options?: ReadOptions): Promise<ReadResult>
  write(path: string, data: string): Promise<void>
  stat(path: string): Promise<FileStat>
  readdir(path: string): Promise<string[]>
}

export interface FsService {
  /** Install the provider; the returned disposer removes it. */
  use(provider: FsProvider): () => void
  read(path: string, options?: ReadOptions): Promise<ReadResult>
  write(path: string, data: string): Promise<void>
  stat(path: string): Promise<FileStat>
  readdir(path: string): Promise<string[]>
}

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
