import { answerWithStatus, api, branch, customer, idempotencyKey, publicCafe, signedIn } from '#server/orpc/base'
import { createOrderReadyLink, orderReadyAlert } from '#server/features/notifications'
import { cancelMyOrder, cancelOrderAtCounter, checkKhqrCharge, completeOrder, createKhqrCharge, getCheckoutQuote, getCounterOrder, getCounterOrderHistory, getOrder, itemSalesReport, listCounterQueue, listFinishedToday, listMyOrders, markOrderReady, orderHistory, orderHistoryDetail, payOrder, placeOrder, reportBranches, reportSummary } from '#server/features/orders'

const orderIdOf = (event: Parameters<typeof readIdParam>[0]) => readIdParam(event, 'orderId', 'This order')

/**
 * The lines priced as the branch sells them now, with what's wrong per line (D98). Public and
 * read-only; placing the order prices it again.
 */
export const publicCheckoutProcedures = api.public.checkout.router({
  quote: api.public.checkout.quote
    .use(publicCafe())
    .handler(({ context, input: { slug: _slug, ...quote } }) => getCheckoutQuote(useDb(), context.tenant.id, quote)),
})

/** The customer's own orders (D99, D106, D156): another customer's order is 404. */
export const shopOrdersProcedures = api.shop.orders.router({
  list: api.shop.orders.list
    .use(signedIn())
    .handler(({ context, input: { slug: _slug, ...query } }) => listMyOrders(useDb(), context.actor, query)),

  /** 201; 200 when the key replays an earlier placement, which notifies nobody again. */
  place: api.shop.orders.place
    .use(customer())
    .use(idempotencyKey())
    .handler(async ({ context, input: { slug: _slug, ...input } }) => {
      const { orderId, replayed } = await placeOrder(useDb(), context.actor, input, context.idempotencyKey)
      if (!replayed) sendOrderEventsNow(context.event, { tenantId: context.actor.tenantId, orderId }, 'orders.placed')
      if (replayed) answerWithStatus(context.event, 200)
      return getOrder(useDb(), context.actor, orderId)
    }),

  get: api.shop.orders.get
    .use(signedIn())
    .handler(({ context }) => getOrder(useDb(), context.actor, orderIdOf(context.event))),

  /** While it's unpaid (D45), at the version the customer saw. */
  cancel: api.shop.orders.cancel
    .use(customer())
    .use(idempotencyKey())
    .handler(({ context, input: { slug: _s, orderId: _o, ...input } }) => cancelMyOrder(useDb(), context.actor, orderIdOf(context.event), input, context.idempotencyKey)),

  // "Message me when it's ready" on Telegram (D157), for the customer's own order only.
  telegram: {
    status: api.shop.orders.telegram.status
      .use(signedIn())
      .handler(async ({ context }) => {
        const order = await getOrder(useDb(), context.actor, orderIdOf(context.event))
        return orderReadyAlert(useDb(), context.actor.tenantId, order.id, useTelegram(context.event))
      }),

    link: api.shop.orders.telegram.link
      .use(customer())
      .handler(async ({ context }) => {
        const { settings } = requireTelegram(context.event)
        const order = await getOrder(useDb(), context.actor, orderIdOf(context.event))
        return createOrderReadyLink(useDb(), context.actor.tenantId, order, settings)
      }),
  },
})

/** A branch's queue (D101): the role at the path's branch; the order must be the branch's. */
export const counterOrdersProcedures = api.counter.orders.router({
  queue: api.counter.orders.queue
    .use(branch({ order: ['read'] }))
    .handler(({ context }) => listCounterQueue(useDb(), context.actor)),

  finished: api.counter.orders.finished
    .use(branch({ order: ['read'] }))
    .handler(({ context }) => listFinishedToday(useDb(), context.actor)),

  get: api.counter.orders.get
    .use(branch({ order: ['read'] }))
    .handler(({ context }) => getCounterOrder(useDb(), context.actor, orderIdOf(context.event))),

  history: api.counter.orders.history
    .use(branch({ order: ['read'] }))
    .handler(({ context }) => getCounterOrderHistory(useDb(), context.actor, orderIdOf(context.event))),

  ready: api.counter.orders.ready
    .use(branch({ order: ['ready'] }))
    .use(idempotencyKey())
    .handler(async ({ context, input: { slug: _s, branchId: _b, orderId: _o, ...input } }) => {
      const orderId = orderIdOf(context.event)
      const order = await markOrderReady(useDb(), context.actor, orderId, input, context.idempotencyKey)
      sendOrderEventsNow(context.event, { tenantId: context.actor.tenantId, orderId }, 'orders.ready')
      return order
    }),

  complete: api.counter.orders.complete
    .use(branch({ order: ['complete'] }))
    .use(idempotencyKey())
    .handler(({ context, input: { slug: _s, branchId: _b, orderId: _o, ...input } }) => completeOrder(useDb(), context.actor, orderIdOf(context.event), input, context.idempotencyKey)),

  pay: api.counter.orders.pay
    .use(branch({ payment: ['collect'] }))
    .use(idempotencyKey())
    .handler(async ({ context, input: { slug: _s, branchId: _b, orderId: _o, ...input } }) => {
      const orderId = orderIdOf(context.event)
      const order = await payOrder(useDb(), context.actor, orderId, input, context.idempotencyKey)
      sendOrderEventsNow(context.event, { tenantId: context.actor.tenantId, orderId }, 'orders.paid')
      return order
    }),

  cancel: api.counter.orders.cancel
    .use(branch({ order: ['cancel'] }))
    .use(idempotencyKey())
    .handler(({ context, input: { slug: _s, branchId: _b, orderId: _o, ...input } }) => cancelOrderAtCounter(useDb(), context.actor, orderIdOf(context.event), input, context.idempotencyKey)),

  // KHQR at the counter (D130, D131).
  khqr: {
    create: api.counter.orders.khqr.create
      .use(branch({ payment: ['collect'] }))
      .handler(({ context, input: { slug: _s, branchId: _b, orderId: _o, ...input } }) => createKhqrCharge(useDb(), context.actor, orderIdOf(context.event), input)),

    /** Paid: the payment is recorded as the cashier who asked, and the customer told. */
    check: api.counter.orders.khqr.check
      .use(branch({ payment: ['collect'] }))
      .handler(async ({ context }) => {
        const orderId = orderIdOf(context.event)
        const chargeId = readIdParam(context.event, 'chargeId', 'This QR')
        const check = await checkKhqrCharge(useDb(), context.actor, orderId, chargeId, await useBakong(context.event, context.actor.tenantId))
        if (check.status === 'paid') sendOrderEventsNow(context.event, { tenantId: context.actor.tenantId, orderId }, 'orders.paid')
        return check
      }),
  },
})

/**
 * A manager's reports at the counter (D198): `report:read` at the path's branch, and always that
 * branch's numbers (the contract puts the path's `branchId` over the query's).
 */
export const counterReportsProcedures = api.counter.reports.router({
  branches: api.counter.reports.branches
    .use(branch({ report: ['read'] }))
    .handler(async ({ context }) => (await reportBranches(useDb(), context.actor.tenantId)).filter(row => row.id === context.actor.branchId)),

  summary: api.counter.reports.summary
    .use(branch({ report: ['read'] }))
    .handler(({ context, input: { slug: _slug, ...query } }) => reportSummary(useDb(), context.actor.tenantId, { ...query, branchId: context.actor.branchId })),

  items: api.counter.reports.items
    .use(branch({ report: ['read'] }))
    .handler(({ context, input: { slug: _slug, ...query } }) => itemSalesReport(useDb(), context.actor.tenantId, { ...query, branchId: context.actor.branchId })),

  orders: {
    list: api.counter.reports.orders.list
      .use(branch({ report: ['read'] }))
      .handler(({ context, input: { slug: _slug, ...query } }) => orderHistory(useDb(), context.actor.tenantId, { ...query, branchId: context.actor.branchId })),

    /** Scoped to the path's branch: another branch's order is 404. */
    get: api.counter.reports.orders.get
      .use(branch({ report: ['read'] }))
      .handler(({ context }) => orderHistoryDetail(useDb(), context.actor.tenantId, orderIdOf(context.event), { branchId: context.actor.branchId })),
  },
})
