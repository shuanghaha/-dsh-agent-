/**
 * Default agent driver: claims input, assembles a request, streams the model,
 * dispatches tools, and repeats until the turn is done.
 *
 * @module dsh-mini/agent-loop
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import type { AgentDriver, AgentEvent, AgentHandle, AgentRunOptions } from '../agent/index.ts'
import type { LlmUsage, Message, StreamRequest, ToolCall } from '../../llm/llm/index.ts'
import { EventTypes } from '../session/index.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'agent-loop'

/** Services required before this plugin activates. */
export const inject = ['agents', 'llm', 'sessions', 'systemPrompt', 'tools']

export interface Config {
  /** Maximum model steps in one turn before the loop stops. */
  maxSteps?: number
}

/** Configuration schema used by the Cordis loader. */
export const Config = z.object({
  maxSteps: z.number().default(32),
})

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function* runTurn(
  ctx: Context,
  maxSteps: number,
  agent: AgentHandle,
  input: string,
  options?: AgentRunOptions,
): AsyncGenerator<AgentEvent, void, void> {
  const controller = new AbortController()
  agent.controller = controller
  const forwardAbort = () => controller.abort(options?.signal?.reason)
  if (options?.signal?.aborted) forwardAbort()
  else options?.signal?.addEventListener('abort', forwardAbort, { once: true })

  yield { type: 'turn-start' }
  ctx.sessions.append(agent.session, EventTypes.userMessage, { text: input })

  let usage: LlmUsage | undefined
  /** 最近一步请求的 prompt token 数 = 当前上下文长度（区别于各步累加的 usage）。 */
  let contextTokens: number | undefined
  const tail = () => ({
    ...(usage ? { usage } : {}),
    ...(contextTokens !== undefined ? { contextTokens } : {}),
  })

  try {
    for (let step = 0; step < maxSteps; step++) {
      if (controller.signal.aborted) {
        yield { type: 'turn-end', reason: 'aborted' }
        return
      }

      const history: Message[] = ctx.sessions.messages(agent.session)
      const request: StreamRequest = {
        messages: [{ role: 'system', content: ctx.systemPrompt.assemble() }, ...history],
        tools: ctx.tools.schemas(),
        signal: controller.signal,
      }
      if (options?.model) request.model = options.model

      let text = ''
      const toolCalls: ToolCall[] = []
      const addUsage = (acc: LlmUsage | undefined, next: LlmUsage): LlmUsage =>
        acc
          ? {
              promptTokens: acc.promptTokens + next.promptTokens,
              completionTokens: acc.completionTokens + next.completionTokens,
              cacheHitTokens: (acc.cacheHitTokens ?? 0) + (next.cacheHitTokens ?? 0),
              cacheMissTokens: (acc.cacheMissTokens ?? 0) + (next.cacheMissTokens ?? 0),
            }
          : next
      for await (const event of ctx.llm.stream(request)) {
        if (event.type === 'text-delta') {
          text += event.text
          yield { type: 'text-delta', text: event.text }
        } else if (event.type === 'tool-call') {
          toolCalls.push(event.toolCall)
          yield { type: 'tool-call', toolCall: event.toolCall }
        } else if (event.type === 'usage') {
          usage = addUsage(usage, event.usage)
          contextTokens = event.usage.promptTokens
        }
      }

      ctx.sessions.append(agent.session, EventTypes.assistantMessage, {
        text,
        ...(toolCalls.length ? { toolCalls } : {}),
      })

      if (!toolCalls.length) {
        yield { type: 'turn-end', reason: 'stop', ...tail() }
        return
      }

      for (const call of toolCalls) {
        const result = await ctx.tools.execute(call.name, call.arguments, {
          signal: controller.signal,
          depth: (options?.depth ?? 0) + 1,
        })
        const isError = result.isError ?? false
        ctx.sessions.append(agent.session, EventTypes.toolResult, {
          toolCallId: call.id,
          name: call.name,
          content: result.content,
          isError,
        })
        yield { type: 'tool-result', toolCallId: call.id, name: call.name, content: result.content, isError }
        if (controller.signal.aborted) {
          yield { type: 'turn-end', reason: 'aborted' }
          return
        }
      }
    }
    yield { type: 'turn-end', reason: 'max-steps', ...tail() }
  } catch (error) {
    yield controller.signal.aborted
      ? { type: 'turn-end', reason: 'aborted', ...tail() }
      : { type: 'turn-end', reason: 'error', error: errorMessage(error), ...tail() }
  } finally {
    options?.signal?.removeEventListener('abort', forwardAbort)
  }
}

/**
 * Register the default agent driver.
 */
export function apply(ctx: Context, config: Config): void {
  const maxSteps = config.maxSteps ?? 32
  const driver: AgentDriver = {
    run(agent, input, options) {
      return runTurn(ctx, maxSteps, agent, input, options)
    },
  }
  ctx.effect(() => ctx.agents.use(driver))
}
