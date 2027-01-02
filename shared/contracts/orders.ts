import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { branchOpeningSchema, branchPauseSchema, orderTableSchema, publicBranchSchema } from './branches'
import { cafeSlugParam, counterPath, deleteAtVersion, idempotencyErrors, idempotent, idSchema, nullableString, pageQuerySchema, pageSchema, pathIdParam, timestampSchema, withPath } from './common'
import { ORDER_SOURCES } from './marketing'
import { orderReadyAlertSchema, orderReadyLinkSchema } from './notifications'
import { promotionTagSchema } from './menu-promotions'
import { trimInvisible } from '../utils/text'
import { BRANCH_LOCKED } from './plan-values'
import { CANCEL_NOTE_MAX, GUEST_NAME_MAX, LINE_MAX_QUANTITY, LINE_NOTE_MAX, ORDER_MAX_LINES, ORDER_NOTE_MAX, PAYMENT_WINDOW_MINUTES } from './order-values'

/**
 * Orders (phase 6). Step 6.3 (D101): the counter (below). Step 6.2 (D99): placing an order,
 * `POST /api/shop/orders`, and reading it back.
 * Step 6.1 (D98): the checkout quote, `POST /api/public/checkout/quote`. The
 * server prices the lines from the menu as it is now, at the branch, and says what's wrong with
 * each line instead of refusing the request. Menu prices are final: no tax, no service charge
 * (D45). A quote is never a promise: placing the order (step 6.2) prices it again.
 */

export * from './order-values'

/** How long a quote's prices are shown before the page asks again (owner, 2026-09-29). */
export const QUOTE_TTL_MINUTES = 10
/** Unpaid orders one customer may have at once (owner, 2026-09-29). */
export const MAX_UNPAID_ORDERS = 2
/** Unpaid orders of guests and of accounts without a confirmed email that one branch may have waiting at once (D327, D333). */
export const MAX_WAITING_UNCONFIRMED_ORDERS = 30

/**
 * An order's life (D45): placed and waiting for payment, then (at the counter, step 6.3) preparing,
 * ready and completed, or cancelled. Step 6.2 creates `awaiting_payment` only; the database allows
 * the whole list now, so the counter needs no table rebuild.
 */
export const ORDER_STATUSES = ['awaiting_payment', 'preparing', 'ready', 'completed', 'cancelled'] as const
export type OrderStatus = typeof ORDER_STATUSES[number]
export const ORDER_TYPES = ['pickup', 'dine_in'] as const
export type OrderType = typeof ORDER_TYPES[number]

const noteSchema = v.pipe(
  v.nullish(v.pipe(v.string(), v.trim(), v.maxLength(LINE_NOTE_MAX, `At most ${LINE_NOTE_MAX} characters`))),
  v.transform(note => (note ? note : null)),
)

/**
 * The order's note (D345): line breaks inside it stay. Blank, or only invisible characters, means none,
 * and reads the same as a request without the field: a retry from a page opened before the field
 * existed keeps its idempotency fingerprint.
 */
const orderNoteSchema = v.pipe(
  v.nullable(v.pipe(v.string(), v.transform(trimInvisible), v.maxLength(ORDER_NOTE_MAX, `At most ${ORDER_NOTE_MAX} characters`))),
  v.transform(note => note || undefined),
)

export const orderLineInputSchema = v.strictObject({
  itemId: idSchema,
  variationId: idSchema,
  /** The chosen add-ons, each once. */
  modifierIds: v.optional(v.pipe(
    v.array(idSchema),
    v.maxLength(30, 'Too many add-ons'),
    v.check(ids => new Set(ids).size === ids.length, 'Each add-on can be chosen once'),
  ), []),
  quantity: v.pipe(v.number(), v.integer('Must be a whole number'), v.minValue(1, 'At least 1'), v.maxValue(LINE_MAX_QUANTITY, `At most ${LINE_MAX_QUANTITY}`)),
  /** Only pages opened before the order's own note send one (D338, D345). */
  note: v.optional(noteSchema, null),
})
export type OrderLineInput = v.InferOutput<typeof orderLineInputSchema>

export const checkoutQuoteSchema = v.strictObject({
  branchId: idSchema,
  lines: v.pipe(
    v.array(orderLineInputSchema),
    v.minLength(1, 'Your order is empty'),
    v.maxLength(ORDER_MAX_LINES, `An order can have up to ${ORDER_MAX_LINES} lines`),
  ),
  /**
   * Sent by a page whose customer has a free drink (D348): `false` asks what it would take off, `true`
   * takes it off the total. Without it the card isn't looked at. Prices only: whether the customer has
   * one is checked when the order is placed.
   */
  useFreeDrink: v.optional(v.boolean()),
})
export type CheckoutQuoteInput = v.InferOutput<typeof checkoutQuoteSchema>

/**
 * Why a line can't be ordered now, in the order they're checked:
 * - `ITEM_UNAVAILABLE`: not on the menu at this moment (archived, unpublished, outside its hours).
 * - `VERSION_UNAVAILABLE`: the chosen version (size, temperature) isn't sold anymore.
 * - `ADD_ON_UNAVAILABLE`: a chosen add-on isn't offered on this item anymore (`modifierIds` names them).
 * - `CHOICE_INVALID`: an add-on group's rule isn't met (too few or too many).
 * - `SOLD_OUT`: the version is switched off at this branch.
 */
export const quotedModifierSchema = v.object({
  id: v.string(),
  name: v.string(),
  priceDeltaMinor: v.number(),
})
export type QuotedModifier = v.InferOutput<typeof quotedModifierSchema>

export const QUOTE_LINE_PROBLEM_CODES = ['ITEM_UNAVAILABLE', 'VERSION_UNAVAILABLE', 'ADD_ON_UNAVAILABLE', 'CHOICE_INVALID', 'SOLD_OUT'] as const
export type QuoteLineProblemCode = typeof QUOTE_LINE_PROBLEM_CODES[number]

export const quoteLineProblemSchema = v.object({
  code: v.picklist(QUOTE_LINE_PROBLEM_CODES),
  /** Safe to show: "Oat milk is no longer available." */
  message: v.string(),
  /** `ADD_ON_UNAVAILABLE`: the add-ons that are gone. */
  modifierIds: v.optional(v.array(v.string())),
})
export type QuoteLineProblem = v.InferOutput<typeof quoteLineProblemSchema>

export const quoteLineSchema = v.object({
  itemId: v.string(),
  variationId: v.string(),
  modifierIds: v.array(v.string()),
  quantity: v.number(),
  note: v.nullable(v.string()),
  /** The item's name now; `null` when it isn't on the menu (the page shows the name it kept). */
  name: v.nullable(v.string()),
  /** "Large, Iced · Oat milk, Extra shot"; `''` with nothing chosen or when unknown. */
  detail: v.string(),
  /** The chosen add-ons still offered, in menu order, with their prices on this item. */
  modifiers: v.array(quotedModifierSchema),
  imageUrl: v.nullable(v.string()),
  /**
   * The version's price plus the add-ons', in cents, after a promotion if one applies; `null` when
   * the line has a problem.
   */
  unitPriceMinor: v.nullable(v.number()),
  /** The unit price before the promotion (M1, D163); `null` without one. */
  regularUnitPriceMinor: v.nullable(v.number()),
  /** The promotion that lowered the version's price; add-ons keep theirs. */
  promotion: v.nullable(promotionTagSchema),
  totalMinor: v.nullable(v.number()),
  problem: v.nullable(quoteLineProblemSchema),
  /** The item has something to choose, so its line can be edited (D345). Older responses omit it. */
  choices: v.optional(v.boolean()),
})
export type QuoteLine = v.InferOutput<typeof quoteLineSchema>

/**
 * Why the order as a whole can't be placed now (its lines' problems are on the lines):
 * `BRANCH_LOCKED` (it takes no online orders at all, D328), `BRANCH_CLOSED`, `ORDERING_PAUSED` (open, but the counter paused online orders, D199), or
 * `LAST_ORDERS_PASSED` (open, but closing within `LAST_ORDERS_MINUTES`).
 */
export const QUOTE_PROBLEM_CODES = [BRANCH_LOCKED, 'BRANCH_CLOSED', 'ORDERING_PAUSED', 'LAST_ORDERS_PASSED'] as const
export type QuoteProblemCode = typeof QUOTE_PROBLEM_CODES[number]

export const checkoutQuoteResultSchema = v.object({
  /** The branch, whether it's open, and when it opens next. */
  branch: publicBranchSchema,
  currency: v.literal('USD'),
  /** When these prices were read (ISO 8601 UTC). */
  at: v.string(),
  /** After this, ask again before placing (`QUOTE_TTL_MINUTES`). */
  expiresAt: v.string(),
  /** In the request's order. */
  lines: v.array(quoteLineSchema),
  /** Of the lines without a problem, in cents. */
  subtotalMinor: v.number(),
  /**
   * What a free drink takes off (D348), and whether it's out of the total; `null` when none can be used in
   * this order. Only when the request asked.
   */
  freeDrink: v.optional(v.nullable(v.object({ amountMinor: v.number(), used: v.boolean() }))),
  /** The subtotal, less a free drink in use: no tax or service charge. */
  totalMinor: v.number(),
  /** What promotions took off the lines without a problem (already out of the subtotal; M1, D163). */
  savingsMinor: v.number(),
  problems: v.array(v.object({ code: v.picklist(QUOTE_PROBLEM_CODES), message: v.string() })),
  /** No problem on the order or any line: it can be placed as quoted. */
  orderable: v.boolean(),
})
export type CheckoutQuote = v.InferOutput<typeof checkoutQuoteResultSchema>

/**
 * `POST /api/shop/orders` (header `Idempotency-Key`): places the order for the signed-in customer:
 * an account or a guest (D156). The lines are priced again;
 * `expectedTotalMinor` and, when provided, `expectedUnitPricesMinor` are the prices shown to the
 * customer. A mismatch is refused (`PRICES_CHANGED`). `tableToken` names the table for dine-in; an
 * order without one is pickup.
 */
export const placeOrderSchema = v.strictObject({
  branchId: idSchema,
  tableToken: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(100))), null),
  lines: checkoutQuoteSchema.entries.lines,
  expectedTotalMinor: v.pipe(v.number(), v.integer(), v.minValue(0)),
  /** Quoted unit prices in the same order as `lines`. Older clients can send only the total. */
  expectedUnitPricesMinor: v.optional(v.pipe(
    v.array(v.pipe(v.number(), v.integer(), v.minValue(0))),
    v.minLength(1),
    v.maxLength(ORDER_MAX_LINES),
  )),
  note: v.optional(orderNoteSchema),
  /**
   * A guest's name, which only pages opened before D345 send (D338); ignored from an account. Without
   * one, or with only spaces or invisible characters, the order saves `UNNAMED_GUEST`.
   */
  guestName: v.optional(v.pipe(
    v.string(),
    v.transform(trimInvisible),
    v.maxLength(GUEST_NAME_MAX, `At most ${GUEST_NAME_MAX} characters`),
    v.transform(name => name || undefined),
  )),
  /** Where the customer came from: a channel post's link (`?src=telegram`, M2a, D164). */
  source: v.optional(v.picklist(ORDER_SOURCES)),
  /**
   * "Use my free drink" (D348). Off reads the same as a request without it, so a retry from a page opened
   * before it keeps its idempotency fingerprint (D338).
   */
  useFreeDrink: v.optional(v.pipe(v.boolean(), v.transform(use => use || undefined))),
})
export type PlaceOrderInput = v.InferOutput<typeof placeOrderSchema>

/**
 * `POST /api/c/{slug}/counter/{branchId}/orders` (header `Idempotency-Key`): staff make an order for a
 * customer at the counter (D340). Priced and refused as `placeOrderSchema`; the branch is the path's,
 * the table comes as an id. Only pages opened before D345 send a `customerName` (D338).
 */
export const createCounterOrderSchema = v.strictObject({
  /** An active table of the branch; `null` for pickup. */
  tableId: v.optional(v.nullable(idSchema), null),
  customerName: v.optional(v.pipe(
    v.nullable(v.pipe(v.string(), v.transform(trimInvisible), v.maxLength(GUEST_NAME_MAX, `At most ${GUEST_NAME_MAX} characters`))),
    v.transform(name => name || null),
  ), null),
  note: v.optional(orderNoteSchema),
  lines: checkoutQuoteSchema.entries.lines,
  expectedTotalMinor: placeOrderSchema.entries.expectedTotalMinor,
  expectedUnitPricesMinor: placeOrderSchema.entries.expectedUnitPricesMinor.wrapped,
})
export type CreateCounterOrderInput = v.InferOutput<typeof createCounterOrderSchema>
/** What the counter sends: what it leaves out gets its default on the server. */
export type CreateCounterOrderBody = v.InferInput<typeof createCounterOrderSchema>

export type OrderLine = v.InferOutput<typeof orderLineSchema>

/** Who cancelled an order, as its customer is told (step 6.5, D106). */
export const CANCELLED_BY = ['customer', 'cafe', 'system'] as const
export type CancelledBy = typeof CANCELLED_BY[number]

/** The payment as the customer sees it (no cashier, no reference). */
export type OrderPayment = v.InferOutput<typeof orderPaymentSchema>

/**
 * Why an order was cancelled: by its customer (while unpaid), by the cafe (with its reason; the
 * staff's own words stay at the counter), or by the system (not paid within 30 minutes, D104).
 */
export type OrderCancellation = v.InferOutput<typeof orderCancellationSchema>

/**
 * An order as its customer sees it (`GET /api/shop/orders/{id}`, and the answer to placing it).
 * Tracking (step 6.5, D106) reads the times each step happened, the payment and the cancellation.
 */
export type Order = v.InferOutput<typeof orderSchema>

/** One order in the customer's list: enough for a row, without the lines. */
export type OrderSummary = v.InferOutput<typeof orderSummarySchema>

/** `GET /api/shop/orders?page=&pageSize=`: the signed-in customer's orders. */
export const customerOrdersQuerySchema = v.object(pageQuerySchema)
export type CustomerOrdersQuery = v.InferOutput<typeof customerOrdersQuerySchema>

/**
 * The customer's orders (step 6.5, D106): every one still in play, newest first, and the finished
 * ones (completed or cancelled) a page at a time, newest first.
 */
export type CustomerOrders = v.InferOutput<typeof customerOrdersSchema>

// --- The counter (step 6.3, D101) ---
// `/api/counter/{branchId}/orders`: the branch's queue, and the commands that move an order along.
// Recording the payment starts preparation (D45: no accept step). Each command names the order's
// `version` (a stale one is refused with the order's current state) and sends an `Idempotency-Key`
// (a retry returns the first answer).

/** How the customer paid at the counter (D45). */
export const PAYMENT_METHODS = ['cash_usd', 'cash_khr', 'khqr'] as const
export type PaymentMethod = typeof PAYMENT_METHODS[number]
/** How the money went back when a paid order is cancelled before it's ready (owner, 2026-09-29, Q36). */
export const RETURN_METHODS = ['cash', 'khqr'] as const
export type ReturnMethod = typeof RETURN_METHODS[number]
export const CANCEL_REASONS = ['customer_changed_mind', 'item_unavailable', 'other'] as const
export type CancelReason = typeof CANCEL_REASONS[number]
/** A KHQR payment's reference. */
export const PAYMENT_REFERENCE_MAX = 64
/** A plausible riel rate (per US dollar), so a typo like 41 or 41000 is refused. */
export const KHR_PER_USD_MIN = 1000
export const KHR_PER_USD_MAX = 10_000

const versionSchema = v.pipe(v.number(), v.integer(), v.minValue(1))

/** `ready` and `complete`: the version the screen shows. */
export const counterCommandSchema = v.strictObject({ version: versionSchema })
export type CounterCommandInput = v.InferOutput<typeof counterCommandSchema>

/**
 * `POST /api/shop/orders/{id}/cancel` (header `Idempotency-Key`): the customer cancels their own
 * order while it's unpaid (D45), naming the version they saw (step 6.5, D106).
 */
export const cancelMyOrderSchema = v.strictObject({ version: versionSchema })
export type CancelMyOrderInput = v.InferOutput<typeof cancelMyOrderSchema>

/**
 * `pay`: the method, and for riel the rate the screen used (a rate changed since is refused, so
 * the riel asked for is the riel recorded). The amount is always the order's total.
 */
const payOrderOptions = {
  cash_usd: { version: versionSchema, method: v.literal('cash_usd') },
  cash_khr: { version: versionSchema, method: v.literal('cash_khr'), khrPerUsd: v.pipe(v.number(), v.integer(), v.minValue(KHR_PER_USD_MIN), v.maxValue(KHR_PER_USD_MAX)) },
  khqr: {
    version: versionSchema,
    method: v.literal('khqr'),
    /** The QR the counter showed (step 10.15, D130); none when the counter's printed KHQR was used. */
    chargeId: v.optional(v.nullable(v.pipe(v.string(), v.minLength(1), v.maxLength(64)))),
    reference: v.optional(v.pipe(
      v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(PAYMENT_REFERENCE_MAX, `At most ${PAYMENT_REFERENCE_MAX} characters`))),
      v.transform(reference => reference || null),
    ), null),
  },
}
/** The pay body with the path's parameters in each method's (still strict) object (D291). */
const payOrderWith = <P extends v.ObjectEntries>(params: P) => v.variant('method', [
  v.strictObject({ ...payOrderOptions.cash_usd, ...params }),
  v.strictObject({ ...payOrderOptions.cash_khr, ...params }),
  v.strictObject({ ...payOrderOptions.khqr, ...params }),
])
export const payOrderSchema = payOrderWith({})
export type PayOrderInput = v.InferOutput<typeof payOrderSchema>

/**
 * `cancel`: why (words required with "Other"), and for a paid order how the money went back
 * (required then, refused for an unpaid one).
 */
const cancelOrderEntries = {
  version: versionSchema,
  reason: v.picklist(CANCEL_REASONS),
  note: v.optional(v.pipe(
    v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(CANCEL_NOTE_MAX, `At most ${CANCEL_NOTE_MAX} characters`))),
    v.transform(note => note || null),
  ), null),
  returnMethod: v.optional(v.nullable(v.picklist(RETURN_METHODS)), null),
}
/** The cancel body, with the path's parameters in its (still strict) object (D291). */
const cancelOrderWith = <P extends v.ObjectEntries>(params: P) => v.pipe(
  v.strictObject({ ...cancelOrderEntries, ...params }),
  // `note` is always one of the entries; Valibot can't prove a path through generic entries.
  v.forward(v.check(input => input.reason !== 'other' || Boolean(input.note), 'Say why the order is cancelled'), ['note'] as never),
)
export const cancelOrderSchema = cancelOrderWith({})
export type CancelOrderInput = v.InferOutput<typeof cancelOrderSchema>

/**
 * An owner's refund of a ready or completed order (D233): the full amount went back, by cash or
 * KHQR; why is required.
 */
export const refundOrderSchema = v.strictObject({
  version: versionSchema,
  returnMethod: v.picklist(RETURN_METHODS, 'Choose how the money went back'),
  note: v.pipe(v.string(), v.trim(), v.minLength(1, 'Say why the money went back'), v.maxLength(CANCEL_NOTE_MAX, `At most ${CANCEL_NOTE_MAX} characters`)),
})
export type RefundOrderInput = v.InferOutput<typeof refundOrderSchema>

/** The payment recorded for an order. */
export type CounterPayment = v.InferOutput<typeof counterPaymentSchema>

/** An order as the counter sees it. */
export type CounterOrder = v.InferOutput<typeof counterOrderSchema>

/** The riel rate an admin set (append-only history). */
export type ExchangeRate = v.InferOutput<typeof exchangeRateSchema>

/**
 * `GET /api/counter/{branchId}/orders`: the orders still in play (waiting for payment and not past
 * their time, preparing, ready), oldest first; the riel rate for payments; and the server's clock,
 * so countdowns don't depend on the tablet's.
 */
export type CounterQueue = v.InferOutput<typeof counterQueueSchema>

/**
 * `GET /api/counter/{branchId}/orders/finished` (step 10.2, D117): today's business day's orders
 * that left the queue (completed or cancelled), the most recently finished first. Read only.
 */
export type CounterFinishedOrders = v.InferOutput<typeof counterFinishedOrdersSchema>

/** Who took a step: nobody (the system, e.g. the 30-minute expiry), the customer, or a staff member. */
export type CounterStepActor = v.InferOutput<typeof counterStepActorSchema>

/** One recorded step of an order: placed, paid, ready, completed or cancelled. */
export type CounterTimelineStep = v.InferOutput<typeof counterTimelineStepSchema>

/** `GET /api/counter/{branchId}/orders/{id}/history`: the order with every step and who took it. */
export type CounterOrderHistory = v.InferOutput<typeof counterOrderHistorySchema>

/** `POST /api/admin/exchange-rates`: a new riel rate, from now on, based on the version read (0 without a rate). */
export const setExchangeRateSchema = v.strictObject({
  version: v.pipe(v.number(), v.integer(), v.minValue(0)),
  khrPerUsd: v.pipe(v.number(), v.integer(), v.minValue(KHR_PER_USD_MIN, `At least ${KHR_PER_USD_MIN}`), v.maxValue(KHR_PER_USD_MAX, `At most ${KHR_PER_USD_MAX}`)),
})
export type SetExchangeRateInput = v.InferOutput<typeof setExchangeRateSchema>

/** `GET /api/admin/exchange-rates`: the current rate and the latest changes, newest first. */
export type ExchangeRates = v.InferOutput<typeof exchangeRatesSchema>

// --- KHQR at the counter (step 10.15, D130) ---
// A dynamic KHQR (the National Bank of Cambodia's payment QR) made for one order: the customer scans
// it with any Cambodian banking app, the amount already in it. An admin sets the receiving Bakong
// account; the money goes straight there.

export const KHQR_CURRENCIES = ['USD', 'KHR'] as const
export type KhqrCurrency = typeof KHQR_CURRENCIES[number]
/** The KHQR's limits (NBC's SDK). Its text is ASCII: the name customers see is in Latin letters. */
export const KHQR_ACCOUNT_MAX = 32
export const KHQR_NAME_MAX = 25
export const KHQR_CITY_MAX = 15
/** How long a QR at the counter works: 15 minutes, or until the order's time to pay is over. */
export const KHQR_LIFETIME_MINUTES = 15

const ASCII_TEXT = /^[\x20-\x7E]+$/
const asciiText = (max: number, what: string) => v.pipe(
  v.string(),
  v.trim(),
  v.nonEmpty(`Enter the ${what}`),
  v.maxLength(max, `At most ${max} characters`),
  v.regex(ASCII_TEXT, 'Latin letters, digits and simple punctuation only'),
)

/** `PUT /api/admin/khqr`: the receiving account and what customers see, with the version read. */
export const khqrSettingsSchema = v.strictObject({
  version: v.pipe(v.number(), v.integer(), v.minValue(0)),
  enabled: v.boolean(),
  accountId: v.pipe(
    v.string(),
    v.trim(),
    v.toLowerCase(),
    v.nonEmpty('Enter the Bakong account ID'),
    v.maxLength(KHQR_ACCOUNT_MAX, `At most ${KHQR_ACCOUNT_MAX} characters`),
    v.regex(/^[\w.-]+@[a-z\d]+$/, 'A Bakong account ID looks like name@bank'),
  ),
  merchantName: asciiText(KHQR_NAME_MAX, 'name customers see'),
  merchantCity: asciiText(KHQR_CITY_MAX, 'city'),
  currencies: v.pipe(
    v.array(v.picklist(KHQR_CURRENCIES)),
    v.minLength(1, 'Choose at least one currency'),
    v.transform(list => KHQR_CURRENCIES.filter(currency => list.includes(currency))),
  ),
})
export type KhqrSettingsInput = v.InferOutput<typeof khqrSettingsSchema>

/** `GET /api/admin/khqr`: version 0 until it's first saved. */
export type KhqrSettings = v.InferOutput<typeof khqrSettingsOutputSchema>

/** What Payments shows of a cafe's Bakong token: never the token (T2d, D148). */
export type BakongTokenInfo = v.InferOutput<typeof bakongTokenInfoSchema>

export const BAKONG_TOKEN_MAX = 4096

/** `PUT /api/admin/khqr/token`: the cafe's Bakong token, from Bakong's developer portal (T2d, D148). Version 0 for the first. */
export const bakongTokenSchema = v.strictObject({
  version: v.pipe(v.number(), v.integer(), v.minValue(0)),
  token: v.pipe(
    v.string(),
    v.trim(),
    v.nonEmpty('Paste the token from Bakong\'s developer portal'),
    v.maxLength(BAKONG_TOKEN_MAX, `At most ${BAKONG_TOKEN_MAX} characters`),
    v.regex(/^[\w.~+/=-]+$/, 'A Bakong token is one line of letters, numbers and dots, without spaces'),
  ),
})
export type BakongTokenInput = v.InferOutput<typeof bakongTokenSchema>

/** `DELETE /api/admin/khqr/token`: removes the token at the version read. */
export const removeBakongTokenSchema = v.strictObject({ version: v.pipe(v.number(), v.integer(), v.minValue(1)) })
export type RemoveBakongTokenInput = v.InferOutput<typeof removeBakongTokenSchema>

/** `POST /api/counter/{branchId}/orders/{id}/khqr`: the QR for this order in a currency. */
export const createKhqrSchema = v.strictObject({ currency: v.picklist(KHQR_CURRENCIES) })
export type CreateKhqrInput = v.InferOutput<typeof createKhqrSchema>

/** One QR made for an order (the open one is answered again while it works). */
export type KhqrCharge = v.InferOutput<typeof khqrChargeSchema>

// --- Checking a KHQR with Bakong (step 10.15b, D131) ---
// The server asks Bakong whether the QR was paid (by its MD5); paid to our account in its currency
// and amount, the payment is recorded as the cashier who asked. Otherwise the cashier confirms by hand.

/** From this many days before the Bakong token stops working, Payments warns and Telegram reminds (10.16, D132). */
export const BAKONG_TOKEN_WARNING_DAYS = 14

/** Why the automatic check can't say: no token, Bakong refused the token or this server, the saved token can't be read with this server's key (D148), or anything else. */
export const KHQR_CHECK_PROBLEMS = ['not_set_up', 'token', 'key', 'refused', 'rate_limited', 'error'] as const
export type KhqrCheckProblem = typeof KHQR_CHECK_PROBLEMS[number]

/** What Bakong says arrived on a QR, in the currency's units (dollars or riel). */
export type KhqrReceived = v.InferOutput<typeof khqrReceivedSchema>

/** `POST /api/counter/{branchId}/orders/{id}/khqr/{chargeId}/check`. */
export type KhqrCheck = v.InferOutput<typeof khqrCheckSchema>

// --- KHQR recovery (D266): bank payments the order couldn't take ---
// The server keeps checking each QR with Bakong after the counter stops (a closed tablet, a failed
// write). A payment it finds for an order still waiting is recorded; one the order can no longer
// take becomes a review case only the cafe's owners see and close by recording the return.

/** Why a bank payment needs the owner: the order was paid another way, cancelled, or the amount or currency differs from the QR's. */
export const KHQR_REVIEW_REASONS = ['paid_otherwise', 'order_cancelled', 'amount_mismatch'] as const
export type KhqrReviewReason = typeof KHQR_REVIEW_REASONS[number]

export const KHQR_REVIEW_STATUSES = ['open', 'returned'] as const
export type KhqrReviewStatus = typeof KHQR_REVIEW_STATUSES[number]

/** How long after a QR expires the server still asks Bakong about it (owner, 2026-11-05, D266). */
export const KHQR_RECOVERY_HOURS = 24

/**
 * Check again (D298): how many unchecked QRs one press hands back to the server's check. One
 * scheduled run's worth (25), so a cafe's backlog never holds up other cafes' checks for long.
 */
export const KHQR_CHECK_AGAIN_LIMIT = 25

/** A return's note: why, and the evidence (a transfer reference, who handed the cash). */
export const KHQR_RETURN_NOTE_MAX = 500
export const KHQR_RETURN_REFERENCE_MAX = 100

/** One bank payment for the owner to review (`GET /api/admin/khqr/reviews`). */
export type KhqrReview = v.InferOutput<typeof khqrReviewSchema>

export type KhqrReviews = v.InferOutput<typeof khqrReviewsSchema>

export type KhqrCheckAgain = v.InferOutput<typeof khqrCheckAgainSchema>

export const recordKhqrReturnSchema = v.strictObject({
  version: v.pipe(v.number(), v.integer(), v.minValue(1)),
  method: v.picklist(RETURN_METHODS, 'Choose how the money went back'),
  currency: v.picklist(KHQR_CURRENCIES, 'Choose the currency given back'),
  amount: v.pipe(v.number('Enter the amount given back'), v.integer('Enter whole cents or riel'), v.minValue(1, 'Enter the amount given back')),
  returnedAt: timestampSchema('Enter when the money went back'),
  reference: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(KHQR_RETURN_REFERENCE_MAX, `At most ${KHQR_RETURN_REFERENCE_MAX} characters`))), null),
  note: v.pipe(v.string(), v.trim(), v.nonEmpty('Say why and how the money went back'), v.maxLength(KHQR_RETURN_NOTE_MAX, `At most ${KHQR_RETURN_NOTE_MAX} characters`)),
})
export type RecordKhqrReturnInput = v.InferInput<typeof recordKhqrReturnSchema>

/** `POST /api/admin/khqr/test`: whether this server can ask Bakong with its token. */
export type BakongConnectionTest = v.InferOutput<typeof bakongConnectionTestSchema>

/** The checkout's price check: public and read-only (a POST because the lines don't fit a query, D98). */
export const publicCheckoutContract = {
  quote: oc
    .route({ method: 'POST', path: '/c/{slug}/public/checkout/quote', tags: ['Public'], summary: 'Price the lines as the branch sells them now' })
    .input(withPath({ slug: cafeSlugParam }, checkoutQuoteSchema))
    .output(checkoutQuoteResultSchema),
}

// --- Response schemas (D291): the order as its customer and the counter see it ---

const branchRefSchema = v.object({ id: v.string(), name: v.string() })
const tableRefSchema = v.nullable(v.object({ label: v.string() }))

export const orderLineSchema = v.object({
  itemId: v.string(),
  /** The version sold (step 6.5b: Order again adds the same one). */
  variationId: v.string(),
  itemName: v.string(),
  detail: v.string(),
  modifiers: v.array(quotedModifierSchema),
  /** What one cost, after the promotion if one applied. */
  unitPriceMinor: v.number(),
  quantity: v.number(),
  totalMinor: v.number(),
  note: nullableString,
  /** The unit price before the promotion (M1, D163); `null` without one. */
  regularUnitPriceMinor: v.nullable(v.number()),
  /** The promotion as it was when ordered ("Coffee week", "20% off"). */
  promotion: v.nullable(v.object({ name: v.string(), label: v.string() })),
})

/** The payment as the customer sees it (no cashier, no reference). */
/** Currency and amount recorded by the QR, in cents for USD and whole riel for KHR. */
export const recordedKhqrAmountSchema = v.object({
  currency: v.picklist(KHQR_CURRENCIES),
  amount: v.number(),
})

export const orderPaymentSchema = v.object({
  method: v.picklist(PAYMENT_METHODS),
  amountMinor: v.number(),
  /** Cash in riel: the riel paid. */
  amountKhr: v.nullable(v.number()),
  /** Null for manual KHQR or another payment method. */
  khqrPaid: v.optional(v.nullable(recordedKhqrAmountSchema)),
  collectedAt: v.string(),
  /** Cancelled after paying (before it was ready): how the money went back. */
  returnMethod: v.nullable(v.picklist(RETURN_METHODS)),
  returnedAt: nullableString,
})

/**
 * Why an order was cancelled: by its customer (while unpaid), by the cafe (with its reason; the
 * staff's own words stay at the counter), or by the system (not paid within 30 minutes, D104).
 */
export const orderCancellationSchema = v.object({
  by: v.picklist(CANCELLED_BY),
  /** The cafe's reason; `null` for the customer and the system. */
  reason: v.nullable(v.picklist(CANCEL_REASONS)),
})

/**
 * An order as its customer sees it (`GET /api/shop/orders/{id}`, and the answer to placing it).
 * Tracking (step 6.5, D106) reads the times each step happened, the payment and the cancellation.
 */
export const orderSchema = v.object({
  id: v.string(),
  /** Send it back to cancel (`POST /api/shop/orders/{id}/cancel`). */
  version: v.number(),
  branch: branchRefSchema,
  /** 1, 2, 3 … per branch and business day; shown as "042". */
  pickupNumber: v.number(),
  /** `YYYY-MM-DD`, the branch's business day. */
  businessDate: v.string(),
  status: v.picklist(ORDER_STATUSES),
  orderType: v.picklist(ORDER_TYPES),
  table: tableRefSchema,
  /** The order's note for the cafe (D345). Older responses omit it. */
  note: v.optional(nullableString),
  lines: v.array(orderLineSchema),
  subtotalMinor: v.number(),
  /** What their free drink took off the subtotal (D348); `null` without one. Older responses omit it. */
  freeDrinkMinor: v.optional(v.nullable(v.number())),
  totalMinor: v.number(),
  currency: v.literal('USD'),
  placedAt: v.string(),
  /** Pay at the counter before this, or the order is cancelled. */
  paymentDueAt: v.string(),
  /** Time at the order read. Older responses may omit it. */
  serverTime: v.optional(v.string()),
  paidAt: nullableString,
  readyAt: nullableString,
  completedAt: nullableString,
  cancelledAt: nullableString,
  payment: v.nullable(orderPaymentSchema),
  cancellation: v.nullable(orderCancellationSchema),
})

/** One order in the customer's list: enough for a row, without the lines. */
export const orderSummarySchema = v.object({
  id: v.string(),
  branch: branchRefSchema,
  pickupNumber: v.number(),
  businessDate: v.string(),
  status: v.picklist(ORDER_STATUSES),
  orderType: v.picklist(ORDER_TYPES),
  table: tableRefSchema,
  /** Units across the lines ("3 items"). */
  itemCount: v.number(),
  /** The lines' saved names, each once, in the order's order. Older responses may omit it. */
  itemNames: v.optional(v.array(v.string())),
  totalMinor: v.number(),
  placedAt: v.string(),
  paymentDueAt: v.string(),
})

/**
 * The customer's orders (step 6.5, D106): every one still in play, newest first, and the finished
 * ones (completed or cancelled) a page at a time, newest first.
 */
export const customerOrdersSchema = v.object({
  inProgress: v.array(orderSummarySchema),
  past: pageSchema(orderSummarySchema),
})

/** The payment recorded for an order. */
export const counterPaymentSchema = v.object({
  method: v.picklist(PAYMENT_METHODS),
  /** Always the order's total, in US cents. */
  amountMinor: v.number(),
  /** Cash in riel: the riel asked for and the rate used. */
  amountKhr: v.nullable(v.number()),
  /** Null for manual KHQR or another payment method. */
  khqrPaid: v.optional(v.nullable(recordedKhqrAmountSchema)),
  khrPerUsd: v.nullable(v.number()),
  reference: nullableString,
  /** The QR the counter showed for this payment (step 10.15, D130). */
  khqrChargeId: nullableString,
  collectedAt: v.string(),
  collectedBy: v.object({ name: v.string() }),
  /** A paid order cancelled before it was ready: how the money went back. */
  returnMethod: v.nullable(v.picklist(RETURN_METHODS)),
  returnedAt: nullableString,
})

/** An order as the counter sees it. */
export const counterOrderSchema = v.object({
  id: v.string(),
  version: v.number(),
  pickupNumber: v.number(),
  businessDate: v.string(),
  status: v.picklist(ORDER_STATUSES),
  orderType: v.picklist(ORDER_TYPES),
  table: tableRefSchema,
  /** The account's name, or one typed before D345; empty without one (never "Guest" or "Customer"). */
  customer: v.object({ name: v.string() }),
  /** Staff made it at the counter (D340). Older responses omit it. */
  madeAtCounter: v.optional(v.boolean()),
  /** The order's note for the cafe (D345). Older responses omit it. */
  note: v.optional(nullableString),
  lines: v.array(orderLineSchema),
  /** What the customer's free drink took off the lines (D348); `null` without one. Older responses omit it. */
  freeDrinkMinor: v.optional(v.nullable(v.number())),
  totalMinor: v.number(),
  placedAt: v.string(),
  paymentDueAt: v.string(),
  paidAt: nullableString,
  readyAt: nullableString,
  completedAt: nullableString,
  cancelledAt: nullableString,
  payment: v.nullable(counterPaymentSchema),
})

/** The riel rate an admin set (append-only history). */
export const exchangeRateSchema = v.object({
  khrPerUsd: v.number(),
  effectiveFrom: v.string(),
  setBy: v.object({ name: v.string() }),
})

/**
 * `GET /api/counter/{branchId}/orders`: the orders still in play (waiting for payment and not past
 * their time, preparing, ready), oldest first; the riel rate for payments; and the server's clock,
 * so countdowns don't depend on the tablet's.
 */
export const counterQueueSchema = v.object({
  orders: v.array(counterOrderSchema),
  khrRate: v.nullable(exchangeRateSchema),
  /** The branch's IANA zone: whether the rate was set today (D338). */
  timeZone: v.string(),
  /**
   * KHQR at the counter (step 10.15): the currencies offered, and whether the server asks Bakong
   * whether a QR was paid (10.15b, D131); `null` while it isn't set up.
   */
  khqr: v.nullable(v.object({ currencies: v.array(v.picklist(KHQR_CURRENCIES)), automaticCheck: v.boolean() })),
  serverTime: v.string(),
  /** Orders of today's business day already completed or cancelled ("Finished today (24)", step 10.2). */
  finishedToday: v.number(),
  /** Whether online orders are paused (D199), read with every refresh instead of by a second request (D310). */
  pause: branchPauseSchema,
  /** Whether the branch is open now, so a counter open since before opening time follows it (D310). */
  opening: branchOpeningSchema,
  /** Over the cafe's plan (D328): the counter only finishes these. Read with every refresh, so a renewal shows by itself. */
  branchLocked: v.boolean(),
})

/** Today's business day's orders that left the queue, the most recently finished first (step 10.2, D117). */
export const counterFinishedOrdersSchema = v.object({
  /** `YYYY-MM-DD`: the business day shown (it starts at 4:00 in the branch's time zone). */
  businessDate: v.string(),
  orders: v.array(counterOrderSchema),
  /** Older rows follow this finish time and order id. */
  nextCursor: v.nullable(v.string()),
})

/** Who took a step: nobody (the system, e.g. the 30-minute expiry), the customer, or a staff member. */
export const counterStepActorSchema = v.object({
  kind: v.picklist(['system', 'customer', 'staff']),
  /** The staff member's name, or the customer's (whole at the counter, first name in the admin's reports); `null` for the system. */
  name: nullableString,
})

/** One recorded step of an order: placed, paid, ready, completed or cancelled. */
export const counterTimelineStepSchema = v.object({
  at: v.string(),
  toStatus: v.picklist(ORDER_STATUSES),
  by: counterStepActorSchema,
  /** A cancel's reason, and the staff's own note (the counter sees it; customers never do, D106). */
  reason: v.nullable(v.picklist(CANCEL_REASONS)),
  note: nullableString,
})

/** `GET /api/counter/{branchId}/orders/{id}/history`: the order with every step and who took it. */
export const counterOrderHistorySchema = v.object({
  order: counterOrderSchema,
  timeline: v.array(counterTimelineStepSchema),
  /** Who handed the money back, for a paid order cancelled before it was ready. */
  returnedBy: nullableString,
})

export const khqrChargeSchema = v.object({
  id: v.string(),
  currency: v.picklist(KHQR_CURRENCIES),
  /** Cents for USD, riel for KHR. */
  amount: v.number(),
  /** For riel: the rate it was made at (rounded up to ៛100, as cash riel). */
  khrPerUsd: v.nullable(v.number()),
  /** The QR's text, drawn as the QR code. */
  qr: v.string(),
  /** "Order 042": the bill number in the customer's and the cafe's bank history. */
  billNumber: v.string(),
  merchantName: v.string(),
  createdAt: v.string(),
  expiresAt: v.string(),
})

/** What Bakong says arrived on a QR, in the currency's units (dollars or riel). */
export const khqrReceivedSchema = v.object({
  currency: v.string(),
  amount: v.number(),
  toAccountId: v.string(),
})

/** `POST /api/counter/{branchId}/orders/{id}/khqr/{chargeId}/check`. */
export const khqrCheckSchema = v.union([
  /** Paid: the payment is recorded (now, or earlier by this QR); the order as it is now. */
  v.object({ status: v.literal('paid'), order: counterOrderSchema }),
  /** Not paid yet. */
  v.object({ status: v.literal('waiting') }),
  /** Something arrived on this QR that isn't its amount, currency or account: nothing recorded. */
  v.object({ status: v.literal('mismatch'), received: khqrReceivedSchema }),
  /** A late payment whose return was already recorded. No owner-only case details. */
  v.object({ status: v.literal('refund_recorded'), received: khqrReceivedSchema, order: counterOrderSchema }),
  /** Open when checked. A delayed response cannot authorize handing out money. */
  v.object({ status: v.literal('refund_needed'), received: khqrReceivedSchema, order: counterOrderSchema }),
  v.object({ status: v.literal('unavailable'), problem: v.picklist(['not_set_up', 'token', 'key', 'refused', 'error']) }),
  v.object({ status: v.literal('unavailable'), problem: v.literal('rate_limited'), retryAt: v.string() }),
])

// --- Contracts (D291) ---

const SHOP = ['Shop: orders']
const shopOrderPath = { slug: cafeSlugParam, orderId: pathIdParam }

/** A signed-in customer's or guest's own orders (`/c/{slug}/shop/orders`, D99, D156). */
export const shopOrdersContract = {
  list: oc
    .route({ method: 'GET', path: '/c/{slug}/shop/orders', tags: SHOP, summary: 'The customer\'s orders: in progress, and past a page at a time' })
    .input(v.object({ slug: cafeSlugParam, ...customerOrdersQuerySchema.entries }))
    .output(customerOrdersSchema),
  place: idempotent({
    method: 'POST',
    path: '/c/{slug}/shop/orders',
    tags: SHOP,
    summary: 'Place an order',
    description: '`useFreeDrink` is 409 `FREE_DRINK_GONE` when the customer has none to use now. A mismatch with `expectedTotalMinor` or the supplied `expectedUnitPricesMinor` is 409 `PRICES_CHANGED`. A customer\'s daily limit in this cafe is 429 `DAILY_LIMIT_REACHED`, without `Retry-After`: it resets at midnight in Phnom Penh. At a branch with too many unpaid orders of guests and accounts without a confirmed email waiting, the next is 409: `GUEST_ORDERS_FULL` for a guest, `EMAIL_NOT_CONFIRMED` for an account. A customer with a confirmed email and the counter are never refused by it.',
    successStatus: 201,
    spec: operation => ({
      ...operation,
      responses: {
        ...operation.responses,
        200: { ...operation.responses?.['201'], description: 'The original order, replayed with the same Idempotency-Key.' },
      },
    }),
  })
    .input(withPath({ slug: cafeSlugParam }, placeOrderSchema))
    .errors({
      ...idempotencyErrors,
      PRICES_CHANGED: { status: 409, message: 'Prices have changed since you checked. Check the new total and place your order again.' },
    })
    .output(orderSchema),
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/shop/orders/{orderId}', tags: SHOP, summary: 'One of the customer\'s orders' })
    .input(v.object(shopOrderPath))
    .output(orderSchema),
  cancel: idempotent({
    method: 'POST',
    path: '/c/{slug}/shop/orders/{orderId}/cancel',
    tags: SHOP,
    summary: 'Cancel an unpaid order',
    description: 'A customer\'s daily limit in this cafe is 429 `DAILY_LIMIT_REACHED`: it resets at midnight in Phnom Penh, and the counter can still cancel the order.',
  })
    .input(withPath(shopOrderPath, cancelMyOrderSchema))
    .output(orderSchema),
  telegram: {
    status: oc
      .route({ method: 'GET', path: '/c/{slug}/shop/orders/{orderId}/telegram', tags: SHOP, summary: 'Whether a Telegram message comes when the order is ready (D157)' })
      .input(v.object(shopOrderPath))
      .output(orderReadyAlertSchema),
    link: oc
      .route({ method: 'POST', path: '/c/{slug}/shop/orders/{orderId}/telegram', tags: SHOP, summary: 'A one-time link to the bot for this order' })
      .input(v.object(shopOrderPath))
      .output(orderReadyLinkSchema),
  },
}

const COUNTER = ['Counter: orders']
const counterOrderPath = { ...counterPath, orderId: pathIdParam }

/** A branch's queue at the counter (`/c/{slug}/counter/{branchId}/orders`, D101). */
export const counterOrdersContract = {
  queue: oc
    .route({ method: 'GET', path: '/c/{slug}/counter/{branchId}/orders', tags: COUNTER, summary: 'The orders still in play, the riel rate and the server\'s clock' })
    .input(v.object(counterPath))
    .output(counterQueueSchema),
  finished: oc
    .route({ method: 'GET', path: '/c/{slug}/counter/{branchId}/orders/finished', tags: COUNTER, summary: 'Today\'s finished orders' })
    .input(v.object({ ...counterPath, cursor: v.optional(v.pipe(v.string(), v.regex(/^\d{1,15}:[\w-]{1,128}$/))) }))
    .output(counterFinishedOrdersSchema),
  /** For whoever may create an order: managing the tables is `counter.tables`. */
  tables: oc
    .route({ method: 'GET', path: '/c/{slug}/counter/{branchId}/orders/tables', tags: COUNTER, summary: 'The active tables an order can be for' })
    .input(v.object(counterPath))
    .output(v.array(orderTableSchema)),
  create: idempotent({
    method: 'POST',
    path: '/c/{slug}/counter/{branchId}/orders',
    tags: COUNTER,
    summary: 'Create an order for a customer at the counter',
    description: 'Priced as a customer\'s order; a mismatch with the expected prices is 409 `PRICES_CHANGED`. Only while the branch is open, also while online orders are paused and after last orders. The customer limits don\'t apply.',
    successStatus: 201,
    spec: operation => ({
      ...operation,
      responses: {
        ...operation.responses,
        200: { ...operation.responses?.['201'], description: 'The original order, replayed with the same Idempotency-Key.' },
      },
    }),
  })
    .input(withPath(counterPath, createCounterOrderSchema))
    .errors({
      ...idempotencyErrors,
      PRICES_CHANGED: { status: 409, message: 'Prices have changed since you checked. Check the new total and place your order again.' },
      ORDERING_CLOSED: { status: 409, message: 'Riverside is closed now.' },
      ORDER_NOT_ORDERABLE: { status: 409, message: 'Something in your order can\'t be ordered right now. Check your order and try again.' },
      TABLE_UNAVAILABLE: { status: 409, message: 'This table can\'t be used any more. Choose another table or pickup.' },
    })
    .output(counterOrderSchema),
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/counter/{branchId}/orders/{orderId}', tags: COUNTER, summary: 'One order' })
    .input(v.object(counterOrderPath))
    .output(counterOrderSchema),
  history: oc
    .route({ method: 'GET', path: '/c/{slug}/counter/{branchId}/orders/{orderId}/history', tags: COUNTER, summary: 'An order with every step and who took it' })
    .input(v.object(counterOrderPath))
    .output(counterOrderHistorySchema),
  ready: idempotent({ method: 'POST', path: '/c/{slug}/counter/{branchId}/orders/{orderId}/ready', tags: COUNTER, summary: 'Mark ready' })
    .input(withPath(counterOrderPath, counterCommandSchema))
    .output(counterOrderSchema),
  complete: idempotent({ method: 'POST', path: '/c/{slug}/counter/{branchId}/orders/{orderId}/complete', tags: COUNTER, summary: 'Mark collected' })
    .input(withPath(counterOrderPath, counterCommandSchema))
    .output(counterOrderSchema),
  pay: idempotent({ method: 'POST', path: '/c/{slug}/counter/{branchId}/orders/{orderId}/pay', tags: COUNTER, summary: 'Record the payment' })
    .input(payOrderWith(counterOrderPath))
    .errors({
      ...idempotencyErrors,
      OWN_ORDER_PAYMENT: { status: 403, message: 'You can\'t take the payment of your own order. Ask a colleague to take it.' },
      ORDER_CHANGED: { status: 409, message: 'Order 042 changed meanwhile: it\'s paid and being prepared now.' },
      PAYMENT_EXPIRED: { status: 409, message: `The ${PAYMENT_WINDOW_MINUTES} minutes to pay are over, so this order is cancelled. The customer can place a new one.` },
      NO_EXCHANGE_RATE: { status: 409, message: 'No riel rate is set yet. An admin sets it on the Payments page; take dollars or KHQR meanwhile.' },
      EXCHANGE_RATE_CHANGED: { status: 409, message: 'The riel rate changed to ៛4,100 per dollar. Check the new amount and confirm again.' },
      KHQR_CHARGE_INVALID: { status: 409, message: 'That QR was made for another order. Show this order\'s QR and confirm again.' },
    })
    .output(counterOrderSchema),
  cancel: idempotent({ method: 'POST', path: '/c/{slug}/counter/{branchId}/orders/{orderId}/cancel', tags: COUNTER, summary: 'Cancel, with the reason and how the money went back' })
    .input(cancelOrderWith(counterOrderPath))
    .output(counterOrderSchema),
  khqr: {
    create: oc
      .route({ method: 'POST', path: '/c/{slug}/counter/{branchId}/orders/{orderId}/khqr', tags: COUNTER, summary: 'Make a KHQR for the order (D130)' })
      .input(withPath(counterOrderPath, createKhqrSchema))
      .output(khqrChargeSchema),
    check: oc
      .route({ method: 'POST', path: '/c/{slug}/counter/{branchId}/orders/{orderId}/khqr/{chargeId}/check', tags: COUNTER, summary: 'Ask Bakong whether the QR was paid (D131)' })
      .input(v.object({ ...counterOrderPath, chargeId: pathIdParam }))
      .output(khqrCheckSchema),
  },
}

// --- The admin's money settings: riel rate and KHQR (D291 A4g) ---

export const exchangeRatesSchema = v.object({
  /** Which rate is current; send it back to set a new one (409 when someone set another meanwhile). 0 without a rate. */
  version: v.number(),
  current: v.nullable(exchangeRateSchema),
  history: v.array(exchangeRateSchema),
})

/** What Payments shows of a cafe's Bakong token: never the token (T2d, D148). */
export const bakongTokenInfoSchema = v.object({
  /** Send it back to replace or remove the token (409 when someone changed it meanwhile). */
  version: v.number(),
  /** When it stops working (read from it, 10.16, D132); `null` when it carries no date. */
  expiresAt: nullableString,
  setAt: v.string(),
  setBy: v.object({ name: v.string() }),
})

/** The KHQR settings as Payments shows them: version 0 until first saved. */
export const khqrSettingsOutputSchema = v.object({
  version: v.number(),
  enabled: v.boolean(),
  accountId: nullableString,
  merchantName: nullableString,
  merchantCity: nullableString,
  currencies: v.array(v.picklist(KHQR_CURRENCIES)),
  updatedAt: nullableString,
  updatedBy: v.nullable(v.object({ name: v.string() })),
  /** Whether this cafe has a Bakong token: the counter then records a QR's payment by itself (10.15b D131, T2d D148). */
  automaticCheck: v.boolean(),
  /** The cafe's token, never itself (T2d, D148); `null` without one. */
  token: v.nullable(bakongTokenInfoSchema),
  /** Whether this server can store a token (its `NUXT_BAKONG_ENCRYPTION_KEY` is set). */
  tokenStorage: v.boolean(),
})

const khqrAmount = v.object({ currency: v.picklist(KHQR_CURRENCIES), amount: v.number() })

/** One bank payment for the owner to review (D266). */
export const khqrReviewSchema = v.object({
  id: v.string(),
  version: v.number(),
  status: v.picklist(KHQR_REVIEW_STATUSES),
  reason: v.picklist(KHQR_REVIEW_REASONS),
  branch: v.object({ id: v.string(), name: v.string() }),
  order: v.object({ id: v.string(), pickupNumber: v.number(), businessDate: v.string(), status: v.picklist(ORDER_STATUSES), totalMinor: v.number() }),
  /** What the QR asked for. */
  expected: khqrAmount,
  /** What Bakong says arrived, in minor units (cents or riel). */
  received: khqrAmount,
  bankReference: nullableString,
  foundAt: v.string(),
  /** `null`: the server's own check found it. */
  foundBy: v.nullable(v.object({ name: v.string() })),
  returned: v.nullable(v.object({
    method: v.picklist(RETURN_METHODS),
    currency: v.picklist(KHQR_CURRENCIES),
    amount: v.number(),
    at: v.string(),
    reference: nullableString,
    note: v.string(),
    by: v.object({ name: v.string() }),
    recordedAt: v.string(),
  })),
})

export const khqrReviewsSchema = v.object({
  open: v.array(khqrReviewSchema),
  /** The latest returned ones, newest first. */
  returned: v.array(khqrReviewSchema),
  /** QRs whose automatic check ended in the last 30 days without an answer from Bakong (no token, refused, errors). */
  unchecked: v.number(),
  /** Open checks that have waited more than the grace period after they became eligible. */
  overdue: v.nullable(v.object({ count: v.number(), oldestAt: v.string() })),
  /** When automatic checks can resume after a Bakong rate limit. */
  bakongRetryAt: nullableString,
  /** Unchecked QRs the owner sent back with Check again (D298) that the server hasn't asked about yet. */
  rechecking: v.number(),
})

/** What Check again did (D298). */
export const khqrCheckAgainSchema = v.object({
  /** Unchecked QRs handed back to the server's check by this press (0 when the last ones are still waiting). */
  queued: v.number(),
  /** All of the cafe's QRs now waiting for their check again, this press's included. */
  rechecking: v.number(),
})

/** Whether this server can ask Bakong with the cafe's token. */
export const bakongConnectionTestSchema = v.variant('status', [
  v.object({ status: v.literal('connected') }),
  v.object({ status: v.literal('unavailable'), problem: v.picklist(KHQR_CHECK_PROBLEMS), detail: nullableString }),
])

const ADMIN_PAYMENTS = ['Admin: payments']
const adminCafePath = { slug: cafeSlugParam }

/** The riel rate (D101): `settings:manage`. */
export const adminExchangeRatesContract = {
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/exchange-rates', tags: ADMIN_PAYMENTS, summary: 'The riel rate in force and the latest changes' })
    .input(v.object(adminCafePath))
    .output(exchangeRatesSchema),
  set: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/exchange-rates', tags: ADMIN_PAYMENTS, summary: 'A new riel rate from now on (earlier ones stay in the history)' })
    .input(withPath(adminCafePath, setExchangeRateSchema))
    .output(exchangeRatesSchema),
}

/**
 * KHQR (D130, D131, D148, D266): settings and the Bakong token are `settings:manage`, and changing
 * where the cafe's payments go asks for the password again (D246, 403 `CONFIRMATION_REQUIRED`).
 * Reviews are `payment:review` (owners only; a support visit is refused).
 */
export const adminKhqrContract = {
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/khqr', tags: ADMIN_PAYMENTS, summary: 'The KHQR settings, and the Bakong token as Payments shows it' })
    .input(v.object(adminCafePath))
    .output(khqrSettingsOutputSchema),
  save: oc
    .route({ method: 'PUT', path: '/c/{slug}/admin/khqr', tags: ADMIN_PAYMENTS, summary: 'Save the receiving account and what customers see', description: 'Asks for the password again (403 `CONFIRMATION_REQUIRED`).' })
    .input(withPath(adminCafePath, khqrSettingsSchema))
    .output(khqrSettingsOutputSchema),
  saveToken: oc
    .route({ method: 'PUT', path: '/c/{slug}/admin/khqr/token', tags: ADMIN_PAYMENTS, summary: 'Save or replace the Bakong token (sealed; never answered)', description: 'Asks for the password again (403 `CONFIRMATION_REQUIRED`).' })
    .input(withPath(adminCafePath, bakongTokenSchema))
    .output(khqrSettingsOutputSchema),
  /** Answers the settings (200), not 204: the page shows them at once. */
  removeToken: oc
    .route({ method: 'DELETE', path: '/c/{slug}/admin/khqr/token', tags: ADMIN_PAYMENTS, summary: 'Remove the Bakong token (the counter\'s check turns off)', description: 'Answers the settings. Asks for the password again (403 `CONFIRMATION_REQUIRED`).', inputStructure: 'detailed' })
    .input(deleteAtVersion(adminCafePath))
    .output(khqrSettingsOutputSchema),
  test: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/khqr/test', tags: ADMIN_PAYMENTS, summary: 'Whether the cafe\'s token gets an answer from Bakong' })
    .input(v.object(adminCafePath))
    .output(bakongConnectionTestSchema),
  reviews: {
    list: oc
      .route({ method: 'GET', path: '/c/{slug}/admin/khqr/reviews', tags: ADMIN_PAYMENTS, summary: 'KHQR payments an order couldn\'t take' })
      .input(v.object(adminCafePath))
      .output(khqrReviewsSchema),
    /**
     * Asks Bakong once more about QRs whose automatic checks ended without an answer (D298): the
     * server's next runs do it. Nothing is paid or refunded by this call.
     */
    checkAgain: oc
      .route({ method: 'POST', path: '/c/{slug}/admin/khqr/reviews/check-again', tags: ADMIN_PAYMENTS, summary: 'Check unchecked KHQR payments with Bakong again', description: `Hands at most ${KHQR_CHECK_AGAIN_LIMIT} of the QRs counted as unchecked back to the server's check; none while earlier ones still wait. 409 \`KHQR_NOT_SET_UP\` without a Bakong token.` })
      .input(v.object(adminCafePath))
      .output(khqrCheckAgainSchema),
    /** Records only: nothing is sent to the customer's bank. */
    recordReturn: idempotent({ method: 'POST', path: '/c/{slug}/admin/khqr/reviews/{reviewId}/return', tags: ADMIN_PAYMENTS, summary: 'Record how a review case\'s money went back' })
      .input(withPath({ ...adminCafePath, reviewId: pathIdParam }, recordKhqrReturnSchema))
      .output(khqrReviewSchema),
  },
}
