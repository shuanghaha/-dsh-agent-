import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from 'cordis'
import * as session from '../src/core/session/index.ts'
import * as agent from '../src/core/agent/index.ts'
import * as agentLoop from '../src/core/agent-loop/index.ts'
import * as tools from '../src/core/tools/index.ts'
import * as systemPrompt from '../src/core/system-prompt/index.ts'
import * as llm from '../src/llm/llm/index.ts'
import * as llm from '../src/llm/llm/index.ts'
import * as toolTask from '../src/core/tool-task/index.ts'
import type { LlmAdapter, StreamEvent, StreamRequest } from '../src/llm/llm/index.ts'

/**
 * 假模型：
 * - 用户消息含 SPAWN（且没有工具结果）→ 派 task("plain inner")
 * - 用户消息含 NESTED（且没有工具结果）→ 派 task("NESTED inner")
 * - 其余情况 → 回复 `done: <最后一条用户消息>`
 */
function fakeLlm(): LlmAdapter {
  return {
    name: 'fake',
    async *stream(request: StreamRequest): AsyncGenerator<StreamEvent> {
      const toolCount = request.messages.filter((m) => m.role === 'tool').length
      const lastUser = [...request.messages].reverse().find((m) => m.role === 'user')
      const text = String(lastUser?.content ?? '')
      if (toolCount === 0 && text.includes('SPAWN')) {
        yield { type: 'tool-call', toolCall: { id: 'c1', name: 'task', arguments: JSON.stringify({ task: 'plain inner' }) } }
        yield { type: 'finish', reason: 'tool-calls' }
        return
      }
      if (toolCount === 0 && text.includes('NESTED')) {
        yield { type: 'tool-call', toolCall: { id: 'c2', name: 'task', arguments: JSON.stringify({ task: 'NESTED inner' }) } }
        yield { type: 'finish', reason: 'tool-calls' }
        return
      }
      yield { type: 'text-delta', text: `done: ${text}` }
      yield { type: 'finish', reason: 'stop' }
    },
  }
}

async function setup() {
  const ctx = new Context()
  await ctx.plugin(session)
  await ctx.plugin(systemPrompt)
  await ctx.plugin(llm)
  await ctx.plugin(tools)
  await ctx.plugin(agent)
  await ctx.plugin(agentLoop, { maxSteps: 8 })
  await ctx.plugin(toolTask, { maxDepth: 1 })
  ctx.llm.register(fakeLlm())
  return ctx
}

async function runAndCollect(ctx: Context, input: string) {
  const handle = ctx.agents.create()
  const events: unknown[] = []
  let finalText = ''
  for await (const event of ctx.agents.run(handle, input)) {
    events.push(event)
    if (event.type === 'turn-end') {
      const messages = ctx.sessions.messages(handle.session)
      finalText = [...messages].reverse().find((m) => m.role === 'assistant')?.content ?? ''
    }
  }
  return { events, finalText }
}

test('task 工具 spawn 子代理，返回其最终回答', async () => {
  const ctx = await setup()
  const { events, finalText } = await runAndCollect(ctx, 'SPAWN hello')
  // 主代理收到 tool-result（isError false），内容是子代理的回答
  const toolResult = events.find((e) => (e as { type: string }).type === 'tool-result') as {
    content: string
    isError: boolean
  }
  assert.ok(toolResult)
  assert.equal(toolResult.isError, false)
  assert.equal(toolResult.content, 'done: plain inner')
  assert.equal(finalText, 'done: SPAWN hello')
})

test('深度守卫：子代理不能再派生子代理（agent 总数不超过 主+子）', async () => {
  const ctx = await setup()
  const { finalText } = await runAndCollect(ctx, 'NESTED start')
  // 嵌套拒绝发生在子代理内部（被 task 抽象掉），主事件流看不到 isError；
  // 守卫生效的可观察结果是：只存在 主代理 + 一个子代理，不会出现孙代理
  assert.equal(ctx.agents.list().length, 2, '应只有主代理和一个子代理')
  assert.equal(finalText, 'done: NESTED start')
})

test('task 描述为空时返回错误结果', async () => {
  const ctx = await setup()
  // 直接拿工具对象单测 execute
  const tool = ctx.tools.get('task')
  assert.ok(tool)
  const result = await tool.execute({ task: '   ' }, {})
  assert.equal(result.isError, true)
  assert.match(result.content, /non-empty/)
})

test('没有注册 driver 时 task 返回失败而不是抛异常', async () => {
  const ctx = new Context()
  await ctx.plugin(session)
  await ctx.plugin(systemPrompt)
  await ctx.plugin(agent)
  await ctx.plugin(tools)
  await ctx.plugin(toolTask, { maxDepth: 1 })
  const tool = ctx.tools.get('task')
  assert.ok(tool)
  const result = await tool.execute({ task: 'anything' }, { depth: 1 })
  assert.equal(result.isError, true)
  assert.match(result.content, /no agent driver registered/)
})
