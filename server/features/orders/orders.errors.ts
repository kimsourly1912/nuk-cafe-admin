import type { OrderStatus } from '#shared/contracts/orders'
import { REPORT_PREVIEW_CHANGED } from '#shared/contracts/notifications'
import { MAX_UNPAID_ORDERS } from '#shared/contracts/orders'
import { BRANCH_LOCKED } from '#shared/contracts/plans'
import { apiError, ErrorCodes, notFound, versionConflict } from '#server/utils/errors'

/** Error codes of placing and reading orders (step 6.2, D99). */
export const OrderErrorCodes = {
  /** The branch is closed, or it's past last orders: the message says which. */
  ORDERING_CLOSED: 'ORDERING_CLOSED',
  /** A line can't be ordered now (sold out, gone, a rule unmet): ask for a new quote. */
  ORDER_NOT_ORDERABLE: 'ORDER_NOT_ORDERABLE',
  /** The total differs from the one the page showed. */
  PRICES_CHANGED: 'PRICES_CHANGED',
  TOO_MANY_UNPAID_ORDERS: 'TOO_MANY_UNPAID_ORDERS',
  /** The branch has as many unpaid orders without a confirmed email as it takes (D327, D333): a guest's refusal, then an account's. */
  GUEST_ORDERS_FULL: 'GUEST_ORDERS_FULL',
  EMAIL_NOT_CONFIRMED: 'EMAIL_NOT_CONFIRMED',
  /** The customer's online orders or cancellations of the day are used up (D325). */
  DAILY_LIMIT_REACHED: 'DAILY_LIMIT_REACHED',
  TABLE_UNAVAILABLE: 'TABLE_UNAVAILABLE',
  /** The counter (6.3, D101): the order moved on (or was cancelled) since the screen read it. */
  ORDER_CHANGED: 'ORDER_CHANGED',
  /** Its 30 minutes to pay are over: the expiry task cancels it (6.6). */
  PAYMENT_EXPIRED: 'PAYMENT_EXPIRED',
  /** Ready or completed: only the owner's refund undoes it (Q36, D233). */
  ORDER_NOT_CANCELLABLE: 'ORDER_NOT_CANCELLABLE',
  /** An owner's refund (D233) of an order that isn't ready or completed and paid, or already refunded. */
  ORDER_NOT_REFUNDABLE: 'ORDER_NOT_REFUNDABLE',
  /** Paid more than REFUND_DAYS ago (D233). */
  REFUND_TOO_LATE: 'REFUND_TOO_LATE',
  /** Cash in riel with no rate set by an admin. */
  NOTHING_TO_PAY: 'NOTHING_TO_PAY',
  NO_EXCHANGE_RATE: 'NO_EXCHANGE_RATE',
  /** The riel rate changed since the screen showed the amount. */
  EXCHANGE_RATE_CHANGED: 'EXCHANGE_RATE_CHANGED',
  /** KHQR at the counter (10.15, D130): an admin hasn't set it up, it's off, or not in that currency. */
  KHQR_NOT_SET_UP: 'KHQR_NOT_SET_UP',
  /** The server can't store a Bakong token: no NUXT_BAKONG_ENCRYPTION_KEY (D148). */
  BAKONG_KEY_MISSING: 'BAKONG_KEY_MISSING',
  /** A payment named a QR made for another order. */
  KHQR_CHARGE_INVALID: 'KHQR_CHARGE_INVALID',
  /** Staff taking the payment of their own order by hand (docs/server/security.md → Identity). */
  OWN_ORDER_PAYMENT: 'OWN_ORDER_PAYMENT',
  /** Adding a guest's orders to an account (D317): answered already, or the guest's session ended. */
  GUEST_ORDERS_GONE: 'GUEST_ORDERS_GONE',
} as const

export const orderingClosed = (message: string) => apiError(409, OrderErrorCodes.ORDERING_CLOSED, message)

/** The branch is over the cafe's plan (D328). The customer reads only that it takes no online orders. */
export const onlineOrdersOff = (message: string) => apiError(409, BRANCH_LOCKED, message)

export const orderNotOrderable = () =>
  apiError(409, OrderErrorCodes.ORDER_NOT_ORDERABLE, 'Something in your order can\'t be ordered right now. Check your order and try again.')

export const pricesChanged = () =>
  apiError(409, OrderErrorCodes.PRICES_CHANGED, 'Prices have changed since you checked. Check the new total and place your order again.')

export const tooManyUnpaidOrders = () =>
  apiError(409, OrderErrorCodes.TOO_MANY_UNPAID_ORDERS, `Pay for your waiting order first: you can have ${MAX_UNPAID_ORDERS} unpaid orders at a time.`)

export const guestOrdersFull = () =>
  apiError(409, OrderErrorCodes.GUEST_ORDERS_FULL, 'This branch has many unpaid orders waiting right now. Sign in with a confirmed email to place yours, or order at the counter.')

/** The same limit, for an account whose email isn't confirmed yet (D333). */
export const emailNotConfirmed = () =>
  apiError(409, OrderErrorCodes.EMAIL_NOT_CONFIRMED, 'This branch has many unpaid orders waiting right now. Confirm your email to place yours, or order at the counter.')

/** 429 without `Retry-After`: waiting a minute doesn't help, midnight does. */
export const dailyOrdersReached = () =>
  apiError(429, OrderErrorCodes.DAILY_LIMIT_REACHED, 'You\'ve reached today\'s limit for online orders at this cafe. It resets at midnight. The counter can still help you.')

export const dailyCancelsReached = () =>
  apiError(429, OrderErrorCodes.DAILY_LIMIT_REACHED, 'You\'ve reached today\'s limit for cancelling orders at this cafe. It resets at midnight. The counter can still cancel this order for you.')

export const tableUnavailable = () =>
  apiError(409, OrderErrorCodes.TABLE_UNAVAILABLE, 'This table\'s QR code doesn\'t work anymore. Switch to pickup to order.')

/** The same at the counter, where the table was picked from a list (D340). */
export const counterTableUnavailable = () =>
  apiError(409, OrderErrorCodes.TABLE_UNAVAILABLE, 'This table can\'t be used any more. Choose another table or pickup.')

export const guestOrdersGone = () =>
  apiError(409, OrderErrorCodes.GUEST_ORDERS_GONE, 'The orders from this device can\'t be added any more. Check Your orders.')

/** Unknown, or someone else's: the same answer, so ids reveal nothing. */
export const orderNotFound = () => notFound('This order')

const statusWords: Record<OrderStatus, string> = {
  awaiting_payment: 'waiting for payment',
  preparing: 'paid and being prepared',
  ready: 'ready',
  completed: 'completed',
  cancelled: 'cancelled',
}

/** "Order 042 changed meanwhile: it's paid and being prepared now." The screen reloads it. */
export const orderChanged = (pickupNumber: number, status: OrderStatus) =>
  apiError(409, OrderErrorCodes.ORDER_CHANGED, `Order ${String(pickupNumber).padStart(3, '0')} changed meanwhile: it's ${statusWords[status]} now.`)

/** A QR snapshot changed; do not describe its earlier order status as the current one. */
export const khqrGenerationChanged = (pickupNumber: number) =>
  apiError(409, OrderErrorCodes.ORDER_CHANGED, `The payment QR for order ${String(pickupNumber).padStart(3, '0')} changed meanwhile. Reload the order and try again.`)

export const paymentExpired = () =>
  apiError(409, OrderErrorCodes.PAYMENT_EXPIRED, 'The 30 minutes to pay are over, so this order is cancelled. The customer can place a new one.')

export const orderNotCancellable = () =>
  apiError(409, OrderErrorCodes.ORDER_NOT_CANCELLABLE, 'A ready or completed order can\'t be cancelled at the counter. The cafe\'s owner can refund it in Reports → Orders.')

/** Why an owner can't refund this order (D233): the counter cancels before ready; once only. */
export function orderNotRefundable(status: OrderStatus, refunded: boolean, pickupNumber: number) {
  const which = `Order ${String(pickupNumber).padStart(3, '0')}`
  if (refunded) return apiError(409, OrderErrorCodes.ORDER_NOT_REFUNDABLE, `${which} is already refunded.`)
  if (status === 'cancelled') return apiError(409, OrderErrorCodes.ORDER_NOT_REFUNDABLE, `${which} is cancelled: there's nothing to refund.`)
  if (status === 'awaiting_payment') return apiError(409, OrderErrorCodes.ORDER_NOT_REFUNDABLE, `${which} isn't paid: there's nothing to refund.`)
  return apiError(409, OrderErrorCodes.ORDER_NOT_REFUNDABLE, `${which} is being prepared: cancel it at the counter, saying how the money went back.`)
}

export const refundTooLate = (days: number) =>
  apiError(409, OrderErrorCodes.REFUND_TOO_LATE, `This order was paid more than ${days} days ago, so it can't be refunded here.`)

export const reportPreviewChanged = () =>
  apiError(409, REPORT_PREVIEW_CHANGED, 'The report preview is out of date. Review an updated preview before sending.')

/** A free drink covers the whole order (D348), or what's left rounds to no riel. */
export const nothingToPay = () =>
  apiError(409, OrderErrorCodes.NOTHING_TO_PAY, 'There is nothing to pay by KHQR. Confirm the order as cash.')

export const noExchangeRate = () =>
  apiError(409, OrderErrorCodes.NO_EXCHANGE_RATE, 'No riel rate is set yet. An admin sets it on the Payments page; take dollars or KHQR meanwhile.')

export const exchangeRateChanged = (khrPerUsd: number) =>
  apiError(409, OrderErrorCodes.EXCHANGE_RATE_CHANGED, `The riel rate changed to ៛${khrPerUsd.toLocaleString('en-US')} per dollar. Check the new amount and confirm again.`)

/** A new rate based on one that is no longer current. */
export const exchangeRateStale = () => versionConflict('The riel rate')

export const khqrNotSetUp = (currency?: string) =>
  apiError(409, OrderErrorCodes.KHQR_NOT_SET_UP, currency
    ? `KHQR in ${currency === 'KHR' ? 'riel' : 'dollars'} isn't set up. An admin sets it on the Payments page.`
    : 'KHQR isn\'t set up yet. An admin sets it on the Payments page; use the counter\'s printed KHQR meanwhile.')

export const khqrChargeInvalid = () =>
  apiError(409, OrderErrorCodes.KHQR_CHARGE_INVALID, 'That QR was made for another order. Show this order\'s QR and confirm again.')

export const ownOrderPayment = () =>
  apiError(403, OrderErrorCodes.OWN_ORDER_PAYMENT, 'You can\'t take the payment of your own order. Ask a colleague to take it.')

/** The KHQR settings were saved by someone else since the page read them. */
export const khqrSettingsChanged = () => versionConflict('The KHQR settings')

/** The cafe's Bakong token was replaced or removed meanwhile (T2d, D148). */
export const bakongTokenChanged = () => versionConflict('The Bakong token')

/** This server has no `NUXT_BAKONG_ENCRYPTION_KEY`, so it can't store a token (D148). */
export const bakongKeyMissing = () =>
  apiError(503, OrderErrorCodes.BAKONG_KEY_MISSING, 'This server can\'t store Bakong tokens yet: the platform team sets its encryption key first.')

/** A token that stopped working already: saving it would only turn the automatic check off. */
export const bakongTokenExpired = (expiresAt: Date) =>
  apiError(422, ErrorCodes.VALIDATION_FAILED, 'This Bakong token has expired. Get a new one from Bakong\'s developer portal.', {
    fieldErrors: { token: [`Expired on ${expiresAt.toISOString().slice(0, 10)}`] },
  })

/** A paid order's cancellation must say how the money went back; an unpaid one has none. */
export const returnMethodInvalid = (paid: boolean) =>
  apiError(400, ErrorCodes.VALIDATION_FAILED, paid ? 'Say how the money went back to the customer.' : 'This order wasn\'t paid: there is no money to give back.', {
    fieldErrors: { returnMethod: [paid ? 'Say how the money went back' : 'Nothing was paid'] },
  })

const number = (pickupNumber: number) => String(pickupNumber).padStart(3, '0')

/**
 * The customer's cancel (step 6.5, D106) on an order that moved on: paid meanwhile ("ask at the
 * counter", where staff can still cancel it before it's ready, Q36), or already cancelled.
 */
export function cannotCancelNow(pickupNumber: number, status: OrderStatus) {
  if (status === 'cancelled') return apiError(409, OrderErrorCodes.ORDER_CHANGED, `Order ${number(pickupNumber)} is already cancelled.`)
  return apiError(409, OrderErrorCodes.ORDER_NOT_CANCELLABLE, `Order ${number(pickupNumber)} is paid now, so it can't be cancelled here. Ask at the counter.`)
}

// --- KHQR review cases (D266) ---

/** Check again (D298) without a Bakong token: the server would have nothing to ask with. */
export const bakongTokenNeeded = () =>
  apiError(409, OrderErrorCodes.KHQR_NOT_SET_UP, 'Add a Bakong token on this page first: the server needs it to ask Bakong about these payments.')

export const khqrReviewNotFound = () => notFound('This payment to review')

/** Another owner recorded it meanwhile (or it changed since the page read it). */
export const khqrReviewChanged = () => versionConflict('This payment to review')

export const khqrReturnTimeInvalid = () =>
  apiError(422, ErrorCodes.VALIDATION_FAILED, 'Check when the money went back.', { fieldErrors: { returnedAt: ['Not before the payment arrived, and not in the future'] } })
