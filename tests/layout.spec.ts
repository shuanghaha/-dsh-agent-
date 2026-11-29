import assert from 'node:assert/strict'
import test from 'node:test'
import { DETAIL_MAX_LINES, showHint, showLogo, statusDetail, summaryLimit, widthClass, resolveExpandIndex, contextLevel } from '../src/app/layout.ts'

test('宽度档位边界：72 / 100 / 140 各是一档的起点', () => {
  assert.equal(widthClass(71), 'compact')
  assert.equal(widthClass(72), 'standard')
  assert.equal(widthClass(99), 'standard')
  assert.equal(widthClass(100), 'full')
  assert.equal(widthClass(139), 'full')
  assert.equal(widthClass(140), 'wide')
  assert.equal(widthClass(200), 'wide')
})

test('工具摘要长度按档位取 24 / 40 / 60', () => {
  assert.equal(summaryLimit(60), 24)
  assert.equal(summaryLimit(80), 40)
  assert.equal(summaryLimit(120), 60)
  assert.equal(summaryLimit(200), 60)
})

test('状态行指标档位：紧凑只留轮数，标准加 token，完整再加速度与缓存', () => {
  assert.equal(statusDetail(60), 'turns')
  assert.equal(statusDetail(80), 'tokens')
  assert.equal(statusDetail(120), 'all')
  assert.equal(statusDetail(200), 'all')
})

test('高度 <20 收起提示行，20 行起保留', () => {
  assert.equal(showHint(19), false)
  assert.equal(showHint(20), true)
  assert.equal(showHint(24), true)
})

test('空态 logo 需要同时够高（≥26）够宽（≥28，logo 24 列 + 缩进），否则只留引导行（阈值注释见 layout.ts）', () => {
  assert.equal(showLogo(24, 80), false)
  assert.equal(showLogo(40, 27), false)
  assert.equal(showLogo(25, 120), false)
  assert.equal(showLogo(26, 28), true)
  assert.equal(showLogo(40, 120), true)
})

test('详情展开上限是正数（`… (+N 行)` 的截断依据）', () => {
  assert.ok(Number.isInteger(DETAIL_MAX_LINES) && DETAIL_MAX_LINES > 0)
})

test('resolveExpandIndex 跨轮定位：最新一轮在前，累计计数', () => {
  assert.deepEqual(resolveExpandIndex([2, 3], 1), { round: 0, local: 1 })
  assert.deepEqual(resolveExpandIndex([2, 3], 2), { round: 0, local: 2 })
  assert.deepEqual(resolveExpandIndex([2, 3], 3), { round: 1, local: 1 })
  assert.deepEqual(resolveExpandIndex([2, 3], 5), { round: 1, local: 3 })
  assert.equal(resolveExpandIndex([2, 3], 6), null, '超出总数返回 null')
  assert.equal(resolveExpandIndex([], 1), null)
})

test('contextLevel 达到阈值即为 warn', () => {
  assert.equal(contextLevel(1000, 120_000), 'ok')
  assert.equal(contextLevel(119_999, 120_000), 'ok')
  assert.equal(contextLevel(120_000, 120_000), 'warn')
})
