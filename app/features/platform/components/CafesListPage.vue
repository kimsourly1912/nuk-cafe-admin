<script setup lang="ts">
/**
 * Cafes (`/platform`, D142): every cafe on the platform with its status and usage, for the platform
 * team. A table from `sm` (the question is "which cafe, how active, is it paused"); on phones a
 * list of rows (page-patterns §2). The name opens the cafe's page, where its actions are. New cafe
 * opens its own page (`/platform/cafes/new`, D185); coming back keeps this list's search and filters.
 * "No active owner" finds the cafes whose owners are all banned, or that have none (P2, D189); the
 * plan filter those whose plan is ending or ended, or with more orders than Free allows (D328).
 */
import type { SelectItem, TableColumn } from '@nuxt/ui'
import type { PlanFilter } from '#shared/contracts/plans'
import type { TenantSummary } from '#shared/contracts/tenants'
import { NEW_CAFE_PATH, useCafeCounts, useCafeList } from '../composables/useCafes'
import { lastOrderText, usageLine } from '../schemas/cafe-form'
import { ordersOverText, PLAN_FILTER_ITEMS, planEndText, planName } from '../schemas/plan'

const { isCompact } = useLayoutContext()

// --- Filters & pagination (kept in the URL) ---
const { page, pageSize, filters, query, isFiltered, clearFilters } = usePaginatedQuery({
  search: '',
  status: ANY as 'active' | 'suspended' | Any,
  owner: ANY as 'none' | Any,
  plan: ANY as PlanFilter | Any,
})

const ownerItems: SelectItem[] = [
  { label: 'Any owner', value: ANY },
  { label: 'No active owner', value: 'none' },
]

const planItems: SelectItem[] = [{ label: 'Any plan', value: ANY }, ...PLAN_FILTER_ITEMS]

const { data, loading, refreshing, error, refresh } = useCafeList(query)
const counts = useCafeCounts()
const rows = computed(() => data.value?.items ?? [])

watch(() => data.value?.totalPages, (totalPages) => {
  if (totalPages !== undefined && page.value > Math.max(totalPages, 1)) page.value = Math.max(totalPages, 1)
})

const statusTabs = [
  { label: 'Active', value: 'active' },
  { label: 'Paused', value: 'suspended' },
]

const columns: TableColumn<TenantSummary>[] = [
  { accessorKey: 'name', header: 'Cafe' },
  { id: 'status', header: 'Status' },
  { id: 'plan', header: 'Plan' },
  { id: 'usage', header: 'Usage' },
  { id: 'lastOrder', header: 'Last order' },
]

const cafePath = (cafe: TenantSummary) => `/platform/cafes/${cafe.id}`

const openForm = () => navigateTo(NEW_CAFE_PATH)

usePageShortcuts({ n: openForm })
</script>

<template>
  <UDashboardPanel id="cafes">
    <template #header>
      <UDashboardNavbar title="Cafes">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UTooltip
            text="New cafe"
            :kbds="['n']"
          >
            <UButton
              label="New cafe"
              icon="i-lucide-plus"
              :to="NEW_CAFE_PATH"
            />
          </UTooltip>
        </template>
      </UDashboardNavbar>

      <!-- Phone: the search gets the row, the two filters share the next. -->
      <UDashboardToolbar :ui="{ left: 'grid w-full min-w-0 grid-cols-2 sm:flex sm:w-auto' }">
        <template #left>
          <SearchInput
            v-model="filters.search"
            placeholder="Search name or address…"
            class="col-span-2 w-full sm:w-64"
          />
          <USelect
            v-model="filters.owner"
            :items="ownerItems"
            aria-label="Owner"
            class="min-w-0 sm:w-44 sm:flex-none"
          />
          <USelect
            v-model="filters.plan"
            :items="planItems"
            aria-label="Plan"
            class="min-w-0 sm:w-44 sm:flex-none"
          />
        </template>
      </UDashboardToolbar>
      <RefreshBar :active="refreshing" />
    </template>

    <template #body>
      <StatusTabs
        v-model="filters.status"
        :tabs="statusTabs"
        :counts="counts.data.value"
      />

      <ApiErrorAlert
        v-if="error"
        :error="error"
        title="Could not load the cafes"
        @retry="refresh()"
      />

      <ListSkeleton
        v-else-if="loading"
        label="Loading cafes…"
      />

      <ListEmptyState
        v-else-if="!rows.length"
        noun="cafes"
        :filtered="isFiltered"
        create-label="New cafe"
        @create="openForm()"
        @clear="clearFilters()"
      />

      <!-- Phones: rows, one large target each (page-patterns §2) -->
      <ul
        v-else-if="isCompact"
        aria-label="Cafes"
        class="divide-y divide-default rounded-lg border border-default"
      >
        <li
          v-for="cafe in rows"
          :key="cafe.id"
          class="p-1"
        >
          <UButton
            color="neutral"
            variant="ghost"
            :to="cafePath(cafe)"
            block
            class="justify-start text-left"
          >
            <span class="flex min-w-0 flex-col items-start gap-0.5">
              <span class="flex max-w-full flex-wrap items-center gap-2">
                <span class="break-words font-medium text-highlighted">{{ cafe.name }}</span>
                <UBadge
                  v-if="cafe.status === 'suspended'"
                  color="warning"
                  variant="subtle"
                >
                  Paused
                </UBadge>
                <UBadge
                  v-if="!cafe.activeOwners"
                  color="error"
                  variant="subtle"
                >
                  No active owner
                </UBadge>
              </span>
              <span class="max-w-full truncate font-normal text-muted">/c/{{ cafe.slug }}</span>
              <span class="max-w-full font-normal text-default">{{ [`${planName(cafe.plan)} plan`, planEndText(cafe.plan), ordersOverText(cafe.usage)].filter(Boolean).join(' · ') }}</span>
              <span class="max-w-full font-normal text-muted">{{ usageLine(cafe.usage) }}</span>
              <span class="max-w-full font-normal text-muted">{{ lastOrderText(cafe.usage.lastOrderAt) }}</span>
            </span>
          </UButton>
        </li>
      </ul>

      <UTable
        v-else
        :data="rows"
        :columns="columns"
        class="shrink-0"
      >
        <!-- The name opens the cafe -->
        <template #name-cell="{ row }">
          <UButton
            color="neutral"
            variant="ghost"
            :to="cafePath(row.original)"
            class="-mx-2.5 -my-1.5 max-w-full text-left"
          >
            <span class="flex min-w-0 flex-col">
              <span class="font-medium text-highlighted">{{ row.original.name }}</span>
              <span class="truncate font-normal text-muted">/c/{{ row.original.slug }}</span>
            </span>
          </UButton>
        </template>

        <template #status-cell="{ row }">
          <span class="flex flex-wrap gap-1">
            <UBadge
              :color="row.original.status === 'suspended' ? 'warning' : 'success'"
              variant="subtle"
            >
              {{ row.original.status === 'suspended' ? 'Paused' : 'Active' }}
            </UBadge>
            <UBadge
              v-if="!row.original.activeOwners"
              color="error"
              variant="subtle"
            >
              No active owner
            </UBadge>
          </span>
        </template>

        <template #plan-cell="{ row }">
          <span class="flex flex-col">
            <span class="text-default">{{ planName(row.original.plan) }}</span>
            <span
              v-if="planEndText(row.original.plan)"
              class="text-muted"
            >{{ planEndText(row.original.plan) }}</span>
            <span
              v-if="ordersOverText(row.original.usage)"
              class="text-muted"
            >{{ ordersOverText(row.original.usage) }}</span>
          </span>
        </template>

        <template #usage-cell="{ row }">
          <span class="text-muted">{{ usageLine(row.original.usage) }}</span>
        </template>

        <template #lastOrder-cell="{ row }">
          <span class="text-muted">{{ row.original.usage.lastOrderAt ? formatTimeAgo(row.original.usage.lastOrderAt) : 'No orders yet' }}</span>
        </template>
      </UTable>

      <ListPagination
        v-model:page="page"
        v-model:page-size="pageSize"
        :total="data?.total ?? 0"
      />
    </template>
  </UDashboardPanel>
</template>
