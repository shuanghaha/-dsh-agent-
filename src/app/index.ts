/**
 * TUI 主循环：配色探测 → 视口布局（消息区滚动 + 底部 dock）→ 消费 `AgentEvent`。
 *
 * 输入侧以**斜杠命令**为唯一功能入口（`/help` 列出全部），不设功能快捷键；
 * 只保留终端级信号（Ctrl+C 中断 / 连按两次退出）。
 *
 * 布局按终端尺寸分档（见 layout.ts）：所有随宽度变化的部分都实现
 * `Component.render(width)`，不在构造时烘焙宽度，因此 resize 自动生效。
 *
 * 设计契约：core 域零改动——本模块只订阅 `AgentEvent` 并渲染。
 *
 * @module dsh-mini/app
 */

import {
  ProcessTerminal,
  TuiAltScreen,
  Text,
  matchesKey,
  Container,
  ScrollView,
  VStack,
  isViewportTUI,
  CombinedAutocompleteProvider,
} from '@earendil-works/pi-tui'
import type { AutocompleteProvider, Component, TUI } from '@earendil-works/pi-tui'
import type { Context } from 'cordis'
import type { AgentHandle } from '../core/agent/index.ts'
import { schemeForBackground, schemeFromEnv, themeFns, type ColorScheme, type ThemeFns } from './theme.ts'
import { EmptyState, HeaderLine } from './brand.ts'
import { BoxedEditor } from './editor.ts'
import { showHint, statusDetail } from './layout.ts'
import { TurnRenderer } from './mapping.ts'
import { replaySession } from './replay.ts'
import { paramSchemaOf } from './tool-view.ts'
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

/** 一行文本，内容按当前宽度现算；返回 null 表示这一行不占高度（用于窄屏收起）。 */
class Line implements Component {
  constructor(private readonly content: (width: number) => string | null) {}

  invalidate(): void {}

  render(width: number): string[] {
    const text = this.content(width)
    return text === null ? [] : [text]
  }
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
    // preserveScreen 在这里的含义是「退出时不要回写画面」：默认 stop() 会把最后一帧整屏
    // 重新打印到主缓冲区（header / 状态行 / 输入框边线 / 提示行），每退出一次就在
    // scrollback 里留一块残影。终端模式恢复与它无关，stop() 两种模式都会做。
    tui.stop({ preserveScreen: true })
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
  // Text 默认 paddingX=1 / paddingY=1，会额外加 1 列缩进和上下空行；行距由我们自己控制，一律 0。
  const print = (text: string): void => {
    transcript.addChild(new Text(text, 0, 0))
    scrollToEnd()
    tui.requestRender()
  }

  // ② 品牌头：恒占 1 行；cwd 单独一行，随消息滚走
  const addHeader = (): void => {
    transcript.addChild(
      new HeaderLine({ version, model, sessionName }, fns, () => {
        if (!finished) tui.requestRender()
      }),
    )
    print(fns.faint(options.cwd))
  }
  addHeader()

  // ③ 空态：没有历史时给出身份 + 能力 + 入口；首条消息或清屏后增删
  let empty: EmptyState | null = null
  const showEmpty = (): void => {
    if (empty) return
    empty = new EmptyState(fns, () => terminal.rows)
    transcript.addChild(empty)
    tui.requestRender()
  }
  const hideEmpty = (): void => {
    if (!empty) return
    transcript.removeChild(empty)
    empty = null
  }

  // ④ 回放（历史会话）；没有历史才显示空态
  const existing = ctx.sessions.get(sessionName)
  if (existing && existing.events.length) {
    replaySession(ctx, transcript, existing, fns)
    scrollToEnd()
  } else {
    showEmpty()
  }

  // ⑤ dock：状态行（1）→ 输入（Editor 自带上下边线，3）→ 提示行（1）
  let busy = false
  let activeController: AbortController | null = null
  let current: TurnRenderer | null = null
  let turnCount = 0
  let totalTools = 0
  /** 最近一次请求的 prompt token 数（上下文长度），由 core 在 turn-end 透出。 */
  let contextTokens: number | undefined
  const totals = { prompt: 0, completion: 0, cacheHit: 0, seconds: 0 }
  const fmtTok = (n: number): string =>
    n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n)

  // 三档灰承担层级：状态词（dim）→ 主干计数（text）→ 性能指标（faint）。
  const status = new Line((width) => {
    const detail = statusDetail(width)
    const dot = busy ? fns.orange('●') : fns.green('●')
    const head = [`${turnCount} turns`]
    if (detail !== 'turns') head.push(`${totalTools} tools`)
    const tail: string[] = []
    if (detail !== 'turns') {
      const totalTok = totals.prompt + totals.completion
      if (totalTok) {
        tail.push(`${fmtTok(totalTok)} tok`)
        if (detail === 'all' && totals.seconds > 0) {
          tail.push(`${Math.round(totals.completion / totals.seconds)} tok/s`)
        }
      }
      if (totals.cacheHit) tail.push(`缓存 ${Math.round((totals.cacheHit / totals.prompt) * 100)}%`)
      if (contextTokens) tail.push(`上下文 ${fmtTok(contextTokens)}`)
    }
    const left = `${dot} ${fns.dim(busy ? 'running' : 'idle')}  ${fns.text(head.join(' · '))}`
    return tail.length ? left + '  ' + fns.faint(tail.join(' · ')) : left
  })

  // shortcut: dock 是 5 行（Editor 自绘上下两条边线各占 1 行）；要压到 3 行必须
  // 连边框绘制一起覆写，等屏幕高度成为真实痛点时再动。
  const editor = new BoxedEditor(tui, editorTheme(fns) as never, { paddingX: 1 })
  const hint = new Line(() => {
    if (!showHint(terminal.rows)) return null
    return busy
      ? fns.yellow('● ') + fns.dim('正在生成… · ctrl+c 中断')
      : fns.yellow('▶ ') + fns.dim('esc 清空 · /help 命令 · ctrl+c 两次退出')
  })

  if (isViewportTUI(tui)) {
    tui.setLayoutRoot(
      new VStack([
        { component: scrollView, basis: 0, grow: 1, minSize: 1 },
        { component: new VStack([editor, status, hint]), basis: 'auto', shrink: 0 },
      ]),
    )
  } else {
    // 非 viewport 环境兜底：退化为追加式
    tui.addChild(transcript)
    tui.addChild(editor)
    tui.addChild(status)
    tui.addChild(hint)
  }

  // 必须显式设焦点：TUI 的 focusedComponent 初始为 null，且不会自动聚焦，
  // 而 handleTerminalInput 在无焦点时直接丢弃按键——不设的话输入框永远打不进字。
  tui.setFocus(editor)

  const updateStatus = (): void => {
    tui.requestRender()
  }

  // ⑥ 斜杠命令：唯一的功能入口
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
      empty = null
      turnCount = 0
      totalTools = 0
      totals.prompt = 0
      totals.completion = 0
      totals.cacheHit = 0
      totals.seconds = 0
      current = null
      addHeader()
      showEmpty()
      updateStatus()
      scrollToEnd()
    },
    // shortcut: 只能展开最近一轮的条目（current 只留最后一个渲染器）；
    // 跨轮回溯需把 ToolEntry 提到 index 层统一管理，等有人真的要回看多轮时再升级。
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

  // ⑦ 提交：斜杠命令优先，其余送给模型
  editor.onSubmit = (text: string) => {
    const input = text.trim()
    if (!input) return
    editor.setText('')
    if (runCommand(input)) return
    if (busy) return

    hideEmpty()
    busy = true
    turnCount++
    // turn 之间留一空行：对话的呼吸感全靠它，挤在一起会读成一段连续输出
    if (turnCount > 1) print('')
    updateStatus()
    // 先打用户消息再建渲染器：渲染器构造时就会挂 Loader，顺序反了 spinner 会跑到消息上方
    print(fns.faint('> ') + fns.text(input))
    const turn = new TurnRenderer(
      tui,
      transcript,
      fns,
      () => terminal.columns,
      // 参数摘要按工具自己的 JSON Schema 取主字段：插件新增的工具无需改渲染层
      (toolName) => paramSchemaOf(ctx.tools.get(toolName)?.parameters),
    )
    current = turn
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
            if (event.contextTokens !== undefined) contextTokens = event.contextTokens
            turn.end(event.reason, event.error)
            break
          }
        }
      } catch (error) {
        turn.end('error', error instanceof Error ? error.message : String(error))
      } finally {
        const u = turn.usage
        totals.prompt += u?.promptTokens ?? 0
        totals.completion += u?.completionTokens ?? 0
        totals.cacheHit += u?.cacheHitTokens ?? 0
        totals.seconds += turn.elapsedMs / 1000
        totalTools += turn.tools
        busy = false
        // 不置空 current：turn 结束后仍要能用 /expand 回看工具详情（/clear 时才清）
        activeController = null
        updateStatus()
      }
    })()
  }

  // ⑧ 终端信号（不是功能入口）：Ctrl+C 中断 / 连按两次退出；Ctrl+D 退出
  const exitCount = { value: 0 }
  tui.addInputListener((data) => {
    // Esc 在 turn 进行中是「取消」，交给编辑器会把这次按键变成清空输入——两者都要，
    // 但取消优先；空闲时仍由 Editor 处理（清空输入）。
    if (busy && matchesKey(data, 'esc')) {
      activeController?.abort()
      exitCount.value = 0
      return { consume: true }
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

  const code = await done
  return code
}

/**
 * Editor 主题：所有颜色都经 `ThemeFns` 取，因此 `NO_COLOR` 下自动退化为无样式。
 * 之前这里直接调 styleText/parseColor，绕过了主题层——设了 NO_COLOR 仍然出颜色。
 */
function editorTheme(fns: ThemeFns): Record<string, unknown> {
  return {
    borderColor: fns.line,
    selectList: {
      selectedPrefix: fns.orange,
      selectedText: fns.text,
      description: fns.faint,
      scrollInfo: fns.faint,
      noMatch: fns.faint,
    },
  }
}
