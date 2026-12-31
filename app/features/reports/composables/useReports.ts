import type { LocationQuery } from 'vue-router'
import type { ItemSalesQueryInput, OrderHistoryDetail, OrderHistoryQueryInput, ReportBranch, ReportPeriodQuery } from '#shared/contracts/reports'
import { csvFilename } from '#shared/contracts/report-values'
import type { ReportPreviewInput, SendReportInput } from '#shared/contracts/notifications'
import type { RefundOrderInput } from '#shared/contracts/orders'
import type { ApiFetchOptions } from '~/utils/api-fetch'
import { orderNumber } from '../utils/display'
import type { Period } from '../utils/period'
import { freeDaysBack, validPeriod, withinDaysBack } from '../utils/period'
import type { ReportApi, ReportPage } from './useReportSurface'
import { useReportSurface } from './useReportSurface'

/**
 * The reports' data (step 8.1b, D111): the branch and period every report page shares, kept in the
 * URL (`?from=2026-09-24&to=2026-09-30`, `&branch=` only when there are several branches) and
 * remembered in this tab, so moving between Summary, Sales by item and Order history keeps them.
 * No dates in the URL means today, in the branch's zone (the server says which date that is).
 * Each reads the surface's procedures (the admin's, or a counter branch's, D198: `useReportSurface`).
 */

export function useReportBranches() {
  const { api, key } = useReportSurface()
  return useApiQuery(`${key}:branches`, api.branches)
}

const text = (query: LocationQuery, key: string) => {
  const value = query[key]
  return typeof value === 'string' && value ? value : undefined
}

export function useReportScope(report: ReportPage) {
  const { has } = usePlan()
  const route = useRoute()
  const router = useRouter()
  const path = route.path
  const branches = useReportBranches()
  // Not user data: which branch and dates this tab last looked at (per surface).
  const remembered = useState<Partial<ReportPeriodQuery>>(`${useReportSurface().key}:scope`, () => ({}))

  const branch = computed<ReportBranch | undefined>(() => {
    const list = branches.data.value ?? []
    const id = text(route.query, 'branch') ?? remembered.value.branchId
    return list.find(b => b.id === id) ?? list[0]
  })
  const period = computed<Period | undefined>(() => {
    if (!branch.value) return undefined
    const hasDates = text(route.query, 'from') !== undefined
    const { today } = branch.value
    const asked = hasDates
      ? validPeriod(text(route.query, 'from'), text(route.query, 'to'), today)
      : validPeriod(remembered.value.from, remembered.value.to, today)
    // Days that aren't in the cafe's plan (D328), from an old link or another report: today instead.
    return has('fullReports') || withinDaysBack(asked, today, freeDaysBack(report)) ? asked : { from: today, to: today }
  })
  /** The branch and period to ask the server for; `undefined` while the branches load. */
  const scope = computed<ReportPeriodQuery | undefined>(() =>
    branch.value && period.value ? { branchId: branch.value.id, from: period.value.from, to: period.value.to } : undefined)

  // The URL always says what's shown (links and reloads keep it), without adding history entries.
  // Watched by value: `scope` reads `remembered`, so a new object each time would loop.
  watch(() => scope.value && `${scope.value.branchId}|${scope.value.from}|${scope.value.to}`, () => {
    const current = scope.value
    if (!current || router.currentRoute.value.path !== path) return
    remembered.value = { ...current }
    const several = (branches.data.value?.length ?? 0) > 1
    const next: LocationQuery = { ...route.query, from: current.from, to: current.to }
    if (several) next.branch = current.branchId
    else delete next.branch
    if (JSON.stringify(next) !== JSON.stringify(route.query)) router.replace({ query: next })
  }, { immediate: true })

  /** A new period starts the lists at page 1 (usePaginatedQuery reads the page from the URL). */
  function setPeriod(next: Period) {
    const { page: _, ...rest } = route.query
    router.replace({ query: { ...rest, from: next.from, to: next.to } })
  }

  function setBranch(branchId: string) {
    const { page: _, ...rest } = route.query
    router.replace({ query: { ...rest, branch: branchId } })
  }

  return { branches, branch, period, scope, setPeriod, setBranch }
}

/**
 * A report's query: it waits for the scope (the branches load first), then refetches when the
 * scope or filters change, cancelling the older request (D30).
 */
function useReportQuery<Q extends object, T>(report: string, query: MaybeRefOrGetter<Q | undefined>, read: (api: ReportApi, query: Q, request: ApiFetchOptions) => Promise<T>) {
  const { api, key } = useReportSurface()
  return useApiQuery(
    `${key}:${report}`,
    async (request) => {
      const current = toValue(query)
      return current ? read(api, current, request) : null
    },
    { watch: [() => JSON.stringify(toValue(query))], immediate: Boolean(toValue(query)) },
  )
}

export const useReportSummary = (scope: MaybeRefOrGetter<ReportPeriodQuery | undefined>) =>
  useReportQuery('summary', scope, (api, query, request) => api.summary(query, request))

export const useItemSales = (query: MaybeRefOrGetter<ItemSalesQueryInput | undefined>) =>
  useReportQuery('items', query, (api, current, request) => api.items(current, request))

export const useOrderHistory = (query: MaybeRefOrGetter<OrderHistoryQueryInput | undefined>) =>
  useReportQuery('orders', query, (api, current, request) => api.orders(current, request))

export function useOrderHistoryDetail(id: MaybeRefOrGetter<string | undefined>) {
  const { api, key } = useReportSurface()
  return useApiQuery(
    () => `${key}:order:${toValue(id) ?? ''}`,
    async (request) => {
      const current = toValue(id)
      return current ? api.order(current, request) : null
    },
  )
}

export interface RefundRequest {
  order: OrderHistoryDetail
  body: RefundOrderInput
  /** The dialog's key: one per refund it opens for, the same for its retries, so money is never recorded twice. */
  idempotencyKey: string
}

/**
 * An owner records that a ready or completed order's money went back (D233), from Order history's
 * panel; the admin's only (`ReportSurface.refunds`). Under the order's branch, where the server
 * checks `payment: ['refund']`. Every report is read again: the refund counts on its own day.
 */
export function useRefundOrder() {
  const { key } = useReportSurface()
  return useMutation(
    (input: RefundRequest) => apiClient.admin.reports.orders.refund(
      { branchId: input.order.branch.id, orderId: input.order.id, ...input.body },
      { idempotencyKey: input.idempotencyKey },
    ),
    {
      id: 'reports:refund',
      key: input => input.order.id,
      successMessage: (order: OrderHistoryDetail) => `Order ${orderNumber(order.pickupNumber)} refunded`,
      errorMessage: input => `Couldn't confirm the refund for order ${orderNumber(input.order.pickupNumber)}`,
      invalidate: [key],
    },
  )
}

export type ReportKind = 'summary' | 'items' | 'orders'

/** The page's period and filters: the file holds every matching row, in the page's order. */
export type DownloadInput = { branchName: string } & (
  | { kind: 'summary', query: ReportPeriodQuery }
  | { kind: 'items', query: ItemSalesQueryInput }
  | { kind: 'orders', query: OrderHistoryQueryInput }
)

/** The file of the page's report: every matching row, so without the page. */
function downloadCsv(input: DownloadInput): Promise<string> {
  const csv = apiClient.admin.reports.csv
  if (input.kind === 'summary') return csv.summary(input.query)
  if (input.kind === 'items') return csv.items(withoutPage(input.query))
  return csv.orders(withoutPage(input.query))
}

function withoutPage<T extends { page?: unknown, pageSize?: unknown }>(query: T): Omit<T, 'page' | 'pageSize'> {
  const { page: _, pageSize: __, ...rest } = query
  return rest
}

/**
 * Download CSV: fetched through `apiClient` (the session and `ApiError` apply, so a refusal shows its
 * reason), then saved as a file. The browser's text decoding drops the byte-order mark the server
 * sent, so it's put back: Excel needs it to read Khmer and ៛ as UTF-8.
 */
export function useReportDownload() {
  return useMutation(
    async (input: DownloadInput) => {
      const csv = await downloadCsv(input)
      const text = csv.startsWith('\uFEFF') ? csv : `\uFEFF${csv}`
      const filename = csvFilename(input.branchName, input.query, input.kind)
      saveFile(new Blob([text], { type: 'text/csv;charset=utf-8' }), filename)
      return filename
    },
    {
      id: 'reports:download',
      key: input => input.kind,
      successMessage: filename => `Downloaded ${filename}`,
      errorMessage: 'Could not download the CSV',
    },
  )
}

function saveFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// --- Send to Telegram (8.1c, D112) ---

/**
 * Where a report can be sent; `enabled: false` where Telegram isn't set up. Never asked on the
 * counter (sending is the admin's, D198): its data stays empty there.
 */
export function useReportDestinations() {
  const { exports } = useReportSurface()
  const { has } = usePlan()
  const asks = computed(() => exports && has('fullReports'))
  // Without full reports (D328) the server refuses to say, so nobody asks: Send to Telegram is shown faded.
  return useApiQuery('reports:destinations', async request => (asks.value ? await apiClient.admin.reports.destinations(undefined, request) : null), { immediate: asks.value, watch: [asks] })
}

/** The page's query as the URL has it: the server checks it with the report's own schema. */
export function queryText(query: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined && value !== null && value !== '').map(([key, value]) => [key, String(value)]))
}

/** The message the server would send, as text (the preview is the real message). */
export function useTelegramPreview(report: MaybeRefOrGetter<ReportPreviewInput>) {
  return useApiQuery(
    () => `reports:telegram-preview:${JSON.stringify(toValue(report))}`,
    request => apiClient.admin.reports.telegramPreview(toValue(report), request),
  )
}

export interface SendInput extends SendReportInput {
  /** Try again and Check delivery reuse the key for the same report request. */
  key: string
}

export function useSendReport() {
  return useMutation(
    ({ key, ...body }: SendInput) => apiClient.admin.reports.send(body, { idempotencyKey: key }),
    {
      id: 'reports:send',
      key: input => input.destinationId,
      successMessage: sent => `Sent to ${sent.destination.title}`,
      errorMessage: 'Could not send to Telegram',
      // "Last sent" on the Telegram page.
      invalidate: ['telegram'],
    },
  )
}
