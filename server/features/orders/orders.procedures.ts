import { admin, answerWithStatus, api, branch, confirmed, customer, idempotencyKey, includes, publicCafe, signedIn, telegram } from '#server/orpc/base'
import { listOrderTables } from '#server/features/branches'
import { createOrderReadyLink, listDestinations, orderReadyAlert, sendReport } from '#server/features/notifications'
import { checkKhqrAgain, getExchangeRates, getKhqrSettings, listKhqrReviews, recordKhqrReturn, removeBakongToken, saveBakongToken, saveKhqrSettings, setExchangeRate, testBakongConnection, cancelMyOrder, cancelOrderAtCounter, checkKhqrCharge, completeOrder, csvDownload, createKhqrCharge, getCheckoutQuote, getCounterOrder, getCounterOrderHistory, getOrder, itemSalesExport, itemSalesReport, listCounterQueue, listFinishedToday, listMyOrders, markOrderReady, orderHistory, orderHistoryDetail, orderHistoryExport, payOrder, placeCounterOrder, placeOrder, previewTelegramReport, refundOrder, reportBranches, reportSummary, reportToday, reviewedTelegramReport, summaryExport } from '#server/features/orders'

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
    .handler(async ({ context }) => {
      const order = await getOrder(useDb(), context.actor, orderIdOf(context.event))
      // Only tracking needs a clock. Keep snapshots and idempotent write replies stable.
      return { ...order, serverTime: new Date().toISOString() }
    }),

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
    .handler(({ context, input }) => listFinishedToday(useDb(), context.actor, new Date(), input.cursor)),

  tables: api.counter.orders.tables
    .use(branch({ order: ['create'] }))
    .handler(({ context }) => listOrderTables(useDb(), context.actor.tenantId, context.actor.branchId)),

  /** For a customer at the counter (D339). 201; 200 when the key replays it, which notifies nobody again. */
  create: api.counter.orders.create
    .use(branch({ order: ['create'] }))
    .use(idempotencyKey())
    .handler(async ({ context, input: { slug: _s, branchId: _b, ...input } }) => {
      const { orderId, replayed } = await placeCounterOrder(useDb(), context.actor, input, context.idempotencyKey)
      if (!replayed) sendOrderEventsNow(context.event, { tenantId: context.actor.tenantId, orderId }, 'orders.placed')
      if (replayed) answerWithStatus(context.event, 200)
      return getCounterOrder(useDb(), context.actor, orderId)
    }),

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

/**
 * The admin's reports (step 8.1, D110, D111): any active branch of the cafe, named in the query.
 * `report:read` to read, `report:export` (owners) for CSV and Telegram (D112), which need a plan with
 * full reports (D328). The pages' dates depend on the plan too: the service checks those.
 */
export const adminReportsProcedures = api.admin.reports.router({
  branches: api.admin.reports.branches
    .use(admin({ report: ['read'] }))
    .handler(({ context }) => reportBranches(useDb(), context.actor.tenantId)),

  today: api.admin.reports.today
    .use(admin({ report: ['read'] }))
    .handler(({ context }) => reportToday(useDb(), context.actor.tenantId)),

  summary: api.admin.reports.summary
    .use(admin({ report: ['read'] }))
    .handler(({ context, input: { slug: _slug, ...query } }) => reportSummary(useDb(), context.actor.tenantId, query)),

  items: api.admin.reports.items
    .use(admin({ report: ['read'] }))
    .handler(({ context, input: { slug: _slug, ...query } }) => itemSalesReport(useDb(), context.actor.tenantId, query)),

  orders: {
    list: api.admin.reports.orders.list
      .use(admin({ report: ['read'] }))
      .handler(({ context, input: { slug: _slug, ...query } }) => orderHistory(useDb(), context.actor.tenantId, query)),

    get: api.admin.reports.orders.get
      .use(admin({ report: ['read'] }))
      .handler(({ context }) => orderHistoryDetail(useDb(), context.actor.tenantId, readIdParam(context.event, 'id', 'This order'))),

    /**
     * Two checks (D233): the admin's own (the detail's `report:read`, which also refuses a support
     * visit), then `payment:refund`, a branch permission only owners hold (D45), on the path's branch.
     */
    refund: api.admin.reports.orders.refund
      .use(admin({ report: ['read'] }))
      .use(branch({ payment: ['refund'] }))
      .use(idempotencyKey())
      .handler(({ context, input: { slug: _s, branchId: _b, orderId: _o, ...input } }) => refundOrder(useDb(), context.actor, orderIdOf(context.event), input, context.idempotencyKey)),
  },

  csv: {
    summary: api.admin.reports.csv.summary
      .use(admin({ report: ['export'] }))
      .use(includes('fullReports'))
      .handler(async ({ context, input: { slug: _slug, ...query } }) => csvDownload(await summaryExport(useDb(), context.actor.tenantId, query))),

    items: api.admin.reports.csv.items
      .use(admin({ report: ['export'] }))
      .use(includes('fullReports'))
      .handler(async ({ context, input: { slug: _slug, ...query } }) => csvDownload(await itemSalesExport(useDb(), context.actor.tenantId, query))),

    orders: api.admin.reports.csv.orders
      .use(admin({ report: ['export'] }))
      .use(includes('fullReports'))
      .handler(async ({ context, input: { slug: _slug, ...query } }) => csvDownload(await orderHistoryExport(useDb(), context.actor.tenantId, query))),
  },

  /** Not the Telegram page's settings permission: whoever may export may choose a chat. */
  destinations: api.admin.reports.destinations
    .use(admin({ report: ['export'] }))
    .use(includes('fullReports'))
    .handler(async ({ context }) => {
      if (!useTelegram(context.event)) return { enabled: false, destinations: [] }
      return { enabled: true, destinations: await listDestinations(useDb(), context.actor.tenantId) }
    }),

  telegramPreview: api.admin.reports.telegramPreview
    .use(telegram())
    .use(admin({ report: ['export'] }))
    .use(includes('fullReports'))
    .handler(({ context, input: { slug: _slug, attachCsv, ...report } }) =>
      previewTelegramReport(useDb(), context.actor.tenantId, report, attachCsv)),

  /** The server builds the message from the report's query, never the page (D112). */
  send: api.admin.reports.send
    .use(telegram())
    .use(admin({ report: ['export'] }))
    .use(includes('fullReports'))
    .use(idempotencyKey())
    .handler(({ context, input: { slug: _slug, recover, preview, ...input } }) => {
      const db = useDb()
      return sendReport(db, context.telegram.api, context.actor, context.idempotencyKey, input, async () => {
        const message = await reviewedTelegramReport(db, context.actor.tenantId, input.report, input.attachCsv, preview)
        return {
          subject: message.subject,
          html: message.html,
          document: message.csv ? { filename: message.csv.filename, content: message.csv.csv } : undefined,
          audit: message.audit,
        }
      }, undefined, recover ? 'recover' : 'send')
    }),
})

/** The riel rate (D101): a setting. */
export const adminExchangeRatesProcedures = api.admin.exchangeRates.router({
  get: api.admin.exchangeRates.get
    .use(admin({ settings: ['manage'] }))
    .handler(({ context }) => getExchangeRates(useDb(), context.actor.tenantId)),

  set: api.admin.exchangeRates.set
    .use(admin({ settings: ['manage'] }))
    .handler(({ context, input: { slug: _slug, ...input } }) => setExchangeRate(useDb(), context.actor, input)),
})

/**
 * KHQR (D130, D148, D266). Where the cafe's payments go asks for the password again (D246), after
 * the permission and before the body. The token is sealed and never answered.
 */
export const adminKhqrProcedures = api.admin.khqr.router({
  get: api.admin.khqr.get
    .use(admin({ settings: ['manage'] }))
    .handler(({ context }) => getKhqrSettings(useDb(), context.actor.tenantId, bakongTokenStorage(context.event))),

  save: api.admin.khqr.save
    .use(admin({ settings: ['manage'] }))
    .use(confirmed())
    .handler(({ context, input: { slug: _slug, ...input } }) => saveKhqrSettings(useDb(), context.actor, input, new Date(), bakongTokenStorage(context.event))),

  saveToken: api.admin.khqr.saveToken
    .use(admin({ settings: ['manage'] }))
    .use(confirmed())
    .handler(({ context, input: { slug: _slug, ...input } }) => saveBakongToken(useDb(), context.actor, input, bakongSetup(context.event))),

  removeToken: api.admin.khqr.removeToken
    .use(admin({ settings: ['manage'] }))
    .use(confirmed())
    .handler(({ context, input }) => removeBakongToken(useDb(), context.actor, input.query, bakongSetup(context.event))),

  test: api.admin.khqr.test
    .use(admin({ settings: ['manage'] }))
    .handler(async ({ context }) => testBakongConnection(await useBakong(context.event, context.actor.tenantId))),

  reviews: {
    /** Owners only: not a support permission, so a platform support visit is refused. */
    list: api.admin.khqr.reviews.list
      .use(admin({ payment: ['review'] }))
      .handler(({ context }) => listKhqrReviews(useDb(), context.actor.tenantId)),

    /** Owners only, like the list (D298). Not money: a second press reopens nothing, so no key. */
    checkAgain: api.admin.khqr.reviews.checkAgain
      .use(admin({ payment: ['review'] }))
      .handler(({ context }) => checkKhqrAgain(useDb(), context.actor)),

    recordReturn: api.admin.khqr.reviews.recordReturn
      .use(admin({ payment: ['review'] }))
      .use(idempotencyKey())
      .handler(({ context, input: { slug: _s, reviewId: _r, ...input } }) => recordKhqrReturn(useDb(), context.actor, readIdParam(context.event, 'reviewId', 'This payment to review'), input, context.idempotencyKey)),
  },
})
