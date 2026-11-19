/**
 * TUI 主循环：TuiAltScreen 全屏布局（消息区滚动 + 输入区吸底），消费 `ctx.agents.run()` 事件流。
 *
 * 设计契约：core 域零改动——本模块只订阅 `AgentEvent` 并渲染。
 *
 * @module dsh-mini/app
 */

import {
  ProcessTerminal,
  TuiAltScreen,
  Editor,
  Text,
  matchesKey,
  styleText,
  parseColor,
  getTerminalColorMode,
  Container,
  ScrollView,
  VStack,
  isViewportTUI,
} from '@earendil-works/pi-tui'
import type { TUI } from '@earendil-works/pi-tui'
import type { Context } from 'cordis'
import type { AgentHandle } from '../core/agent/index.ts'
import { schemeForBackground, schemeFromEnv, themeFns, type ColorScheme, type ThemeFns } from './theme.ts'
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
 * 启动 TUI（AltScreen：消息区滚动 + 输入区吸底）。阻塞至用户退出；返回退出码。
 */
export async function startTui(ctx: Context, options: StartTuiOptions): Promise<number> {
  const terminal = new ProcessTerminal()
  const tui: TUI = new TuiAltScreen(terminal)

  // 组件构造时就把 ANSI 烘焙进字符串，所以必须先 start（才能收到 OSC 11 回复）再探测配色，
  // 最后才建组件。探测失败（终端不回 OSC 11）落回暗底，DSH_THEME 可强制覆盖。
  tui.start()
  const { background } = await tui.queryTerminalColors({ timeoutMs: 100 })
  const scheme: ColorScheme = schemeFromEnv() ?? schemeForBackground(background)
  const fns = themeFns(scheme)

  const sessionName = options.sessionName || 'default'
  const model = options.model ?? 'deepseek-v4-flash'
  const version = options.version ?? 'dev'

  // ① transcript：消息流容器（ScrollView 托管滚动；追加后显式滚尾）
  const transcript = new Container()
  const scrollView = new ScrollView(transcript, { follow: 'end', primary: true })
  const scrollToEnd = () => scrollView.scrollToEnd()

  // ② 品牌头部块 + 快捷键速览（进 transcript，随消息滚动）
  for (const line of headerLines({ version, model, sessionName, cwd: options.cwd }, fns)) {
    transcript.addChild(new Text(line))
  }
  transcript.addChild(new Text(fns.faint('esc interrupt · ctrl+c cancel/exit · ctrl+o expand tools · /help')))

  // ③ 回放（历史会话）
  const existing = ctx.sessions.get(sessionName)
  if (existing && existing.events.length) {
    replaySession(ctx, transcript, existing, fns)
    scrollToEnd()
  }

  // ④ 底部固定区：状态行 → 输入行 → 模式提示行
  const statusText = new Text(`${fns.green('●')} full  $--  0 turns · 0 tools`)
  const statusCommands = new Text(
    fns.dim('tools') + '  ' + fns.dim('sessions') + '  ' + fns.text('[/help]'),
  )
  const effortLine = new Text(fns.dim('● medium · /effort'))
  const editor = new Editor(tui, editorTheme(fns) as never, { paddingX: 1 })
  const hint = new Text(
    fns.yellow('▶▶ ') + fns.dim('tools auto (shift+tab to cycle) · esc interrupt · /help commands'),
  )

  // ⑤ 布局根：消息区伸展占满，底部固定
  if (isViewportTUI(tui)) {
    tui.setLayoutRoot(
      new VStack([
        {
          component: scrollView,
          basis: 0,
          grow: 1,
          minSize: 1,
        },
        {
          component: new VStack([statusText, statusCommands, effortLine, editor, hint]),
          basis: 'auto',
          shrink: 0,
        },
      ]),
    )
  } else {
    // 非 viewport 环境兜底：退化为追加式（与旧版行为一致）
    tui.addChild(transcript)
    tui.addChild(statusText)
    tui.addChild(statusCommands)
    tui.addChild(effortLine)
    tui.addChild(editor)
    tui.addChild(hint)
  }

  // ⑥ 事件映射与提交
  let busy = false
  let activeController: AbortController | null = null
  let current: TurnRenderer | null = null
  let turnCount = 0
  let totalTools = 0
  const totals = { prompt: 0, completion: 0, cacheHit: 0, seconds: 0 }
  const fmtTok = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n))
  const updateStatus = (): void => {
    const tokPerSec = totals.seconds > 0 ? Math.round(totals.completion / totals.seconds) : 0
    const totalTok = totals.prompt + totals.completion
    const cachePct = totals.prompt > 0 ? Math.round((totals.cacheHit / totals.prompt) * 100) : 0
    const stats = fns.dim(`${tokPerSec} tok/s · ${fmtTok(totalTok)} tok · 缓存 ${cachePct}%`)
    statusText.setText(`${fns.green('●')} full  ${fns.text(`${turnCount} turns · ${totalTools} tools`)}  ${stats}  ${totals.seconds.toFixed(1)}s`)
  }

  editor.onSubmit = (text: string) => {
    if (busy) return
    const input = text.trim()
    if (!input) return
    if (input === '/exit' || input === '/quit') {
      void finish(0)
      return
    }
    if (input === '/help') {
      transcript.addChild(
        new Text(
          fns.dim('enter send · shift+enter newline · esc clear/interrupt · ctrl+c cancel/exit · ctrl+d exit · ctrl+o expand tools · /exit quit'),
        ),
      )
      return
    }
    busy = true
    turnCount++
    const turn = new TurnRenderer(tui, transcript, scrollToEnd, fns)
    current = turn
    turn.echoUser(input)
    const controller = new AbortController()
    activeController = controller
    void (async () => {
      try {
        for await (const event of ctx.agents.run(options.agent, input, { signal: controller.signal })) {
          if (event.type === 'text-delta') turn.onDelta(event.text)
          else if (event.type === 'tool-call') turn.onToolCall(event.toolCall.id, event.toolCall.name, event.toolCall.arguments)
          else if (event.type === 'tool-result') turn.onToolResult(event.toolCallId, event.name, event.isError, event.content)
          else if (event.type === 'turn-end') {
            if (event.usage) turn.onUsage(event.usage)
            turn.end(event.reason)
            break
          }
        }
      } catch (error) {
        turn.end('error')
        transcript.addChild(new Text(fns.red('● ✖ ') + fns.dim(error instanceof Error ? error.message : String(error))))
      } finally {
        const u = turn.usage
        totals.prompt += u?.promptTokens ?? 0
        totals.completion += u?.completionTokens ?? 0
        totals.cacheHit += u?.cacheHitTokens ?? 0
        totals.seconds += turn.elapsedMs / 1000
        totalTools += turn.tools
        busy = false
        current = null
        activeController = null
        updateStatus()
        editor.setText('')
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

  const code = await done
  return code
}

/** Claude Code 风格 Editor 主题（必填 2 项 + selectList 5 项恒等函数）。 */
function editorTheme(fns: ThemeFns): Record<string, unknown> {
  const mode = getTerminalColorMode()
  const faint = (s: string) => styleText(s, { fg: parseColor(fns.palette.faint) }, mode)
  return {
    borderColor: (s: string) => styleText(s, { fg: parseColor(fns.palette.line) }, mode),
    selectList: {
      selectedPrefix: fns.orange,
      selectedText: fns.text,
      description: faint,
      scrollInfo: faint,
      noMatch: faint,
    },
  }
}
