/**
 * 会话回放：把既有事件投影为静态组件序列。
 *
 * @module dsh-mini/app
 */

import { Text, styleText, parseColor, getTerminalColorMode } from '@earendil-works/pi-tui'
import type { Container } from '@earendil-works/pi-tui'
import type { Session } from '../core/session/index.ts'
import type { ThemeFns } from './theme.ts'

function toolRowText(text: string, failed: boolean): string {
  return styleText(
    text,
    { fg: parseColor(failed ? '#e5534b' : '#9a9a9a'), bg: parseColor(failed ? '#2a1f1f' : '#232320') },
    getTerminalColorMode(),
  )
}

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
          transcript.addChild(new Text(toolRowText(`▓ ${call.name} (ctrl+o to expand)`, false)))
        }
      }
      transcript.addChild(new Text(fns.orange('● ') + fns.text(String(data.text ?? ''))))
      messages++
    } else if (event.type === 'tool/result') {
      transcript.addChild(new Text(toolRowText(`▓ ${String(data.name ?? 'tool')}${data.isError ? ' failed' : ''}`, Boolean(data.isError))))
    }
  }
  transcript.addChild(new Text(fns.yellow('⚠ ') + fns.dim(`session replayed — ${messages} messages loaded`)))
}
