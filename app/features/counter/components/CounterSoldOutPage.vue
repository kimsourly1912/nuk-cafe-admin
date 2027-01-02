<script setup lang="ts">
/**
 * Sold out (`/counter/<branchId>/sold-out`, step 6.3c, D105, D344), under More: switch off what's run
 * out, one version at a time ("Iced Latte · Large"). It stays off until someone switches it back (Q37,
 * owner 2026-09-30), so the title is "Sold out", not "Sold out today". First what is sold out now, with
 * since when and by whom; then the menu's categories, an item with several versions folded to one line.
 * Visible customer menus refresh within a minute.
 */
import { useSoldOut } from '../composables/useSoldOut'
import { soldOutSections } from '../utils/sold-out'
import type { SoldOutGroup, SoldOutRow } from '../utils/sold-out'
import CounterShell from './CounterShell.vue'
import CounterSoldOutRow from './CounterSoldOutRow.vue'

const tenantPath = useTenantPath()
const route = useRoute()
const branchId = computed(() => String(route.params.branchId ?? ''))

const { rows, set, toggle, error, refresh } = useSoldOut(branchId)

const search = ref('')
/** Where each row switched on this visit stood: it stays there until the search changes. */
const switched = ref(new Map<string, boolean>())
watch([search, branchId], () => {
  switched.value = new Map()
})
const sections = computed(() => soldOutSections(rows.value ?? [], { search: search.value, switched: switched.value }))
const soldOutCount = computed(() => (rows.value ?? []).filter(row => row.soldOut).length)

function setAvailable(row: SoldOutRow, available: boolean) {
  if (!switched.value.has(row.variationId)) switched.value = new Map([...switched.value, [row.variationId, row.soldOut]])
  void toggle(row, !available)
}
const rowProps = (row: SoldOutRow) => ({ row, pending: set.isPending(row.variationId), disabled: Boolean(error.value) })

/** Items with their versions showing. A search shows what it found. */
const unfolded = ref(new Set<string>())
const isUnfolded = (group: SoldOutGroup) => search.value !== '' || unfolded.value.has(group.itemId)
function fold(group: SoldOutGroup) {
  const next = new Set(unfolded.value)
  if (!next.delete(group.itemId)) next.add(group.itemId)
  unfolded.value = next
}
function stateOf(group: SoldOutGroup) {
  const off = group.versions.filter(row => row.soldOut).length
  return off ? `${off} of ${group.versions.length} sold out` : pluralize(group.versions.length, ['version', 'versions'])
}

useSeoMeta({ robots: 'noindex' })
</script>

<template>
  <CounterShell :branch-id="branchId">
    <template #tools>
      <UButton
        :to="tenantPath(`/counter/${branchId}`)"
        label="Back to queue"
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
      />
    </template>
    <template #bar>
      <div class="space-y-2 px-4 pb-3">
        <div>
          <h1 class="text-lg font-semibold text-highlighted">
            Sold out
          </h1>
          <p class="text-sm text-muted">
            Switch off what's run out. It stays off until you switch it back.
          </p>
        </div>
        <SearchInput
          v-model="search"
          placeholder="Find an item"
          class="w-full md:w-96"
        />
      </div>
    </template>

    <div
      v-if="error"
      class="p-4"
    >
      <ApiErrorAlert
        :error="error"
        :title="rows ? 'Stock may be out of date' : 'Could not load the menu'"
        @retry="refresh()"
      />
    </div>
    <ListSkeleton
      v-if="!rows && !error"
      label="Loading the menu"
      class="p-4"
    />
    <div
      v-else-if="rows"
      class="mx-auto w-full max-w-3xl pb-6"
    >
      <section
        v-if="sections.now.length || !search"
        aria-labelledby="sold-out-now"
      >
        <h2
          id="sold-out-now"
          class="px-4 pt-4 pb-1 font-semibold"
          :class="soldOutCount ? 'text-error' : 'text-highlighted'"
        >
          Sold out now, {{ soldOutCount }}
        </h2>
        <ul
          v-if="sections.now.length"
          class="divide-y divide-default"
          aria-labelledby="sold-out-now"
        >
          <CounterSoldOutRow
            v-for="row in sections.now"
            :key="row.variationId"
            v-bind="rowProps(row)"
            @toggle="value => setAvailable(row, value)"
          />
        </ul>
        <p
          v-else
          class="px-4 py-3 text-sm text-muted"
        >
          Nothing is sold out.
        </p>
      </section>

      <section
        v-for="category in sections.categories"
        :key="category.id"
        :aria-label="category.name"
        class="mt-2 border-t border-default"
      >
        <h2 class="px-4 pt-4 pb-1 font-semibold text-highlighted">
          {{ category.name }}
        </h2>
        <ul class="divide-y divide-default">
          <template
            v-for="group in category.groups"
            :key="group.itemId"
          >
            <CounterSoldOutRow
              v-if="group.single"
              v-bind="rowProps(group.rows[0]!)"
              @toggle="value => setAvailable(group.rows[0]!, value)"
            />
            <li v-else>
              <button
                type="button"
                class="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-elevated/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                :aria-expanded="isUnfolded(group)"
                @click="fold(group)"
              >
                <span class="min-w-0 flex-1 font-medium wrap-break-word text-highlighted">{{ group.itemName }}</span>
                <span
                  class="shrink-0 text-sm"
                  :class="group.versions.some(row => row.soldOut) ? 'text-error' : 'text-muted'"
                >{{ stateOf(group) }}</span>
                <UIcon
                  :name="isUnfolded(group) ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
                  class="size-5 shrink-0 text-muted"
                />
              </button>
              <ul
                v-if="isUnfolded(group)"
                class="divide-y divide-default border-t border-default"
                :aria-label="group.itemName"
              >
                <CounterSoldOutRow
                  v-for="row in group.rows"
                  :key="row.variationId"
                  nested
                  v-bind="rowProps(row)"
                  @toggle="value => setAvailable(row, value)"
                />
              </ul>
            </li>
          </template>
        </ul>
      </section>

      <p
        v-if="search && !sections.now.length && !sections.categories.length"
        class="px-4 py-10 text-center text-sm text-muted"
        role="status"
      >
        No items match.
      </p>
      <p class="px-4 pt-6 text-sm text-muted">
        Open customer menus check availability every minute.
      </p>
    </div>
  </CounterShell>
</template>
