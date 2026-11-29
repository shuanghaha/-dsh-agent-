/**
 * TUI 主题：暗 / 亮两套色板，跟随终端默认背景；配色随 Truecolor → 256 → 16 自动降级。
 *
 * 组件在构造时就把 ANSI 序列烘焙进字符串，所以配色必须在建组件**之前**定好——
 * 探测时机见 `startTui`。色值与对比度依据见 docs/tui.md 5.1。
 *
 * `NO_COLOR` 由本模块自己实现：pi-tui 的 `getTerminalColorMode()` 只区分 truecolor / 256，
 * 不认这个环境变量。设了非空 `NO_COLOR` 后所有颜色与背景退化为恒等，层级只剩符号、缩进与 bold。
 *
 * @module dsh-mini/app
 */

import {
  getTerminalColorMode,
  parseColor,
  styleText,
  type RgbColor,
  type TerminalColorMode,
} from '@earendil-works/pi-tui'

export type ColorScheme = 'dark' | 'light'

/** 一套主题的全部取值；十六进制值与其对比度下限由 tests/theme.spec.ts 锁定。 */
export interface Palette {
  text: string
  dim: string
  faint: string
  orange: string
  blue: string
  yellow: string
  red: string
  green: string
  line: string
  /** 工具折叠条 / 展开详情的底色（与页面底色对比 ≥1.2，否则看不出是一条）。 */
  surface: string
  /** 失败态折叠条的底色。 */
  surfaceDanger: string
  /** 品牌标签的三段渐变色——全界面**唯一**允许渐变的地方（D36）。 */
  brandStops: readonly [string, string, string]
  /** 空态像素 logo 的专属色；体色不与语义 `yellow` 共用，避免为像素画调饱和度时动到文本对比。 */
  logo: {
    body: string
    outline: string
    shade: string
    eye: string
    /** 眼、鼻、嘴的墨色；比描边更深，否则五官在体色上糊成一片。 */
    ink: string
  }
}

const DARK: Palette = {
  text: '#d4d4d4',
  dim: '#8a8a8a',
  faint: '#6b6b6b',
  orange: '#d97757',
  blue: '#7fb8ff',
  yellow: '#d4a72c',
  red: '#e5534b',
  green: '#28c840',
  line: '#33332f',
  surface: '#2d2d26',
  surfaceDanger: '#3a2626',
  brandStops: ['#7fb8ff', '#a78bfa', '#f0a6c0'],
  logo: { body: '#ffd94a', outline: '#6b4423', shade: '#d9a81f', eye: '#ffffff', ink: '#1b1410' },
}

const LIGHT: Palette = {
  text: '#2b2b2b',
  dim: '#5c5c5c',
  faint: '#8a8a8a',
  orange: '#b0522f',
  blue: '#3570bd',
  yellow: '#8a6410',
  red: '#b3261e',
  green: '#1f7a2e',
  line: '#d8d4c8',
  surface: '#e5ddc9',
  surfaceDanger: '#f3d9d5',
  brandStops: ['#2f6cb4', '#6b46c1', '#a03060'],
  logo: { body: '#e6b800', outline: '#4a3220', shade: '#c99a00', eye: '#ffffff', ink: '#2b1c0e' },
}

export const PALETTES: Record<ColorScheme, Palette> = { dark: DARK, light: LIGHT }

export interface ThemeFns {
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
  /**
   * 任意十六进制色的前景着色。**所有颜色都必须经它**（含渐变、logo），
   * 这样 `NO_COLOR` 才不会漏掉某个角落；`NO_COLOR` 下它是恒等函数。
   */
  paint: (hex: string) => (s: string) => string
  /**
   * 前景 + 背景组合着色（半块像素画的异色格）：一个字符同时携带上下两半的颜色。
   * 与 `paint` 一样受 `NO_COLOR` 约束。
   */
  paintCell: (fgHex: string, bgHex: string) => (s: string) => string
  /** 当前色板，供需要背景色或组合样式的组件读取。 */
  palette: Palette
  /**
   * 工具折叠条的整行样式：左侧 `▌` 强调条（正常橙 / 失败红）+ 右侧带底色的正文。
   *
   * 强调条是"这是一条工具调用"的唯一视觉锚点——终端里纯底色块不可靠（对比太低就看不见），
   * 一条竖条在 16 色与 `NO_COLOR` 下也仍然成立。
   */
  toolRow: (text: string, failed: boolean) => string
  /** 展开的详情块：弱色正文 + 浅底；`NO_COLOR` 下退化为纯文本。 */
  detailBlock: (text: string) => string
}

/** sRGB 相对亮度（WCAG 2.1）。 */
function luminance({ r, g, b }: RgbColor): number {
  const channel = (value: number): number => {
    const v = value / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/**
 * 由终端默认背景选色板。阈值 0.179 是「黑字 / 白字对比度相等」的交点：
 * 高于它用深色文字更清楚，低于它用浅色文字更清楚。
 *
 * 拿不到背景（终端不回 OSC 11、tmux 未透传、重定向）时按暗底兜底。
 */
export function schemeForBackground(background: RgbColor | undefined): ColorScheme {
  if (!background) return 'dark'
  return luminance(background) > 0.179 ? 'light' : 'dark'
}

/** `DSH_THEME=dark|light` 强制指定，优先于探测（探测失败时的逃生口）。 */
export function schemeFromEnv(value: string | undefined = process.env.DSH_THEME): ColorScheme | undefined {
  return value === 'dark' || value === 'light' ? value : undefined
}

/**
 * `NO_COLOR` 是否生效。
 *
 * 按 no-color.org 的约定：变量**存在且非空**即生效（空字符串视为未设置）。
 */
export function colorsDisabled(value: string | undefined = process.env.NO_COLOR): boolean {
  return value !== undefined && value !== ''
}

export function themeFns(scheme: ColorScheme = 'dark'): ThemeFns {
  const palette = PALETTES[scheme]
  const color = !colorsDisabled()
  let cached: TerminalColorMode | null = null
  const mode = (): TerminalColorMode => (cached ??= getTerminalColorMode())
  const paint = (hex: string) => (s: string) => (color ? styleText(s, { fg: parseColor(hex) }, mode()) : s)
  return {
    palette,
    paint,
    /** 前景+背景组合（半块像素画的异色格）：一个字符携带上下两半的颜色。 */
    paintCell: (fgHex: string, bgHex: string) => (s: string) =>
      color ? styleText(s, { fg: parseColor(fgHex), bg: parseColor(bgHex) }, mode()) : s,
    text: paint(palette.text),
    dim: paint(palette.dim),
    faint: paint(palette.faint),
    orange: paint(palette.orange),
    blue: paint(palette.blue),
    yellow: paint(palette.yellow),
    red: paint(palette.red),
    green: paint(palette.green),
    line: paint(palette.line),
    toolRow(text: string, failed: boolean): string {
      if (!color) return `▌${text}`
      const bg = failed ? palette.surfaceDanger : palette.surface
      const fgHex = failed ? palette.red : palette.text
      const bar = styleText('▌', { fg: parseColor(failed ? palette.red : palette.orange) }, mode())
      return bar + styleText(text, { fg: parseColor(fgHex), bg: parseColor(bg) }, mode())
    },
    detailBlock(text: string): string {
      if (!color) return text
      return styleText(text, { fg: parseColor(palette.dim), bg: parseColor(palette.surface) }, mode())
    },
  }
}
