import { createApp, createError, eventHandler, getResponseHeader, setResponseHeader, toWebHandler } from 'h3'
import type { H3Event } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { errorAreaOf, ownServerFile } from '#server/utils/error-tracking'
import { createTestDb, ensureTenant } from '#server/tests/support/db'
import type { FakeSentry } from '#server/tests/support/fake-sentry'
import { startFakeSentry } from '#server/tests/support/fake-sentry'

/** Server errors sent to a local stand-in for Sentry (D330). */

const POLICY = 'default-src \'self\'; connect-src \'self\' blob:; object-src \'none\''
let sentry: FakeSentry
let dsn: string

beforeEach(async () => {
  sentry = await startFakeSentry()
  dsn = sentry.dsn
  // The limits count per Worker instance: each test is a new one.
  vi.resetModules()
  vi.stubGlobal('useRuntimeConfig', () => ({ app: { buildId: 'test' }, public: { sentry: { dsn, environment: 'staging' } } }))
  vi.stubGlobal('defineNitroPlugin', (plugin: unknown) => plugin)
  vi.stubGlobal('defineEventHandler', eventHandler)
  vi.stubGlobal('getResponseHeader', getResponseHeader)
  vi.stubGlobal('setResponseHeader', setResponseHeader)
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})
afterEach(() => {
  sentry.close()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** An error thrown in the built server (the tests' own files aren't). */
function broken(message = 'broken', caller = 1) {
  const error = new Error(message)
  error.stack = `Error: ${message}\n    at save (file:///chunks/nitro/nitro.mjs:137:20)\n    at run (file:///chunks/_/orders.mjs:1:${caller})`
  return error
}

describe('names', () => {
  it.each([
    ['/api/c/nuk/admin/items?x=1', 'admin'], ['/c/nuk/admin', 'admin'], ['/api/c/nuk/counter/b1/orders', 'counter'], ['/c/nuk', 'shop'], ['/api/c/nuk/public/menu', 'shop'],
    ['/api/platform/cafes', 'platform'], ['/platform', 'platform'], ['/table/secret-token', 'table'], ['/', 'site'], ['/api/auth/sign-in/email', 'site'], ['/platforms', 'site'],
  ])('%s belongs to %s', (address, area) => expect(errorAreaOf(address)).toBe(area))

  it.each([
    ['file:///chunks/nitro/nitro.mjs', 'app:///server/chunks/nitro/nitro.mjs'],
    ['/home/dara/cafe/.output/server/chunks/routes/api/_..._.mjs', 'app:///server/chunks/routes/api/_..._.mjs'],
    ['index.mjs', 'app:///server/index.mjs'],
    ['/home/dara/.output/server/node_modules/x/chunks/a.mjs', undefined],
    ['node:internal/process/task_queues', undefined],
  ])('the file %s is sent as %s', (file, sent) => expect(ownServerFile(file)).toBe(sent))
})

describe('an error while answering a request', () => {
  async function ask(path: string, thrown: unknown) {
    const { default: plugin } = await import('#server/plugins/error-tracking')
    let onError!: (error: unknown, context: { event?: H3Event }) => Promise<void>
    ;(plugin as unknown as (app: unknown) => void)({ hooks: { hook: (_: string, run: typeof onError) => (onError = run) } })
    let reported: Promise<void> | undefined
    // As Nitro: the hook's promise goes to `waitUntil`; the answer doesn't wait for it.
    const app = createApp({ onError: (error, event) => {
      reported = onError(error, { event })
    } })
    app.use(eventHandler((event) => {
      event.context.requestId = '8f0a1b2c3d4e5f60-SIN'
      throw thrown
    }))
    const { status } = await toWebHandler(app)(new Request(`https://angder.app${path}`, { headers: { 'cookie': 'session=secret', 'cf-connecting-ip': '203.0.113.7' } }))
    const answeredBefore = sentry.reports.length === 0
    await reported
    return { status, answeredBefore }
  }

  it.each([['/api/c/nuk/admin/items?phone=012345678', 'admin'], ['/c/nuk?table=token', 'shop'], ['/', 'site']])('is reported for %s, in the API and outside it, after the answer', async (path, area) => {
    expect(await ask(path, broken())).toEqual({ status: 500, answeredBefore: true })
    expect(sentry.reports).toHaveLength(1)
    expect(sentry.reports[0]!.event).toMatchObject({ platform: 'node', environment: 'staging', release: 'test', tags: { area, request_id: '8f0a1b2c3d4e5f60-SIN' } })
    expect(sentry.reports[0]!.body).not.toMatch(/012345678|203\.0\.113\.7|session=|token|broken/)
  })

  it.each([400, 401, 404, 409, 429, 503])('is not reported when the answer is %i', async (statusCode) => {
    expect((await ask('/api/c/nuk/admin/items', Object.assign(createError({ statusCode }), { stack: broken().stack }))).status).toBe(statusCode)
    expect(sentry.reports).toEqual([])
  })

  it('is not reported without a DSN', async () => {
    dsn = ''
    expect((await ask('/', broken())).status).toBe(500)
    expect(sentry.reports).toEqual([])
  })

  it('answers the same when the settings can\'t be read', async () => {
    vi.stubGlobal('useRuntimeConfig', () => {
      throw new Error('no settings')
    })
    expect((await ask('/', broken())).status).toBe(500)
  })

  it('is reported at most 3 times for the same error and 30 times in all by one instance', async () => {
    const { trackServerError } = await import('#server/utils/error-tracking')
    for (let i = 0; i < 5; i++) await trackServerError(broken(), {})
    expect(sentry.reports).toHaveLength(3)
    for (let caller = 2; caller < 50; caller++) await trackServerError(broken('x', caller), {})
    expect(sentry.reports).toHaveLength(30)
  })
})

describe('a scheduled job', () => {
  it('reports its failure and still fails with it', async () => {
    vi.stubGlobal('useDb', () => {
      throw new Error('no database')
    })
    const { runJob } = await import('#server/utils/jobs')
    const failure = broken()
    await expect(runJob('orders:expire-unpaid', () => Promise.reject(failure))).rejects.toBe(failure)
    expect(sentry.reports.map(one => one.event.tags)).toEqual([{ area: 'job:orders:expire-unpaid' }])
    // Sentry away: the job's own failure still comes back.
    sentry.close()
    await expect(runJob('orders:expire-unpaid', () => Promise.reject(failure))).rejects.toBe(failure)
  })

  it('reports one cafe\'s failure and goes on with the others, without naming the cafe', async () => {
    const db = await createTestDb()
    for (const id of ['cafe-a', 'cafe-b']) await ensureTenant(db, id)
    const { runTenantPage } = await import('#server/utils/jobs')
    const page = await runTenantPage(db, 'notifications:generate', tenant => tenant.id === 'cafe-a' ? Promise.reject(broken()) : Promise.resolve())
    expect(page).toEqual({ processed: 2, failures: ['cafe-a'] })
    expect(sentry.reports.map(one => one.event.tags)).toEqual([{ area: 'job:notifications:generate' }])
    expect(sentry.reports[0]!.body).not.toContain('cafe-a')
  })
})

describe('the content security policy', () => {
  async function policyWith(setting: string) {
    dsn = setting
    const { default: middleware } = await import('#server/middleware/06.error-tracking-policy')
    const app = createApp()
    app.use(eventHandler((event) => {
      setResponseHeader(event, 'content-security-policy', POLICY)
    }))
    app.use(middleware)
    app.use(eventHandler(() => 'page'))
    return (await toWebHandler(app)(new Request('https://angder.app/c/nuk'))).headers.get('content-security-policy')
  }

  it('is unchanged without a DSN or with something that isn\'t one', async () => {
    expect(await policyWith('')).toBe(POLICY)
    expect(await policyWith('https://evil.example; script-src *')).toBe(POLICY)
  })

  it('allows connections to the DSN\'s address, and nothing more', async () => {
    expect(await policyWith('https://abc@o1.ingest.sentry.io/42')).toBe('default-src \'self\'; connect-src \'self\' blob: https://o1.ingest.sentry.io; object-src \'none\'')
  })
})
