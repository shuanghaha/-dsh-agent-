/**
 * Model adapter seam types: provider-neutral messages, tool-call blocks,
 * streaming events, and the adapter/service contracts.
 *
 * Leaf contract: this module must not import any provider or consumer.
 *
 * @module dsh-mini/llm
 */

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

/** 一次请求的 token 用量（来自 provider 响应的 usage 块）。 */
export interface LlmUsage {
  promptTokens: number
  completionTokens: number
  cacheHitTokens?: number
  cacheMissTokens?: number
}

export type StreamEvent =
  | { type: 'text-delta'; text: string }
  | { type: 'tool-call'; toolCall: ToolCall }
  | { type: 'usage'; usage: LlmUsage }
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
