/**
 * Model adapter seam: provider-neutral messages, tool-call blocks, streaming
 * events, and the adapter registry.
 *
 * @module dsh-mini/llm
 */

import type { Context } from 'cordis'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'llm'

/** Services required before this plugin activates. */
export const inject: string[] = []

declare module 'cordis' {
  interface Context {
    llm: LlmService
  }
}

/** One tool invocation decoded from a model response. */
export interface ToolCall {
  id: string
  name: string
  /** Raw JSON arguments as emitted by the model; parsed by the caller. */
  arguments: string
}

/** Tool contract projected onto the model wire format. */
export interface ToolSchema {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export interface SystemMessage {
  role: 'system'
  content: string
}

export interface UserMessage {
  role: 'user'
  content: string
}

export interface AssistantMessage {
  role: 'assistant'
  content: string
  toolCalls?: ToolCall[]
}

export interface ToolMessage {
  role: 'tool'
  toolCallId: string
  content: string
}

export type Message = SystemMessage | UserMessage | AssistantMessage | ToolMessage

export type FinishReason = 'stop' | 'tool-calls' | 'length'

export type StreamEvent =
  | { type: 'text-delta'; text: string }
  | { type: 'tool-call'; toolCall: ToolCall }
  | { type: 'finish'; reason: FinishReason }

export interface StreamRequest {
  messages: Message[]
  tools?: ToolSchema[]
  model?: string
  signal?: AbortSignal
}

/** A model backend. Registration order decides the default adapter. */
export interface LlmAdapter {
  readonly name: string
  stream(request: StreamRequest): AsyncIterable<StreamEvent>
}

export interface LlmService {
  /** Install an adapter; the returned disposer removes it. */
  register(adapter: LlmAdapter): () => void
  /** Registered adapter names, in registration order. */
  adapters(): string[]
  stream(request: StreamRequest, options?: { adapter?: string }): AsyncIterable<StreamEvent>
}

/**
 * Register the model adapter registry.
 */
export function apply(ctx: Context): void {
  const registry = new Map<string, LlmAdapter>()

  ctx.provide('llm', {
    register(adapter) {
      if (registry.has(adapter.name)) {
        throw new Error(`LLM adapter "${adapter.name}" is already registered`)
      }
      registry.set(adapter.name, adapter)
      return () => {
        if (registry.get(adapter.name) === adapter) registry.delete(adapter.name)
      }
    },
    adapters() {
      return [...registry.keys()]
    },
    stream(request, options) {
      const selected = options?.adapter ?? registry.keys().next().value
      const adapter = selected === undefined ? undefined : registry.get(selected)
      if (!adapter) {
        const available = [...registry.keys()]
        throw new Error(
          available.length
            ? `unknown LLM adapter "${selected}"; available: ${available.join(', ')}`
            : 'no LLM adapter registered; configure one such as dsh-mini/llm-deepseek',
        )
      }
      return adapter.stream(request)
    },
  })
}
