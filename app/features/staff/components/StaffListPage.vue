<script setup lang="ts">
/**
 * Staff: everyone with access to the admin app or a branch (D49, D52). A table from `sm`, because
 * the question is "who can do what, where"; on phones a list of rows (D77 table → rows, D79): each
 * row is one large button that opens the person, with the actions menu beside it. Admins only.
 */
import type { DropdownMenuItem, SelectItem, TableColumn } from '@nuxt/ui'
import type { StaffMember } from '#shared/contracts/staff'
import { useAuth } from '~/features/auth'
import { useBranchOptions } from '~/features/branches'
import { useStaffList, useStaffMutations } from '../composables/useStaff'
import { describeAccess } from '../schemas/staff-form'
import StaffFormModal from './StaffFormModal.vue'
import TemporaryPasswordModal from './TemporaryPasswordModal.vue'

const tenantPath = useTenantPath()
const { user } = useAuth()
const { isCompact } = useLayoutContext()

// --- Filters & pagination (kept in the URL) ---
const { page, pageSize, filters, query, isFiltered, clearFilters } = usePaginatedQuery({
  search: '',
  role: ANY as 'admin' | 'manager' | 'staff' | Any,
  branchId: ANY as string,
})

const { data, loading, refreshing, error, refresh } = useStaffList(query)
const { disable, resetPassword, isBusy } = useStaffMutations()
const branches = useBranchOptions()

// Disabled people disappear at once, before the refreshed list arrives.
const rows = computed(() => (data.value?.items ?? []).filter(m => !disable.isRemoved(m.id)))

watch(() => data.value?.totalPages, (totalPages) => {
  if (totalPages !== undefined && page.value > Math.max(totalPages, 1)) page.value = Math.max(totalPages, 1)
})

const roleItems: SelectItem[] = [
  { label: 'Any role', value: ANY },
  { label: 'Admin', value: 'admin' },
  { label: 'Manager', value: 'manager' },
  { label: 'Staff', value: 'staff' },
]
const branchItems = computed(() => [
  { label: 'Any branch', value: ANY },
  ...(branches.data.value ?? []).map(b => ({ label: b.name, value: b.id })),
])

const columns: TableColumn<StaffMember>[] = [
  { accessorKey: 'name', header: 'Name' },
  { id: 'access', header: 'Access' },
  // Shown, not changed: each person turns it on for themselves (account security, D242).
  { id: 'twoFactor', header: 'Two-step' },
  // When they last opened this cafe's admin or counter, never another cafe's (D248).
  { id: 'lastActive', header: 'Last active here' },
  { id: 'actions', meta: { class: { td: 'text-right' } } },
]

const isSelf = (member: StaffMember) => member.id === user.value?.userId
/** "2 hours ago"; "Not yet" before their first visit since it's recorded (D248). */
const lastActive = (member: StaffMember) => (member.lastActiveAt ? formatTimeAgo(member.lastActiveAt) : 'Not yet')
/** "Admin · Manager at Riverside": access as text on a phone row (at most two badges per row). */
const accessLine = (member: StaffMember) => describeAccess(member).join(' · ') || 'No access'

/** Only an account made for this cafe (D316), until its person confirms the email (D331): everyone else resets it by email. */
const canReset = (member: StaffMember) => !isSelf(member) && member.awaitingConfirmation
function resetHint(member: StaffMember) {
  if (isSelf(member)) return 'Use Change password in your account menu'
  if (member.awaitingConfirmation) return undefined
  return member.createdHere
    ? 'They confirmed their email, so they reset it themselves: “Forgot password?” on the customer sign-in page'
    : 'They reset it themselves: “Forgot password?” on the customer sign-in page'
}

function rowActions(member: StaffMember): DropdownMenuItem[] {
  return [
    { label: 'Edit access', icon: 'i-lucide-shield', onSelect: () => openForm(member) },
    {
      label: 'Reset password',
      icon: 'i-lucide-key-round',
      disabled: !canReset(member),
      description: resetHint(member),
      onSelect: () => reset(member),
    },
    {
      label: 'Disable',
      icon: 'i-lucide-user-x',
      color: 'error',
      disabled: isSelf(member),
      description: isSelf(member) ? 'You can\'t disable yourself' : undefined,
      onSelect: () => disable.execute(member),
    },
  ]
}

const passwordModal = useOverlay().create(TemporaryPasswordModal)
async function reset(member: StaffMember) {
  const result = await resetPassword.execute(member)
  // Shown once: it's the only time the password can be read.
  if (result.ok) void passwordModal.open({ name: result.data.staff.name, email: result.data.staff.email, password: result.data.temporaryPassword, reset: true })
}

const formModal = useOverlay().create(StaffFormModal)
function openForm(member?: StaffMember) {
  formModal.open({ member })
}

// At the plan's limit (D328): Add staff member opens the plan window. The server has the last word.
const { atLimit, data: plan } = useCafePlan()
/** People over the plan's staff (D328): who, and how to let them in again. The badge is on their row. */
const lockedStaff = computed(() => plan.value?.locked.staff ?? [])
const planWindow = usePlanWindow()
const need = computed(() => atLimit('staff'))
const addStaff = () => (need.value ? void planWindow.open(need.value) : openForm())

usePageShortcuts({ n: addStaff })
</script>

<template>
  <UDashboardPanel id="staff">
    <template #header>
      <UDashboardNavbar title="Staff">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UTooltip
            text="Add staff member"
            :kbds="['n']"
          >
            <PlanButton
              :need="need"
              label="Add staff member"
              icon="i-lucide-user-plus"
              @click="addStaff()"
            />
          </UTooltip>
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar>
        <template #left>
          <SearchInput
            v-model="filters.search"
            placeholder="Search name or email…"
            class="w-full sm:w-64"
          />
          <USelect
            v-model="filters.role"
            :items="roleItems"
            aria-label="Role"
            class="min-w-0 flex-1 sm:w-36 sm:flex-none"
          />
          <RecordSelect
            v-model="filters.branchId"
            :items="branchItems"
            noun="branches"
            :pinned="[ANY]"
            aria-label="Branch"
            class="min-w-0 flex-1 sm:w-44 sm:flex-none"
          />
        </template>
      </UDashboardToolbar>
      <RefreshBar :active="refreshing" />
    </template>

    <template #body>
      <UAlert
        v-if="plan && lockedStaff.length"
        color="warning"
        variant="subtle"
        icon="i-lucide-lock"
        :title="`${pluralize(lockedStaff.length, ['person is', 'people are'])} locked`"
        :description="`${previewList(lockedStaff.map(person => person.name))}. The cafe's plan has ${plan.limits.staff} staff, and the people added first stay. Locked people can't use the counter at any branch. Disable someone you no longer need, and the next person opens by themselves.`"
        :actions="[{ label: 'See your plan', to: tenantPath('/admin/plan'), color: 'neutral', variant: 'outline' }]"
        data-testid="staff-locked"
      />
      <ApiErrorAlert
        v-if="error"
        :error="error"
        title="Could not load staff"
        @retry="refresh()"
      />

      <ListSkeleton
        v-else-if="loading"
        label="Loading staff…"
      />

      <ListEmptyState
        v-else-if="!rows.length"
        noun="staff members"
        :filtered="isFiltered"
        create-label="Add staff member"
        :create-need="need"
        @create="addStaff()"
        @clear="clearFilters()"
      />

      <!-- Phones: rows, one large target each and the actions beside it (page-patterns §2) -->
      <ul
        v-else-if="isCompact"
        aria-label="Staff"
        class="divide-y divide-default rounded-lg border border-default"
      >
        <li
          v-for="member in rows"
          :key="member.id"
          class="flex items-center gap-1 p-1"
          :class="isBusy(member.id) && 'opacity-50'"
        >
          <!-- The name is the button, stretched over the row (D152): its name is the text on it -->
          <div class="relative flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-md px-2.5 py-1.5 text-sm hover:bg-elevated/50">
            <span class="max-w-full break-words">
              <UButton
                color="neutral"
                variant="link"
                :disabled="isBusy(member.id)"
                class="min-h-6 p-0 text-left font-medium text-highlighted after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-primary"
                @click="openForm(member)"
              >
                {{ member.name }}
              </UButton>
              <span
                v-if="isSelf(member)"
                class="text-muted"
              > (you)</span>
            </span>
            <span class="max-w-full truncate text-muted">{{ member.email }}</span>
            <span class="max-w-full text-muted">{{ accessLine(member) }}</span>
            <span
              class="max-w-full text-muted"
              :title="member.lastActiveAt ? formatDateTime(member.lastActiveAt) : undefined"
            >Last active here: {{ lastActive(member) }}</span>
            <span
              v-if="member.twoFactorEnabled"
              class="flex items-center gap-1 text-muted"
            >
              <UIcon
                name="i-lucide-shield-check"
                class="size-4 shrink-0 text-success"
              />
              Two-step sign-in
            </span>
            <UBadge
              v-if="member.locked"
              label="Locked"
              icon="i-lucide-lock"
              color="warning"
              variant="subtle"
              class="mt-1"
            />
            <UBadge
              v-if="member.mustChangePassword"
              color="warning"
              variant="outline"
              icon="i-lucide-key-round"
              class="mt-1"
            >
              Temporary password
            </UBadge>
          </div>
          <UIcon
            v-if="isBusy(member.id)"
            name="i-lucide-loader-circle"
            class="size-5 shrink-0 animate-spin text-muted"
            aria-label="Working…"
          />
          <UDropdownMenu
            v-else
            :items="rowActions(member)"
            :content="{ align: 'end' }"
          >
            <UButton
              icon="i-lucide-ellipsis-vertical"
              color="neutral"
              variant="ghost"
              :aria-label="`Actions for ${member.name}`"
            />
          </UDropdownMenu>
        </li>
      </ul>

      <!-- shrink-0: the page body scrolls, not a table squeezed above the pagination (landscape phones) -->
      <UTable
        v-else
        :data="rows"
        :columns="columns"
        class="shrink-0"
        :meta="{ class: { tr: row => (isBusy(row.original.id) ? 'opacity-50 pointer-events-none' : '') } }"
      >
        <!-- The name opens the person: the record's one target, beside (not around) its actions; the
             button holds only the name and stretches over the cell (D152) -->
        <template #name-cell="{ row }">
          <div class="relative -mx-2.5 -my-1.5 flex max-w-full min-w-0 flex-col rounded-md px-2.5 py-1.5 hover:bg-elevated/50">
            <span>
              <UButton
                color="neutral"
                variant="link"
                class="min-h-6 p-0 text-left font-medium text-highlighted after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-primary"
                @click="openForm(row.original)"
              >
                {{ row.original.name }}
              </UButton>
              <span
                v-if="isSelf(row.original)"
                class="text-muted"
              > (you)</span>
            </span>
            <span class="truncate text-muted">
              {{ row.original.email }}
            </span>
          </div>
        </template>

        <template #access-cell="{ row }">
          <div class="flex flex-wrap items-center gap-1">
            <UBadge
              v-for="label in describeAccess(row.original)"
              :key="label"
              :color="label === 'Admin' ? 'primary' : 'neutral'"
              variant="subtle"
            >
              {{ label }}
            </UBadge>
            <UBadge
              v-if="row.original.locked"
              label="Locked"
              icon="i-lucide-lock"
              color="warning"
              variant="subtle"
            />
            <UBadge
              v-if="row.original.mustChangePassword"
              color="warning"
              variant="outline"
              icon="i-lucide-key-round"
            >
              Temporary password
            </UBadge>
          </div>
        </template>

        <template #twoFactor-cell="{ row }">
          <UBadge
            v-if="row.original.twoFactorEnabled"
            color="success"
            variant="subtle"
            icon="i-lucide-shield-check"
          >
            On
          </UBadge>
          <span
            v-else
            class="text-muted"
          >Off</span>
        </template>

        <template #lastActive-cell="{ row }">
          <span
            class="text-muted"
            :title="row.original.lastActiveAt ? formatDateTime(row.original.lastActiveAt) : undefined"
          >{{ lastActive(row.original) }}</span>
        </template>

        <template #actions-cell="{ row }">
          <UIcon
            v-if="isBusy(row.original.id)"
            name="i-lucide-loader-circle"
            class="size-5 animate-spin text-muted"
            aria-label="Working…"
          />
          <UDropdownMenu
            v-else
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
    </template>
  </UDashboardPanel>
</template>
