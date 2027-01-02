<script setup lang="ts">
/**
 * Reports → Summary (`/admin/reports/summary`, step 8.1b, D111, the owner's frames): how a period
 * went at one branch. Paid sales, paid orders, average and refunds with net sales below; paid
 * sales by hour (one day) or by day; payments by method; current orders (only when the period
 * includes today: they're live); best sellers; orders cancelled without payment. Every number's
 * definition is in docs/plans/reports.md (D110) and, short, at the bottom of the page and the print.
 */
import type { ReportSummary } from '#shared/contracts/reports'
import { queryText, useReportDestinations, useReportDownload, useReportScope, useReportSummary } from '../composables/useReports'
import { useReportSurface } from '../composables/useReportSurface'
import { METHOD_LABELS, negativeMinor, returnLabel } from '../utils/display'
import { periodButtonLabel, periodLabel, previousLabel } from '../utils/period'
import ReportDefinitions from './ReportDefinitions.vue'
import SendToTelegramModal from './SendToTelegramModal.vue'
import ReportHeader from './ReportHeader.vue'
import ReportPrintHeader from './ReportPrintHeader.vue'

// The chart library is most of this page's code: fetched beside the report, not before it (D313).
const loadChart = () => import('./SalesChart.vue')
const SalesChart = defineAsyncComponent(loadChart)
void loadChart().catch(() => {})

const surface = useReportSurface()

const { branches, branch, period, scope, setPeriod, setBranch } = useReportScope('summary')
const summary = useReportSummary(scope)
const download = useReportDownload()

const data = computed(() => summary.data.value ?? undefined)
const error = computed(() => branches.error.value ?? summary.error.value)
const retry = () => (branches.error.value ? branches.refresh() : summary.refresh())

const change = computed(() => data.value && changeText(data.value.paid.salesMinor, data.value.previousPaidSalesMinor))

function downloadCsv() {
  if (!scope.value || !branch.value) return
  download.execute({ kind: 'summary', branchName: branch.value.name, query: scope.value })
}

const printPage = () => window.print()

// Send to Telegram, where it's set up (D112): the message is built on the server from this query.
const telegram = useReportDestinations()
const sendModal = useOverlay().create(SendToTelegramModal)
function openSend() {
  if (!scope.value || !period.value || !branch.value) return
  const label = periodButtonLabel(period.value, branch.value.today)
  const dates = periodLabel(period.value)
  sendModal.open({ kind: 'summary', title: `Summary · ${label === dates ? dates : `${label} (${dates})`}`, query: queryText(scope.value) })
}

const paymentsTotal = (report: ReportSummary) => ({
  orders: report.payments.reduce((sum, p) => sum + p.orders, 0),
  amountMinor: report.payments.reduce((sum, p) => sum + p.amountMinor, 0),
})
</script>

<template>
  <UDashboardPanel
    id="report-summary"
    :ui="{ root: 'print:min-h-0', body: 'print:overflow-visible print:p-0' }"
  >
    <template #header>
      <ReportHeader
        report="summary"
        title="Summary"
        :branches="branches.data.value ?? []"
        :branch="branch"
        :period="period"
        :as-of="data?.asOf"
        :refreshing="summary.refreshing.value"
        :downloading="download.isPending('summary')"
        :can-send="telegram.data.value?.enabled"
        @period="setPeriod"
        @branch="setBranch"
        @download="downloadCsv"
        @print="printPage"
        @send="openSend"
      />
      <RefreshBar :active="summary.refreshing.value" />
    </template>

    <template #body>
      <ApiErrorAlert
        v-if="error"
        :error="error"
        title="Couldn't load the report"
        @retry="retry()"
      />

      <div
        v-else-if="!data"
        class="grid grid-cols-2 gap-3 lg:grid-cols-4"
        role="status"
        aria-busy="true"
        aria-label="Loading the report…"
      >
        <USkeleton
          v-for="n in 4"
          :key="n"
          class="h-24"
        />
        <USkeleton class="col-span-full h-64" />
      </div>

      <!-- One block: the body is a scrolling flex column, where cards (overflow hidden) would shrink.
           A named, focusable region: with no best sellers (an empty day) nothing in the scrolling
           body is focusable, so a keyboard can't scroll it; focused, the arrow keys scroll the body
           (WCAG 2.1.1, axe `scrollable-region-focusable`; Safari makes no scroller focusable itself). -->
      <div
        v-else
        role="region"
        aria-label="Summary report"
        tabindex="0"
        class="space-y-4 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:space-y-6"
      >
        <ReportPrintHeader
          title="Summary"
          :report="data"
        />

        <section aria-label="Sales">
          <dl class="grid grid-cols-2 gap-3 lg:grid-cols-4 print:grid-cols-4">
            <StatCard
              label="Paid sales"
              :value="formatMinor(data.paid.salesMinor)"
              :change="change ?? undefined"
              :change-label="previousLabel(data)"
            />
            <StatCard
              label="Paid orders"
              :value="data.paid.orders.toLocaleString('en-US')"
            />
            <StatCard
              label="Average order"
              :value="formatMinor(data.paid.averageMinor)"
            />
            <StatCard
              label="Refunds"
              :value="negativeMinor(data.refunds.amountMinor)"
            >
              <template
                v-if="data.refunds.orders"
                #value
              >
                <span class="text-base font-normal text-muted">({{ data.refunds.orders }})</span>
              </template>
            </StatCard>
          </dl>
          <p class="mt-2 text-sm text-muted">
            Net sales <span class="font-semibold text-highlighted tabular-nums">{{ formatMinor(data.netSalesMinor) }}</span>
            <span class="ms-1">(paid sales − refunds)</span>
          </p>
          <p
            v-if="data.freeDrinks?.count"
            class="mt-1 text-sm text-muted"
          >
            Free drinks <span class="font-semibold text-highlighted tabular-nums">{{ data.freeDrinks.count }}</span>, worth
            <span class="font-semibold text-highlighted tabular-nums">{{ formatMinor(data.freeDrinks.amountMinor) }}</span>
            <span class="ms-1">(stamp card, not in paid sales)</span>
          </p>
        </section>

        <UCard
          as="section"
          aria-labelledby="sales-trend"
          class="break-inside-avoid"
        >
          <template #header>
            <h2
              id="sales-trend"
              class="font-semibold text-highlighted"
            >
              {{ data.trend.unit === 'hour' ? 'Paid sales by hour' : 'Paid sales by day' }}
            </h2>
          </template>
          <!-- As tall as the chart, so nothing moves when it arrives -->
          <div
            v-if="data.paid.salesMinor"
            class="min-h-48"
          >
            <SalesChart :trend="data.trend" />
          </div>
          <p
            v-else
            class="py-8 text-center text-sm text-muted"
          >
            {{ data.paid.orders ? `${pluralize(data.paid.orders, ['paid order', 'paid orders'])} in this period, for $0.00 in total.` : 'No paid orders in this period.' }}
          </p>
        </UCard>

        <div class="grid gap-4 lg:grid-cols-2 print:grid-cols-2">
          <UCard
            as="section"
            aria-labelledby="payments"
            class="break-inside-avoid"
            :ui="{ body: 'p-0 sm:p-0' }"
          >
            <template #header>
              <h2
                id="payments"
                class="font-semibold text-highlighted"
              >
                Payments
              </h2>
            </template>
            <table class="w-full text-sm">
              <thead class="sr-only">
                <tr>
                  <th scope="col">
                    Method
                  </th>
                  <th scope="col">
                    Orders
                  </th>
                  <th scope="col">
                    Amount
                  </th>
                </tr>
              </thead>
              <tbody class="divide-y divide-default">
                <tr
                  v-for="payment in data.payments"
                  :key="payment.method"
                >
                  <th
                    scope="row"
                    class="px-4 py-3 text-left font-medium text-highlighted"
                  >
                    {{ METHOD_LABELS[payment.method] }}
                  </th>
                  <td class="px-4 py-3 text-right text-muted tabular-nums">
                    {{ payment.orders }} {{ payment.orders === 1 ? 'order' : 'orders' }}
                  </td>
                  <td class="px-4 py-3 text-right tabular-nums">
                    <template v-if="payment.amountKhr !== null && payment.orders">
                      {{ formatRiel(payment.amountKhr) }}
                      <span class="block text-xs text-muted">= {{ formatMinor(payment.amountMinor) }}</span>
                    </template>
                    <template v-else>
                      {{ formatMinor(payment.amountMinor) }}
                    </template>
                  </td>
                </tr>
              </tbody>
              <tfoot class="border-t border-default font-semibold text-highlighted">
                <tr>
                  <th
                    scope="row"
                    class="px-4 py-3 text-left"
                  >
                    Total
                  </th>
                  <td class="px-4 py-3 text-right tabular-nums">
                    {{ paymentsTotal(data).orders }} {{ paymentsTotal(data).orders === 1 ? 'order' : 'orders' }}
                  </td>
                  <td class="px-4 py-3 text-right tabular-nums">
                    {{ formatMinor(paymentsTotal(data).amountMinor) }}
                  </td>
                </tr>
              </tfoot>
            </table>
            <!-- The Refunds above, by how the money went back (it can differ from how it was paid). -->
            <table
              v-if="data.refunds.orders"
              class="w-full border-t border-default text-sm"
            >
              <caption class="px-4 pt-3 pb-1 text-left font-semibold text-highlighted">
                Refunds given back
              </caption>
              <thead class="sr-only">
                <tr>
                  <th scope="col">
                    Method
                  </th>
                  <th scope="col">
                    Orders
                  </th>
                  <th scope="col">
                    Amount
                  </th>
                </tr>
              </thead>
              <tbody class="divide-y divide-default">
                <tr
                  v-for="refund in data.refunds.byMethod"
                  :key="refund.method ?? 'none'"
                >
                  <th
                    scope="row"
                    class="px-4 py-3 text-left font-medium text-highlighted"
                  >
                    {{ returnLabel(refund.method) }}
                  </th>
                  <td class="px-4 py-3 text-right text-muted tabular-nums">
                    {{ refund.orders }} {{ refund.orders === 1 ? 'order' : 'orders' }}
                  </td>
                  <td class="px-4 py-3 text-right tabular-nums">
                    {{ negativeMinor(refund.amountMinor) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </UCard>

          <UCard
            v-if="data.current"
            as="section"
            aria-labelledby="current-orders"
            class="break-inside-avoid"
          >
            <template #header>
              <div class="flex items-center justify-between gap-2">
                <h2
                  id="current-orders"
                  class="font-semibold text-highlighted"
                >
                  Current orders
                </h2>
                <UBadge
                  label="Live"
                  color="success"
                  variant="subtle"
                  icon="i-lucide-radio"
                />
              </div>
            </template>
            <dl class="grid grid-cols-2 gap-3 text-center sm:grid-cols-3">
              <div class="col-span-2 rounded-md bg-elevated/50 p-3 ring ring-default sm:col-span-1">
                <dt class="text-xs text-muted">
                  Waiting for payment
                </dt>
                <dd class="mt-1 text-2xl font-semibold text-highlighted tabular-nums">
                  {{ data.current.awaitingPayment }}
                </dd>
              </div>
              <div class="rounded-md bg-elevated/50 p-3 ring ring-default">
                <dt class="text-xs text-muted">
                  Preparing
                </dt>
                <dd class="mt-1 text-2xl font-semibold text-highlighted tabular-nums">
                  {{ data.current.preparing }}
                </dd>
              </div>
              <div class="rounded-md bg-elevated/50 p-3 ring ring-default">
                <dt class="text-xs text-muted">
                  Ready
                </dt>
                <dd class="mt-1 text-2xl font-semibold text-highlighted tabular-nums">
                  {{ data.current.ready }}
                </dd>
              </div>
            </dl>
            <p class="mt-3 text-xs text-muted">
              Right now, as of the time above. {{ data.ordersPlaced.toLocaleString('en-US') }} {{ data.ordersPlaced === 1 ? 'order' : 'orders' }} placed in this period.
            </p>
          </UCard>

          <UCard
            v-else
            as="section"
            aria-labelledby="orders-placed"
            class="break-inside-avoid"
          >
            <template #header>
              <h2
                id="orders-placed"
                class="font-semibold text-highlighted"
              >
                Orders placed in this period
              </h2>
            </template>
            <p class="text-2xl font-semibold text-highlighted tabular-nums">
              {{ data.ordersPlaced.toLocaleString('en-US') }}
            </p>
            <p class="mt-1 text-xs text-muted">
              Every order placed, paid or not.
            </p>
          </UCard>
        </div>

        <div class="grid gap-4 lg:grid-cols-3 print:grid-cols-3">
          <UCard
            as="section"
            aria-labelledby="best-sellers"
            class="break-inside-avoid lg:col-span-2 print:col-span-2"
            :ui="{ body: 'p-0 sm:p-0' }"
          >
            <template #header>
              <div class="flex items-center justify-between gap-2">
                <h2
                  id="best-sellers"
                  class="font-semibold text-highlighted"
                >
                  Best sellers
                </h2>
                <UButton
                  v-if="data.bestSellers.length"
                  label="Sales by item"
                  trailing-icon="i-lucide-arrow-right"
                  color="neutral"
                  variant="link"
                  :to="{ path: surface.page('items'), query: { from: data.period.from, to: data.period.to } }"
                  class="print:hidden"
                />
              </div>
            </template>
            <table
              v-if="data.bestSellers.length"
              class="w-full text-sm"
            >
              <thead class="text-xs text-muted">
                <tr>
                  <th
                    scope="col"
                    class="px-4 py-2 text-left font-medium"
                  >
                    Item
                  </th>
                  <th
                    scope="col"
                    class="px-4 py-2 text-right font-medium"
                  >
                    Sold
                  </th>
                  <th
                    scope="col"
                    class="px-4 py-2 text-right font-medium"
                  >
                    Paid sales
                  </th>
                </tr>
              </thead>
              <tbody class="divide-y divide-default">
                <tr
                  v-for="(item, index) in data.bestSellers"
                  :key="item.itemId"
                >
                  <th
                    scope="row"
                    class="px-4 py-2.5 text-left font-medium text-highlighted"
                  >
                    <span class="me-2 text-muted tabular-nums">{{ index + 1 }}</span>{{ item.name }}
                  </th>
                  <td class="px-4 py-2.5 text-right tabular-nums">
                    {{ item.quantity }}
                  </td>
                  <td class="px-4 py-2.5 text-right tabular-nums">
                    {{ formatMinor(item.salesMinor) }}
                  </td>
                </tr>
              </tbody>
            </table>
            <p
              v-else
              class="p-4 text-sm text-muted"
            >
              Nothing sold in this period.
            </p>
          </UCard>

          <UCard
            as="section"
            aria-labelledby="cancelled-unpaid"
            class="break-inside-avoid"
          >
            <template #header>
              <h2
                id="cancelled-unpaid"
                class="font-semibold text-highlighted"
              >
                Cancelled, not paid
              </h2>
            </template>
            <dl class="space-y-2 text-sm">
              <div class="flex justify-between gap-2">
                <dt>By the customer</dt>
                <dd class="font-medium text-highlighted tabular-nums">
                  {{ data.cancelledUnpaid.customer }}
                </dd>
              </div>
              <div class="flex justify-between gap-2">
                <dt>By the cafe</dt>
                <dd class="font-medium text-highlighted tabular-nums">
                  {{ data.cancelledUnpaid.cafe }}
                </dd>
              </div>
              <div class="flex justify-between gap-2">
                <dt>Expired unpaid</dt>
                <dd class="font-medium text-highlighted tabular-nums">
                  {{ data.cancelledUnpaid.system }}
                </dd>
              </div>
            </dl>
            <p class="mt-3 text-xs text-muted">
              Orders placed in this period and cancelled before payment. Expired: not paid within 30 minutes.
            </p>
          </UCard>
        </div>

        <ReportDefinitions kind="summary" />
      </div>
    </template>
  </UDashboardPanel>
</template>
