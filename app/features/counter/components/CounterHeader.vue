<script setup lang="ts">
/**
 * The header of the counter's serving pages (D102, D342): the cafe (D143), the branch and whether it's
 * open, the order search (on the queue), and the links, always with their words: Queue, Finished, New
 * order (D340), Sold out (D105) and More. On a second row from `sm`, beside the rest from `xl`; on
 * phones they are the bar at the bottom (`CounterNav`).
 *
 * More holds what is used less, in a menu, or a sheet on phones: Reports and Dining tables (D198) and
 * Pause or Resume online orders (D199), each by the session's permissions at the branch (D240; the
 * server checks again); then the account: the color mode, the new-order sound, another branch, another
 * cafe (D144), change password, install app (D203), Switch person (account security Q4), sign out.
 *
 * While the platform has paused the cafe (D323), or the branch is over the cafe's plan (D328), a bar
 * under it says so and only what finishes existing orders stays.
 *
 * Its pages are the ones where what is tapped is 48px high (`serving:`, app.config.ts).
 */
import type { DropdownMenuItem } from '@nuxt/ui'
import { useAccountCafes } from '~/features/cafe'
import { openingText } from '~/features/menu'
import { useBranchOpening } from '../composables/useBranchOpening'
import { useBranchPause } from '../composables/useBranchPause'
import { useCounterMuted, useCounterQueueQuery } from '../composables/useCounterQueue'
import { counterChangePasswordPath, counterHomePath, useCounterSession } from '../composables/useCounterSession'
import { newOrderBlocked } from '../utils/new-order'
import type { CounterLink } from '../utils/links'
import CounterMoreSheet from './CounterMoreSheet.vue'
import CounterNav from './CounterNav.vue'
import CounterPauseModal from './CounterPauseModal.vue'

const props = defineProps<{
  branchId: string
  /** On the queue page: its answer says whether the branch is open or paused, so the header doesn't ask (D310). */
  fromQueue?: boolean
  /** How many finished today, on a page that knows. */
  finishedCount?: number
  /** A payment or a cancellation is open: a phone's bar steps aside. */
  barHidden?: boolean
}>()
useHead({ htmlAttrs: { 'data-serving': '' } })
// useHead writes it a moment after the first paint, and the search would then grow by 16px. Set it now
// too; useHead still takes it away (counter pages render in the browser only).
if (import.meta.client) document.documentElement.dataset.serving = ''

/** The queue's order search; left out when not bound (the other pages have their own). */
const search = defineModel<string | undefined>('search', { default: undefined })

// `/` focuses the order search, like the list search boxes (the hint shows while it's empty).
const searchInput = useTemplateRef('searchInput')
// Only where the header has the search: the Finished and Sold out pages bring their own.
if (search.value !== undefined) usePageShortcuts({ '/': () => searchInput.value?.inputRef?.focus() })

const { user, signOut, can, isBranchLocked } = useCounterSession()
const router = useRouter()
const slug = useTenantSlug()
const tenantPath = useTenantPath()
// The branch, whether it's open and the chime setting come from here, so every page passes only the branch.
const { paused: cafePaused } = useCafePause()
// The cafe is paused (D323), or the branch is over its plan (D328): only existing orders are finished.
const finishing = computed(() => cafePaused.value || isBranchLocked(props.branchId))
const barText = computed(() => {
  const why = cafePaused.value ? 'This cafe is paused: no new orders.' : 'This branch is locked by the cafe\'s plan: no new orders.'
  return `${why} You can finish the ones ${props.fromQueue ? 'below' : 'in the queue'}`
})
const branch = computed(() => user.value?.branches.find(b => b.id === props.branchId) ?? null)
const opening = useBranchOpening(() => props.branchId, { fromQueue: props.fromQueue })
const openNow = computed(() => opening.value?.openNow ?? null)
const hasClosingTime = computed(() => opening.value?.openNow ? opening.value.closesInMinutes !== null : undefined)
// Online orders paused (D199): the badge says so to everyone at the counter.
const { pausedUntil, pause: pauseOrders, resume } = useBranchPause(() => props.branchId, { fromQueue: props.fromQueue })
const pauseModal = useOverlay().create(CounterPauseModal)

// A manager's tools (D198), by what the session may do at this branch (D240): pausing by `branch:pause`,
// the pages by their own `branchPermission` meta, the one the route middleware checks.
const opens = (to: string) => {
  const permission = router.resolve(to).meta.branchPermission
  return !permission || can(props.branchId, permission)
}
const manage = computed<DropdownMenuItem[][]>(() => {
  if (!branch.value || finishing.value) return []
  const pause: DropdownMenuItem[] = !can(props.branchId, 'branch:pause')
    ? []
    : [pausedUntil.value
        ? { label: 'Resume online orders', icon: 'i-lucide-play', onSelect: () => void resume.execute(props.branchId) }
        : { label: 'Pause online orders', icon: 'i-lucide-pause', disabled: openNow.value === false, onSelect: () => void pauseModal.open({ pause: pauseOrders.execute, hasClosingTime: hasClosingTime.value }) }]
  const pages: DropdownMenuItem[] = [
    { label: 'Reports', icon: 'i-lucide-chart-column', to: tenantPath(`/counter/${branch.value.id}/reports/summary`) },
    { label: 'Dining tables', icon: 'i-lucide-armchair', to: tenantPath(`/counter/${branch.value.id}/tables`) },
  ].filter(item => opens(item.to))
  return [pages, pause].filter(group => group.length > 0)
})
const muted = useCounterMuted()
const colorMode = useColorMode()
const { name, logoUrl } = useCafe()
// Someone who works at more than one cafe (T2c, D144) can open another one's counter from Your cafes.
const { data: cafes } = useAccountCafes()
const elsewhere = computed(() => otherCafes(cafes.value, slug.value, 'counter').length > 0)
const installApp = useInstallApp()

const menu = computed<DropdownMenuItem[][]>(() => [
  [{ label: user.value?.name || user.value?.email, description: user.value?.email, type: 'label' }],
  [
    // Not inside the installed app itself (D203).
    ...(installApp.installed.value ? [] : [{ label: 'Install app', icon: 'i-lucide-monitor-smartphone', onSelect: () => void installApp.install(name.value ? `${name.value} Counter` : 'Counter') }]),
    ...(elsewhere.value ? [{ label: 'Another cafe', icon: 'i-lucide-arrow-left-right', to: CAFES_PATH }] : []),
    ...((user.value?.branches.length ?? 0) > 1 ? [{ label: 'Another branch', icon: 'i-lucide-store', to: counterHomePath(slug.value) }] : []),
    { label: 'Change password', icon: 'i-lucide-key-round', to: counterChangePasswordPath(slug.value) },
    { label: 'Account security', icon: 'i-lucide-shield-check', to: tenantPath('/counter/account-security') },
    { label: colorMode.value === 'dark' ? 'Light mode' : 'Dark mode', icon: colorMode.value === 'dark' ? 'i-lucide-sun' : 'i-lucide-moon', onSelect: () => { colorMode.preference = colorMode.value === 'dark' ? 'light' : 'dark' } },
    { label: muted.value ? 'Turn on the new-order sound' : 'Mute the new-order sound', icon: muted.value ? 'i-lucide-bell' : 'i-lucide-bell-off', onSelect: () => { muted.value = !muted.value } },
  ],
  [
    // A shared tablet (account security step 5, Q4): the next person signs in and lands back here.
    { label: 'Switch person', icon: 'i-lucide-users', onSelect: () => void signOut({ switchPerson: true }) },
    { label: 'Sign out', icon: 'i-lucide-log-out', onSelect: () => void signOut() },
  ],
])
const more = computed(() => [...manage.value, ...menu.value])

// --- The links: the same on every width ---
const { isCompact } = useLayoutContext()
const route = useRoute()
// Only the queue knows how many wait for payment: no other page asks for it.
const queue = props.fromQueue ? useCounterQueueQuery(() => props.branchId).data : ref(null)
const toPay = computed(() => queue.value?.orders.filter(order => order.status === 'awaiting_payment').length ?? 0)
const newOrderReason = computed(() => newOrderBlocked({
  cafePaused: cafePaused.value,
  locked: isBranchLocked(props.branchId),
  openNow: openNow.value,
  opensText: opening.value ? openingText(opening.value) : undefined,
}))
/** The queue page's own notice says when a closed branch opens. */
const reasonId = computed(() => (props.fromQueue && !finishing.value ? 'closed-notice' : 'new-order-reason'))
const newOrderPath = computed(() => tenantPath(`/counter/${props.branchId}/new`))
const links = computed<CounterLink[]>(() => {
  if (!branch.value) return []
  const home = tenantPath(`/counter/${props.branchId}`)
  const finished = props.finishedCount
  const all: (CounterLink | false)[] = [
    { label: 'Queue', icon: 'i-lucide-receipt-text', to: home, badge: toPay.value || undefined },
    { label: 'Finished', icon: 'i-lucide-circle-check', to: `${home}/finished`, name: finished === undefined ? 'Finished today' : `Finished today (${finished})` },
    // Online orders being paused doesn't stop it. Off until the branch is known to be open.
    can(props.branchId, 'order:create') && { label: 'New order', icon: 'i-lucide-plus', to: newOrderPath.value, disabled: Boolean(newOrderReason.value) || openNow.value === null, reasonId: newOrderReason.value ? reasonId.value : undefined },
    !finishing.value && { label: 'Sold out', icon: 'i-lucide-ban', to: `${home}/sold-out` },
  ]
  return all.filter(link => link !== false)
})
const isCurrent = (link: CounterLink) => route.path === link.to
const moreOpen = ref(false)
const moreName = computed(() => `More, account: ${user.value?.name || user.value?.email}`)
</script>

<template>
  <header class="sticky top-0 z-20 border-b border-accented bg-default shadow-xs">
    <!-- Phones: the search on its own row (100px in all: the queue's tabs stick under it). From `sm` the links have the second row, until all fits on one. -->
    <div class="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 xl:flex-nowrap">
      <div class="flex min-w-0 flex-1 items-center gap-2 min-h-7 max-sm:flex-auto">
        <p class="flex min-w-0 items-center gap-2 font-semibold text-highlighted">
          <CafeLogo
            :url="logoUrl"
            class="size-5 shrink-0"
          />
          <span class="truncate max-sm:hidden">{{ name }}</span>
          <span class="text-muted max-sm:hidden">·</span>
          <span class="truncate">{{ branch?.name ?? 'Branch' }}</span>
        </p>
        <UBadge
          v-if="!finishing && openNow && pausedUntil"
          label="Paused"
          color="warning"
          variant="subtle"
          icon="i-lucide-pause"
          class="shrink-0"
        />
        <UBadge
          v-else-if="!finishing && openNow !== null"
          :label="openNow ? 'Open' : 'Closed'"
          :color="openNow ? 'success' : 'neutral'"
          variant="subtle"
          class="shrink-0"
        />
      </div>
      <UInput
        v-if="search !== undefined"
        ref="searchInput"
        v-model="search"
        icon="i-lucide-search"
        placeholder="Number or name"
        aria-label="Search orders by number or name"
        class="w-full sm:w-72 xl:order-last xl:w-52"
        :ui="{ trailing: 'pe-1' }"
      >
        <template #trailing>
          <UKbd
            v-if="!search"
            value="/"
          />
          <UButton
            v-else
            color="neutral"
            variant="link"
            size="sm"
            icon="i-lucide-x"
            aria-label="Clear search"
            @click="search = ''"
          />
        </template>
      </UInput>
      <div
        v-if="!isCompact"
        class="flex flex-wrap gap-2 sm:w-full xl:w-auto"
      >
        <nav
          v-if="links.length"
          aria-label="Counter"
          class="flex flex-wrap gap-2"
        >
          <!-- Soft, not solid: on the queue the page's solid primary is the card's Take payment (ui §9). -->
          <UButton
            v-for="link in links"
            :key="link.label"
            :to="link.disabled ? undefined : link.to"
            :label="link.label"
            :icon="link.icon"
            :color="isCurrent(link) ? 'primary' : 'neutral'"
            :variant="isCurrent(link) ? 'soft' : 'ghost'"
            :aria-current="isCurrent(link) ? 'page' : undefined"
            :aria-label="link.name"
            :aria-describedby="link.reasonId"
            :disabled="link.disabled"
          >
            <template
              v-if="link.badge"
              #trailing
            >
              <UBadge
                :label="String(link.badge)"
                color="warning"
                variant="subtle"
                size="sm"
                class="tabular-nums"
              />
              <span class="sr-only">to pay</span>
            </template>
          </UButton>
        </nav>
        <UDropdownMenu
          :items="more"
          :content="{ align: 'end' }"
        >
          <UButton
            label="More"
            icon="i-lucide-ellipsis"
            color="neutral"
            variant="ghost"
            :aria-label="moreName"
          />
        </UDropdownMenu>
      </div>
    </div>
  </header>
  <p
    v-if="newOrderReason && reasonId === 'new-order-reason'"
    id="new-order-reason"
    class="sr-only"
  >
    {{ newOrderReason }}
  </p>
  <CafePausedBar
    v-if="finishing"
    :icon="cafePaused ? undefined : 'i-lucide-lock'"
  >
    {{ barText }}
    <template
      v-if="!fromQueue && branch"
      #actions
    >
      <UButton
        label="Open the queue"
        size="xs"
        color="neutral"
        variant="solid"
        :to="tenantPath(`/counter/${branch.id}`)"
      />
    </template>
  </CafePausedBar>
  <!-- New order has its own bar at the bottom, and its own way back. -->
  <template v-if="isCompact && route.path !== newOrderPath">
    <CounterNav
      :links="links"
      :more-name="moreName"
      :more-open="moreOpen"
      :open="!barHidden"
      @more="moreOpen = true"
    />
    <CounterMoreSheet
      v-model:open="moreOpen"
      :items="more"
    />
  </template>
</template>
