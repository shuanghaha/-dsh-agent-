/**
 * AgentEvent → pi-tui 组件的映射：Thinking Loader → Markdown 流式 → 工具折叠条。
 *
 * 所有颜色都经 `ThemeFns` 取，模块内不持有色值——暗/亮色板切换只改 theme.ts。
 * 工具详情由 `/expand` 驱动（不设快捷键），见 `expand()`。
 *
 * @module dsh-mini/app
 */

import { Loader, Markdown, Text, styleText, getTerminalColorMode } from '@earendil-works/pi-tui'
import type { TUI, Container } from '@earendil-works/pi-tui'
import type { LlmUsage } from '../llm/llm/types.ts'
import { DETAIL_MAX_LINES, summaryLimit } from './layout.ts'
import {
  formatSearchDetail,
  parseSearchDigest,
  summarizeToolArgs,
  summarizeToolResult,
  type ParamSchema,
} from './tool-view.ts'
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

/** 整行文本一律零内边距：`Text` 默认 paddingX/Y 各 1，会破坏左对齐并撑出空行。 */
function line(text: string): Text {
  return new Text(text, 0, 0)
}

interface ToolEntry {
  id: string
  name: string
  row: Text
  /** 调用行上的参数摘要（结果回来时还要复用，所以留在 entry 里）。 */
  args: string
  startedAt: number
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
  /** 本段前缀（`● `）；只有第一段带圆点，flush 之间必须保持不变。 */
  private bullet = ''
  private timer: ReturnType<typeof setTimeout> | null = null
  private toolEntries: ToolEntry[] = []
  private expandedDetail: { entry: ToolEntry; component: Text } | null = null
  usage: LlmUsage | null = null

  constructor(
    private readonly tui: TUI,
    private readonly transcript: Container,
    private readonly fns: ThemeFns,
    /** 当前终端列数与行数；摘要与详情长度按断点裁剪（见 layout.ts）。 */
    private readonly columns: () => number,
    /** 按工具名取参数 schema；缺省时参数摘要退回通用启发式（见 tool-view）。 */
    private readonly schemaFor: (name: string) => ParamSchema | undefined = () => undefined,
    loaderMessage = 'Thinking…',
  ) {
    this.loader = new Loader(this.tui, fns.orange, fns.dim, loaderMessage, {
      frames: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
      intervalMs: 80,
    })
    this.transcript.addChild(this.loader)
    this.loader.start()
  }

  onDelta(text: string): void {
    this.buffer += text
    // 注意：Loader / 详情块都挂在 transcript 容器里，移除必须对容器调用；
    // 对 tui 调 removeChild 是空操作（AltScreen 的根是布局树，不是这些组件）。
    if (this.loader) {
      this.transcript.removeChild(this.loader)
      this.loader.stop()
      this.loader = null
    }
    if (!this.md) {
      this.bullet = this.firstSection ? this.fns.orange('● ') : ''
      this.md = new Markdown(this.bullet + this.buffer, 0, 0, markdownTheme(this.fns) as never)
      this.transcript.addChild(this.md)
      this.tui.requestRender()
      this.firstSection = false
    }
    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null
        this.md?.setText(this.bullet + this.buffer)
      }, FLUSH_MS)
    }
  }

  private flushPending(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.md) this.md.setText(this.bullet + this.buffer)
  }

  private closeSection(): void {
    this.flushPending()
    this.md = null
    this.buffer = ''
    this.bullet = ''
  }

  onToolCall(toolCallId: string, name: string, argsJson: string): void {
    this.closeSection()
    this.tools++
    const args = summarizeToolArgs(name, argsJson, summaryLimit(this.columns()), this.schemaFor(name))
    const row = line(this.fns.toolRow(` ${name} ${args}  (/expand)`, false))
    this.transcript.addChild(row)
    this.tui.requestRender()
    this.toolEntries.push({ id: toolCallId, name, args, startedAt: Date.now(), row, detail: '', failed: false })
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
      entry.row.setText(this.fns.toolRow(` ⚠ ${name} 失败：${first}  (/expand)`, true))
      return
    }
    // 参考 agent-harness 的结果行：给出「条数 · 耗时」，不展开也能判断有没有搜到东西
    const meta = summarizeToolResult(name, content)
    const elapsed = Date.now() - entry.startedAt
    entry.row.setText(this.fns.toolRow(` ${name} ${entry.args} · ${meta} · ${elapsed} ms  (/expand)`, false))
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

  /** 可展开（结果已返回）的条目数——/expand 跨轮定位用，顺序与 expand() 的「最近在前」一致。 */
  get detailCount(): number {
    return this.toolEntries.filter((entry) => entry.detail).length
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
      this.transcript.removeChild(previous.component)
      this.tui.requestRender()
      this.expandedDetail = null
      if (previous.entry === target) return true
    }
    if (!target) return previous !== null

    // 搜索结果按结构重排（查询 + 每条一行），其余工具仍按原文截断
    const digest = target.name === 'web_search' ? parseSearchDigest(target.detail) : undefined
    const all = digest ? formatSearchDetail(digest) : target.detail.split('\n')
    const shown = all.slice(0, DETAIL_MAX_LINES)
    const rest = all.length - shown.length
    const body = rest > 0 ? `${shown.join('\n')}\n… (+${rest} 行)` : shown.join('\n')

    const component = line(this.fns.detailBlock(body))
    // 插在工具行正下方，而不是追加到消息流末尾——展开的内容必须紧贴它所属的那一行
    const anchor = this.transcript.children.indexOf(target.row)
    if (anchor >= 0) this.transcript.children.splice(anchor + 1, 0, component)
    else this.transcript.addChild(component)
    this.tui.requestRender()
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
      this.transcript.removeChild(this.loader)
      this.loader.stop()
      this.loader = null
    }
    this.closeSection()
    if (reason === 'aborted') {
      this.transcript.addChild(line(this.fns.dim('● (cancelled)')))
      return
    }
    if (reason === 'error') {
      this.transcript.addChild(line(this.fns.red('● ✖ turn 失败')))
      if (detail) {
        const first = detail.split('\n')[0]!.slice(0, 160)
        this.transcript.addChild(line('  ' + this.fns.dim('原因：') + this.fns.text(first)))
        this.transcript.addChild(line('  ' + this.fns.dim('下一步：') + this.fns.dim(errorAdvice(detail))))
      }
      return
    }
  }
}
