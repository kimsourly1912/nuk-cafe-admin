<script setup lang="ts">
/**
 * QR codes ready to print (D339), for the admin and for a manager's counter: a card for each active
 * table of the branch, or one for the cafe's menu. What's on screen is the paper; Print is the
 * browser's own dialog, as for the reports (D111).
 *
 * - The tables are read again each time the page opens, and nothing is offered for print until that
 *   read succeeded: a code replaced meanwhile would be printed dead. One read holds every code.
 * - The menu's code is the cafe's address on the public site, never this tab's. An address the cafe
 *   had before leads to its current one (D142), so the printed code survives a change.
 */
import { useTablesToPrint } from '../composables/useBranches'
import type { TablesSurface } from '../composables/useBranches'
import type { CardsPerPage } from '../utils/print-sheets'
import { CARDS_PER_PAGE, DEFAULT_CARDS_PER_PAGE, printSheets } from '../utils/print-sheets'
import { downloadQrPng, downloadQrSvg } from '../utils/qr'
import PrintSheet from './PrintSheet.vue'
import type { PrintCard } from './PrintSheet.vue'

const props = withDefaults(defineProps<{ branchId: string, surface?: TablesSurface }>(), { surface: 'admin' })

const MENU_CAPTION = 'Scan to see our menu'
const TABS = [
  { label: 'Table QR codes', value: 'tables' as const, icon: 'i-lucide-armchair' },
  { label: 'Menu QR', value: 'menu' as const, icon: 'i-lucide-book-open' },
]
const PER_PAGE_ITEMS = CARDS_PER_PAGE.map(value => ({ value, label: value === 1 ? '1 card to a page' : `${value} cards to a page` }))

const tenantPath = useTenantPath()
const siteAddress = useSiteAddress()
const show = useUrlTab<'tables' | 'menu'>(['tables', 'menu'], 'show')
const perPage = ref<CardsPerPage>(DEFAULT_CARDS_PER_PAGE)

const cafe = useCafe()
const tablesQuery = useTablesToPrint(props.branchId, props.surface)
const tables = computed(() => (tablesQuery.data.value ?? []).flatMap(table => (table.status === 'active' && table.qrUrl ? [{ ...table, qrUrl: table.qrUrl }] : [])))

/** Table ids left out. What's new in the list is printed unless someone says otherwise. */
const unticked = ref(new Set<string>())
const chosen = computed(() => tables.value.filter(table => !unticked.value.has(table.id)))
function tick(id: string, on: boolean) {
  if (on) unticked.value.delete(id)
  else unticked.value.add(id)
}
const tickAll = () => unticked.value.clear()
const tickNone = () => (unticked.value = new Set(tables.value.map(table => table.id)))

const profile = computed(() => cafe.data.value ?? null)
const menuUrl = computed(() => (profile.value ? siteAddress(tenantUrl(profile.value.slug, '/')) : undefined))

const error = computed(() => (!profile.value && cafe.error.value) || (show.value === 'tables' ? tablesQuery.error.value : undefined))
const loading = computed(() => !error.value && (!profile.value || (show.value === 'tables' && tablesQuery.pending.value)))
function retry() {
  if (!profile.value) void cafe.refresh()
  if (tablesQuery.error.value) void tablesQuery.refresh()
}

const sheets = computed<PrintCard[][]>(() => {
  if (error.value || loading.value || !profile.value) return []
  const { name } = profile.value
  if (show.value === 'menu') {
    return menuUrl.value ? [[{ key: 'menu', title: name, url: menuUrl.value, codeLabel: `QR code for the menu of ${name}`, caption: MENU_CAPTION }]] : []
  }
  return printSheets(chosen.value.map(table => ({
    key: table.id,
    title: table.label,
    cafeName: name,
    area: table.area,
    url: table.qrUrl,
    codeLabel: `QR code for ${table.label}`,
    caption: 'Scan to order',
  })), perPage.value)
})

const paper = useTemplateRef('paper')
async function print() {
  await document.fonts.ready
  // The logo is the only picture; one that can't load is left out of the paper, not waited for.
  await Promise.allSettled([...paper.value?.querySelectorAll('img') ?? []].map(image => image.decode()))
  window.print()
}

const menuLabel = () => ({ value: menuUrl.value!, above: profile.value!.name, below: MENU_CAPTION })
const backPath = computed(() => props.surface === 'counter' ? `/counter/${props.branchId}/tables` : `/admin/branches/${props.branchId}?tab=tables`)
</script>

<template>
  <UDashboardPanel
    id="print-qr"
    class="page-narrow"
    :ui="{ root: 'print:min-h-0', body: 'print:block print:overflow-visible print:p-0' }"
  >
    <template #header>
      <UDashboardNavbar
        title="Print QR codes"
        :toggle="surface === 'admin'"
        class="print:hidden"
      >
        <template #leading>
          <UButton
            :to="tenantPath(backPath)"
            icon="i-lucide-arrow-left"
            color="neutral"
            variant="ghost"
            aria-label="Back to dining tables"
          />
        </template>
        <template #right>
          <!-- The counter has no sidebar to hold it (the admin's is there). -->
          <UColorModeButton v-if="surface === 'counter'" />
          <UButton
            v-if="sheets.length"
            label="Print"
            icon="i-lucide-printer"
            @click="print()"
          />
        </template>
      </UDashboardNavbar>
      <UDashboardToolbar class="print:hidden">
        <ToolbarTabs
          v-model="show"
          :items="TABS"
          aria-label="What to print"
        />
      </UDashboardToolbar>
    </template>

    <template #body>
      <ApiErrorAlert
        v-if="error"
        :error="error"
        :title="show === 'tables' ? 'Could not read the latest QR codes, so nothing can be printed' : 'Could not load the cafe'"
        class="print:hidden"
        @retry="retry()"
      />
      <ListSkeleton
        v-else-if="loading"
        label="Loading QR codes…"
        variant="card"
        class="print:hidden"
      />

      <template v-else>
        <section
          v-if="show === 'menu'"
          aria-label="Menu QR"
          class="space-y-4 print:hidden"
        >
          <UAlert
            v-if="!menuUrl"
            color="warning"
            variant="subtle"
            icon="i-lucide-triangle-alert"
            title="The site's public address isn't set"
            description="The menu's QR code needs it (NUXT_PUBLIC_SITE_URL)."
          />
          <template v-else>
            <p class="text-sm text-muted">
              For the door or the pickup counter. It opens your menu and names no table. It keeps working if your web address changes.
            </p>
            <div class="flex flex-wrap gap-2">
              <UButton
                label="Download PNG"
                icon="i-lucide-download"
                color="neutral"
                variant="outline"
                @click="downloadQrPng(menuLabel(), 'menu-qr')"
              />
              <UButton
                label="Download SVG"
                icon="i-lucide-download"
                color="neutral"
                variant="outline"
                @click="downloadQrSvg(menuLabel(), 'menu-qr')"
              />
            </div>
          </template>
        </section>

        <ListEmptyState
          v-else-if="!tables.length"
          noun="tables"
          :filtered="false"
          class="print:hidden"
        />
        <section
          v-else
          aria-labelledby="print-tables"
          class="space-y-4 print:hidden"
        >
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h2
              id="print-tables"
              class="font-semibold text-highlighted"
            >
              {{ chosen.length }} of {{ pluralize(tables.length, ['table', 'tables']) }}
            </h2>
            <div class="flex flex-wrap items-center gap-2">
              <UButton
                label="Select all"
                color="neutral"
                variant="outline"
                :disabled="chosen.length === tables.length"
                @click="tickAll()"
              />
              <UButton
                label="Clear selection"
                color="neutral"
                variant="outline"
                :disabled="!chosen.length"
                @click="tickNone()"
              />
              <USelect
                v-model="perPage"
                :items="PER_PAGE_ITEMS"
                aria-label="Cards to a page"
                class="w-48"
              />
            </div>
          </div>
          <div
            role="group"
            aria-label="Tables to print"
            class="grid max-h-48 grid-cols-2 gap-x-4 gap-y-3 overflow-y-auto rounded-lg border border-default p-3 sm:grid-cols-3"
          >
            <UCheckbox
              v-for="table in tables"
              :key="table.id"
              :model-value="!unticked.has(table.id)"
              :label="table.label"
              :ui="{ label: 'break-words' }"
              @update:model-value="tick(table.id, $event === true)"
            />
          </div>
          <p
            v-if="!chosen.length"
            class="text-sm text-muted"
          >
            Choose at least one table to print.
          </p>
        </section>

        <div
          ref="paper"
          class="space-y-4 print:space-y-0"
        >
          <PrintSheet
            v-for="(cards, page) in sheets"
            :key="page"
            :cards="cards"
            :per-page="show === 'menu' ? 1 : perPage"
            :logo-url="cafe.logoUrl.value"
            class="ring ring-default print:ring-0"
          />
        </div>
      </template>
    </template>
  </UDashboardPanel>
</template>
