/**
 * 尺寸断点与行级预算：纯函数，供 `index`（布局）与 `mapping`（摘要长度）共用。
 *
 * 终端是字符网格，"响应式"只能是**按档位裁剪**，不做流式重排——重排会让同一份
 * 内容在不同宽度下结构不一致。档位依据 docs/tui.md §9。
 *
 * @module dsh-mini/app
 */

export type WidthClass = 'compact' | 'standard' | 'full' | 'wide'

/** 宽度档位：<72 紧凑 / 72–99 标准 / 100–139 完整 / ≥140 舒展。 */
export function widthClass(columns: number): WidthClass {
  if (columns < 72) return 'compact'
  if (columns < 100) return 'standard'
  if (columns < 140) return 'full'
  return 'wide'
}

/** 工具参数摘要的最大字符数（超长一律 `…`）。 */
export function summaryLimit(columns: number): number {
  switch (widthClass(columns)) {
    case 'compact':
      return 24
    case 'standard':
      return 40
    default:
      return 60
  }
}

/**
 * 状态行能显示的指标档位。裁剪顺序与 docs/tui.md §9.2 一致：
 * 紧凑只留轮数 → 标准加工具数与 token → 完整再加 tok/s 与缓存命中。
 */
export type StatusDetail = 'turns' | 'tokens' | 'all'

export function statusDetail(columns: number): StatusDetail {
  switch (widthClass(columns)) {
    case 'compact':
      return 'turns'
    case 'standard':
      return 'tokens'
    default:
      return 'all'
  }
}

/** 高度 <20 时收起提示行（dock 由 5 行降为 4 行）。 */
export function showHint(rows: number): boolean {
  return rows >= 20
}

/**
 * 空态像素 logo 只在"够高够宽"时出现，否则只留两行引导。
 *
 * 阈值来历：logo 5 行高；19 像素 × 2 列 = 38 列宽，加 2 列缩进后留 4 列余量 → 44。
 */
export function showLogo(rows: number, columns: number): boolean {
  return rows >= 28 && columns >= 44
}

/** 工具详情展开的最大行数，超出以 `… (+N 行)` 收尾。 */
export const DETAIL_MAX_LINES = 12

/** /expand 跨轮定位：counts 是各轮「可展开条目数」（最新一轮在前），返回第 index 条落在哪一轮的哪一条。 */
export function resolveExpandIndex(
  counts: readonly number[],
  index: number,
): { round: number; local: number } | null {
  let remaining = index
  for (let round = 0; round < counts.length; round++) {
    if (remaining <= counts[round]!) return { round, local: remaining }
    remaining -= counts[round]!
  }
  return null
}

/** 上下文水位：达到告警阈值返回 warn（状态行据此给「上下文」变色加 ⚠）。 */
export function contextLevel(tokens: number, warnTokens: number): "ok" | "warn" {
  return tokens >= warnTokens ? "warn" : "ok"
}
