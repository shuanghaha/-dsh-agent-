#!/usr/bin/env node
/**
 * `dsh-mini` launcher.
 *
 * Resolves the bundle patch declared by this package, mounts the loader, inserts
 * the bundle rows into the empty entry tree, then runs one prompt, stdin, or a
 * REPL.
 *
 * @module dsh-mini/bin
 */

import { Context } from 'cordis'
import Loader, { type EntryOptions } from '@cordisjs/plugin-loader'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { inspect } from 'node:util'
import { parse } from 'yaml'
import type { AgentHandle } from '../core/agent/index.ts'

interface PackageJson {
  version?: string
  exports?: Record<string, string | { default?: string }>
  dshMini?: { bundle?: { patch?: string } }
}

interface Args {
  patch?: string
  session?: string
  sessionDir?: string
  help: boolean
  version: boolean
  prompt: string[]
}

const packageRoot = fileURLToPath(new URL('../../', import.meta.url))
const pluginRoot = new URL('../', import.meta.url)
const sourceMode = import.meta.url.endsWith('.ts')
const packageJson = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8')) as PackageJson

function parseArgs(argv: string[]): Args {
  const args: Args = { help: false, version: false, prompt: [] }
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!
    if (arg === '--help' || arg === '-h') args.help = true
    else if (arg === '--version' || arg === '-v') args.version = true
    else if (arg === '-p' || arg === '--prompt') {
      const value = argv[++index]
      if (!value) throw new Error(`${arg} requires a prompt`)
      args.prompt.push(value)
    } else if (arg.startsWith('--prompt=')) args.prompt.push(arg.slice('--prompt='.length))
    else if (arg === '--patch') {
      const value = argv[++index]
      if (!value) throw new Error('--patch requires a file path')
      args.patch = value
    } else if (arg.startsWith('--patch=')) args.patch = arg.slice('--patch='.length)
    else if (arg === '--session') {
      const value = argv[++index]
      if (!value) throw new Error('--session requires an id')
      args.session = value
    } else if (arg.startsWith('--session=')) args.session = arg.slice('--session='.length)
    else if (arg === '--session-dir') {
      const value = argv[++index]
      if (!value) throw new Error('--session-dir requires a directory')
      args.sessionDir = value
    } else if (arg.startsWith('--session-dir=')) args.sessionDir = arg.slice('--session-dir='.length)
    else args.prompt.push(arg)
  }
  return args
}

function usage(): string {
  return [
    'Usage: dsh-mini [options] [prompt...]',
    '',
    'Options:',
    '  -p, --prompt <text>    run one prompt and exit (one-shot)',
    '  --patch <file>         insert extra composition rows from a YAML patch',
    '  --session <id>         resume or name a session; enables JSONL persistence',
    '  --session-dir <dir>    session directory for --session (default .local/sessions)',
    '  -h, --help             show this help',
    '  -v, --version          print the package version',
    '',
    'Without a prompt, starts a REPL, or reads stdin when not a TTY.',
  ].join('\n')
}

/** Load KEY=VALUE pairs from .env without overriding the environment. */
function loadEnvFile(path: string): void {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const equals = line.indexOf('=')
    if (equals < 0) continue
    const key = line.slice(0, equals).trim()
    if (!key || key in process.env) continue
    let value = line.slice(equals + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    process.env[key] = value
  }
}

function readPatchRows(path: string): unknown[] {
  const document: unknown = parse(readFileSync(path, 'utf8'))
  if (!Array.isArray(document)) throw new Error(`${path}: patch file must be a top-level array`)
  return document
}

/** Entry names declared by a patch, used to avoid mounting session-jsonl twice. */
function patchEntryNames(rows: unknown[]): string[] {
  const names: string[] = []
  for (const row of rows) {
    const insert = (row as { insert?: unknown } | null)?.insert
    if (!Array.isArray(insert)) continue
    for (const entry of insert) {
      const name = (entry as { name?: unknown } | null)?.name
      if (typeof name === 'string') names.push(name)
    }
  }
  return names
}

/**
 * Resolve bundle names next to the running entry point (src or lib). Exported
 * names follow their `exports` target; unknown names fall back to a direct
 * sibling so ad-hoc plugins can live anywhere under src/.
 */
function remapEntry(entry: EntryOptions): EntryOptions {
  if (typeof entry.name !== 'string') return entry
  const match = /^dsh-mini\/(.+)$/.exec(entry.name)
  if (!match) return entry
  const target = packageJson.exports?.[`./${match[1]}`]
  const exported = typeof target === 'string' ? target : target?.default
  const relative = exported
    ? exported.replace(/^\.\/lib\//, '').replace(/\.js$/, sourceMode ? '.ts' : '.js')
    : `${match[1]}.${sourceMode ? 'ts' : 'js'}`
  return { ...entry, name: new URL(relative, pluginRoot).href }
}

async function mount(): Promise<Context> {
  const ctx = new Context()
  ctx.baseUrl = new URL('../../', import.meta.url).href
  ctx.logger.exporter({
    export(message) {
      if (message.type !== 'error' && message.type !== 'warn') return
      const detail = message.args
        .map((arg) => (typeof arg === 'string' ? arg : inspect(arg)))
        .join(' ')
      process.stderr.write(`[${message.type}] ${detail}\n`)
    },
  })

  await ctx.plugin(Loader as any, { baseUrl: ctx.baseUrl })
  return ctx
}

async function insertRows(ctx: Context, rows: unknown[], label: string): Promise<void> {
  for (const row of rows) {
    if (!row || typeof row !== 'object') throw new Error(`${label}: patch rows must be objects`)
    const insert = (row as { insert?: unknown }).insert
    if (!Array.isArray(insert)) throw new Error(`${label}: only "insert" patch rows are supported`)
    for (const entry of insert) {
      await ctx.loader.create(remapEntry(entry as EntryOptions))
    }
  }
  await ctx.loader.await()
}

function requireServices(ctx: Context): void {
  const names = ['agents', 'llm', 'sessions', 'systemPrompt', 'tools']
  const missing = names.filter((name) => !ctx.get(name, false))
  if (missing.length) {
    throw new Error(`runtime did not initialize; missing services: ${missing.join(', ')}`)
  }
}

async function runTurn(ctx: Context, agent: AgentHandle, input: string): Promise<number> {
  let wroteText = false
  let code = 0
  for await (const event of ctx.agents.run(agent, input)) {
    if (event.type === 'text-delta') {
      process.stdout.write(event.text)
      wroteText = true
    } else if (event.type === 'tool-call') {
      process.stderr.write(`[tool] ${event.toolCall.name}\n`)
    } else if (event.type === 'tool-result' && event.isError) {
      process.stderr.write(`[tool error] ${event.content.split('\n')[0]}\n`)
    } else if (event.type === 'turn-end') {
      if (wroteText) process.stdout.write('\n')
      if (event.reason === 'error') {
        process.stderr.write(`dsh-mini: ${event.error}\n`)
        code = 1
      } else if (event.reason === 'aborted') {
        code = 130
      }
    }
  }
  return code
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    process.stdout.write(`${usage()}\n`)
    return 0
  }
  if (args.version) {
    process.stdout.write(`${packageJson.version ?? 'unknown'}\n`)
    return 0
  }

  if (args.sessionDir && !args.session) throw new Error('--session-dir requires --session')

  loadEnvFile(resolve(process.cwd(), '.env'))

  const bundlePath = packageJson.dshMini?.bundle?.patch
  if (!bundlePath) throw new Error('package.json is missing dshMini.bundle.patch')

  const ctx = await mount()
  const bundleRows = readPatchRows(resolve(packageRoot, bundlePath))
  const patchRows = args.patch ? readPatchRows(resolve(process.cwd(), args.patch)) : []
  await insertRows(ctx, bundleRows, bundlePath)
  if (args.patch) await insertRows(ctx, patchRows, args.patch)
  if (
    args.session &&
    !patchEntryNames([...bundleRows, ...patchRows]).some((name) => name.endsWith('/session-jsonl'))
  ) {
    await insertRows(
      ctx,
      [{
        insert: [{
          id: 'session-jsonl',
          name: 'dsh-mini/session-jsonl',
          config: { dir: args.sessionDir ?? '.local/sessions' },
        }],
      }],
      '--session',
    )
  }
  requireServices(ctx)

  const agent = ctx.agents.create(args.session ? { id: args.session } : undefined)
  let prompt = args.prompt.join(' ')

  if (args.prompt[0] === "doctor") {
    const { runDoctor } = await import("./doctor.ts")
    const code = await runDoctor(ctx)
    await ctx.sessions.flush()
    return code
  }

  if (!prompt && !process.stdin.isTTY) {
    const chunks: Buffer[] = []
    for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk as Uint8Array))
    prompt = Buffer.concat(chunks).toString('utf8')
  }

  if (prompt.trim()) {
    const onSigint = () => agent.cancel()
    process.on('SIGINT', onSigint)
    try {
      const code = await runTurn(ctx, agent, prompt.trim())
      await ctx.sessions.flush()
      return code
    } finally {
      process.off('SIGINT', onSigint)
    }
  }

  if (!process.stdin.isTTY) {
    process.stderr.write(`${usage()}\n`)
    return 1
  }

  const { startTui } = await import("../app/index.ts")
  const code = await startTui(ctx, {
    agent,
    sessionName: args.session ?? "default",
    cwd: process.cwd(),
    version: packageJson.version ?? "dev",
  })
  await ctx.sessions.flush()
  return code
}

main()
  .then((code) => {
    process.exitCode = code
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`dsh-mini: ${message}\n`)
    if (error instanceof Error && error.cause) process.stderr.write(`cause: ${inspect(error.cause)}\n`)
    process.exitCode = 1
  })
