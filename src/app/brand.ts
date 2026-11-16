/**
 * 品牌头部块：DSH 像素字 logo（19×5 位图，`▀▄█` 半块渲染）+ 三行信息。
 *
 * @module dsh-mini/app
 */

import { getTerminalColorMode } from '@earendil-works/pi-tui'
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
 * 位图 → 半块字符行（一行字符 = 2 行像素；奇数行末以空补底）。
 *
 * 两个像素都亮 → `█`；仅上亮 → `▀`（前景色）；仅下亮 → `▄`（前景色）；都不亮 → 空格。
 */
export function bitmapToBlocks(bitmap: readonly string[], colorFn: (s: string) => string): string[] {
  return bitmap.map((row) => colorFn(row.replace(/1/g, '█').replace(/0/g, ' ')))
}

/**
 * 背景色块渲染（v3.1）：每行像素 → 空格序列 + ANSI 24-bit 背景色段。
 * 背景色填满整个字符格，相邻像素紧贴——无 `█` 字符的字形缝隙。
 */
export function logoLines(): string[] {
  const bg = getTerminalColorMode() === 'truecolor' ? '48;2;127;184;255' : '48;5;111'
  return LOGO_BITMAP.map((row) => {
    let out = ''
    let i = 0
    while (i < row.length) {
      if (row[i] === '1') {
        let j = i
        while (row[j] === '1') j++
        out += `\x1b[${bg}m${' '.repeat(j - i)}\x1b[0m`
        i = j
      } else {
        out += ' '
        i++
      }
    }
    return out
  })
}

export interface HeaderOptions {
  version: string
  model: string
  sessionName: string
  cwd: string
}

/** 头部块：像素 logo 与三行信息并排（logo 3 行 ↔ 信息 3 行）。 */
export function headerLines(options: HeaderOptions, fns: ThemeFns): string[] {
  const logo = logoLines()
  const info = [
    fns.text('dsh-mini ') + fns.dim(`v${options.version}`),
    fns.dim(`${options.model} · session: ${options.sessionName}`),
    fns.dim(options.cwd),
  ]
  return logo.map((line, index) => line + '  ' + (info[index] ?? ''))
}
