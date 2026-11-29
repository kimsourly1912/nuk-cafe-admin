<script setup lang="ts">
/**
 * The platform console's shell (D142): Nuxt UI's dashboard, like a cafe's admin, with the
 * platform's own sidebar, named Angder (QT1, D232).
 */
import type { DropdownMenuItem, NavigationMenuItem } from '@nuxt/ui'
import { ShortcutsHelp } from '#components'
import { ACTIVITY_PATH, CAFES_PATH, HEALTH_PATH, PLATFORM_CHANGE_PASSWORD, PLATFORM_HOME, REQUESTS_PATH, useCafeRequestCounts, usePlatformSession } from '~/features/platform'

const { user, signOut } = usePlatformSession()
const route = useRoute()
// Ctrl/⌘+B collapses the desktop sidebar; below `lg` it opens or closes the phone menu.
const shortcutsHelp = useOverlay().create(ShortcutsHelp)
const showShortcuts = () => shortcutsHelp.open({ shortcuts: PLATFORM_SHORTCUTS })
const { open, collapsed: sidebarCollapsed } = useSidebarShortcut({ '?': showShortcuts })
// The sidebar's phone menu is Nuxt UI's own slide-over: Back closes it (D201).
useOverlayBack(open, () => {
  open.value = false
})

// Requests waiting for a decision (D288): the navigation's badge.
const requestCounts = useCafeRequestCounts()
const waiting = computed(() => requestCounts.data.value?.pending ?? 0)

// A cafe's own page is still under Cafes, an account's under Accounts, a request's under Requests.
const items = computed<NavigationMenuItem[]>(() => [
  { label: 'Overview', icon: 'i-lucide-layout-dashboard', to: PLATFORM_HOME, active: route.path === PLATFORM_HOME },
  { label: 'Cafes', icon: 'i-lucide-store', to: CAFES_PATH, active: route.path === CAFES_PATH || route.path.startsWith(`${CAFES_PATH}/`) },
  { label: 'Requests', icon: 'i-lucide-inbox', to: REQUESTS_PATH, active: route.path === REQUESTS_PATH || route.path.startsWith(`${REQUESTS_PATH}/`), ...(waiting.value ? { badge: String(waiting.value) } : {}) },
  { label: 'Accounts', icon: 'i-lucide-users', to: '/platform/accounts', active: route.path.startsWith('/platform/accounts') },
  { label: 'Activity', icon: 'i-lucide-history', to: ACTIVITY_PATH, active: route.path === ACTIVITY_PATH },
  { label: 'System health', icon: 'i-lucide-activity', to: HEALTH_PATH, active: route.path === HEALTH_PATH },
])

const userMenu = computed<DropdownMenuItem[]>(() => [
  { label: user.value?.email, type: 'label' },
  { type: 'separator' },
  { label: 'Change password', icon: 'i-lucide-key-round', to: PLATFORM_CHANGE_PASSWORD },
  { label: 'Keyboard shortcuts', icon: 'i-lucide-keyboard', kbds: ['?'], onSelect: showShortcuts },
  { type: 'separator' },
  { label: 'Log out', icon: 'i-lucide-log-out', onSelect: () => signOut() },
])
</script>

<template>
  <UDashboardGroup unit="rem">
    <UDashboardSidebar
      v-model:open="open"
      v-model:collapsed="sidebarCollapsed"
      collapsible
      resizable
      class="bg-elevated/25 transition-[width] duration-200 ease-out motion-reduce:transition-none data-[dragging=true]:transition-none"
      :ui="{ header: 'lg:border-b lg:border-default', footer: 'lg:border-t lg:border-default' }"
    >
      <template #resize-handle="{ onMouseDown, onTouchStart, ui }">
        <SidebarResizeHandle
          v-model:collapsed="sidebarCollapsed"
          :handle-class="ui.handle()"
          :on-mouse-down="onMouseDown"
          :on-touch-start="onTouchStart"
        />
      </template>

      <template #header="{ collapsed }">
        <NuxtLink
          :to="PLATFORM_HOME"
          class="flex items-center overflow-hidden font-semibold"
          :class="{ 'w-full justify-center': collapsed }"
        >
          <UIcon
            name="i-lucide-layers"
            class="size-5 shrink-0 text-primary"
          />
          <!-- Hidden at once when collapsing; one line, so it never wraps while the width animates. -->
          <span
            v-if="!collapsed"
            class="ml-2 whitespace-nowrap"
          >Angder</span>
        </NuxtLink>
      </template>

      <template #default="{ collapsed }">
        <UNavigationMenu
          :collapsed="collapsed"
          :items="items"
          orientation="vertical"
          tooltip
        />
      </template>

      <template #footer="{ collapsed }">
        <div
          class="flex w-full items-center gap-1"
          :class="{ 'flex-col': collapsed }"
        >
          <UDropdownMenu
            :items="userMenu"
            :content="{ align: 'start' }"
            class="min-w-0 flex-1"
          >
            <UButton
              :label="collapsed ? undefined : (user?.name || user?.email)"
              icon="i-lucide-circle-user"
              color="neutral"
              variant="ghost"
              block
              :square="collapsed"
              class="justify-start"
            />
          </UDropdownMenu>
          <UColorModeButton />
        </div>
      </template>
    </UDashboardSidebar>

    <slot />
  </UDashboardGroup>
</template>
