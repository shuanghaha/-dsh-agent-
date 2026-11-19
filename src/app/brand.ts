/**
 * 品牌与空态：单行品牌头组件、DSH 像素位图（背景色块渲染）、空态引导块。
 *
 * 像素 logo 只出现在空态——19 列位图在 5 行高内既不可辨识、又会与信息行错位
 * （v3.1 实拍问题）；常驻头部退化为 1 行文字。
 *
 * @module dsh-mini/app
 */

import { getTerminalColorMode, visibleWidth } from '@earendil-works/pi-tui'
import type { Component } from '@earendil-works/pi-tui'
import { showLogo } from './layout.ts'
import type { ThemeFns } from './theme.ts'

/** 空态的入门示例：给「能做什么」三个具体出口，比一句抽象描述有用得多。 */
const EXAMPLES = ['/help 看全部命令', '查 requests 的依赖树', '总结这个仓库的结构']

/** 每字母 5 列 × 5 行的位图（1 = 像素点亮）。 */
const GLYPHS: Record<string, string[]> = {
  D: ['01111', '10001', '10001', '10001', '01111'],
  S: ['01111', '10000', '01111', '00001', '01111'],
  H: ['10001', '10001', '11111', '10001', '10001'],
}

const GAP = '00'
export const LOGO_COLS = 19
export const LOGO_ROWS = 5

/** 合成位图：D + 间隙 + S + 间隙 + H → 19×5。 */
export const LOGO_BITMAP: string[] = (() => {
  const rows: string[] = []
  for (let r = 0; r < 5; r++) {
    rows.push(GLYPHS.D![r]! + GAP + GLYPHS.S![r]! + GAP + GLYPHS.H![r]!)
  }
  return rows
})()

/**
 * 位图 → 全块字符行（一行字符 = 一行像素）。
 *
 * 仅在终端不支持背景色时使用；主路径见 `logoBlockLines()`。
 */
export function bitmapToBlocks(bitmap: readonly string[], colorFn: (s: string) => string): string[] {
  return bitmap.map((row) => colorFn(row.replace(/1/g, '█').replace(/0/g, ' ')))
}

function triplet(hex: string): string {
  const value = parseInt(hex.replace('#', ''), 16)
  return `${(value >> 16) & 0xff};${(value >> 8) & 0xff};${value & 0xff}`
}

/**
 * 位图 → 前景块字符行，**每个像素占 2 列**。
 *
 * 两点是被实测定下来的：
 * - 不能用背景色块：行合成器会把"只有背景色"的段吃掉，logo 直接消失（v3.1 的同款坑）。
 * - 不能 1 像素 1 列：终端字符格约 1:2（宽:高），5×5 位图会被纵向拉长，字母竖长变形。
 */
export function logoLines(color: string): string[] {
  const fg = getTerminalColorMode() === 'truecolor' ? `38;2;${triplet(color)}` : '38;5;111'
  return LOGO_BITMAP.map((row) =>
    row
      .split(/(0+|1+)/)
      .map((segment) =>
        segment === ''
          ? ''
          : segment.startsWith('1')
            ? `\x1b[${fg}m${'██'.repeat(segment.length)}\x1b[39m`
            : '  '.repeat(segment.length),
      )
      .join(''),
  )
}

export interface HeaderOptions {
  version: string
  model: string
  sessionName: string
}

/**
 * 单行品牌头的文本。宽度不足时按「右侧整体 → 只留模型 → 只留左侧」收缩，
 * 保证任何宽度下都不折行——折行会破坏 header 只占 1 行的预算。
 */
export function headerText(options: HeaderOptions, fns: ThemeFns, width: number): string {
  const left = fns.blue('▍') + fns.text('dsh') + ' ' + fns.dim(`v${options.version}`)
  const right = fns.dim(`${options.model} · ${options.sessionName}`)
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
  constructor(
    private readonly options: HeaderOptions,
    private readonly fns: ThemeFns,
  ) {}

  invalidate(): void {}

  render(width: number): string[] {
    return [headerText(this.options, this.fns, width)]
  }
}

/**
 * 空态：身份（像素 logo）+ 能力 + 入口。
 *
 * 高度或宽度不够时自动跳过 logo，只留两行引导；返回零行时 VStack 不占高度。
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
      for (const line of logoLines(this.fns.palette.blue)) lines.push('  ' + line)
      lines.push('')
    }
    lines.push('  ' + this.fns.text('能直接动手：读文件、搜网页、爬依赖树、派子代理'))
    lines.push('')
    for (const example of EXAMPLES) lines.push('  ' + this.fns.faint('▸ ') + this.fns.dim(example))
    return lines
  }
}
