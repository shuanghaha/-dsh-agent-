/**
 * Session capability seam: the append-only event log from which every model
 * request is reconstructed.
 *
 * Planned service: `ctx.sessions`
 * Planned modules: `events.ts` (durable event map), `store.ts` (in-memory
 * store), `derive.ts` (model-history projection).
 * @module dsh-mini/session
 */

import type { Context } from 'cordis'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'session'

/** Services required before this plugin activates. */
export const inject: string[] = []

/**
 * Register the session service.
 * TODO(phase 1): provide `ctx.sessions` with an in-memory event store.
 */
export function apply(_ctx: Context): void {
  // Intentionally empty in the skeleton.
}
