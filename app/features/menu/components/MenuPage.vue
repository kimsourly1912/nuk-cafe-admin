<script setup lang="ts">
/**
 * The customer menu, the site's home page (D93; the owner's mockups, styled by Nuxt UI, D74).
 * Ordering first: no banner or blog, the menu starts under the header.
 *
 * - **Header** (sticky): the cafe; under its name the order type (Pickup, or the table a QR code
 *   named) and the branch, one button that opens both; search. Under it, the category bar.
 * - **Sections**: a main category per section, its sub-categories as sub-sections. The tabs and the
 *   tree follow the section being read (`useScrollSpy`) and scroll to the one chosen.
 * - **Search** replaces the sections with the matches, grouped by where they are, in the same cards.
 * - **Items**: one card at every width (`MenuItemCard`, D343). The name opens the choices
 *   (`MenuItemDetail`). Your order, Orders or Account and back keeps the place (`useMenuPlace`).
 * - **An order in progress**: a bar above the sections to its page (step 6.5b, D114); without one,
 *   the last finished order with Order again (`LastOrder`, D343).
 * - **The order**: a panel beside the menu from `lg`; below it a bottom bar once something is in
 *   it, whose one button opens Your order (`/checkout`, D343). "Clear order" asks first (D124).
 * - **Closed**: one warning banner with when it opens; browsing works, adding doesn't.
 * - **An item's address** (`?item=<id>`, D145): opens that item's detail once the menu is shown.
 *
 * Server-rendered (D95): what differs by width is CSS, never `useLayoutContext`, so the server's page
 * and the browser's first render agree. The menu is the server's default branch (D315) until the browser's
 * stored table or branch choice (read after mounting) asks for another.
 */
import { useElementSize, useMounted } from '@vueuse/core'
import { AccountButton, useCustomerAccount, VerifyEmailBanner } from '~/features/account'
import { ActiveOrdersBar, LastOrder } from '~/features/orders'
import type { PublicMenuItem } from '#shared/contracts/public-menu'
import { lastOrdersPassed, useOrderingStatus, usePublicMenu, useCart, useShopBranch, useTableContext } from '../composables/useShopMenu'
import { useScrollSpy } from '../composables/useScrollSpy'
import { FROM_EXPLORE_QUERY } from '../composables/useMenuHandoff'
import { useOrderSource } from '../composables/useOrderSource'
import { quantityOfItem, resolveCart, simpleLine } from '../utils/cart'
import { hasChoices, menuItems, menuSections, searchMenu } from '../utils/menu'
import { openingText, pausedText } from '../utils/opening'
import MenuCategoryBar from './MenuCategoryBar.vue'
import MenuItemDetail from './MenuItemDetail.vue'
import MenuItemList from './MenuItemList.vue'
import MenuOffers from './MenuOffers.vue'

// The item and offer dialogs stay with the page: a customer's first tap opens one, and loading them
// then made it slower (D313, measured). The panel is only from `lg`: a phone doesn't run it.
const OrderPanel = defineLazyHydrationComponent('mediaQuery', () => import('./OrderPanel.vue'))

const tenantPath = useTenantPath()

// The bar for an order in progress: only for a signed-in customer (read in the browser, D97).
const { account, guest } = useCustomerAccount()

// --- Branch, table and menu ---
const shop = useShopBranch()
const { branches, requestedBranchId, choose } = shop
const { table: storedTable, clearTable } = useTableContext()
const menuQuery = usePublicMenu(requestedBranchId)
const menu = computed(() => menuQuery.data.value ?? null)
const branch = computed(() => menu.value?.branch)
useOrderingStatus(shop, () => branch.value, () => {
  if (!menuQuery.pending.value) return menuQuery.refresh()
})
/** The branch whose menu is shown (the order belongs to it). */
const branchId = computed(() => branch.value?.id)
// The menu's answer came with a new default the branch list doesn't know yet: read it, so an order
// at the earlier branch is found again (D315).
watch(branchId, (id) => {
  if (id && !requestedBranchId.value && shop.defaultBranchId.value && id !== shop.defaultBranchId.value) void shop.refresh()
})
/**
 * The table this tab scanned, when it's at the branch shown: one scanned at another branch or
 * another cafe (one tab, one table; D141) isn't this menu's, as checkout also decides.
 */
const table = computed(() => (storedTable.value && storedTable.value.branchId === branchId.value ? storedTable.value : null))
// Paused by the counter (D199): open, but taking no online orders, like closed until it ends.
const paused = computed(() => Boolean(branch.value && pausedText(branch.value)))
const afterCutoff = computed(() => Boolean(branch.value && lastOrdersPassed(branch.value)))
// Locked by the cafe's plan (D328): the menu is for looking, whatever the hours. Never says why.
const ordersOff = computed(() => Boolean(branch.value?.onlineOrdersOff))
const closed = computed(() => !branch.value?.openNow || ordersOff.value || paused.value || afterCutoff.value)
/** The short word beside the branch while it takes no order. */
const closedLabel = computed(() => ordersOff.value ? 'No online orders' : paused.value ? 'Paused' : afterCutoff.value ? 'Orders closed' : 'Closed')
useMenuPlace()
const closedNote = computed(() => {
  if (!branch.value) return undefined
  if (ordersOff.value) return 'You can still look at the menu. Choose another branch to order online.'
  if (paused.value) return pausedText(branch.value)
  if (afterCutoff.value) return 'The cafe is still open, but online ordering has ended.'
  return openingText(branch.value)
})
const ordering = computed(() => !closed.value)
const loading = computed(() => menuQuery.loading.value)
/** No active branch at all: the server has no menu to show yet. */
const noBranch = computed(() => menuQuery.error.value?.kind === 'not_found')
const loadError = computed(() => (noBranch.value ? undefined : menuQuery.error.value))
const retry = () => menuQuery.refresh()

// The cafe's own name (D143), read on the server with the menu.
const { name: cafeName, logoUrl } = useCafe()
useSharePreview(() => ({
  title: `${cafeName.value} menu`,
  description: `Browse the ${cafeName.value} menu and order for pickup or at your table.`,
  address: tenantPath('/'),
  picture: logoUrl.value,
}))

/** "Table 12" (a label may already say "Table"), or "Pickup". */
const orderType = computed(() => {
  const label = table.value?.label
  if (!label) return 'Pickup'
  return /^table\b/i.test(label) ? label : `Table ${label}`
})

const sections = computed(() => menuSections(menu.value))
/** The items a phone's first screen shows; the photos below it wait for theirs (D314). A taller screen's are asked for by the page's script. */
const FIRST_SCREEN_ITEMS = 6
const firstItems = computed(() => new Set(menuItems(sections.value).slice(0, FIRST_SCREEN_ITEMS).map(item => item.id)))
if (import.meta.server) useHead({ script: [{ innerHTML: PHOTO_WAITER_SCRIPT, tagPosition: 'bodyClose' }] })
const allItems = computed(() => menuItems(sections.value))
/** Live promotions at this branch (M1, D163): the offers above the menu. */
const offers = computed(() => menu.value?.promotions ?? [])

// --- Search ---
const search = ref('')
/** Phones: the search field has the header to itself while it's open. */
const searching = ref(false)
/** Also with words in it: results never show without their field. */
const searchShown = computed(() => searching.value || Boolean(search.value))
const searchInput = useTemplateRef('searchInput')
async function openSearch() {
  searching.value = true
  await nextTick()
  searchInput.value?.focus()
}
const results = computed(() => searchMenu(sections.value, search.value))
function closeSearch() {
  search.value = ''
  searching.value = false
}
/** From "no results": leave the search and show the category chosen. */
async function browseSection(id: string) {
  closeSearch()
  await nextTick()
  scrollTo(`section-${id}`)
}

// --- Scroll spy: the sticky header's height is the offset ---
const header = useTemplateRef<HTMLElement>('header')
const { height: headerHeight } = useElementSize(header, undefined, { box: 'border-box' })
const offset = computed(() => headerHeight.value + 8)
// The order panel sticks below the header: a CSS variable set in the browser, not a rendered style,
// so the server's page (which can't measure) and the browser's agree.
watch(offset, value => document.documentElement.style.setProperty('--shop-header', `${value}px`))
const sectionIds = computed(() => (search.value ? [] : sections.value.flatMap(s => [s.id, ...s.subSections.map(sub => sub.id)])))
const { active, scrollTo } = useScrollSpy(() => sectionIds.value.map(id => `section-${id}`), offset)
const mainOf = computed(() => new Map(sections.value.flatMap(s => [[s.id, s.id], ...s.subSections.map(sub => [sub.id, s.id] as [string, string])])))
const activeId = computed(() => active.value?.replace(/^section-/, ''))
const activeMainId = computed(() => (activeId.value ? mainOf.value.get(activeId.value) : sections.value[0]?.id))
const activeSubId = computed(() => (activeId.value && activeId.value !== activeMainId.value ? activeId.value : undefined))

// --- The order ---
const cartStore = useCart(branchId)
const cart = computed(() => resolveCart(cartStore.lines.value, allItems.value))
const quantityOf = (item: PublicMenuItem) => hasChoices(item)
  ? quantityOfItem(cartStore.lines.value, item.id)
  : simpleLine(cartStore.lines.value, item.variations[0]?.id)?.quantity ?? 0
const confirm = useConfirm()

async function clearOrder() {
  const count = cart.value.count
  const ok = await confirm({
    title: 'Clear your order?',
    description: `All ${pluralize(count, ['item', 'items'])} will be removed from your order.`,
    confirmLabel: 'Remove all',
    danger: true,
  })
  if (!ok) return
  cartStore.clear()
}

/** An item with nothing to choose: its only version, no add-ons. */
function quickAdd(item: PublicMenuItem) {
  cartStore.add({ itemId: item.id, variationId: item.variations[0]!.id, modifierIds: [], quantity: 1, name: item.name })
}
function setSimpleQuantity(item: PublicMenuItem, quantity: number) {
  const line = simpleLine(cartStore.lines.value, item.variations[0]?.id)
  if (line) cartStore.setQuantity(line.key, quantity)
}

// --- Item detail ---
const detailId = ref<string>()
const detailItem = computed(() => allItems.value.find(item => item.id === detailId.value))
const detailOpen = ref(false)
watch(detailItem, (item) => {
  if (!item && detailOpen.value) detailOpen.value = false
})
function openItem(item: PublicMenuItem) {
  detailId.value = item.id
  detailOpen.value = true
}
function addFromDetail(line: { variationId: string, modifierIds: string[], quantity: number }) {
  if (!detailItem.value || closed.value || !detailItem.value.variations.some(v => v.id === line.variationId && !v.soldOut)) return
  cartStore.add({ ...line, itemId: detailItem.value.id, name: detailItem.value.name })
}

// --- An item's own address (`?item=<id>`, D145): the admin's View on menu, or a shared link ---
// Opened in the browser only, once the menu of the branch this browser shows has loaded (a stored
// branch choice is read after mounting and may load another branch's menu first).
const route = useRoute()
const router = useRouter()
const toast = useToast()
const linkedItemId = () => (typeof route.query.item === 'string' ? route.query.item : undefined)
// Opened from Explore's café (D275, step E4): Back to café returns to that branch's counter. The
// address names the branch, so a reload keeps the way back; Explore's flag decides it's offered.
// Read once mounted: the server renders one page for every link to this menu (D321).
const exploreEnabled = useRuntimeConfig().public.explore
const mounted = useMounted()
const fromExplore = computed(() => {
  if (!mounted.value) return undefined
  const value = route.query[FROM_EXPLORE_QUERY]
  return exploreEnabled && typeof value === 'string' && value ? value : undefined
})
/** True a tick after mounting: by then a stored branch choice has asked for its own menu. */
const settled = ref(false)
onMounted(() => nextTick(() => {
  settled.value = true
}))
let linkHandled = false
watch([settled, menu, () => menuQuery.pending.value], ([ready, current, pending]) => {
  if (linkHandled || !ready || !current || pending || !linkedItemId()) return
  linkHandled = true
  const item = allItems.value.find(candidate => candidate.id === linkedItemId())
  if (item) openItem(item)
  else toast.add({ title: 'This item isn\'t on the menu right now', description: 'It may be a draft, archived, or outside its available hours.', color: 'warning', icon: 'i-lucide-circle-alert' })
})
// --- A channel post's link (`?promo=<id>&src=telegram`, M2a, D164) ---
// The source is remembered for the order placed next (24 hours); the offer opens once the menu has
// loaded. Both leave the address, so a reload or a shared link doesn't count or open them again.
const offersPanel = ref<InstanceType<typeof MenuOffers>>()
const orderSource = useOrderSource()
let promoHandled = false
watch([settled, menu, () => menuQuery.pending.value], async ([ready, current, pending]) => {
  if (promoHandled || !ready || !current || pending) return
  const promo = typeof route.query.promo === 'string' ? route.query.promo : undefined
  const src = route.query.src
  if (!promo && src === undefined) return
  promoHandled = true
  orderSource.remember(src)
  void router.replace({ query: { ...route.query, promo: undefined, src: undefined } })
  if (!promo) return
  await nextTick()
  if (!offersPanel.value?.showById(promo)) toast.add({ title: 'This offer isn\'t on right now', description: 'It may not have started yet, or it has ended. Here is the menu.', color: 'warning', icon: 'i-lucide-circle-alert' })
})

// Closing the item leaves its address, so a reload shows the menu.
watch(detailOpen, (open) => {
  if (!open && linkedItemId()) void router.replace({ query: { ...route.query, item: undefined } })
})
</script>

<template>
  <div class="min-h-dvh bg-muted">
    <header
      ref="header"
      class="sticky top-0 z-30 border-b border-default bg-default"
    >
      <div class="mx-auto flex h-14 max-w-7xl items-center gap-2 px-4">
        <div
          class="flex min-w-0 flex-1 items-center gap-2"
          :class="searchShown && 'max-sm:hidden'"
        >
          <CafeLogo
            :url="logoUrl"
            class="size-6"
          />
          <div class="min-w-0">
            <!-- The page's h1 (ui.md: headings from the bar's h1 down); categories are h2. -->
            <h1>
              <NuxtLink
                :to="tenantPath('/')"
                class="block truncate font-semibold text-highlighted"
              >
                {{ cafeName }}
              </NuxtLink>
            </h1>
            <!-- The order type, the branch and whether it's open: one button, which opens all three -->
            <UPopover
              v-if="branch"
              :content="{ align: 'start' }"
            >
              <button
                type="button"
                class="relative flex max-w-full items-center gap-1.5 text-xs text-muted after:absolute after:-inset-x-2 after:-top-1 after:-bottom-2"
                :aria-label="`${orderType} · ${branch.name}${ordering ? '' : `, ${closedLabel.toLowerCase()}`}: change order type or branch`"
              >
                <span
                  class="size-1.5 shrink-0 rounded-full"
                  :class="ordering ? 'bg-success' : 'bg-warning'"
                />
                <span
                  class="truncate"
                  :title="branch.name"
                >{{ orderType }} · {{ branch.name }}</span>
                <span
                  v-if="!ordering"
                  class="shrink-0 font-medium text-warning"
                >{{ closedLabel }}</span>
                <UIcon
                  name="i-lucide-chevron-down"
                  class="size-3.5 shrink-0"
                />
              </button>
              <template #content>
                <div class="w-72 space-y-3 p-4">
                  <template v-if="table">
                    <p class="font-medium text-highlighted">
                      Dine-in · {{ orderType }}
                    </p>
                    <p class="text-sm text-muted">
                      You're ordering for this table{{ branch ? ` at ${branch.name}` : '' }}.
                    </p>
                    <UButton
                      label="Switch to pickup"
                      color="neutral"
                      variant="outline"
                      block
                      @click="clearTable"
                    />
                  </template>
                  <template v-else>
                    <p class="font-medium text-highlighted">
                      Pickup{{ branch ? ` at ${branch.name}` : '' }}
                    </p>
                    <p class="text-sm text-muted">
                      Collect your order at the counter. To order for a table, scan the QR code on it.
                    </p>
                    <UFormField
                      v-if="branches.length > 1"
                      label="Branch"
                      :ui="{ container: 'min-h-8' }"
                    >
                      <!-- Lazy: only a cafe with several branches needs it, and only here (D313) -->
                      <LazyUSelect
                        :model-value="branchId"
                        :items="branches.map(b => ({ label: b.onlineOrdersOff ? `${b.name} · no online orders` : b.name, value: b.id }))"
                        class="w-full"
                        @update:model-value="(value: unknown) => choose(String(value))"
                      />
                    </UFormField>
                  </template>
                  <p
                    v-if="branch"
                    class="flex items-center gap-2 border-t border-default pt-3 text-sm text-muted"
                  >
                    <span
                      class="size-2 rounded-full"
                      :class="ordering ? 'bg-success' : 'bg-warning'"
                    />
                    {{ ordering ? 'Open now' : ordersOff || paused || afterCutoff ? 'Not taking online orders' : 'Closed now' }}
                  </p>
                </div>
              </template>
            </UPopover>
          </div>
        </div>
        <UButton
          v-if="searchShown"
          icon="i-lucide-arrow-left"
          color="neutral"
          variant="ghost"
          aria-label="Close search"
          class="sm:hidden"
          @click="closeSearch"
        />
        <SearchInput
          ref="searchInput"
          v-model="search"
          :delay="150"
          placeholder="Search the menu"
          class="min-w-0 max-sm:flex-1 sm:w-56"
          :class="!searchShown && 'max-sm:hidden'"
        />
        <UButton
          v-if="!searchShown"
          icon="i-lucide-search"
          color="neutral"
          variant="ghost"
          aria-label="Search the menu"
          class="sm:hidden"
          @click="openSearch"
        />
        <!-- Below lg, Appearance is in the account menu (D124) -->
        <UColorModeButton class="max-lg:hidden" />
        <!-- A phone has Account in its bottom bar (D341) -->
        <div class="contents max-sm:hidden">
          <AccountButton />
        </div>
      </div>
      <div
        v-if="sections.length && !search"
        class="mx-auto max-w-7xl px-4"
      >
        <MenuCategoryBar
          :sections="sections"
          :active-main-id="activeMainId"
          :active-sub-id="activeSubId"
          @go="id => scrollTo(`section-${id}`)"
        />
      </div>
    </header>

    <main class="mx-auto max-w-7xl px-4 pt-4 pb-10 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-8">
      <div class="min-w-0 space-y-6">
        <UButton
          v-if="fromExplore"
          :to="{ path: tenantPath('/explore'), query: { at: fromExplore, spot: 'counter' } }"
          icon="i-lucide-arrow-left"
          label="Back to café"
          color="neutral"
          variant="outline"
        />
        <VerifyEmailBanner />
        <!-- Both read the same list, and only for someone who may have orders here (D114) -->
        <template v-if="account || guest">
          <ActiveOrdersBar />
          <LastOrder v-if="menu && !closed" />
        </template>
        <UAlert
          v-if="branch && closed"
          color="warning"
          variant="subtle"
          :icon="ordersOff ? 'i-lucide-store' : paused ? 'i-lucide-pause' : 'i-lucide-clock'"
          :title="ordersOff ? 'This branch isn\'t taking online orders' : paused || afterCutoff ? 'Not taking online orders right now' : 'Closed now'"
          :description="closedNote ?? 'Online ordering isn\'t available right now.'"
        />
        <ApiErrorAlert
          v-if="loadError"
          :error="loadError"
          title="Could not load the menu"
          @retry="retry"
        />

        <div
          v-if="loading"
          class="space-y-4"
          role="status"
          aria-busy="true"
          aria-label="Loading the menu"
        >
          <USkeleton class="h-7 w-40" />
          <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <USkeleton
              v-for="n in 6"
              :key="n"
              class="h-28"
            />
          </div>
        </div>

        <div
          v-else-if="noBranch"
          class="py-16 text-center text-muted"
        >
          The menu isn't available yet.
        </div>

        <template v-else-if="search">
          <p
            v-if="results.length"
            class="text-sm text-muted"
            role="status"
          >
            {{ pluralize(results.reduce((sum, group) => sum + group.items.length, 0), ['result', 'results']) }} for "{{ search }}"
          </p>
          <section
            v-for="group in results"
            :key="group.path"
            class="space-y-3"
          >
            <h2 class="text-sm font-semibold text-muted">
              {{ group.path }}
            </h2>
            <MenuItemList
              :items="group.items"
              :closed="closed"
              :quantity-of="quantityOf"
              :highlight="search"
              @open="openItem"
              @add="quickAdd"
              @set-quantity="setSimpleQuantity"
            />
          </section>
          <div
            v-if="!results.length"
            class="mx-auto flex max-w-sm flex-col items-center gap-4 py-16 text-center"
            role="status"
          >
            <span class="flex size-14 items-center justify-center rounded-full bg-elevated">
              <UIcon
                name="i-lucide-search-x"
                class="size-7 text-muted"
              />
            </span>
            <div class="space-y-1">
              <p class="text-lg font-semibold text-highlighted">
                No items match "{{ search }}"
              </p>
              <p class="text-sm text-muted">
                Check the spelling or try a shorter or different word.
              </p>
            </div>
            <UButton
              label="Clear search"
              icon="i-lucide-x"
              color="neutral"
              variant="outline"
              @click="closeSearch"
            />
            <div
              v-if="sections.length"
              class="w-full space-y-2 border-t border-default pt-4"
            >
              <p class="text-xs font-medium text-muted">
                Or browse a category
              </p>
              <div class="flex flex-wrap justify-center gap-2">
                <UButton
                  v-for="section in sections.slice(0, 6)"
                  :key="section.id"
                  :label="section.name"
                  color="neutral"
                  variant="subtle"
                  size="sm"
                  class="rounded-full"
                  @click="browseSection(section.id)"
                />
              </div>
            </div>
          </div>
        </template>

        <template v-else-if="menu">
          <MenuOffers
            v-if="offers.length"
            ref="offersPanel"
            :promotions="offers"
            :sections="sections"
            @open-item="openItem"
          />
          <div
            v-if="!sections.length"
            class="py-16 text-center text-muted"
          >
            Nothing is on the menu right now.
          </div>
          <section
            v-for="section in sections"
            :id="`section-${section.id}`"
            :key="section.id"
            :aria-labelledby="`heading-${section.id}`"
            tabindex="-1"
            class="space-y-3 outline-none"
          >
            <div>
              <h2
                :id="`heading-${section.id}`"
                class="text-lg font-semibold text-highlighted"
              >
                {{ section.name }}
              </h2>
              <p
                v-if="section.description"
                class="text-sm text-muted"
              >
                {{ section.description }}
              </p>
            </div>
            <MenuItemList
              v-if="section.items.length"
              :items="section.items"
              :first-items="firstItems"
              :closed="closed"
              :quantity-of="quantityOf"
              @open="openItem"
              @add="quickAdd"
              @set-quantity="setSimpleQuantity"
            />
            <div
              v-for="sub in section.subSections"
              :id="`section-${sub.id}`"
              :key="sub.id"
              tabindex="-1"
              class="space-y-3 pt-2 outline-none"
            >
              <h3 class="font-semibold text-highlighted">
                {{ sub.name }}
                <span class="font-normal text-muted">· {{ pluralize(sub.items.length, ['item', 'items']) }}</span>
              </h3>
              <p
                v-if="sub.description"
                class="-mt-2 text-sm text-muted"
              >
                {{ sub.description }}
              </p>
              <MenuItemList
                :items="sub.items"
                :first-items="firstItems"
                :closed="closed"
                :quantity-of="quantityOf"
                @open="openItem"
                @add="quickAdd"
                @set-quantity="setSimpleQuantity"
              />
            </div>
          </section>
        </template>
      </div>

      <aside
        class="hidden lg:block"
        aria-label="Your order"
      >
        <OrderPanel
          hydrate-on-media-query="(min-width: 1024px)"
          class="sticky top-[calc(var(--shop-header,7rem)+0.5rem)]"
          :cart="cart"
          :order-type="orderType"
          :closed="closed"
          :closed-note="closedNote"
          @set-quantity="cartStore.setQuantity"
          @set-note="cartStore.setNote"
          @clear="clearOrder"
        />
      </aside>
    </main>

    <!-- Below lg: one button to Your order, once something is in it -->
    <BottomActionBar
      label="Your order"
      :open="cart.lines.length > 0"
      expanded="hidden"
    >
      <UButton
        :to="tenantPath('/checkout')"
        block
        class="justify-between"
      >
        <!-- Re-keyed by the count, so it bumps when an item is added or removed (D263) -->
        <span
          :key="cart.count"
          class="motion-safe:animate-bump"
        >{{ pluralize(cart.count, ['item', 'items']) }}</span>
        <span>View order</span>
        <span class="tabular-nums">{{ formatMinor(cart.subtotalMinor) }}</span>
      </UButton>
    </BottomActionBar>

    <MenuItemDetail
      v-if="detailItem"
      v-model:open="detailOpen"
      :item="detailItem"
      :lines="cartStore.lines.value"
      :closed="closed"
      :orders-off="ordersOff"
      :closed-note="closedNote"
      @add="addFromDetail"
    />
  </div>
</template>
