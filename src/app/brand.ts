/**
 * 品牌头部：单行文字品牌（`▍dsh vX` 左、`model · session` 右）。
 *
 * 像素位图与背景色块渲染保留给空态（P3），常驻头部不用——19 列位图在 5 行高内
 * 既不可辨识又会与信息行错位（v3.1 实拍问题）。
 *
 * @module dsh-mini/app
 */

import { getTerminalColorMode, visibleWidth } from '@earendil-works/pi-tui'
import type { Component } from '@earendil-works/pi-tui'
import type { ThemeFns } from './theme.ts'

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
 * 仅在终端不支持背景色时的降级路径；主路径见 `logoLines()`。
 */
export function bitmapToBlocks(bitmap: readonly string[], colorFn: (s: string) => string): string[] {
  return bitmap.map((row) => colorFn(row.replace(/1/g, '█').replace(/0/g, ' ')))
}

/**
 * 背景色块渲染：亮像素 → 背景色 + 空格，暗像素 → 纯空格。
 *
 * 背景色填满整个字符格、相邻像素紧贴；`█` 字形在多数终端字体里不满格、横向留缝，
 * 会把字母切碎（v3.1 实拍问题），故不用字符方案。
 */
export function logoLines(): string[] {
  const bg = getTerminalColorMode() === 'truecolor' ? '48;2;127;184;255' : '48;5;111'
  return LOGO_BITMAP.map((row) =>
    row
      .split(/(0+)/)
      .map((segment) =>
        segment.startsWith('1') ? `\x1b[${bg}m${' '.repeat(segment.length)}\x1b[49m` : ' '.repeat(segment.length),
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
 * 单行品牌头。宽度不足时按「右侧整体 → 只留模型 → 只留左侧」收缩，
 * 保证任何宽度下都不折行——折行会破坏 header 只占 1 行的预算。
 */
export function headerLine(options: HeaderOptions, fns: ThemeFns, width: number): string {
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
    return [headerLine(this.options, this.fns, width)]
  }
}
