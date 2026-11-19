import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from 'cordis'
import * as agent from '../src/core/agent/index.ts'
import * as agentLoop from '../src/core/agent-loop/index.ts'
import type { AgentEvent } from '../src/core/agent/index.ts'
import * as llm from '../src/llm/llm/index.ts'
import * as session from '../src/core/session/index.ts'
import * as systemPrompt from '../src/core/system-prompt/index.ts'
import * as tools from '../src/core/tools/index.ts'

async function harness(maxSteps = 8): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(session)
  await ctx.plugin(systemPrompt as any, { includeRuntimeContext: false })
  await ctx.plugin(llm)
  await ctx.plugin(tools)
  await ctx.plugin(agent)
  await ctx.plugin(agentLoop as any, { maxSteps })
  return ctx
}

async function collect(events: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  const result: AgentEvent[] = []
  for await (const event of events) result.push(event)
  return result
}

test('端到端：tool call 后写回结果并继续到最终回答', async () => {
  const ctx = await harness()
  const script: llm.StreamEvent[][] = [
    [
      { type: 'text-delta', text: 'let me check' },
      {
        type: 'tool-call',
        toolCall: { id: 'call_1', name: 'echo', arguments: '{"text":"hi"}' },
      },
      { type: 'finish', reason: 'tool-calls' },
    ],
    [
      { type: 'text-delta', text: 'done' },
      { type: 'finish', reason: 'stop' },
    ],
  ]
  let step = 0
  ctx.llm.register({
    name: 'fake',
    async *stream() {
      for (const event of script[step++] ?? []) yield event
    },
  })
  ctx.tools.register({
    name: 'echo',
    description: 'echo',
    parameters: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
    },
    execute(args) {
      return { content: String(args.text) }
    },
  })

  const handle = ctx.agents.create({ id: 'a1' })
  const events = await collect(ctx.agents.run(handle, 'hello'))

  assert.deepEqual(events, [
    { type: 'turn-start' },
    { type: 'text-delta', text: 'let me check' },
    { type: 'tool-call', toolCall: { id: 'call_1', name: 'echo', arguments: '{"text":"hi"}' } },
    { type: 'tool-result', toolCallId: 'call_1', name: 'echo', content: 'hi', isError: false },
    { type: 'text-delta', text: 'done' },
    { type: 'turn-end', reason: 'stop' },
  ])

  assert.deepEqual(ctx.sessions.messages(handle.session), [
    { role: 'user', content: 'hello' },
    {
      role: 'assistant',
      content: 'let me check',
      toolCalls: [{ id: 'call_1', name: 'echo', arguments: '{"text":"hi"}' }],
    },
    { role: 'tool', toolCallId: 'call_1', content: 'hi' },
    { role: 'assistant', content: 'done' },
  ])
})

test('达到 maxSteps 时以 max-steps 结束', async () => {
  const ctx = await harness(1)
  ctx.llm.register({
    name: 'fake',
    async *stream() {
      yield { type: 'tool-call', toolCall: { id: 'c', name: 'echo', arguments: '{}' } }
      yield { type: 'finish', reason: 'tool-calls' }
    },
  })
  ctx.tools.register({
    name: 'echo',
    description: 'echo',
    parameters: { type: 'object', properties: {} },
    execute() {
      return { content: 'ok' }
    },
  })

  const handle = ctx.agents.create()
  const events = await collect(ctx.agents.run(handle, 'loop'))
  assert.deepEqual(events.at(-1), { type: 'turn-end', reason: 'max-steps' })
})

test('cancel 将当前 turn 标记为 aborted', async () => {
  const ctx = await harness()
  ctx.llm.register({
    name: 'slow',
    async *stream(request) {
      yield { type: 'text-delta', text: 'starting' }
      if (request.signal?.aborted) throw new Error('aborted')
      await new Promise<void>((_resolve, reject) => {
        request.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
    },
  })

  const handle = ctx.agents.create()
  const events: AgentEvent[] = []
  const run = (async () => {
    for await (const event of ctx.agents.run(handle, 'wait')) {
      events.push(event)
      if (event.type === 'text-delta') handle.cancel()
    }
  })()
  await run

  assert.deepEqual(events.at(-1), { type: 'turn-end', reason: 'aborted' })
})

test('turn-end 带 contextTokens：取最后一步的 promptTokens，而非各步之和', async () => {
  const ctx = await harness()
  const script: llm.StreamEvent[][] = [
    [
      { type: 'usage', usage: { promptTokens: 100, completionTokens: 10 } },
      { type: 'tool-call', toolCall: { id: 'c1', name: 'echo', arguments: '{"text":"x"}' } },
      { type: 'finish', reason: 'tool-calls' },
    ],
    [
      { type: 'usage', usage: { promptTokens: 180, completionTokens: 12 } },
      { type: 'text-delta', text: 'ok' },
      { type: 'finish', reason: 'stop' },
    ],
  ]
  let step = 0
  ctx.llm.register({
    name: 'fake',
    async *stream() {
      for (const event of script[step++] ?? []) yield event
    },
  })
  ctx.tools.register({
    name: 'echo',
    description: 'echo',
    parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    execute(args) {
      return { content: String(args.text) }
    },
  })

  const handle = ctx.agents.create({ id: 'ctx1' })
  const events = await collect(ctx.agents.run(handle, 'hi'))
  const end = events[events.length - 1]
  if (!end || end.type !== 'turn-end') throw new Error('expected turn-end')
  assert.equal(end.contextTokens, 180, '上下文取最后一步')
  assert.equal(end.usage?.promptTokens, 280, 'usage 仍是各步累加')
})
