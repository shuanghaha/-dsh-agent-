import assert from 'node:assert/strict'
import test from 'node:test'
import { LOGO_BITMAP, bitmapToBlocks, LOGO_COLS, LOGO_ROWS } from '../src/app/brand.ts'
import { errorAdvice, summarizeJson } from '../src/app/mapping.ts'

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

test('全块渲染：5 行像素 → 5 行字符，无缝字符集', () => {
  const lines = bitmapToBlocks(LOGO_BITMAP, (s) => s)
  assert.equal(lines.length, LOGO_ROWS)
  for (const line of lines) {
    assert.equal(line.length, LOGO_COLS)
    for (const ch of line) assert.ok(['█', ' '].includes(ch), `unexpected char ${ch}`)
  }
  // 第 1 行：D 的顶部 01111 → 空格 + 4 个块
  assert.match(lines[0]!, / ████ /)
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
