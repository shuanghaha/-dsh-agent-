/**
 * Model-facing filesystem tools over `ctx.fs`: `read`, `write`, and `edit`.
 * This package owns schemas, validation, formatting, and prompt guidance,
 * never a concrete filesystem provider.
 *
 * @module dsh-mini/tool-fs
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import type { ToolDefinition } from '../../core/tools/index.ts'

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

function readTool(ctx: Context, readMaxBytes: number, readMaxLines: number): ToolDefinition {
  return {
    name: 'read',
    description: 'Read a text file from the workspace and return numbered lines.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative file path.' },
        offset: { type: 'integer', minimum: 1, description: '1-based first line to return.' },
        limit: { type: 'integer', minimum: 1, description: 'Maximum number of lines to return.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    async execute(args) {
      const path = String(args.path)
      const offset = typeof args.offset === 'number' ? args.offset : 1
      const limit = typeof args.limit === 'number' ? args.limit : readMaxLines
      const result = await ctx.fs.read(path, { maxBytes: readMaxBytes })
      const lines = result.content.split('\n')
      const start = Math.max(0, offset - 1)
      const selected = lines.slice(start, start + limit)
      const body = selected
        .map((line, index) => `${String(start + index + 1).padStart(6)}\t${line}`)
        .join('\n')
      const notes: string[] = []
      if (result.truncated) notes.push(`file truncated at ${readMaxBytes} bytes`)
      if (start + selected.length < lines.length) {
        notes.push(`showing lines ${start + 1}-${start + selected.length} of ${lines.length}`)
      }
      return { content: notes.length ? `${body}\n\n(${notes.join('; ')})` : body }
    },
  }
}

function writeTool(ctx: Context): ToolDefinition {
  return {
    name: 'write',
    description: 'Create or overwrite a text file in the workspace.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative file path.' },
        content: { type: 'string', description: 'Full file content to write.' },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
    async execute(args) {
      const path = String(args.path)
      const content = String(args.content)
      await ctx.fs.write(path, content)
      return { content: `Wrote ${Buffer.byteLength(content)} bytes to ${path}.` }
    },
  }
}

function editTool(ctx: Context): ToolDefinition {
  return {
    name: 'edit',
    description: 'Replace exactly one occurrence of oldText in a workspace file.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative file path.' },
        oldText: { type: 'string', description: 'Exact text to replace; must occur once.' },
        newText: { type: 'string', description: 'Replacement text.' },
      },
      required: ['path', 'oldText', 'newText'],
      additionalProperties: false,
    },
    async execute(args) {
      const path = String(args.path)
      const oldText = String(args.oldText)
      const newText = String(args.newText)
      if (!oldText) throw new Error('oldText must not be empty')
      const result = await ctx.fs.read(path)
      if (result.truncated) throw new Error(`${path} is too large to edit safely; use write instead`)
      const first = result.content.indexOf(oldText)
      if (first < 0) throw new Error(`oldText was not found in ${path}`)
      if (result.content.indexOf(oldText, first + oldText.length) >= 0) {
        throw new Error(`oldText occurs more than once in ${path}; include more context`)
      }
      await ctx.fs.write(path, result.content.slice(0, first) + newText + result.content.slice(first + oldText.length))
      return { content: `Edited ${path}.` }
    },
  }
}

/**
 * Register this plugin's contributions.
 */
export function apply(ctx: Context, config: Config): void {
  const enabled = {
    read: config.read ?? true,
    write: config.write ?? true,
    edit: config.edit ?? true,
  }
  const readMaxBytes = config.readMaxBytes ?? 200_000
  const readMaxLines = config.readMaxLines ?? 2_000

  const definitions: ToolDefinition[] = []
  if (enabled.read) definitions.push(readTool(ctx, readMaxBytes, readMaxLines))
  if (enabled.write) definitions.push(writeTool(ctx))
  if (enabled.edit) definitions.push(editTool(ctx))

  for (const definition of definitions) {
    ctx.effect(() => ctx.tools.register(definition))
  }

  const guidance = [
    '# Workspace files',
    'Paths are relative to the workspace root; the root itself is not addressable.',
    enabled.read && '- `read`: read a text file with numbered lines. Use `offset`/`limit` for large files.',
    enabled.write && '- `write`: create or overwrite a file with the full content.',
    enabled.edit && '- `edit`: replace one unique occurrence of `oldText`; include enough context to make it unique.',
    'Read a file before editing it. Do not assume content that was not read.',
  ]
    .filter(Boolean)
    .join('\n')
  ctx.effect(() => ctx.systemPrompt.section(guidance))
}
