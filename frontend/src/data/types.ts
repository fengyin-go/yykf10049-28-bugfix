/** 工作台的记录、分页结果与操作回执。 */

export type EntryRow = {
  id: number
  status: string
  pending: boolean
  abnormal: boolean
  [field: string]: string | number | boolean
}

export type ModuleMeta = {
  key: string
  name: string
  entity: string
  desc: string
  fields: string[]
  statuses: string[]
  actions: string[]
  actionTargets: Record<string, string>
  hold?: { action: string; source: string; match_field: string; source_status: string; message: string } | null
  metrics: string[]
}

export type PageResult = {
  items: EntryRow[]
  total: number
  page: number
  size: number
}

/**
 * 动作回执。除 ok/message 外，冲突、旧页提交、跨模块核销都会带回可核对的
 * 回执编号与原始依据，调用方不必只靠提示文字判断事实。
 */
export type ActionResult = {
  ok: boolean
  message: string
  status?: string
  action?: string
  effective?: boolean
  noOp?: boolean
  conflict?: boolean
  receiptId?: string
  originalReceiptId?: string
  reason?: string
  bagNumber?: string
  handoverNumber?: string
  receipt?: Record<string, string | number | boolean>
}

export type OverviewResult = {
  cards: { label: string; value: number }[]
  modules: { name: string; created: number; pending: number; abnormal: number }[]
}
