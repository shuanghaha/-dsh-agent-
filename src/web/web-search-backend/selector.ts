/**
 * 搜索后端选择器：滑动窗口统计、错误分类与自适应排序。
 *
 * 纯逻辑，不发请求、不 import 任何 provider；由同目录 `index.ts` 使用。
 * 默认 `adaptive: false`，此时 `order()` 原样返回注册顺序。
 *
 * @module dsh-mini/web-search-backend
 */

import type { WebErrorCode, WebProvider, WebProviderStats } from '../web/types.ts'

/** 打分权重与延迟归一化上限；调整会影响自适应排序，但不属于组合配置。 */
const HIT_WEIGHT = 1
const ERROR_WEIGHT = 1.5
const LATENCY_WEIGHT = 0.5
const LATENCY_CAP_MS = 5000

/** 注册表中的一个 provider；`id` 用于稳定去重与统计。 */
export interface ProviderSlot {
  readonly id: number
  readonly name: string
  readonly provider: WebProvider
}

export type SampleKind = 'hit' | 'empty' | 'error' | 'unavailable'

export interface Sample {
  kind: SampleKind
  latencyMs?: number
}

export interface SelectorOptions {
  adaptive?: boolean
  windowSize?: number
  minSamples?: number
  probeEvery?: number
}

export interface Selector {
  order(slots: readonly ProviderSlot[]): ProviderSlot[]
  record(id: number, sample: Sample): void
  forget(id: number): void
  stats(slots: readonly ProviderSlot[]): WebProviderStats[]
}

interface State {
  samples: Sample[]
  disabled: boolean
}

interface Counts {
  attempts: number
  hits: number
  empties: number
  errors: number
  averageLatencyMs: number
}

/**
 * 把 provider 错误码归入统计口径。
 *
 * `invalid-request` 是调用方问题，不计罚（返回 null）；普通 Error 没有错误码，
 * 归为 `error`，避免把未知失败当成「没发生」。
 */
export function classifyError(code: WebErrorCode | undefined): 'error' | 'unavailable' | null {
  if (code === 'unavailable') return 'unavailable'
  if (code === 'invalid-request') return null
  return 'error'
}

export function createSelector(options: SelectorOptions = {}): Selector {
  const adaptive = options.adaptive ?? false
  const windowSize = Math.max(1, options.windowSize ?? 20)
  const minSamples = Math.max(0, options.minSamples ?? 5)
  const probeEvery = Math.max(1, options.probeEvery ?? 10)
  const states = new Map<number, State>()
  let calls = 0

  function stateFor(id: number): State {
    let state = states.get(id)
    if (!state) {
      state = { samples: [], disabled: false }
      states.set(id, state)
    }
    return state
  }

  function countsFor(id: number): Counts {
    const samples = states.get(id)?.samples ?? []
    let hits = 0
    let empties = 0
    let errors = 0
    let latencySum = 0
    let latencyCount = 0
    for (const sample of samples) {
      if (sample.kind === 'hit') hits++
      else if (sample.kind === 'empty') empties++
      else if (sample.kind === 'error') errors++
      if (sample.latencyMs !== undefined) {
        latencySum += sample.latencyMs
        latencyCount++
      }
    }
    return {
      attempts: samples.length,
      hits,
      empties,
      errors,
      averageLatencyMs: latencyCount ? latencySum / latencyCount : 0,
    }
  }

  function scoreFor(id: number): number {
    // shortcut: 不区分付费/免费后端；等计费成为实际问题或新增付费源时再加 costRank 上限。
    const counts = countsFor(id)
    // 样本不足时按中性 0 分参与排序：既不让一次抖动翻盘，也允许新 provider 顶替持续失败的主源。
    if (!counts.attempts || counts.attempts < minSamples) return 0
    return (
      HIT_WEIGHT * (counts.hits / counts.attempts) -
      ERROR_WEIGHT * (counts.errors / counts.attempts) -
      LATENCY_WEIGHT * Math.min(counts.averageLatencyMs / LATENCY_CAP_MS, 1)
    )
  }

  return {
    order(slots) {
      const ordered = [...slots]
      if (!adaptive || ordered.length <= 1) return ordered
      calls++
      if (calls % probeEvery === 0) return ordered

      const index = new Map(ordered.map((slot, position) => [slot.id, position]))
      const active = ordered.filter((slot) => !states.get(slot.id)?.disabled)
      const disabled = ordered.filter((slot) => states.get(slot.id)?.disabled)
      active.sort(
        (a, b) => scoreFor(b.id) - scoreFor(a.id) || index.get(a.id)! - index.get(b.id)!,
      )
      return [...active, ...disabled]
    },
    record(id, sample) {
      const state = stateFor(id)
      if (sample.kind === 'unavailable') state.disabled = true
      else if (sample.kind === 'hit' || sample.kind === 'empty') state.disabled = false
      state.samples.push(sample)
      if (state.samples.length > windowSize) state.samples.shift()
    },
    forget(id) {
      states.delete(id)
    },
    stats(slots) {
      return slots.map((slot) => {
        const counts = countsFor(slot.id)
        return {
          name: slot.name,
          attempts: counts.attempts,
          nonEmpty: counts.hits,
          empty: counts.empties,
          errors: counts.errors,
          disabled: states.get(slot.id)?.disabled ?? false,
          averageLatencyMs: Math.round(counts.averageLatencyMs),
          score: scoreFor(slot.id),
        }
      })
    },
  }
}
