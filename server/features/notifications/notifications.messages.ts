import type { WeeklyWindow } from '#shared/contracts/common'
import { MINUTES_PER_DAY } from '#shared/contracts/common'
import type { NotificationKind } from '#shared/contracts/notifications'
import { BAKONG_TOKEN_WARNING_DAYS, BUSINESS_DAY_START_MINUTE } from '#shared/contracts/orders'
import { DELETED_ACCOUNT_NAME } from '#server/features/identity'
import type { KhqrReviewAlert, OrderAlert } from '#server/features/orders'
import { addDays, zonedInstant } from '#server/utils/weekly-windows'
import { clipText, escapeHtml, MESSAGE_MAX_LENGTH, visibleLength } from './notifications.rules'
import type { StoredMessage } from './notifications.schema'

/**
 * Pure rules of the alerts and the closing summary (step 8.1d, D113): what a message says, and
 * when a business day closes. Messages carry the customer's first name only (R3).
 */

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const money = (minor: number) => usd.format(minor / 100)
const riel = (amount: number) => `៛${amount.toLocaleString('en-US')}`
const METHODS = { cash_usd: 'Cash USD', cash_khr: 'Cash riel', khqr: 'KHQR' } as const

/** "#042": pickup numbers restart every business day. */
/** What failed, for a server error alert (step 10.4, D119): never the error's own text. */
export interface ServerErrorInfo {
  method: string
  /** The path without its query. */
  path: string
  status: number
  requestId: string | null
}

/**
 * The route a failing request belongs to: ids (any segment with a digit and 8+ characters) become
 * `{id}`, so one broken page is one alert, whichever order or item it was.
 */
export const routeOf = (path: string) => path.split('?')[0]!.split('/').map(part => (/\d/.test(part) && part.length >= 8 ? '{id}' : part)).join('/')

/**
 * "⚠️ Server error · POST /api/shop/orders/{id}/cancel · 500 · request …". The error's text stays in
 * Workers Logs (it can hold internal details or someone's data); the request id finds it there.
 */
export function serverErrorMessage(info: ServerErrorInfo, windowMinutes: number): StoredMessage {
  const lines = [
    '⚠️ <b>Server error</b>',
    `<code>${escapeHtml(`${info.method} ${routeOf(info.path)}`)}</code>`,
    `${info.status}${info.requestId ? ` · request <code>${escapeHtml(info.requestId)}</code>` : ''}`,
    '',
    `Find it in Workers Logs by the request id. The same page failing again in the next ${windowMinutes} minutes isn't sent again.`,
  ]
  return { html: lines.join('\n') }
}

/// --- The Bakong token's reminders (step 10.16, D132) ---

const DAY = 24 * 60 * 60_000
/** The reminders before the token stops working (days left), and one on the day (0). */
export const BAKONG_TOKEN_REMINDER_DAYS = [BAKONG_TOKEN_WARNING_DAYS, 7, 3, 1, 0] as const

/** Whole days until `expiresAt`, counted up: 13.2 days left is 14; 0 or less once it has passed. */
export const daysUntil = (expiresAt: Date, now: Date) => Math.ceil((expiresAt.getTime() - now.getTime()) / DAY)

/**
 * The reminder due now: the smallest of `BAKONG_TOKEN_REMINDER_DAYS` at or above the days left (so a
 * server that was down on day 7 still sends the 7-day one on day 6), 0 once it has expired, `null`
 * while more than 14 days are left. Each is sent once per token (the dedupe key names both).
 */
export function bakongReminderStage(expiresAt: Date, now: Date): number | null {
  const left = daysUntil(expiresAt, now)
  if (left <= 0) return 0
  const stages = BAKONG_TOKEN_REMINDER_DAYS.filter(days => days > 0 && left <= days)
  return stages.length ? Math.min(...stages) : null
}

/** "🔑 The Bakong token expires in 7 days (21 Dec 2026)", or "has expired", with what to do. */
export function bakongTokenMessage(expiresAt: Date, now: Date, cafeUrl?: string): StoredMessage {
  const left = daysUntil(expiresAt, now)
  const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Phnom_Penh' }).format(expiresAt)
  const lines = left > 0
    ? [
        `🔑 <b>The Bakong token expires in ${left} ${left === 1 ? 'day' : 'days'}</b> (${date})`,
        '',
        'After that the counter can\'t check KHQR payments with Bakong; cashiers confirm them by hand. Get a new token from Bakong\'s developer portal and replace it on Payments, then press Test connection.',
      ]
    : [
        `🔑 <b>The Bakong token has expired</b> (${date})`,
        '',
        'The counter can\'t check KHQR payments with Bakong: cashiers confirm them by hand. Get a new token from Bakong\'s developer portal and replace it on Payments, then press Test connection.',
      ]
  const button = cafeUrl?.startsWith('https://') ? { text: 'Open Payments', url: `${cafeUrl}/admin/payments` } : undefined
  return { html: lines.join('\n'), button }
}

// --- Platform support opened (D193) ---

export interface SupportOpenedInfo {
  /** Who from the platform team; `null` when the account can't be found. */
  name: string | null
  /** When the visit ends. */
  expiresAt: Date
}

/** "Someone from the platform team opened your cafe", to the chats that get operational alerts. */
export function supportOpenedMessage(info: SupportOpenedInfo, cafeUrl?: string): StoredMessage {
  const until = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Phnom_Penh' }).format(info.expiresAt)
  const lines = [
    '🛟 <b>Platform support opened your cafe</b>',
    `${escapeHtml(info.name ?? 'Someone from the platform team')} is looking at your admin, read-only, until ${until}.`,
    '',
    'You allowed this in Platform support. Open it to see who looked, or end it now.',
  ]
  const button = cafeUrl?.startsWith('https://') ? { text: 'Open Platform support', url: `${cafeUrl}/admin/support` } : undefined
  return { html: lines.join('\n'), button }
}

export const orderNumber = (pickupNumber: number) => `#${String(pickupNumber).padStart(3, '0')}`

// --- A KHQR payment to review (D298) ---

const REVIEW_REASONS: Record<KhqrReviewAlert['reason'], string> = {
  paid_otherwise: 'Paid twice: the order was already paid another way.',
  order_cancelled: 'Paid after the order was cancelled.',
  amount_mismatch: 'Paid a different amount than the QR asked.',
}
const khqrMoney = (paid: KhqrReviewAlert['received']) => (paid.currency === 'USD' ? money(paid.amount) : riel(paid.amount))

/**
 * Tells the owners' chats that Bakong confirmed a KHQR payment the order couldn't take. Order number,
 * branch and amounts only: no customer, no bank reference (Payments shows those to the owners).
 */
export function khqrReviewMessage(alert: KhqrReviewAlert, cafeUrl?: string): StoredMessage {
  const lines = [
    `💸 <b>A KHQR payment needs your review</b> · Order ${orderNumber(alert.pickupNumber)} · ${escapeHtml(alert.branchName)}`,
    REVIEW_REASONS[alert.reason],
    alert.reason === 'amount_mismatch'
      ? `${khqrMoney(alert.received)} arrived; the QR asked ${khqrMoney(alert.expected)}.`
      : `${khqrMoney(alert.received)} arrived.`,
    alert.foundByCounter ? 'Found by the counter\'s check.' : 'Found by the automatic check.',
    '',
    'Give the money back to the customer, then record it on Payments. Nothing was sent back automatically.',
  ]
  const button = cafeUrl?.startsWith('https://') ? { text: 'Open Payments', url: `${cafeUrl}/admin/payments` } : undefined
  return { html: lines.join('\n'), button }
}

/**
 * Telegram only accepts buttons with a public https address: none on a local machine (R2's
 * "Open order" opens the order in the counter app). `cafeUrl`: the cafe's address on the site
 * (`https://…/c/<slug>`, D141).
 */
export function openOrderButton(cafeUrl: string | undefined, alert: Pick<OrderAlert, 'branch' | 'orderId'>): StoredMessage['button'] {
  if (!cafeUrl?.startsWith('https://')) return undefined
  return { text: 'Open order', url: `${cafeUrl}/counter/${encodeURIComponent(alert.branch.id)}?order=${encodeURIComponent(alert.orderId)}` }
}

/** Longer than a checkout takes; an account's name has no limit of its own. */
const CUSTOMER_NAME_MAX = 60

/** "Pickup · Sokha", "Dine-in · T4 · Sokha"; without a name "Pickup", "Dine-in · T4" (D345). Keep this prefix in sync with alert name erasure. */
function who(alert: OrderAlert) {
  const type = alert.orderType === 'dine_in' ? `Dine-in${alert.tableLabel ? ` · ${alert.tableLabel}` : ''}` : 'Pickup'
  return alert.customerFirstName ? `${type} · ${clipText(alert.customerFirstName, CUSTOMER_NAME_MAX)}` : type
}

/** What an order too long for one message keeps of each line's texts. */
const SHORT_LINE = { itemName: 80, detail: 60, note: 60 }

/** One line of the order: "2 × Iced Latte (Large · Oat milk)", its note under it. */
function orderLine(line: OrderAlert['lines'][number]): string[] {
  return [
    `${line.quantity} × ${escapeHtml(line.itemName)}${line.detail ? ` (${escapeHtml(line.detail)})` : ''}`,
    ...(line.note ? [`   ↳ <i>${escapeHtml(line.note)}</i>`] : []),
  ]
}

/**
 * The new-order alert: the order's note near the top, the lines with their options (each note from
 * before D345 under its own line), the total. An order too long for one message has its lines' notes shortened, then its lines, then the last lines left
 * out and counted; the rest always stays.
 */
export function newOrderMessage(alert: OrderAlert, cafeUrl?: string): StoredMessage {
  const button = openOrderButton(cafeUrl, alert)
  const shortNotes = alert.lines.map(line => ({ ...line, note: line.note && clipText(line.note, SHORT_LINE.note) }))
  const shortLines = shortNotes.map(line => ({ ...line, itemName: clipText(line.itemName, SHORT_LINE.itemName), detail: clipText(line.detail, SHORT_LINE.detail) }))
  // A saved alert gets the longer "Deleted account" in place of the name when the account is deleted.
  const max = MESSAGE_MAX_LENGTH - (alert.customerFirstName ? Math.max(0, DELETED_ACCOUNT_NAME.length - alert.customerFirstName.length) : 0)
  for (const lines of [alert.lines, shortNotes, shortLines]) {
    const html = newOrderHtml(alert, lines)
    if (visibleLength(html) <= max) return { html, button }
  }
  let shown = shortLines.length - 1
  while (shown > 0 && visibleLength(newOrderHtml(alert, shortLines.slice(0, shown))) > max) shown--
  return { html: newOrderHtml(alert, shortLines.slice(0, shown)), button }
}

function newOrderHtml(alert: OrderAlert, shown: OrderAlert['lines']): string {
  const leftOut = alert.lines.length - shown.length
  return [
    `🧾 <b>${alert.madeAtCounter ? 'Counter' : 'New'} order ${orderNumber(alert.pickupNumber)} · ${escapeHtml(alert.branch.name)}</b>`,
    escapeHtml(who(alert)),
    ...(alert.note ? [`📝 <i>${escapeHtml(alert.note)}</i>`] : []),
    '',
    ...shown.flatMap(orderLine),
    ...(leftOut ? [`+ ${leftOut} more ${leftOut === 1 ? 'line' : 'lines'}, open the order`] : []),
    '',
    ...(alert.freeDrinkMinor ? [`Free drink −${money(alert.freeDrinkMinor)}`] : []),
    `Total <b>${money(alert.totalMinor)}</b>`,
    '⏳ Waiting for payment. Preparation starts after payment.',
  ].join('\n')
}

/** The payment alert: who paid how much, how; preparation starts. */
export function paymentMessage(alert: OrderAlert, cafeUrl?: string): StoredMessage {
  const payment = alert.payment
  const paid = payment
    ? `${METHODS[payment.method]} ${payment.method === 'cash_khr' && payment.amountKhr !== null ? riel(payment.amountKhr) : money(payment.amountMinor)}`
    : money(alert.totalMinor)
  return {
    html: [
      `✅ <b>Paid${alert.madeAtCounter ? ' · Counter order' : ''} ${orderNumber(alert.pickupNumber)} · ${escapeHtml(alert.branch.name)}</b>`,
      `${escapeHtml(who(alert))} · ${paid}`,
      'Preparation can start.',
    ].join('\n'),
    button: openOrderButton(cafeUrl, alert),
  }
}

export const alertSubject = (kind: Extract<NotificationKind, 'new_order' | 'payment'>, alert: Pick<OrderAlert, 'pickupNumber' | 'madeAtCounter'>) =>
  `${kind === 'payment' ? 'Paid' : alert.madeAtCounter ? 'Counter order' : 'New order'} ${orderNumber(alert.pickupNumber)}`

/** ISO weekday of a `YYYY-MM-DD` date: 1 = Monday … 7 = Sunday. */
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() || 7

/**
 * When business date `date` closes (D113): the end of its last opening window, in the branch's zone.
 * A business day runs 04:00 to 04:00. A window that opens from 04:00 on is its own day's to its end,
 * even past the next 04:00. One that opens before 04:00 is split there: until 04:00 it's the day
 * before's, and what's left is its own day's (open 24 hours, the day before ends at 04:00, not at
 * the next midnight). `null`: no window, a closed day, and no closing summary (R4).
 */
export function closingInstant(windows: WeeklyWindow[], date: string, timeZone: string): Date | null {
  const next = addDays(date, 1)
  let last: Date | null = null
  for (const window of windows) {
    // Minutes from the window's own midnight: past 24:00 when it ends the next day.
    const end = window.endMinute > window.startMinute ? window.endMinute : window.endMinute + MINUTES_PER_DAY
    const ends: Date[] = []
    if (window.weekday === weekdayOf(date) && end > BUSINESS_DAY_START_MINUTE) ends.push(zonedInstant(date, end, timeZone))
    if (window.weekday === weekdayOf(next) && window.startMinute < BUSINESS_DAY_START_MINUTE) ends.push(zonedInstant(next, Math.min(end, BUSINESS_DAY_START_MINUTE), timeZone))
    for (const at of ends) if (!last || at > last) last = at
  }
  return last
}

/** How long after closing the summary goes: the last orders are usually finished by then. */
export const CLOSING_SUMMARY_DELAY_MINUTES = 30
/** A summary not sent within this long of its time (the server was down) isn't sent late. */
export const CLOSING_SUMMARY_WINDOW_HOURS = 12

// --- For customers (D157) ---

/** "042", as the customer's order page shows it. */
const customerNumber = (pickupNumber: number) => String(pickupNumber).padStart(3, '0')

/** The bot's answer when a customer's link worked: what they'll get, and from whom. */
export function orderReadySubscribedText(cafeName: string, pickupNumber: number): string {
  return `Done. ${cafeName} will message you here when order ${customerNumber(pickupNumber)} is ready.`
}

/**
 * "Your order 042 is ready": to the customer's own chat, so only what they need: the number, where
 * to collect it, and a button back to the order (only with a public https address).
 */
export function orderReadyMessage(cafeName: string, alert: Pick<OrderAlert, 'orderId' | 'pickupNumber' | 'branch'>, cafeUrl?: string): StoredMessage {
  return {
    html: [
      `✅ <b>Your order ${customerNumber(alert.pickupNumber)} is ready</b>`,
      `Collect it at the counter · ${escapeHtml(cafeName)}, ${escapeHtml(alert.branch.name)}`,
    ].join('\n'),
    button: cafeUrl?.startsWith('https://') ? { text: 'View order', url: `${cafeUrl}/orders/${encodeURIComponent(alert.orderId)}` } : undefined,
  }
}
