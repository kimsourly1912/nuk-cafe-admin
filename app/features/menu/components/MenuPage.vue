<script setup lang="ts">
/**
 * The customer menu, the site's home page (D93; the owner's mockups, styled by Nuxt UI, D74).
 * Ordering first: no banner or blog, the menu starts under the header.
 *
 * - **Header** (D345): the cafe with its branch, Orders and the account scroll away with the page; only
 *   the category bar stays, with the search button at its end.
 * - **Sections**: each group of items under one short name, a main category's or a sub-category's. The
 *   tabs are the main categories: they follow the section being read (`useScrollSpy`).
 * - **Search** takes the bar, and the matches replace the sections, grouped by where they are.
 * - **Items**: one card at every width (`MenuItemCard`, D343). The name opens the choices
 *   (`MenuItemDetail`). Your order, Orders or Account and back keeps the place (`useMenuPlace`).
 * - **An order in progress**: a bar above the sections to its page (step 6.5b, D114); without one,
 *   the last finished order with Order again (`LastOrder`, D343).
 * - **The order**: a card beside the menu from `lg` (`OrderPanel`); below it a floating button once
 *   something is in it (`OrderBar`). Both open Your order (`/checkout`). "Clear" asks first (D124).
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
import type { CartLine } from '../utils/cart'
import { quantityOfItem, resolveCart, simpleLine } from '../utils/cart'
import { hasChoices, menuItems, menuSections, searchMenu } from '../utils/menu'
import { openingText, pausedText } from '../utils/opening'
import MenuCategoryBar from './MenuCategoryBar.vue'
import MenuItemDetail from './MenuItemDetail.vue'
import MenuItemList from './MenuItemList.vue'
import MenuOffers from './MenuOffers.vue'
import OrderBar from './OrderBar.vue'

// The item and offer dialogs stay with the page: a customer's first tap opens one, and loading them
// then made it slower (D313, measured). The panel is only from `lg`: a phone doesn't run it.
const OrderPanel = defineLazyHydrationComponent('mediaQuery', () => import('./OrderPanel.vue'))

const tenantPath = useTenantPath()

// The bar for an order in progress: only for a signed-in customer (read in the browser, D97).
const { account, guest } = useCustomerAccount()

// --- Branch, table and menu ---
const shop = useShopBranch()
const { branches, requestedBranchId, choose } = shop
const { table: storedTable } = useTableContext()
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
/** Beside the branch's name. */
const openWord = computed(() => (ordering.value ? 'Open' : closedLabel.value))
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
/** Nothing to show yet, and no connection to read it with. */
const offline = computed(() => !menu.value && loadError.value?.kind === 'network')
const retry = () => menuQuery.refresh()

// The cafe's own name (D143), read on the server with the menu.
const { name: cafeName, logoUrl } = useCafe()
useSharePreview(() => ({
  title: `${cafeName.value} menu`,
  description: `Browse the ${cafeName.value} menu and order for pickup or at your table.`,
  address: tenantPath('/'),
  picture: logoUrl.value,
}))

/** A table's menu is its branch's (D345): another branch can't be chosen from here. */
const canChooseBranch = computed(() => !table.value && branches.value.length > 1)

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
/** The search field has the category bar's place while it's open. */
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
usePageShortcuts({ '/': () => void openSearch() })
// The first match starts under the bar, wherever in the menu the search began.
watch(() => Boolean(search.value), (started) => {
  const row = cafeRow.value?.getBoundingClientRect()
  if (started && row && row.bottom < 0) window.scrollBy({ top: row.bottom, behavior: 'instant' })
}, { flush: 'post' })

// --- Scroll spy: the sticky bar's height is the offset ---
const cafeRow = useTemplateRef<HTMLElement>('cafeRow')
const bar = useTemplateRef<HTMLElement>('bar')
const { height: barHeight } = useElementSize(bar, undefined, { box: 'border-box' })
const offset = computed(() => barHeight.value + 8)
// The order's card sticks below the bar: a CSS variable set in the browser, not a rendered style,
// so the server's page (which can't measure) and the browser's agree.
watch(offset, value => document.documentElement.style.setProperty('--shop-header', `${value}px`))
const sectionIds = computed(() => (search.value ? [] : sections.value.flatMap(s => [s.id, ...s.subSections.map(sub => sub.id)])))
const { active, scrollTo } = useScrollSpy(() => sectionIds.value.map(id => `section-${id}`), offset)
const mainOf = computed(() => new Map(sections.value.flatMap(s => [[s.id, s.id], ...s.subSections.map(sub => [sub.id, s.id] as [string, string])])))
const activeId = computed(() => active.value?.replace(/^section-/, ''))
const activeMainId = computed(() => (activeId.value ? mainOf.value.get(activeId.value) : sections.value[0]?.id))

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
/** The line of the order whose choices are open (the card beside the menu, D345), in place of adding one. */
const editing = shallowRef<CartLine>()
watch(detailItem, (item) => {
  if (!item && detailOpen.value) detailOpen.value = false
})
function openItem(item: PublicMenuItem) {
  editing.value = undefined
  detailId.value = item.id
  detailOpen.value = true
}
function editLine(key: string) {
  const line = cartStore.lines.value.find(candidate => candidate.key === key)
  if (!line) return
  editing.value = line
  detailId.value = line.itemId
  detailOpen.value = true
}
function saveLine(change: { variationId: string, modifierIds: string[], quantity: number }) {
  if (editing.value && detailItem.value) cartStore.edit(editing.value.key, { ...change, name: detailItem.value.name })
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
    <!-- `contents`: the row scrolls away with the page and only the bar under it stays. -->
    <header class="contents">
      <div
        ref="cafeRow"
        class="bg-default"
      >
        <div class="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4">
          <CafeLogo
            :url="logoUrl"
            class="size-8.5"
          />
          <div class="min-w-0 flex-1">
            <!-- The page's h1 (ui.md: headings from the bar's h1 down); the groups are h2. -->
            <h1>
              <NuxtLink
                :to="tenantPath('/')"
                class="block truncate leading-tight font-semibold text-highlighted"
              >
                {{ cafeName }}
              </NuxtLink>
            </h1>
            <!-- The branch and whether it's open; a button where there is another branch to choose -->
            <UPopover
              v-if="branch && canChooseBranch"
              :content="{ align: 'start' }"
            >
              <button
                type="button"
                class="relative flex max-w-full items-center gap-1 text-sm text-muted after:absolute after:-inset-x-2 after:-top-1 after:-bottom-2"
                :aria-label="`${branch.name}, ${openWord.toLowerCase()}: change branch`"
              >
                <span
                  class="truncate"
                  :title="branch.name"
                >{{ branch.name }}</span>
                <span
                  class="shrink-0"
                  :class="!ordering && 'font-medium text-warning'"
                >· {{ openWord }}</span>
                <UIcon
                  name="i-lucide-chevron-down"
                  class="size-3.5 shrink-0"
                />
              </button>
              <template #content>
                <div class="w-72 p-4">
                  <UFormField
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
                </div>
              </template>
            </UPopover>
            <p
              v-else-if="branch"
              class="flex max-w-full items-center gap-1 text-sm text-muted"
            >
              <span
                class="truncate"
                :title="branch.name"
              >{{ branch.name }}</span>
              <span
                class="shrink-0"
                :class="!ordering && 'font-medium text-warning'"
              >· {{ openWord }}</span>
            </p>
          </div>
          <!-- Below lg, Appearance is in the account menu (D124) -->
          <UColorModeButton class="max-lg:hidden" />
          <!-- A phone has both in its bottom bar (D341) -->
          <div class="flex shrink-0 items-center gap-2 max-sm:hidden">
            <UButton
              :to="tenantPath('/orders')"
              label="Orders"
              color="neutral"
              variant="ghost"
            />
            <AccountButton />
          </div>
        </div>
      </div>
      <div
        v-if="sections.length"
        ref="bar"
        class="sticky top-0 z-30 border-b border-default bg-default"
      >
        <div class="mx-auto flex h-12 max-w-7xl items-center gap-1 px-2">
          <template v-if="searchShown">
            <UButton
              icon="i-lucide-arrow-left"
              color="neutral"
              variant="ghost"
              aria-label="Close search"
              @click="closeSearch"
            />
            <SearchInput
              ref="searchInput"
              v-model="search"
              :delay="150"
              placeholder="Search the menu"
              class="min-w-0 flex-1 sm:max-w-md"
            />
          </template>
          <template v-else>
            <MenuCategoryBar
              :sections="sections"
              :active-main-id="activeMainId"
              @go="id => scrollTo(`section-${id}`)"
            />
            <UButton
              icon="i-lucide-search"
              color="neutral"
              variant="ghost"
              aria-label="Search the menu"
              class="shrink-0"
              @click="openSearch"
            />
          </template>
        </div>
      </div>
    </header>

    <main class="mx-auto max-w-7xl px-4 pt-4 pb-10 lg:grid lg:grid-cols-[minmax(0,1fr)_21.25rem] lg:gap-6">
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
        <EmptyScreen
          v-if="offline"
          picture="off"
          title="No internet"
          text="Check your connection, then try again."
        >
          <UButton
            label="Try again"
            size="lg"
            :loading="menuQuery.pending.value"
            @click="retry"
          />
        </EmptyScreen>
        <ApiErrorAlert
          v-else-if="loadError"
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
          <div class="grid gap-3 sm:grid-cols-2">
            <USkeleton
              v-for="n in 6"
              :key="n"
              class="h-28"
            />
          </div>
        </div>

        <EmptyScreen
          v-else-if="noBranch || (menu && !sections.length)"
          picture="board"
          title="The menu is coming soon"
          text="Please check again later."
        />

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
          <EmptyScreen
            v-if="!results.length"
            picture="find"
            :title="`We found no “${search}”`"
            text="Try a shorter word."
          >
            <UButton
              label="Clear search"
              size="lg"
              @click="closeSearch"
            />
          </EmptyScreen>
        </template>

        <template v-else-if="menu">
          <MenuOffers
            v-if="offers.length"
            ref="offersPanel"
            :promotions="offers"
            :sections="sections"
            @open-item="openItem"
          />
          <section
            v-for="section in sections"
            :id="`section-${section.id}`"
            :key="section.id"
            :aria-labelledby="`heading-${section.id}`"
            tabindex="-1"
            class="space-y-3 outline-none"
          >
            <!-- With sub-categories the main one's name is its tab: only read out here (D345) -->
            <h2
              :id="`heading-${section.id}`"
              class="text-lg font-semibold text-highlighted"
              :class="{ 'sr-only': section.subSections.length && !section.items.length }"
            >
              {{ section.name }}
            </h2>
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
              class="space-y-3 outline-none not-last:mb-6"
            >
              <h3 class="text-lg font-semibold text-highlighted">
                {{ sub.name }}
              </h3>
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
          class="sticky top-[calc(var(--shop-header,3.5rem)+0.25rem)]"
          :cart="cart"
          :removed-name="cartStore.removed.value?.line.name"
          :closed="closed"
          :closed-note="closedNote"
          @set-quantity="cartStore.setQuantity"
          @edit="editLine"
          @undo="cartStore.undoRemove"
          @clear="clearOrder"
        />
      </aside>
    </main>

    <OrderBar :cart="cart" />

    <MenuItemDetail
      v-if="detailItem"
      v-model:open="detailOpen"
      :item="detailItem"
      :lines="cartStore.lines.value"
      :closed="closed"
      :orders-off="ordersOff"
      :closed-note="closedNote"
      :editing="editing"
      @add="addFromDetail"
      @save="saveLine"
    />
  </div>
</template>
