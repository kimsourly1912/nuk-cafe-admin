import type { InjectionKey } from 'vue'
import type { ItemSalesQueryInput, OrderHistoryQueryInput, ReportPeriodQuery } from '#shared/contracts/reports'

export type ReportPage = 'summary' | 'items' | 'orders'

/**
 * The report reads of a surface (D291): the admin's for any branch, a counter's for its own (the
 * path's branch replaces the query's, so the same query works for both).
 */
export interface ReportApi {
  branches: () => ReturnType<typeof apiClient.admin.reports.branches>
  summary: (query: ReportPeriodQuery) => ReturnType<typeof apiClient.admin.reports.summary>
  items: (query: ItemSalesQueryInput) => ReturnType<typeof apiClient.admin.reports.items>
  orders: (query: OrderHistoryQueryInput) => ReturnType<typeof apiClient.admin.reports.orders.list>
  order: (orderId: string) => ReturnType<typeof apiClient.admin.reports.orders.get>
}

const ADMIN_REPORTS: ReportApi = {
  branches: () => apiClient.admin.reports.branches(),
  summary: query => apiClient.admin.reports.summary(query),
  items: query => apiClient.admin.reports.items(query),
  orders: query => apiClient.admin.reports.orders.list(query),
  order: orderId => apiClient.admin.reports.orders.get({ id: orderId }),
}

function counterReports(branchId: string): ReportApi {
  const reports = apiClient.counter.reports
  return {
    branches: () => reports.branches({ branchId }),
    summary: query => reports.summary({ ...query, branchId }),
    items: query => reports.items({ ...query, branchId }),
    orders: query => reports.orders.list({ ...query, branchId }),
    order: orderId => reports.orders.get({ branchId, orderId }),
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
  return inject(SURFACE, () => ({
    api: ADMIN_REPORTS,
    key: 'reports',
    page: (report: ReportPage) => tenantPath(`/admin/reports/${report}`),
    exports: true,
    refunds: true,
  }), true)
}
