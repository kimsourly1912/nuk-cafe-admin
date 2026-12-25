import type { InjectionKey } from 'vue'
import type { ItemSalesQueryInput, OrderHistoryQueryInput, ReportPeriodQuery } from '#shared/contracts/reports'
import type { ApiFetchOptions } from '~/utils/api-fetch'

export type ReportPage = 'summary' | 'items' | 'orders'

/**
 * The report reads of a surface (D291): the admin's for any branch, a counter's for its own (the
 * path's branch replaces the query's, so the same query works for both).
 */
export interface ReportApi {
  branches: (request: ApiFetchOptions) => ReturnType<typeof apiClient.admin.reports.branches>
  summary: (query: ReportPeriodQuery, request: ApiFetchOptions) => ReturnType<typeof apiClient.admin.reports.summary>
  items: (query: ItemSalesQueryInput, request: ApiFetchOptions) => ReturnType<typeof apiClient.admin.reports.items>
  orders: (query: OrderHistoryQueryInput, request: ApiFetchOptions) => ReturnType<typeof apiClient.admin.reports.orders.list>
  order: (orderId: string, request: ApiFetchOptions) => ReturnType<typeof apiClient.admin.reports.orders.get>
}

const ADMIN_REPORTS: ReportApi = {
  branches: request => apiClient.admin.reports.branches(undefined, request),
  summary: apiClient.admin.reports.summary,
  items: apiClient.admin.reports.items,
  orders: apiClient.admin.reports.orders.list,
  order: (orderId, request) => apiClient.admin.reports.orders.get({ id: orderId }, request),
}

function counterReports(branchId: string): ReportApi {
  const reports = apiClient.counter.reports
  return {
    branches: request => reports.branches({ branchId }, request),
    summary: (query, request) => reports.summary({ ...query, branchId }, request),
    items: (query, request) => reports.items({ ...query, branchId }, request),
    orders: (query, request) => reports.orders.list({ ...query, branchId }, request),
    order: (orderId, request) => reports.orders.get({ branchId, orderId }, request),
  }
}

/**
 * Where the report pages run (D198): the admin's Reports, or a manager's on the counter for one
 * branch. It sets the API they read, their cache keys (a counter's never shows the admin's cached
 * branches), their links, and what they offer: CSV and Send to Telegram are the admin's only
 * (`report: ['export']`, owners). The server checks all of it again.
 */
export interface ReportSurface {
  /** The reports' reads: the admin's, or the counter branch's. */
  api: ReportApi
  /** Prefix of this surface's query keys. */
  key: string
  /** The page of a report, with the cafe's address. */
  page: (report: ReportPage) => string
  /** The counter branch, when on the counter. */
  counterBranchId?: string
  /** Download CSV and Send to Telegram. */
  exports: boolean
  /** An owner's refund of a ready or completed order (D233): the admin's only. */
  refunds: boolean
}

const SURFACE: InjectionKey<ReportSurface> = Symbol('report-surface')

/** A manager's reports for one branch; provided by the counter's report page. */
export function provideCounterReportSurface(branchId: string) {
  const tenantPath = useTenantPath()
  provide(SURFACE, {
    api: counterReports(branchId),
    key: `reports:counter:${branchId}`,
    page: report => tenantPath(`/counter/${branchId}/reports/${report}`),
    counterBranchId: branchId,
    exports: false,
    refunds: false,
  })
}

/** The surface the page runs on: the admin's unless the counter provided one. */
export function useReportSurface(): ReportSurface {
  const tenantPath = useTenantPath()
  // While the platform has paused the cafe, only the refund and its reads work (D320).
  const { paused } = useCafePause()
  return inject(SURFACE, () => ({
    api: ADMIN_REPORTS,
    key: 'reports',
    page: (report: ReportPage) => tenantPath(`/admin/reports/${report}`),
    get exports() {
      return !paused.value
    },
    refunds: true,
  }), true)
}
