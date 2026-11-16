/**
 * TUI 主题：9 个语义色位，Truecolor → 256 → 16 自动降级（pi-tui 颜色系统）。
 *
 * @module dsh-mini/app
 */

import { getTerminalColorMode, parseColor, styleText, type TerminalColorMode } from '@earendil-works/pi-tui'

export const COLORS = {
  text: '#d4d4d4',
  dim: '#8a8a8a',
  faint: '#5a5a5a',
  orange: '#d97757',
  blue: '#7fb8ff',
  yellow: '#d4a72c',
  red: '#e5534b',
  green: '#28c840',
  line: '#2a2a28',
} as const

export type ThemeFns = {
  text: (s: string) => string
  dim: (s: string) => string
  faint: (s: string) => string
  orange: (s: string) => string
  blue: (s: string) => string
  yellow: (s: string) => string
  red: (s: string) => string
  green: (s: string) => string
  /** 行级分隔线 */
  line: (s: string) => string
}

export function themeFns(): ThemeFns {
  let cached: TerminalColorMode | null = null
  const mode = (): TerminalColorMode => (cached ??= getTerminalColorMode())
  const fg = (hex: string) => (s: string) => styleText(s, { fg: parseColor(hex) }, mode())
  return {
    text: fg(COLORS.text),
    dim: fg(COLORS.dim),
    faint: fg(COLORS.faint),
    orange: fg(COLORS.orange),
    blue: fg(COLORS.blue),
    yellow: fg(COLORS.yellow),
    red: fg(COLORS.red),
    green: fg(COLORS.green),
    line: fg(COLORS.line),
  }
}

/** 工具折叠条背景条（含前景），失败态用红底红字。 */
export function toolRow(text: string, failed: boolean): string {
  const bg = failed ? '#2a1f1f' : '#232320'
  const fgHex = failed ? COLORS.red : COLORS.text
  return styleText(text, { fg: parseColor(fgHex), bg: parseColor(bg) }, getTerminalColorMode())
}
