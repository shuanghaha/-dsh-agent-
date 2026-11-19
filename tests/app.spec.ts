import assert from 'node:assert/strict'
import test from 'node:test'
import { visibleWidth } from '@earendil-works/pi-tui'
import { LOGO_BITMAP, brandLabel, LOGO_COLS, LOGO_ROWS, logoLines, mixHex, sampleGradient } from '../src/app/brand.ts'
import { errorAdvice, summarizeJson } from '../src/app/mapping.ts'
import { themeFns } from '../src/app/theme.ts'

test('DSH 位图尺寸与形状', () => {
  assert.equal(LOGO_BITMAP.length, LOGO_ROWS)
  for (const row of LOGO_BITMAP) {
    assert.equal(row.length, LOGO_COLS)
    assert.match(row, /^[01]+$/)
  }
  // D 的第 1 列在第 2-4 行有竖笔
  assert.equal(LOGO_BITMAP[1]![0], '1')
  assert.equal(LOGO_BITMAP[2]![0], '1')
  // S 的第 1 行是 01111（顶部圆角）
  const s = LOGO_BITMAP.map((row) => row.slice(7, 12))
  assert.equal(s[0], '01111')
  assert.equal(s[2], '01111')
})

test('logo 每像素 2 列：5 行 × 38 列，只含块与空格', () => {
  const lines = logoLines(() => (s: string) => s)
  assert.equal(lines.length, LOGO_ROWS)
  for (const line of lines) {
    assert.equal(visibleWidth(line), LOGO_COLS * 2)
    for (const ch of line) assert.ok(['█', ' '].includes(ch), `unexpected char ${ch}`)
  }
  // 第 1 行：D 的顶部 01111（1 像素 = 2 列）→ 2 空格 + 8 块
  assert.match(lines[0]!, /^  ████████/)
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
