<script setup lang="ts">
/**
 * The frame of the counter's serving pages (D102, D344): from 768px a rail at the side, the page in the
 * middle and, where the page has one, a panel on the right (`aside`), each scrolling by itself; below
 * that one page that scrolls, with a bar at the bottom. On top: the cafe (D143), the branch and whether
 * it's open or paused, then what the page puts there (`tools` beside it, `bar` under it; a phone's
 * `CounterSearch` button is beside it too).
 *
 * More holds what is used less, as a menu beside the rail or a sheet on phones: the cafe's pages (Sold
 * out D105, Pause or Resume D199, Reports and Dining tables D198), this device (sound, color, Install
 * app D203), and the person (another cafe D144 or branch, password, security, Switch person, sign out).
 * Each by the session's permissions at the branch (D240); the server checks again.
 *
 * While the platform has paused the cafe (D323), or the branch is over the cafe's plan (D328), a bar
 * under the top says so and only what finishes existing orders stays.
 */
import type { DropdownMenuItem } from '@nuxt/ui'
import type { PublicMenu } from '#shared/contracts/public-menu'
import { useAccountCafes } from '~/features/cafe'
import { openingText } from '~/features/menu'
import { useBranchOpening } from '../composables/useBranchOpening'
import { useBranchPause } from '../composables/useBranchPause'
import { useCounterMuted, useCounterQueueQuery } from '../composables/useCounterQueue'
import { counterChangePasswordPath, counterHomePath, useCounterSession } from '../composables/useCounterSession'
import { orderMenuKey } from '../composables/useOrderMenu'
import type { CounterLink, MoreGroup } from '../utils/links'
import { COUNTER_TOOLS_ID } from '../utils/links'
import { newOrderBlocked } from '../utils/new-order'
import CounterNav from './CounterNav.vue'
import CounterRail from './CounterRail.vue'

const props = defineProps<{
  branchId: string
  /** On the pages with the queue: its answer says whether the branch is open or paused, so this doesn't ask (D310). */
  fromQueue?: boolean
  /** How many finished today, on a page that knows. */
  finishedCount?: number
}>()

const { user, signOut, can, isBranchLocked } = useCounterSession()
const router = useRouter()
const slug = useTenantSlug()
const tenantPath = useTenantPath()
const { isTablet } = useLayoutContext()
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
const overlay = useOverlay()
const withPause = useDialogFile(() => import('./CounterPauseModal.vue'), 'Could not open Pause online orders')
const askPause = () => void withPause((CounterPauseModal) => {
  overlay.create(CounterPauseModal, { destroyOnClose: true }).open({ pause: pauseOrders.execute, hasClosingTime: hasClosingTime.value })
})

// --- More ---
const home = computed(() => tenantPath(`/counter/${props.branchId}`))
/** The page's own `branchPermission`, the one the route middleware checks (D240). */
function opens(to: string) {
  const permission = router.resolve(to).meta.branchPermission
  return !permission || can(props.branchId, permission)
}
// Only what a page has loaded already: More asks for nothing.
const { data: menu } = useNuxtData<PublicMenu>(orderMenuKey(props.branchId))
const soldOutCount = computed(() => {
  const countIn = (categories: PublicMenu['categories']): number => categories.reduce((sum, { items, categories: inside }) =>
    sum + items.flatMap(item => item.variations).filter(variation => variation.soldOut).length + countIn(inside), 0)
  return countIn(menu.value?.categories ?? [])
})
const cafeItems = computed<DropdownMenuItem[]>(() => {
  if (!branch.value || finishing.value) return []
  const pages = [
    { label: soldOutCount.value ? `Sold out (${soldOutCount.value})` : 'Sold out', icon: 'i-lucide-ban', to: `${home.value}/sold-out` },
    { label: 'Reports', icon: 'i-lucide-chart-column', to: `${home.value}/reports/summary` },
    { label: 'Dining tables', icon: 'i-lucide-armchair', to: `${home.value}/tables` },
  ].filter(item => opens(item.to))
  if (!can(props.branchId, 'branch:pause')) return pages
  return [...pages, pausedUntil.value
    ? { label: 'Resume online orders', icon: 'i-lucide-play', onSelect: () => void resume.execute(props.branchId) }
    : { label: 'Pause online orders', icon: 'i-lucide-pause', disabled: openNow.value === false, onSelect: askPause }]
})
const muted = useCounterMuted()
const colorMode = useColorMode()
const { name, logoUrl } = useCafe()
const installApp = useInstallApp()
const deviceItems = computed<DropdownMenuItem[]>(() => {
  const dark = colorMode.value === 'dark'
  return [
    { label: muted.value ? 'Turn on the new-order sound' : 'Mute the new-order sound', icon: muted.value ? 'i-lucide-bell' : 'i-lucide-bell-off', onSelect: () => { muted.value = !muted.value } },
    { label: dark ? 'Light mode' : 'Dark mode', icon: dark ? 'i-lucide-sun' : 'i-lucide-moon', onSelect: () => { colorMode.preference = dark ? 'light' : 'dark' } },
    // Not inside the installed app itself (D203).
    ...(installApp.installed.value ? [] : [{ label: 'Install app', icon: 'i-lucide-monitor-smartphone', onSelect: () => void installApp.install(name.value ? `${name.value} Counter` : 'Counter') }]),
  ]
})
// Someone who works at more than one cafe (T2c, D144) can open another one's counter from Your cafes.
const { data: cafes } = useAccountCafes()
const elsewhere = computed(() => otherCafes(cafes.value, slug.value, 'counter').length > 0)
const personName = computed(() => user.value?.name || user.value?.email || 'Account')
const personItems = computed<DropdownMenuItem[]>(() => [
  ...(elsewhere.value ? [{ label: 'Another cafe', icon: 'i-lucide-arrow-left-right', to: CAFES_PATH }] : []),
  ...((user.value?.branches.length ?? 0) > 1 ? [{ label: 'Another branch', icon: 'i-lucide-store', to: counterHomePath(slug.value) }] : []),
  { label: 'Change password', icon: 'i-lucide-key-round', to: counterChangePasswordPath(slug.value) },
  { label: 'Account security', icon: 'i-lucide-shield-check', to: tenantPath('/counter/account-security') },
  // A shared tablet (account security step 5, Q4): the next person signs in and lands back here.
  { label: 'Switch person', icon: 'i-lucide-users', onSelect: () => void signOut({ switchPerson: true }) },
  { label: 'Sign out', icon: 'i-lucide-log-out', onSelect: () => void signOut() },
])
const more = computed<MoreGroup[]>(() => [
  { label: 'Cafe', items: cafeItems.value },
  { label: 'This device', items: deviceItems.value },
  { label: personName.value, items: personItems.value },
].filter(group => group.items.length > 0))
const moreName = computed(() => `More, account: ${personName.value}`)

const moreOpen = ref(false)
const moreSheet = shallowRef<typeof import('./CounterMoreSheet.vue')['default']>()
const withMore = useDialogFile(() => import('./CounterMoreSheet.vue'), 'Could not open More')
const openMore = () => void withMore((sheet) => {
  moreSheet.value = sheet
  moreOpen.value = true
})

// --- The links ---
// Only the pages with the queue know how many wait for payment: no other page asks for it.
const queue = props.fromQueue ? useCounterQueueQuery(() => props.branchId).data : ref(null)
const toPay = computed(() => queue.value?.orders.filter(order => order.status === 'awaiting_payment').length || undefined)
const newOrderReason = computed(() => newOrderBlocked({
  cafePaused: cafePaused.value,
  locked: isBranchLocked(props.branchId),
  openNow: openNow.value,
  opensText: opening.value ? openingText(opening.value) : undefined,
}))
/** The queue page's own notice says when a closed branch opens. */
const reasonId = computed(() => (props.fromQueue && !finishing.value ? 'closed-notice' : 'new-order-reason'))
const links = computed<CounterLink[]>(() => {
  if (!branch.value) return []
  const finished: CounterLink = { label: 'Finished', icon: 'i-lucide-circle-check', to: `${home.value}/finished`, name: props.finishedCount === undefined ? 'Finished today' : `Finished today (${props.finishedCount})` }
  if (isTablet.value) {
    const all: (CounterLink | false)[] = [
      { label: 'Counter', icon: 'i-lucide-store', to: home.value, badge: toPay.value },
      // While nothing new can be sold, Counter shows the same rows.
      !finishing.value && { label: 'Orders', icon: 'i-lucide-receipt-text', to: `${home.value}/orders` },
      finished,
    ]
    return all.filter(link => link !== false)
  }
  const all: (CounterLink | false)[] = [
    { label: 'Orders', icon: 'i-lucide-receipt-text', to: home.value, badge: toPay.value },
    finished,
    // Online orders being paused doesn't stop it. Off until the branch is known to be open.
    can(props.branchId, 'order:create') && { label: 'New order', icon: 'i-lucide-plus', to: `${home.value}/new`, disabled: Boolean(newOrderReason.value) || openNow.value === null, reasonId: newOrderReason.value ? reasonId.value : undefined },
  ]
  return all.filter(link => link !== false)
})
</script>

<template>
  <div class="flex min-h-dvh bg-default md:h-dvh md:min-h-0">
    <CounterRail
      v-if="isTablet"
      :links="links"
      :more="more"
      :more-name="moreName"
    />
    <div class="flex min-w-0 flex-1 flex-col md:min-h-0">
      <div class="sticky top-0 z-20 shrink-0 border-b border-default bg-default md:static">
        <header class="flex min-h-12 items-center gap-2 px-4 py-2">
          <p class="flex min-w-0 items-center gap-2 font-semibold text-highlighted">
            <CafeLogo
              :url="logoUrl"
              class="size-5 shrink-0 md:hidden"
            />
            <span class="truncate max-md:hidden">{{ name }}</span>
            <span class="text-muted max-md:hidden">·</span>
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
          <div
            :id="COUNTER_TOOLS_ID"
            class="ms-auto flex shrink-0 items-center gap-2"
          >
            <slot name="tools" />
          </div>
        </header>
        <slot
          v-if="branch"
          name="bar"
        />
      </div>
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
            :to="home"
          />
        </template>
      </CafePausedBar>
      <p
        v-if="newOrderReason && reasonId === 'new-order-reason'"
        id="new-order-reason"
        class="sr-only"
      >
        {{ newOrderReason }}
      </p>

      <div
        v-if="!branch"
        class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
      >
        <p class="font-medium text-highlighted">
          You don't work at this branch
        </p>
        <UButton
          label="Choose a branch"
          :to="tenantPath('/counter')"
        />
      </div>
      <div
        v-else
        class="flex flex-1 flex-col md:min-h-0 md:overflow-y-auto"
      >
        <slot />
      </div>
    </div>
    <slot
      v-if="isTablet && branch"
      name="aside"
    />

    <template v-if="!isTablet">
      <CounterNav
        :links="links"
        :more-name="moreName"
        :more-open="moreOpen"
        @more="openMore"
      />
      <component
        :is="moreSheet"
        v-if="moreSheet"
        v-model:open="moreOpen"
        :groups="more"
      />
    </template>
  </div>
</template>
