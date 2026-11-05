/**
 * Filesystem seam types: path-addressed reads and writes that tools consume
 * without importing a concrete provider.
 *
 * Leaf contract: depends on nothing.
 *
 * @module dsh-mini/fs
 */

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
