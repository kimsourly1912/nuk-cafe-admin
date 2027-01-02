<script setup lang="ts">
/**
 * The branch's menu as photo tiles, to make an order from (D340, D344): categories as tabs, a search,
 * and the customer menu's own items, prices and item dialog. One tap adds an item; one with choices
 * opens its dialog. Beside the strip on a tablet, and a phone's New order page.
 */
import type { PublicMenuItem } from '#shared/contracts/public-menu'
import { hasChoices, MenuItemDetail, quantityOfItem, searchMenu } from '~/features/menu'
import type { useNewOrder } from '../composables/useNewOrder'
import CounterMenuTile from './CounterMenuTile.vue'
import CounterTabs from './CounterTabs.vue'

const props = defineProps<{
  order: ReturnType<typeof useNewOrder>
  /** Why no order can be made now. */
  blocked?: string
}>()
const { menu, sections, items, lines, frozen } = props.order
/** Nothing can be added: no order now, or this one is being sent or waits for its answer. */
const closed = computed(() => Boolean(props.blocked) || frozen.value)

const search = ref('')
const category = ref('all')
const categories = computed(() => [{ label: 'All', value: 'all' }, ...sections.value.map(({ id, name }) => ({ label: name, value: id }))])
// The chosen category left the menu with a refresh.
watch(categories, (list) => {
  if (!list.some(({ value }) => value === category.value)) category.value = 'all'
})
/** The menu in parts with a heading each: its categories and theirs, or where the matches are. */
const groups = computed(() => {
  if (search.value) return searchMenu(sections.value, search.value).map(({ path, items }) => ({ key: path, name: path, items }))
  return sections.value
    .filter(({ id }) => category.value === 'all' || id === category.value)
    .flatMap(section => [
      { key: section.id, name: section.name, items: section.items },
      ...section.subSections.map(sub => ({ key: sub.id, name: `${section.name} · ${sub.name}`, items: sub.items })),
    ])
    .filter(group => group.items.length)
})

const detailId = ref<string>()
const detailItem = computed(() => items.value.find(item => item.id === detailId.value))
const detailOpen = ref(false)
watch(detailItem, (item) => {
  if (!item) detailOpen.value = false
})
function choose(item: PublicMenuItem) {
  if (!hasChoices(item)) return props.order.add({ itemId: item.id, variationId: item.variations[0]!.id, modifierIds: [], quantity: 1, name: item.name })
  detailId.value = item.id
  detailOpen.value = true
}
function addFromDetail(line: { variationId: string, modifierIds: string[], quantity: number }) {
  if (detailItem.value) props.order.add({ ...line, itemId: detailItem.value.id, name: detailItem.value.name })
}

const scroller = useTemplateRef<HTMLElement>('scroller')
watch([category, search], () => scroller.value?.scrollTo({ top: 0 }))
</script>

<template>
  <section
    aria-label="Menu"
    class="@container flex flex-1 flex-col md:min-h-0"
  >
    <!-- Under the top line (49px) on a phone, whose page scrolls. -->
    <div class="sticky top-12 z-10 flex shrink-0 flex-col gap-2 border-b border-default bg-default pt-2 md:static @lg:flex-row-reverse @lg:items-center">
      <SearchInput
        v-model="search"
        :delay="150"
        placeholder="Search the menu"
        class="mx-4 @lg:w-56 @lg:shrink-0"
      />
      <CounterTabs
        v-model="category"
        :items="categories"
        label="Categories"
        class="min-w-0 flex-1 *:border-b-0"
      />
    </div>
    <div
      ref="scroller"
      class="flex-1 space-y-5 p-4 scrollbar-thin md:min-h-0 md:overflow-y-auto"
    >
      <UAlert
        v-if="blocked"
        role="status"
        color="warning"
        variant="subtle"
        icon="i-lucide-clock"
        :title="blocked"
        description="New orders can't be made right now."
      />
      <ApiErrorAlert
        v-if="menu.error.value"
        :error="menu.error.value"
        :title="menu.data.value ? 'The menu may be out of date' : 'Could not load the menu'"
        @retry="menu.refresh()"
      />
      <ListSkeleton
        v-if="!menu.data.value && !menu.error.value && !blocked"
        label="Loading the menu"
        variant="card"
        :count="6"
      />
      <p
        v-else-if="menu.data.value && !groups.length"
        class="py-16 text-center text-muted"
        role="status"
      >
        {{ search ? `No items match "${search}".` : 'Nothing is on the menu right now.' }}
      </p>
      <section
        v-for="group in groups"
        :key="group.key"
        :aria-label="group.name"
        class="space-y-2"
      >
        <h2 class="font-semibold text-highlighted">
          {{ group.name }}
        </h2>
        <div class="-mx-1.5 grid grid-cols-2 gap-x-1.5 gap-y-3 md:grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))]">
          <CounterMenuTile
            v-for="item in group.items"
            :key="item.id"
            :item="item"
            :count="quantityOfItem(lines, item.id)"
            :closed="closed"
            @choose="choose(item)"
          />
        </div>
      </section>
    </div>

    <MenuItemDetail
      v-if="detailItem"
      v-model:open="detailOpen"
      :item="detailItem"
      :lines="lines"
      :closed="closed"
      :closed-note="blocked"
      @add="addFromDetail"
    />
  </section>
</template>
