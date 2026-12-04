import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, bagHandoverNumber, listRows, resetRows, saveRows } from '@/data/local-store'
import type { ActionResult, EntryRow, ModuleMeta, OverviewResult, PageResult } from '@/data/types'
import { domainFor } from '@/domain'
import * as chain from '@/domain/chain'
import * as bag from '@/domain/bag'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

// 签收事实的落地状态。已确认之后再提交确认不能把事实改回待确认。
const CONFIRMED = '已确认'
const WITHDRAWN = '已撤回'
const REVOKE = '撤回记录'

export type ActionOptions = {
  reason?: string
}

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

function nowIso(): string {
  return new Date().toISOString()
}

function receiptSequence(value: unknown): number {
  const match = String(value ?? '').match(/-(\d+)$/)
  return match ? Number(match[1]) + 1 : 1
}

function findChain(handoverNumber: unknown): EntryRow | undefined {
  return listRows('chain').find(
    (row) => String(row['流转编号'] ?? '') === String(handoverNumber ?? ''),
  )
}

function chainReceiptInfo(chain: EntryRow) {
  return {
    receiptId: String(chain['确认回执'] ?? ''),
    confirmedAt: String(chain['确认时间'] ?? ''),
    handoverNumber: String(chain['流转编号'] ?? ''),
    receiver: String(chain['交接人员'] ?? ''),
    status: String(chain.status ?? ''),
  }
}
/** 某笔交接当前是否仍有有效的签收事实（已确认且回执在）。 */
function validHandoverReceipt(chain: EntryRow | undefined): boolean {
  return Boolean(chain && chain.status === CONFIRMED && chain['确认回执'])
}

/** 封袋核销待办：按袋列示，每笔待核事项带上它所依据的交接签收事实。 */
export function listBagReconcileQueue() {
  const chains = listRows('chain')
  return listRows('bag')
    .filter((bag) => bag.status !== CONFIRMED && bag.status !== WITHDRAWN)
    .map((bag) => {
      const handoverNumber = bagHandoverNumber(bag)
      const chain = chains.find(
        (row) => String(row['流转编号'] ?? '') === handoverNumber,
      )
      const receiptId = String(chain?.['确认回执'] ?? '')
      const signed = Boolean(chain && chain.status === CONFIRMED && receiptId)
      return {
        // 同一笔待核事项始终用封袋编号标识，撤回冲突后仍回到这一笔。
        封袋编号: String(bag['封袋编号'] ?? ''),
        流转编号: handoverNumber,
        封袋状态: String(bag.status ?? ''),
        确认回执: receiptId,
        确认时间: String(chain?.['确认时间'] ?? ''),
        交接人员: String(chain?.['交接人员'] ?? ''),
        交接状态: String(chain?.status ?? ''),
        签收有效: signed,
        撤回回执: String(chain?.['撤回回执'] ?? ''),
        撤回原因: String(chain?.['撤回原因'] ?? ''),
        module: 'bag',
        bagId: bag.id,
      }
    })
}

/** 按封袋编号查它采用的是哪一次交接确认；兼容旧数据里只写了交接编号、没写回执的袋。 */
export function lookupBagReceipt(bagNumber: string) {
  const bag = listRows('bag').find(
    (row) => String(row['封袋编号'] ?? '') === String(bagNumber),
  )
  if (!bag) return null
  const chain = findChain(bagHandoverNumber(bag))
  const receiptId = String(
    bag['关联交接回执'] || (bag.status === CONFIRMED ? chain?.['确认回执'] : '') || '',
  )
  return {
    封袋编号: String(bag['封袋编号'] ?? ''),
    流转编号: bagHandoverNumber(bag),
    封袋状态: String(bag.status ?? ''),
    核销回执: String(bag['核销回执'] ?? ''),
    关联交接回执: receiptId,
    交接确认时间: String(bag['交接确认时间'] || chain?.['确认时间'] || ''),
    交接状态: String(chain?.status ?? ''),
    交接人员: String(chain?.['交接人员'] ?? ''),
    原确认可查: Boolean(receiptId),
  }
}

/** 从流转链条反查：这笔交接的原确认回执、撤回情况，以及凭它核销的袋号。 */
export function lookupChainBags(handoverNumber: string) {
  const chain = findChain(handoverNumber)
  if (!chain) return null
  const receiptId = String(chain['确认回执'] ?? '')
  const bags = listRows('bag')
    .filter(
      (bag) =>
        bag.status === CONFIRMED &&
        (bag['关联交接回执'] === receiptId || bagHandoverNumber(bag) === chain['流转编号']),
    )
    .map((bag) => ({
      封袋编号: String(bag['封袋编号'] ?? ''),
      核销回执: String(bag['核销回执'] ?? ''),
      关联交接回执: String(bag['关联交接回执'] ?? ''),
    }))
  return {
    流转编号: String(chain['流转编号'] ?? ''),
    交接人员: String(chain['交接人员'] ?? ''),
    交接状态: String(chain.status ?? ''),
    确认回执: receiptId,
    确认时间: String(chain['确认时间'] ?? ''),
    确认可查: Boolean(receiptId),
    撤回回执: String(chain['撤回回执'] ?? ''),
    撤回原因: String(chain['撤回原因'] ?? ''),
    撤回前状态: String(chain['撤回前状态'] ?? ''),
    袋: bags,
    袋号: bags.map((bag) => bag.封袋编号).join('、'),
  }
}

function findReconciledBag(chain: EntryRow): EntryRow | undefined {
  return listRows('bag').find(
    (bag) =>
      bag.status === CONFIRMED &&
      String(bag['关联交接回执'] ?? '') === String(chain['确认回执'] ?? '') &&
      bag['核销回执'],
  )
}

/**
 * 旧页面的「提交确认」不能把客观事实改回去：已签收的交接不可回退到待确认，
 * 已撤回的交接也不能被旧页「复活」成待确认。返回原确认回执与撤回信息，
 * 让旧页仍能查到原结果。
 */
function staleSubmitGuard(key: string, row: EntryRow): ActionResult | null {
  if (key !== 'chain' && key !== 'bag') return null
  const handoverNumber = String(row['流转编号'] ?? '')
  const bagNumber = String(row['封袋编号'] ?? '')
  if (row.status === CONFIRMED) {
    const originalReceiptId =
      key === 'chain' ? String(row['确认回执'] ?? '') : String(row['核销回执'] ?? '')
    return {
      ok: true,
      effective: false,
      noOp: true,
      status: CONFIRMED,
      action: '提交确认',
      message: `${key === 'chain' ? '交接' : '封袋'}已确认，提交确认不生效，仍按 ${originalReceiptId || '原确认'} 签收`,
      originalReceiptId,
      handoverNumber,
      bagNumber,
      receipt: { ...row },
    }
  }
  if (row.status === WITHDRAWN) {
    return {
      ok: false,
      effective: false,
      noOp: true,
      conflict: true,
      status: WITHDRAWN,
      action: '提交确认',
      message: `该${key === 'chain' ? '交接' : '封袋'}已撤回（撤回回执 ${row['撤回回执']}），提交确认不生效`,
      originalReceiptId: String(row['确认回执'] ?? ''),
      reason: String(row['撤回原因'] ?? ''),
      handoverNumber,
      bagNumber,
      receipt: { ...row },
    }
  }
  return null
}

function resolveChainConfirm(row: EntryRow): ActionResult {
  if (row.status === CONFIRMED) {
    return {
      ok: true,
      effective: false,
      noOp: true,
      status: CONFIRMED,
      action: '流转确认',
      message: `该交接已签收，原确认回执 ${row['确认回执']}`,
      originalReceiptId: String(row['确认回执'] ?? ''),
      handoverNumber: String(row['流转编号'] ?? ''),
    }
  }
  if (row.status === WITHDRAWN) {
    return {
      ok: false,
      conflict: true,
      status: WITHDRAWN,
      action: '流转确认',
      message: `该交接已撤回（撤回回执 ${row['撤回回执']}），不能重新确认`,
      originalReceiptId: String(row['确认回执'] ?? ''),
      reason: String(row['撤回原因'] ?? ''),
      handoverNumber: String(row['流转编号'] ?? ''),
    }
  }
  const receiptId = `HO-${String(row['流转编号'] ?? row.id)}-1`
  return {
    ok: true,
    effective: true,
    status: CONFIRMED,
    action: '流转确认',
    message: `交接已签收，确认回执 ${receiptId}`,
    receiptId,
    handoverNumber: String(row['流转编号'] ?? row.id),
  }
}

function resolveBagConfirm(row: EntryRow): ActionResult {
  const handoverNumber = bagHandoverNumber(row)
  if (!handoverNumber) {
    return {
      ok: false,
      status: String(row.status),
      action: '封袋确认',
      message: '封袋未填流转编号，无法凭交接确认回执核销',
      bagNumber: String(row['封袋编号'] ?? ''),
    }
  }
  const chain = findChain(handoverNumber)
  if (!chain) {
    return {
      ok: false,
      status: String(row.status),
      action: '封袋确认',
      message: `没有找到交接编号 ${handoverNumber}，无法核销`,
      handoverNumber,
      bagNumber: String(row['封袋编号'] ?? ''),
    }
  }
  if (chain.status === WITHDRAWN) {
    return {
      ok: false,
      conflict: true,
      status: String(row.status),
      action: '封袋确认',
      message: `交接 ${handoverNumber} 已撤回（撤回回执 ${chain['撤回回执']}），本袋回到核销待办`,
      originalReceiptId: String(chain['确认回执'] ?? ''),
      reason: String(chain['撤回原因'] ?? ''),
      handoverNumber,
      bagNumber: String(row['封袋编号'] ?? ''),
    }
  }
  if (!validHandoverReceipt(chain)) {
    return {
      ok: false,
      conflict: true,
      status: String(row.status),
      action: '封袋确认',
      message: `交接 ${handoverNumber} 尚未签收，本袋继续留在核销待办`,
      handoverNumber,
      bagNumber: String(row['封袋编号'] ?? ''),
    }
  }
  if (row.status === CONFIRMED) {
    return {
      ok: true,
      effective: false,
      noOp: true,
      status: CONFIRMED,
      action: '封袋确认',
      message: `该袋已核销，核销回执 ${row['核销回执']}，采用的是交接确认回执 ${row['关联交接回执']}`,
      originalReceiptId: String(row['关联交接回执'] ?? ''),
      receiptId: String(row['核销回执'] ?? ''),
      handoverNumber,
      bagNumber: String(row['封袋编号'] ?? ''),
    }
  }
  const bagReceiptId = `BG-${String(row['封袋编号'] ?? row.id)}-1`
  return {
    ok: true,
    effective: true,
    status: CONFIRMED,
    action: '封袋确认',
    message: `封袋已凭交接确认回执 ${chain['确认回执']} 核销，核销回执 ${bagReceiptId}`,
    receiptId: bagReceiptId,
    originalReceiptId: String(chain['确认回执'] ?? ''),
    handoverNumber,
    bagNumber: String(row['封袋编号'] ?? ''),
    receipt: chainReceiptInfo(chain),
  }
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const matched = filterRows(listRows(key), filters)
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

export function formFields(key: string): string[] {
  const meta = moduleMeta(key)
  // 只排除本模块由动作生成的回执字段，别把别的模块同名字段一起过滤掉。
  const receiptFields = new Set(
    (key === 'chain' ? chain.RECEIPT_FIELDS : key === 'bag' ? bag.RECEIPT_FIELDS : [])
      .filter((field) => meta.fields.includes(field)),
  )
  return meta.fields.filter((field) => !receiptFields.has(field))
}

export function createEntry(key: string, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const missing = domainFor(key).validate(values)
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(formFields(key).map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  saveRows(key, [...rows, entry])
  return { ok: true, message: `${meta.entity}已登记` }
}

function applyRow(rows: EntryRow[], index: number, patch: Record<string, unknown>): void {
  rows[index] = { ...rows[index], ...patch } as EntryRow
}

/** 把封袋核销结果写回交接，流转列表能查到对应袋号。 */
function syncChainBags(handoverNumber: string, bagNumber: string, receiptId: string, add: boolean): void {
  if (!handoverNumber) return
  const chainRows = listRows('chain')
  const index = chainRows.findIndex(
    (row) => String(row['流转编号'] ?? '') === String(handoverNumber),
  )
  if (index < 0) return
  // 回收并发写入：另一个标签可能刚核销/撤回了同一袋，按当前数据重算袋号，不沿用旧列表。
  const bags = listRows('bag')
    .filter(
      (bag) =>
        bag.status === CONFIRMED &&
        ((bag['关联交接回执'] &&
          String(bag['关联交接回执']) === String(chainRows[index]['确认回执'] ?? '')) ||
          bagHandoverNumber(bag) === String(handoverNumber)),
    )
    .map((bag) => String(bag['封袋编号'] ?? ''))
    .filter(Boolean)
  const next = add
    ? [...new Set([...bags, bagNumber].filter(Boolean))]
    : bags.filter((item) => item !== bagNumber)
  const nextRows = [...chainRows]
  applyRow(nextRows, index, {
    核销袋号: next.join('、'),
    核销回执: next.length ? receiptId || String(chainRows[index]['核销回执'] ?? '') : '',
    核销时间: next.length ? nowIso() : '',
  })
  saveRows('chain', nextRows)
}

function runChainAction(
  row: EntryRow,
  action: string,
  target: string,
  options: ActionOptions,
): { effective: boolean; result: ActionResult; patch?: Record<string, unknown>; sync?: () => void } {
  if (action === '提交确认') {
    const blocked = staleSubmitGuard('chain', row)
    if (blocked) return { effective: false, result: blocked }
    return {
      effective: true,
      result: {
        ok: true,
        effective: true,
        status: target,
        action,
        message: `交接已提交确认，当前状态「${target}」`,
        handoverNumber: String(row['流转编号'] ?? ''),
      },
      patch: { 确认回执: '', 确认时间: '' },
    }
  }
  if (action === '流转确认') {
    const resolved = resolveChainConfirm(row)
    if (!resolved.ok || !resolved.effective) return { effective: Boolean(resolved.effective), result: resolved }
    const receiptId = String(resolved.receiptId)
    return {
      effective: true,
      result: resolved,
      patch: { 确认回执: receiptId, 确认时间: nowIso(), 撤回回执: '', 撤回原因: '', 撤回前状态: '' },
    }
  }
  if (action === REVOKE) {
    if (row.status === WITHDRAWN) {
      return {
        effective: false,
        result: {
          ok: true,
          effective: false,
          noOp: true,
          status: WITHDRAWN,
          action,
          message: `该交接已撤回，撤回回执 ${row['撤回回执']}`,
          originalReceiptId: String(row['撤回回执'] ?? ''),
          reason: String(row['撤回原因'] ?? ''),
          handoverNumber: String(row['流转编号'] ?? ''),
        },
      }
    }
    const reconciled = findReconciledBag(row)
    if (reconciled) {
      // 封袋已凭这笔回执核销，交接不能再撤回，否则会出现自相矛盾的两份回执。
      return {
        effective: false,
        result: {
          ok: false,
          conflict: true,
          status: String(row.status),
          action,
          message: `封袋 ${reconciled['封袋编号']} 已凭交接确认回执 ${row['确认回执']} 核销，交接不能撤回`,
          originalReceiptId: String(row['确认回执'] ?? ''),
          bagNumber: String(reconciled['封袋编号'] ?? ''),
          handoverNumber: String(row['流转编号'] ?? ''),
        },
      }
    }
    const reason = (options.reason ?? '').trim() || '交接人撤回'
    const revokeReceiptId = `WD-${String(row['流转编号'] ?? row.id)}-${receiptSequence(row['撤回回执'])}`
    return {
      effective: true,
      result: {
        ok: true,
        effective: true,
        status: WITHDRAWN,
        action,
        message: `交接已撤回，原因：${reason}，撤回回执 ${revokeReceiptId}`,
        receiptId: revokeReceiptId,
        originalReceiptId: String(row['确认回执'] ?? ''),
        reason,
        handoverNumber: String(row['流转编号'] ?? ''),
      },
      patch: {
        撤回回执: revokeReceiptId,
        撤回原因: reason,
        撤回前状态: String(row.status),
        // 撤回前的签收依据留在记录里，供回查。
        确认回执: String(row['确认回执'] ?? ''),
      },
    }
  }
  return { effective: true, result: { ok: true, effective: true, status: target, action, message: '' } }
}

function runBagAction(
  row: EntryRow,
  action: string,
  target: string,
  options: ActionOptions,
): { effective: boolean; result: ActionResult; patch?: Record<string, unknown>; sync?: () => void } {
  const bagNumber = String(row['封袋编号'] ?? '')
  const handoverNumber = bagHandoverNumber(row)
  if (action === '提交确认') {
    const blocked = staleSubmitGuard('bag', row)
    if (blocked) return { effective: false, result: blocked }
    return {
      effective: true,
      result: {
        ok: true,
        effective: true,
        status: target,
        action,
        message: `封袋已提交确认，当前状态「${target}」`,
        bagNumber,
      },
      patch: { 关联交接回执: '', 交接确认时间: '', 核销回执: '' },
    }
  }
  if (action === '封袋确认') {
    // 重新读取交接事实：另一个标签页刚确认或刚撤回都要以最新回执为准。
    const resolved = resolveBagConfirm(row)
    if (!resolved.ok || !resolved.effective) {
      return { effective: Boolean(resolved.effective), result: resolved }
    }
    const receiptId = String(resolved.receiptId)
    return {
      effective: true,
      result: resolved,
      patch: {
        核销回执: receiptId,
        关联交接回执: String(resolved.originalReceiptId ?? ''),
        交接确认时间: String((resolved.receipt as Record<string, unknown>)?.confirmedAt ?? ''),
        流转编号: handoverNumber,
      },
      sync: () => syncChainBags(handoverNumber, bagNumber, receiptId, true),
    }
  }
  if (action === REVOKE) {
    if (row.status === WITHDRAWN) {
      return {
        effective: false,
        result: {
          ok: true,
          effective: false,
          noOp: true,
          status: WITHDRAWN,
          action,
          message: `该封袋已撤回，撤回回执 ${row['撤回回执']}`,
          originalReceiptId: String(row['核销回执'] ?? ''),
          bagNumber,
        },
      }
    }
    // 如果这笔袋的交接已经撤回，原袋本就该在核销页面，不需要（也不应）再撤回交接事实。
    const chain = findChain(handoverNumber)
    if (!validHandoverReceipt(chain)) {
      return {
        effective: false,
        result: {
          ok: false,
          conflict: true,
          status: String(row.status),
          action,
          message: `交接 ${handoverNumber} 的签收依据已失效，本袋留在核销待办，从同一笔待核事项继续办`,
          originalReceiptId: String(row['关联交接回执'] ?? ''),
          reason: String(chain?.['撤回原因'] ?? ''),
          handoverNumber,
          bagNumber,
        },
      }
    }
    const reason = (options.reason ?? '').trim() || '封袋负责人撤回'
    const revokeReceiptId = `BWR-${bagNumber}-${receiptSequence(row['撤回回执'])}`
    return {
      effective: true,
      result: {
        ok: true,
        effective: true,
        status: WITHDRAWN,
        action,
        message: `封袋已撤回，原因：${reason}，撤回回执 ${revokeReceiptId}`,
        receiptId: revokeReceiptId,
        originalReceiptId: String(row['关联交接回执'] ?? ''),
        reason,
        bagNumber,
        handoverNumber,
      },
      patch: {
        撤回回执: revokeReceiptId,
        撤回原因: reason,
        撤回前状态: String(row.status),
      },
      sync: () => syncChainBags(handoverNumber, bagNumber, '', false),
    }
  }
  return { effective: true, result: { ok: true, effective: true, status: target, action, message: '' } }
}

export function runAction(
  key: string,
  id: number,
  action: string,
  options: ActionOptions = {},
): ActionResult {
  const meta = moduleMeta(key)
  const target = domainFor(key).actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const row = rows[index]

  if (key === 'chain' || key === 'bag') {
    const handler = key === 'chain' ? runChainAction : runBagAction
    const outcome = handler(row, action, target, options)
    if (!outcome.effective) {
      return outcome.result
    }
    const lastStatus = meta.statuses[meta.statuses.length - 1]
    const updated: EntryRow = {
      ...row,
      ...outcome.patch,
      status: target,
      pending: target !== lastStatus && target !== CONFIRMED,
      abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
    }
    const next = [...rows]
    next[index] = updated
    saveRows(key, next)
    outcome.sync?.()
    return {
      ...outcome.result,
      message: outcome.result.message || `${meta.entity}已${action}，当前状态「${target}」`,
      status: target,
      receipt: outcome.result.receipt ?? { ...updated },
    }
  }

  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = rows[index][hold.match_field]
    if (!link || listRows(hold.source).some(row => row[hold.match_field] === link && row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const updated: EntryRow = {
    ...rows[index],
    status: target,
    pending: target !== lastStatus && target !== CONFIRMED,
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)
  return { ok: true, message: `${meta.entity}已${action}，当前状态「${target}」`, status: target, action }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const header = ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  for (const row of filterRows(listRows(key), filters)) {
    lines.push([row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status].map(csvCell).join(','))
  }
  return { filename: `${meta.key}.csv`, content: `﻿${lines.join('\n')}` }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}
