<script setup lang="ts">
/**
 * Menu Studio (`/admin/menu-studio`, D346): the cafe's designs, last changed first. A cafe keeps at
 * most 50, so the list is read whole. New design asks for a name and a template, then opens the editor.
 */
import type { DropdownMenuItem } from '@nuxt/ui'
import { useAuth } from '~/features/auth'
import type { DesignTemplate, MenuDesignSummary } from '#shared/contracts/menu-designs'
import { MAX_MENU_DESIGNS } from '#shared/contracts/menu-designs'
import { copyName, useMenuDesignList, useMenuDesignMutations } from '../composables/useMenuDesigns'
import { pageHeight, PALETTES, SIZES, TEMPLATES } from '../utils/design'
import EmptyDesigns from './EmptyDesigns.vue'
import NewDesignModal from './NewDesignModal.vue'
import RenameDesignModal from './RenameDesignModal.vue'

const tenantPath = useTenantPath()
const { can } = useAuth()
const mayWrite = computed(() => can('menu:write'))
const { data, loading, refreshing, error, refresh } = useMenuDesignList()
const { copy, remove, isBusy, isRemoved } = useMenuDesignMutations()
const designs = computed(() => (data.value ?? []).filter(design => !isRemoved(design.id)))
const full = computed(() => designs.value.length >= MAX_MENU_DESIGNS)
const branches = computed(() => new Set(designs.value.map(design => design.branchId)).size)

const overlay = useOverlay()
const newModal = overlay.create(NewDesignModal, { destroyOnClose: true })
const renameModal = overlay.create(RenameDesignModal, { destroyOnClose: true })

const openDesign = (id: string) => navigateTo(tenantPath(`/admin/menu-studio/${id}`))
async function newDesign(template?: DesignTemplate) {
  if (!mayWrite.value || full.value) return
  const id = await newModal.open({ template }).result
  if (typeof id === 'string') await openDesign(id)
}

/** One key until the copy is made: a second try after a lost answer finds it, not makes another. */
const copyKeys = new Map<string, string>()
async function copyDesign(design: MenuDesignSummary) {
  const attempt = `${design.id} ${design.version}`
  const key = copyKeys.get(attempt) ?? crypto.randomUUID()
  copyKeys.set(attempt, key)
  const result = await copy.execute({ design, body: { name: copyName(design.name), version: design.version }, key })
  if (result.ok) copyKeys.delete(attempt)
}

const actions = (design: MenuDesignSummary): DropdownMenuItem[][] => [
  [
    { label: 'Rename', icon: 'i-lucide-pencil', onSelect: () => { renameModal.open({ design }) } },
    { label: 'Copy', icon: 'i-lucide-copy', disabled: full.value, onSelect: () => { copyDesign(design) } },
  ],
  [{ label: 'Delete', icon: 'i-lucide-trash-2', color: 'error', onSelect: () => { remove.execute(design) } }],
]

usePageShortcuts({ n: () => newDesign() })
</script>

<template>
  <UDashboardPanel id="menu-studio">
    <template #header>
      <UDashboardNavbar title="Menu Studio">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UTooltip
            v-if="mayWrite"
            text="New design"
            :kbds="['n']"
          >
            <UButton
              label="New design"
              icon="i-lucide-plus"
              :disabled="full || loading"
              @click="newDesign()"
            />
          </UTooltip>
        </template>
      </UDashboardNavbar>
      <RefreshBar :active="refreshing" />
    </template>

    <template #body>
      <p class="text-sm text-default">
        Menus, posters and posts with your own items and prices, to print or to send.
        <template v-if="full">
          You have {{ MAX_MENU_DESIGNS }} designs, the most a cafe can keep. Delete one to make another.
        </template>
      </p>

      <ApiErrorAlert
        v-if="error"
        :error="error"
        title="Could not load your designs"
        @retry="refresh()"
      />
      <ListSkeleton
        v-else-if="loading"
        label="Loading your designs…"
        variant="card"
      />
      <EmptyDesigns
        v-else-if="!designs.length && mayWrite"
        @choose="newDesign($event)"
      />
      <p
        v-else-if="!designs.length"
        class="py-12 text-center text-sm text-default"
      >
        No designs yet.
      </p>
      <ul
        v-else
        class="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(13rem,1fr))]"
      >
        <li
          v-for="design in designs"
          :key="design.id"
          class="relative flex flex-col overflow-hidden rounded-lg border border-default bg-default"
          :class="{ 'opacity-60': isBusy(design.id) }"
        >
          <!-- The page's shape and colors: the content isn't read for the list. -->
          <div
            class="grid h-36 place-items-center bg-elevated p-4"
            aria-hidden="true"
          >
            <div
              class="grid place-items-center rounded-sm shadow-sm ring ring-default"
              :class="pageHeight(design.size) < 100 ? 'w-full max-w-40' : 'h-full'"
              :style="{ aspectRatio: `100 / ${pageHeight(design.size)}`, background: PALETTES[design.palette].colors[2], color: PALETTES[design.palette].colors[1] }"
            >
              <UIcon
                :name="TEMPLATES[design.template].icon"
                class="size-6"
              />
            </div>
          </div>
          <div class="flex flex-1 items-start gap-1 p-3">
            <div class="min-w-0 flex-1">
              <NuxtLink
                :to="tenantPath(`/admin/menu-studio/${design.id}`)"
                class="font-medium wrap-anywhere text-highlighted after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-primary"
              >
                {{ design.name }}
              </NuxtLink>
              <p class="text-sm text-default">
                {{ SIZES[design.size].label }}<template v-if="branches > 1">
                  · {{ design.branchName }}
                </template>
              </p>
              <p class="text-sm text-default">
                Changed {{ formatTimeAgo(design.updatedAt) }}
              </p>
            </div>
            <UDropdownMenu
              v-if="mayWrite"
              :items="actions(design)"
              :content="{ align: 'end' }"
            >
              <UButton
                icon="i-lucide-ellipsis-vertical"
                color="neutral"
                variant="ghost"
                class="relative z-1"
                :loading="isBusy(design.id)"
                :aria-label="`Actions for ${design.name}`"
              />
            </UDropdownMenu>
          </div>
        </li>
      </ul>
    </template>
  </UDashboardPanel>
</template>
