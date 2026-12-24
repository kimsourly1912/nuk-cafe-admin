<script setup lang="ts">
/**
 * Menu items: a card grid (pictures drive this screen) with a Grid / List switch; the list is the
 * table. Filters (search, category, status tabs) and the page are in the URL; the view is
 * remembered per viewer. States are actions: Publish, Unpublish, Archive, Restore (D70).
 * Photos (D160): a line under the tabs says how many items have no photo, with **Show them**
 * (`?photo=missing`, also the home page's setup step); with that filter on, Save in the slide-over
 * is **Save and next**, opening the next item on the page.
 * Opening an item (D90, page-patterns §4): on phones the list pushes `/admin/products/<id>` (a new one:
 * `/admin/products/new`), from `sm` it opens the slide-over at `?item=<id>` (a new one: no URL). The
 * choice is made when opening; resizing never changes the URL. `?item=` opens the slide-over at
 * every width (links keep working); closing it removes only `item`, and Back closes it.
 * On the UI standard (D89): the name is each record's target; the List view is rows on phones and
 * the table from `sm`; the grid's columns follow its container; bulk publish and archive are a
 * Select mode (publish takes the selected drafts, D125).
 * docs/plans/menu-screens-move.md
 */
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { ItemStatus, MenuItemSummary } from '#shared/contracts/menu-items'
import { useEventListener, useLocalStorage } from '@vueuse/core'
import { CategorySelect, useCategoryOptions } from '~/features/categories'
import { DELETE_BLOCKED, useItemCounts, useItemList, useItemMutations } from '../composables/useItems'
import { itemOnMenuPath, ITEM_STATUS_LABELS, priceRange } from '../utils/item-display'
import ProductCard from './ProductCard.vue'
import ProductRestoreModal from './ProductRestoreModal.vue'

const tenantPath = useTenantPath()

const TABS = [
  { label: 'Draft', value: 'draft' },
  { label: 'Published', value: 'active' },
  { label: 'Archived', value: 'archived' },
]

// --- Filters & pagination (kept in the URL); the view per viewer ---
const { page, pageSize, filters, query, isFiltered, clearFilters } = usePaginatedQuery({
  search: '',
  categoryId: ANY as string,
  /** `missing`: only items without a photo (D160). */
  photo: '',
  status: ANY as string,
})

const view = useLocalStorage<'grid' | 'list'>('products:view', 'grid')
const { isCompact } = useLayoutContext()

/** `CategorySelect` holds `string | undefined`; the filter holds `ANY` for "all". */
const categoryFilter = computed({
  get: () => (filters.categoryId === ANY ? undefined : filters.categoryId),
  set: (id: string | undefined) => {
    filters.categoryId = id ?? ANY
  },
})

const listQuery = computed(() => ({ ...query.value, photo: query.value.photo as 'missing' | undefined, status: query.value.status as ItemStatus | undefined }))
const { data, loading, refreshing, error, refresh } = useItemList(listQuery)
/** Tab counts, and items the filters show without a photo (archived ones only on their own tab, where it's hidden). */
const { statusCounts: counts, missingPhotos } = useItemCounts(() => listQuery.value)
const { publish, unpublish, archive, restore, remove, isBusy } = useItemMutations()

// The list shows first; its editor and Reorder are fetched once the list and its photos are there (D313, D314).
type ItemForm = typeof import('./ProductFormSlideover.vue').default
const loadForm = () => import('./ProductFormSlideover.vue')
const withForm = useDialogFile(loadForm, 'Could not open the item', { warm: () => !loading.value })
/** New and Duplicate, apart: they have no address, and mustn't cancel an item's opening, which has. */
const withNewForm = useDialogFile(loadForm, 'Could not open the form')
const withReorder = useDialogFile(() => import('./ProductReorderModal.vue'), 'Could not open Reorder', { warm: () => !loading.value })

const rows = computed(() => (data.value?.items ?? []).filter(item => !remove.isRemoved(item.id)))

// Archiving the last items of the last page (on a tab without archived ones): step back.
watch(() => data.value?.totalPages, (totalPages) => {
  if (totalPages !== undefined && page.value > Math.max(totalPages, 1)) page.value = Math.max(totalPages, 1)
})

// --- Select mode: bulk publish and archive, so only items that aren't archived can be selected ---
const selecting = ref(false)
const selectableRows = computed(() => rows.value.filter(item => item.status !== 'archived'))
const selection = useTableSelection(selectableRows, item => item.id, { resetOn: [query] })

function startSelect() {
  if (selectableRows.value.length) selecting.value = true
}
function exitSelect() {
  selection.clear()
  selecting.value = false
}
function toggleSelect() {
  if (selecting.value) exitSelect()
  else startSelect()
}
// The Archived tab has nothing to archive.
watch(() => filters.status, (status) => {
  if (status === 'archived') exitSelect()
})

/** Publishing applies to drafts only (D125); published items in the selection are left as they are. */
const selectedDrafts = computed(() => selection.selected.filter(item => item.status === 'draft'))

async function publishSelected() {
  await settle(publish.executeMany(selectedDrafts.value))
}

async function archiveSelected() {
  await settle(archive.executeMany(selection.selected))
}

/** After a bulk action: keep only the items that still need attention selected. */
async function settle(running: ReturnType<typeof archive.executeMany>) {
  const result = await running
  if (result.cancelled) return
  // Keep only the items that still need attention selected: failed, skipped (busy) and not started.
  const keep = [
    ...result.failed.map(f => f.input.id),
    ...result.skipped.map(item => item.id),
    ...result.notStarted.map(item => item.id),
  ]
  selection.select(keep)
  if (!keep.length) exitSelect()
}

/** The name: opens the item, or in Select mode selects it. */
function onName(item: MenuItemSummary) {
  if (!selecting.value) openForm(item)
  else if (item.status !== 'archived') selection.toggle(item, !selection.isSelected(item))
}

// --- Restore ---
const { data: categories } = useCategoryOptions()
const overlay = useOverlay()
const chooseCategory = (item: MenuItemSummary) => overlay.create(ProductRestoreModal, { destroyOnClose: true }).open({ item })

/**
 * Back to its category, or asks for another when that one can't hold items anymore (archived, or it
 * got subcategories). The server decides: a change this page hasn't read yet is refused, and the
 * message offers the same choice.
 */
function restoreItem(item: MenuItemSummary) {
  const category = categories.value.find(c => c.id === item.categoryId)
  const holdsItems = category?.status === 'active' && !categories.value.some(c => c.parentId === item.categoryId)
  if (category && !holdsItems) return chooseCategory(item)
  return restore.execute(item, {
    errorActions: ({ code }) => (code === 'CATEGORY_NOT_A_LEAF' || code === 'CATEGORY_NOT_AVAILABLE' ? [{ label: 'Choose a category', onClick: () => chooseCategory(item) }] : []),
  })
}

// --- Table (List view) ---
const columns = computed<TableColumn<MenuItemSummary>[]>(() => [
  ...(selecting.value ? [{ id: 'select' }] : []),
  { accessorKey: 'name', header: 'Name' },
  { accessorKey: 'categoryName', header: 'Category' },
  { id: 'price', header: 'Price', meta: { class: { th: 'text-right', td: 'text-right' } } },
  { accessorKey: 'status', header: 'Status' },
  { id: 'actions', meta: { class: { td: 'text-right' } } },
])

function rowActions(item: MenuItemSummary): DropdownMenuItem[] {
  // Only an item with no history can go for good (D200); an archived one says why it can't.
  const deleteForGood: DropdownMenuItem = item.deleteBlocker
    ? { label: DELETE_BLOCKED[item.deleteBlocker], icon: 'i-lucide-trash-2', disabled: true }
    : { label: 'Delete permanently', icon: 'i-lucide-trash-2', color: 'error', onSelect: () => remove.execute(item) }
  if (item.status === 'archived') {
    return [
      { label: 'View', icon: 'i-lucide-eye', onSelect: () => openForm(item) },
      { label: 'Restore', icon: 'i-lucide-archive-restore', onSelect: () => restoreItem(item) },
      { type: 'separator' },
      deleteForGood,
    ]
  }
  return [
    { label: 'Edit', icon: 'i-lucide-pencil', onSelect: () => openForm(item) },
    { label: 'Duplicate', icon: 'i-lucide-copy', onSelect: () => duplicate(item) },
    item.status === 'draft'
      ? { label: 'Publish', icon: 'i-lucide-send', onSelect: () => publish.execute(item) }
      : { label: 'Unpublish', icon: 'i-lucide-eye-off', onSelect: () => unpublish.execute(item) },
    // Published items are on the menu: open it there, in a new tab (D145).
    ...(item.status === 'active' ? [{ label: 'View on menu', icon: 'i-lucide-external-link', to: itemOnMenuPath(tenantPath('/'), item.id), target: '_blank' }] : []),
    { label: 'Archive', icon: 'i-lucide-archive', color: 'error', onSelect: () => archive.execute(item) },
    // A draft nobody ordered can also go for good; one with history only archives.
    ...(item.status === 'draft' && !item.deleteBlocker ? [deleteForGood] : []),
  ]
}

// A new slide-over each time: Save and next (D160) opens the next item while the last one is still
// closing, and a reused instance would keep the item it was set up with.
const newPanel = (form: ItemForm) => overlay.create(form, { destroyOnClose: true })
let formPanel: ReturnType<typeof newPanel> | undefined
function openPanel(form: ItemForm, props: InstanceType<ItemForm>['$props']) {
  formPanel = newPanel(form)
  return formPanel.open(props)
}
const route = useRoute()
const router = useRouter()

function openForm(item?: MenuItemSummary) {
  if (isCompact.value) {
    router.push(tenantPath(item ? `/admin/products/${item.id}` : '/admin/products/new'))
  }
  else if (!item) {
    void withNewForm(form => openPanel(form, {}).result)
  }
  else {
    pushedFor = item.id
    router.push({ query: { ...route.query, item: item.id } })
  }
}

/** Duplicate (D154): a new item filled from this one, no photo, "… (copy)"; created as a draft. */
function duplicate(item: MenuItemSummary) {
  if (isCompact.value) router.push(tenantPath(`/admin/products/new?copy=${encodeURIComponent(item.id)}`))
  else void withNewForm(form => openPanel(form, { copyOf: item.id }).result)
}

/** The item the slide-over shows, and the one this list pushed `?item=` for (Back then closes it). */
let openFor: string | undefined
let pushedFor: string | undefined

/** With "No photo" on (D160): the item after this one on the page, for Save and next. */
function nextWithoutPhoto(itemId: string) {
  if (!filters.photo) return undefined
  const at = rows.value.findIndex(item => item.id === itemId)
  return at === -1 ? undefined : rows.value[at + 1]
}

function showPanel(itemId: string) {
  openFor = itemId
  formPanel = undefined
  void withForm(form => editItem(form, itemId), () => {
    // Its file didn't load: `item` leaves the address, so the next tap opens it again.
    if (openFor !== itemId) return
    openFor = undefined
    if (route.query.item === itemId) leaveItem(itemId)
  })
}

async function editItem(form: ItemForm, itemId: string) {
  // Back while the file was loading.
  if (openFor !== itemId) return
  const next = nextWithoutPhoto(itemId)
  const saved = await openPanel(form, { itemId, saveAndNext: Boolean(next), routed: true }).result
  if (openFor !== itemId) return
  openFor = undefined
  // Closed by the user (not by Back): remove `item` and nothing else from the URL.
  if (route.query.item !== itemId) return
  if (saved && next) {
    // Save and next: the next item in place of this one (Back still returns to the list).
    if (pushedFor === itemId) pushedFor = next.id
    router.replace({ query: { ...route.query, item: next.id } })
    return
  }
  leaveItem(itemId)
}

/** Takes `item` out of the address: Back when this list put it there, so no extra step is left. */
function leaveItem(itemId: string) {
  if (pushedFor === itemId) {
    pushedFor = undefined
    router.back()
  }
  else {
    const { item: _, ...rest } = route.query
    router.replace({ query: rest })
  }
}

watch(() => route.query.item, (itemId) => {
  if (typeof itemId === 'string' && itemId) {
    if (openFor !== itemId) showPanel(itemId)
  }
  else if (openFor) {
    // Back removed `item` (the route guard already asked about unsaved input): close.
    openFor = undefined
    pushedFor = undefined
    formPanel?.close()
  }
}, { immediate: true })

// Reorder (step 10.3, D118): one category's items, starting from the category filtered on.
function openReorder() {
  if (selecting.value) return
  void withReorder(reorder => overlay.create(reorder, { destroyOnClose: true }).open({ categoryId: categoryFilter.value }))
}

usePageShortcuts({ n: () => openForm(), s: () => toggleSelect(), r: () => openReorder() })

/** Phones: Reorder and Select behind ⋯ (D129). */
const moreActions = computed(() => [
  { label: 'Reorder', icon: 'i-lucide-arrow-up-down', onSelect: openReorder },
  { label: 'Select', icon: 'i-lucide-list-checks', disabled: !selectableRows.value.length, onSelect: startSelect },
])

// Escape leaves Select mode. Not a `defineShortcuts` key: those prevent the default, and Escape
// must still close menus, selects and dialogs first (they win: nothing happens here then).
useEventListener('keydown', (event: KeyboardEvent) => {
  if (event.key !== 'Escape' || event.defaultPrevented || !selecting.value) return
  if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return
  exitSelect()
})
</script>

<template>
  <UDashboardPanel id="products">
    <template #header>
      <UDashboardNavbar title="Menu items">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UTooltip
            text="New menu item"
            :kbds="['n']"
          >
            <UButton
              label="New menu item"
              icon="i-lucide-plus"
              @click="openForm()"
            />
          </UTooltip>
        </template>
      </UDashboardNavbar>

      <!-- Three layouts (D129): phones put the search on its own line, the category with the view
           on the next and Reorder and Select in a ⋯ menu; tablets one line of icon buttons; labels
           from xl. Nothing scrolls sideways at any width. -->
      <UDashboardToolbar
        data-list-toolbar
        :ui="{ root: 'flex-wrap gap-y-2 max-sm:py-2' }"
      >
        <SearchInput
          v-model="filters.search"
          placeholder="Search menu items…"
          class="w-full sm:w-auto sm:max-w-xs sm:min-w-0 sm:flex-1"
        />
        <div class="flex min-w-0 flex-1 items-center gap-2 sm:flex-none">
          <CategorySelect
            v-model="categoryFilter"
            none-label="All categories"
            include-archived
            aria-label="Category"
            class="min-w-0 flex-1 sm:w-48 sm:flex-none lg:w-56"
          />
          <UButton
            v-if="filters.photo"
            label="No photo"
            icon="i-lucide-image-off"
            trailing-icon="i-lucide-x"
            color="neutral"
            variant="soft"
            aria-label="No photo: remove this filter"
            @click="filters.photo = ''"
          />
        </div>
        <div class="ms-auto flex shrink-0 items-center gap-2">
          <!-- Phones: Reorder and Select in one menu; while selecting, Cancel in its place. -->
          <UButton
            v-if="selecting"
            label="Cancel"
            icon="i-lucide-x"
            color="neutral"
            variant="soft"
            class="sm:hidden"
            @click="exitSelect()"
          />
          <UDropdownMenu
            v-else
            :items="moreActions"
            :content="{ align: 'end' }"
          >
            <UButton
              icon="i-lucide-ellipsis"
              color="neutral"
              variant="outline"
              aria-label="More actions"
              class="sm:hidden"
            />
          </UDropdownMenu>
          <UTooltip
            text="Arrange the items of a category"
            :kbds="['r']"
          >
            <UButton
              icon="i-lucide-arrow-up-down"
              color="neutral"
              variant="outline"
              aria-label="Reorder"
              :disabled="selecting"
              class="max-sm:hidden"
              @click="openReorder()"
            >
              <span class="hidden xl:inline">Reorder</span>
            </UButton>
          </UTooltip>
          <!-- A toggle: the button that starts Select mode leaves it (D129). -->
          <UTooltip
            :text="selecting ? 'Leave Select mode' : 'Select menu items to publish or archive'"
            :kbds="['s']"
          >
            <UButton
              :icon="selecting ? 'i-lucide-x' : 'i-lucide-list-checks'"
              color="neutral"
              :variant="selecting ? 'soft' : 'outline'"
              :aria-label="selecting ? 'Cancel selection' : 'Select'"
              :disabled="!selecting && !selectableRows.length"
              class="max-sm:hidden"
              @click="toggleSelect()"
            >
              <span class="hidden xl:inline">{{ selecting ? 'Cancel' : 'Select' }}</span>
            </UButton>
          </UTooltip>
          <UFieldGroup>
            <UButton
              icon="i-lucide-layout-grid"
              :color="view === 'grid' ? 'primary' : 'neutral'"
              :variant="view === 'grid' ? 'soft' : 'ghost'"
              aria-label="Grid view"
              :aria-pressed="view === 'grid'"
              @click="view = 'grid'"
            />
            <UButton
              icon="i-lucide-list"
              :color="view === 'list' ? 'primary' : 'neutral'"
              :variant="view === 'list' ? 'soft' : 'ghost'"
              aria-label="List view"
              :aria-pressed="view === 'list'"
              @click="view = 'list'"
            />
          </UFieldGroup>
        </div>
      </UDashboardToolbar>
      <RefreshBar :active="refreshing" />
    </template>

    <template #body>
      <StatusTabs
        v-model="filters.status"
        :tabs="TABS"
        :counts="counts"
      />

      <p
        v-if="!filters.photo && filters.status !== 'archived' && missingPhotos"
        class="flex flex-wrap items-center gap-x-2 text-sm text-muted"
      >
        <UIcon
          name="i-lucide-image-off"
          class="size-4 shrink-0"
        />
        <span>{{ pluralize(missingPhotos, ['menu item has', 'menu items have']) }} no photo. Customers choose items with a photo more often.</span>
        <UButton
          label="Show them"
          variant="link"
          size="sm"
          class="px-0"
          @click="filters.photo = 'missing'"
        />
      </p>

      <ApiErrorAlert
        v-if="error"
        :error="error"
        title="Could not load menu items"
        @retry="refresh()"
      />

      <ListSkeleton
        v-else-if="loading"
        label="Loading menu items…"
        :variant="view === 'grid' ? 'card' : 'row'"
      />

      <ListEmptyState
        v-else-if="!rows.length"
        noun="menu items"
        :filtered="isFiltered"
        create-label="New menu item"
        @create="openForm()"
        @clear="clearFilters()"
      />

      <!-- Grid: one page; its columns follow the width it has (a card is at least 13rem) -->
      <div
        v-else-if="view === 'grid'"
        class="@container"
      >
        <div class="grid grid-cols-1 gap-4 @md:grid-cols-2 @2xl:grid-cols-3 @4xl:grid-cols-4 @6xl:grid-cols-5">
          <ProductCard
            v-for="item in rows"
            :key="item.id"
            :item="item"
            :actions="rowActions(item)"
            :selecting="selecting"
            :selectable="item.status !== 'archived'"
            :selected="selection.isSelected(item)"
            :busy="isBusy(item.id)"
            @open="openForm(item)"
            @select="value => selection.toggle(item, value)"
          />
        </div>
      </div>

      <!-- List on phones: rows, the name the one target and the actions beside it (page-patterns §2) -->
      <ul
        v-else-if="isCompact"
        aria-label="Menu items"
        class="divide-y divide-default rounded-lg border border-default"
      >
        <li
          v-for="item in rows"
          :key="item.id"
          class="flex items-center gap-1 p-1"
          :class="isBusy(item.id) && 'opacity-50'"
        >
          <div
            v-if="selecting"
            class="flex size-8 shrink-0 items-center justify-center"
          >
            <UCheckbox
              v-if="item.status !== 'archived'"
              :model-value="selection.isSelected(item)"
              :aria-label="`Select ${item.name}`"
              @update:model-value="value => selection.toggle(item, !!value)"
            />
          </div>
          <UButton
            color="neutral"
            variant="ghost"
            :aria-label="item.name"
            :disabled="isBusy(item.id) || (selecting && item.status === 'archived')"
            :tabindex="selecting ? -1 : undefined"
            class="min-w-0 flex-1 gap-3 text-left"
            @click="onName(item)"
          >
            <UAvatar
              :src="item.imageUrl ?? undefined"
              icon="i-lucide-image"
              :alt="item.name"
              class="size-10 shrink-0 rounded-md"
            />
            <span class="flex min-w-0 flex-col items-start gap-0.5">
              <span class="flex max-w-full flex-wrap items-center gap-x-2">
                <span class="break-words font-medium text-highlighted">{{ item.name }}</span>
                <UBadge
                  v-if="item.status !== 'active'"
                  :label="ITEM_STATUS_LABELS[item.status]"
                  :color="item.status === 'draft' ? 'warning' : 'neutral'"
                  variant="subtle"
                />
              </span>
              <span class="max-w-full truncate font-normal text-muted">{{ item.categoryName }} · {{ priceRange(item) }}</span>
            </span>
          </UButton>
          <UIcon
            v-if="isBusy(item.id)"
            name="i-lucide-loader-circle"
            class="size-5 shrink-0 animate-spin text-muted"
            aria-label="Working…"
          />
          <UDropdownMenu
            v-else-if="!selecting"
            :items="rowActions(item)"
            :content="{ align: 'end' }"
          >
            <UButton
              icon="i-lucide-ellipsis-vertical"
              color="neutral"
              variant="ghost"
              :aria-label="`Actions for ${item.name}`"
            />
          </UDropdownMenu>
        </li>
      </ul>

      <!-- List from sm: the table, for comparing across columns -->
      <UTable
        v-else
        :data="rows"
        :columns="columns"
        class="shrink-0"
        :meta="{ class: { tr: row => (isBusy(row.original.id) ? 'opacity-50 pointer-events-none' : '') } }"
      >
        <template #select-header>
          <UCheckbox
            :model-value="selection.someSelected ? 'indeterminate' : selection.allSelected"
            aria-label="Select all"
            @update:model-value="value => selection.toggleAll(!!value)"
          />
        </template>
        <template #select-cell="{ row }">
          <UCheckbox
            v-if="row.original.status !== 'archived'"
            :model-value="selection.isSelected(row.original)"
            :aria-label="`Select ${row.original.name}`"
            @update:model-value="value => selection.toggle(row.original, !!value)"
          />
        </template>

        <!-- The name opens the item: the record's one target, beside (not around) its actions -->
        <template #name-cell="{ row }">
          <UButton
            color="neutral"
            variant="ghost"
            :aria-label="row.original.name"
            :disabled="selecting && row.original.status === 'archived'"
            :tabindex="selecting ? -1 : undefined"
            class="-mx-2.5 -my-1.5 max-w-full gap-3 text-left"
            @click="onName(row.original)"
          >
            <UAvatar
              :src="row.original.imageUrl ?? undefined"
              icon="i-lucide-image"
              :alt="row.original.name"
              class="size-10 shrink-0 rounded-md"
            />
            <span class="font-medium text-highlighted">{{ row.original.name }}</span>
          </UButton>
        </template>

        <template #price-cell="{ row }">
          <span class="tabular-nums">{{ priceRange(row.original) }}</span>
        </template>

        <template #status-cell="{ row }">
          <UBadge
            :label="ITEM_STATUS_LABELS[row.original.status]"
            :color="row.original.status === 'active' ? 'success' : row.original.status === 'draft' ? 'warning' : 'neutral'"
            variant="subtle"
          />
        </template>

        <template #actions-cell="{ row }">
          <UIcon
            v-if="isBusy(row.original.id)"
            name="i-lucide-loader-circle"
            class="size-5 animate-spin text-muted"
            aria-label="Working…"
          />
          <UDropdownMenu
            v-else-if="!selecting"
            :items="rowActions(row.original)"
            :content="{ align: 'end' }"
          >
            <UButton
              icon="i-lucide-ellipsis-vertical"
              color="neutral"
              variant="ghost"
              :aria-label="`Actions for ${row.original.name}`"
            />
          </UDropdownMenu>
        </template>
      </UTable>

      <ListPagination
        v-model:page="page"
        v-model:page-size="pageSize"
        :total="data?.total ?? 0"
      />

      <BulkActionsBar
        v-if="selecting"
        expanded="pinned"
        :count="selection.count"
        :all-selected="selection.allSelected"
        @toggle-all="selection.toggleAll(!selection.allSelected)"
      >
        <UButton
          :label="selectedDrafts.length && selectedDrafts.length < selection.count ? `Publish ${pluralize(selectedDrafts.length, ['draft', 'drafts'])}` : 'Publish selected'"
          icon="i-lucide-send"
          color="neutral"
          variant="subtle"
          :disabled="!selectedDrafts.length"
          @click="publishSelected"
        />
        <UButton
          label="Archive selected"
          icon="i-lucide-archive"
          color="neutral"
          variant="subtle"
          :disabled="!selection.count"
          @click="archiveSelected"
        />
      </BulkActionsBar>
    </template>
  </UDashboardPanel>
</template>
