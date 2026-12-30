import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HEALTH_REUSE_MS, healthAnswer, operationalHealth, shareCheck } from '#server/utils/health'
import { outboxStatement, saveJobCursor } from '#server/features/platform'
import { outboxMessages } from '#server/features/platform/platform.schema'
import { notificationDeliveries, telegramDestinations } from '#server/features/notifications/notifications.schema'
import { createAdmin, createTestDb, ensureTenant, TEST_TENANT } from '#server/tests/support/db'

const disabled = { notificationMaxAgeSeconds: 0, deliveryMaxAgeSeconds: 0 }

it('keeps checks opt-in and requires successful generation when enabled', async () => {
  const db = await createTestDb()
  expect(await operationalHealth(db, disabled)).toBe(true)
  const settings = { ...disabled, notificationMaxAgeSeconds: 300 }
  const now = new Date()
  for (const invalid of [NaN, Infinity, -1]) expect(await operationalHealth(db, { ...disabled, deliveryMaxAgeSeconds: invalid }, now)).toBe(false)
  expect(await operationalHealth(db, settings, now)).toBe(false)
  await saveJobCursor(db, 'notifications:generate', null, { now, processed: 2, failures: 2 })
  expect(await operationalHealth(db, settings, now)).toBe(false)
  await saveJobCursor(db, 'notifications:generate', null, { now, processed: 2, failures: 1 })
  expect(await operationalHealth(db, settings, now)).toBe(true)
  expect(await operationalHealth(db, settings, new Date(now.getTime() + 301_000))).toBe(false)
})

it('detects overdue outbox work across cafes without treating future retries or history as overdue', async () => {
  const db = await createTestDb()
  for (const id of [TEST_TENANT, 'other']) await ensureTenant(db, id)
  const now = new Date()
  for (const tenantId of [TEST_TENANT, 'other']) await db.batch([outboxStatement(db, tenantId, 'audit.test', {})])
  await db.update(outboxMessages).set({ nextAttemptAt: new Date(now.getTime() + 10_000) })
  const [row] = await db.select().from(outboxMessages).where(eq(outboxMessages.tenantId, 'other'))
  await db.update(outboxMessages).set({ nextAttemptAt: new Date(now.getTime() - 301_000) }).where(eq(outboxMessages.id, row!.id))
  const settings = { ...disabled, deliveryMaxAgeSeconds: 300 }
  expect(await operationalHealth(db, disabled, now)).toBe(true)
  expect(await operationalHealth(db, settings, now)).toBe(false)
  await db.update(outboxMessages).set({ status: 'sent' }).where(eq(outboxMessages.id, row!.id))
  expect(await operationalHealth(db, settings, now)).toBe(true)
})

it('detects an overdue notification even when the outbox is empty', async () => {
  const db = await createTestDb()
  const owner = await createAdmin(db)
  const now = new Date()
  await db.insert(telegramDestinations).values({ id: 'destination', tenantId: TEST_TENANT, chatId: '1', kind: 'private', title: 'Operations', connectedBy: owner.userId })
  await db.insert(notificationDeliveries).values({ id: 'delivery', tenantId: TEST_TENANT, kind: 'server_error', destinationId: 'destination', dedupeKey: 'probe', subject: 'Probe', message: { html: 'Probe' }, nextAttemptAt: new Date(now.getTime() - 301_000) })
  const settings = { ...disabled, deliveryMaxAgeSeconds: 300 }
  expect(await operationalHealth(db, settings, now)).toBe(false)
  await db.update(notificationDeliveries).set({ status: 'failed' }).where(eq(notificationDeliveries.id, 'delivery'))
  expect(await operationalHealth(db, settings, now)).toBe(true)
})

it('names a database over 6 and 8 GB, and nothing else about it (D322)', async () => {
  const db = await createTestDb()
  // Local SQLite says no size.
  expect(await healthAnswer(db, disabled)).toEqual({ status: 'ok' })
  const run = vi.spyOn(db, 'run')
  for (const [size, database] of [[1, undefined], [5_999_999_999, undefined], [6e9, 'over-6-gb'], [7_999_999_999, 'over-6-gb'], [8e9, 'over-8-gb'], [11e9, 'over-8-gb']] as const) {
    run.mockResolvedValueOnce({ meta: { size_after: size } } as never)
    expect(await healthAnswer(db, disabled)).toEqual(database ? { status: 'ok', database } : { status: 'ok' })
  }
  // A large database never hides a problem.
  run.mockResolvedValueOnce({ meta: { size_after: 9e9 } } as never)
  await expect(healthAnswer(db, { ...disabled, notificationMaxAgeSeconds: 300 })).rejects.toThrow('no recent success')
})

describe('one check for everyone who asks within 10 seconds (D327)', () => {
  const START = new Date('2026-12-30T05:00:00Z')
  const keepAlive = vi.fn()

  beforeEach(() => {
    vi.useFakeTimers({ now: START })
    keepAlive.mockClear()
  })
  afterEach(() => vi.useRealTimers())

  /** A check that answers when told to. */
  function pendingCheck() {
    const answers: ((value: string | null) => void)[] = []
    return { run: vi.fn((_until: Date) => new Promise<string | null>(resolve => answers.push(resolve))), answers }
  }

  it.each(['ok', null])('reuses the answer %s, then checks again', async (value) => {
    const shared = shareCheck<string | null>()
    const run = vi.fn(async () => value)
    expect(await shared(run, keepAlive)).toBe(value)
    vi.advanceTimersByTime(HEALTH_REUSE_MS - 1)
    expect(await shared(run, keepAlive)).toBe(value)
    expect(run).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(1)
    await shared(run, keepAlive)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('requests that arrive together share one check, kept alive past the first of them', async () => {
    const shared = shareCheck<string | null>()
    const { run, answers } = pendingCheck()
    const asked = [1, 2, 3].map(() => shared(run, keepAlive))
    await vi.advanceTimersByTimeAsync(1000)
    answers[0]!('ok')
    expect(await Promise.all(asked)).toEqual(['ok', 'ok', 'ok'])
    expect(run).toHaveBeenCalledOnce()
    expect(keepAlive).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a check that never answers holds nobody: those who wait share a new one', async () => {
    const shared = shareCheck<string | null>()
    const { run, answers } = pendingCheck()
    void shared(run, keepAlive)
    const waiting = [shared(run, keepAlive), shared(run, keepAlive)]
    await vi.advanceTimersByTimeAsync(4000)
    expect(run).toHaveBeenCalledTimes(2)
    answers[1]!('ok')
    expect(await Promise.all(waiting)).toEqual(['ok', 'ok'])
  })

  it('a stuck job is noticed as soon as without it: the check looks 10 seconds ahead', async () => {
    const db = await createTestDb()
    const settings = { ...disabled, notificationMaxAgeSeconds: 300 }
    await saveJobCursor(db, 'notifications:generate', null, { now: START, processed: 1, failures: 0 })
    const shared = shareCheck<boolean>()
    const healthy = () => shared(until => healthAnswer(db, settings, until).then(() => true, () => false), keepAlive)
    const late = START.getTime() + 300_000
    // The last check that passes is reused to the limit's last moment, never past it.
    vi.setSystemTime(late - HEALTH_REUSE_MS)
    expect(await healthy()).toBe(true)
    vi.setSystemTime(late - 1)
    expect(await healthy()).toBe(true)
    vi.setSystemTime(late + 1)
    expect(await healthy()).toBe(false)
    // Asked in the last 10 seconds, the answer would outlive the limit: already late.
    const another = shareCheck<boolean>()
    vi.setSystemTime(late - HEALTH_REUSE_MS + 1)
    expect(await another(until => healthAnswer(db, settings, until).then(() => true, () => false), keepAlive)).toBe(false)
  })
})
