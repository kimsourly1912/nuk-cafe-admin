<script setup lang="ts">
/**
 * Reorder menu items (step 10.3, D118): choose a category, then drag its items (or use the arrows)
 * and Save order. Customers see a category's items in this order (the public menu sorts by it).
 * One request with every item's version: if someone changed an item meanwhile, the server refuses
 * and nothing moves; the dialog says so with Reload. A newer list, from Reload or read again in the
 * background, keeps the moves until Save or Cancel, as on the Categories page (D72): items that
 * left the category go, new ones come last, and the dialog says what changed. Full screen on
 * phones. Closing with unsaved moves asks first.
 */
import type { MenuItemSummary } from '#shared/contracts/menu-items'
import { CategorySelect, useCategoryOptions } from '~/features/categories'
import { saveItemOrder, useCategoryItems } from '../composables/useItems'
import ProductReorderList from './ProductReorderList.vue'

const props = defineProps<{ categoryId?: string }>()
// `update:open` is declared so closing (X, Esc, outside click) goes through `unsaved` instead of
// straight to the overlay.
const emit = defineEmits<{ 'close': [saved: boolean], 'update:open': [open: boolean] }>()

const { isCompact } = useLayoutContext()
const categoryId = ref<string | undefined>(props.categoryId)
// The list may be filtered by a main category, which holds no items itself (they sit in its
// sub-categories) and so can't be reordered as one list: start with no category chosen instead.
const { data: categoryOptions } = useCategoryOptions()
watch(categoryOptions, (categories) => {
  if (categoryId.value && categories.some(c => c.parentId === categoryId.value)) categoryId.value = undefined
}, { immediate: true })
const query = useCategoryItems(categoryId)
/** The chosen category's items; undefined until they've loaded (never the previous category's). */
const loaded = computed(() => query.data.value?.categoryId === categoryId.value ? query.data.value?.items : undefined)

/** The items as last read, in the server's order: what the moves are measured from. */
const latest = shallowRef<MenuItemSummary[]>([])
/** The order being edited: the server's until something moves. */
const order = ref<string[]>([])
const items = computed(() => order.value.flatMap(id => latest.value.find(item => item.id === id) ?? []))
const moved = computed(() => order.value.some((id, i) => id !== latest.value[i]?.id))
/** What someone else changed while there were moves, which stay. */
const changes = ref<string[]>([])

// Loading covers the tick between choosing a category and its request starting (no data, not yet
// pending), so the previous list or "no items" never flashes. A reload keeps the list on screen.
const loading = computed(() => !!categoryId.value && !query.error.value && !loaded.value)

const saving = ref(false)
const error = ref<ApiError | null>(null)
const conflict = computed(() => error.value?.kind === 'conflict')
const unsaved = useModalUnsavedChanges(() => ({ order: order.value }), { paused: saving, close: () => emit('close', false) })

let takenFor: string | undefined
/** Takes a newer list: the server's order, or with moves pending, those moves on the newer items. */
function take(next: MenuItemSummary[]) {
  const ids = next.map(item => item.id)
  // The moves are of this category, and not saved yet.
  if (takenFor === categoryId.value && moved.value && order.value.join() !== ids.join()) {
    changes.value = [...changes.value, ...listChanges(latest.value, next)]
    order.value = mergeOrder(order.value, ids)
  }
  else {
    order.value = ids
  }
  takenFor = categoryId.value
  latest.value = next
  if (conflict.value) error.value = null
  // Only moves count as unsaved.
  unsaved.markClean({ order: ids })
}
watch(loaded, items => items && take(items), { immediate: true, flush: 'sync' })
watch(categoryId, () => {
  error.value = null
})

/** What a newer list changed that the order shows: items added, gone, or moved by someone else. */
function listChanges(before: MenuItemSummary[], after: MenuItemSummary[]): string[] {
  const names = (list: MenuItemSummary[]) => previewList(list.map(item => `“${item.name}”`))
  const added = after.filter(item => !before.some(b => b.id === item.id))
  const gone = before.filter(item => !after.some(a => a.id === item.id))
  const stayed = after.filter(item => !added.includes(item))
  const reordered = stayed.some((item, i) => item.id !== before.filter(b => !gone.includes(b))[i]!.id)
  return [
    ...(added.length ? [`Added at the end: ${names(added)}.`] : []),
    ...(gone.length ? [`Not in this category anymore: ${names(gone)}.`] : []),
    ...(reordered ? ['Someone else moved items too: your order replaces theirs.'] : []),
  ]
}

function move(from: number, to: number) {
  const next = [...order.value]
  const [id] = next.splice(from, 1)
  next.splice(to, 0, id!)
  order.value = next
  // A refused order stays refused until Reload.
  if (!conflict.value) error.value = null
}

async function save() {
  if (!categoryId.value || !moved.value) return
  saving.value = true
  error.value = null
  changes.value = []
  try {
    await saveItemOrder(categoryId.value, items.value)
    unsaved.markClean()
    useToast().add({ title: 'Order saved', description: 'Customers see these items in this order.', color: 'success', icon: 'i-lucide-circle-check' })
    emit('close', true)
  }
  catch (failure) {
    error.value = ApiError.from(failure)
  }
  finally {
    saving.value = false
  }
}

// The conflict stays on screen (and Save disabled) until the latest items are in (`take` clears it):
// clearing it first would show the refused order as savable. A failed reload keeps it, to try again.
const reloading = ref(false)
async function reload() {
  reloading.value = true
  await query.refresh()
  reloading.value = false
}
</script>

<template>
  <AppModal
    title="Reorder menu items"
    description="Customers see a category's items in this order."
    :fullscreen="isCompact"
    :dismissible="!saving"
    @update:open="unsaved.onOpenChange"
  >
    <template #body>
      <div class="space-y-4">
        <UFormField
          label="Category"
          name="category"
        >
          <CategorySelect
            v-model="categoryId"
            level="leaf"
            aria-label="Category"
            class="w-full"
            :disabled="saving || moved"
          />
        </UFormField>
        <p
          v-if="moved"
          class="text-sm text-muted"
        >
          Save or close to choose another category.
        </p>

        <UAlert
          v-if="error"
          :color="conflict ? 'warning' : 'error'"
          variant="subtle"
          :icon="conflict ? 'i-lucide-refresh-cw' : 'i-lucide-circle-alert'"
          :title="conflict ? 'Someone changed these items meanwhile' : getErrorMessage(error)"
          :description="conflict ? 'Nothing was saved. Reload to get the latest items: your moves stay.' : undefined"
          :actions="conflict ? [{ label: 'Reload', color: 'neutral', variant: 'outline', loading: reloading, onClick: reload }] : undefined"
        />

        <UAlert
          v-if="changes.length"
          color="info"
          variant="subtle"
          icon="i-lucide-git-merge"
          title="These items changed meanwhile"
          :description="`${changes.join(' ')} Your moves are kept: check the order, then save.`"
        />

        <p
          v-if="!categoryId"
          class="py-6 text-center text-sm text-muted"
        >
          Choose a category to arrange its items.
        </p>
        <ApiErrorAlert
          v-else-if="query.error.value && !loaded"
          :error="query.error.value"
          title="Couldn't load the items"
          @retry="query.refresh()"
        />
        <ListSkeleton
          v-else-if="loading"
          label="Loading the items…"
          :count="4"
          class="overflow-hidden"
        />
        <p
          v-else-if="!items.length"
          class="py-6 text-center text-sm text-muted"
        >
          This category has no menu items yet.
        </p>
        <p
          v-else-if="items.length === 1"
          class="py-6 text-center text-sm text-muted"
        >
          Only one item: nothing to arrange.
        </p>
        <template v-else>
          <p class="text-sm text-muted">
            Drag an item or use its arrows.
          </p>
          <ProductReorderList
            :key="categoryId"
            :items="items"
            :disabled="saving"
            @move="move"
          />
        </template>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <UButton
          label="Cancel"
          color="neutral"
          variant="outline"
          class="justify-center"
          :disabled="saving"
          @click="unsaved.requestClose()"
        />
        <UButton
          label="Save order"
          class="justify-center"
          :loading="saving"
          :disabled="!moved || conflict"
          @click="save"
        />
      </div>
    </template>
  </AppModal>
</template>
