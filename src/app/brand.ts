/**
 * 品牌与空态：渐变品牌标签（启动时扫一次高光）、DSH 像素位图、空态引导块。
 *
 * 渐变只出现在品牌位——全界面唯一例外（D36）。`dsh` 标签用三段色横跨，
 * 启动后 1 秒内有一道高光从左扫到右，之后静止。
 *
 * @module dsh-mini/app
 */

import { visibleWidth } from '@earendil-works/pi-tui'
import type { Component } from '@earendil-works/pi-tui'
import { showLogo } from './layout.ts'
import { colorsDisabled } from './theme.ts'
import type { ThemeFns } from './theme.ts'

const BRAND_TEXT = '▍dsh'
/** 闪光帧数 × 间隔 ≈ 1 秒，只在启动时跑一次（常驻动画会持续吃 CPU）。 */
const SHIMMER_FRAMES = 26
const SHIMMER_TICK_MS = 40
const SHIMMER_WIDTH = 0.3

/** 每字母 5 列 × 5 行的位图（1 = 像素点亮）。 */
const GLYPHS: Record<string, string[]> = {
  D: ['01111', '10001', '10001', '10001', '01111'],
  S: ['01111', '10000', '01111', '00001', '01111'],
  H: ['10001', '10001', '11111', '10001', '10001'],
}

const GAP = '00'
export const LOGO_COLS = 19
export const LOGO_ROWS = 5

/** 空态的入门示例：给「能做什么」三个具体出口，比一句抽象描述有用得多。 */
const EXAMPLES = ['/help 看全部命令', '查 requests 的依赖树', '总结这个仓库的结构']

/** 合成位图：D + 间隙 + S + 间隙 + H → 19×5。 */
export const LOGO_BITMAP: string[] = (() => {
  const rows: string[] = []
  for (let r = 0; r < 5; r++) {
    rows.push(GLYPHS.D![r]! + GAP + GLYPHS.S![r]! + GAP + GLYPHS.H![r]!)
  }
  return rows
})()

function channels(hex: string): [number, number, number] {
  const value = parseInt(hex.replace('#', ''), 16)
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]
}

function hexOf(rgb: readonly [number, number, number]): string {
  return `#${rgb.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`
}

/** 两色线性插值（sRGB 直插，够用且不引入依赖）。 */
export function mixHex(from: string, to: string, t: number): string {
  const a = channels(from)
  const b = channels(to)
  return hexOf([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t])
}

/** 在三段渐变上取色，t ∈ [0, 1]。 */
export function sampleGradient(stops: readonly [string, string, string], t: number): string {
  const clamped = Math.max(0, Math.min(1, t))
  return clamped < 0.5
    ? mixHex(stops[0], stops[1], clamped / 0.5)
    : mixHex(stops[1], stops[2], (clamped - 0.5) / 0.5)
}

/** 渐变某个位置上的着色函数（`NO_COLOR` 下退化为恒等）。 */
export function brandPaint(fns: ThemeFns, t: number): (s: string) => string {
  return fns.paint(sampleGradient(fns.palette.brandStops, t))
}

/**
 * 品牌标签 `▍dsh`：逐字符取渐变；`phase` 是高光带位置（0→1 从左扫到右）。
 *
 * 高光朝 `palette.text` 混合——暗底向白、亮底向黑，两个方向上都是"变亮/变实"，
 * 不会像固定向白混合那样在亮底上把字洗掉。
 */
export function brandLabel(fns: ThemeFns, phase = Number.POSITIVE_INFINITY): string {
  const chars = [...BRAND_TEXT]
  return chars
    .map((char, index) => {
      const t = chars.length > 1 ? index / (chars.length - 1) : 0
      let hex = sampleGradient(fns.palette.brandStops, t)
      const distance = Number.isFinite(phase) ? Math.abs(t - phase) : 2
      if (distance < SHIMMER_WIDTH) {
        hex = mixHex(hex, fns.palette.text, (1 - distance / SHIMMER_WIDTH) * 0.8)
      }
      return fns.paint(hex)(char)
    })
    .join('')
}

/**
 * 位图 → 前景块字符行，**每个像素占 2 列**，每行可指定自己的渐变位置。
 *
 * 三点是被实测定下来的：
 * - 不能用背景色块：行合成器会把"只有背景色"的段吃掉，logo 直接消失（v3.1 的同款坑）。
 * - 不能 1 像素 1 列：终端字符格约 1:2（宽:高），5×5 位图会被纵向拉长，字母竖长变形。
 * - 颜色必须由调用方注入，不能自己拼 ANSI——否则 `NO_COLOR` 会漏掉它。
 */
export function logoLines(paintAt: (row: number) => (s: string) => string): string[] {
  return LOGO_BITMAP.map((row, index) => {
    const paint = paintAt(index)
    return row
      .split(/(0+|1+)/)
      .map((segment) =>
        segment === '' ? '' : segment.startsWith('1') ? paint('██'.repeat(segment.length)) : '  '.repeat(segment.length),
      )
      .join('')
  })
}

export interface HeaderOptions {
  version: string
  model: string
  sessionLabel: string
}

/**
 * 单行品牌头的文本。宽度不足时按「右侧整体 → 只留模型 → 只留左侧」收缩，
 * 保证任何宽度下都不折行——折行会破坏 header 只占 1 行的预算。
 */
export function headerText(
  options: HeaderOptions,
  fns: ThemeFns,
  width: number,
  phase = Number.POSITIVE_INFINITY,
): string {
  const left = `${brandLabel(fns, phase)} ${fns.dim(`v${options.version}`)}`
  const right = fns.dim(`${options.model} · ${options.sessionLabel}`)
  const full = width - visibleWidth(left) - visibleWidth(right)
  if (full >= 2) return left + ' '.repeat(full) + right
  const compact = width - visibleWidth(left) - visibleWidth(fns.dim(options.model))
  if (compact >= 2) return left + ' '.repeat(compact) + fns.dim(options.model)
  return left
}

/**
 * 单行品牌头组件。
 *
 * 走 `Component.render(width)` 而不是构造时用终端列数烘焙——父容器会预留滚动条/内边距，
 * 只有渲染时拿到的宽度才是真实可用宽度；顺带让 resize 自动重排。
 *
 * 启动后跑一次高光扫描（约 1s）：定时器 `unref()`，不会拖住进程退出；
 * `NO_COLOR` 下直接跳过。
 */
export class HeaderLine implements Component {
  private phase = Number.POSITIVE_INFINITY
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(
    private readonly options: HeaderOptions,
    private readonly fns: ThemeFns,
    requestRender: () => void = () => {},
  ) {
    if (!colorsDisabled()) this.shimmer(requestRender)
  }

  private shimmer(requestRender: () => void): void {
    this.phase = 0
    let frame = 0
    this.timer = setInterval(() => {
      frame += 1
      this.phase = (frame / SHIMMER_FRAMES) * (1 + SHIMMER_WIDTH)
      requestRender()
      if (frame >= SHIMMER_FRAMES) {
        if (this.timer) clearInterval(this.timer)
        this.timer = null
        this.phase = Number.POSITIVE_INFINITY
        requestRender()
      }
    }, SHIMMER_TICK_MS)
    this.timer.unref()
  }

  invalidate(): void {}

  render(width: number): string[] {
    return [headerText(this.options, this.fns, width, this.phase)]
  }
}

/**
 * 空态：身份（像素 logo）+ 能力 + 入口。
 *
 * 高度或宽度不够时自动跳过 logo，只留引导行。
 */
export class EmptyState implements Component {
  constructor(
    private readonly fns: ThemeFns,
    private readonly rows: () => number,
  ) {}

  invalidate(): void {}

  render(width: number): string[] {
    const lines: string[] = []
    if (showLogo(this.rows(), width)) {
      const rows = LOGO_ROWS - 1
      const logo = logoLines((row) => brandPaint(this.fns, rows === 0 ? 0 : row / rows))
      for (const line of logo) lines.push('  ' + line)
      lines.push('')
    }
    lines.push('  ' + this.fns.text('能直接动手：读文件、搜网页、爬依赖树、派子代理'))
    lines.push('')
    for (const example of EXAMPLES) lines.push('  ' + this.fns.faint('▸ ') + this.fns.dim(example))
    return lines
  }
}
