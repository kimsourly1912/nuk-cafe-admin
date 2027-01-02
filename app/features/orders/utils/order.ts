import { formatMinor, formatRecordedPayment } from '~/utils/money'
import type { CancelReason, Order, OrderStatus, OrderSummary } from '#shared/contracts/orders'
import { IN_PROGRESS_STATUSES } from '#shared/contracts/order-values'
import { formatDate, formatShortDate, formatShortDateTime, formatTime } from '~/utils/date-format'
import { pluralize } from '~/utils/text'

/** The customer's orders (step 6.2b, D100; tracking, step 6.5b, D114). */

/** "042": pickup numbers are shown with three digits (owner, 2026-09-29). */
export const formatPickupNumber = (n: number) => String(n).padStart(3, '0')

type BadgeColor = 'warning' | 'info' | 'success' | 'neutral'

/**
 * The badge for a status: its words and its color role (the 6.5 review): a cancelled order is
 * neutral, not red: it's a final state, not the customer's error.
 */
export function statusBadge(status: OrderStatus): { label: string, color: BadgeColor, icon: string } {
  switch (status) {
    case 'awaiting_payment': return { label: 'Pay at the counter', color: 'warning', icon: 'i-lucide-clock' }
    case 'preparing': return { label: 'Preparing', color: 'info', icon: 'i-lucide-coffee' }
    case 'ready': return { label: 'Ready', color: 'success', icon: 'i-lucide-bell-ring' }
    case 'completed': return { label: 'Completed', color: 'success', icon: 'i-lucide-circle-check' }
    case 'cancelled': return { label: 'Cancelled', color: 'neutral', icon: 'i-lucide-circle-x' }
  }
}

/** Still moving: waiting for payment, preparing or ready. The page keeps refreshing these. */
export const isInProgress = (status: OrderStatus) => (IN_PROGRESS_STATUSES as readonly OrderStatus[]).includes(status)

/** "Table T01" for a label "T01"; a label that already says "Table 4" stays as it is. */
export const tableName = (label: string) => (/^table\b/i.test(label) ? label : `Table ${label}`)

/** "Pickup" or "Table T01". */
export const orderTypeText = (order: Pick<Order, 'orderType' | 'table'>) =>
  (order.orderType === 'dine_in' && order.table ? tableName(order.table.label) : 'Pickup')

/** The voucher's one sentence for now (D343, D345). Every order is collected at the counter (D106). */
export function orderSentence(order: Pick<Order, 'status' | 'totalMinor' | 'completedAt' | 'cancellation' | 'payment'>, timeIsUp: boolean): string {
  switch (order.status) {
    case 'awaiting_payment':
      if (timeIsUp) return 'Time is up'
      // A free drink can leave nothing to pay (D348); the cashier still confirms it.
      return order.totalMinor ? `Pay ${formatMinor(order.totalMinor)} at the counter` : 'Nothing to pay. Show this number at the counter'
    case 'preparing': return 'We are making your order'
    case 'ready': return 'Ready. Show this number at the counter'
    case 'completed': return order.completedAt ? `Picked up at ${formatTime(order.completedAt)}` : 'Picked up'
    case 'cancelled': return cancellationText(order).title
  }
}

export interface TrackerStep {
  label: string
  icon: string
  state: 'done' | 'current' | 'upcoming'
}

/** Per status: how many steps are done, and which one is current (-1: none). */
const PROGRESS: Record<OrderStatus, readonly [done: number, current: number]> = {
  awaiting_payment: [0, 0],
  preparing: [1, 1],
  ready: [2, 2],
  completed: [4, -1],
  cancelled: [0, -1],
}

/**
 * The four steps (Pay, then Paid → Preparing → Ready → Picked up). "Current" is the step the order is
 * at; a cancelled order has no tracker (the review: four empty circles look like it's starting).
 */
export function trackerSteps(order: Pick<Order, 'status'>): TrackerStep[] {
  const [done, current] = PROGRESS[order.status]
  const steps = [
    { label: done ? 'Paid' : 'Pay', icon: 'i-lucide-banknote' },
    { label: 'Preparing', icon: 'i-lucide-coffee' },
    { label: 'Ready', icon: 'i-lucide-bell' },
    { label: 'Picked up', icon: 'i-lucide-shopping-bag' },
  ]
  return steps.map((step, index) => ({
    ...step,
    state: index < done ? 'done' : index === current ? 'current' : 'upcoming',
  }))
}

export interface Countdown {
  /** Whole minutes left, rounded up ("1 min left" until it's over). */
  minutes: number
  /** The last 5 minutes: shown in red. */
  urgent: boolean
  /** Past the time: the expiry task (D104) cancels it within a minute. */
  over: boolean
}

/** Time left to pay, from this device's clock (the server's expiry decides). */
export function countdown(paymentDueAt: string, now: number): Countdown {
  const ms = Date.parse(paymentDueAt) - now
  const minutes = Math.max(0, Math.ceil(ms / 60_000))
  return { minutes, urgent: minutes <= 5, over: ms <= 0 }
}

const REASON_TEXT: Record<CancelReason, string> = {
  customer_changed_mind: 'the customer changed their mind',
  item_unavailable: 'item unavailable',
  other: 'other reasons',
}

/**
 * Why it was cancelled, in the customer's words (the review): not paid in time, by them, or by the
 * cafe with its reason code (never the staff's own note, D106), and the money returned, if any.
 */
export function cancellationText(order: Pick<Order, 'cancellation' | 'payment' | 'totalMinor'>): { title: string, detail: string | null } {
  const by = order.cancellation?.by ?? 'cafe'
  const title = by === 'system'
    ? 'Not paid within 30 minutes'
    : by === 'customer'
      ? 'You cancelled this order'
      : `Cancelled by the cafe: ${REASON_TEXT[order.cancellation?.reason ?? 'other']}.`
  const payment = order.payment
  const returned = payment?.returnMethod && payment.amountMinor
    ? `${formatRecordedPayment(payment)} returned ${payment.returnMethod === 'cash' ? 'in cash' : 'by KHQR'}.`
    : null
  return { title, detail: returned }
}

/**
 * The owner's refund of a completed order (D233, D234): it stays completed, so the page says the
 * money went back, the full payment (in riel when paid in riel, like the owner's dialog), how, and
 * when (up to 30 days later, so with its day). Never the owner's note (D106). `null` otherwise: a
 * cancelled order says it in `cancellationText`.
 */
export function refundText(order: Pick<Order, 'status' | 'payment'>): { title: string, detail: string } | null {
  const payment = order.payment
  if (order.status !== 'completed' || !payment?.returnMethod || !payment.returnedAt) return null
  const amount = formatRecordedPayment(payment)
  return {
    title: payment.amountMinor ? `${amount} refunded ${payment.returnMethod === 'cash' ? 'in cash' : 'by KHQR'}` : 'Order refunded',
    detail: `The cafe ${payment.amountMinor ? 'returned your payment' : 'refunded it'} on ${formatShortDateTime(payment.returnedAt)}.`,
  }
}

const dayKey = (time: number) => new Date(time).toDateString()

/** "Today 10:15 AM", "Yesterday", "28 Sep" (and the year when it isn't this year). */
export function placedText(placedAt: string, now: number): string {
  const time = Date.parse(placedAt)
  if (dayKey(time) === dayKey(now)) return `Today ${formatTime(placedAt)}`
  if (dayKey(time) === dayKey(now - 86_400_000)) return 'Yesterday'
  const sameYear = new Date(time).getFullYear() === new Date(now).getFullYear()
  return sameYear ? formatShortDate(time) : formatDate(time)
}

/** What a past order was (D341): "Iced latte, Croissant +2 more"; its count when no name came with it. */
export function itemNamesText(order: Pick<OrderSummary, 'itemCount' | 'itemNames'>): string {
  const names = order.itemNames ?? []
  if (!names.length) return itemsText(order.itemCount)
  const rest = names.length - 2
  return `${names.slice(0, 2).join(', ')}${rest > 0 ? ` +${rest} more` : ''}`
}

/** "1 item", "3 items". */
export const itemsText = (count: number) => pluralize(count, ['item', 'items'])

/** The menu's order bar (the review): one order by its number, several as a count. */
export function orderBarText(orders: Pick<OrderSummary, 'pickupNumber' | 'status'>[]): { text: string, ready: boolean } | null {
  if (!orders.length) return null
  if (orders.length > 1) {
    const ready = orders.some(o => o.status === 'ready')
    return { text: ready ? `${orders.length} orders in progress · one is ready` : `${orders.length} orders in progress`, ready }
  }
  const order = orders[0]!
  const number = formatPickupNumber(order.pickupNumber)
  if (order.status === 'ready') return { text: `Order ${number} is ready`, ready: true }
  return { text: `Order ${number} · ${statusBadge(order.status).label}`, ready: false }
}
