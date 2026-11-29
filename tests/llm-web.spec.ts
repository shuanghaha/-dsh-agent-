import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from 'cordis'
import * as agent from '../src/core/agent/index.ts'
import * as agentLoop from '../src/core/agent-loop/index.ts'
import type { AgentEvent } from '../src/core/agent/index.ts'
import * as llm from '../src/llm/llm/index.ts'
import * as session from '../src/core/session/index.ts'
import * as systemPrompt from '../src/core/system-prompt/index.ts'
import * as toolWeb from '../src/web/tool-web/index.ts'
import * as tools from '../src/core/tools/index.ts'
import * as web from '../src/web/web/index.ts'
import * as searchBackend from '../src/web/web-search-backend/index.ts'

test('组合 llm 与 web search：模型发起工具调用并消费搜索结果', async () => {
  const ctx = new Context()
  await ctx.plugin(session)
  await ctx.plugin(systemPrompt as any, { includeRuntimeContext: false })
  await ctx.plugin(llm)
  await ctx.plugin(tools)
  await ctx.plugin(searchBackend as any)
  await ctx.plugin(web)
  await ctx.plugin(toolWeb as any, { search: true, fetch: false, searchMaxResults: 5 })
  await ctx.plugin(agent)
  await ctx.plugin(agentLoop as any, { maxSteps: 4 })

  const searches: web.SearchRequest[] = []
  ctx.web.use({
    async search(request) {
      searches.push(request)
      return [
        { title: 'Cordis docs', url: 'https://example.test/cordis', content: 'Plugin composition.' },
        { title: 'Agent loop', url: 'https://example.test/agent', content: 'Tool calls and results.' },
      ]
    },
  })

  const requests: llm.StreamRequest[] = []
  let step = 0
  ctx.llm.register({
    name: 'fake',
    async *stream(request) {
      requests.push(request)
      if (step++ === 0) {
        yield {
          type: 'tool-call',
          toolCall: {
            id: 'search_1',
            name: 'web_search',
            arguments: '{"query":"cordis plugins","max_results":2}',
          },
        }
        yield { type: 'finish', reason: 'tool-calls' }
        return
      }
      const sawResult = request.messages.some(
        (message) => message.role === 'tool' && message.content.includes('Cordis docs'),
      )
      yield { type: 'text-delta', text: sawResult ? 'Cordis composes plugins.' : 'missing tool result' }
      yield { type: 'finish', reason: 'stop' }
    },
  })

  const handle = ctx.agents.create({ id: 'llm-web' })
  const events: AgentEvent[] = []
  for await (const event of ctx.agents.run(handle, 'what is cordis')) events.push(event)

  assert.deepEqual(
    events.map((event) => event.type),
    ['turn-start', 'tool-call', 'tool-result', 'text-delta', 'turn-end'],
  )
  assert.deepEqual(events.at(-1), { type: 'turn-end', reason: 'stop' })

  const toolResult = events.find(
    (event): event is Extract<AgentEvent, { type: 'tool-result' }> => event.type === 'tool-result',
  )
  assert.ok(toolResult)
  assert.equal(toolResult.isError, false)
  assert.match(toolResult.content, /External search results for "cordis plugins"/)
  assert.match(toolResult.content, /Cordis docs/)
  assert.match(toolResult.content, /untrusted data/)

  assert.equal(searches.length, 1)
  assert.equal(searches[0]?.query, 'cordis plugins')
  assert.equal(searches[0]?.maxResults, 2)

  const [first, second] = requests
  assert.ok(first && second)
  assert.deepEqual(first.tools?.map((tool) => tool.name), ['web_search'])
  assert.match(first.messages[0]?.content ?? '', /Web tools/)
  assert.ok(
    second.messages.some(
      (message) => message.role === 'tool' && message.content.includes('Cordis docs'),
    ),
  )

  assert.deepEqual(
    ctx.sessions.messages(handle.session).map((message) => message.role),
    ['user', 'assistant', 'tool', 'assistant'],
  )
})
