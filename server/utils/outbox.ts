import type { H3Event } from 'h3'
import { accountMailHandlers, cloudflareEmailSender, consoleSender, tenantById } from '#server/features/identity'
import type { EmailBinding, MailSender } from '#server/features/identity'
import { deliverDue, queueKhqrReviewAlert, queueOrderAlert, sendOrderReadyAlert } from '#server/features/notifications'
import { ORDER_EVENTS } from '#server/features/orders'
import { deliverOutbox } from '#server/features/platform'
import { cafeRequestMailHandlers } from '#server/features/tenants'
import type { OutboxHandler } from '#server/features/platform'
import { log } from '#server/utils/log'

/**
 * Cloudflare Email Sending when the Worker has its `EMAIL` binding (D212; Nitro keeps the Worker's
 * env in `globalThis.__env__` for requests and cron runs alike, as NuxtHub's bindings do). Without
 * one, the dev server prints mail to the console; anything else throws, so the messages stay queued
 * (and are logged as failing) rather than put one-time links into production logs.
 */
function mailSender(): MailSender {
  const { mail } = useRuntimeConfig()
  const binding = (globalThis as { __env__?: { EMAIL?: EmailBinding } }).__env__?.EMAIL
  if (binding) {
    if (!mail.from) throw new Error('Set NUXT_MAIL_FROM (an address on the onboarded sending domain) to send mail.')
    return cloudflareEmailSender({ binding, from: mail.from, fromName: mail.fromName })
  }
  if (import.meta.dev) return consoleSender()
  throw new Error('No EMAIL binding (Cloudflare Email Sending) to send mail.')
}

/**
 * The Telegram alerts for an order event (D113), to the chats of the order's tenant (the message's,
 * D138): saved as deliveries, then sent at once (what fails is retried by `notifications:deliver`).
 * Without a bot there's nothing to do, and the event is done.
 */
async function orderAlert(tenantId: string | null, kind: 'new_order' | 'payment', orderId: unknown) {
  const settings = useTelegram()
  if (!settings || !tenantId || typeof orderId !== 'string') return
  const db = useDb()
  // "Open order" opens the order's own cafe's counter (`/c/<slug>/counter/…`, D141).
  const tenant = await tenantById(db, tenantId)
  const ids = await queueOrderAlert(db, tenantId, kind, orderId, tenant ? cafeSiteUrl(tenant.slug) : undefined)
  await deliverDue(db, telegramApi(settings), undefined, { ids, budgetMs: 5000 })
}

/**
 * A KHQR payment the order couldn't take, to the chats the owner chose for operational alerts
 * (D298). Without a bot there's nothing to do, and the event is done.
 */
async function khqrReviewAlert(tenantId: string | null, reviewId: unknown) {
  const settings = useTelegram()
  if (!settings || !tenantId || typeof reviewId !== 'string') return
  const db = useDb()
  const tenant = await tenantById(db, tenantId)
  const ids = await queueKhqrReviewAlert(db, tenantId, reviewId, tenant ? cafeSiteUrl(tenant.slug) : undefined)
  await deliverDue(db, telegramApi(settings), undefined, { ids, budgetMs: 5000 })
}

/**
 * "Your order is ready" to the customer's own chat, when they asked for it on their order page
 * (D157). Nothing to do without a bot or without a chat; Telegram's refusal throws, so the outbox
 * retries.
 */
async function orderReady(tenantId: string | null, orderId: unknown) {
  const settings = useTelegram()
  if (!settings || !tenantId || typeof orderId !== 'string') return
  const db = useDb()
  const tenant = await tenantById(db, tenantId)
  await sendOrderReadyAlert(db, telegramApi(settings), tenantId, orderId, tenant ? cafeSiteUrl(tenant.slug) : undefined)
}

/**
 * One handler per outbox message kind, from the feature that owns it. A message whose kind has no
 * handler is retried, then marked `failed`, so a missing handler shows up in the logs instead of
 * losing messages silently. Used by `platform:deliver-outbox` and by `sendOrderEventsNow`.
 */
export function outboxHandlers(): Record<string, OutboxHandler> {
  const send: MailSender = message => mailSender()(message)
  return {
    ...accountMailHandlers(send, { appName: useRuntimeConfig().mail.appName }),
    ...cafeRequestMailHandlers(send, { appName: useRuntimeConfig().mail.appName, siteUrl: useRuntimeConfig().public.siteUrl as string | undefined }),
    [ORDER_EVENTS.placed]: message => orderAlert(message.tenantId, 'new_order', message.payload.orderId),
    [ORDER_EVENTS.paid]: message => orderAlert(message.tenantId, 'payment', message.payload.orderId),
    [ORDER_EVENTS.ready]: message => orderReady(message.tenantId, message.payload.orderId),
    [ORDER_EVENTS.khqrReview]: message => khqrReviewAlert(message.tenantId, message.payload.reviewId),
  }
}

/**
 * Sends the order events this request just wrote (an order placed, a payment recorded, an order
 * ready) right after the answer, so the Telegram message arrives within seconds instead of at the next minute's
 * `platform:deliver-outbox` (D150). The work runs after the response (`waitUntil`); each message is
 * claimed first, so the scheduled run never sends it twice, and anything that fails here is retried
 * by that run. Never fails the request.
 */
export function sendOrderEventsNow(event: H3Event, order: { tenantId: string, orderId: string }, kind: (typeof ORDER_EVENTS)[keyof typeof ORDER_EVENTS]) {
  const work = deliverOutbox(useDb(), outboxHandlers(), { kinds: [kind], order, limit: 1 })
    .then((report) => {
      for (const failure of report.failures) log('warn', 'Order event will be retried by the scheduled run', failure, event)
    })
    .catch(error => log('warn', 'Could not send order events now; the scheduled run will', { error: error instanceof Error ? error.message : String(error) }, event))
  event.waitUntil(work)
}
