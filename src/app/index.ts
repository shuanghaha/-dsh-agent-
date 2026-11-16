/**
 * TUI 主循环：装配 pi-tui，消费 `ctx.agents.run()` 事件流。
 *
 * 设计契约：core 域零改动——本模块只订阅 `AgentEvent` 并渲染。
 *
 * @module dsh-mini/app
 */

import { ProcessTerminal, TuiMainScreen, Editor, Text, matchesKey, styleText, parseColor, getTerminalColorMode } from '@earendil-works/pi-tui'
import type { TUI } from '@earendil-works/pi-tui'
import type { Context } from 'cordis'
import type { AgentHandle } from '../core/agent/index.ts'
import { themeFns, type ThemeFns } from './theme.ts'
import { headerLines } from './brand.ts'
import { TurnRenderer } from './mapping.ts'
import { replaySession } from './replay.ts'

export const name = 'app'

export interface StartTuiOptions {
  agent: AgentHandle
  sessionName: string
  model?: string
  version?: string
  cwd: string
}

/**
 * 启动 TUI。阻塞至用户退出；返回退出码。
 */
export async function startTui(ctx: Context, options: StartTuiOptions): Promise<number> {
  const fns: ThemeFns = themeFns()
  const terminal = new ProcessTerminal()
  const tui: TUI = new TuiMainScreen(terminal)

  const sessionName = options.sessionName || 'default'
  const model = options.model ?? 'deepseek-v4-flash'
  const version = options.version ?? 'dev'

  // ① 品牌头部块
  for (const line of headerLines({ version, model, sessionName, cwd: options.cwd }, fns)) {
    tui.addChild(new Text(line))
  }
  tui.addChild(new Text(fns.faint('esc interrupt · ctrl+c cancel/exit · ctrl+o expand tools · /help')))

  // ② 回放（历史会话）
  const existing = ctx.sessions.get(sessionName)
  if (existing && existing.events.length) {
    replaySession(ctx, tui, existing, fns)
  }

  // ③ 底部状态行（常驻；后续 turn 更新其文本）
  const status = new Text(fns.text(`${fns.green('●')} full  $--  0s`))
  const statusCommands = new Text(
    fns.dim('tools') + '  ' + fns.dim('sessions') + '  ' + fns.text('[/help]'),
  )
  const effortLine = new Text(fns.dim('● medium · /effort'))
  tui.addChild(status)
  tui.addChild(statusCommands)
  tui.addChild(effortLine)

  // ④ 输入行
  const editor = new Editor(tui, editorTheme(fns) as never, { paddingX: 1 })
  tui.addChild(editor)
  tui.setFocus(editor)

  // ⑤ 模式提示行
  const hint = new Text(
    fns.yellow('▶▶ ') + fns.dim('tools auto (shift+tab to cycle) · esc interrupt · /help commands'),
  )
  tui.addChild(hint)

  // ⑥ 事件映射与提交
  let busy = false
  let activeController: AbortController | null = null
  let current: TurnRenderer | null = null
  let turnCount = 0
  let totalTools = 0

  editor.onSubmit = (text: string) => {
    if (busy) return
    const input = text.trim()
    if (!input) return
    if (input === '/exit' || input === '/quit') {
      void finish(0)
      return
    }
    if (input === '/help') {
      tui.addChild(
        new Text(
          fns.dim('enter send · shift+enter newline · esc clear/interrupt · ctrl+c cancel/exit · ctrl+d exit · ctrl+o expand tools · /exit quit'),
        ),
      )
      return
    }
    busy = true
    turnCount++
    const turn = new TurnRenderer(tui, fns)
    current = turn
    turn.echoUser(input)
    const controller = new AbortController()
    activeController = controller
    void (async () => {
      try {
        for await (const event of ctx.agents.run(options.agent, input, { signal: controller.signal })) {
          if (event.type === 'text-delta') turn.onDelta(event.text)
          else if (event.type === 'tool-call') turn.onToolCall(event.toolCall.name, event.toolCall.arguments)
          else if (event.type === 'tool-result') turn.onToolResult(event.toolCallId, event.name, event.isError, event.content)
          else if (event.type === 'turn-end') {
            turn.end(event.reason, event.reason === 'error')
            break
          }
        }
      } catch (error) {
        turn.end('error', true)
        tui.addChild(new Text(fns.red('● ✖ ') + fns.dim(error instanceof Error ? error.message : String(error))))
      } finally {
        totalTools += turn.tools
        busy = false
        current = null
        activeController = null
        status.setText(`${fns.green('●')} full  $--  ${turnCount} turn${turnCount === 1 ? '' : 's'} · ${totalTools} tools`)
        editor.setText('')
        editor.invalidate?.()
      }
    })()
  }

  // ⑦ 全局按键
  const exitCount = { value: 0 }
  tui.addInputListener((data) => {
    if (matchesKey(data, 'ctrl+o')) {
      current?.toggleExpand()
      return
    }
    if (matchesKey(data, 'ctrl+c')) {
      if (busy) {
        activeController?.abort()
        exitCount.value = 0
        return
      }
      exitCount.value++
      if (exitCount.value >= 2) void finish(0)
      return
    }
    if (matchesKey(data, 'ctrl+d')) {
      void finish(busy ? 130 : 0)
    }
  })

  // ⑧ 退出
  let resolver: ((code: number) => void) | null = null
  const done = new Promise<number>((resolve) => {
    resolver = resolve
  })
  let finished = false
  async function finish(code: number): Promise<void> {
    if (finished) return
    finished = true
    await ctx.sessions.flush()
    tui.stop()
    resolver?.(code)
  }

  tui.start()
  const code = await done
  return code
}

/** Claude Code 风格 Editor 主题（必填 2 项 + selectList 5 项恒等函数）。 */
function editorTheme(fns: ThemeFns): Record<string, unknown> {
  const mode = getTerminalColorMode()
  const faint = (s: string) => styleText(s, { fg: parseColor('#5a5a5a') }, mode)
  return {
    borderColor: (s: string) => styleText(s, { fg: parseColor('#3a3a38') }, mode),
    selectList: {
      selectedPrefix: fns.orange,
      selectedText: fns.text,
      description: faint,
      scrollInfo: faint,
      noMatch: faint,
    },
  }
}
