/**
 * System-prompt service: ordered text sections, runtime context, and the tool
 * schemas a step admits.
 *
 * @module dsh-mini/system-prompt
 */

import type { Context } from 'cordis'
import z from 'schemastery'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'system-prompt'

/** Services required before this plugin activates. */
export const inject: string[] = []

declare module 'cordis' {
  interface Context {
    systemPrompt: SystemPromptService
  }
}

export interface Config {
  /** Persona text prepended to every system prompt. */
  persona?: string
  /** Include working directory and platform facts in the system prompt. */
  includeRuntimeContext?: boolean
}

/** Configuration schema used by the Cordis loader. */
export const Config = z.object({
  persona: z.string().default('You are a helpful assistant.'),
  includeRuntimeContext: z.boolean().default(true),
})

export interface SystemPromptService {
  /** Append a section; the returned disposer removes it. */
  section(content: string): () => void
  /** Compose persona, sections, and runtime facts in registration order. */
  assemble(): string
}

function runtimeContext(): string {
  return [
    '<runtime>',
    `Working directory: ${process.cwd()}`,
    `Platform: ${process.platform}`,
    `Node: ${process.version}`,
    '</runtime>',
  ].join('\n')
}

/**
 * Register this plugin's contributions.
 */
export function apply(ctx: Context, config: Config): void {
  const sections: string[] = []
  const persona = config.persona ?? 'You are a helpful assistant.'
  const includeRuntimeContext = config.includeRuntimeContext ?? true

  ctx.provide('systemPrompt', {
    section(content) {
      sections.push(content)
      return () => {
        const index = sections.lastIndexOf(content)
        if (index >= 0) sections.splice(index, 1)
      }
    },
    assemble() {
      const parts = [persona, ...sections]
      if (includeRuntimeContext) parts.push(runtimeContext())
      return parts.filter(Boolean).join('\n\n')
    },
  })
}
