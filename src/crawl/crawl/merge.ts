/**
 * 多源合并：把核验方的字段并入主记录，冲突显式标记而不是静默覆盖。
 *
 * 纯函数，无 IO，便于单测。
 *
 * @module dsh-mini/crawl
 */

export interface Contribution {
  source: string
  record: Record<string, unknown>
}

/**
 * 合并多个源的采集结果。
 *
 * - 缺失字段由核验方补齐；
 * - 同名字段值不同 → 记入 `conflicts`，原值保留在 `sources`；
 * - `verifiedBy` 记录参与核验的源（含主源），`sources` 保存各源原值。
 */
export function mergeRecords(
  base: Record<string, unknown>,
  contributions: readonly Contribution[],
): Record<string, unknown> {
  const record: Record<string, unknown> = { ...base }
  const verifiedBy: string[] = [...(asStrings(base.verifiedBy) ?? [])]
  const conflicts: string[] = [...(asStrings(base.conflicts) ?? [])]
  const sources: Record<string, unknown> = { ...(asRecord(base.sources) ?? {}) }

  for (const { source, record: extra } of contributions) {
    sources[source] = extra
    // 核验失败（无字段可用）不算「核验过」：源名只留在 sources 里备查，
    // 否则 verifiedBy 会谎报「两源一致」——PRD 第 6 章规则 6。
    if (extra.error !== undefined) continue
    if (!verifiedBy.includes(source)) verifiedBy.push(source)
    for (const [field, value] of Object.entries(extra)) {
      if (field === 'error') continue
      if (!(field in record)) {
        record[field] = value
        continue
      }
      if (!sameValue(record[field], value) && !conflicts.includes(field)) {
        conflicts.push(field)
      }
    }
  }

  record.verifiedBy = verifiedBy
  record.conflicts = conflicts
  if (Object.keys(sources).length) record.sources = sources
  return record
}

/** 宽松相等：字符串做归一化（大小写、空白、下划线/连字符、License 后缀）。 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((item, index) => sameValue(item, b[index]))
  }
  if (typeof a === 'string' && typeof b === 'string') return normalize(a) === normalize(b)
  return false
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/licen[cs]e/g, '')
    .replace(/[\s_-]+/g, '')
}

function asStrings(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
    ? (value as string[])
    : undefined
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}
