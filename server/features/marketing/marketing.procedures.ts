import type { H3Event } from 'h3'
import { admin, api, includes, telegram } from '#server/orpc/base'
import { cancelChannelLink, cancelPost, confirmChannelLink, createChannelLink, deliverDuePosts, disconnectChannel, getChannelLink, listChannels, listPosts, retryPost } from '#server/features/marketing'

const codeIdOf = (event: H3Event) => readIdParam(event, 'id', 'This connect code')
const postIdOf = (event: H3Event) => readIdParam(event, 'postId', 'This post')

/**
 * The cafe's marketing channels and posts (M2a, D164). Telegram's actions check the permission
 * first, then that this server has a bot (404 without), as the file routes did.
 */
export const adminMarketingProcedures = api.admin.marketing.router({
  channels: {
    /** For posting too, so `menu:read`; no bot here: no channels, and the page says why. */
    list: api.admin.marketing.channels.list
      .use(admin({ menu: ['read'] }))
      .handler(async ({ context }) => {
        const settings = useTelegram(context.event)
        return {
          telegram: { enabled: !!settings, botUsername: settings?.botUsername ?? null },
          channels: settings ? await listChannels(useDb(), context.actor.tenantId) : [],
        }
      }),

    /** Nothing more is posted there; the bot leaves the channel. Its posts stay. */
    disconnect: api.admin.marketing.channels.disconnect
      .use(admin({ settings: ['manage'] }))
      .use(telegram())
      .handler(async ({ context, input }) => {
        await disconnectChannel(useDb(), context.telegram.api, context.actor, readIdParam(context.event, 'channelId', 'This channel'), input.version)
      }),

    links: {
      create: api.admin.marketing.channels.links.create
        .use(admin({ settings: ['manage'] }))
        .use(includes('promotions'))
        .use(telegram())
        .handler(({ context }) => createChannelLink(useDb(), context.telegram.api, context.actor, context.telegram.settings)),

      get: api.admin.marketing.channels.links.get
        .use(admin({ settings: ['manage'] }))
        .use(telegram())
        .handler(({ context }) => getChannelLink(useDb(), context.actor, codeIdOf(context.event))),

      cancel: api.admin.marketing.channels.links.cancel
        .use(admin({ settings: ['manage'] }))
        .use(telegram())
        .handler(({ context }) => cancelChannelLink(useDb(), context.telegram.api, context.actor, codeIdOf(context.event))),

      confirm: api.admin.marketing.channels.links.confirm
        .use(admin({ settings: ['manage'] }))
        .use(includes('promotions'))
        .use(telegram())
        .handler(({ context }) => confirmChannelLink(useDb(), context.telegram.api, context.telegram.settings, context.actor, codeIdOf(context.event))),
    },
  },

  posts: {
    cancel: api.admin.marketing.posts.cancel
      .use(admin({ menu: ['write'] }))
      .handler(({ context, input: { slug: _s, postId: _p, ...input } }) => cancelPost(useDb(), context.actor, postIdOf(context.event), input)),

    /** Sent again now, before answering, so the answer says how it went. */
    retry: api.admin.marketing.posts.retry
      .use(admin({ menu: ['write'] }))
      .use(includes('promotions'))
      .use(telegram())
      .handler(async ({ context, input: { slug: _s, postId: _p, ...input } }) => {
        const db = useDb()
        const post = await retryPost(db, context.actor, postIdOf(context.event), input)
        await deliverDuePosts(db, context.telegram.api, readStoredObject, new Date(), { ids: [post.id] })
        return (await listPosts(db, context.actor.tenantId, post.promotionId)).find(p => p.id === post.id)!
      }),
  },
})
