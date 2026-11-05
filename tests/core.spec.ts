import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from 'cordis'
import * as llm from '../src/llm/llm/index.ts'
import { createAdapter, type ResolvedConfig } from '../src/llm/llm-deepseek/index.ts'
import * as session from '../src/core/session/index.ts'
import * as systemPrompt from '../src/core/system-prompt/index.ts'
import * as tools from '../src/core/tools/index.ts'

async function mount(...plugins: any[]): Promise<Context> {
  const ctx = new Context()
  for (const plugin of plugins) await ctx.plugin(plugin)
  return ctx
}

test('session 从事件日志派生模型消息', async () => {
  const ctx = await mount(session)
  const store = ctx.sessions.create('s1')
  const call = { id: 'call_1', name: 'read', arguments: '{"path":"a.txt"}' }
  ctx.sessions.append(store, session.EventTypes.userMessage, { text: 'hi' })
  ctx.sessions.append(store, session.EventTypes.assistantMessage, { text: 'reading', toolCalls: [call] })
  ctx.sessions.append(store, session.EventTypes.toolResult, {
    toolCallId: 'call_1',
    name: 'read',
    content: 'body',
    isError: false,
  })

  assert.deepEqual(ctx.sessions.messages(store), [
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: 'reading', toolCalls: [call] },
    { role: 'tool', toolCallId: 'call_1', content: 'body' },
  ])
  assert.equal(store.events.length, 3)
  assert.deepEqual(
    store.events.map((event) => event.seq),
    [1, 2, 3],
  )
  const replayed = JSON.parse(JSON.stringify(store.events)) as session.SessionEvent[]
  assert.deepEqual(session.deriveMessages(replayed), ctx.sessions.messages(store))
})

test('system prompt 按 persona、section、runtime 顺序组装', async () => {
  const ctx = await mount()
  await ctx.plugin(systemPrompt as any, { persona: 'persona', includeRuntimeContext: false })
  const dispose = ctx.systemPrompt.section('section')
  assert.equal(ctx.systemPrompt.assemble(), 'persona\n\nsection')
  dispose()
  assert.equal(ctx.systemPrompt.assemble(), 'persona')
})

test('tools 投影 schema、校验参数并隔离失败', async () => {
  const ctx = await mount()
  await ctx.plugin(systemPrompt as any, { includeRuntimeContext: false })
  await ctx.plugin(tools)

  const dispose = ctx.tools.register({
    name: 'echo',
    description: 'echo text',
    parameters: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
      additionalProperties: false,
    },
    execute(args) {
      if (args.text === 'boom') throw new Error('exploded')
      return { content: String(args.text) }
    },
  })

  assert.deepEqual(ctx.tools.schemas(), [
    {
      name: 'echo',
      description: 'echo text',
      parameters: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
        additionalProperties: false,
      },
    },
  ])
  assert.deepEqual(await ctx.tools.execute('echo', { text: 'ok' }), { content: 'ok' })

  const missing = await ctx.tools.execute('echo', {})
  assert.equal(missing.isError, true)
  assert.match(missing.content, /text is required/)

  const unknown = await ctx.tools.execute('nope', {})
  assert.equal(unknown.isError, true)

  const thrown = await ctx.tools.execute('echo', { text: 'boom' })
  assert.deepEqual(thrown, { content: 'Tool "echo" failed: exploded', isError: true })

  dispose()
  assert.deepEqual(ctx.tools.list(), [])
})

test('llm registry 在无 adapter 时给出诊断', async () => {
  const ctx = await mount(llm)
  assert.throws(() => ctx.llm.stream({ messages: [] }), /no LLM adapter registered/)
})

test('deepseek adapter 解析分片的 SSE 文本与 tool call', async () => {
  const previousKey = process.env.DSH_TEST_KEY
  const previousFetch = globalThis.fetch
  process.env.DSH_TEST_KEY = 'test-key'
  try {
    const frames = [
      'data: {"choices":[{"delta":{"content":"Hel',
      'lo"}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"re',
      'ad","arguments":"{\\"path\\":"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"a.txt\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ]
    globalThis.fetch = (async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            const encoder = new TextEncoder()
            for (const frame of frames) controller.enqueue(encoder.encode(frame))
            controller.close()
          },
        }),
        { status: 200 },
      )) as unknown as typeof fetch

    const config: ResolvedConfig = {
      apiKeyEnv: 'DSH_TEST_KEY',
      baseUrl: 'https://example.test',
      model: 'test-model',
      maxOutputTokens: 128,
      streamIdleTimeoutMs: 5_000,
    }
    const events: llm.StreamEvent[] = []
    for await (const event of createAdapter(config).stream({
      messages: [{ role: 'user', content: 'read a.txt' }],
    })) {
      events.push(event)
    }

    assert.deepEqual(events, [
      { type: 'text-delta', text: 'Hello' },
      { type: 'tool-call', toolCall: { id: 'call_1', name: 'read', arguments: '{"path":"a.txt"}' } },
      { type: 'finish', reason: 'tool-calls' },
    ])
  } finally {
    globalThis.fetch = previousFetch
    if (previousKey === undefined) delete process.env.DSH_TEST_KEY
    else process.env.DSH_TEST_KEY = previousKey
  }
})

test('deepseek adapter 缺少 API key 时拒绝请求', async () => {
  const config: ResolvedConfig = {
    apiKeyEnv: 'DSH_MISSING_KEY',
    baseUrl: 'https://example.test',
    model: 'test-model',
    maxOutputTokens: 128,
    streamIdleTimeoutMs: 5_000,
  }
  delete process.env.DSH_MISSING_KEY
  await assert.rejects(async () => {
    for await (const _event of createAdapter(config).stream({ messages: [] })) {
      // drain
    }
  }, /Missing API key/)
})
