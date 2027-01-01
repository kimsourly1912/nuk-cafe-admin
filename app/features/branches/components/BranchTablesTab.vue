<script setup lang="ts">
/**
 * The branch's dining tables (D91, the owner's mockup): search by name or area, All / Active /
 * Archived tabs with counts, and a card per table with its QR code. A branch has few tables, so they
 * load together and the tab filters them itself. "New table" is the page's navbar action
 * (`openNew`, exposed); `N` opens it too.
 */
import type { DropdownMenuItem } from '@nuxt/ui'
import type { DiningTable } from '#shared/contracts/branches'
import { useBranchTables, useTableMutations } from '../composables/useBranches'
import type { TablesSurface } from '../composables/useBranches'
import TableCard from './TableCard.vue'
import TableFormModal from './TableFormModal.vue'
import TableQrModal from './TableQrModal.vue'

const props = withDefaults(defineProps<{
  branchId: string
  /** The counter's API for a manager (D198); the admin's by default. */
  surface?: TablesSurface
  /** The branch is over the cafe's plan (D328): its tables and codes show, nothing can be changed. */
  locked?: boolean
}>(), { surface: 'admin' })

const TABS = [
  { label: 'Active', value: 'active' },
  { label: 'Archived', value: 'archived' },
]

const { data, loading, refreshing, error, refresh } = useBranchTables(props.branchId, props.surface)
// A tab inside the branch page has no panel header for `RefreshBar`: the search box's icon spins
// and the cards dim instead.
const showRefreshing = useRefreshIndicator(refreshing)
const { archive, restore, rotate, remove, isBusy, isRemoved, isOutdated } = useTableMutations(props.surface)
/** Delete permanently is the owners' (D200): the counter's managers archive only. */
const canDelete = computed(() => props.surface === 'admin')

const tenantPath = useTenantPath()
const hasActive = computed(() => tables.value.some(table => table.status === 'active'))
/** Without a table there is still the menu's code to print: a pickup-only cafe has no other way there. */
const printLink = computed(() => ({
  path: tenantPath(props.surface === 'counter' ? `/counter/${props.branchId}/print-qr` : `/admin/branches/${props.branchId}/print-qr`),
  query: hasActive.value ? {} : { show: 'menu' },
}))

const status = ref<string>('active')
const search = ref('')

// A deleted table goes at once, before the refetch arrives.
const tables = computed(() => (data.value ?? []).filter(t => !isRemoved(t.id)))
const matching = computed(() => {
  const query = search.value.trim().toLowerCase()
  return query ? tables.value.filter(t => t.label.toLowerCase().includes(query) || t.area?.toLowerCase().includes(query)) : tables.value
})
const counts = computed(() => ({
  all: matching.value.length,
  active: matching.value.filter(t => t.status === 'active').length,
  archived: matching.value.filter(t => t.status === 'archived').length,
}))
const shown = computed(() => (status.value === ANY ? matching.value : matching.value.filter(t => t.status === status.value)))
const isFiltered = computed(() => !!search.value.trim() || status.value !== 'active')

const overlay = useOverlay()
const formModal = overlay.create(TableFormModal)
const qrModal = overlay.create(TableQrModal)

function openNew() {
  if (props.locked) return
  formModal.open({ branchId: props.branchId, surface: props.surface })
}
function openEdit(table: DiningTable) {
  formModal.open({ branchId: props.branchId, table, surface: props.surface })
}
/** The table whose QR code is open, and since which version. */
const viewing = ref<Pick<DiningTable, 'id' | 'version'>>()
async function showQr(table: DiningTable) {
  if (!table.qrUrl) return
  const shown = { id: table.id, version: table.version }
  viewing.value = shown
  await qrModal.open({ table: { ...table, qrUrl: table.qrUrl } }).result
  if (viewing.value?.id === shown.id) viewing.value = undefined
}
// Someone else replaced or stopped the open code: show the one that works, or none.
watch(data, (latest) => {
  const open = viewing.value
  if (!open || !latest) return
  const table = latest.find(t => t.id === open.id)
  if (!table?.qrUrl) {
    qrModal.close()
    return
  }
  // A read that started before the new code was made is older than what's shown.
  if (table.version <= open.version) return
  viewing.value = { id: table.id, version: table.version }
  qrModal.patch({ table: { ...table, qrUrl: table.qrUrl } })
})
function viewQr(table: DiningTable) {
  if (!isOutdated(table)) void showQr(table)
}
async function rotateQr(table: DiningTable) {
  const result = await rotate.execute({ table })
  // Show the new QR at once: it's the one to print now.
  if (result.ok) void showQr(result.data)
}

function actions(table: DiningTable): DropdownMenuItem[] {
  if (table.status === 'archived') {
    const restoreItem: DropdownMenuItem = { label: 'Restore', icon: 'i-lucide-archive-restore', onSelect: () => restore.execute({ table }) }
    if (!canDelete.value) return [restoreItem]
    // Only a table no order was placed at can go for good (D200); otherwise it says why.
    return [
      restoreItem,
      { type: 'separator' },
      table.deleteBlocker
        ? { label: 'Delete permanently (it has orders)', icon: 'i-lucide-trash-2', disabled: true }
        : { label: 'Delete permanently', icon: 'i-lucide-trash-2', color: 'error', onSelect: () => remove.execute({ table }) },
    ]
  }
  return [
    { label: 'Edit', icon: 'i-lucide-pencil', onSelect: () => openEdit(table) },
    { label: 'Archive', icon: 'i-lucide-archive', onSelect: () => archive.execute({ table }) },
  ]
}

function clearFilters() {
  search.value = ''
  status.value = 'active'
}

usePageShortcuts({ n: () => openNew() })

defineExpose({ openNew, activeCount: computed(() => tables.value.filter(t => t.status === 'active').length) })
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 class="text-lg font-semibold text-highlighted">
          Dining tables
        </h2>
        <p class="text-sm text-muted">
          Create and manage the QR code on each table. Customers scan it to order for that table.
        </p>
      </div>
      <UButton
        v-if="data"
        :to="printLink"
        :label="hasActive ? 'Print QR codes' : 'Print menu QR'"
        icon="i-lucide-printer"
        color="neutral"
        variant="outline"
      />
    </div>

    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex w-full items-center gap-2 sm:w-auto">
        <SearchInput
          v-model="search"
          placeholder="Search tables…"
          :loading="showRefreshing"
          class="w-full sm:w-64"
        />
      </div>
      <StatusTabs
        v-model="status"
        :tabs="TABS"
        :counts="data ? counts : null"
      />
    </div>

    <ApiErrorAlert
      v-if="error"
      :error="error"
      title="Could not load the tables"
      @retry="refresh()"
    />

    <ListSkeleton
      v-else-if="loading"
      label="Loading tables…"
      variant="card"
    />

    <ListEmptyState
      v-else-if="!shown.length"
      noun="tables"
      :filtered="isFiltered && tables.length > 0"
      :create-label="locked ? undefined : 'New table'"
      @create="openNew()"
      @clear="clearFilters()"
    />

    <div
      v-else
      class="@container transition-opacity duration-150 motion-reduce:transition-none"
      :class="showRefreshing && 'opacity-60'"
      :aria-busy="showRefreshing"
    >
      <div class="grid gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
        <TableCard
          v-for="table in shown"
          :key="table.id"
          :table="table"
          :actions="actions(table)"
          :read-only="locked"
          :busy="isBusy(table.id) || isOutdated(table)"
          @view="viewQr(table)"
          @rotate="rotateQr(table)"
          @restore="restore.execute({ table })"
        />
      </div>
    </div>
  </div>
</template>
