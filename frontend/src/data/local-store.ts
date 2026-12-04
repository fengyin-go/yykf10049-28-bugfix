import { SEED_ROWS } from './seed'
import type { EntryRow } from './types'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
const STORAGE_KEY = 'field-sampler:entries'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

// 回执类字段只在动作里产生。老版本存下来的记录没有这些列，读取时补齐。
const RECEIPT_DEFAULTS: Record<string, Record<string, string>> = {
  chain: { 确认回执: '', 确认时间: '', 撤回回执: '', 撤回原因: '', 撤回前状态: '', 核销袋号: '', 核销回执: '', 核销时间: '' },
  bag: { 流转编号: '', 核销回执: '', 关联交接回执: '', 交接确认时间: '', 撤回回执: '', 撤回原因: '', 撤回前状态: '' },
}

/** 封袋可能用旧字段名指向交接，统一取出交接编号。 */
export function bagHandoverNumber(row: EntryRow): string {
  for (const field of ['流转编号', '交接编号', '交接单号']) {
    const value = String(row[field] ?? '').trim()
    if (value) return value
  }
  return ''
}

function rawRows(raw: Record<string, EntryRow[]>, key: string): EntryRow[] {
  return Array.isArray(raw[key]) ? raw[key] : []
}

function chainReceiptFor(row: EntryRow, sequence = 1): string {
  return row['流转编号'] ? `HO-${String(row['流转编号'])}-${sequence}` : ''
}

/**
 * 兼容旧数据。两条规则：
 * 1. 已确认的交接必须能回查确认回执，旧记录没写回执的按编号补一条；
 * 2. 旧页面把已确认记录提交回「待确认」造成的错位，读取时按原签收事实纠正。
 */
function normalizeChainRows(
  rows: EntryRow[],
  fallbackRows: EntryRow[],
): EntryRow[] {
  return rows.map((row) => {
    const fallback = fallbackRows.find((item) => Number(item.id) === Number(row.id))
    const raw = { ...row }
    const merged: EntryRow = {
      ...(fallback ?? {}),
      ...RECEIPT_DEFAULTS.chain,
      ...raw,
    }
    const wasConfirmed = fallback?.status === '已确认'
    const wasDemoted =
      wasConfirmed &&
      (raw.status === '待确认' || raw.status === '草稿') &&
      !raw['确认回执'] &&
      // 真撤回会带异常标记；旧页的提交确认不会，靠这个区分「错位」与「真撤回」。
      raw.abnormal !== true
    if (!merged['确认回执'] && (merged.status === '已确认' || wasDemoted)) {
      merged['确认回执'] = chainReceiptFor(merged, 1)
      merged['确认时间'] =
        merged['确认时间'] ||
        (merged['交接时间'] ? `${String(merged['交接时间'])}T00:00:00.000Z` : '')
    } else if (!merged['确认回执'] && wasConfirmed) {
      // 旧数据里撤回后没留下确认回执：按原签收事实补回，撤回前的依据仍可查。
      merged['确认回执'] = chainReceiptFor(merged, 1)
      merged['确认时间'] =
        merged['确认时间'] ||
        (merged['交接时间'] ? `${String(merged['交接时间'])}T00:00:00.000Z` : '')
    }
    if (wasDemoted) {
      // 旧页提交不生效：签收事实仍然成立，列表状态回到已确认。
      merged.status = '已确认'
      merged.pending = false
      merged.abnormal = false
    }
    if (merged.status === '草稿' && !merged['确认回执']) {
      merged['确认时间'] = ''
    }
    return merged
  })
}

function normalizeBagRows(
  rows: EntryRow[],
  fallbackRows: EntryRow[],
  chainRows: EntryRow[],
): EntryRow[] {
  return rows.map((row) => {
    const fallback = fallbackRows.find((item) => Number(item.id) === Number(row.id))
    const raw = { ...row }
    const merged: EntryRow = {
      ...(fallback ?? {}),
      ...RECEIPT_DEFAULTS.bag,
      ...raw,
    }
    const linkedChain = chainRows.find(
      (chain) => chain['流转编号'] === bagHandoverNumber(merged),
    )
    const wasConfirmed = fallback?.status === '已确认'
    const wasDemoted =
      wasConfirmed &&
      (raw.status === '待确认' || raw.status === '草稿') &&
      !raw['核销回执']
    if ((merged.status === '已确认' || wasDemoted) && linkedChain?.['确认回执']) {
      merged['关联交接回执'] = merged['关联交接回执'] || String(linkedChain['确认回执'])
      merged['交接确认时间'] = merged['交接确认时间'] || String(linkedChain['确认时间'] || '')
      merged['核销回执'] =
        merged['核销回执'] || `BG-${String(merged['封袋编号'])}-1`
    }
    if (wasDemoted) {
      merged.status = '已确认'
      merged.pending = false
      merged.abnormal = false
    }
    if (merged.status !== '已确认') {
      // 只有有效核销过的袋才保留核销回执，其余回到核销页面继续排队。
      if (!merged['核销回执']) {
        merged['关联交接回执'] = ''
        merged['交接确认时间'] = ''
      }
    }
    return merged
  })
}

function normalize(
  parsed: Record<string, EntryRow[]>,
): Record<string, EntryRow[]> {
  const fallback = clone(SEED_ROWS)
  const result: Record<string, EntryRow[]> = { ...fallback }
  for (const key of Object.keys(fallback)) {
    if (Array.isArray(parsed[key])) {
      result[key] = parsed[key]
    }
  }
  // 先补交接，再让封袋能按旧的交接编号找到对应的确认回执。
  result.chain = normalizeChainRows(rawRows(parsed, 'chain'), fallback.chain ?? [])
  result.bag = normalizeBagRows(
    rawRows(parsed, 'bag'),
    fallback.bag ?? [],
    result.chain,
  )
  // 反向补齐：已核销的袋把袋号写回交接，流转列表能查到对应袋号。
  result.chain = result.chain.map((chain) => {
    // 只有当前仍有效的核销才写回袋号；撤回的袋回到核销待办，不再挂在交接上。
    const bags = result.bag.filter((bag) => {
      if (bag.status !== '已确认') return false
      return (
        (bag['关联交接回执'] &&
          String(bag['关联交接回执']) === String(chain['确认回执'] ?? '')) ||
        bagHandoverNumber(bag) === String(chain['流转编号'] ?? '')
      )
    })
    return bags.length
      ? {
          ...chain,
          核销袋号: bags.map((bag) => String(bag['封袋编号'] ?? '')).join('、'),
          核销回执: String(bags[0]['核销回执'] ?? ''),
        }
      : chain
  })
  return result
}

function readStorage(): Record<string, EntryRow[]> {
  const fallback = clone(SEED_ROWS)
  if (typeof window === 'undefined' || !window.localStorage) {
    return normalize(fallback)
  }
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    const seeded = normalize(fallback)
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded))
    return seeded
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, EntryRow[]>
    const normalized = normalize(parsed)
    return normalized
  } catch {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return normalize(fallback)
  }
}

let cache: Record<string, EntryRow[]> | null = null

export function allRows(): Record<string, EntryRow[]> {
  // 每次读取都回看 localStorage：另一个标签页刚确认的交接，这里马上能看到。
  if (typeof window !== 'undefined' && window.localStorage) {
    cache = readStorage()
  } else if (cache === null) {
    cache = readStorage()
  }
  return cache
}

export function listRows(key: string): EntryRow[] {
  return allRows()[key] ?? []
}

export function saveRows(key: string, rows: EntryRow[]): void {
  const next = { ...allRows(), [key]: rows }
  cache = next
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }
}

export function resetRows(key: string): EntryRow[] {
  const rows = clone(SEED_ROWS[key] ?? [])
  saveRows(key, rows)
  return rows
}

export function storageKey(): string {
  return STORAGE_KEY
}

/** 清掉内存副本，下一次读取会重新解析 localStorage。 */
export function invalidateCache(): void {
  cache = null
}
