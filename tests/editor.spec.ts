import assert from 'node:assert/strict'
import test from 'node:test'
import { visibleWidth } from '@earendil-works/pi-tui'
import { BoxedEditor } from '../src/app/editor.ts'

/** 只为 render() 服务的最小 TUI 桩：Editor 只读 terminal.rows。 */
function stubTui(rows = 24) {
  return { terminal: { rows, columns: 80 }, requestRender() {} } as never
}

function stubTheme() {
  const id = (s: string) => s
  return {
    borderColor: id,
    selectList: { selectedPrefix: id, selectedText: id, description: id, scrollInfo: id, noMatch: id },
  } as never
}

const bare = (line: string) => line.replace(/\x1b\[[0-9;]*m/g, '')

test('BoxedEditor 画出圆角对话框，上下边线宽度精确等于视口', () => {
  const editor = new BoxedEditor(stubTui(), stubTheme(), { paddingX: 1 })
  const lines = editor.render(40).map(bare)
  assert.ok(lines[0]!.startsWith('╭') && lines[0]!.endsWith('╮'), `首行：${lines[0]}`)
  assert.equal(visibleWidth(lines[0]!), 40)
  const last = lines[lines.length - 1]!
  assert.ok(last.startsWith('╰') && last.endsWith('╯'), `末行：${last}`)
  assert.equal(visibleWidth(last), 40)
})

test('圆角框里仍有输入内容行，不是只剩边线', () => {
  const editor = new BoxedEditor(stubTui(), stubTheme(), { paddingX: 1 })
  assert.ok(editor.render(40).length >= 3)
})

test('窄视口退化为纯直线，不产生超宽行', () => {
  const editor = new BoxedEditor(stubTui(), stubTheme(), { paddingX: 1 })
  for (const width of [1, 3]) {
    const lines = editor.render(width).map(bare)
    for (const line of lines) assert.ok(visibleWidth(line) <= Math.max(width, 2), `width=${width} 超宽：${line}`)
  }
})
