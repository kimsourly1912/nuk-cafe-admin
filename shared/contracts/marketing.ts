import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam, idSchema, pathIdParam, versionSchema, withPath } from './common'
import type { PromotionPhase } from './menu-promotions'

/**
 * Marketing channels and posts (step M2a, D164): the cafe's own Telegram channel, connected once,
 * and a promotion posted there (its poster, a caption and an Order now button), now or at a time.
 * `/api/admin/marketing/…`. Facebook Pages join as another kind of channel in M2b.
 */

export const CHANNEL_KINDS = ['telegram_channel'] as const
export type ChannelKind = typeof CHANNEL_KINDS[number]

/** `removed`: the bot is no longer an admin of the channel (removed by someone): reconnect it. */
export const CHANNEL_STATUSES = ['connected', 'removed', 'disconnected'] as const
export type ChannelStatus = typeof CHANNEL_STATUSES[number]

export type MarketingChannel = v.InferOutput<typeof marketingChannelSchema>

/** How long a channel's connect code works. */
export const CHANNEL_LINK_MINUTES = 15

export const CHANNEL_LINK_STATUSES = ['waiting', 'confirm', 'connected', 'cancelled', 'expired'] as const
export type ChannelLinkStatus = typeof CHANNEL_LINK_STATUSES[number]

/** Connecting a channel: add the bot as its admin, post the code there, confirm here. */
export type ChannelLink = v.InferOutput<typeof channelLinkSchema>

export type NewChannelLink = v.InferOutput<typeof newChannelLinkSchema>

/** The `/connect` code: 10 characters of base32, easy to copy and impossible to guess in 15 minutes. */
export const CHANNEL_CODE_PATTERN = /^[A-Z2-7]{10}$/

// --- Posts ---

export const POST_STATUSES = ['pending', 'sent', 'failed', 'cancelled'] as const
export type PostStatus = typeof POST_STATUSES[number]

/** Telegram allows 1,024 characters under a photo; the menu link is a button, not in the text. */
export const POST_CAPTION_MAX = 1000
/** How far ahead a post can be scheduled. */
export const POST_SCHEDULE_MAX_DAYS = 30
/** Tries before a post is given up on (Telegram's "wait" doesn't count). */
export const POST_MAX_ATTEMPTS = 5

export type MarketingPost = v.InferOutput<typeof marketingPostSchema>

/**
 * `POST …/promotions/{id}/posts` (header `Idempotency-Key`): one post per channel. `at`: when
 * (ISO 8601); omitted or `null`: now. Only a scheduled or live promotion can be posted.
 */
export const createPostsSchema = v.strictObject({
  channelIds: v.pipe(v.array(idSchema), v.minLength(1, 'Choose at least one channel'), v.maxLength(10), v.check(ids => new Set(ids).size === ids.length, 'Each channel once')),
  caption: v.pipe(v.string(), v.trim(), v.minLength(1, 'Write a caption'), v.maxLength(POST_CAPTION_MAX, `At most ${POST_CAPTION_MAX} characters`)),
  withPoster: v.optional(v.boolean(), true),
  at: v.optional(v.nullable(v.pipe(v.string(), v.isoTimestamp('A date and time'))), null),
})
export type CreatePostsInput = v.InferOutput<typeof createPostsSchema>

export const postVersionSchema = v.strictObject({ version: versionSchema })
export type PostVersionInput = v.InferOutput<typeof postVersionSchema>

export const channelVersionSchema = v.strictObject({ version: versionSchema })

// --- Where orders came from ---

/**
 * An order placed after opening a post's link (`?src=telegram`): kept on the order (D164) so a
 * promotion's page can say how many came from each channel.
 */
export const ORDER_SOURCES = ['telegram', 'facebook'] as const
export type OrderSource = typeof ORDER_SOURCES[number]

/** The menu link a post's button opens: the cafe's menu with the offer open, marked as from the channel. */
export function postMenuUrl(cafeUrl: string, promotionId: string, source: OrderSource): string {
  return `${cafeUrl.replace(/\/+$/, '')}?promo=${encodeURIComponent(promotionId)}&src=${source}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** `2026-10-21` as "21 Oct". */
const dayText = (date: string) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`

/** A caption to start from: the name with the badge, the description, and when: the first day only while it hasn't started. */
export function defaultCaption(promotion: { name: string, label: string, description: string, phase: PromotionPhase, startsOn: string, endsOn: string | null }): string {
  const { startsOn, endsOn } = promotion
  let when = endsOn ? `Until ${dayText(endsOn)}.` : ''
  if (promotion.phase === 'scheduled') {
    if (endsOn === null) when = `From ${dayText(startsOn)}.`
    else when = endsOn === startsOn ? `Only on ${dayText(startsOn)}.` : `From ${dayText(startsOn)} until ${dayText(endsOn)}.`
  }
  return [`${promotion.name}: ${promotion.label}`, promotion.description, when].filter(Boolean).join('\n\n')
}

/** A post can't go out after the promotion's last day: the dialog and the server say it the same way. */
export const afterLastDayText = (endsOn: string) => `The promotion's last day is ${dayText(endsOn)} ${endsOn.slice(0, 4)}. Choose an earlier time.`

/** `GET /api/admin/marketing/channels`: whether this server has a Telegram bot, and the cafe's channels. */
export type MarketingChannels = v.InferOutput<typeof marketingChannelsSchema>

// --- Response schemas (D291) ---

export const marketingPostSchema = v.object({
  id: v.string(),
  promotionId: v.string(),
  channel: v.object({ id: v.string(), title: v.string(), kind: v.picklist(CHANNEL_KINDS) }),
  /**
   * `pending`: waiting for its time (`scheduledAt`), or being sent / retried (`attempts` > 0).
   * `cancelled`: by an admin before it went out, because the promotion ended first, or because the cafe was
   * paused when it was due.
   */
  status: v.picklist(POST_STATUSES),
  caption: v.string(),
  withPoster: v.boolean(),
  scheduledAt: v.string(),
  attempts: v.number(),
  sentAt: v.nullable(v.string()),
  /** The post in the channel (`t.me/<channel>/<id>`), once sent. */
  url: v.nullable(v.string()),
  /** Why it failed or was cancelled, safe to show. */
  reason: v.nullable(v.string()),
  createdBy: v.nullable(v.string()),
  createdAt: v.string(),
  version: v.number(),
})

export const marketingChannelSchema = v.object({
  id: v.string(),
  kind: v.picklist(CHANNEL_KINDS),
  title: v.string(),
  /** `@name` of a public channel; `null` for a private one. */
  username: v.nullable(v.string()),
  /** Subscribers when it was connected. */
  subscriberCount: v.nullable(v.number()),
  status: v.picklist(['connected', 'removed'] satisfies Exclude<ChannelStatus, 'disconnected'>[]),
  connectedBy: v.nullable(v.string()),
  connectedAt: v.string(),
  version: v.number(),
})

/** Connecting a channel: add the bot as its admin, post the code there, confirm here. */
export const channelLinkSchema = v.object({
  id: v.string(),
  status: v.picklist(CHANNEL_LINK_STATUSES),
  expiresAt: v.string(),
  /** The channel the code was posted in (`confirm` onwards). */
  channel: v.nullable(v.object({ title: v.string(), username: v.nullable(v.string()), subscriberCount: v.nullable(v.number()) })),
  channelId: v.nullable(v.string()),
})

export const newChannelLinkSchema = v.object({
  ...channelLinkSchema.entries,
  /** What to post in the channel: `/connect ABCD2345EF`. Only in this answer. */
  command: v.string(),
  /** Opens Telegram to add the bot to a channel as an admin that can post. */
  addBotUrl: v.string(),
  botUsername: v.string(),
})

/** Whether this server has a Telegram bot, and the cafe's channels. */
export const marketingChannelsSchema = v.object({
  telegram: v.object({ enabled: v.boolean(), botUsername: v.nullable(v.string()) }),
  channels: v.array(marketingChannelSchema),
})

const MARKETING = ['Admin: marketing']
const cafePath = { slug: cafeSlugParam }

/**
 * The cafe's marketing channels and posts (M2a, D164): channels are `settings:manage` (listing
 * them `menu:read`, for posting), posts `menu:write`. Telegram's actions are 404 without a bot on
 * this server, checked after the permission, as the file routes did.
 */
export const adminMarketingContract = {
  channels: {
    list: oc
      .route({ method: 'GET', path: '/c/{slug}/admin/marketing/channels', tags: MARKETING, summary: 'The cafe\'s channels, and whether this server has a bot' })
      .input(v.object(cafePath))
      .output(marketingChannelsSchema),
    disconnect: oc
      .route({ method: 'POST', path: '/c/{slug}/admin/marketing/channels/{channelId}/disconnect', tags: MARKETING, summary: 'Post nothing more there (the bot leaves; posts stay)', successStatus: 204 })
      .input(withPath({ ...cafePath, channelId: pathIdParam }, channelVersionSchema))
      .output(v.undefined()),
    links: {
      create: oc
        .route({ method: 'POST', path: '/c/{slug}/admin/marketing/channels/links', tags: MARKETING, summary: 'A one-time /connect code to post in the channel (15 minutes)', description: 'Needs a plan with promotions (403 `PLAN_REQUIRED`, D328).' })
        .input(v.object(cafePath))
        .output(newChannelLinkSchema),
      get: oc
        .route({ method: 'GET', path: '/c/{slug}/admin/marketing/channels/links/{id}', tags: MARKETING, summary: 'A connect code\'s progress' })
        .input(v.object({ ...cafePath, id: pathIdParam }))
        .output(channelLinkSchema),
      cancel: oc
        .route({ method: 'POST', path: '/c/{slug}/admin/marketing/channels/links/{id}/cancel', tags: MARKETING, summary: 'Not that channel: the code ends and the bot leaves' })
        .input(v.object({ ...cafePath, id: pathIdParam }))
        .output(channelLinkSchema),
      confirm: oc
        .route({ method: 'POST', path: '/c/{slug}/admin/marketing/channels/links/{id}/confirm', tags: MARKETING, summary: 'Connect the channel the code was posted in', description: 'Needs a plan with promotions (403 `PLAN_REQUIRED`, D328).' })
        .input(v.object({ ...cafePath, id: pathIdParam }))
        .output(marketingChannelSchema),
    },
  },
  posts: {
    cancel: oc
      .route({ method: 'POST', path: '/c/{slug}/admin/marketing/posts/{postId}/cancel', tags: MARKETING, summary: 'A scheduled post won\'t go out' })
      .input(withPath({ ...cafePath, postId: pathIdParam }, postVersionSchema))
      .output(marketingPostSchema),
    retry: oc
      .route({ method: 'POST', path: '/c/{slug}/admin/marketing/posts/{postId}/retry', tags: MARKETING, summary: 'Send a failed post again now; the answer says how it went', description: 'Needs a plan with promotions (403 `PLAN_REQUIRED`, D328).' })
      .input(withPath({ ...cafePath, postId: pathIdParam }, postVersionSchema))
      .output(marketingPostSchema),
  },
}
