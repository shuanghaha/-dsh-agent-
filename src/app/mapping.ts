/**
 * AgentEvent → pi-tui 组件的映射：Thinking Loader → Markdown 流式 → 工具折叠条。
 *
 * 所有颜色都经 `ThemeFns` 取，模块内不持有色值——暗/亮色板切换只改 theme.ts。
 * 工具详情由 `/expand` 驱动（不设快捷键），见 `expand()`。
 *
 * @module dsh-mini/app
 */

import { Loader, Markdown, Text, styleText, parseColor, getTerminalColorMode } from '@earendil-works/pi-tui'
import type { TUI, Container } from '@earendil-works/pi-tui'
import type { LlmUsage } from '../llm/llm/types.ts'
import { DETAIL_MAX_LINES, summaryLimit } from './layout.ts'
import type { ThemeFns } from './theme.ts'

const ERROR_LINE_MAX = 60
const FLUSH_MS = 16

export function summarizeJson(json: string, max = 60): string {
  return json.length > max ? json.slice(0, max) + '…' : json
}

/**
 * 失败时的「下一步」建议。
 *
 * 只按可识别的错误特征给出可执行动作；识别不了就不编建议，只指向命令。
 */
export function errorAdvice(message: string): string {
  if (/api key|401|403|unauthor/i.test(message)) return '检查 .env 里的 DEEPSEEK_API_KEY，或用 /model 确认模型'
  if (/429|rate.?limit/i.test(message)) return '等一会儿再试，或用 /model 换一个模型'
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|fetch failed|idle/i.test(message)) return '检查网络与代理后重试'
  if (/max.?steps/i.test(message)) return '把问题拆小重试，或用 /session 查看已发生的事件'
  return '/session 查看会话，/help 查看可用命令'
}

/** Markdown 元素主题（v1：结构保真 + 基础样式）。 */
export function markdownTheme(fns: ThemeFns): Record<string, (s: string) => string> {
  const mode = getTerminalColorMode()
  const bold = (s: string) => styleText(s, { bold: true }, mode)
  const italic = (s: string) => styleText(s, { italic: true }, mode)
  const id = (s: string) => s
  return {
    heading: bold,
    link: fns.blue,
    linkUrl: fns.dim,
    code: fns.text,
    codeBlock: fns.text,
    codeBlockBorder: id,
    quote: fns.dim,
    quoteBorder: id,
    hr: fns.faint,
    listBullet: fns.dim,
    bold,
    italic,
    strikethrough: id,
    underline: id,
  }
}

interface ToolEntry {
  id: string
  name: string
  row: Text
  detail: string
  failed: boolean
}

/**
 * 一个 turn 的渲染状态机：Loader → Markdown（多段）→ 工具条 → 结束。
 *
 * 工具调用会"关闭"当前 Markdown 段（新文本开启新段），保证工具条在消息流中的顺序正确。
 */
export class TurnRenderer {
  steps = 0
  tools = 0
  private startedAt = Date.now()
  private loader: Loader | null = null
  private md: Markdown | null = null
  private buffer = ''
  private firstSection = true
  private timer: ReturnType<typeof setTimeout> | null = null
  private toolEntries: ToolEntry[] = []
  private expandedDetail: { entry: ToolEntry; component: Text } | null = null
  private statusLine: Text | null = null
  usage: LlmUsage | null = null

  constructor(
    private readonly tui: TUI,
    private readonly transcript: Container,
    private readonly scrollToEnd: () => void,
    private readonly fns: ThemeFns,
    /** 当前终端列数与行数；摘要与详情长度按断点裁剪（见 layout.ts）。 */
    private readonly columns: () => number,
    loaderMessage = 'Thinking…',
  ) {
    this.loader = new Loader(this.tui, fns.orange, fns.dim, loaderMessage, {
      frames: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
      intervalMs: 80,
    })
    this.transcript.addChild(this.loader)
    this.loader.start()
  }

  /** 用户回显（发送即打印 `> …`）。 */
  echoUser(text: string): void {
    this.transcript.addChild(new Text(this.fns.faint('> ') + this.fns.text(text)))
    this.scrollToEnd()
    this.tui.requestRender()
  }

  onDelta(text: string): void {
    this.buffer += text
    if (this.loader) {
      this.tui.removeChild(this.loader)
      this.loader.stop()
      this.loader = null
    }
    if (!this.md) {
      const prefix = this.firstSection ? this.fns.orange('● ') : ''
      this.md = new Markdown(prefix + this.buffer, 0, 0, markdownTheme(this.fns) as never)
      this.transcript.addChild(this.md)
      this.tui.requestRender()
      this.firstSection = false
    }
    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null
        this.md?.setText(this.prefix() + this.buffer)
      }, FLUSH_MS)
    }
  }

  private prefix(): string {
    return this.firstSection ? this.fns.orange('● ') : ''
  }

  private flushPending(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.md) this.md.setText(this.prefix() + this.buffer)
  }

  private closeSection(): void {
    this.flushPending()
    this.md = null
    this.buffer = ''
  }

  onToolCall(toolCallId: string, name: string, argsJson: string): void {
    this.closeSection()
    this.tools++
    const summary = summarizeJson(argsJson, summaryLimit(this.columns()))
    const row = new Text(this.fns.toolRow(`▓ ${name} ${summary}  (/expand 查看)`, false))
    this.transcript.addChild(row)
    this.tui.requestRender()
    this.toolEntries.push({ id: toolCallId, name, row, detail: '', failed: false })
  }

  /**
   * 按 toolCallId 精确回填：同名工具并发时（`read` × 3）只能靠 id 区分，
   * 按名字逆序匹配会把结果串到别的折叠条上。name 兜底保留给缺 id 的事件。
   */
  onToolResult(toolCallId: string, name: string, isError: boolean, content: string): void {
    const entry =
      this.toolEntries.find((item) => item.id === toolCallId) ??
      [...this.toolEntries].reverse().find((item) => item.name === name)
    if (!entry) return
    entry.detail = content
    entry.failed = isError
    if (isError) {
      const first = content.split('\n')[0]!.slice(0, ERROR_LINE_MAX)
      entry.row.setText(this.fns.toolRow(`▓ ⚠ ${name} failed: ${first}  (/expand)`, true))
    }
  }

  onUsage(next: LlmUsage): void {
    this.usage = this.usage
      ? {
          promptTokens: this.usage.promptTokens + next.promptTokens,
          completionTokens: this.usage.completionTokens + next.completionTokens,
          cacheHitTokens: (this.usage.cacheHitTokens ?? 0) + (next.cacheHitTokens ?? 0),
        }
      : next
  }

  get elapsedMs(): number {
    return Date.now() - this.startedAt
  }

  /**
   * 展开/收起第 n 条已返回结果的工具详情（从 1 数，1 = 最近）。
   *
   * 同一时刻只展开一条：换一条时先收起旧的；再点同一条即收起。
   * 详情超过 `DETAIL_MAX_LINES` 行时截断，避免一次工具输出吃掉整屏。
   * 返回是否发生了展开或收起——没有可展开项时返回 false，由调用方提示。
   */
  expand(index = 1): boolean {
    const withDetail = [...this.toolEntries].reverse().filter((item) => item.detail)
    const target = withDetail[index - 1]
    const previous = this.expandedDetail
    if (previous) {
      this.tui.removeChild(previous.component)
      if (this.statusLine) {
        // 重排：把状态行放回末尾
        this.tui.removeChild(this.statusLine)
        this.transcript.addChild(this.statusLine)
      }
      this.tui.requestRender()
      this.expandedDetail = null
      if (previous.entry === target) return true
    }
    if (!target) return previous !== null

    const all = target.detail.split('\n')
    const shown = all.slice(0, DETAIL_MAX_LINES)
    const rest = all.length - shown.length
    const body = rest > 0 ? `${shown.join('\n')}\n… (+${rest} 行)` : shown.join('\n')

    const component = new Text(
      styleText(
        body,
        { fg: parseColor(this.fns.palette.dim), bg: parseColor(this.fns.palette.surface) },
        getTerminalColorMode(),
      ),
    )
    if (this.statusLine) this.tui.removeChild(this.statusLine)
    this.transcript.addChild(component)
    this.tui.requestRender()
    if (this.statusLine) this.transcript.addChild(this.statusLine)
    this.expandedDetail = { entry: target, component }
    return true
  }

  /**
   * turn 结束：刷新缓冲、清 Loader、打印末行。
   *
   * 失败走三段式（发生什么 / 为什么 / 下一步），原因与建议都留在 transcript 里可回溯。
   */
  end(reason: string, detail?: string): void {
    if (this.loader) {
      this.tui.removeChild(this.loader)
      this.loader.stop()
      this.loader = null
    }
    this.closeSection()
    const seconds = ((Date.now() - this.startedAt) / 1000).toFixed(1)
    if (reason === 'aborted') {
      this.transcript.addChild(new Text(this.fns.dim('● (cancelled)')))
      return
    }
    if (reason === 'error') {
      this.transcript.addChild(new Text(this.fns.red('● ✖ turn 失败')))
      if (detail) {
        const first = detail.split('\n')[0]!.slice(0, 160)
        this.transcript.addChild(new Text('  ' + this.fns.dim('原因：') + this.fns.text(first)))
        this.transcript.addChild(new Text('  ' + this.fns.dim('下一步：') + this.fns.dim(errorAdvice(detail))))
      }
      return
    }
    this.statusLine = new Text(
      this.fns.orange('● ') + this.fns.dim(`1 turn · ${this.tools} tools · ${seconds}s`),
    )
    this.transcript.addChild(this.statusLine)
  }
}
