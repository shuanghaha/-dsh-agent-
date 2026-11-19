import assert from 'node:assert/strict'
import test from 'node:test'
import { visibleWidth } from '@earendil-works/pi-tui'
import { BORDER_SENTINEL, dropBorders, PlainEditor } from '../src/app/editor.ts'

/** 只为 render() 服务的最小 TUI 桩：Editor 只读 terminal.rows。 */
function stubTui(rows = 24) {
  return { terminal: { rows, columns: 80 }, requestRender() {} } as never
}

function stubTheme() {
  const id = (s: string) => s
  return { borderColor: id, selectList: { selectedPrefix: id, selectedText: id, description: id, scrollInfo: id, noMatch: id } } as never
}

test('dropBorders 只丢掉哨兵行，其余原样保留（含补全菜单行）', () => {
  assert.deepEqual(dropBorders(['content', BORDER_SENTINEL, 'menu-item']), ['content', 'menu-item'])
  assert.deepEqual(dropBorders([BORDER_SENTINEL, BORDER_SENTINEL]), [])
  assert.deepEqual(dropBorders([]), [])
})

test('PlainEditor 不再输出整宽横线（Editor 默认会在首尾各画一条）', () => {
  const editor = new PlainEditor(stubTui(), stubTheme(), { paddingX: 1 })
  const lines = editor.render(40)
  assert.ok(lines.length >= 1, '至少渲染一行')
  const bare = lines.map((line) => line.replace(/\x1b\[[0-9;]*m/g, ''))
  for (const line of bare) {
    assert.ok(!/^[─\u2500]+$/.test(line), `不该出现整宽横线：${JSON.stringify(line)}`)
  }
})

test('PlainEditor 内容行仍然渲染且不超宽（去掉边线不等于丢内容）', () => {
  const editor = new PlainEditor(stubTui(), stubTheme(), { paddingX: 1 })
  const lines = editor.render(40)
  assert.ok(lines.length >= 1)
  for (const line of lines) assert.ok(visibleWidth(line) <= 40, `超宽 ${visibleWidth(line)}：${JSON.stringify(line)}`)
})
