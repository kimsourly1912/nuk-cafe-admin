import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { nullableString } from './common'
import { cafeRefSchema } from './tenants'

/**
 * The platform console's System health (`GET /api/platform/health`, step P4, D192): read-only
 * counts and dates about the platform's machinery. Never a secret, a message's content, a chat, an
 * address or an error's text: a token's expiry date, not the token.
 */

export const outboxHealthGroupSchema = v.object({
  /** `orders.event`, `identity.reset-password`… */
  kind: v.string(),
  /** `null`: the platform's own (account emails). */
  cafe: v.nullable(cafeRefSchema),
  /** Not tried yet. */
  waiting: v.number(),
  /** Failed a try, will be retried. */
  failing: v.number(),
  /** Given up on after the last try. */
  dead: v.number(),
  /** When the oldest unsent message of the group was made. */
  oldestAt: nullableString,
})
export type OutboxHealthGroup = v.InferOutput<typeof outboxHealthGroupSchema>

export const outboxHealthSchema = v.object({
  waiting: v.number(),
  failing: v.number(),
  dead: v.number(),
  groups: v.array(outboxHealthGroupSchema),
})
export type OutboxHealth = v.InferOutput<typeof outboxHealthSchema>

export const JOB_STATES = ['ok', 'failing', 'never'] as const
export type JobState = typeof JOB_STATES[number]

export const jobHealthSchema = v.object({
  job: v.string(),
  /** Cron, in UTC. */
  schedule: v.string(),
  state: v.picklist(JOB_STATES),
  /** Within 5 minutes while it keeps succeeding (D192). */
  lastRunAt: nullableString,
  lastSuccessAt: nullableString,
  lastFailureAt: nullableString,
  failuresInARow: v.number(),
})
export type JobHealth = v.InferOutput<typeof jobHealthSchema>

export const telegramHealthSchema = v.object({
  cafe: cafeRefSchema,
  /** Given up on, among the deliveries of the last 7 days. */
  failed: v.number(),
  /** Failed a try, will be retried. */
  retrying: v.number(),
  /** When the newest failing delivery was made. */
  newestFailingAt: nullableString,
})
export type TelegramHealth = v.InferOutput<typeof telegramHealthSchema>

export const BAKONG_TOKEN_STATES = ['expired', 'soon', 'ok', 'unknown'] as const
export type BakongTokenState = typeof BAKONG_TOKEN_STATES[number]

export const bakongTokenHealthSchema = v.object({
  cafe: cafeRefSchema,
  /** The token's expiry date, never the token; `null` when the token carries none. */
  expiresAt: nullableString,
  /** `soon`: within `BAKONG_TOKEN_WARNING_DAYS`; `unknown`: no expiry in the token. */
  state: v.picklist(BAKONG_TOKEN_STATES),
})
export type BakongTokenHealth = v.InferOutput<typeof bakongTokenHealthSchema>

/** D1 stops taking writes at this size, and it can't be raised (D322). */
export const DATABASE_LIMIT_BYTES = 10e9
export const DATABASE_LEVELS = ['ok', 'over-6-gb', 'over-8-gb'] as const
export type DatabaseLevel = typeof DATABASE_LEVELS[number]

/** From 6 GB it's time to move old rows out; from 8 GB it's urgent (docs/plans/archive.md). */
export function databaseLevel(bytes: number): DatabaseLevel {
  if (bytes >= 8e9) return 'over-8-gb'
  return bytes >= 6e9 ? 'over-6-gb' : 'ok'
}

export const databaseHealthSchema = v.object({
  bytes: v.number(),
  level: v.picklist(DATABASE_LEVELS),
})

export const platformHealthSchema = v.object({
  checkedAt: v.string(),
  /** `null` where the database doesn't tell its size (local SQLite). */
  database: v.nullable(databaseHealthSchema),
  outbox: outboxHealthSchema,
  jobs: v.array(jobHealthSchema),
  /** Cafes with failing Telegram deliveries in the last `TELEGRAM_HEALTH_DAYS` days, most failed first. */
  telegram: v.array(telegramHealthSchema),
  /** Every cafe with a saved Bakong token, soonest expiry first. */
  bakong: v.array(bakongTokenHealthSchema),
})
export type PlatformHealth = v.InferOutput<typeof platformHealthSchema>

export const TELEGRAM_HEALTH_DAYS = 7

/** The console's System health (D192): counts and dates, never a secret. */
export const platformHealthContract = {
  get: oc
    .route({ method: 'GET', path: '/platform/health', tags: ['Platform: health'], summary: 'The platform\'s machinery' })
    .output(platformHealthSchema),
}
