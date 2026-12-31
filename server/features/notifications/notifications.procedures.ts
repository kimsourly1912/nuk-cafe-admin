import type { H3Event } from 'h3'
import { admin, api, telegram } from '#server/orpc/base'
import { cancelLink, confirmLink, createLink, deliverySnapshot, disconnectDestination, getLink, listDeliveries, retryDelivery, sendTestMessage, setNotificationRule, telegramOverview } from '#server/features/notifications'

const linkIdOf = (event: H3Event) => readIdParam(event, 'id', 'This link')
const chatIdOf = (event: H3Event) => readIdParam(event, 'id', 'This Telegram chat')
const messageIdOf = (event: H3Event) => readIdParam(event, 'id', 'This message')

/**
 * Telegram (8.1c, 8.1d, D112, D113): `settings:manage`. Without a bot on this server, everything
 * but the overview is 404 (`telegram()`), before the cafe's access check, as the file routes did.
 */
export const adminTelegramProcedures = api.admin.telegram.router({
  /** Whether Telegram is set up here: the page says so instead of a 404. */
  overview: api.admin.telegram.overview
    .use(admin({ settings: ['manage'] }))
    .handler(({ context }) => telegramOverview(useDb(), context.actor.tenantId, useTelegram(context.event))),

  links: {
    create: api.admin.telegram.links.create
      .use(telegram())
      .use(admin({ settings: ['manage'] }))
      .handler(({ context, input: { slug: _slug, ...input } }) => createLink(useDb(), context.actor, context.telegram.settings, input)),

    get: api.admin.telegram.links.get
      .use(telegram())
      .use(admin({ settings: ['manage'] }))
      .handler(({ context }) => getLink(useDb(), context.actor, linkIdOf(context.event))),

    cancel: api.admin.telegram.links.cancel
      .use(telegram())
      .use(admin({ settings: ['manage'] }))
      .handler(({ context }) => cancelLink(useDb(), context.telegram.api, context.actor, linkIdOf(context.event))),

    confirm: api.admin.telegram.links.confirm
      .use(telegram())
      .use(admin({ settings: ['manage'] }))
      .handler(({ context }) => confirmLink(useDb(), context.telegram.api, context.telegram.settings, context.actor, linkIdOf(context.event))),
  },

  destinations: {
    disconnect: api.admin.telegram.destinations.disconnect
      .use(telegram())
      .use(admin({ settings: ['manage'] }))
      .handler(async ({ context, input }) => {
        await disconnectDestination(useDb(), context.telegram.api, context.actor, chatIdOf(context.event), input.version)
      }),

    test: api.admin.telegram.destinations.test
      .use(telegram())
      .use(admin({ settings: ['manage'] }))
      .handler(({ context }) => sendTestMessage(useDb(), context.telegram.api, context.actor, chatIdOf(context.event))),
  },

  setRule: api.admin.telegram.setRule
    .use(telegram())
    .use(admin({ settings: ['manage'] }))
    .handler(({ context, input: { slug: _slug, ...input } }) => setNotificationRule(useDb(), context.actor, input)),

  deliveries: {
    list: api.admin.telegram.deliveries.list
      .use(telegram())
      .use(admin({ settings: ['manage'] }))
      .handler(async ({ context }) => ({ deliveries: await listDeliveries(useDb(), context.actor.tenantId) })),

    get: api.admin.telegram.deliveries.get
      .use(telegram())
      .use(admin({ settings: ['manage'] }))
      .handler(({ context }) => deliverySnapshot(useDb(), context.actor.tenantId, messageIdOf(context.event))),

    /** A report's message is sent again only for whoever may export reports (D112). */
    retry: api.admin.telegram.deliveries.retry
      .use(telegram())
      .use(admin({ settings: ['manage'] }))
      .handler(({ context }) => retryDelivery(useDb(), context.telegram.api, context.actor, messageIdOf(context.event), undefined, () => requirePermission(context.event, { report: ['export'] }))),
  },
})
