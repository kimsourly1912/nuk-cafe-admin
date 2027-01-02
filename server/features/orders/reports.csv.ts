import type { OrderStatus, OrderType, PaymentMethod, ReturnMethod } from '#shared/contracts/orders'
import type { ItemSalesReport, ItemSalesRow, OrderHistoryRow, PaymentState, ReportSummary } from '#shared/contracts/reports'
import { localDate, localTime } from '#server/utils/weekly-windows'

export { csvFilename } from '#shared/contracts/reports'

/**
 * The download header of a file. Headers hold bytes, not Khmer letters: such a name goes encoded in
 * `filename*` (RFC 6266), which browsers prefer, with an ASCII `filename` beside it.
 */
export function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\w.-]+/g, '_')
  return `attachment; filename="${ascii}"${ascii === filename ? '' : `; filename*=UTF-8''${encodeURIComponent(filename)}`}`
}

/**
 * The reports as CSV (step 8.1b, D111): every matching row, the page's filters and order kept.
 * UTF-8 with a byte-order mark (Excel then reads Khmer and ៛ correctly), CRLF lines, RFC 4180
 * quoting, and text that a spreadsheet would run as a formula (`=`, `+`, `-`, `@`, tab, CR at the
 * start) prefixed with `'`. Money as plain decimals (`8.75`, `-14.00`) so spreadsheets can add it.
 */

/** Text (checked for formulas), a number, an exact amount (`{ amount: "8.75" }`), or empty. */
type Cell = string | number | { amount: string } | null

/** Full-width forms count too, and so does a formula after control characters. */
const FORMULA_START = /^(?:[\t\r]|\p{Cc}*[=+\-@＝＋－＠])/u

/** One cell: a number as it is; text neutralized against formulas, then quoted when needed. */
export function csvCell(value: Cell): string {
  if (value === null) return ''
  if (typeof value === 'number') return String(value)
  if (typeof value === 'object') return value.amount
  const text = FORMULA_START.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function toCsv(header: string[], rows: Cell[][]): string {
  return `\uFEFF${[header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n')}\r\n`
}

/** Cents as an exact decimal, no floating point: 875 → "8.75", -1400 → "-14.00". */
export function moneyText(minor: number): string {
  const sign = minor < 0 ? '-' : ''
  const abs = Math.abs(minor)
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

const amount = (minor: number): Cell => ({ amount: moneyText(minor) })

/** "2026-09-30 09:02" in the branch's zone. */
export function localStamp(iso: string, timeZone: string): string {
  const at = new Date(iso)
  const minute = localTime(at, timeZone).minute
  return `${localDate(at, timeZone)} ${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
}

export const METHOD_LABELS: Record<PaymentMethod, string> = { cash_usd: 'Cash USD', cash_khr: 'Cash riel', khqr: 'KHQR' }
/** A CSV export as the file the browser saves (`textFileDownload`), never kept by a cache. */
export function csvDownload(file: { filename: string, csv: string }) {
  return {
    headers: { 'content-disposition': contentDisposition(file.filename), 'cache-control': 'no-store' },
    body: new File([file.csv], file.filename, { type: 'text/csv; charset=utf-8' }),
  }
}

/** How a refund went back; `null`: an older one that doesn't say. */
export const returnLabel = (method: ReturnMethod | null) => (method === null ? 'Not recorded' : { cash: 'Cash', khqr: 'KHQR' }[method])
export const PAYMENT_LABELS: Record<PaymentState, string> = { unpaid: 'Unpaid', paid: 'Paid', refunded: 'Refunded', not_paid: 'Not paid' }
export const PROGRESS_LABELS: Record<OrderStatus, string> = { awaiting_payment: 'Waiting for payment', preparing: 'Preparing', ready: 'Ready', completed: 'Completed', cancelled: 'Cancelled' }
const TYPE_LABELS: Record<OrderType, string> = { pickup: 'Pickup', dine_in: 'Dine-in' }

/** The Summary as one table: Section, Measure, Count, Amount (USD), Amount (KHR). */
export function summaryCsv(summary: ReportSummary): string {
  const rows: Cell[][] = [
    ['Report', summary.branch.name, null, null, null],
    ['Report', `Business dates ${summary.period.from} to ${summary.period.to} (04:00 to 04:00, ${summary.branch.timeZone})`, null, null, null],
    ['Report', `As of ${localStamp(summary.asOf, summary.branch.timeZone)}`, null, null, null],
    ['Sales', 'Paid sales', summary.paid.orders, amount(summary.paid.salesMinor), null],
    ['Sales', 'Average order', null, summary.paid.averageMinor === null ? null : amount(summary.paid.averageMinor), null],
    ['Sales', 'Refunds', summary.refunds.orders, amount(-summary.refunds.amountMinor), null],
    ['Sales', 'Net sales', null, amount(summary.netSalesMinor), null],
    ['Sales', 'Orders placed', summary.ordersPlaced, null, null],
    ...(summary.freeDrinks?.count ? [['Free drinks (not in sales)', 'Stamp card', summary.freeDrinks.count, amount(summary.freeDrinks.amountMinor), null] satisfies Cell[]] : []),
    ...summary.payments.map((p): Cell[] => ['Payments', METHOD_LABELS[p.method], p.orders, amount(p.amountMinor), p.amountKhr]),
    ...summary.refunds.byMethod.map((r): Cell[] => ['Refunds given back', returnLabel(r.method), r.orders, amount(-r.amountMinor), null]),
    ...summary.trend.points.map((p): Cell[] => [summary.trend.unit === 'hour' ? 'Paid sales by hour' : 'Paid sales by day', summary.trend.unit === 'hour' ? `${p.key}:00` : p.key, p.orders, amount(p.salesMinor), null]),
    ...summary.bestSellers.map((row): Cell[] => ['Best sellers', row.name, row.quantity, amount(row.salesMinor), null]),
    ['Cancelled, not paid', 'By customer', summary.cancelledUnpaid.customer, null, null],
    ['Cancelled, not paid', 'By the cafe', summary.cancelledUnpaid.cafe, null, null],
    ['Cancelled, not paid', 'Expired unpaid', summary.cancelledUnpaid.system, null, null],
  ]
  if (summary.current) {
    rows.push(
      ['Current orders (live)', 'Waiting for payment', summary.current.awaitingPayment, null, null],
      ['Current orders (live)', 'Preparing', summary.current.preparing, null, null],
      ['Current orders (live)', 'Ready', summary.current.ready, null, null],
    )
  }
  return toCsv(['Section', 'Measure', 'Count', 'Amount (USD)', 'Amount (KHR)'], rows)
}

/** `freeDrinks`: a last row with what they took off, so the columns add up to the money (D348). */
export function itemsCsv(rows: ItemSalesRow[], freeDrinks: ItemSalesReport['freeDrinks'] = null): string {
  return toCsv(
    ['Item', 'Category', 'Quantity sold', 'Paid sales (USD)', 'Refunded (USD)'],
    [
      ...rows.map((row): Cell[] => [row.name, row.categoryName, row.quantity, amount(row.salesMinor), amount(row.refundedMinor)]),
      ...(freeDrinks && (freeDrinks.paid.count || freeDrinks.refunded.count)
        ? [['Free drinks', 'Stamp card', freeDrinks.paid.count, amount(-freeDrinks.paid.amountMinor), amount(-freeDrinks.refunded.amountMinor)] satisfies Cell[]]
        : []),
    ],
  )
}

export function ordersCsv(rows: OrderHistoryRow[], timeZone: string): string {
  return toCsv(
    ['Order', 'Business date', 'Placed at', 'Type', 'Table', 'Payment', 'Method', 'Progress', 'Total (USD)', 'Free drink (USD)'],
    rows.map(row => [
      String(row.pickupNumber).padStart(3, '0'),
      row.businessDate,
      localStamp(row.placedAt, timeZone),
      TYPE_LABELS[row.orderType],
      row.tableLabel,
      PAYMENT_LABELS[row.payment.state],
      row.payment.method ? METHOD_LABELS[row.payment.method] : null,
      PROGRESS_LABELS[row.status],
      amount(row.totalMinor),
      row.freeDrinkMinor ? amount(row.freeDrinkMinor) : null,
    ]),
  )
}
