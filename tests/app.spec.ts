import assert from 'node:assert/strict'
import test from 'node:test'
import { visibleWidth } from '@earendil-works/pi-tui'
import { LOGO_BITMAP, brandLabel, LOGO_COLS, LOGO_LINES, LOGO_ROWS, logoLines, mixHex, sampleGradient } from '../src/app/brand.ts'
import { errorAdvice, summarizeJson } from '../src/app/mapping.ts'
import { themeFns } from '../src/app/theme.ts'

test('皮卡丘位图尺寸与形状', () => {
  assert.equal(LOGO_ROWS, 16)
  assert.equal(LOGO_LINES, 8)
  for (const row of LOGO_BITMAP) {
    assert.equal(row.length, LOGO_COLS)
    assert.match(row, /^[0-6]+$/)
  }
  // 左耳尖是描边：第 1 行第 3-5 列
  assert.equal(LOGO_BITMAP[0]!.slice(2, 5), '222')
  // 眼中高光、腮红、下颌阴影、墨色五官都存在
  assert.ok(LOGO_BITMAP.some((row) => row.includes('4')))
  assert.ok(LOGO_BITMAP.some((row) => row.includes('3')))
  assert.ok(LOGO_BITMAP.some((row) => row.includes('5')))
  assert.ok(LOGO_BITMAP.some((row) => row.includes('6')))
})

test('半块渲染逐格还原：同色合 █，异色用 ▀ 带前景+背景', () => {
  const calls: Array<[string, string | undefined, string]> = []
  const lines = logoLines(
    (kind) => `#${kind}`,
    (fg, bg) => (s) => {
      calls.push([fg, bg, s])
      return s
    },
    ['11', '12'],
  )
  assert.equal(lines.length, 1)
  assert.deepEqual(calls, [
    ['#1', undefined, '█'],
    ['#1', '#2', '▀'],
  ])
})

test('logo 半块渲染：8 行 × 24 列，只含半块字符与空格', () => {
  const lines = logoLines(() => '#fff', () => (s) => s)
  assert.equal(lines.length, LOGO_LINES)
  for (const line of lines) {
    assert.equal(visibleWidth(line), LOGO_COLS)
    for (const ch of line) assert.ok(['█', '▀', '▄', ' '].includes(ch), `unexpected char ${ch}`)
  }
})

test('六种像素都取到各自的色', () => {
  const kinds = new Set<string>()
  logoLines((kind) => {
    kinds.add(kind)
    return '#fff'
  }, () => (s) => s)
  assert.deepEqual([...kinds].sort(), ['1', '2', '3', '4', '5', '6'])
})

test('logo 色板明暗两套都保证六色互异', () => {
  for (const scheme of ['dark', 'light'] as const) {
    const { logo, red } = themeFns(scheme).palette
    const colors = [logo.body, logo.outline, logo.shade, logo.eye, logo.ink, red]
    assert.equal(new Set(colors).size, colors.length, `${scheme} 色板有重复色：${colors.join(', ')}`)
  }
})

test('summarizeJson 截断超长参数', () => {
  assert.equal(summarizeJson('{"a":1}'), '{"a":1}')
  const long = 'x'.repeat(80)
  const cut = summarizeJson(long)
  assert.equal(cut.length, 61)
  assert.ok(cut.endsWith('…'))
})

test('errorAdvice 只对可识别的错误给可执行建议，识别不了就指向命令', () => {
  assert.match(errorAdvice('Missing API key: set DEEPSEEK_API_KEY'), /DEEPSEEK_API_KEY/)
  assert.match(errorAdvice('DeepSeek API returned 401: unauthorized'), /DEEPSEEK_API_KEY/)
  assert.match(errorAdvice('429 Too Many Requests'), /重试|换一个模型/)
  assert.match(errorAdvice('fetch failed'), /网络/)
  assert.match(errorAdvice('turn hit max-steps'), /拆小|session/)
  assert.match(errorAdvice('some weird failure'), /\/session/)
})

test('渐变取色：端点精确，中点即中段色', () => {
  const stops = ['#000000', '#888888', '#ffffff'] as const
  assert.equal(sampleGradient(stops, 0), '#000000')
  assert.equal(sampleGradient(stops, 1), '#ffffff')
  assert.equal(sampleGradient(stops, 0.5), '#888888')
  assert.equal(sampleGradient(stops, -1), '#000000', '越界要夹住')
  assert.equal(mixHex('#000000', '#ffffff', 0.5), '#808080')
})

test('brandLabel 在 NO_COLOR 下退化为纯文本，字符不丢', () => {
  const previous = process.env.NO_COLOR
  process.env.NO_COLOR = '1'
  try {
    assert.equal(brandLabel(themeFns('light')), '▍dsh')
  } finally {
    if (previous === undefined) delete process.env.NO_COLOR
    else process.env.NO_COLOR = previous
  }
})

test('brandLabel 正常模式下逐字符上色（不是整段一个色）', () => {
  const previous = process.env.NO_COLOR
  delete process.env.NO_COLOR
  try {
    const label = brandLabel(themeFns('dark'))
    // 测试环境未必是 truecolor，两种色彩模式都要认
    const codes = label.match(/\u001b\[38;[25];[0-9;]+m/g) ?? []
    assert.ok(new Set(codes).size >= 2, `应逐字符上色，实际只有 ${new Set(codes).size} 种`)
    assert.equal(label.replace(/\u001b\[[0-9;]*m/g, ''), '▍dsh', '上色不能改变字符')
  } finally {
    if (previous !== undefined) process.env.NO_COLOR = previous
  }
})
