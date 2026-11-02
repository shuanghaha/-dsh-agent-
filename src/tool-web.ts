/**
 * Model-facing web tools over `ctx.web`. This package owns the `web_search` and
 * `web_fetch` schemas, validation, result formatting, prompt guidance, and
 * presentation, never a concrete provider.
 *
 * Planned modules: `search.ts`, `fetch.ts`, `format.ts`.
 * @module dsh-mini/tool-web
 */

import type { Context } from 'cordis'
import z from 'schemastery'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tool-web'

/** Services required before this plugin activates. */
export const inject = ['tools', 'web', 'systemPrompt']

export interface Config {
  /** Register `web_search`. */
  search?: boolean
  /** Register `web_fetch`. */
  fetch?: boolean
  /** Maximum sources returned by one search call. */
  searchMaxResults?: number
  /** Cooperative timeout budget for `web_search`. */
  searchTimeoutMs?: number
  /** Cooperative timeout budget for `web_fetch`. */
  fetchTimeoutMs?: number
  /** Maximum characters returned by one fetch call. */
  fetchMaxOutputChars?: number
}

/** Configuration schema used by the Cordis loader. */
export const Config = z.object({
  search: z.boolean().default(true),
  fetch: z.boolean().default(true),
  searchMaxResults: z.number().default(8),
  searchTimeoutMs: z.number().default(30_000),
  fetchTimeoutMs: z.number().default(30_000),
  fetchMaxOutputChars: z.number().default(200_000),
})

/**
 * Register this plugin's contributions.
 * TODO(phase 4): implement the behavior described in the module documentation.
 */
export function apply(_ctx: Context, _config: Config): void {
  // Intentionally empty in the skeleton.
}
