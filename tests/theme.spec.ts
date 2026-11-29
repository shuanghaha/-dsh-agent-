import assert from 'node:assert/strict'
import test from 'node:test'
import { colorsDisabled, PALETTES, schemeForBackground, schemeFromEnv, themeFns } from '../src/app/theme.ts'

/** sRGB 相对亮度。独立实现（不复用 theme.ts 内部函数），避免自证。 */
function luminance(hex: string): number {
  const channel = (offset: number): number => {
    const v = parseInt(hex.slice(offset, offset + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)]
  const hi = Math.max(x, y)
  const lo = Math.min(x, y)
  return (hi + 0.05) / (lo + 0.05)
}

/** 两套色板各自的假定终端背景：暗底近黑，亮底取米色（用户实拍终端的底色）。 */
const BACKGROUND = { dark: '#1c1c1a', light: '#f7f3e8' } as const

const MINIMUMS = {
  text: 7,
  dim: 4.5,
  faint: 3,
  orange: 4.5,
  blue: 4.5,
  yellow: 4.5,
  red: 4.5,
  green: 4.5,
} as const

test('背景亮度决定色板：米色底取 light，近黑底取 dark，拿不到背景落回 dark', () => {
  assert.equal(schemeForBackground({ r: 247, g: 243, b: 232 }), 'light')
  assert.equal(schemeForBackground({ r: 28, g: 28, b: 26 }), 'dark')
  assert.equal(schemeForBackground(undefined), 'dark')
})

test('DSH_THEME 可强制指定，非法值当作未设置', () => {
  assert.equal(schemeFromEnv('light'), 'light')
  assert.equal(schemeFromEnv('dark'), 'dark')
  assert.equal(schemeFromEnv('purple'), undefined)
  assert.equal(schemeFromEnv(''), undefined)
})

test('两套色板的文字与语义色都满足对比度下限（docs/tui.md G1）', () => {
  for (const scheme of ['dark', 'light'] as const) {
    const palette = PALETTES[scheme]
    const background = BACKGROUND[scheme]
    for (const [key, minimum] of Object.entries(MINIMUMS)) {
      const ratio = contrast(palette[key as keyof typeof MINIMUMS], background)
      assert.ok(ratio >= minimum, `${scheme}.${key} 对比度 ${ratio.toFixed(2)}:1 < ${minimum}:1`)
    }
  }
})

test('折叠条底色与正文、失败底色互不相同，两套色板都不靠背景隐没', () => {
  for (const scheme of ['dark', 'light'] as const) {
    const palette = PALETTES[scheme]
    assert.notEqual(palette.surface, palette.text)
    assert.notEqual(palette.surface, palette.surfaceDanger)
    assert.notEqual(palette.surfaceDanger, palette.text)
  }
})

test('折叠条底色与页面底色可辨（≥1.2）——低于这个值就读成"没有样式"', () => {
  for (const scheme of ['dark', 'light'] as const) {
    const palette = PALETTES[scheme]
    const background = BACKGROUND[scheme]
    const normal = contrast(palette.surface, background)
    const danger = contrast(palette.surfaceDanger, background)
    assert.ok(normal >= 1.2, `${scheme}.surface ${normal.toFixed(3)} < 1.2`)
    assert.ok(danger >= 1.2, `${scheme}.surfaceDanger ${danger.toFixed(3)} < 1.2`)
  }
})

test('toolRow 带 ▌ 锚点，失败态换红条且与正常态不同', () => {
  const fns = themeFns('light')
  const normal = fns.toolRow(' read {"path":"a"}', false)
  const failed = fns.toolRow(' read 失败：boom', true)
  assert.ok(normal.includes('▌'), '正常态必须有左侧强调条')
  assert.ok(failed.includes('▌'), '失败态必须有左侧强调条')
  assert.notEqual(normal, failed)
})

test('colorsDisabled 遵守 no-color.org 约定：存在且非空才生效', () => {
  assert.equal(colorsDisabled('1'), true)
  assert.equal(colorsDisabled('0'), true)
  assert.equal(colorsDisabled(''), false)
  assert.equal(colorsDisabled(undefined), false)
})

test('NO_COLOR 下所有颜色函数退化为恒等，锚点与结构仍在', () => {
  const previous = process.env.NO_COLOR
  process.env.NO_COLOR = '1'
  try {
    const fns = themeFns('light')
    for (const paint of [fns.text, fns.dim, fns.faint, fns.orange, fns.blue, fns.yellow, fns.red, fns.green, fns.line]) {
      assert.equal(paint('abc'), 'abc')
    }
    // 半块像素画的前景+背景组合也必须去色
    assert.equal(fns.paintCell('#ffd94a', '#6b4423')('▀'), '▀')
    // 去色后唯一的"这是一条工具调用"信号是竖条本身
    assert.equal(fns.toolRow(' read', false), '▌ read')
    assert.equal(fns.toolRow(' read 失败：boom', true), '▌ read 失败：boom')
    assert.equal(fns.detailBlock('line1\nline2'), 'line1\nline2')
  } finally {
    if (previous === undefined) delete process.env.NO_COLOR
    else process.env.NO_COLOR = previous
  }
})

test('未设 NO_COLOR 时颜色函数确实产出 ANSI（否则上面的测试是空转）', () => {
  const previous = process.env.NO_COLOR
  delete process.env.NO_COLOR
  try {
    const fns = themeFns('light')
    assert.ok(fns.text('abc').includes('\u001b['), '正常模式下应带 ANSI')
    assert.ok(fns.paintCell('#ffd94a', '#6b4423')('▀').includes('\u001b['), '半块组合色应带 ANSI')
    assert.ok(fns.toolRow(' read', false).includes('\u001b['))
  } finally {
    if (previous !== undefined) process.env.NO_COLOR = previous
  }
})

test('品牌渐变三段色都 ≥4.5（标签也是文字，装饰不能牺牲可读性）', () => {
  for (const scheme of ['dark', 'light'] as const) {
    const stops = PALETTES[scheme].brandStops
    for (const hex of stops) {
      const ratio = contrast(hex, BACKGROUND[scheme])
      assert.ok(ratio >= 4.5, `${scheme} 渐变 ${hex} 对比度 ${ratio.toFixed(2)} < 4.5`)
    }
  }
})
