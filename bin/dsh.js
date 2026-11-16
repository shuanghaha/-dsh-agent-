#!/usr/bin/env node
/**
 * dsh 全局命令入口。
 *
 * tsx 要求以 --import 方式加载（programmatic register 被拒绝），因此这里 spawn
 * 一个子进程：node --import tsx/esm src/cli/bin.ts，stdio 继承、退出码转发。
 * cwd 固定为 package root（保证 tsx 解析与 .local 语义一致）。
 */
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const packageRoot = join(here, '..')
const entry = join(packageRoot, 'src', 'cli', 'bin.ts')

const child = spawn(
  process.execPath,
  ['--import', 'tsx/esm', entry, ...process.argv.slice(2)],
  { stdio: 'inherit', cwd: packageRoot, env: process.env },
)

child.on('exit', (code, signal) => {
  if (signal) process.exitCode = 130
  else process.exitCode = code ?? 0
})
