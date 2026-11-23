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
import { existsSync, readdirSync, readFileSync } from 'node:fs'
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
  preset?: string
  dumpConfig: boolean
  json: boolean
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
  const args: Args = { help: false, version: false, dumpConfig: false, json: false, prompt: [] }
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
    else if (arg === '--preset') {
      const value = argv[++index]
      if (!value) throw new Error('--preset requires a name or file path')
      args.preset = value
    } else if (arg.startsWith('--preset=')) args.preset = arg.slice('--preset='.length)
    else if (arg === '--dump-config') args.dumpConfig = true
    else if (arg === '--json') args.json = true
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
    '  --preset <name|file>   use a preset composition instead of the default bundle',
    '                         (standard 复用默认组合；其余从 presets/<name>.yml 找)',
    '  --patch <file>         insert extra composition rows from a YAML patch (叠在预设之上)',
    '  --dump-config          print the resolved composition and exit',
    '  --json                 emit AgentEvents as NDJSON on stdout (needs a prompt or piped stdin)',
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

const PRESETS_DIR = 'presets'

/** 列出 `presets/` 下可用的预设名（文件名去扩展名）。 */
function listPresets(): string[] {
  const dir = resolve(packageRoot, PRESETS_DIR)
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
    .map((name) => name.replace(/\.ya?ml$/, ''))
    .sort()
}

/**
 * 把 `--preset` 的值解析成组合文件。
 *
 * - `standard`（或缺省）：默认 bundle（`cordis.patch.yml`），保持单一事实来源，
 *   不复制一份 21 条的副本
 * - 其他名字：优先 `presets/<name>.yml`，所以新增预设只需丢文件，不用改代码
 * - 带路径分隔符或以 `.yml` 结尾：当作相对 CWD 的文件路径（逃生口）
 */
function locatePreset(name: string): { path: string; label: string } {
  if (name === 'standard') return { path: resolve(packageRoot, bundlePath()), label: 'standard（默认组合）' }
  const candidate = resolve(packageRoot, PRESETS_DIR, `${name}.yml`)
  if (!name.includes('/') && existsSync(candidate)) return { path: candidate, label: `${PRESETS_DIR}/${name}.yml` }
  const asPath = resolve(process.cwd(), name)
  if (existsSync(asPath)) return { path: asPath, label: name }
  const available = ['standard', ...listPresets()].join(', ')
  throw new Error(`未知预设 "${name}"；可选：${available}，或传一个 YAML 文件路径`)
}

/**
 * 把预设解析成最终组合行：一路 `extends` 到底，逐层剔除 `disable`、追加 `patch`。
 *
 * 与上游 DeepSeek Harness 的 profile + patch 同构——只是我们把 bundle 固定为
 * `cordis.patch.yml`，不再单独分一层。
 */
function resolvePreset(name: string, depth = 0): { rows: unknown[]; label: string; chain: string[] } {
  if (depth > 8) throw new Error(`预设 extends 出现环或过深：${name}`)
  const located = locatePreset(name)
  const file = readPresetFile(located.path)
  if (!file.extends) {
    return { rows: disableRows(file.rows, file.disable), label: located.label, chain: [located.label] }
  }
  const base = resolvePreset(file.extends, depth + 1)
  const merged = [...disableRows(base.rows, file.disable), ...file.rows]
  return { rows: merged, label: located.label, chain: [...base.chain, located.label] }
}

function bundlePath(): string {
  const declared = packageJson.dshMini?.bundle?.patch
  if (!declared) throw new Error('package.json is missing dshMini.bundle.patch')
  return declared
}

/** 打印装配结果：来源文件 + 每个插件的 id / name / config 键。 */
function dumpConfig(source: { label: string; rows: unknown[] }, extra: { label: string; rows: unknown[] }[]): string {
  const lines = [`组合来源  ${source.label}`]
  const count = source.rows.reduce<number>((sum, row) => {
    const insert = (row as { insert?: unknown }).insert
    return sum + (Array.isArray(insert) ? insert.length : 0)
  }, 0)
  lines.push(`插件      ${count}`)
  const render = (rows: unknown[], indent: string) => {
    for (const row of rows) {
      const insert = (row as { insert?: unknown }).insert
      if (!Array.isArray(insert)) continue
      for (const entry of insert) {
        const item = entry as { id?: string; name?: string; config?: Record<string, unknown> }
        const configKeys = item.config ? Object.keys(item.config).join(', ') : ''
        lines.push(`${indent}${(item.id ?? '?').padEnd(20)}${item.name ?? '?'}${configKeys ? `  [${configKeys}]` : ''}`)
      }
    }
  }
  render(source.rows, '  ')
  for (const layer of extra) {
    if (!layer.rows.length) continue
    lines.push(`叠加      ${layer.label}`)
    render(layer.rows, '  ')
  }
  return `${lines.join('\n')}\n`
}

function readPatchRows(path: string): unknown[] {
  const document: unknown = parse(readFileSync(path, 'utf8'))
  if (!Array.isArray(document)) throw new Error(`${path}: patch file must be a top-level array`)
  return document
}

/** 预设文件的解析结果：继承谁、去掉谁、自己再加什么。 */
interface PresetFile {
  /** 继承的预设名（`standard` 或 presets 下的名字）；缺省表示自成一档。 */
  extends?: string
  /** 从基座里剔除的插件 id——补丁只能追加，想"减法"只能靠它。 */
  disable: string[]
  /** 本层追加的组合行。 */
  rows: unknown[]
}

/**
 * 读一个预设文件。两种形态都支持：
 *
 * 1. 裸数组（旧写法）：整份组合清单，等价于 `{ rows: [...] }`
 * 2. 对象：`{ extends: standard, disable: [id], patch: [...] }`——分层覆盖
 */
function readPresetFile(path: string): PresetFile {
  const document: unknown = parse(readFileSync(path, 'utf8'))
  if (Array.isArray(document)) return { disable: [], rows: document }
  if (!document || typeof document !== 'object') {
    throw new Error(`${path}: 预设必须是数组，或 { extends, disable, patch } 对象`)
  }
  const record = document as { extends?: unknown; disable?: unknown; patch?: unknown }
  const disable = Array.isArray(record.disable)
    ? record.disable.filter((item): item is string => typeof item === 'string')
    : []
  const rows = record.patch === undefined ? [] : record.patch
  if (!Array.isArray(rows)) throw new Error(`${path}: patch 必须是数组`)
  return {
    ...(typeof record.extends === 'string' ? { extends: record.extends } : {}),
    disable,
    rows,
  }
}

/** 按 id 从基座里剔除插件条目（`insert` 数组内的对象）。 */
function disableRows(rows: unknown[], disable: readonly string[]): unknown[] {
  if (!disable.length) return rows
  const drop = new Set(disable)
  const kept: unknown[] = []
  for (const row of rows) {
    const insert = (row as { insert?: unknown } | null)?.insert
    if (!Array.isArray(insert)) {
      kept.push(row)
      continue
    }
    const entries = insert.filter((entry) => {
      const id = (entry as { id?: unknown } | null)?.id
      return !(typeof id === 'string' && drop.has(id))
    })
    if (entries.length) kept.push({ ...(row as object), insert: entries })
  }
  return kept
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

async function runTurn(
  ctx: Context,
  agent: AgentHandle,
  input: string,
  options: { json?: boolean } = {},
): Promise<number> {
  const json = options.json === true
  let wroteText = false
  let code = 0
  for await (const event of ctx.agents.run(agent, input)) {
    // JSON 模式：一个事件一行 NDJSON，stdout 只放事件，人读的副产物全部让位
    if (json) process.stdout.write(`${JSON.stringify(event)}\n`)
    if (event.type === 'text-delta') {
      if (!json) {
        process.stdout.write(event.text)
        wroteText = true
      }
    } else if (event.type === 'tool-call') {
      if (!json) process.stderr.write(`[tool] ${event.toolCall.name}\n`)
    } else if (event.type === 'tool-result' && event.isError) {
      if (!json) process.stderr.write(`[tool error] ${event.content.split('\n')[0]}\n`)
    } else if (event.type === 'turn-end') {
      if (!json && wroteText) process.stdout.write('\n')
      if (event.reason === 'error') {
        if (!json) process.stderr.write(`dsh-mini: ${event.error}\n`)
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

  const preset = resolvePreset(args.preset ?? 'standard')
  const baseRows = preset.rows
  const patchRows = args.patch ? readPatchRows(resolve(process.cwd(), args.patch)) : []

  if (args.dumpConfig) {
    const layers = args.patch ? [{ label: args.patch, rows: patchRows }] : []
    process.stdout.write(dumpConfig({ label: preset.chain.join(' → '), rows: baseRows }, layers))
    return 0
  }

  const ctx = await mount()
  await insertRows(ctx, baseRows, preset.chain.join(' → '))
  if (args.patch) await insertRows(ctx, patchRows, args.patch)
  if (
    args.session &&
    !patchEntryNames([...baseRows, ...patchRows]).some((name) => name.endsWith('/session-jsonl'))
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

  if (args.json && !prompt.trim()) {
    process.stderr.write('dsh-mini: --json needs a prompt (or piped stdin); the TUI cannot emit NDJSON\n')
    return 1
  }

  if (prompt.trim()) {
    const onSigint = () => agent.cancel()
    process.on('SIGINT', onSigint)
    try {
      const code = await runTurn(ctx, agent, prompt.trim(), { json: args.json })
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
    presetChain: preset.chain.join(" → "),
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
