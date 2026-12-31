import { createApp, eventHandler, toWebHandler } from 'h3'
import { eq, sql } from 'drizzle-orm'
import { DrizzleQueryError } from 'drizzle-orm/errors'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { organization } from '#server/db/tables'
import { deliverOutbox } from '#server/features/platform'
import { outboxMessages } from '#server/features/platform/platform.schema'
import { createTestDb } from '#server/tests/support/db'
import { log } from '#server/utils/log'
import { errorText, withoutQueryValues, withoutValues } from '#server/utils/query-values'

/** What the logs keep of a failed query: its SQL, the database's reason and our stack lines, not its values. */

const SQL = 'update "customers" set "name" = ?, "phone" = ? where "id" = ?'
const VALUES = [
  'Dara, Sok, 012345678',
  'first line\nsecond line\n    at Sokha (/srv/private-note.ts:1:1)',
  'O\'Brien said "no sugar", \'please\'',
  '\nparams: fake,\nFailed query: select fake',
  'សុខា 099',
]
/** Parts of the values that must be nowhere in a line. */
const PRIVATE = /Dara|Sok|012345678|second line|private-note|Brien|sugar|please|fake|សុខា|099/

let lines: string[]
beforeEach(() => {
  lines = []
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((line: string) => void lines.push(line))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const failedQuery = (params: unknown[], reason = 'D1_ERROR: UNIQUE constraint failed: customers.phone: SQLITE_CONSTRAINT') =>
  new DrizzleQueryError(SQL, params, new Error(reason, { cause: new Error(reason.replace('D1_ERROR: ', '')) }))
const lineOf = (fields: Record<string, unknown>) => {
  log('error', 'Failed', fields)
  return lines.at(-1)!
}

describe('log, given the error of a failed query', () => {
  it.each(VALUES)('keeps the SQL, the reason and our stack lines, not the value %j', (value) => {
    const line = lineOf({ error: failedQuery([value, value, 'c-1']) })
    expect(line).not.toMatch(PRIVATE)
    const { error } = JSON.parse(line)
    expect(error.message).toBe(`Failed query: ${SQL}\nparams: [removed]`)
    expect(error.stack).toContain('query-values.test.ts')
    expect(error.cause.message).toBe('D1_ERROR: UNIQUE constraint failed: customers.phone: SQLITE_CONSTRAINT')
    expect(error.cause.stack).toContain('query-values.test.ts')
    expect(error.cause.cause.message).toBe('UNIQUE constraint failed: customers.phone: SQLITE_CONSTRAINT')
  })

  it.each(VALUES)('cleans every text a caller can make of it: %j', (value) => {
    const error = failedQuery([value, 'c-1'])
    expect(lineOf({ error: String(error), text: error.message, stack: error.stack, inside: [{ note: `Could not save: ${error.message}` }], json: JSON.stringify({ text: error.message }), spread: { ...error } })).not.toMatch(PRIVATE)
    log('error', error.message)
    expect(lines.at(-1)).not.toMatch(PRIVATE)
    expect(JSON.parse(lines.at(-1)!).message).toBe(`Failed query: ${SQL}\nparams: [removed]`)
  })

  it.each(VALUES)('cleans an error that wraps it: %j', (value) => {
    const line = lineOf({ error: new Error(`Could not save ${value}`, { cause: failedQuery([value]) }) })
    expect(line).not.toMatch(PRIVATE)
    expect(JSON.parse(line).error.stack).toContain('query-values.test.ts')
    const copied = lineOf({ error: new Error(`Could not save: ${failedQuery([value]).message}`) })
    expect(copied).not.toMatch(PRIVATE)
    expect(JSON.parse(copied).error.stack).toContain('query-values.test.ts')
  })

  it.each(VALUES)('takes a value out of the database\'s reason: %j', (value) => {
    for (const reason of [`D1_TYPE_ERROR: Type 'object' not supported for value '${value}'`, `bad JSON path: '${value.replaceAll('\'', '\'\'')}'`, `refused ${value} here`]) {
      expect(lineOf({ error: failedQuery([value], reason) })).not.toMatch(PRIVATE)
    }
    expect(lineOf({ error: `D1_TYPE_ERROR: Type 'object' not supported for value '${value}'` })).not.toMatch(PRIVATE)
  })

  it('leaves the reason readable: names in the SQL, words and numbers that only contain a value', () => {
    const reasonOf = (reason: string) => JSON.parse(lineOf({ error: failedQuery([1, 'on', 'customers'], reason) })).error.cause.message
    for (const reason of ['near "where": syntax error', 'CHECK constraint failed: customers_phone_1', 'too many SQL variables at offset 412']) expect(reasonOf(reason)).toBe(reason)
    expect(reasonOf('D1_TYPE_ERROR: Type \'object\' not supported for value \'x\'')).toBe('D1_TYPE_ERROR: Type \'object\' not supported for value [removed]')
  })

  it('leaves other errors as they are', () => {
    const error = new Error('Notification generation failed for 2 cafes', { cause: 'offline' })
    expect(JSON.parse(lineOf({ error })).error).toEqual({ name: 'Error', message: error.message, stack: error.stack, cause: 'offline' })
    expect(withoutValues(error)).toBe(error)
    expect(errorText(error)).toBe(error.message)
    expect(withoutQueryValues('Failed query: none')).toBe('Failed query: none')
  })
})

describe('a real failed query', () => {
  const insert = async (value: string) => {
    const db = await createTestDb()
    return db.run(sql`insert into no_such_table (name) values (${value})`).then(() => undefined, (error: unknown) => error)
  }

  it.each(VALUES)('is logged by the API\'s error handler and answered without the value %j', async (value) => {
    const failure = await insert(value)
    expect(String(failure)).toMatch(PRIVATE)
    const { createError, isError, send, sendRedirect, setResponseHeader, setResponseStatus } = await import('h3')
    const globals = { createError, isError, send, sendRedirect, setResponseHeader, setResponseStatus, defineNitroErrorHandler: (handler: unknown) => handler, useDb: () => ({}) }
    for (const [name, stub] of Object.entries(globals)) vi.stubGlobal(name, stub)
    const queued = vi.fn(async () => {})
    vi.doMock('#server/features/notifications', () => ({ queueServerErrorAlert: queued }))
    vi.resetModules()
    const { default: onError } = await import('#server/error-handler')
    const background: Promise<unknown>[] = []
    const app = createApp({ onError: onError as never })
    app.use(eventHandler((event) => {
      Object.assign(event.context, { requestId: 'req-1', tenant: { id: 'cafe-a' } })
      event.waitUntil = promise => void background.push(Promise.resolve(promise))
      throw failure
    }))
    const response = await toWebHandler(app)(new Request('https://angder.app/api/c/nuk/shop/orders'))
    await Promise.all(background)
    vi.doUnmock('#server/features/notifications')
    expect(response.status).toBe(500)
    expect(await response.text()).not.toMatch(PRIVATE)
    expect(JSON.stringify(queued.mock.calls)).toContain('req-1')
    expect(JSON.stringify(queued.mock.calls)).not.toMatch(PRIVATE)
    const line = lines.find(one => one.includes('Unhandled error'))!
    expect(line).toContain('no_such_table')
    expect(line).toContain('no such table')
    expect(line).toContain('query-values.test.ts')
    expect(lines.join('\n')).not.toMatch(PRIVATE)
  })

  it.each(VALUES)('fails a job without the value %j, in the log and in what the job throws', async (value) => {
    const failure = await insert(value)
    vi.stubGlobal('useRuntimeConfig', () => ({ app: {}, public: { sentry: { dsn: '' } } }))
    const db = await createTestDb()
    vi.stubGlobal('useDb', () => db)
    const { runJob } = await import('#server/utils/jobs')
    const thrown = await runJob('test:job', () => Promise.reject(failure)).catch((error: Error) => error) as Error
    expect(`${thrown.message}\n${thrown.stack}\n${thrown.cause}`).not.toMatch(PRIVATE)
    expect(thrown.message).toContain('no such table')
    expect(thrown.stack).toContain('query-values.test.ts')
    expect(lines.join('\n')).toContain('no_such_table')
    expect(lines.join('\n')).not.toMatch(PRIVATE)
  })

  it.each(VALUES)('is kept on an outbox message without the value %j', async (value) => {
    const failure = await insert(value)
    const db = await createTestDb()
    await db.insert(outboxMessages).values({ id: 'm-1', tenantId: null, kind: 'test', payload: {} })
    const report = await deliverOutbox(db, { test: () => Promise.reject(failure) })
    const [row] = await db.select().from(outboxMessages).where(eq(outboxMessages.id, 'm-1'))
    expect(row!.lastError).toMatch(/no such table.*no_such_table/)
    expect(`${row!.lastError} ${JSON.stringify(report)}`).not.toMatch(PRIVATE)
    expect(await db.select().from(organization)).toEqual([])
  })
})
