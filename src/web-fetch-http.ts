/**
 * Anonymous HTTP(S) fetch provider. The implementation will reject loopback and
 * private-network destinations unless `allowPrivateHosts` is enabled, and will
 * label every returned page as untrusted external content.
 *
 * Planned modules: `provider.ts`, `network-policy.ts`, `html-to-text.ts`.
 * @module dsh-mini/web-fetch-http
 */

import type { Context } from 'cordis'
import z from 'schemastery'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-fetch-http'

/** Services required before this plugin activates. */
export const inject = ['web']

export interface Config {
  /** Request timeout budget. */
  timeoutMs?: number
  /** Maximum response body bytes read before truncation. */
  maxBodyBytes?: number
  /** Maximum characters converted and returned to the tool. */
  maxOutputChars?: number
  /** Allow requests to loopback and private-network hosts. */
  allowPrivateHosts?: boolean
}

/** Configuration schema used by the Cordis loader. */
export const Config = z.object({
  timeoutMs: z.number().default(30_000),
  maxBodyBytes: z.number().default(2_000_000),
  maxOutputChars: z.number().default(200_000),
  allowPrivateHosts: z.boolean().default(false),
})

/**
 * Register this plugin's contributions.
 * TODO(phase 4): implement the behavior described in the module documentation.
 */
export function apply(_ctx: Context, _config: Config): void {
  // Intentionally empty in the skeleton.
}
