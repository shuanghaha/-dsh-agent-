/**
 * Session seam types: the append-only event log from which every model
 * request is reconstructed.
 *
 * Leaf contract: depends only on the llm seam types.
 *
 * @module dsh-mini/session
 */

import type { Message, ToolCall } from '../../llm/llm/types.ts'

declare module 'cordis' {
  interface Context {
    sessions: SessionsService
  }
}

/** Event types that carry model-visible content. */
export const EventTypes = {
  userMessage: 'user/message',
  assistantMessage: 'assistant/message',
  toolResult: 'tool/result',
} as const

export interface UserMessageEvent {
  text: string
}

export interface AssistantMessageEvent {
  text: string
  toolCalls?: ToolCall[]
}

export interface ToolResultEvent {
  toolCallId: string
  name: string
  content: string
  isError: boolean
}

export interface SessionEvent {
  seq: number
  time: number
  type: string
  data: unknown
}

export interface Session {
  id: string
  events: SessionEvent[]
}

/** Durable backend for the append-only event log. */
export interface SessionStore {
  /** Sessions found in storage, in any order. */
  load(): Promise<Session[]>
  /** Persist one already-appended event. */
  append(session: Session, event: SessionEvent): Promise<void>
}

export interface SessionsService {
  create(id?: string): Session
  get(id: string): Session | undefined
  list(): Session[]
  append(session: Session, type: string, data: unknown): SessionEvent
  /** Rebuild the model history from the event log. */
  messages(session: Session): Message[]
  /** Merge a session loaded from storage. */
  restore(session: Session): void
  /** Attach a persistence backend; the returned disposer removes it. */
  use(store: SessionStore): () => void
  /** Wait for pending persistence writes. */
  flush(): Promise<void>
}
