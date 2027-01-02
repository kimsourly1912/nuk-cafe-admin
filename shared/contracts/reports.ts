import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam, calendarDateSchema, counterPath, idempotencyErrors, idempotent, nullableString, optionalEnumParam, optionalParam, pageQuerySchema, pathIdParam, textFileDownload, withPath, withPathPipe } from './common'
import { REPORT_DESTINATION_UNAVAILABLE, REPORT_PREVIEW_CHANGED, reportMessagePreviewSchema, reportPreviewInputSchema, reportSentSchema, sendReportSchema, telegramDestinationSchema } from './notifications'
import { CANCEL_REASONS as CANCEL_REASON_VALUES, ORDER_STATUSES, ORDER_TYPES, PAYMENT_METHODS, recordedKhqrAmountSchema, REFUND_DAYS, refundOrderSchema, RETURN_METHODS } from './orders'
import { daysBetween, REPORT_MAX_DAYS } from './report-values'

/**
 * Reports (step 8.1, docs/plans/reports.md, D110): sales, items and order history for one branch
 * over a range of business dates (04:00 to 04:00 in the branch's time zone). Every definition is in
 * the plan; money is in cents (and whole riel).
 */

export * from './report-values'

/** How many best sellers the Summary lists. */
export const REPORT_BEST_SELLERS = 5

const businessDate = calendarDateSchema('A date like 2026-09-30')

/** The branch and the business dates, `from` to `to` inclusive. */
const periodEntries = {
  branchId: v.pipe(v.string(), v.minLength(1, 'Choose a branch')),
  from: businessDate,
  to: businessDate,
}

/** A period ends on or after it starts and covers at most `REPORT_MAX_DAYS` days. */
const validPeriod = <T extends { from: string, to: string }>() => [
  v.check<T, string>(input => input.from <= input.to, 'The period must end on or after its start'),
  v.check<T, string>(input => daysBetween(input.from, input.to) < REPORT_MAX_DAYS, `A report covers at most ${REPORT_MAX_DAYS} days`),
] as const

const direction = v.optional(v.picklist(['asc', 'desc']), 'desc')
const optionalText = (max: number) => v.optional(v.pipe(v.string(), v.trim(), v.maxLength(max)), '')

// --- Summary ---

const reportPeriodEntries = v.object(periodEntries)
export const reportPeriodQuerySchema = v.pipe(reportPeriodEntries, ...validPeriod<v.InferOutput<typeof reportPeriodEntries>>())
export type ReportPeriodQuery = v.InferOutput<typeof reportPeriodQuerySchema>

/** `GET /api/admin/reports/branches`: the branches a report can cover, with today's business date there. */
export type ReportBranch = v.InferOutput<typeof reportBranchSchema>

/** `GET /api/c/<slug>/admin/reports/today` (D155 amended): one item per active branch, its Summary for the business date now. */
export type ReportToday = v.InferOutput<typeof reportTodaySchema>

export type ReportContext = v.InferOutput<typeof reportContextSchema>

export type PaymentMethodTotal = v.InferOutput<typeof paymentMethodTotalSchema>

export type RefundMethodTotal = v.InferOutput<typeof refundMethodTotalSchema>

export type TrendPoint = v.InferOutput<typeof trendPointSchema>

export type ItemSalesRow = v.InferOutput<typeof itemSalesRowSchema>

export type ReportSummary = v.InferOutput<typeof reportSummarySchema>

// --- Sales by item ---

export const ITEM_SALES_SORTS = ['quantity', 'sales', 'name', 'refunded'] as const
export type ItemSalesSort = typeof ITEM_SALES_SORTS[number]

const itemSalesEntries = v.object({
  ...periodEntries,
  search: optionalText(100),
  categoryId: optionalParam(v.pipe(v.string(), v.maxLength(64))),
  sort: v.optional(v.picklist(ITEM_SALES_SORTS), 'quantity'),
  direction,
  ...pageQuerySchema,
})
export const itemSalesQuerySchema = v.pipe(itemSalesEntries, ...validPeriod<v.InferOutput<typeof itemSalesEntries>>())
export type ItemSalesQuery = v.InferOutput<typeof itemSalesQuerySchema>

export type ItemSalesReport = v.InferOutput<typeof itemSalesReportSchema>

// --- Order history ---

/** The payment side of an order, derived from its payment row and status (D110). */
export const PAYMENT_STATES = ['unpaid', 'paid', 'refunded', 'not_paid'] as const
export type PaymentState = typeof PAYMENT_STATES[number]

export const ORDER_HISTORY_SORTS = ['placed', 'total', 'number'] as const

const orderHistoryEntries = v.object({
  ...periodEntries,
  /** The pickup number, digits only (it restarts every business day). */
  search: v.optional(v.pipe(v.string(), v.trim(), v.regex(/^\d{0,4}$/, 'An order number, like 042')), ''),
  type: optionalEnumParam(ORDER_TYPES),
  payment: optionalEnumParam(PAYMENT_STATES),
  progress: optionalEnumParam(ORDER_STATUSES),
  method: optionalEnumParam(PAYMENT_METHODS),
  sort: v.optional(v.picklist(ORDER_HISTORY_SORTS), 'placed'),
  direction,
  ...pageQuerySchema,
})
export const orderHistoryQuerySchema = v.pipe(orderHistoryEntries, ...validPeriod<v.InferOutput<typeof orderHistoryEntries>>())
export type OrderHistoryQuery = v.InferOutput<typeof orderHistoryQuerySchema>

export type OrderHistoryRow = v.InferOutput<typeof orderHistoryRowSchema>

export type OrderHistory = v.InferOutput<typeof orderHistorySchema>

export type OrderHistoryEvent = v.InferOutput<typeof orderHistoryEventSchema>

export type OrderHistoryDetail = v.InferOutput<typeof orderHistoryDetailSchema>

// --- Response schemas (D291) ---

/** The branches a report can cover, with today's business date there. */
export const reportBranchSchema = v.object({
  id: v.string(),
  name: v.string(),
  timeZone: v.string(),
  /** The business date now (04:00 to 04:00), for the date presets. */
  today: v.string(),
})

export const reportContextSchema = v.object({
  branch: v.object({ id: v.string(), name: v.string(), timeZone: v.string() }),
  /** The business dates asked for, and the instants they cover: `[start, end)`. */
  period: v.object({ from: v.string(), to: v.string(), start: v.string(), end: v.string() }),
  /** When the numbers were read: a report is a snapshot as of this time. */
  asOf: v.string(),
})

export const paymentMethodTotalSchema = v.object({
  method: v.picklist(PAYMENT_METHODS),
  orders: v.number(),
  amountMinor: v.number(),
  /** Cash riel only: the riel taken, each payment at the rate it recorded. */
  amountKhr: v.nullable(v.number()),
})

export const refundMethodTotalSchema = v.object({
  method: v.nullable(v.picklist(RETURN_METHODS)),
  orders: v.number(),
  amountMinor: v.number(),
})

export const trendPointSchema = v.object({
  /** `07` for an hour of the day, `2026-09-30` for a business date. */
  key: v.string(),
  salesMinor: v.number(),
  orders: v.number(),
})

export const itemSalesRowSchema = v.object({
  itemId: v.string(),
  /** The name and category of the item's latest sale in the period. */
  name: v.string(),
  categoryId: nullableString,
  categoryName: nullableString,
  quantity: v.number(),
  salesMinor: v.number(),
  refundedMinor: v.number(),
})

/** Free drinks from the stamp card (D348): how many, and what they took off. Never part of sales. */
const freeDrinkTotalSchema = v.object({ count: v.number(), amountMinor: v.number() })
export type FreeDrinkTotal = v.InferOutput<typeof freeDrinkTotalSchema>

export const reportSummarySchema = v.object({
  ...reportContextSchema.entries,
  paid: v.object({ salesMinor: v.number(), orders: v.number(), averageMinor: v.nullable(v.number()) }),
  refunds: v.object({
    amountMinor: v.number(),
    orders: v.number(),
    /** The same refunds by how the money went back: cash and KHQR always, `null` (not recorded) only when there are any. */
    byMethod: v.array(refundMethodTotalSchema),
  }),
  netSalesMinor: v.number(),
  /** Paid sales of the period before, as long as this one. When this one includes today, only up to the same time on the branch's clock, as many days back. */
  previousPaidSalesMinor: v.number(),
  trend: v.object({ unit: v.picklist(['hour', 'day']), points: v.array(trendPointSchema) }),
  payments: v.array(paymentMethodTotalSchema),
  bestSellers: v.array(itemSalesRowSchema),
  /** Orders placed in the period and cancelled without a payment, by who cancelled. */
  cancelledUnpaid: v.object({ customer: v.number(), cafe: v.number(), system: v.number() }),
  ordersPlaced: v.number(),
  /** On the orders paid in the period (D348). Older responses omit it. */
  freeDrinks: v.optional(freeDrinkTotalSchema),
  /** Live counts, only when the period includes today's business date. */
  current: v.nullable(v.object({ awaitingPayment: v.number(), preparing: v.number(), ready: v.number() })),
})

export const itemSalesReportSchema = v.object({
  ...reportContextSchema.entries,
  items: v.array(itemSalesRowSchema),
  page: v.number(),
  pageSize: v.number(),
  total: v.number(),
  totalPages: v.number(),
  /** Across every row matching the filters, not just this page. */
  totals: v.object({ items: v.number(), quantity: v.number(), salesMinor: v.number(), refundedMinor: v.number() }),
  /**
   * Free drinks on the orders paid and refunded in the period (D348): the items minus these are the money
   * taken and given back. An order's, not an item's, so `null` while the table is filtered. Older responses omit it.
   */
  freeDrinks: v.optional(v.nullable(v.object({ paid: freeDrinkTotalSchema, refunded: freeDrinkTotalSchema }))),
  /** The categories the period's sales fall in, for the filter. */
  categories: v.array(v.object({ id: v.string(), name: v.string() })),
})

export const orderHistoryRowSchema = v.object({
  id: v.string(),
  pickupNumber: v.number(),
  businessDate: v.string(),
  placedAt: v.string(),
  orderType: v.picklist(ORDER_TYPES),
  tableLabel: nullableString,
  payment: v.object({ state: v.picklist(PAYMENT_STATES), method: v.nullable(v.picklist(PAYMENT_METHODS)) }),
  status: v.picklist(ORDER_STATUSES),
  /** What a free drink took off (D348). Older responses omit it. */
  freeDrinkMinor: v.optional(v.nullable(v.number())),
  totalMinor: v.number(),
  /** Staff made it at the counter (D340). Older responses omit it. */
  madeAtCounter: v.optional(v.boolean()),
})

export const orderHistorySchema = v.object({
  ...reportContextSchema.entries,
  orders: v.array(orderHistoryRowSchema),
  page: v.number(),
  pageSize: v.number(),
  total: v.number(),
  totalPages: v.number(),
})

export const orderHistoryEventSchema = v.object({
  at: v.string(),
  fromStatus: v.nullable(v.picklist(ORDER_STATUSES)),
  toStatus: v.picklist(ORDER_STATUSES),
  /** Who did it: the customer, a staff member (by name), or the system (expiry). */
  by: v.object({ kind: v.picklist(['customer', 'staff', 'system']), name: nullableString }),
  reason: v.nullable(v.picklist(CANCEL_REASON_VALUES)),
  note: nullableString,
})

export const orderHistoryDetailSchema = v.object({
  id: v.string(),
  branch: v.object({ id: v.string(), name: v.string(), timeZone: v.string() }),
  pickupNumber: v.number(),
  businessDate: v.string(),
  placedAt: v.string(),
  orderType: v.picklist(ORDER_TYPES),
  tableLabel: nullableString,
  /** The customer's first name only; empty without one (D345). */
  customerFirstName: v.string(),
  /** Staff made it at the counter (D340). Older responses omit it. */
  madeAtCounter: v.optional(v.boolean()),
  status: v.picklist(ORDER_STATUSES),
  /** The order's version, which a refund sends back (D233). */
  version: v.number(),
  /** What a free drink took off the lines (D348). Older responses omit it. */
  freeDrinkMinor: v.optional(v.nullable(v.number())),
  totalMinor: v.number(),
  /** The order's note for the cafe (D345). Older responses omit it. */
  note: v.optional(nullableString),
  lines: v.array(v.object({
    itemName: v.string(),
    categoryName: nullableString,
    detail: v.string(),
    modifiers: v.array(v.object({ name: v.string(), priceDeltaMinor: v.number() })),
    unitPriceMinor: v.number(),
    quantity: v.number(),
    totalMinor: v.number(),
    note: nullableString,
    /** The unit price before a promotion (M1, D163); `null` without one. */
    regularUnitPriceMinor: v.nullable(v.number()),
    promotion: v.nullable(v.object({ name: v.string(), label: v.string() })),
  })),
  payment: v.object({
    state: v.picklist(PAYMENT_STATES),
    method: v.nullable(v.picklist(PAYMENT_METHODS)),
    amountMinor: v.nullable(v.number()),
    amountKhr: v.nullable(v.number()),
    khqrPaid: v.optional(v.nullable(recordedKhqrAmountSchema)),
    khrPerUsd: v.nullable(v.number()),
    reference: nullableString,
    collectedAt: nullableString,
    collectedBy: nullableString,
    returnMethod: v.nullable(v.picklist(RETURN_METHODS)),
    returnedAt: nullableString,
    returnedBy: nullableString,
  }),
  timeline: v.array(orderHistoryEventSchema),
})

const REPORTS = ['Counter: reports']

// The counter's report queries: the admin's, with the path's cafe and branch (the path's `branchId`
// replaces the query's) and the same period checks.
const counterPeriodEntries = v.object({ ...periodEntries, ...counterPath })
const counterItemSalesEntries = v.object({ ...itemSalesEntries.entries, ...counterPath })
const counterOrderHistoryEntries = v.object({ ...orderHistoryEntries.entries, ...counterPath })

/**
 * A manager's reports at the counter (D198): one branch, the path's. Its `branchId` replaces any
 * in the query (path parameters win), so a query can never ask for another branch.
 */
export const counterReportsContract = {
  branches: oc
    .route({ method: 'GET', path: '/c/{slug}/counter/{branchId}/reports/branches', tags: REPORTS, summary: 'This branch, with today\'s business date' })
    .input(v.object(counterPath))
    .output(v.array(reportBranchSchema)),
  summary: oc
    .route({ method: 'GET', path: '/c/{slug}/counter/{branchId}/reports/summary', tags: REPORTS, summary: 'Sales summary for a period', description: 'Without full reports only the branch\'s business today (403 `PLAN_REQUIRED`, D328).' })
    .input(v.pipe(counterPeriodEntries, ...validPeriod<v.InferOutput<typeof counterPeriodEntries>>()))
    .output(reportSummarySchema),
  items: oc
    .route({ method: 'GET', path: '/c/{slug}/counter/{branchId}/reports/items', tags: REPORTS, summary: 'Sales by item', description: 'Without full reports only the branch\'s business today (403 `PLAN_REQUIRED`, D328).' })
    .input(v.pipe(counterItemSalesEntries, ...validPeriod<v.InferOutput<typeof counterItemSalesEntries>>()))
    .output(itemSalesReportSchema),
  orders: {
    list: oc
      .route({ method: 'GET', path: '/c/{slug}/counter/{branchId}/reports/orders', tags: REPORTS, summary: 'Order history', description: 'Without full reports only the last 30 days (403 `PLAN_REQUIRED`, D328).' })
      .input(v.pipe(counterOrderHistoryEntries, ...validPeriod<v.InferOutput<typeof counterOrderHistoryEntries>>()))
      .output(orderHistorySchema),
    get: oc
      .route({ method: 'GET', path: '/c/{slug}/counter/{branchId}/reports/orders/{orderId}', tags: REPORTS, summary: 'One order of the history' })
      .input(v.object({ ...counterPath, orderId: pathIdParam }))
      .output(orderHistoryDetailSchema),
  },
}

/** One active branch's Summary for its business date now (the Overview, D155 amended). */
export const reportTodaySchema = v.object({ branch: reportBranchSchema, summary: reportSummarySchema })

const ADMIN_REPORTS = ['Admin: reports']
const adminPath = { slug: cafeSlugParam }

/** Where Send to Telegram can send; `enabled: false` (and no chats) where Telegram isn't set up. */
export const reportDestinationsSchema = v.object({ enabled: v.boolean(), destinations: v.array(telegramDestinationSchema) })

const CSV = 'text/csv; charset=utf-8'

/**
 * The admin's reports (step 8.1, D110, D111): any active branch of the cafe, named in the query.
 * Reading is `report:read`; CSV and Telegram are `report:export` (owners). Without Telegram set up
 * on this server, its preview and send are 404 as if they didn't exist, before the cafe's access check.
 */
export const adminReportsContract = {
  branches: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/reports/branches', tags: ADMIN_REPORTS, summary: 'Active branches, with today\'s business date there' })
    .input(v.object(adminPath))
    .output(v.array(reportBranchSchema)),
  today: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/reports/today', tags: ADMIN_REPORTS, summary: 'Each active branch\'s Summary for today' })
    .input(v.object(adminPath))
    .output(v.array(reportTodaySchema)),
  summary: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/reports/summary', tags: ADMIN_REPORTS, summary: 'Sales summary for a period', description: 'Without full reports only the branch\'s business today (403 `PLAN_REQUIRED`, D328).' })
    .input(withPathPipe(adminPath, reportPeriodQuerySchema))
    .output(reportSummarySchema),
  items: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/reports/items', tags: ADMIN_REPORTS, summary: 'Sales by item', description: 'Without full reports only the branch\'s business today (403 `PLAN_REQUIRED`, D328).' })
    .input(withPathPipe(adminPath, itemSalesQuerySchema))
    .output(itemSalesReportSchema),
  orders: {
    list: oc
      .route({ method: 'GET', path: '/c/{slug}/admin/reports/orders', tags: ADMIN_REPORTS, summary: 'Order history', description: 'Without full reports only the last 30 days (403 `PLAN_REQUIRED`, D328).' })
      .input(withPathPipe(adminPath, orderHistoryQuerySchema))
      .output(orderHistorySchema),
    get: oc
      .route({ method: 'GET', path: '/c/{slug}/admin/reports/orders/{id}', tags: ADMIN_REPORTS, summary: 'One order of the history' })
      .input(v.object({ ...adminPath, id: pathIdParam }))
      .output(orderHistoryDetailSchema),
    /**
     * An owner records that a ready or completed order's money went back (D233). Under the order's
     * branch: `report:read` in the cafe, then `payment:refund` at that branch.
     */
    refund: idempotent({ method: 'POST', path: '/c/{slug}/admin/branches/{branchId}/orders/{orderId}/refund', tags: ADMIN_REPORTS, summary: 'Record a refund of a ready or completed order' })
      .input(withPath({ ...adminPath, branchId: pathIdParam, orderId: pathIdParam }, refundOrderSchema))
      .errors({
        ...idempotencyErrors,
        ORDER_CHANGED: { status: 409, message: 'Order 042 changed meanwhile: it\'s completed now.' },
        ORDER_NOT_REFUNDABLE: { status: 409, message: 'Order 042 isn\'t paid: there\'s nothing to refund.' },
        REFUND_TOO_LATE: { status: 409, message: `This order was paid more than ${REFUND_DAYS} days ago, so it can't be refunded here.` },
      })
      .output(orderHistoryDetailSchema),
  },
  /** Every matching row as CSV, with a byte-order mark (Excel reads Khmer and ៛ as UTF-8). */
  csv: {
    summary: oc
      .route({ method: 'GET', path: '/c/{slug}/admin/reports/summary.csv', tags: ADMIN_REPORTS, summary: 'The Summary as CSV', description: 'Needs a plan with full reports (403 `PLAN_REQUIRED`, D328).', outputStructure: 'detailed' })
      .input(withPathPipe(adminPath, reportPeriodQuerySchema))
      .output(textFileDownload(CSV)),
    items: oc
      .route({ method: 'GET', path: '/c/{slug}/admin/reports/items.csv', tags: ADMIN_REPORTS, summary: 'Sales by item as CSV', description: 'Needs a plan with full reports (403 `PLAN_REQUIRED`, D328).', outputStructure: 'detailed' })
      .input(withPathPipe(adminPath, itemSalesQuerySchema))
      .output(textFileDownload(CSV)),
    orders: oc
      .route({ method: 'GET', path: '/c/{slug}/admin/reports/orders.csv', tags: ADMIN_REPORTS, summary: 'Order history as CSV', description: '422 when more orders match than one file holds. Needs a plan with full reports (403 `PLAN_REQUIRED`, D328).', outputStructure: 'detailed' })
      .input(withPathPipe(adminPath, orderHistoryQuerySchema))
      .output(textFileDownload(CSV)),
  },
  destinations: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/reports/destinations', tags: ADMIN_REPORTS, summary: 'Where Send to Telegram can send', description: 'Needs a plan with full reports (403 `PLAN_REQUIRED`, D328).' })
    .input(v.object(adminPath))
    .output(reportDestinationsSchema),
  /** A read, as a POST because the page's query travels in the body (8.1c, D112). */
  telegramPreview: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/reports/telegram-preview', tags: ADMIN_REPORTS, summary: 'The message Send to Telegram would send, as text', description: 'Needs a plan with full reports (403 `PLAN_REQUIRED`, D328).' })
    .input(withPath(adminPath, reportPreviewInputSchema))
    .output(reportMessagePreviewSchema),
  send: idempotent({ method: 'POST', path: '/c/{slug}/admin/reports/send', tags: ADMIN_REPORTS, summary: 'Send a report to a connected chat', description: 'Needs a plan with full reports (403 `PLAN_REQUIRED`, D328).' })
    .input(withPath(adminPath, sendReportSchema))
    .errors({
      ...idempotencyErrors,
      [REPORT_DESTINATION_UNAVAILABLE]: { status: 404, message: 'This Telegram chat is no longer available. Choose another chat.' },
      [REPORT_PREVIEW_CHANGED]: { status: 409, message: 'The report preview is out of date. Review an updated preview before sending.' },
    })
    .output(reportSentSchema),
}

/** The queries as the app sends them (text or numbers, defaults left out). */
export type ItemSalesQueryInput = v.InferInput<typeof itemSalesQuerySchema>
export type OrderHistoryQueryInput = v.InferInput<typeof orderHistoryQuerySchema>
