/**
 * Web capability seam: search and fetch requests over interchangeable
 * providers, with one selection and error policy.
 *
 * Planned service: `ctx.web`
 * Planned modules: `types.ts` (requests, results, WebError), `registry.ts`,
 * `selection.ts`, `events.ts`.
 * @module dsh-mini/web
 */

import type { Context } from 'cordis'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web'

/** Services required before this plugin activates. */
export const inject: string[] = []

/**
 * Register the web service.
 * TODO(phase 4): provide `ctx.web` with `search()`, `fetch()`, and provider
 * readiness checks.
 */
export function apply(_ctx: Context): void {
  // Intentionally empty in the skeleton.
}
