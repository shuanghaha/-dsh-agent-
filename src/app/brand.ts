/**
 * 品牌与空态：渐变品牌标签（启动时扫一次高光）、皮卡丘像素位图、空态引导块。
 *
 * 渐变只出现在品牌位——全界面唯一例外（D36）：`dsh` 标签三段色横跨，
 * 启动后 1 秒内有一道高光从左扫到右，之后静止；空态 logo 的体色也扫同一道高光。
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

/**
 * 皮卡丘风格位图：24×16 像素，'0' 空、'1' 体色、'2' 描边与耳尖、'3' 腮红、
 * '4' 眼中高光、'5' 下颌阴影、'6' 墨色（眼、鼻、嘴）。渲染时 1 像素 = 1 列 × 半行。
 */
export const LOGO_BITMAP: string[] = [
  '222222000000000000222222',
  '022222000000000000222220',
  '021111200000000002111120',
  '002111200022220002111200',
  '002111122211112221111200',
  '002111111111111111111200',
  '000211111111111111112000',
  '000211146611114661112000',
  '000021146611114661120000',
  '000211166611116661112000',
  '002111111116611111111200',
  '002133311161161113331200',
  '002533331116611133335200',
  '000233331111111133332000',
  '000023311111111113320000',
  '000002255555555552200000',
]

/** 位图像素宽度（渲染时 1 像素 = 1 列）。 */
export const LOGO_COLS = 24
/** 位图像素行数（渲染时 2 像素 = 1 行终端）。 */
export const LOGO_ROWS = LOGO_BITMAP.length
/** 渲染后的终端行数。 */
export const LOGO_LINES = LOGO_ROWS / 2

/** 空态的入门示例：给「能做什么」三个具体出口，比一句抽象描述有用得多。 */
const EXAMPLES = ['/help 看全部命令', '查 requests 的依赖树', '总结这个仓库的结构']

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

/**
 * 一次性高光扫描（约 1s）：返回读取当前相位的函数；定时器 `unref()`，
 * 不拖住进程退出。`NO_COLOR` 由调用方自行跳过。
 */
export function shimmerSweep(requestRender: () => void): () => number {
  let phase = Number.POSITIVE_INFINITY
  let frame = 0
  const timer = setInterval(() => {
    frame += 1
    phase = (frame / SHIMMER_FRAMES) * (1 + SHIMMER_WIDTH)
    requestRender()
    if (frame >= SHIMMER_FRAMES) {
      clearInterval(timer)
      phase = Number.POSITIVE_INFINITY
      requestRender()
    }
  }, SHIMMER_TICK_MS)
  timer.unref()
  return () => phase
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

/** 位图上色：返回该像素的十六进制色（'1' 体色 / '2' 描边 / '3' 腮红 / '4' 眼中高光 / '5' 阴影 / '6' 墨色）。 */
export type LogoPaint = (kind: string, col: number, pixelRow: number) => string

/** 把「前景（+ 可选背景）」变成带 ANSI 的字符段；`NO_COLOR` 由实现兜底。 */
export type LogoApply = (fg: string, bg: string | undefined) => (s: string) => string

/**
 * 位图 → 半块字符行，**逐格精确还原**：上下两像素同色时合成 █（纯前景），
 * 异色时用 ▀ 前景=上、背景=下——一个字符同时携带两种颜色，不丢任何像素。
 * 旧方案「按优先级取一种颜色」会吃掉描边转角与眼中高光，这里彻底解决。
 *
 * 颜色必须由调用方注入（经 `fns.paint` / `fns.paintCell`），不能自己拼 ANSI——
 * 否则 `NO_COLOR` 会漏掉它。`bitmap` 参数供测试注入小位图。
 */
export function logoLines(
  paint: LogoPaint,
  apply: LogoApply,
  bitmap: readonly string[] = LOGO_BITMAP,
): string[] {
  const cols = bitmap[0]?.length ?? 0
  const lines: string[] = []
  for (let row = 0; row < bitmap.length; row += 2) {
    const top = bitmap[row]!
    const bottom = bitmap[row + 1] ?? ''
    let line = ''
    for (let col = 0; col < cols; col++) {
      const up = top[col] ?? '0'
      const down = bottom[col] ?? '0'
      const upHex = up !== '0' ? paint(up, col, row) : undefined
      const downHex = down !== '0' ? paint(down, col, row + 1) : undefined
      if (!upHex && !downHex) {
        line += ' '
      } else if (!downHex) {
        line += apply(upHex!, undefined)('▀')
      } else if (!upHex) {
        line += apply(downHex!, undefined)('▄')
      } else if (upHex === downHex) {
        line += apply(upHex, undefined)('█')
      } else {
        line += apply(upHex, downHex)('▀')
      }
    }
    lines.push(line)
  }
  return lines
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
 */
export class HeaderLine implements Component {
  private phase: () => number = () => Number.POSITIVE_INFINITY

  constructor(
    private readonly options: HeaderOptions,
    private readonly fns: ThemeFns,
    requestRender: () => void = () => {},
  ) {
    if (!colorsDisabled()) this.phase = shimmerSweep(requestRender)
  }

  invalidate(): void {}

  render(width: number): string[] {
    return [headerText(this.options, this.fns, width, this.phase())]
  }
}

/**
 * 空态：身份（皮卡丘像素画）+ 能力 + 入口。
 *
 * 高度或宽度不够时自动跳过 logo，只留引导行。体色、描边、阴影、高光、墨色取自
 * `palette.logo`，腮红复用主题红；高光带按列横扫一次（与品牌标签同款）。
 */
export class EmptyState implements Component {
  private phase: () => number = () => Number.POSITIVE_INFINITY

  constructor(
    private readonly fns: ThemeFns,
    private readonly rows: () => number,
    requestRender: () => void = () => {},
  ) {
    if (!colorsDisabled()) this.phase = shimmerSweep(requestRender)
  }

  invalidate(): void {}

  render(width: number): string[] {
    const lines: string[] = []
    if (showLogo(this.rows(), width)) {
      const phase = this.phase()
      const span = LOGO_COLS - 1
      const { logo } = this.fns.palette
      const paint: LogoPaint = (kind, col) => {
        let hex: string
        switch (kind) {
          case '2':
            hex = logo.outline
            break
          case '3':
            hex = this.fns.palette.red
            break
          case '4':
            hex = logo.eye
            break
          case '5':
            hex = logo.shade
            break
          case '6':
            hex = logo.ink
            break
          default:
            hex = logo.body
        }
        if (kind === '1' && Number.isFinite(phase)) {
          const distance = Math.abs(col / span - phase)
          if (distance < SHIMMER_WIDTH) {
            hex = mixHex(hex, this.fns.palette.text, (1 - distance / SHIMMER_WIDTH) * 0.8)
          }
        }
        return hex
      }
      const apply: LogoApply = (fg, bg) => (bg ? this.fns.paintCell(fg, bg) : this.fns.paint(fg))
      for (const line of logoLines(paint, apply)) lines.push('  ' + line)
      lines.push('')
    }
    lines.push('  ' + this.fns.text('能直接动手：读文件、搜网页、爬依赖树、派子代理'))
    lines.push('')
    for (const example of EXAMPLES) lines.push('  ' + this.fns.faint('▸ ') + this.fns.dim(example))
    return lines
  }
}
