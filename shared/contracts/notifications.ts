import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam, pathIdParam, withPath } from './common'

/**
 * Telegram (step 8.1c, docs/plans/reports.md, D112): the chats the cafe's messages go to, how an
 * admin connects one, and sending a report there. The bot's token and secrets never leave the
 * server; the app sees a destination's name and state only.
 */

export const DESTINATION_KINDS = ['private', 'group'] as const
export type DestinationKind = typeof DESTINATION_KINDS[number]

/**
 * - `connected`: messages can go there;
 * - `blocked`: the bot was removed from the group, or the person blocked it (Reconnect);
 * - `disconnected`: an admin disconnected it (kept for the history of what was sent).
 */
export const DESTINATION_STATUSES = ['connected', 'blocked', 'disconnected'] as const
export type DestinationStatus = typeof DESTINATION_STATUSES[number]

export type TelegramDestination = v.InferOutput<typeof telegramDestinationSchema>

/** `GET /api/admin/telegram`. */
export type TelegramOverview = v.InferOutput<typeof telegramOverviewSchema>

/** How long the Telegram page says that a chat stopped with its person's ownership. */
export const LOST_CHAT_DAYS = 30

/** How long a connect link works (and a group waits for its confirmation). */
export const TELEGRAM_LINK_MINUTES = 10

export const createTelegramLinkSchema = v.object({ kind: v.picklist(DESTINATION_KINDS) })
export type CreateTelegramLinkInput = v.InferOutput<typeof createTelegramLinkSchema>

/**
 * - `waiting`: the admin hasn't opened it in Telegram yet;
 * - `confirm`: a group admin added the bot to a group; the portal asks before connecting it;
 * - `connected`: done (`destinationId`);
 * - `cancelled`, `expired`: can't be used any more.
 */
export const TELEGRAM_LINK_STATUSES = ['waiting', 'confirm', 'connected', 'cancelled', 'expired'] as const
export type TelegramLinkStatus = typeof TELEGRAM_LINK_STATUSES[number]

export type TelegramLink = v.InferOutput<typeof telegramLinkSchema>

/** `POST /api/admin/telegram/links`: the link to open in Telegram, only in this answer. */
export type NewTelegramLink = v.InferOutput<typeof newTelegramLinkSchema>

export const destinationVersionSchema = v.object({ version: v.pipe(v.number(), v.integer(), v.minValue(1)) })

// --- Sending a report (report: ['export']) ---

export const SENDABLE_REPORTS = ['summary', 'items'] as const
export type SendableReport = typeof SENDABLE_REPORTS[number]

/**
 * A report to send, as the page shows it (`POST /api/admin/reports/telegram-preview` and `…/send`):
 * its kind and the page's query as the URL has it (text values), checked by the report's own query
 * schema on the server.
 */
export const reportMessageSchema = v.object({
  kind: v.picklist(SENDABLE_REPORTS),
  query: v.record(v.string(), v.pipe(v.string(), v.maxLength(200))),
})
export type ReportMessageInput = v.InferOutput<typeof reportMessageSchema>

export const reportPreviewInputSchema = v.object({
  ...reportMessageSchema.entries,
  attachCsv: v.optional(v.boolean(), false),
})
export type ReportPreviewInput = v.InferInput<typeof reportPreviewInputSchema>

const reportPreviewReceiptSchema = v.object({
  asOf: v.pipe(v.string(), v.isoTimestamp()),
  fingerprint: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
})
export type ReportPreviewReceipt = v.InferOutput<typeof reportPreviewReceiptSchema>

export const sendReportSchema = v.object({
  report: reportMessageSchema,
  destinationId: v.pipe(v.string(), v.minLength(1)),
  /** Also send the report's CSV as a file. */
  attachCsv: v.optional(v.boolean(), false),
  /** Required for a new delivery. Recovery uses the original, saved report. */
  preview: v.optional(reportPreviewReceiptSchema),
  /** Continue an existing attempt. An unknown key cannot queue a new report. */
  recover: v.optional(v.boolean()),
})
export type SendReportInput = v.InferOutput<typeof sendReportSchema>

/** The message as Telegram shows it, as plain text for the preview (the server sends it formatted). */
export type ReportMessagePreview = v.InferOutput<typeof reportMessagePreviewSchema>

export type ReportSent = v.InferOutput<typeof reportSentSchema>

export const REPORT_DELIVERY_IN_PROGRESS = 'REPORT_DELIVERY_IN_PROGRESS'
export const REPORT_DELIVERY_UNCERTAIN = 'REPORT_DELIVERY_UNCERTAIN'
export const REPORT_DESTINATION_UNAVAILABLE = 'REPORT_DESTINATION_UNAVAILABLE'
export const REPORT_PREVIEW_CHANGED = 'REPORT_PREVIEW_CHANGED'

// --- Notifications and their delivery (step 8.1d, D113) ---

/**
 * - `new_order`: an order placed (for the staff group);
 * - `payment`: its payment taken;
 * - `closing_summary`: the day's Summary, 30 minutes after the last opening window ends.
 */
export const NOTIFICATION_KINDS = ['new_order', 'payment', 'closing_summary', 'server_error'] as const
export type NotificationKind = typeof NOTIFICATION_KINDS[number]

/**
 * Server errors (step 10.4, D119): at most one alert per route in this many minutes, per chat, so a
 * failing page during a rush doesn't flood the chat.
 */
export const SERVER_ERROR_ALERT_WINDOW_MINUTES = 15

/** One chat receiving one kind of notification. */
export type NotificationRule = v.InferOutput<typeof notificationRuleSchema>

export const setNotificationRuleSchema = v.object({
  kind: v.picklist(NOTIFICATION_KINDS),
  destinationId: v.pipe(v.string(), v.minLength(1)),
  enabled: v.boolean(),
  attachCsv: v.optional(v.boolean(), false),
})
export type SetNotificationRuleInput = v.InferOutput<typeof setNotificationRuleSchema>

/**
 * - `pending`: waiting to be sent, or to be tried again (`nextAttemptAt`, after Telegram asked to
 *   wait or didn't answer);
 * - `sent`;
 * - `failed`: it stopped trying (the chat is blocked, or 8 tries failed); Retry sends it again.
 */
export const DELIVERY_STATUSES = ['pending', 'sent', 'failed'] as const
export type DeliveryStatus = typeof DELIVERY_STATUSES[number]

/** The most tries before a delivery is `failed` (1, 2, 4 … minutes apart, at most 6 h). */
export const DELIVERY_MAX_ATTEMPTS = 8

export type NotificationDelivery = v.InferOutput<typeof notificationDeliverySchema>

export type NotificationDeliveries = v.InferOutput<typeof notificationDeliveriesSchema>

/** A delivery's message as it was saved (the closing summary's snapshot), as plain text. */
export type DeliverySnapshot = v.InferOutput<typeof deliverySnapshotSchema>

// --- "Your order is ready" on Telegram, for customers (D157) ---

/** How long the customer's one-time link to the bot works. */
export const ORDER_READY_LINK_MINUTES = 15

/**
 * The customer's "message me when it's ready" for one order: `off` (nothing asked, or the link
 * expired unused), `waiting` (a link was made, Telegram not opened yet), `on` (a chat will get the
 * message), `sent`.
 */
export const ORDER_READY_ALERT_STATUSES = ['off', 'waiting', 'on', 'sent'] as const
export type OrderReadyAlertStatus = typeof ORDER_READY_ALERT_STATUSES[number]

export type OrderReadyAlert = v.InferOutput<typeof orderReadyAlertSchema>

/** A new link: `t.me/<bot>?start=o_<code>`, only in this answer. */
export type OrderReadyLink = v.InferOutput<typeof orderReadyLinkSchema>

export const orderReadyAlertSchema = v.object({
  /** `false` when this server has no Telegram bot: the order page shows nothing. */
  available: v.boolean(),
  status: v.picklist(ORDER_READY_ALERT_STATUSES),
})

/** A new link: `t.me/<bot>?start=o_<code>`, only in this answer. */
export const orderReadyLinkSchema = v.object({
  ...orderReadyAlertSchema.entries,
  url: v.string(),
})

// --- Response schemas (D291) ---

/** A chat the cafe's messages can go to; disconnected ones aren't listed. */
export const telegramDestinationSchema = v.object({
  id: v.string(),
  kind: v.picklist(DESTINATION_KINDS),
  /** The group's title, or the person's name in Telegram. */
  title: v.string(),
  status: v.picklist(['connected', 'blocked'] satisfies Exclude<DestinationStatus, 'disconnected'>[]),
  connectedBy: v.nullable(v.string()),
  connectedAt: v.string(),
  lastSentAt: v.nullable(v.string()),
  /** When it became blocked. */
  blockedAt: v.nullable(v.string()),
  version: v.number(),
})

/** The message as Telegram shows it, as plain text for the preview (the server sends it formatted). */
export const reportMessagePreviewSchema = v.object({ text: v.string(), receipt: reportPreviewReceiptSchema })

export const reportSentSchema = v.object({
  destination: v.object({ id: v.string(), title: v.string() }),
  sentAt: v.string(),
})

/** One chat receiving one kind of notification. */
export const notificationRuleSchema = v.object({
  kind: v.picklist(NOTIFICATION_KINDS),
  destinationId: v.string(),
  /** Closing summary only: the day's CSV as a second message. */
  attachCsv: v.boolean(),
})

/** Why a private chat was disconnected without anyone pressing Disconnect (D319). */
export const CHAT_LOST_REASONS = ['not-owner', 'cannot-sign-in'] as const

/** A private chat that stopped because the person who connected it may not get this cafe's messages any more. */
export const lostTelegramChatSchema = v.object({
  id: v.string(),
  title: v.string(),
  connectedBy: v.nullable(v.string()),
  reason: v.picklist(CHAT_LOST_REASONS),
  disconnectedAt: v.string(),
})
export type LostTelegramChat = v.InferOutput<typeof lostTelegramChatSchema>

export const telegramOverviewSchema = v.object({
  /** Off until the bot's token, name and webhook secret are set in this environment. */
  enabled: v.boolean(),
  botUsername: v.nullable(v.string()),
  /** Connected and blocked ones; disconnected ones aren't listed. */
  destinations: v.array(telegramDestinationSchema),
  /** Private chats disconnected in the last `LOST_CHAT_DAYS` days because their person lost the ownership or can't sign in. */
  lostChats: v.array(lostTelegramChatSchema),
  /** Which chat gets which notification (8.1d, D113). */
  rules: v.array(notificationRuleSchema),
})

export const telegramLinkSchema = v.object({
  id: v.string(),
  kind: v.picklist(DESTINATION_KINDS),
  status: v.picklist(TELEGRAM_LINK_STATUSES),
  expiresAt: v.string(),
  /** The group waiting for confirmation (`confirm`), or the chat connected. */
  chat: v.nullable(v.object({ title: v.string(), memberCount: v.nullable(v.number()) })),
  destinationId: v.nullable(v.string()),
})

/** A new link: the address to open in Telegram, only in this answer. */
export const newTelegramLinkSchema = v.object({ ...telegramLinkSchema.entries, url: v.string() })

export const notificationDeliverySchema = v.object({
  id: v.string(),
  kind: v.picklist([...NOTIFICATION_KINDS, 'report']),
  /** "New order #042", "Closing summary · Tue 30 Sep 2026". */
  subject: v.string(),
  destination: v.object({ id: v.string(), title: v.string() }),
  status: v.picklist([...DELIVERY_STATUSES, 'uncertain']),
  attempts: v.number(),
  /** When the next try is due (`pending` after a failed try). */
  nextAttemptAt: v.nullable(v.string()),
  /** Why the last try failed, in the admin's words. */
  lastError: v.nullable(v.string()),
  createdAt: v.string(),
  sentAt: v.nullable(v.string()),
})

export const notificationDeliveriesSchema = v.object({ deliveries: v.array(notificationDeliverySchema) })

/** A delivery's message as it was saved (the closing summary's snapshot), as plain text. */
export const deliverySnapshotSchema = v.object({
  id: v.string(),
  subject: v.string(),
  text: v.string(),
  attachment: v.nullable(v.string()),
})

const TELEGRAM = ['Admin: Telegram']
const cafePath = { slug: cafeSlugParam }
const idPath = { ...cafePath, id: pathIdParam }

/**
 * Telegram (8.1c, 8.1d, D112, D113): `settings:manage`. Without a bot on this server, everything
 * but the overview is 404, before the cafe's access check, as the file routes did.
 */
export const adminTelegramContract = {
  overview: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/telegram', tags: TELEGRAM, summary: 'Whether Telegram is set up here, the chats and the notifications' })
    .input(v.object(cafePath))
    .output(telegramOverviewSchema),
  links: {
    create: oc
      .route({ method: 'POST', path: '/c/{slug}/admin/telegram/links', tags: TELEGRAM, summary: 'A one-time link to connect a private chat or a group (10 minutes)' })
      .input(withPath(cafePath, createTelegramLinkSchema))
      .output(newTelegramLinkSchema),
    get: oc
      .route({ method: 'GET', path: '/c/{slug}/admin/telegram/links/{id}', tags: TELEGRAM, summary: 'A link\'s progress' })
      .input(v.object(idPath))
      .output(telegramLinkSchema),
    cancel: oc
      .route({ method: 'POST', path: '/c/{slug}/admin/telegram/links/{id}/cancel', tags: TELEGRAM, summary: 'End a link (a group waiting isn\'t connected)' })
      .input(v.object(idPath))
      .output(telegramLinkSchema),
    confirm: oc
      .route({ method: 'POST', path: '/c/{slug}/admin/telegram/links/{id}/confirm', tags: TELEGRAM, summary: 'Connect the group a link brought' })
      .input(v.object(idPath))
      .output(telegramDestinationSchema),
  },
  destinations: {
    disconnect: oc
      .route({ method: 'POST', path: '/c/{slug}/admin/telegram/destinations/{id}/disconnect', tags: TELEGRAM, summary: 'Stop sending to a chat (the bot leaves a group)', successStatus: 204 })
      .input(withPath(idPath, destinationVersionSchema))
      .output(v.undefined()),
    test: oc
      .route({ method: 'POST', path: '/c/{slug}/admin/telegram/destinations/{id}/test', tags: TELEGRAM, summary: 'Send a short test message' })
      .input(v.object(idPath))
      .output(telegramDestinationSchema),
  },
  setRule: oc
    .route({ method: 'PUT', path: '/c/{slug}/admin/telegram/rules', tags: TELEGRAM, summary: 'One notification on or off for one chat', description: 'Turning on an order, payment or closing summary message needs a plan with Telegram alerts (403 `PLAN_REQUIRED`, D328); turning one off never does.' })
    .input(withPath(cafePath, setNotificationRuleSchema))
    .output(v.array(notificationRuleSchema)),
  deliveries: {
    list: oc
      .route({ method: 'GET', path: '/c/{slug}/admin/telegram/deliveries', tags: TELEGRAM, summary: 'The latest 50 messages, newest first' })
      .input(v.object(cafePath))
      .output(notificationDeliveriesSchema),
    get: oc
      .route({ method: 'GET', path: '/c/{slug}/admin/telegram/deliveries/{id}', tags: TELEGRAM, summary: 'A delivery\'s saved message, as text' })
      .input(v.object(idPath))
      .output(deliverySnapshotSchema),
    /** A report's message also needs `report:export`, checked by the service. */
    retry: oc
      .route({ method: 'POST', path: '/c/{slug}/admin/telegram/deliveries/{id}/retry', tags: TELEGRAM, summary: 'Send a failed message again now', description: 'A report, or an order, payment or closing summary message, needs a plan that includes it (403 `PLAN_REQUIRED`, D328).' })
      .input(v.object(idPath))
      .output(notificationDeliverySchema),
  },
}
