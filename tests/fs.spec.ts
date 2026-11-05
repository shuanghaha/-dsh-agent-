import assert from 'node:assert/strict'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Context } from 'cordis'
import * as fs from '../src/fs/fs/index.ts'
import * as fsLocal from '../src/fs/fs-local/index.ts'
import { createProvider } from '../src/fs/fs-local/index.ts'
import * as systemPrompt from '../src/core/system-prompt/index.ts'
import * as toolFs from '../src/fs/tool-fs/index.ts'
import * as tools from '../src/core/tools/index.ts'

async function tempRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'dsh-fs-'))
}

test('fs-local 读取、写穿目录并拒绝越界路径', async () => {
  const root = await tempRoot()
  try {
    const provider = createProvider({ root, maxReadBytes: 5 })
    await writeFile(join(root, 'hello.txt'), 'hello world')

    const result = await provider.read('hello.txt')
    assert.equal(result.content, 'hello')
    assert.equal(result.truncated, true)
    assert.equal(result.size, 11)

    await provider.write('nested/dir/file.txt', 'ok')
    assert.equal((await provider.read('nested/dir/file.txt')).content, 'ok')
    assert.deepEqual((await provider.readdir('nested/dir')).sort(), ['file.txt'])

    await assert.rejects(provider.read('../outside.txt'), /escapes workspace root/)
    await assert.rejects(provider.read('/etc/passwd'), /escapes workspace root/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('fs-local 拒绝 symlink 逃逸', async () => {
  const root = await tempRoot()
  const outside = await tempRoot()
  try {
    await writeFile(join(outside, 'secret.txt'), 'secret')
    await symlink(join(outside, 'secret.txt'), join(root, 'link.txt'))
    const provider = createProvider({ root, maxReadBytes: 200_000 })
    await assert.rejects(provider.read('link.txt'), /escapes workspace root/)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test('fs-local 检测 UTF-16LE BOM', async () => {
  const root = await tempRoot()
  try {
    await writeFile(join(root, 'utf16.txt'), Buffer.from([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00]))
    const provider = createProvider({ root, maxReadBytes: 200_000 })
    const result = await provider.read('utf16.txt')
    assert.equal(result.content, 'hi')
    assert.equal(result.encoding, 'utf-16le')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('tool-fs 的 read/write/edit 走 ctx.fs 并回写 session 之外的结果', async () => {
  const root = await tempRoot()
  try {
    const ctx = new Context()
    await ctx.plugin(fs)
    await ctx.plugin(fsLocal as any, { root, maxReadBytes: 200_000 })
    await ctx.plugin(systemPrompt as any, { includeRuntimeContext: false })
    await ctx.plugin(tools)
    await ctx.plugin(toolFs as any, { readMaxBytes: 200_000, readMaxLines: 2_000 })

    assert.deepEqual(
      ctx.tools.list().map((tool) => tool.name),
      ['read', 'write', 'edit'],
    )

    const write = await ctx.tools.execute('write', { path: 'note.txt', content: 'alpha\nbeta\n' })
    assert.equal(write.isError, undefined)
    assert.match(write.content, /Wrote 11 bytes/)

    const read = await ctx.tools.execute('read', { path: 'note.txt' })
    assert.match(read.content, /1\talpha/)
    assert.match(read.content, /2\tbeta/)

    const edit = await ctx.tools.execute('edit', { path: 'note.txt', oldText: 'beta', newText: 'gamma' })
    assert.equal(edit.isError, undefined)
    assert.match((await ctx.fs.read('note.txt')).content, /gamma/)

    const duplicate = await ctx.tools.execute('edit', { path: 'note.txt', oldText: 'a', newText: 'z' })
    assert.equal(duplicate.isError, true)
    assert.match(duplicate.content, /occurs more than once/)

    const escaped = await ctx.tools.execute('read', { path: '../x' })
    assert.equal(escaped.isError, true)
    assert.match(escaped.content, /escapes workspace root/)

    const paged = await ctx.tools.execute('read', { path: 'note.txt', offset: 2, limit: 1 })
    assert.match(paged.content, /2\tgamma/)
    assert.doesNotMatch(paged.content, /1\talpha/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
