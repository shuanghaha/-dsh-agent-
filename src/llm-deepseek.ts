/**
 * DeepSeek model adapter. Reads the API key from the environment at activation
 * time and registers a streaming adapter on `ctx.llm`.
 *
 * Planned modules: `adapter.ts`, `stream.ts`, `wire.ts`.
 * @module dsh-mini/llm-deepseek
 */

import type { Context } from 'cordis'
import z from 'schemastery'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'llm-deepseek'

/** Services required before this plugin activates. */
export const inject = ['llm']

export interface Config {
  /** Environment variable that holds the API key. */
  apiKeyEnv?: string
  /** OpenAI-compatible API base URL. */
  baseUrl?: string
  /** Default model id for agents without an explicit selection. */
  model?: string
  /** Maximum output tokens per request. */
  maxOutputTokens?: number
  /** Abort a stream that stays idle for this long. */
  streamIdleTimeoutMs?: number
}

/** Configuration schema used by the Cordis loader. */
export const Config = z.object({
  apiKeyEnv: z.string().default('DEEPSEEK_API_KEY'),
  baseUrl: z.string().default('https://api.deepseek.com'),
  model: z.string().default('deepseek-chat'),
  maxOutputTokens: z.number().default(8192),
  streamIdleTimeoutMs: z.number().default(120_000),
})

/**
 * Register this plugin's contributions.
 * TODO(phase 1): implement the behavior described in the module documentation.
 */
export function apply(_ctx: Context, _config: Config): void {
  // Intentionally empty in the skeleton.
}
