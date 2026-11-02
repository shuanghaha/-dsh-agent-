#!/usr/bin/env node
/**
 * `dsh-mini` launcher.
 *
 * Planned flow:
 * 1. Resolve the bundle patch declared by this package's `dshMini.bundle.patch`.
 * 2. Create a Cordis `Context` and mount the loader and include plugins.
 * 3. Apply the bundle patch, then any user overlay (Phase 5).
 * 4. Start an interactive REPL or run the prompt passed on argv.
 *
 * @module dsh-mini/bin
 * TODO(phase 5): implement the loader bootstrap.
 */

console.error('dsh-mini: runtime is not implemented yet (skeleton only)')
process.exitCode = 1

export {}
