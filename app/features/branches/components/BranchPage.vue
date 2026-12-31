<script setup lang="ts">
import { useAuth } from '~/features/auth'
import { useAddBranch } from '../composables/useAddBranch'
import { useBranchOptions } from '../composables/useBranchOptions'
import { useBranchSettings, useBranchTables } from '../composables/useBranches'
import BranchLockedAlert from './BranchLockedAlert.vue'
import BranchSkeleton from './BranchSkeleton.vue'
import BranchSettingsTab from './BranchSettingsTab.vue'
import BranchTablesTab from './BranchTablesTab.vue'

const tenantPath = useTenantPath()
const { can } = useAuth()
const studioEnabled = useRuntimeConfig().public.studio

const props = defineProps<{ id: string }>()

const { data: settings, error, refresh } = useBranchSettings(props.id)
const { data: tables } = useBranchTables(props.id)
const { data: branches } = useBranchOptions()

type Tab = 'settings' | 'tables'
const tab = useUrlTab<Tab>(['settings', 'tables'])
const tabs = computed(() => [
  { label: 'Settings', value: 'settings' as const, icon: 'i-lucide-settings' },
  {
    label: 'Dining tables',
    value: 'tables' as const,
    icon: 'i-lucide-armchair',
    badge: tables.value ? { label: String(tables.value.filter(t => t.status === 'active').length), color: 'neutral' as const, variant: 'subtle' as const, size: 'sm' as const } : undefined,
  },
])

const settingsTab = useTemplateRef('settingsTab')
const tablesTab = useTemplateRef('tablesTab')
const several = computed(() => (branches.value?.length ?? 0) > 1)
// With one branch there is no list to add from (it opens this page): Add branch is here (D197).
const { addBranch, need } = useAddBranch()
/** Over the cafe's plan (D328): read only. The server refuses a change too. */
const locked = computed(() => Boolean(branches.value?.find(branch => branch.id === props.id)?.locked))
const title = computed(() => settings.value?.name ?? 'Branch')
</script>

<template>
  <UDashboardPanel
    id="branch"
    class="page-narrow"
  >
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <UDashboardSidebarCollapse />
          <UButton
            v-if="several"
            icon="i-lucide-arrow-left"
            color="neutral"
            variant="ghost"
            :to="tenantPath('/admin/branches')"
            aria-label="All branches"
          />
        </template>
        <template #title>
          <span class="flex min-w-0 items-center gap-2">
            <UIcon
              name="i-lucide-map-pin"
              class="size-5 shrink-0 text-muted"
            />
            <span class="truncate">{{ title }}</span>
          </span>
        </template>
        <template #right>
          <PlanButton
            v-if="branches?.length === 1 && settings"
            :need="need"
            label="Add branch"
            icon="i-lucide-plus"
            color="neutral"
            variant="outline"
            :ui="{ label: 'max-sm:sr-only' }"
            @click="addBranch(settings.timezone)"
          />
          <UTooltip
            v-if="tab === 'settings' && settings && !locked"
            text="Save changes"
            :kbds="['meta', 'enter']"
          >
            <UButton
              label="Save changes"
              icon="i-lucide-save"
              class="hidden lg:inline-flex"
              :disabled="!settingsTab?.isDirty"
              :loading="settingsTab?.saving"
              @click="settingsTab?.save()"
            />
          </UTooltip>
          <UTooltip
            v-else-if="tab === 'tables' && !locked"
            text="New table"
            :kbds="['n']"
          >
            <UButton
              label="New table"
              icon="i-lucide-plus"
              @click="tablesTab?.openNew()"
            />
          </UTooltip>
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar>
        <ToolbarTabs
          v-model="tab"
          :items="tabs"
          aria-label="Branch sections"
        />
        <div
          v-if="tab === 'tables' && studioEnabled"
          class="flex shrink-0 items-center gap-3"
        >
          <UButton
            v-if="can('branch:update') && !locked"
            :to="{ path: tenantPath(`/admin/studio/${id}`), query: { from: 'tables' } }"
            label="Open Studio"
            icon="i-lucide-layout-dashboard"
            color="neutral"
            variant="outline"
            size="sm"
          />
          <UButton
            :to="tenantPath('/admin/branches/looks')"
            label="Looks"
            icon="i-lucide-swatch-book"
            color="neutral"
            variant="ghost"
            size="sm"
            :ui="{ label: 'max-md:sr-only' }"
          />
        </div>
      </UDashboardToolbar>
    </template>

    <template #body>
      <ApiErrorAlert
        v-if="error"
        :error="error"
        title="Could not load the branch"
        @retry="refresh()"
      />
      <BranchSkeleton
        v-else-if="!settings"
      />
      <template v-else>
        <BranchLockedAlert
          v-if="locked"
          one
        />
        <BranchSettingsTab
          v-show="tab === 'settings'"
          ref="settingsTab"
          :settings="settings"
          :locked="locked"
          @saved="value => settings = value"
        />
        <BranchTablesTab
          v-show="tab === 'tables'"
          ref="tablesTab"
          :branch-id="id"
          :locked="locked"
        />
      </template>
    </template>
  </UDashboardPanel>
</template>
