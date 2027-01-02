import type { PromotionResults } from '#shared/contracts/menu-promotions'
import type { PaymentMethod } from '#shared/contracts/orders'
import { PAYMENT_METHODS, REFUND_DAYS } from '#shared/contracts/orders'
import type { ReportMessageInput, ReportMessagePreview, ReportPreviewReceipt } from '#shared/contracts/notifications'
import type { ItemSalesQuery, ItemSalesReport, ReportBranch, OrderHistory, OrderHistoryDetail, OrderHistoryQuery, OrderHistoryRow, ReportContext, ReportPeriodQuery, ReportSummary, ReportToday } from '#shared/contracts/reports'
import { daysBetween, itemSalesQuerySchema, REPORT_BEST_SELLERS, reportPeriodQuerySchema } from '#shared/contracts/reports'
import { slicePage, toPage } from '#shared/contracts/common'
import type { Db } from '#server/utils/batch'
import { apiError, ErrorCodes, notFound } from '#server/utils/errors'
import { toIso } from '#server/utils/time'
import { addDays } from '#server/utils/weekly-windows'
import { findBranchClock, listActiveBranchClocks } from '#server/features/branches'
import { planIncludes, planRequired } from '#server/features/plans'
import { hashRequest } from '#server/features/platform'
import { parseInput } from '#server/utils/validation'
import { orderNotFound, reportPreviewChanged } from './orders.errors'
import { csvFilename, itemsCsv, ordersCsv, summaryCsv } from './reports.csv'
import { itemsMessage, periodText, plainText, summaryMessage } from './reports.message'
import * as repo from './reports.repository'
import { averageMinor, bestSellers, businessDateAt, categoriesOf, firstName, itemSalesRows, itemSalesTable, paymentState, paymentWindows, periodInstants, previousPeriod, refundTotals, salesTrend, sameTimeDaysBefore } from './reports.rules'

/**
 * The reports (step 8.1, docs/plans/reports.md, D110): one branch, a range of business dates, read
 * as of one instant. Every metric's definition and the date it counts on are in the plan. Admins
 * only (`report: ['read']`, checked by the routes).
 */

interface Context extends ReportContext {
  range: repo.Range
}

async function context(db: Db, tenantId: string, query: ReportPeriodQuery, now: Date): Promise<Context> {
  const branch = await findBranchClock(db, tenantId, query.branchId)
  if (!branch) throw notFound('This branch')
  const { start, end } = periodInstants(query, branch.timeZone)
  return {
    branch,
    period: { from: query.from, to: query.to, start: toIso(start), end: toIso(end) },
    asOf: toIso(now),
    range: { tenantId, branchId: branch.id, start, end },
  }
}

/**
 * Without full reports (D328) a page shows only the branch's business today, and the order list also
 * the `daysBack` days before. Only what a person asks for is checked: the Overview's today, the
 * closing summary and the exports (their routes ask the plan) read a report without it.
 */
async function requirePeriodInPlan(db: Db, ctx: Context, daysBack: number, now: Date) {
  const today = businessDateAt(now, ctx.branch.timeZone)
  const { from, to } = ctx.period
  if (from >= addDays(today, -daysBack) && to <= today) return
  if (await planIncludes(db, ctx.range.tenantId, 'fullReports', now)) return
  throw planRequired({ feature: 'fullReports' }, daysBack
    ? `This cafe's plan shows the orders of the last ${daysBack} days.`
    : 'This cafe\'s plan shows today\'s report only.')
}

/** The branches reports can cover, each with today's business date in its own zone. */
export async function reportBranches(db: Db, tenantId: string, now = new Date()): Promise<ReportBranch[]> {
  return (await listActiveBranchClocks(db, tenantId)).map(branch => ({ ...branch, today: businessDateAt(now, branch.timeZone) }))
}

const reportContext = ({ range: _, ...rest }: Context): ReportContext => rest

/**
 * Today in every active branch (the Overview, D155): each branch's Summary for its business date at
 * `now`, in one request instead of one per branch. One `now` for all, so every branch is read as of
 * the same instant and none can fall on the other side of its 04:00 rollover from its own date.
 */
export async function reportToday(db: Db, tenantId: string, now = new Date()): Promise<ReportToday[]> {
  const branches = await reportBranches(db, tenantId, now)
  return Promise.all(branches.map(async (branch) => {
    const query = { branchId: branch.id, from: branch.today, to: branch.today }
    return { branch, summary: await summaryOf(db, await context(db, tenantId, query, now), query, now) }
  }))
}

/** The Summary page: the plan decides which dates it may show. */
export async function reportSummary(db: Db, tenantId: string, query: ReportPeriodQuery, now = new Date()): Promise<ReportSummary> {
  const ctx = await context(db, tenantId, query, now)
  await requirePeriodInPlan(db, ctx, 0, now)
  return summaryOf(db, ctx, query, now)
}

/** A Summary for any dates, for our own messages and files: a page asks `reportSummary`. */
async function summaryOf(db: Db, ctx: Context, query: ReportPeriodQuery, now: Date): Promise<ReportSummary> {
  const { tenantId } = ctx.range
  const previous = periodInstants(previousPeriod(query), ctx.branch.timeZone)
  const today = businessDateAt(now, ctx.branch.timeZone)
  const includesToday = query.from <= today && today <= query.to
  // Today isn't over, so neither is the period: the one before counts only up to the same time (D110).
  if (includesToday) previous.end = sameTimeDaysBefore(now, daysBetween(query.from, query.to) + 1, ctx.branch.timeZone)
  const dates = { tenantId, branchId: ctx.branch.id, from: query.from, to: query.to }

  const { payments, refunds: returned, previousPaidSalesMinor, paidItems, placed, cancelled, current, freeDrinks } = await repo.summaryRows(
    db, ctx.range, paymentWindows(query, ctx.branch.timeZone), { tenantId, branchId: ctx.branch.id, ...previous }, dates, includesToday ? now : null,
  )

  const salesMinor = payments.reduce((sum, p) => sum + p.amountMinor, 0)
  const paidOrders = payments.reduce((sum, p) => sum + p.orders, 0)
  const byMethod = (method: PaymentMethod) => {
    const of = payments.filter(p => p.method === method)
    return {
      method,
      orders: of.reduce((sum, p) => sum + p.orders, 0),
      amountMinor: of.reduce((sum, p) => sum + p.amountMinor, 0),
      amountKhr: method === 'cash_khr' ? of.reduce((sum, p) => sum + (p.amountKhr ?? 0), 0) : null,
    }
  }
  const cancelledBy = (by: 'customer' | 'cafe' | 'system') => cancelled.find(row => row.by === by)?.n ?? 0
  const currentOf = (status: 'awaiting_payment' | 'preparing' | 'ready') => current?.find(row => row.status === status)?.n ?? 0

  const refunds = refundTotals(returned)

  return {
    ...reportContext(ctx),
    paid: { salesMinor, orders: paidOrders, averageMinor: averageMinor(salesMinor, paidOrders) },
    refunds,
    netSalesMinor: salesMinor - refunds.amountMinor,
    previousPaidSalesMinor,
    trend: salesTrend(payments, query, ctx.branch.timeZone),
    payments: PAYMENT_METHODS.map(byMethod),
    bestSellers: bestSellers(itemSalesRows(paidItems, []), REPORT_BEST_SELLERS),
    cancelledUnpaid: { customer: cancelledBy('customer'), cafe: cancelledBy('cafe'), system: cancelledBy('system') },
    ordersPlaced: placed,
    freeDrinks,
    current: current ? { awaitingPayment: currentOf('awaiting_payment'), preparing: currentOf('preparing'), ready: currentOf('ready') } : null,
  }
}

/** A free drink belongs to an order, not to an item: its row stands only under every item. */
const unfiltered = (query: ItemSalesQuery) => !query.search && !query.categoryId

/** Sales by item: paid line totals and refunded ones per item, filtered, sorted, a page of them. */
export async function itemSalesReport(db: Db, tenantId: string, query: ItemSalesQuery, now = new Date()): Promise<ItemSalesReport> {
  const ctx = await context(db, tenantId, query, now)
  await requirePeriodInPlan(db, ctx, 0, now)
  const { paid, refunded, freeDrinks } = await repo.itemSalesSnapshot(db, ctx.range)
  const all = itemSalesRows(paid, refunded)
  const { rows, totals } = itemSalesTable(all, query)
  return {
    ...reportContext(ctx),
    ...slicePage(rows, query),
    totals,
    freeDrinks: unfiltered(query) ? freeDrinks : null,
    categories: categoriesOf(all),
  }
}

const historyRow = (row: repo.HistoryRow): OrderHistoryRow => ({
  id: row.id,
  pickupNumber: row.pickupNumber,
  businessDate: row.businessDate,
  placedAt: toIso(row.placedAt),
  orderType: row.orderType,
  tableLabel: row.tableLabel,
  payment: { state: paymentState(row.status, row.paymentId ? { returnedAt: row.returnedAt } : null), method: row.method },
  status: row.status,
  freeDrinkMinor: row.freeDrinkMinor,
  totalMinor: row.totalMinor,
  madeAtCounter: row.placedBy !== null,
})

/** Orders placed in the business dates, with their payment and progress. Every plan reaches back as far as a refund can. */
export async function orderHistory(db: Db, tenantId: string, query: OrderHistoryQuery, now = new Date()): Promise<OrderHistory> {
  const ctx = await context(db, tenantId, query, now)
  await requirePeriodInPlan(db, ctx, REFUND_DAYS, now)
  const { rows, total } = await repo.orderHistory(db, tenantId, query)
  const { items, ...page } = toPage(rows.map(historyRow), query, total)
  return { ...reportContext(ctx), orders: items, ...page }
}

export interface OrderDetailOptions {
  /** Only an order of this branch (a manager's reports, D198); another branch's is not found. */
  branchId?: string
}

/** One order as sold: its lines, payment, and every recorded step with who took it. */
export async function orderHistoryDetail(db: Db, tenantId: string, id: string, options: OrderDetailOptions = {}): Promise<OrderHistoryDetail> {
  const { branchId } = options
  const { order, lines, payment, events, returnedBy } = await repo.orderDetailRows(db, tenantId, id, { branchId })
  if (!order) throw orderNotFound()
  const branch = { id: order.branchId, name: order.branchName, timeZone: order.branchTimeZone }
  return {
    id: order.id,
    branch: branch!,
    pickupNumber: order.pickupNumber,
    businessDate: order.businessDate,
    placedAt: toIso(order.placedAt),
    orderType: order.orderType,
    tableLabel: order.tableLabel,
    customerFirstName: firstName(order.customerName),
    madeAtCounter: order.placedBy !== null,
    status: order.status,
    version: order.version,
    freeDrinkMinor: order.freeDrinkMinor,
    totalMinor: order.totalMinor,
    note: order.note,
    lines: lines.map(line => ({
      itemName: line.itemName,
      categoryName: line.categoryName,
      detail: line.detail,
      modifiers: line.modifiers.map(m => ({ name: m.name, priceDeltaMinor: m.priceDeltaMinor })),
      unitPriceMinor: line.unitPriceMinor,
      quantity: line.quantity,
      totalMinor: line.totalMinor,
      note: line.note,
      regularUnitPriceMinor: line.regularUnitPriceMinor,
      promotion: line.promotionName && line.promotionLabel ? { name: line.promotionName, label: line.promotionLabel } : null,
    })),
    payment: {
      state: paymentState(order.status, payment ?? null),
      method: payment?.method ?? null,
      amountMinor: payment?.amountMinor ?? null,
      amountKhr: payment?.amountKhr ?? null,
      khqrPaid: payment?.khqrPaid ?? null,
      khrPerUsd: payment?.khrPerUsd ?? null,
      reference: payment?.reference ?? null,
      collectedAt: payment ? toIso(payment.collectedAt) : null,
      collectedBy: payment?.collectedByName ?? null,
      returnMethod: payment?.returnMethod ?? null,
      returnedAt: payment?.returnedAt ? toIso(payment.returnedAt) : null,
      returnedBy,
    },
    timeline: events.map(event => ({
      at: toIso(event.at),
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      by: event.actorId === null
        ? { kind: 'system' as const, name: null }
        : event.isCustomer
          ? { kind: 'customer' as const, name: firstName(order.customerName) || null }
          : { kind: 'staff' as const, name: event.actorName },
      reason: event.reason,
      note: event.note,
    })),
  }
}

// --- CSV (8.1b, D111): every matching row, the filters and order of the page ---

/** The most orders one export holds (R5: about 20,000 at our volume in 93 days). */
export const ORDER_EXPORT_MAX = 20_000

export interface CsvFile { filename: string, csv: string }

export async function summaryExport(db: Db, tenantId: string, query: ReportPeriodQuery, now = new Date()): Promise<CsvFile> {
  const summary = await summaryOf(db, await context(db, tenantId, query, now), query, now)
  return { filename: csvFilename(summary.branch.name, query, 'summary'), csv: summaryCsv(summary) }
}

export async function itemSalesExport(db: Db, tenantId: string, query: ItemSalesQuery, now = new Date()): Promise<CsvFile> {
  const ctx = await context(db, tenantId, query, now)
  const { paid, refunded, freeDrinks } = await repo.itemSalesSnapshot(db, ctx.range)
  const { rows } = itemSalesTable(itemSalesRows(paid, refunded), query)
  return { filename: csvFilename(ctx.branch.name, query, 'items'), csv: itemsCsv(rows, unfiltered(query) ? freeDrinks : null) }
}

export async function orderHistoryExport(db: Db, tenantId: string, query: OrderHistoryQuery, now = new Date()): Promise<CsvFile> {
  const ctx = await context(db, tenantId, query, now)
  const { rows, total } = await repo.orderHistory(db, tenantId, { ...query, page: 1, pageSize: ORDER_EXPORT_MAX })
  if (total > ORDER_EXPORT_MAX) throw apiError(422, ErrorCodes.VALIDATION_FAILED, `More than ${ORDER_EXPORT_MAX.toLocaleString('en-US')} orders match. Choose a shorter period or narrow the filters.`)
  return { filename: csvFilename(ctx.branch.name, query, 'orders'), csv: ordersCsv(rows.map(historyRow), ctx.branch.timeZone) }
}

// --- Telegram (8.1c, D112): a report as a message, with its CSV when asked ---

export interface ReportMessage {
  /** "Summary · Tue 30 Sep 2026", for the delivery history. */
  subject: string
  /** Telegram's HTML. */
  html: string
  /** The same message as plain text, for the portal's preview. */
  text: string
  csv: CsvFile | null
  /** What was sent, for the audit trail: the report and its period, never figures. */
  audit: Record<string, unknown>
}

const fingerprintOf = (message: ReportMessage) => hashRequest({ html: message.html, csv: message.csv })

export async function previewTelegramReport(db: Db, tenantId: string, report: ReportMessageInput, attachCsv: boolean, now = new Date()): Promise<ReportMessagePreview> {
  const message = await reportMessage(db, tenantId, report, { attachCsv }, now)
  return { text: message.text, receipt: { asOf: toIso(now), fingerprint: await fingerprintOf(message) } }
}

/** Rebuild using the preview's clock so the timestamp alone cannot invalidate the reviewed figures. */
export async function reviewedTelegramReport(db: Db, tenantId: string, report: ReportMessageInput, attachCsv: boolean, preview?: ReportPreviewReceipt): Promise<ReportMessage> {
  if (!preview) throw reportPreviewChanged()
  const message = await reportMessage(db, tenantId, report, { attachCsv }, new Date(preview.asOf))
  if (preview.fingerprint !== await fingerprintOf(message)) throw reportPreviewChanged()
  return message
}

/**
 * The message for Send to Telegram, from the page's own query (checked by the report's schema
 * here, like the page's request): the Summary, or Sales by item in the page's filters and order.
 */
export async function reportMessage(db: Db, tenantId: string, input: ReportMessageInput, options: { attachCsv: boolean, title?: string }, now = new Date()): Promise<ReportMessage> {
  if (input.kind === 'summary') {
    const query = parseInput(reportPeriodQuerySchema, input.query)
    const summary = await summaryOf(db, await context(db, tenantId, query, now), query, now)
    const html = summaryMessage(summary, options.title)
    return {
      subject: `${options.title ?? 'Summary'} · ${periodText(query)}`,
      html,
      text: plainText(html),
      csv: options.attachCsv ? { filename: csvFilename(summary.branch.name, query, 'summary'), csv: summaryCsv(summary) } : null,
      audit: { report: 'summary', branchId: query.branchId, from: query.from, to: query.to },
    }
  }
  const query = parseInput(itemSalesQuerySchema, input.query)
  const ctx = await context(db, tenantId, query, now)
  const { paid, refunded, freeDrinks } = await repo.itemSalesSnapshot(db, ctx.range)
  const all = itemSalesRows(paid, refunded)
  const { rows } = itemSalesTable(all, query)
  const categoryName = query.categoryId ? categoriesOf(all).find(c => c.id === query.categoryId)?.name ?? null : null
  const html = itemsMessage(reportContext(ctx), rows, query, categoryName, options.attachCsv, unfiltered(query) ? freeDrinks : null)
  return {
    subject: `Sales by item · ${periodText(query)}`,
    html,
    text: plainText(html),
    csv: options.attachCsv ? { filename: csvFilename(ctx.branch.name, query, 'items'), csv: itemsCsv(rows, unfiltered(query) ? freeDrinks : null) } : null,
    audit: { report: 'items', branchId: query.branchId, from: query.from, to: query.to },
  }
}

/**
 * How a promotion did (M1, D163). The caller checks the promotion is the tenant's first (the menu
 * feature owns it); this reads only the tenant's own order lines.
 */
export function promotionResults(db: Db, tenantId: string, promotionId: string): Promise<PromotionResults> {
  return repo.promotionTotals(db, tenantId, promotionId)
}
