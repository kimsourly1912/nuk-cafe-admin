import { REPORT_DELIVERY_IN_PROGRESS, REPORT_DELIVERY_UNCERTAIN, REPORT_DESTINATION_UNAVAILABLE } from '#shared/contracts/notifications'
import { apiError, ErrorCodes, notFound } from '#server/utils/errors'

/** Error codes of Telegram (step 8.1c, D112). */
export const NotificationErrorCodes = {
  /** A token is set but the bot's name or webhook secret is missing: a deployment mistake. */
  TELEGRAM_NOT_CONFIGURED: 'TELEGRAM_NOT_CONFIGURED',
  /** The link expired, was cancelled, or isn't waiting for this step. */
  TELEGRAM_LINK_UNUSABLE: 'TELEGRAM_LINK_UNUSABLE',
  /** The bot was removed from the group, or the person blocked it. */
  TELEGRAM_BLOCKED: 'TELEGRAM_BLOCKED',
  /** Telegram asked to wait (flood control). */
  TELEGRAM_RATE_LIMITED: 'TELEGRAM_RATE_LIMITED',
  /** Telegram refused or couldn't be reached. */
  TELEGRAM_UNAVAILABLE: 'TELEGRAM_UNAVAILABLE',
} as const

/** Without a bot token Telegram doesn't exist in this environment. */
export const telegramOff = () => notFound('This page')

export const telegramNotConfigured = (problem: string) =>
  apiError(500, NotificationErrorCodes.TELEGRAM_NOT_CONFIGURED, `Telegram's settings are incomplete: ${problem}`)

export const destinationNotFound = () => notFound('This Telegram chat')
/** Only before a report was reserved. The sender can safely choose another chat. */
export const reportDestinationUnavailable = () =>
  apiError(404, REPORT_DESTINATION_UNAVAILABLE, 'This Telegram chat is no longer available. Choose another chat.')
export const linkNotFound = () => notFound('This link')

export const linkUnusable = () =>
  apiError(409, NotificationErrorCodes.TELEGRAM_LINK_UNUSABLE, 'This link doesn\'t work anymore. Start again with a new one.')

/** Confirming a chat the bot has left meanwhile, or may no longer write in. The link stays, for when it is back. */
export const botNotThere = (title: string) =>
  apiError(409, NotificationErrorCodes.TELEGRAM_BLOCKED, `The bot is no longer in "${title}", or can't write there. Add it again, then confirm.`)

/** 424: whether the bot is still there couldn't be asked, so nothing is connected. */
export const botNotChecked = () =>
  apiError(424, NotificationErrorCodes.TELEGRAM_UNAVAILABLE, 'Could not ask Telegram whether the bot is still there. Try again in a moment.')

export const destinationBlocked = (title: string) =>
  apiError(409, NotificationErrorCodes.TELEGRAM_BLOCKED, `Telegram won't deliver to ${title}: the bot was removed or blocked there. Reconnect it on the Telegram page.`)

/**
 * Telegram's refusals are 4xx (D112): the request was fine, but the app shows only 4xx messages
 * (5xx is a crash, never shown), and these messages are ours and meant for the admin.
 */
export const telegramRateLimited = (seconds: number) =>
  apiError(429, NotificationErrorCodes.TELEGRAM_RATE_LIMITED, `Telegram asks to wait ${seconds} ${seconds === 1 ? 'second' : 'seconds'}. Try again then.`)

/** 424 Failed Dependency: Telegram, which the request depends on, refused or didn't answer. */
export const telegramUnavailable = () =>
  apiError(424, NotificationErrorCodes.TELEGRAM_UNAVAILABLE, 'Telegram didn\'t accept the message. Try again in a moment.')

export const reportDeliveryInProgress = () =>
  apiError(409, REPORT_DELIVERY_IN_PROGRESS, 'This report is still being sent. Check its delivery status in a moment.')

export const reportDeliveryUncertain = () =>
  apiError(409, REPORT_DELIVERY_UNCERTAIN, 'Telegram may have received all or part of this report. Check the chat before sending another copy.')

/** "Message me when it's ready" on an order that is ready, finished or cancelled already (D157). */
export const orderReadyAlertTooLate = () =>
  apiError(409, ErrorCodes.INVALID_STATE, 'This order isn\'t being prepared any more, so there is nothing to tell you on Telegram.')
