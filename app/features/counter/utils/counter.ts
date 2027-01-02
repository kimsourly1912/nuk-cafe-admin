import { formatRecordedPayment, formatRiel } from '~/utils/money'
import type { CounterOrder, CounterPayment, ExchangeRate, OrderStatus, PaymentMethod } from '#shared/contracts/orders'
import { roundUpRiel, toRiel } from '#shared/contracts/order-values'
import { ApiError } from '~/utils/api-error'
import { formatDate, formatDateTime, formatTime } from '~/utils/date-format'
import { foldText } from '~/utils/text'

/**
 * The counter's pure rules (step 6.3b, D102): the board's columns, what a card says, the change
 * to give, and what a refused command means for the screen.
 */

export type ColumnId = 'to_pay' | 'preparing' | 'ready'

export interface Column {
  id: ColumnId
  label: string
  status: OrderStatus
  /** The same color roles as the customer's order page (D100). */
  color: 'warning' | 'info' | 'success'
  /** Beside the title, so the columns differ by shape as well as color. */
  icon: string
}

export const COLUMNS: Column[] = [
  { id: 'to_pay', label: 'To pay', status: 'awaiting_payment', color: 'warning', icon: 'i-lucide-wallet' },
  { id: 'preparing', label: 'Preparing', status: 'preparing', color: 'info', icon: 'i-lucide-chef-hat' },
  { id: 'ready', label: 'Ready', status: 'ready', color: 'success', icon: 'i-lucide-bell-ring' },
]

/** "042". */
export const orderNumber = (order: Pick<CounterOrder, 'pickupNumber'>) => String(order.pickupNumber).padStart(3, '0')

/** "Pickup" or "Dine-in · Table T01". */
/** The order type, after "Counter order" for one staff made (D340). */
export const orderKindText = (order: Pick<CounterOrder, 'orderType' | 'table' | 'madeAtCounter'>) =>
  order.madeAtCounter ? `Counter order · ${orderTypeText(order)}` : orderTypeText(order)

export function orderTypeText(order: Pick<CounterOrder, 'orderType' | 'table'>): string {
  if (order.orderType !== 'dine_in' || !order.table) return 'Pickup'
  return `Dine-in · ${/^table\b/i.test(order.table.label) ? order.table.label : `Table ${order.table.label}`}`
}

/** The customer's whole name (D338): Cambodian names put the family name first, so one word fits many people. */
export const customerName = (name: string) => name.trim() || 'Customer'

/** "2 items", counting quantities. */
export function itemCount(order: Pick<CounterOrder, 'lines'>): string {
  const count = order.lines.reduce((sum, line) => sum + line.quantity, 0)
  return `${count} ${count === 1 ? 'item' : 'items'}`
}

/** How many lines carry a note: the closed items line and a phone's queue row say so (D342). */
export const noteCount = (order: Pick<CounterOrder, 'lines'>) => order.lines.filter(line => line.note).length

/** "Iced Latte, Banana Bread": each item once, in order. */
export const itemNames = (order: Pick<CounterOrder, 'lines'>) => [...new Set(order.lines.map(line => line.itemName))].join(', ')

const MINUTE = 60_000

/** "Just now", "4 min ago", "1 h 5 min ago". */
export function timeAgo(iso: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / MINUTE))
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} h ${rest} min ago` : `${hours} h ago`
}

/** Less than 5 minutes left to pay: the card says so in amber. */
export const payBySoon = (order: Pick<CounterOrder, 'paymentDueAt'>, now: number) => Date.parse(order.paymentDueAt) - now < 5 * MINUTE

/** "Last updated 10:42 AM (4 min ago)": when the queue last loaded, while refreshing fails (D149). */
export const lastUpdatedText = (iso: string, now: number) => `Last updated ${formatTime(iso)} (${timeAgo(iso, now).toLowerCase()})`

/** After this long without an update while refreshing fails, the queue warns louder (D150). */
export const QUEUE_STALE_ALERT_MS = 2 * MINUTE

/** Whether the queue has failed to refresh for `QUEUE_STALE_ALERT_MS` or more. */
export const queueLongStale = (failing: boolean, updatedAt: string | null, now: number) =>
  failing && updatedAt !== null && now - Date.parse(updatedAt) >= QUEUE_STALE_ALERT_MS

/**
 * The tab's title (D149): the orders waiting for payment, the cashier's next job, as Gmail counts
 * unread mail; "⚠" first once the queue has been out of date for 2 minutes (D150).
 */
export function queueTitle(orders: Pick<CounterOrder, 'status'>[], longStale = false): string {
  const toPay = orders.filter(order => order.status === 'awaiting_payment').length
  const title = toPay ? `(${toPay}) Queue` : 'Queue'
  return longStale ? `⚠ ${title}` : title
}

/** Orders shown as new: arrived in the last minute (after the screen's first load). */
export const NEW_FOR_MS = 60_000

export interface OrderSeen {
  firstSeen: number
  keepUntil: number
}

/**
 * Update only on a successful, complete queue snapshot. Never age out an order still on screen.
 * `madeHere`: orders this device made itself (D340), which are neither new nor announced on it.
 */
export function trackQueueOrders(previous: ReadonlyMap<string, OrderSeen> | null, orders: CounterOrder[], now: number, madeHere: ReadonlySet<string> = new Set()) {
  const history = new Map<string, OrderSeen>()
  let arrived = false
  for (const order of orders) {
    const seen = previous?.get(order.id)
    const unpaid = order.status === 'awaiting_payment'
    const isNews = previous !== null && !madeHere.has(order.id)
    if (isNews && !seen && unpaid) arrived = true
    // A briefly missing card keeps its original badge time. An unpaid order can reappear in
    // To pay only until its deadline, so suppress a second chime throughout that window.
    history.set(order.id, {
      firstSeen: seen?.firstSeen ?? (isNews ? now : 0),
      keepUntil: unpaid ? Math.max(now + NEW_FOR_MS, Date.parse(order.paymentDueAt)) : now + NEW_FOR_MS,
    })
  }
  if (previous) {
    for (const [id, seen] of previous) {
      if (!history.has(id) && seen.keepUntil > now) history.set(id, seen)
    }
  }
  return { history, arrived }
}

/** Pickup numbers restart at 04:00. Check the entire queue before filtering or splitting into tabs. */
export function repeatedNumbers(orders: Pick<CounterOrder, 'pickupNumber'>[]) {
  const seen = new Set<number>()
  const repeated = new Set<number>()
  for (const { pickupNumber } of orders) {
    if (seen.has(pickupNumber)) repeated.add(pickupNumber)
    seen.add(pickupNumber)
  }
  return repeated
}

/** Matches an order by its number ("42", "042") or the customer's name. */
export function matchesSearch(order: Pick<CounterOrder, 'pickupNumber' | 'customer'>, query: string): boolean {
  const q = foldText(query).trim()
  if (!q) return true
  if (foldText(order.customer.name).includes(q)) return true
  return /^\d+$/.test(q) && (order.pickupNumber === Number(q) || orderNumber(order).includes(q))
}

// --- Money at the counter ---

/** Quick "amount received" buttons: the next $5, $10, $20 and $50 at or above the total, three at most. */
export function usdQuickAmounts(totalMinor: number): number[] {
  const steps = [500, 1000, 2000, 5000].map(step => Math.ceil(totalMinor / step) * step)
  return [...new Set(steps)].filter(amount => amount > totalMinor).slice(0, 3)
}

/** The same in riel: the next ៛10,000, ៛50,000 and ៛100,000 (the notes customers hand over). */
export function rielQuickAmounts(totalKhr: number): number[] {
  const steps = [10_000, 20_000, 50_000, 100_000].map(step => Math.ceil(totalKhr / step) * step)
  return [...new Set(steps)].filter(amount => amount > totalKhr).slice(0, 3)
}

export type Change = { kind: 'exact' } | { kind: 'change', amount: number } | { kind: 'short', amount: number }

/** What to give back: nothing typed means the exact amount; less than the total is short. */
export function changeDue(total: number, received: number | null | undefined): Change {
  if (received == null || received === total) return { kind: 'exact' }
  return received > total ? { kind: 'change', amount: received - total } : { kind: 'short', amount: total - received }
}

/** Change as it is handed over: whole dollars and riel; `minor` is the same in cents. */
export interface DollarChange { dollars: number, riel: number, minor: number }

export type DollarsReceived
  = | { kind: 'exact' }
    | { kind: 'change', change: DollarChange }
    | { kind: 'short', amount: number, currency: 'USD' | 'KHR' }

/** `surplus` in hundredths of a riel. Riel that round up to a whole dollar are given as that dollar. */
function dollarChange(surplus: number, khrPerUsd: number): DollarChange {
  const perDollar = khrPerUsd * 100
  const dollars = Math.floor(surplus / perDollar)
  const riel = roundUpRiel(surplus - dollars * perDollar)
  const minor = Math.floor(surplus / khrPerUsd)
  return riel >= khrPerUsd ? { dollars: dollars + 1, riel: 0, minor } : { dollars, riel, minor }
}

/**
 * Cash in dollars at a riel rate (D338): what to give back without US coins, or what's short.
 * Nothing typed means the exact amount. With riel too, what the dollars don't cover is due in riel,
 * rounded up like a riel payment (`toRiel`). Whole numbers only: cents × rate is hundredths of a riel.
 */
export function dollarsReceived(options: { totalMinor: number, usdMinor: number | null, riel: number | null, khrPerUsd: number }): DollarsReceived {
  const { totalMinor, usdMinor, khrPerUsd } = options
  const riel = options.riel ?? 0
  if (usdMinor === null && !riel) return { kind: 'exact' }
  const owedMinor = totalMinor - (usdMinor ?? 0)
  if (owedMinor > 0) {
    if (!riel) return { kind: 'short', amount: owedMinor, currency: 'USD' }
    const over = riel - toRiel(owedMinor, khrPerUsd)
    if (over < 0) return { kind: 'short', amount: -over, currency: 'KHR' }
    return over ? { kind: 'change', change: dollarChange(over * 100, khrPerUsd) } : { kind: 'exact' }
  }
  const surplus = -owedMinor * khrPerUsd + riel * 100
  return surplus ? { kind: 'change', change: dollarChange(surplus, khrPerUsd) } : { kind: 'exact' }
}

/** "$1 + ៛3,100", "$2" or "៛3,100". */
export function dollarChangeText(change: DollarChange): string {
  const dollars = change.dollars ? `$${change.dollars.toLocaleString('en-US')}` : ''
  const riel = change.riel ? formatRiel(change.riel) : ''
  return [dollars, riel].filter(Boolean).join(' + ')
}

/** "rate set 10:20 AM by Sophea Keo"; with its date when that wasn't today, on the branch's clock. */
export function rateSetText(rate: Pick<ExchangeRate, 'effectiveFrom' | 'setBy'>, now: number, timeZone?: string): string {
  const today = formatDate(rate.effectiveFrom, { timeZone }) === formatDate(now, { timeZone })
  const at = today ? formatTime(rate.effectiveFrom, { timeZone }) : formatDateTime(rate.effectiveFrom, { timeZone })
  return `rate set ${at} by ${rate.setBy.name}`
}

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash_usd: 'Cash USD',
  cash_khr: 'Cash riel',
  khqr: 'KHQR',
}

/** "Paid 10:20 AM by Sophea · Cash riel ៛29,800". */
export function paymentText(payment: CounterPayment): string {
  const amount = formatRecordedPayment(payment)
  return `Paid ${formatTime(payment.collectedAt)} by ${payment.collectedBy.name} · ${PAYMENT_METHOD_LABELS[payment.method]} ${amount}`
}

/**
 * What a refused payment or cancellation means for the panel:
 * - `changed`: someone else moved the order on (or the rate changed); reload shows it as it is;
 * - `expired`: the 30 minutes to pay are over;
 * - `retry`: no answer, or the server failed: Try again sends the same key (never a second payment);
 * - `other`: the server's message (a validation or permission problem).
 */
export type CommandFailure = 'changed' | 'expired' | 'retry' | 'other'

export function commandFailure(error: unknown, action: 'payment' | 'cancellation'): { kind: CommandFailure, message: string } {
  const apiError = ApiError.from(error)
  switch (apiError.code) {
    case 'ORDER_CHANGED':
    case 'EXCHANGE_RATE_CHANGED':
    case 'NO_EXCHANGE_RATE':
    case 'ORDER_NOT_CANCELLABLE':
      return { kind: 'changed', message: apiError.message }
    case 'PAYMENT_EXPIRED':
      return { kind: 'expired', message: apiError.message }
  }
  // `unknown`: an answer nobody could read, so it may have been saved too.
  if (apiError.retryable || apiError.kind === 'unknown') {
    return { kind: 'retry', message: `We couldn't confirm the ${action}. Try again: it won't be recorded twice.` }
  }
  return { kind: 'other', message: apiError.message }
}

/**
 * Whether a refusal settles an earlier try whose answer was lost. The server looks the key up before
 * it checks the order, so an answer about the order means that try saved nothing. Any other refusal
 * (too many requests, no access now) came before that, and says nothing about it.
 */
export function settlesEarlierTry(error: unknown): boolean {
  const { kind } = commandFailure(error, 'payment')
  return kind === 'changed' || kind === 'expired' || ApiError.from(error).code === 'OWN_ORDER_PAYMENT'
}
