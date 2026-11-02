/**
 * JSONL session persistence provider. One file per session; every line is one
 * session event, so a replay does not need a separate index.
 *
 * @module dsh-mini/session-jsonl
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import { appendFile, mkdir, readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Session, SessionEvent, SessionStore } from './session.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'session-jsonl'

/** Services required before this plugin activates. */
export const inject = ['sessions']

export interface Config {
  /** Directory that holds one `<session-id>.jsonl` file per session. */
  dir?: string
}

/** Configuration schema used by the Cordis loader. */
export const Config = z.object({
  dir: z.string().default('.local/sessions'),
})

export type ResolvedConfig = Required<Config>

const SUFFIX = '.jsonl'

function parseSession(filename: string, content: string): Session | undefined {
  const events: SessionEvent[] = []
  for (const line of content.split('\n')) {
    if (!line.trim()) continue
    try {
      const event = JSON.parse(line) as SessionEvent
      if (typeof event?.type !== 'string' || typeof event.seq !== 'number') continue
      events.push(event)
    } catch {
      // Keep the unreadable line on disk; leave it out of the replay.
    }
  }
  if (!events.length) return undefined
  events.sort((a, b) => a.seq - b.seq)
  return { id: decodeURIComponent(filename.slice(0, -SUFFIX.length)), events }
}

export function createStore(ctx: Context, config: ResolvedConfig): SessionStore {
  const dir = resolve(config.dir)
  let ready = false

  const ensureDir = async (): Promise<void> => {
    if (ready) return
    await mkdir(dir, { recursive: true })
    ready = true
  }

  return {
    async load() {
      await ensureDir()
      const files = await readdir(dir)
      const sessions: Session[] = []
      for (const file of files) {
        if (!file.endsWith(SUFFIX)) continue
        try {
          const session = parseSession(file, await readFile(join(dir, file), 'utf8'))
          if (session) sessions.push(session)
        } catch (error) {
          ctx.logger('session-jsonl').warn(
            'skipping %s: %s',
            file,
            error instanceof Error ? error.message : String(error),
          )
        }
      }
      return sessions
    },
    async append(session, event) {
      await ensureDir()
      await appendFile(
        join(dir, `${encodeURIComponent(session.id)}${SUFFIX}`),
        `${JSON.stringify(event)}\n`,
        'utf8',
      )
    },
  }
}

/**
 * Load existing sessions, then persist every new event.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const store = createStore(ctx, { dir: config.dir ?? '.local/sessions' })
  for (const session of await store.load()) ctx.sessions.restore(session)
  ctx.effect(() => ctx.sessions.use(store))
}
