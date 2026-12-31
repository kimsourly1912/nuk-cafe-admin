import { createStackParser } from '@sentry/core'
import { nodeStackLineParser } from '@sentry/core/server'
import { defaultStackParser } from '@sentry/browser'
import { afterEach, describe, expect, it } from 'vitest'
import { trackingOrigin } from '#shared/error-tracking/dsn'
import type { ErrorReporterOptions } from '#shared/error-tracking/reporter'
import { createErrorReporter } from '#shared/error-tracking/reporter'
import { ownBrowserFile } from '../../app/utils/error-tracking.browser'
import type { FakeSentry } from '#server/tests/support/fake-sentry'
import { startFakeSentry } from '#server/tests/support/fake-sentry'

// What reaches Sentry (D331), read from the raw request at a local stand-in: never the real service.

const SITE = 'https://angder.app'
const RELEASE = '7ab563ac-0d0f-4115-b9e3-7fe93cc68d19'
const REQUEST_ID = '8f0a1b2c3d4e5f60-SIN'

let sentry: FakeSentry | undefined
afterEach(() => {
  sentry?.close()
  sentry = undefined
})

async function browserReporter(options: Partial<ErrorReporterOptions> = {}) {
  sentry = await startFakeSentry()
  const { report } = createErrorReporter({
    dsn: sentry.dsn, environment: 'staging', release: RELEASE, platform: 'javascript',
    stackParser: defaultStackParser, ownFile: file => ownBrowserFile(file, SITE), limits: { same: 3, total: 10 }, ...options,
  })
  return { reports: sentry.reports, report: (error: unknown, details = { area: 'shop' }) => report(error, details) }
}

const OWN = [`    at placeOrder (${SITE}/_nuxt/Ab_1-x.js:1:2345)`, `    at async ${SITE}/_nuxt/entry.js:2:10`]
/** An error as Chrome gives it, thrown in our own files unless `frames` says otherwise. */
function broken(message: string, options: { type?: string, frames?: string[], cause?: unknown } = {}) {
  const { type = 'TypeError', frames = OWN, cause } = options
  const error = new Error(message, { cause })
  error.name = type
  error.stack = [`${type}: ${message}`, ...frames].join('\n')
  return error
}

describe('the setting', () => {
  it('gives the one address to connect to', () => {
    expect(trackingOrigin('https://abc@o1.ingest.de.sentry.io/42')).toBe('https://o1.ingest.de.sentry.io')
    expect(trackingOrigin('http://abc@127.0.0.1:4000/42')).toBe('http://127.0.0.1:4000')
  })

  it.each([undefined, '', 'off', 'https://sentry.io', 'https://o1.ingest.sentry.io/42', 'http://abc@o1.ingest.sentry.io/42', 'https://abc@o1.ingest.sentry.io/', 'https://abc@x/42; script-src *'])('%s means off', (dsn) => {
    expect(trackingOrigin(dsn)).toBeUndefined()
  })
})

describe('what is sent', () => {
  it('is the listed fields and nothing else', async () => {
    const { report, reports } = await browserReporter()
    await report(broken('Cannot read properties of undefined (reading \'total\')'), { area: 'shop', requestId: REQUEST_ID } as never)

    expect(reports).toHaveLength(1)
    const [header, item, event, ...rest] = reports[0]!.body.trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>)
    expect(rest).toEqual([])
    expect(Object.keys(header!).sort()).toEqual(['event_id', 'sdk', 'sent_at'])
    expect(item).toEqual({ type: 'event' })
    expect(event).toEqual({
      event_id: expect.any(String),
      timestamp: expect.any(Number),
      level: 'error',
      platform: 'javascript',
      environment: 'staging',
      release: RELEASE,
      tags: { area: 'shop', request_id: REQUEST_ID },
      exception: { values: [{
        type: 'TypeError',
        value: 'Cannot read properties of undefined',
        mechanism: { type: 'generic', handled: false },
        stacktrace: { frames: [
          { filename: 'app:///_nuxt/entry.js', abs_path: 'app:///_nuxt/entry.js', function: '?', lineno: 2, colno: 10, in_app: true },
          { filename: 'app:///_nuxt/Ab_1-x.js', abs_path: 'app:///_nuxt/Ab_1-x.js', function: 'placeOrder', lineno: 1, colno: 2345, in_app: true },
        ] },
      }] },
      // `never`: Sentry doesn't fill in the visitor's address.
      sdk: { name: 'sentry.javascript.core', version: expect.any(String), integrations: [], packages: [], settings: { infer_ip: 'never' } },
    })
  })

  const PRIVATE = [
    'សុខ ដារ៉ា', 'លោកស្រី ចាន់ធូ', 'Sok Dara', 'dara.sok@example.com', '+855 12 345 678', '012345678', 'no sugar, allergic to nuts', 'សូមកុំដាក់ស្ករ',
    '203.0.113.7', '2001:db8::7', 'better-auth.session_token=s3cr3t', 'Bearer abc.def.ghi', 'hunter2-Password',
    `${SITE}/table/Zk9-table-token?utm=x`, `${SITE}/reset-password?token=reset-me`, `${SITE}/verify-email?token=verify-me`, '/c/nuk/orders/01a2cb92?phone=012345678',
  ]

  it.each(PRIVATE)('never holds %s, wherever an error carries it', async (secret) => {
    const { report, reports } = await browserReporter()
    const error = broken(`Order for ${secret} failed\n    at Dara (${SITE}/_nuxt/fake.js:1:1)`, {
      frames: [`    at ${secret} (${SITE}/_nuxt/a.js:1:2)`, `    at open (${SITE}/_nuxt/a.js?${secret}:1:3)`, `    at open (${secret}:1:3)`, ...OWN],
      cause: broken(secret, { type: secret }),
    })
    Object.assign(error, { name: secret, data: { note: secret }, request: { headers: { cookie: secret }, body: secret } })
    await report(error, { area: 'shop', requestId: secret } as never)

    expect(reports).toHaveLength(1)
    const { headers, url, body } = reports[0]!
    expect(`${url}${body}${JSON.stringify(headers)}`).not.toContain(secret)
    expect(body).not.toContain(JSON.stringify(secret).slice(1, -1))
    expect(body).not.toContain('Order for')
    // A line of the text that looks like a line of the stack.
    expect(body).not.toContain('fake.js')
    expect(headers).not.toHaveProperty('cookie')
    expect(headers).not.toHaveProperty('referer')
  })

  it('ends when causes go in a circle, also of errors with the same stack', async () => {
    const { report, reports } = await browserReporter()
    const first = broken('Could not save')
    const second = broken('Could not save', { cause: first })
    first.cause = second
    // A loop here would never end, so count how often a cause is asked for instead of waiting.
    let asked = 0
    Object.defineProperty(first, 'cause', { get: () => {
      if (++asked > 100) throw new Error('The causes were followed without an end')
      return second
    } })
    await report(first)
    expect(reports).toHaveLength(1)
    expect(asked).toBeLessThan(20)
  })

  it('shows the cause behind an error, and one error for h3\'s wrapper around it', async () => {
    const { report, reports } = await browserReporter()
    const cause = broken('D1_ERROR: UNIQUE constraint failed: customers.phone: SQLITE_CONSTRAINT', { type: 'Error' })
    await report(broken('could not save', { cause }))
    expect(reports[0]!.event.exception.values.map(one => [one.type, one.value])).toEqual([['Error', 'UNIQUE constraint failed'], ['TypeError', 'Text not sent; see the logs']])

    const thrown = broken('x is not a function', { frames: OWN.slice(0, 1) })
    const wrapper = Object.assign(new Error(thrown.message, { cause: thrown }), { stack: thrown.stack })
    await report(wrapper)
    expect(reports[1]!.event.exception.values.map(one => one.type)).toEqual(['TypeError'])
  })

  it('reads the stacks Safari and Firefox write', async () => {
    const { report, reports } = await browserReporter()
    await report(Object.assign(new TypeError('undefined is not an object (evaluating \'a.b\')'), { stack: `placeOrder@${SITE}/_nuxt/a.js:1:20\n@${SITE}/_nuxt/b.js:3:4` }))
    expect(reports[0]!.event.exception.values[0]!.stacktrace.frames.map(frame => [frame.filename, frame.colno])).toEqual([['app:///_nuxt/b.js', 4], ['app:///_nuxt/a.js', 20]])
  })
})

describe('what is left out', () => {
  it.each<[string, unknown]>([
    ['a 404', Object.assign(broken('Not found'), { statusCode: 404 })],
    ['a 409', Object.assign(broken('Changed'), { status: 409 })],
    ['a service known to be away (503)', Object.assign(broken('Unavailable'), { statusCode: 503 })],
    ['a lost connection in Chrome', broken('Failed to fetch')],
    ['a lost connection in Safari', broken('Load failed')],
    ['a lost connection in Firefox', broken('NetworkError when attempting to fetch resource.')],
    ['a lost connection on the server', broken('Network connection lost.', { type: 'Error' })],
    ['a lost connection behind another error', broken('Could not read', { cause: broken('fetch failed') })],
    ['a stopped request', broken('signal is aborted', { type: 'AbortError' })],
    ['a request that took too long', broken('timed out', { type: 'TimeoutError' })],
    ['a file of an older build', broken(`Failed to fetch dynamically imported module: ${SITE}/_nuxt/old.js`)],
    ['the same in Safari', broken('Importing a module script failed.')],
    ['its stylesheet', broken('Unable to preload CSS for /_nuxt/old.css', { type: 'Error' })],
    ['a browser extension', broken('x', { frames: ['    at t (chrome-extension://abc/content.js:1:1)', ...OWN] })],
    ['a Safari extension', broken('x', { frames: ['t@safari-web-extension://abc/content.js:1:1', ...OWN] })],
    ['another site\'s script', broken('x', { frames: ['    at t (https://challenges.cloudflare.com/turnstile/v0/api.js:1:1)'] })],
    ['an error without a stack', broken('x', { frames: [] })],
    ['something thrown that isn\'t an error', { message: 'x' }],
    ['nothing', undefined],
  ])('%s', async (_, error) => {
    const { report, reports } = await browserReporter()
    await report(error)
    expect(reports).toEqual([])
    // The reporter itself works.
    await report(broken('x'))
    expect(reports).toHaveLength(1)
  })
})

describe('how many are sent', () => {
  const at = (column: number) => broken('x', { frames: [`    at a (${SITE}/_nuxt/a.js:1:${column})`] })

  it('a few of the same error, and never more than the total', async () => {
    const { report, reports } = await browserReporter()
    for (let i = 0; i < 5; i++) await report(at(1))
    expect(reports).toHaveLength(3)
    for (let column = 2; column < 30; column++) await report(at(column))
    expect(reports).toHaveLength(10)
  })

  it('counts errors thrown at one shared line but reached from different places apart', async () => {
    const { report, reports } = await browserReporter()
    const shared = `    at query (${SITE}/_nuxt/db.js:1:1)`
    for (const column of [1, 2]) {
      for (let i = 0; i < 5; i++) await report(broken('x', { frames: [shared, `    at a (${SITE}/_nuxt/a.js:1:${column})`] }))
    }
    expect(reports).toHaveLength(6)
  })
})

describe('when Sentry itself fails', () => {
  it('a refused connection or a wrong setting never reaches the caller', async () => {
    const { report } = await browserReporter()
    sentry!.close()
    await expect(report(broken('x'))).resolves.toBeUndefined()
    const { report: unset } = await browserReporter({ dsn: 'not a dsn' })
    await expect(unset(broken('x'))).resolves.toBeUndefined()
  })

  it('gives up on an answer that never comes', async () => {
    sentry = await startFakeSentry(() => {})
    const { report } = createErrorReporter({
      dsn: sentry.dsn, environment: 'staging', release: RELEASE, platform: 'node', stackParser: createStackParser(nodeStackLineParser()),
      ownFile: () => 'app:///server/index.mjs', limits: { same: 3, total: 10 },
    })
    const started = Date.now()
    await report(new Error('x'), { area: 'site' })
    expect(sentry.reports).toHaveLength(1)
    expect(Date.now() - started).toBeLessThan(4500)
  }, 10_000)
})
