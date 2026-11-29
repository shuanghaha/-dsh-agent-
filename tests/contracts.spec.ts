import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from 'cordis'
import * as fs from '../src/fs/fs/index.ts'
import * as systemPrompt from '../src/core/system-prompt/index.ts'
import * as toolFs from '../src/fs/tool-fs/index.ts'
import * as toolWeb from '../src/web/tool-web/index.ts'
import * as tools from '../src/core/tools/index.ts'
import * as web from '../src/web/web/index.ts'
import * as searchBackend from '../src/web/web-search-backend/index.ts'

/** Compare the model-facing contract without prompt wording. */
function shape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shape)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== 'description')
        .map(([key, child]) => [key, shape(child)]),
    )
  }
  return value
}

test('tool schema 契约保持稳定', async () => {
  const ctx = new Context()
  await ctx.plugin(systemPrompt as any, { includeRuntimeContext: false })
  await ctx.plugin(tools)
  await ctx.plugin(fs)
  await ctx.plugin(toolFs as any)
  await ctx.plugin(searchBackend as any)
  await ctx.plugin(web)
  await ctx.plugin(toolWeb as any)

  assert.deepEqual(
    ctx.tools.schemas().map((schema) => shape(schema)),
    [
      {
        name: 'read',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            offset: { type: 'integer', minimum: 1 },
            limit: { type: 'integer', minimum: 1 },
          },
          required: ['path'],
          additionalProperties: false,
        },
      },
      {
        name: 'write',
        parameters: {
          type: 'object',
          properties: { path: { type: 'string' }, content: { type: 'string' } },
          required: ['path', 'content'],
          additionalProperties: false,
        },
      },
      {
        name: 'edit',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            oldText: { type: 'string' },
            newText: { type: 'string' },
          },
          required: ['path', 'oldText', 'newText'],
          additionalProperties: false,
        },
      },
      {
        name: 'web_search',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', minLength: 1 },
            max_results: { type: 'integer', minimum: 1 },
          },
          required: ['query'],
          additionalProperties: false,
        },
      },
      {
        name: 'web_fetch',
        parameters: {
          type: 'object',
          properties: { url: { type: 'string', minLength: 1 } },
          required: ['url'],
          additionalProperties: false,
        },
      },
    ],
  )
})
