import { eq, sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { expireIdempotencyKeys, maintainOutbox, outboxStatement } from '#server/features/platform'
import { idempotencyKeys, outboxMessages } from '#server/features/platform/platform.schema'
import { createTestDb, ensureTenant, TEST_TENANT } from '#server/tests/support/db'

describe('bounded platform maintenance', () => {
  it('scrubs expired account links, preserving unexpired links and unrelated failed work', async () => {
    const db = await createTestDb()
    const now = new Date()
    await db.batch([
      outboxStatement(db, null, 'identity.reset-password', { url: 'expired', to: 'person@example.com' }),
      outboxStatement(db, null, 'identity.verify-email', { url: 'still-valid' }),
      outboxStatement(db, null, 'orders.placed', { orderId: 'keep' }),
    ])
    await db.update(outboxMessages).set({ createdAt: new Date(now.getTime() - 2 * 3600_000) })
    expect(await maintainOutbox(db, { now, limit: 1 })).toEqual({ redacted: 1, removed: 0 })
    const rows = await db.select().from(outboxMessages)
    expect(rows.find(row => row.kind === 'identity.reset-password')).toMatchObject({ payload: {}, status: 'failed' })
    expect(rows.find(row => row.kind === 'identity.verify-email')?.payload).toEqual({ url: 'still-valid' })
    expect(rows.find(row => row.kind === 'orders.placed')?.payload).toEqual({ orderId: 'keep' })
  })

  it('scrubs a deleted account\'s address after a day, well after its retries end (D237)', async () => {
    const db = await createTestDb()
    const now = new Date()
    await db.batch([
      outboxStatement(db, null, 'identity.account-deleted', { to: 'old@example.com' }),
      outboxStatement(db, null, 'identity.account-deleted', { to: 'recent@example.com' }),
    ])
    const [old] = await db.select().from(outboxMessages).where(eq(outboxMessages.payload, { to: 'old@example.com' }))
    await db.update(outboxMessages).set({ createdAt: new Date(now.getTime() - 25 * 3600_000), status: 'failed' }).where(eq(outboxMessages.id, old!.id))
    expect(await maintainOutbox(db, { now })).toEqual({ redacted: 1, removed: 0 })
    const payloads = (await db.select().from(outboxMessages)).map(row => row.payload)
    expect(payloads.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual([{ to: 'recent@example.com' }, {}])
  })

  it('scrubs a cafe request\'s unsent mail after a day, waiting or given up, with or without an account id (D288)', async () => {
    const db = await createTestDb()
    const now = new Date()
    const kinds = ['received', 'approved', 'rejected'].map(step => `tenants.cafe-request-${step}`)
    for (const kind of kinds) {
      await db.batch([
        outboxStatement(db, null, kind, { to: 'old@example.com', message: 'waiting' }),
        outboxStatement(db, null, kind, { to: 'old@example.com', message: 'given up', accountId: 'bea' }),
      ])
    }
    await db.update(outboxMessages).set({ createdAt: new Date(now.getTime() - 24 * 3600_000 - 1) })
    await db.update(outboxMessages).set({ status: 'failed' }).where(sql`json_extract(${outboxMessages.payload}, '$.message') = 'given up'`)
    await db.batch([
      outboxStatement(db, null, kinds[0]!, { to: 'recent@example.com' }),
      outboxStatement(db, null, 'tenants.other', { to: 'other@example.com' }),
    ])
    await db.update(outboxMessages).set({ createdAt: new Date(now.getTime() - 48 * 3600_000) }).where(eq(outboxMessages.kind, 'tenants.other'))

    expect(await maintainOutbox(db, { now })).toEqual({ redacted: 6, removed: 0 })
    const rows = await db.select().from(outboxMessages)
    expect(rows.filter(row => row.payload.to).map(row => [row.payload.to, row.status]).sort()).toEqual([['other@example.com', 'pending'], ['recent@example.com', 'pending']])
    expect(rows.filter(row => !row.payload.to).every(row => row.status === 'failed' && Object.keys(row.payload).length === 0)).toBe(true)
  })

  it('deletes what was sent over 30 days ago in batches, never unsent or failed messages (D322)', async () => {
    const db = await createTestDb()
    await ensureTenant(db)
    const now = new Date('2026-12-25T05:00:00Z')
    const ago = (days: number, ms = 0) => new Date(now.getTime() - days * 86400_000 + ms)
    const row = (id: string, status: 'pending' | 'sent' | 'failed', sentAt: Date | null) =>
      ({ id, tenantId: id.startsWith('old') ? TEST_TENANT : null, kind: 'orders.event', payload: {}, status, sentAt, attempts: 1, createdAt: ago(400), nextAttemptAt: ago(400) })
    for (const message of [
      ...[0, 1, 2, 3, 4].map(i => row(`old-${i}`, 'sent', ago(31 + i))),
      row('just-over', 'sent', ago(30, -1)),
      row('exactly', 'sent', ago(30)),
      row('recent', 'sent', ago(1)),
      row('waiting', 'pending', null),
      row('given-up', 'failed', null),
      // Not states the app makes, but an old date alone must never delete unsent work.
      row('waiting-dated', 'pending', ago(200)),
      row('given-up-dated', 'failed', ago(200)),
    ]) await db.insert(outboxMessages).values(message)
    const kept = ['exactly', 'given-up', 'given-up-dated', 'recent', 'waiting', 'waiting-dated']
    expect(await maintainOutbox(db, { now })).toEqual({ redacted: 0, removed: 0 })
    const batches = vi.spyOn(db, 'delete')
    expect(await maintainOutbox(db, { now, sentRetentionDays: 30, limit: 2 })).toEqual({ redacted: 0, removed: 6 })
    expect(batches).toHaveBeenCalledTimes(4)
    expect((await db.select().from(outboxMessages)).map(message => message.id).sort()).toEqual(kept)
    expect(await maintainOutbox(db, { now, sentRetentionDays: 30, limit: 2 })).toEqual({ redacted: 0, removed: 0 })
  })

  it('expires keys across cafes in bounded batches', async () => {
    const db = await createTestDb()
    await ensureTenant(db)
    await ensureTenant(db, 'other')
    const now = new Date()
    await db.insert(idempotencyKeys).values([TEST_TENANT, 'other', TEST_TENANT].map((tenantId, i) => ({ tenantId, actorId: 'actor', operation: 'test', key: String(i), requestHash: 'hash', expiresAt: new Date(now.getTime() - 1) })))
    expect(await expireIdempotencyKeys(db, now, 2)).toBe(2)
    expect(await db.select().from(idempotencyKeys)).toHaveLength(1)
    expect(await expireIdempotencyKeys(db, now, 2)).toBe(1)
  })
})
