/**
 * Session capability seam: the append-only event log from which every model
 * request is reconstructed.
 *
 * @module dsh-mini/session
 */

import type { Context } from 'cordis'
import type { Message, ToolCall } from './llm.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'session'

/** Services required before this plugin activates. */
export const inject: string[] = []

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

export interface SessionsService {
  create(id?: string): Session
  get(id: string): Session | undefined
  list(): Session[]
  append(session: Session, type: string, data: unknown): SessionEvent
  /** Rebuild the model history from the event log. */
  messages(session: Session): Message[]
}

/** Project a session log onto model messages. */
export function deriveMessages(events: readonly SessionEvent[]): Message[] {
  const messages: Message[] = []
  for (const event of events) {
    switch (event.type) {
      case EventTypes.userMessage: {
        const data = event.data as UserMessageEvent
        messages.push({ role: 'user', content: data.text })
        break
      }
      case EventTypes.assistantMessage: {
        const data = event.data as AssistantMessageEvent
        const message: Message = { role: 'assistant', content: data.text }
        if (data.toolCalls?.length) message.toolCalls = data.toolCalls
        messages.push(message)
        break
      }
      case EventTypes.toolResult: {
        const data = event.data as ToolResultEvent
        messages.push({ role: 'tool', toolCallId: data.toolCallId, content: data.content })
        break
      }
    }
  }
  return messages
}

/**
 * Register the session service.
 */
export function apply(ctx: Context): void {
  const store = new Map<string, Session>()

  ctx.provide('sessions', {
    create(id = crypto.randomUUID()) {
      if (store.has(id)) throw new Error(`session "${id}" already exists`)
      const session: Session = { id, events: [] }
      store.set(id, session)
      return session
    },
    get(id) {
      return store.get(id)
    },
    list() {
      return [...store.values()]
    },
    append(session, type, data) {
      const event: SessionEvent = {
        seq: session.events.length + 1,
        time: Date.now(),
        type,
        data,
      }
      session.events.push(event)
      return event
    },
    messages(session) {
      return deriveMessages(session.events)
    },
  })
}
