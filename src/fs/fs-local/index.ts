/**
 * Local filesystem provider. Confines every resolved path to the configured
 * workspace root; symlink escapes are rejected.
 *
 * @module dsh-mini/fs-local
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import { open, mkdir, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { FileStat, FsProvider, ReadOptions, ReadResult } from '../fs/index.ts'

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

export type ResolvedConfig = Required<Config>

function decode(buffer: Buffer, truncated: boolean): { content: string; encoding: string } {
  if (!truncated) {
    if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
      return { content: new TextDecoder('utf-8').decode(buffer.subarray(3)), encoding: 'utf-8' }
    }
    if (buffer[0] === 0xff && buffer[1] === 0xfe) {
      return { content: new TextDecoder('utf-16le').decode(buffer.subarray(2)), encoding: 'utf-16le' }
    }
    if (buffer[0] === 0xfe && buffer[1] === 0xff) {
      return { content: new TextDecoder('utf-16be').decode(buffer.subarray(2)), encoding: 'utf-16be' }
    }
    try {
      return { content: new TextDecoder('utf-8', { fatal: true }).decode(buffer), encoding: 'utf-8' }
    } catch {
      return { content: buffer.toString('latin1'), encoding: 'latin1' }
    }
  }
  // A truncated buffer may end mid-codepoint, so decode leniently.
  return { content: new TextDecoder('utf-8').decode(buffer), encoding: 'utf-8' }
}

/**
 * Resolve symlinks on the deepest existing ancestor and re-append the
 * missing tail, so non-existent targets still get a canonical parent.
 */
async function canonicalize(target: string): Promise<string> {
  const tail: string[] = []
  let current = target
  for (;;) {
    try {
      return join(await realpath(current), ...tail.reverse())
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const parent = dirname(current)
      if (parent === current) throw error
      tail.push(basename(current))
      current = parent
    }
  }
}

export function createProvider(config: ResolvedConfig): FsProvider {
  const configuredRoot = resolve(config.root)
  let rootPromise: Promise<string> | undefined
  const workspaceRoot = () => {
    rootPromise ??= realpath(configuredRoot).catch((error) => {
      throw new Error(`workspace root is not accessible: ${configuredRoot} (${error.message})`)
    })
    return rootPromise
  }

  async function resolveWithin(input: string): Promise<string> {
    if (input.includes('\0')) throw new Error('path contains a NUL byte')
    const root = await workspaceRoot()
    const canonical = await canonicalize(resolve(root, input))
    const rel = relative(root, canonical)
    if (rel !== '' && (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))) {
      throw new Error(`path escapes workspace root: ${input}`)
    }
    return canonical
  }

  return {
    async read(path, options: ReadOptions = {}) {
      const resolved = await resolveWithin(path)
      const handle = await open(resolved, 'r')
      try {
        const info = await handle.stat()
        if (!info.isFile()) throw new Error(`not a file: ${path}`)
        const limit = Math.min(info.size, options.maxBytes ?? config.maxReadBytes)
        const buffer = Buffer.alloc(limit)
        let offset = 0
        while (offset < limit) {
          const { bytesRead } = await handle.read(buffer, offset, limit - offset, offset)
          if (!bytesRead) break
          offset += bytesRead
        }
        const truncated = offset < info.size
        const data = buffer.subarray(0, offset)
        const { content, encoding } = decode(data, truncated)
        return { content, encoding, size: info.size, truncated } satisfies ReadResult
      } finally {
        await handle.close()
      }
    },

    async write(path, data) {
      const resolved = await resolveWithin(path)
      // shortcut: check-then-write has a race; upgrade with openat-style handles if hostile local users matter.
      await mkdir(dirname(resolved), { recursive: true })
      await writeFile(resolved, data, 'utf8')
    },

    async stat(path) {
      const resolved = await resolveWithin(path)
      const info = await stat(resolved)
      return {
        size: info.size,
        isFile: info.isFile(),
        isDirectory: info.isDirectory(),
        mtimeMs: info.mtimeMs,
      } satisfies FileStat
    },

    async readdir(path) {
      const resolved = await resolveWithin(path)
      return readdir(resolved)
    },
  }
}

/**
 * Register this plugin's contributions.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved: ResolvedConfig = {
    root: config.root ?? '.',
    maxReadBytes: config.maxReadBytes ?? 200_000,
  }
  ctx.effect(() => ctx.fs.use(createProvider(resolved)))
}
