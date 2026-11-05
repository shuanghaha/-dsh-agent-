/**
 * Session capability seam: the append-only event log from which every model
 * request is reconstructed.
 *
 * @module dsh-mini/session
 */

import type { Context } from 'cordis'
import type { Message, ToolCall } from '../../llm/llm/index.ts'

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
  const sessions = new Map<string, Session>()
  const stores: SessionStore[] = []
  const pending = new Set<Promise<void>>()

  ctx.provide('sessions', {
    create(id = crypto.randomUUID()) {
      if (sessions.has(id)) throw new Error(`session "${id}" already exists`)
      const session: Session = { id, events: [] }
      sessions.set(id, session)
      return session
    },
    get(id) {
      return sessions.get(id)
    },
    list() {
      return [...sessions.values()]
    },
    append(session, type, data) {
      const event: SessionEvent = {
        seq: session.events.length + 1,
        time: Date.now(),
        type,
        data,
      }
      session.events.push(event)
      for (const store of stores) {
        const task = Promise.resolve()
          .then(() => store.append(session, event))
          .catch((error: unknown) => {
            ctx.logger.error('session persistence failed: %s', error instanceof Error ? error.message : String(error))
          })
        pending.add(task)
        void task.finally(() => pending.delete(task))
      }
      return event
    },
    messages(session) {
      return deriveMessages(session.events)
    },
    restore(session) {
      if (!sessions.has(session.id)) sessions.set(session.id, session)
    },
    use(store) {
      stores.push(store)
      return () => {
        const index = stores.indexOf(store)
        if (index >= 0) stores.splice(index, 1)
      }
    },
    async flush() {
      while (pending.size) await Promise.allSettled([...pending])
    },
  })
}
