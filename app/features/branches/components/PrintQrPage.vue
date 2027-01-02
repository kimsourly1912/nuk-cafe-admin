<script setup lang="ts">
/**
 * QR codes ready to print (D339, D347), for the admin and for a manager's counter: a card for each
 * chosen table of the branch, or the cafe's menu. What's on the desk is the paper; Print is the
 * browser's own dialog, as for the reports (D111).
 *
 * - The tables are read again each time the page opens, and nothing is offered for print until that
 *   read succeeded: a code replaced meanwhile would be printed dead. One read holds every code.
 * - The menu's code is the cafe's address on the public site, never this tab's. An address the cafe
 *   had before leads to its current one (D142), so the printed code survives a change.
 * - The layout follows the panel's own width (`@container`), not the screen's: the sidebar and the
 *   assistant take their room. From `@4xl` the choices are a column beside the desk.
 */
import { useTablesToPrint } from '../composables/useBranches'
import type { TablesSurface } from '../composables/useBranches'
import { usePrintChoices } from '../composables/usePrintChoices'
import type { CardsPerPage } from '../utils/print-sheets'
import { printSheets } from '../utils/print-sheets'
import { chosenTablesText } from '../utils/print-tables'
import { downloadQrPng, downloadQrSvg } from '../utils/qr'
import PrintChoicesFields from './PrintChoicesFields.vue'
import PrintDesk from './PrintDesk.vue'
import type { PrintCard } from './PrintSheet.vue'
import PrintTablePicker from './PrintTablePicker.vue'

const props = withDefaults(defineProps<{ branchId: string, surface?: TablesSurface }>(), { surface: 'admin' })

const TABLE_WORDS = { caption: 'Scan to order', captionKhmer: 'ស្កេនដើម្បីកម្ម៉ង់' }
const MENU_WORDS = { caption: 'Scan to see our menu', captionKhmer: 'ស្កេនដើម្បីមើលម៉ឺនុយ' }
const TABS = [
  { label: 'Tables', value: 'tables' as const, icon: 'i-lucide-armchair' },
  { label: 'Menu', value: 'menu' as const, icon: 'i-lucide-book-open' },
]

const tenantPath = useTenantPath()
const siteAddress = useSiteAddress()
const show = useUrlTab<'tables' | 'menu'>(['tables', 'menu'], 'show')
const choices = usePrintChoices()
const perPage = computed<CardsPerPage>({
  get: () => show.value === 'menu' ? choices.value.menuPerPage : choices.value.tablesPerPage,
  set: value => (choices.value[show.value === 'menu' ? 'menuPerPage' : 'tablesPerPage'] = value),
})

const cafe = useCafe()
const tablesQuery = useTablesToPrint(props.branchId, props.surface)
const tables = computed(() => (tablesQuery.data.value ?? []).flatMap(table => (table.status === 'active' && table.qrUrl ? [{ ...table, qrUrl: table.qrUrl }] : [])))

/** Table ids left out. What's new in the list is printed unless someone says otherwise. */
const leftOut = ref(new Set<string>())
const chosen = computed(() => tables.value.filter(table => !leftOut.value.has(table.id)))
const allChosen = computed(() => chosen.value.length === tables.value.length)
function choose(ids: string[], on: boolean) {
  for (const id of ids) {
    if (on) leftOut.value.delete(id)
    else leftOut.value.add(id)
  }
}
const chooseAllOrNone = () => choose(tables.value.map(table => table.id), !allChosen.value)
const choosing = ref(false)

const profile = computed(() => cafe.data.value ?? null)
const menuUrl = computed(() => (profile.value ? siteAddress(tenantUrl(profile.value.slug, '/')) : undefined))

const error = computed(() => (!profile.value && cafe.error.value) || (show.value === 'tables' ? tablesQuery.error.value : undefined))
const loading = computed(() => !error.value && (!profile.value || (show.value === 'tables' && tablesQuery.pending.value)))
function retry() {
  if (!profile.value) void cafe.refresh()
  if (tablesQuery.error.value) void tablesQuery.refresh()
}

/** Whether the codes were read: until then there is no paper and no Print at all. */
const ready = computed(() => !error.value && !loading.value && !!profile.value)
const cards = computed<PrintCard[]>(() => {
  if (!ready.value || !profile.value) return []
  const cafeName = profile.value.name
  if (show.value === 'menu') {
    const url = menuUrl.value
    return url ? Array.from({ length: perPage.value }, (_, copy) => ({ key: `menu-${copy}`, cafeName, url, codeLabel: `QR code for the menu of ${cafeName}`, ...MENU_WORDS })) : []
  }
  return chosen.value.map(table => ({ key: table.id, cafeName, tableName: table.label, url: table.qrUrl, codeLabel: `QR code for ${table.label}`, ...TABLE_WORDS }))
})
const sheets = computed(() => printSheets(cards.value, perPage.value))
const printLabel = computed(() => sheets.value.length ? `Print ${pluralize(sheets.value.length, ['page', 'pages'])}` : 'Print')

const paper = useTemplateRef('paper')
async function print() {
  await document.fonts.ready
  // The logo is the only picture; one that can't load is left out of the paper, not waited for.
  await Promise.allSettled([...paper.value?.querySelectorAll('img') ?? []].map(image => image.decode()))
  window.print()
}

const menuLabel = () => ({ value: menuUrl.value!, above: profile.value!.name, below: MENU_WORDS.caption })
const backPath = computed(() => props.surface === 'counter' ? `/counter/${props.branchId}/tables` : `/admin/branches/${props.branchId}?tab=tables`)
</script>

<template>
  <UDashboardPanel
    id="print-qr"
    class="page-full @container print:@container-normal"
    :ui="{ root: 'print:min-h-0', body: 'gap-0 p-0 sm:gap-0 sm:p-0 @4xl:flex-row-reverse @4xl:overflow-hidden @4xl:pb-0! print:block print:overflow-visible print:pb-0!' }"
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
          <!-- Where the bar at the bottom isn't shown: a wide panel, and every screen from `lg`. -->
          <UButton
            v-if="ready"
            :label="printLabel"
            icon="i-lucide-printer"
            :disabled="!sheets.length"
            class="hidden lg:inline-flex @4xl:inline-flex"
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
      <div
        v-if="!ready"
        class="w-full p-4 sm:p-6 print:hidden"
      >
        <ApiErrorAlert
          v-if="error"
          :error="error"
          :title="show === 'tables' ? 'Could not read the latest QR codes, so nothing can be printed' : 'Could not load the cafe'"
          @retry="retry()"
        />
        <ListSkeleton
          v-else
          label="Loading QR codes…"
          variant="card"
        />
      </div>

      <template v-else>
        <div
          ref="paper"
          class="contents"
        >
          <PrintDesk
            :key="show"
            :sheets="sheets"
            :per-page="perPage"
            :look="choices.look"
            :khmer="choices.khmer"
            :logo-url="cafe.logoUrl.value"
          >
            <ListEmptyState
              v-if="show === 'tables' && !tables.length"
              noun="tables"
              :filtered="false"
            />
            <div
              v-else-if="show === 'tables'"
              class="flex flex-col items-center gap-2 py-15 text-center"
            >
              <UIcon
                name="i-lucide-qr-code"
                class="size-10 text-toned"
              />
              <p class="font-medium text-highlighted">
                No table chosen
              </p>
              <p class="text-sm text-toned">
                Choose at least one to print.
              </p>
            </div>
            <UAlert
              v-else
              color="warning"
              variant="outline"
              icon="i-lucide-triangle-alert"
              title="The site's public address isn't set"
              description="The menu's QR code needs it (NUXT_PUBLIC_SITE_URL)."
              class="my-6"
            />
          </PrintDesk>
        </div>

        <div class="space-y-5 border-default px-4 pt-4.5 pb-6 @4xl:w-85 @4xl:shrink-0 @4xl:overflow-y-auto @4xl:border-e print:hidden">
          <section
            v-if="show === 'tables' && tables.length"
            aria-labelledby="print-tables"
            class="space-y-2"
          >
            <div class="flex flex-wrap items-baseline justify-between gap-x-3">
              <h2
                id="print-tables"
                class="text-sm font-semibold text-highlighted"
              >
                Tables
              </h2>
              <p class="text-sm text-muted tabular-nums">
                {{ chosen.length }} of {{ tables.length }}
              </p>
            </div>
            <UButton
              :label="chosenTablesText(chosen, tables.length)"
              :aria-label="`Choose tables: ${chosenTablesText(chosen, tables.length)}`"
              aria-haspopup="dialog"
              trailing-icon="i-lucide-chevron-right"
              color="neutral"
              variant="outline"
              block
              class="justify-between text-start @4xl:hidden"
              :ui="{ label: 'whitespace-normal wrap-anywhere' }"
              @click="choosing = true"
            />
            <div class="hidden space-y-4 @4xl:block">
              <UButton
                :label="allChosen ? 'Clear all' : 'Select all'"
                color="neutral"
                variant="outline"
                @click="chooseAllOrNone()"
              />
              <PrintTablePicker
                :tables="tables"
                :left-out="leftOut"
                @choose="choose"
              />
            </div>
          </section>
          <p
            v-else-if="show === 'menu'"
            class="text-sm text-muted"
          >
            For the door or the pickup counter. It opens your menu and names no table. It keeps working if your web address changes.
          </p>

          <PrintChoicesFields
            v-model:per-page="perPage"
            v-model:look="choices.look"
            v-model:khmer="choices.khmer"
            :per-page-label="show === 'menu' ? 'Copies on a page' : 'Cards on a page'"
          />

          <section
            v-if="show === 'menu' && menuUrl"
            aria-labelledby="print-picture"
            class="space-y-2"
          >
            <h2
              id="print-picture"
              class="text-sm font-semibold text-highlighted"
            >
              One code as a picture
            </h2>
            <div class="flex flex-wrap gap-2">
              <UButton
                label="PNG"
                aria-label="Download PNG"
                icon="i-lucide-download"
                color="neutral"
                variant="outline"
                @click="downloadQrPng(menuLabel(), 'menu-qr')"
              />
              <UButton
                label="SVG"
                aria-label="Download SVG"
                icon="i-lucide-download"
                color="neutral"
                variant="outline"
                @click="downloadQrSvg(menuLabel(), 'menu-qr')"
              />
            </div>
          </section>
        </div>

        <AppDrawer
          v-model:open="choosing"
          title="Choose tables"
        >
          <template #body>
            <PrintTablePicker
              :tables="tables"
              :left-out="leftOut"
              @choose="choose"
            />
          </template>
          <template #footer>
            <div class="flex gap-2">
              <UButton
                :label="allChosen ? 'Clear all' : 'Select all'"
                color="neutral"
                variant="outline"
                @click="chooseAllOrNone()"
              />
              <UButton
                :label="`Done, ${pluralize(chosen.length, ['table', 'tables'])}`"
                class="flex-1 justify-center"
                @click="choosing = false"
              />
            </div>
          </template>
        </AppDrawer>

        <BottomActionBar
          label="Print"
          expanded="hidden"
          class="@4xl:hidden print:hidden"
        >
          <UButton
            :label="printLabel"
            icon="i-lucide-printer"
            :disabled="!sheets.length"
            class="flex-1 justify-center"
            @click="print()"
          />
        </BottomActionBar>
      </template>
    </template>
  </UDashboardPanel>
</template>
