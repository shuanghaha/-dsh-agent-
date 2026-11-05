/**
 * Model adapter registry: installs `ctx.llm` and selects adapters.
 *
 * @module dsh-mini/llm
 */

import type { Context } from 'cordis'
import type { LlmAdapter } from './types.ts'

export * from './types.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'llm'

/** Services required before this plugin activates. */
export const inject: string[] = []

/**
 * Register the model adapter registry.
 */
export function apply(ctx: Context): void {
  const registry = new Map<string, LlmAdapter>()

  ctx.provide('llm', {
    register(adapter) {
      if (registry.has(adapter.name)) {
        throw new Error(`LLM adapter "${adapter.name}" is already registered`)
      }
      registry.set(adapter.name, adapter)
      return () => {
        if (registry.get(adapter.name) === adapter) registry.delete(adapter.name)
      }
    },
    adapters() {
      return [...registry.keys()]
    },
    stream(request, options) {
      const selected = options?.adapter ?? registry.keys().next().value
      const adapter = selected === undefined ? undefined : registry.get(selected)
      if (!adapter) {
        const available = [...registry.keys()]
        throw new Error(
          available.length
            ? `unknown LLM adapter "${selected}"; available: ${available.join(', ')}`
            : 'no LLM adapter registered; configure one such as dsh-mini/llm-deepseek',
        )
      }
      return adapter.stream(request)
    },
  })
}
