/**
 * Tool registry and execution pipeline. Tool packages register model-facing
 * definitions here; providers never appear in the model contract.
 *
 * @module dsh-mini/tools
 */

import type { Context } from 'cordis'
import type { ToolSchema } from '../../llm/llm/index.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tools'

/** Services required before this plugin activates. */
export const inject = ['systemPrompt']

declare module 'cordis' {
  interface Context {
    tools: ToolsService
  }
}

export interface ToolContext {
  signal?: AbortSignal
}

export interface ToolResult {
  content: string
  isError?: boolean
}

export interface ToolDefinition {
  name: string
  description: string
  /** JSON Schema describing the model-visible arguments. */
  parameters: Record<string, unknown>
  execute(args: Record<string, unknown>, context: ToolContext): ToolResult | Promise<ToolResult>
}

export interface ToolsService {
  /** Install a tool; the returned disposer removes it. */
  register(tool: ToolDefinition): () => void
  get(name: string): ToolDefinition | undefined
  list(): ToolDefinition[]
  /** Tool contracts projected for a model request. */
  schemas(): ToolSchema[]
  /** Validate and run a tool call; failures are returned, never thrown. */
  execute(name: string, args: unknown, context?: ToolContext): Promise<ToolResult>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function matchesType(type: string, value: unknown): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'integer':
      return Number.isInteger(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'array':
      return Array.isArray(value)
    case 'object':
      return isRecord(value)
    case 'null':
      return value === null
    default:
      return true
  }
}

/**
 * Validate a value against the JSON Schema subset used by this package.
 * Exported so tests can pin the trust-boundary behavior.
 */
export function validateArguments(
  schema: Record<string, unknown>,
  value: unknown,
  path = 'arguments',
): string[] {
  const issues: string[] = []
  const type = schema.type
  if (typeof type === 'string' && !matchesType(type, value)) {
    issues.push(`${path} must be ${type}`)
    return issues
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((item) => item === value)) {
    issues.push(`${path} must be one of: ${schema.enum.map(String).join(', ')}`)
  }
  if (type === 'object' && isRecord(value)) {
    const required = Array.isArray(schema.required) ? schema.required : []
    for (const key of required) {
      if (typeof key === 'string' && !(key in value)) issues.push(`${path}.${key} is required`)
    }
    const properties = isRecord(schema.properties) ? schema.properties : {}
    for (const [key, child] of Object.entries(properties)) {
      if (isRecord(child) && key in value) {
        issues.push(...validateArguments(child, value[key], `${path}.${key}`))
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in properties)) issues.push(`${path}.${key} is not allowed`)
      }
    }
  }
  if (type === 'array' && Array.isArray(value) && isRecord(schema.items)) {
    value.forEach((item, index) => {
      issues.push(...validateArguments(schema.items as Record<string, unknown>, item, `${path}[${index}]`))
    })
  }
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      issues.push(`${path} must be >= ${schema.minimum}`)
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      issues.push(`${path} must be <= ${schema.maximum}`)
    }
  }
  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
      issues.push(`${path} must have at least ${schema.minLength} characters`)
    }
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) {
      issues.push(`${path} must have at most ${schema.maxLength} characters`)
    }
  }
  return issues
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Register the tool registry.
 */
export function apply(ctx: Context): void {
  const registry = new Map<string, ToolDefinition>()

  ctx.provide('tools', {
    register(tool) {
      if (registry.has(tool.name)) throw new Error(`tool "${tool.name}" is already registered`)
      registry.set(tool.name, tool)
      return () => {
        if (registry.get(tool.name) === tool) registry.delete(tool.name)
      }
    },
    get(toolName) {
      return registry.get(toolName)
    },
    list() {
      return [...registry.values()]
    },
    schemas() {
      return [...registry.values()].map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      }))
    },
    async execute(toolName, rawArgs, context = {}) {
      const tool = registry.get(toolName)
      if (!tool) return { content: `Unknown tool "${toolName}".`, isError: true }

      let args = rawArgs
      if (typeof args === 'string') {
        try {
          args = JSON.parse(args)
        } catch (error) {
          return { content: `Invalid JSON arguments for "${toolName}": ${errorMessage(error)}`, isError: true }
        }
      }
      const issues = validateArguments(tool.parameters, args)
      if (issues.length) {
        return { content: `Invalid arguments for "${toolName}":\n${issues.join('\n')}`, isError: true }
      }

      try {
        return await tool.execute(args as Record<string, unknown>, context)
      } catch (error) {
        return { content: `Tool "${toolName}" failed: ${errorMessage(error)}`, isError: true }
      }
    },
  })
}
