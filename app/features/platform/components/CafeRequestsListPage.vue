<script setup lang="ts">
/**
 * Cafe requests (`/platform/requests`, D288): people who asked for a cafe, waiting ones first, then
 * the newest. A table from `sm`; rows on phones (page-patterns §2). A row opens the request, where
 * it's edited, approved or rejected. Nothing is created from this list.
 */
import type { TableColumn } from '@nuxt/ui'
import type { CafeRequestStatus, CafeRequestSummary } from '#shared/contracts/cafe-requests'
import { requestPath, useCafeRequestCounts, useCafeRequestList } from '../composables/useCafeRequests'
import { applicantLabel, REQUEST_STATUS } from '../schemas/request'

const { isCompact } = useLayoutContext()

const { page, pageSize, filters, query, isFiltered, clearFilters } = usePaginatedQuery({
  search: '',
  status: ANY as CafeRequestStatus | Any,
})

const { data, loading, refreshing, error, refresh } = useCafeRequestList(query)
const counts = useCafeRequestCounts()
const rows = computed(() => data.value?.items ?? [])
/** Only the waiting ones are counted: they're what needs someone. */
const tabCounts = computed(() => counts.data.value ? { pending: counts.data.value.pending } : null)

watch(() => data.value?.totalPages, (totalPages) => {
  if (totalPages !== undefined && page.value > Math.max(totalPages, 1)) page.value = Math.max(totalPages, 1)
})

const statusTabs = [
  { label: 'Waiting', value: 'pending' },
  { label: 'Approved', value: 'approved' },
  { label: 'Rejected', value: 'rejected' },
  { label: 'Withdrawn', value: 'withdrawn' },
]

const columns: TableColumn<CafeRequestSummary>[] = [
  { accessorKey: 'cafeName', header: 'Cafe' },
  { id: 'applicant', header: 'Asked by' },
  { id: 'status', header: 'Status' },
  { id: 'createdAt', header: 'Asked' },
]
</script>

<template>
  <UDashboardPanel id="cafe-requests">
    <template #header>
      <UDashboardNavbar title="Requests">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar>
        <template #left>
          <SearchInput
            v-model="filters.search"
            placeholder="Search cafe, address or name…"
            class="w-full sm:w-72"
          />
        </template>
      </UDashboardToolbar>
      <RefreshBar :active="refreshing" />
    </template>

    <template #body>
      <StatusTabs
        v-model="filters.status"
        :tabs="statusTabs"
        :counts="tabCounts"
      />

      <ApiErrorAlert
        v-if="error"
        :error="error"
        title="Could not load the requests"
        @retry="refresh()"
      />

      <ListSkeleton
        v-else-if="loading"
        label="Loading requests…"
      />

      <ListEmptyState
        v-else-if="!rows.length"
        noun="requests"
        :filtered="isFiltered"
        @clear="clearFilters()"
      />

      <ul
        v-else-if="isCompact"
        aria-label="Requests"
        class="divide-y divide-default rounded-lg border border-default"
      >
        <li
          v-for="request in rows"
          :key="request.id"
          class="p-1"
        >
          <UButton
            color="neutral"
            variant="ghost"
            :to="requestPath(request.id)"
            block
            class="justify-start text-left"
          >
            <span class="flex min-w-0 flex-col items-start gap-0.5">
              <span class="flex max-w-full flex-wrap items-center gap-2">
                <span class="font-medium break-words text-highlighted">{{ request.cafeName }}</span>
                <UBadge
                  :color="REQUEST_STATUS[request.status].color"
                  variant="subtle"
                >
                  {{ REQUEST_STATUS[request.status].label }}
                </UBadge>
              </span>
              <span class="max-w-full truncate font-normal text-muted">/c/{{ request.slug }}</span>
              <span class="max-w-full truncate font-normal text-muted">{{ applicantLabel(request.applicant) }} · {{ formatTimeAgo(request.createdAt) }}</span>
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
        <template #cafeName-cell="{ row }">
          <UButton
            color="neutral"
            variant="ghost"
            :to="requestPath(row.original.id)"
            class="-mx-2.5 -my-1.5 max-w-full text-left"
          >
            <span class="flex min-w-0 flex-col">
              <span class="font-medium text-highlighted">{{ row.original.cafeName }}</span>
              <span class="truncate font-normal text-muted">/c/{{ row.original.slug }}</span>
            </span>
          </UButton>
        </template>

        <template #applicant-cell="{ row }">
          <span class="flex min-w-0 flex-col">
            <span class="text-default">{{ row.original.applicant.name ?? 'Unknown account' }}</span>
            <span class="truncate text-muted">{{ row.original.applicant.email }}</span>
          </span>
        </template>

        <template #status-cell="{ row }">
          <UBadge
            :color="REQUEST_STATUS[row.original.status].color"
            variant="subtle"
          >
            {{ REQUEST_STATUS[row.original.status].label }}
          </UBadge>
        </template>

        <template #createdAt-cell="{ row }">
          <span class="text-muted">{{ formatTimeAgo(row.original.createdAt) }}</span>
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
