/**
 * 会话回放：把既有事件投影为静态组件序列。
 *
 * @module dsh-mini/app
 */

import { Text } from '@earendil-works/pi-tui'
import type { Container } from '@earendil-works/pi-tui'
import type { Session } from '../core/session/index.ts'
import type { ThemeFns } from './theme.ts'

/** 渲染历史：用户 `>` 行、助手 `●` 行、工具折叠条；结束打印通知。 */
export function replaySession(ctx: unknown, transcript: Container, session: Session, fns: ThemeFns): void {
  void ctx
  let messages = 0
  for (const event of session.events) {
    const data = event.data as Record<string, unknown>
    if (event.type === 'user/message') {
      transcript.addChild(new Text(fns.faint('> ') + fns.text(String(data.text ?? ''))))
      messages++
    } else if (event.type === 'assistant/message') {
      const calls = Array.isArray(data.toolCalls) ? (data.toolCalls as Array<{ name?: string }>) : []
      for (const call of calls) {
        if (call?.name) {
          transcript.addChild(new Text(fns.toolRow(`▓ ${call.name} (ctrl+o to expand)`, false)))
        }
      }
      transcript.addChild(new Text(fns.orange('● ') + fns.text(String(data.text ?? ''))))
      messages++
    } else if (event.type === 'tool/result') {
      transcript.addChild(new Text(fns.toolRow(`▓ ${String(data.name ?? 'tool')}`, Boolean(data.isError))))
    }
  }
  transcript.addChild(new Text(fns.yellow('⚠ ') + fns.dim(`session replayed — ${messages} messages loaded`)))
}
