<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <p v-if="notice" class="action-notice" :data-testid="notice.effective === false ? 'action-noop' : 'action-result'" :data-effective="notice.effective === false ? 'false' : 'true'">
      {{ notice.message }}
    </p>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in shownFields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in shownFields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="shownFields.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <section v-if="meta.key === 'bag'" class="receipt-panel" data-testid="bag-reconcile-panel">
      <h3>封袋核销待办</h3>
      <p class="page-desc">按封袋列示；每笔待核事项凭对应交接的确认回执核销，交接撤回后原袋仍回到这里从同一笔继续办。</p>
      <table class="data-table">
        <thead>
          <tr><th>封袋编号</th><th>流转编号</th><th>交接状态</th><th>交接确认回执</th><th>确认时间</th><th>签收有效</th><th>撤回依据</th><th>操作</th></tr>
        </thead>
        <tbody>
          <tr v-for="item in reconcileQueue" :key="item.封袋编号" :data-testid="`queue-${item.封袋编号}`" :data-signed="item.签收有效 ? 'true' : 'false'">
            <td>{{ item.封袋编号 }}</td>
            <td>{{ item.流转编号 || '—' }}</td>
            <td>{{ item.交接状态 || '—' }}</td>
            <td>{{ item.确认回执 || '—' }}</td>
            <td>{{ item.确认时间 || '—' }}</td>
            <td>{{ item.签收有效 ? '是' : '否' }}</td>
            <td>{{ item.撤回回执 ? `${item.撤回回执}：${item.撤回原因}` : '—' }}</td>
            <td><button class="link" type="button" :data-testid="`queue-continue-${item.封袋编号}`" @click="continueQueue(item)">继续办理</button></td>
          </tr>
          <tr v-if="!reconcileQueue.length">
            <td colspan="8" class="empty-state">没有待核销的封袋</td>
          </tr>
        </tbody>
      </table>

      <form class="filter-bar" @submit.prevent="queryBagReceipt">
        <label class="filter-item">
          <span>封袋编号</span>
          <input v-model="receiptQuery.bag" data-testid="receipt-query-bag" placeholder="按封袋编号查核销依据" />
        </label>
        <button class="btn" data-testid="receipt-query-submit" type="submit">查询核销依据</button>
      </form>
      <div v-if="bagReceipt" class="receipt-card" data-testid="bag-receipt-result">
        <p>封袋 {{ bagReceipt.封袋编号 }}（{{ bagReceipt.封袋状态 }}）采用交接确认回执：<strong>{{ bagReceipt.关联交接回执 || '未核销' }}</strong></p>
        <p>交接编号 {{ bagReceipt.流转编号 || '—' }}，交接人员 {{ bagReceipt.交接人员 || '—' }}，交接状态 {{ bagReceipt.交接状态 || '—' }}</p>
        <p>核销回执 {{ bagReceipt.核销回执 || '—' }}，交接确认时间 {{ bagReceipt.交接确认时间 || '—' }}</p>
      </div>
      <p v-else-if="receiptQueried" class="error-text" data-testid="bag-receipt-missing">没有找到该封袋</p>
    </section>

    <section v-if="meta.key === 'chain'" class="receipt-panel" data-testid="chain-receipt-panel">
      <h3>交接确认回执</h3>
      <form class="filter-bar" @submit.prevent="queryChainReceipt">
        <label class="filter-item">
          <span>流转编号</span>
          <input v-model="receiptQuery.chain" data-testid="receipt-query-chain" placeholder="按流转编号查原确认" />
        </label>
        <button class="btn" data-testid="chain-receipt-query-submit" type="submit">查询原确认</button>
      </form>
      <div v-if="chainReceipt" class="receipt-card" data-testid="chain-receipt-result">
        <p>流转 {{ chainReceipt.流转编号 }}，交接人员 {{ chainReceipt.交接人员 }}，当前状态 {{ chainReceipt.交接状态 }}</p>
        <p>原确认回执 <strong>{{ chainReceipt.确认回执 || '—' }}</strong>，确认时间 {{ chainReceipt.确认时间 || '—' }}</p>
        <p v-if="chainReceipt.撤回回执">已撤回：{{ chainReceipt.撤回回执 }}，原因 {{ chainReceipt.撤回原因 }}，撤回前状态 {{ chainReceipt.撤回前状态 }}</p>
        <p>对应核销袋号：{{ chainReceipt.袋号 || '—' }}</p>
      </div>
      <p v-else-if="receiptQueried" class="error-text" data-testid="chain-receipt-missing">没有找到该交接</p>
    </section>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in createFields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <div v-if="showWithdraw" class="modal-backdrop" data-testid="withdraw-modal">
      <form class="modal" @submit.prevent="submitWithdraw">
        <h3>撤回{{ meta.entity }}</h3>
        <p class="page-desc">撤回会保留撤回原因和撤回前的签收依据，供之后回查。</p>
        <label class="create-field">
          <span>撤回原因</span>
          <input v-model="withdrawReason" data-testid="withdraw-reason" placeholder="填写撤回原因" required />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showWithdraw = false">取消</button>
          <button class="btn primary" data-testid="submit-withdraw" type="submit">确认撤回</button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  formFields,
  listBagReconcileQueue,
  listEntries,
  lookupBagReceipt,
  lookupChainBags,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import { storageKey } from '@/data/local-store'
import type { ActionOptions } from '@/api/local-service'
import type { ActionResult, EntryRow } from '@/data/types'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const notice = ref<ActionResult | null>(null)
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const createFields = formFields(props.moduleKey)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const showWithdraw = ref(false)
const withdrawReason = ref('')
const withdrawTarget = ref<EntryRow | null>(null)
const reconcileQueue = ref<ReturnType<typeof listBagReconcileQueue>>([])
const receiptQuery = ref({ bag: '', chain: '' })
const bagReceipt = ref<ReturnType<typeof lookupBagReceipt>>(null)
const chainReceipt = ref<ReturnType<typeof lookupChainBags>>(null)
const receiptQueried = ref(false)
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

// 列表展示全部字段（含动作生成的回执列），登记表单只展示可录入字段。
const shownFields = meta.fields

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(createFields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function apply(action: string, row: EntryRow, options: ActionOptions = {}) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action, options)
    notice.value = result
    if (!result.ok) throw new Error(result.message)
    await reload()
    return result
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
    return null
  }
}

async function runAction(action: string, row: EntryRow) {
  // 交接/封袋的撤回要留原因和撤回前的签收依据，先收原因再落账。
  if (action === '撤回记录' && (meta.key === 'chain' || meta.key === 'bag')) {
    withdrawTarget.value = row
    withdrawReason.value = ''
    showWithdraw.value = true
    return
  }
  await apply(action, row)
}

async function submitWithdraw() {
  const target = withdrawTarget.value
  if (!target || !withdrawReason.value.trim()) return
  showWithdraw.value = false
  await apply('撤回记录', target, { reason: withdrawReason.value.trim() })
}

async function continueQueue(item: ReturnType<typeof listBagReconcileQueue>[number]) {
  // 待办里的袋可能被当前筛选条件挡住，用全量记录定位同一笔待核事项。
  const all = listEntries(meta.key).items
  const row = all.find((entry) => Number(entry.id) === item.bagId)
  if (!row) {
    errorMessage.value = `没有找到封袋 ${item.封袋编号}`
    return
  }
  if (!item.签收有效) {
    errorMessage.value = `交接 ${item.流转编号} 的签收依据已撤回（${item.撤回原因}），需先重新取得有效交接回执`
    notice.value = null
    return
  }
  await apply('封袋确认', row)
}

async function queryBagReceipt() {
  receiptQueried.value = true
  bagReceipt.value = lookupBagReceipt(receiptQuery.value.bag) ?? null
}

async function queryChainReceipt() {
  receiptQueried.value = true
  chainReceipt.value = lookupChainBags(receiptQuery.value.chain) ?? null
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
    if (meta.key === 'bag') reconcileQueue.value = listBagReconcileQueue()
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

// 另一个标签确认或撤回了同一笔交接，这里不用手动刷新也能看到最新事实。
function onStorage(event: StorageEvent) {
  if (event.key && event.key !== storageKey()) return
  void reload()
}

function onVisibility() {
  if (document.visibilityState === 'visible') void reload()
}

onMounted(() => {
  void reload()
  window.addEventListener('storage', onStorage)
  window.addEventListener('focus', onVisibility)
  document.addEventListener('visibilitychange', onVisibility)
})

onBeforeUnmount(() => {
  window.removeEventListener('storage', onStorage)
  window.removeEventListener('focus', onVisibility)
  document.removeEventListener('visibilitychange', onVisibility)
})
</script>
