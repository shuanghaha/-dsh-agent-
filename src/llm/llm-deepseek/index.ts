/**
 * DeepSeek model adapter. Reads the API key from the environment at activation
 * time and registers a streaming adapter on `ctx.llm`.
 *
 * @module dsh-mini/llm-deepseek
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import type { FinishReason, LlmAdapter, Message, StreamEvent, StreamRequest, ToolCall } from '../llm/index.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'llm-deepseek'

/** Services required before this plugin activates. */
export const inject = ['llm']

export interface Config {
  /** Environment variable that holds the API key. */
  apiKeyEnv?: string
  /** OpenAI-compatible API base URL. */
  baseUrl?: string
  /** Default model id for agents without an explicit selection. */
  model?: string
  /** Maximum output tokens per request. */
  maxOutputTokens?: number
  /** Abort a stream that stays idle for this long. */
  streamIdleTimeoutMs?: number
}

/** Configuration schema used by the Cordis loader. */
export const Config = z.object({
  apiKeyEnv: z.string().default('DEEPSEEK_API_KEY'),
  baseUrl: z.string().default('https://api.deepseek.com'),
  model: z.string().default('deepseek-chat'),
  maxOutputTokens: z.number().default(8192),
  streamIdleTimeoutMs: z.number().default(120_000),
})

export type ResolvedConfig = Required<Config>

interface WireToolCall {
  index?: number
  id?: string
  function?: { name?: string; arguments?: string }
}

interface WireChunk {
  choices?: {
    delta?: { content?: string | null; tool_calls?: WireToolCall[] }
    finish_reason?: string | null
  }[]
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    prompt_cache_hit_tokens?: number
    prompt_cache_miss_tokens?: number
  }
}

function toWire(message: Message): Record<string, unknown> {
  switch (message.role) {
    case 'assistant':
      return {
        role: 'assistant',
        content: message.content || null,
        ...(message.toolCalls?.length
          ? {
              tool_calls: message.toolCalls.map((call) => ({
                id: call.id,
                type: 'function',
                function: { name: call.name, arguments: call.arguments },
              })),
            }
          : {}),
      }
    case 'tool':
      return { role: 'tool', tool_call_id: message.toolCallId, content: message.content }
    default:
      return { role: message.role, content: message.content }
  }
}

function mapFinish(reason: string | null | undefined): FinishReason {
  if (reason === 'tool_calls') return 'tool-calls'
  if (reason === 'length') return 'length'
  return 'stop'
}

/** Yield decoded `data:` payloads from a server-sent event stream. */
async function* readSse(
  body: ReadableStream<Uint8Array>,
  touch: () => void,
): AsyncGenerator<WireChunk, void, void> {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of body) {
    touch()
    buffer += decoder.decode(chunk, { stream: true })
    let newline: number
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).replace(/\r$/, '')
      buffer = buffer.slice(newline + 1)
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (!data) continue
      if (data === '[DONE]') return
      yield JSON.parse(data) as WireChunk
    }
  }
}

export function createAdapter(config: ResolvedConfig): LlmAdapter {
  return {
    name: 'deepseek',
    async *stream(request: StreamRequest): AsyncGenerator<StreamEvent, void, void> {
      const apiKey = process.env[config.apiKeyEnv]
      if (!apiKey) {
        throw new Error(`Missing API key: set ${config.apiKeyEnv} in the environment or .env file`)
      }

      const controller = new AbortController()
      const forwardAbort = () => controller.abort(request.signal?.reason)
      if (request.signal?.aborted) forwardAbort()
      else request.signal?.addEventListener('abort', forwardAbort, { once: true })

      let idleTimer: NodeJS.Timeout | undefined
      const touch = () => {
        clearTimeout(idleTimer)
        idleTimer = setTimeout(() => {
          controller.abort(new Error(`DeepSeek stream was idle for ${config.streamIdleTimeoutMs}ms`))
        }, config.streamIdleTimeoutMs)
      }

      try {
        touch()
        const response = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: request.model ?? config.model,
            messages: request.messages.map(toWire),
            max_tokens: config.maxOutputTokens,
            stream: true,
            stream_options: { include_usage: true },
            ...(request.tools?.length
              ? {
                  tools: request.tools.map((tool) => ({
                    type: 'function',
                    function: {
                      name: tool.name,
                      description: tool.description,
                      parameters: tool.parameters,
                    },
                  })),
                }
              : {}),
          }),
          signal: controller.signal,
        })

        if (!response.ok) {
          const detail = await response.text().catch(() => '')
          throw new Error(`DeepSeek API returned ${response.status}: ${detail.slice(0, 500)}`)
        }
        if (!response.body) throw new Error('DeepSeek API returned an empty response body')

        const pending = new Map<number, ToolCall>()
        let finish: FinishReason = 'stop'

        for await (const chunk of readSse(response.body, touch)) {
          if (chunk.usage) {
            yield {
              type: "usage",
              usage: {
                promptTokens: chunk.usage.prompt_tokens ?? 0,
                completionTokens: chunk.usage.completion_tokens ?? 0,
                ...(typeof chunk.usage.prompt_cache_hit_tokens === "number"
                  ? { cacheHitTokens: chunk.usage.prompt_cache_hit_tokens }
                  : {}),
                ...(typeof chunk.usage.prompt_cache_miss_tokens === "number"
                  ? { cacheMissTokens: chunk.usage.prompt_cache_miss_tokens }
                  : {}),
              },
            }
          }
          const choice = chunk.choices?.[0]
          if (!choice) continue
          const text = choice.delta?.content
          if (text) {
            finish = 'stop'
            yield { type: 'text-delta', text }
          }
          for (const delta of choice.delta?.tool_calls ?? []) {
            const index = delta.index ?? 0
            const call = pending.get(index) ?? { id: '', name: '', arguments: '' }
            if (delta.id) call.id = delta.id
            if (delta.function?.name) call.name += delta.function.name
            if (delta.function?.arguments) call.arguments += delta.function.arguments
            pending.set(index, call)
          }
          if (choice.finish_reason) finish = mapFinish(choice.finish_reason)
        }

        for (const [index, call] of [...pending.entries()].sort(([a], [b]) => a - b)) {
          yield {
            type: 'tool-call',
            toolCall: { id: call.id || `call_${index}`, name: call.name, arguments: call.arguments || '{}' },
          }
        }
        yield { type: 'finish', reason: pending.size ? 'tool-calls' : finish }
      } finally {
        clearTimeout(idleTimer)
        request.signal?.removeEventListener('abort', forwardAbort)
      }
    },
  }
}

/**
 * Register this plugin's contributions.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = {
    apiKeyEnv: config.apiKeyEnv ?? 'DEEPSEEK_API_KEY',
    baseUrl: process.env.DEEPSEEK_BASE_URL ?? config.baseUrl ?? 'https://api.deepseek.com',
    model: process.env.DEEPSEEK_MODEL ?? config.model ?? 'deepseek-chat',
    maxOutputTokens: config.maxOutputTokens ?? 8192,
    streamIdleTimeoutMs: config.streamIdleTimeoutMs ?? 120_000,
  }
  ctx.effect(() => ctx.llm.register(createAdapter(resolved)))
}
