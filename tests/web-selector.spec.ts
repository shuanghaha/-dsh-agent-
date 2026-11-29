import assert from 'node:assert/strict'
import test from 'node:test'
import {
  classifyError,
  createSelector,
  type ProviderSlot,
  type Sample,
} from '../src/web/web-search-backend/selector.ts'

function slot(id: number, name = `p${id}`): ProviderSlot {
  return { id, name, provider: {} }
}

function record(selector: ReturnType<typeof createSelector>, id: number, ...samples: Sample[]): void {
  for (const sample of samples) selector.record(id, sample)
}

test('classifyError 按错误码归类', () => {
  assert.equal(classifyError('unavailable'), 'unavailable')
  assert.equal(classifyError('invalid-request'), null)
  assert.equal(classifyError('timeout'), 'error')
  assert.equal(classifyError('network'), 'error')
  assert.equal(classifyError('http'), 'error')
  assert.equal(classifyError(undefined), 'error')
})

test('adaptive 关闭时始终返回注册顺序', () => {
  const selector = createSelector()
  const slots = [slot(1), slot(2)]
  record(selector, 1, { kind: 'error' }, { kind: 'error' })
  record(selector, 2, { kind: 'hit' }, { kind: 'hit' })
  assert.deepEqual(selector.order(slots).map((item) => item.id), [1, 2])
})

test('滑窗只保留最近 windowSize 次尝试', () => {
  const selector = createSelector({ windowSize: 2 })
  record(
    selector,
    1,
    { kind: 'hit', latencyMs: 10 },
    { kind: 'error', latencyMs: 20 },
    { kind: 'empty' },
  )
  assert.deepEqual(selector.stats([slot(1)])[0], {
    name: 'p1',
    attempts: 2,
    nonEmpty: 0,
    empty: 1,
    errors: 1,
    disabled: false,
    averageLatencyMs: 20,
    score: 0,
  })
})

test('样本达到 minSamples 后按健康度排序', () => {
  const selector = createSelector({ adaptive: true, minSamples: 2 })
  const slots = [slot(1, 'primary'), slot(2, 'backup')]
  record(selector, 1, { kind: 'error' }, { kind: 'empty' })
  record(selector, 2, { kind: 'hit' }, { kind: 'hit' })
  assert.deepEqual(selector.order(slots).map((item) => item.name), ['backup', 'primary'])
})

test('延迟参与打分：同样命中时更快者优先', () => {
  const selector = createSelector({ adaptive: true, minSamples: 1 })
  const slots = [slot(1, 'slow'), slot(2, 'fast')]
  record(selector, 1, { kind: 'hit', latencyMs: 5000 })
  record(selector, 2, { kind: 'hit', latencyMs: 10 })
  assert.deepEqual(selector.order(slots).map((item) => item.name), ['fast', 'slow'])
})

test('样本不足按中性 0 分参与排序', () => {
  const selector = createSelector({ adaptive: true, minSamples: 2 })
  const slots = [slot(1, 'primary'), slot(2, 'backup')]
  record(selector, 1, { kind: 'error' })
  assert.deepEqual(selector.order(slots).map((item) => item.name), ['primary', 'backup'])

  record(selector, 1, { kind: 'error' })
  assert.deepEqual(selector.order(slots).map((item) => item.name), ['backup', 'primary'])
})

test('probeEvery 定期回退静态顺序', () => {
  const selector = createSelector({ adaptive: true, minSamples: 1, probeEvery: 3 })
  const slots = [slot(1, 'primary'), slot(2, 'backup')]
  record(selector, 1, { kind: 'error' })
  record(selector, 2, { kind: 'hit' })
  const orders = Array.from({ length: 4 }, () => selector.order(slots).map((item) => item.name))
  assert.deepEqual(orders, [
    ['backup', 'primary'],
    ['backup', 'primary'],
    ['primary', 'backup'],
    ['backup', 'primary'],
  ])
})

test('unavailable 后禁用并排到最后；恢复后重新参与排序', () => {
  const selector = createSelector({ adaptive: true, minSamples: 1, windowSize: 2 })
  const slots = [slot(1, 'primary'), slot(2, 'backup')]
  record(selector, 1, { kind: 'unavailable' })
  record(selector, 2, { kind: 'hit' })
  assert.deepEqual(selector.order(slots).map((item) => item.name), ['backup', 'primary'])
  assert.equal(selector.stats(slots)[0]?.disabled, true)

  record(selector, 1, { kind: 'hit' })
  assert.equal(selector.stats(slots)[0]?.disabled, false)

  record(selector, 1, { kind: 'hit' })
  assert.deepEqual(selector.order(slots).map((item) => item.name), ['primary', 'backup'])
})

test('全部 disabled 时仍按静态顺序尝试', () => {
  const selector = createSelector({ adaptive: true, minSamples: 1 })
  const slots = [slot(1, 'primary'), slot(2, 'backup')]
  record(selector, 1, { kind: 'unavailable' })
  record(selector, 2, { kind: 'unavailable' })
  assert.deepEqual(selector.order(slots).map((item) => item.name), ['primary', 'backup'])
})

test('stats 按传入顺序返回，forget 清空该 provider 状态', () => {
  const selector = createSelector({ adaptive: true, minSamples: 1 })
  const slots = [slot(1, 'primary'), slot(2, 'backup')]
  record(selector, 1, { kind: 'hit', latencyMs: 100 })
  let stats = selector.stats(slots)
  assert.deepEqual(stats.map((item) => item.name), ['primary', 'backup'])
  assert.equal(stats[0]?.attempts, 1)
  assert.equal(stats[0]?.nonEmpty, 1)
  assert.equal(stats[0]?.averageLatencyMs, 100)

  selector.forget(1)
  stats = selector.stats(slots)
  assert.equal(stats[0]?.attempts, 0)
  assert.equal(stats[0]?.score, 0)
})
