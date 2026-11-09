import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile, appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Context } from 'cordis'
import * as session from '../src/core/session/index.ts'
import * as sessionJsonl from '../src/core/session/jsonl.ts'

async function mount(dir: string): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(session)
  await ctx.plugin(sessionJsonl as any, { dir })
  return ctx
}

test('JSONL provider 持久化并重载 session 事件', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-jsonl-'))
  try {
    const ctx = await mount(dir)
    const store = ctx.sessions.create('demo/1')
    ctx.sessions.append(store, session.EventTypes.userMessage, { text: 'hi' })
    ctx.sessions.append(store, session.EventTypes.assistantMessage, { text: 'hello' })
    await ctx.sessions.flush()

    const file = join(dir, 'demo%2F1.jsonl')
    const lines = (await readFile(file, 'utf8')).trim().split('\n')
    assert.equal(lines.length, 2)
    assert.deepEqual(JSON.parse(lines[0]!), { seq: 1, time: JSON.parse(lines[0]!).time, type: 'user/message', data: { text: 'hi' } })

    const restored = await mount(dir)
    const loaded = restored.sessions.get('demo/1')
    assert.ok(loaded)
    assert.deepEqual(restored.sessions.messages(loaded), [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello' },
    ])

    // A corrupt line is kept on disk but skipped during replay.
    await appendFile(file, 'not json\n', 'utf8')
    const third = await mount(dir)
    const again = third.sessions.get('demo/1')
    assert.ok(again)
    assert.equal(again.events.length, 2)

    third.sessions.append(again, session.EventTypes.userMessage, { text: 'again' })
    await third.sessions.flush()
    const fourth = await mount(dir)
    const final = fourth.sessions.get('demo/1')
    assert.ok(final)
    assert.equal(final.events.length, 3)
    assert.deepEqual(
      final.events.map((event) => event.seq),
      [1, 2, 3],
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('JSONL provider 忽略空目录与空文件', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-jsonl-'))
  try {
    await writeFile(join(dir, 'empty.jsonl'), '\n', 'utf8')
    const ctx = await mount(dir)
    assert.deepEqual(ctx.sessions.list(), [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('并发 append 保持事件顺序（回归：曾因 ensureDir 竞态导致顺序颠倒）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-jsonl-order-'))
  try {
    const ctx = await mount(dir)
    const store = ctx.sessions.create('order/1')
    // 连续 append 不等待，全部并发落盘
    for (let i = 0; i < 20; i++) {
      ctx.sessions.append(store, session.EventTypes.userMessage, { text: `m${i}` })
    }
    await ctx.sessions.flush()

    const lines = (await readFile(join(dir, 'order%2F1.jsonl'), 'utf8')).trim().split('\n')
    assert.equal(lines.length, 20)
    const seqs = lines.map((line) => (JSON.parse(line) as { seq: number }).seq)
    assert.deepEqual(seqs, Array.from({ length: 20 }, (_, i) => i + 1), '事件必须按 seq 顺序落盘')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
