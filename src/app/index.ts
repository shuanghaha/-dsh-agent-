/**
 * TUI 主循环：配色探测 → 视口布局（消息区滚动 + 底部 dock）→ 消费 `AgentEvent`。
 *
 * 输入侧以**斜杠命令**为唯一功能入口（`/help` 列出全部），不设功能快捷键；
 * 只保留终端级信号（Ctrl+C 中断 / 连按两次退出）。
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
  CombinedAutocompleteProvider,
} from '@earendil-works/pi-tui'
import type { AutocompleteProvider, TUI } from '@earendil-works/pi-tui'
import type { Context } from 'cordis'
import type { AgentHandle } from '../core/agent/index.ts'
import { schemeForBackground, schemeFromEnv, themeFns, type ColorScheme, type ThemeFns } from './theme.ts'
import { HeaderLine } from './brand.ts'
import { TurnRenderer } from './mapping.ts'
import { replaySession } from './replay.ts'
import {
  createCommands,
  findCommand,
  parseCommand,
  slashCommands,
  type CommandContext,
} from './commands.ts'

export const name = 'app'

export interface StartTuiOptions {
  agent: AgentHandle
  sessionName: string
  model?: string
  version?: string
  cwd: string
}

/**
 * 启动 TUI（AltScreen：消息区滚动 + 底部 dock）。阻塞至用户退出；返回退出码。
 */
export async function startTui(ctx: Context, options: StartTuiOptions): Promise<number> {
  const terminal = new ProcessTerminal()
  const tui: TUI = new TuiAltScreen(terminal)

  // 退出通道先就位：start() 之后随时可能收到按键
  let finished = false
  let settle: ((code: number) => void) | null = null
  const done = new Promise<number>((resolve) => {
    settle = resolve
  })
  async function finish(code: number): Promise<void> {
    if (finished) return
    finished = true
    await ctx.sessions.flush()
    tui.stop()
    settle?.(code)
  }

  // 组件构造时就把 ANSI 烘焙进字符串，所以必须先 start（才收得到 OSC 11 回复）再探测配色，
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
  const print = (text: string): void => {
    transcript.addChild(new Text(text))
    scrollToEnd()
    tui.requestRender()
  }

  // ② 品牌：header 恒占 1 行；第二行是随消息滚走的一次性引导
  const addHeader = (): void => {
    transcript.addChild(new HeaderLine({ version, model, sessionName }, fns))
    print(fns.dim(options.cwd) + fns.faint('  · /help 查看命令'))
  }
  addHeader()

  // ③ 回放（历史会话）
  const existing = ctx.sessions.get(sessionName)
  if (existing && existing.events.length) {
    replaySession(ctx, transcript, existing, fns)
    scrollToEnd()
  }

  // ④ dock：状态行（1）→ 输入（Editor 自带上下边线，3）→ 提示行（1）
  let busy = false
  let activeController: AbortController | null = null
  let current: TurnRenderer | null = null
  let turnCount = 0
  let totalTools = 0
  const totals = { prompt: 0, completion: 0, cacheHit: 0, seconds: 0 }
  const fmtTok = (n: number): string =>
    n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n)

  const statusText = new Text('')
  const updateStatus = (): void => {
    const state = busy ? 'running' : 'idle'
    const dot = busy ? fns.orange('●') : fns.green('●')
    const parts = [`${turnCount} turns`, `${totalTools} tools`]
    const totalTok = totals.prompt + totals.completion
    if (totalTok) {
      parts.push(`${fmtTok(totalTok)} tok`)
      if (totals.seconds > 0) parts.push(`${Math.round(totals.completion / totals.seconds)} tok/s`)
      if (totals.cacheHit) parts.push(`缓存 ${Math.round((totals.cacheHit / totals.prompt) * 100)}%`)
    }
    statusText.setText(`${dot} ${fns.dim(state)}  ${fns.text(parts.join(' · '))}`)
  }
  updateStatus()

  const editor = new Editor(tui, editorTheme(fns) as never, { paddingX: 1 })
  const hint = new Text(fns.yellow('▶ ') + fns.dim('esc 清空/中断 · /help 命令 · ctrl+c 中断，两次退出'))

  if (isViewportTUI(tui)) {
    tui.setLayoutRoot(
      new VStack([
        { component: scrollView, basis: 0, grow: 1, minSize: 1 },
        { component: new VStack([statusText, editor, hint]), basis: 'auto', shrink: 0 },
      ]),
    )
  } else {
    // 非 viewport 环境兜底：退化为追加式
    tui.addChild(transcript)
    tui.addChild(statusText)
    tui.addChild(editor)
    tui.addChild(hint)
  }

  // ⑤ 斜杠命令：唯一的功能入口
  const commands = createCommands()
  const commandContext: CommandContext = {
    scheme,
    model,
    session: () => ({ name: sessionName, events: ctx.sessions.get(sessionName)?.events.length ?? 0 }),
    tools: () => ctx.tools.list().map((tool) => tool.name),
    print,
    exit: () => void finish(busy ? 130 : 0),
    clear: () => {
      transcript.clear()
      turnCount = 0
      totalTools = 0
      totals.prompt = 0
      totals.completion = 0
      totals.cacheHit = 0
      totals.seconds = 0
      current = null
      addHeader()
      updateStatus()
      scrollToEnd()
    },
    expand: (index = 1) => current?.expand(index) ?? false,
  }

  /** 是斜杠命令就地执行并返回 true（不做模型调用）。 */
  const runCommand = (input: string): boolean => {
    const parsed = parseCommand(input)
    if (!parsed) return false
    const command = findCommand(commands, parsed.name)
    if (!command) {
      print(fns.red('✗ ') + fns.dim(`未知命令 /${parsed.name}`) + fns.faint('  · /help 查看可用命令'))
      return true
    }
    command.run(commandContext, parsed.args)
    return true
  }

  // 输入 `/` 弹出命令候选（pi-tui 原生斜杠补全）
  const autocomplete: AutocompleteProvider = Object.assign(
    new CombinedAutocompleteProvider(slashCommands(commands), options.cwd),
    { triggerCharacters: ['/', '@'] },
  )
  editor.setAutocompleteProvider(autocomplete)

  // ⑥ 提交：斜杠命令优先，其余送给模型
  editor.onSubmit = (text: string) => {
    const input = text.trim()
    if (!input) return
    editor.setText('')
    if (runCommand(input)) return
    if (busy) return

    busy = true
    turnCount++
    updateStatus()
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
      }
    })()
  }

  // ⑦ 终端信号（不是功能入口）：Ctrl+C 中断 / 连按两次退出；Ctrl+D 退出
  const exitCount = { value: 0 }
  tui.addInputListener((data) => {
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
