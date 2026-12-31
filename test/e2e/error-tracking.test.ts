import { createPage } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import { allowBrowserProblems } from './support/browser-problems'
import { builtFile } from './support/built-files'
import type { SentryReport } from '#server/tests/support/fake-sentry'
import { setupE2e } from './support/mock-api'

await setupE2e()

// Error tracking (D331) in the real build: `e2eHost` has no DSN, `sentryAppHost` sends to a stand-in.

const off = inject('e2eHost')
const on = inject('sentryAppHost')
const reportsUrl = inject('fakeSentryUrl')
const CHUNK = builtFile('utils/error-tracking.browser.ts')

const reports = async () => await (await fetch(reportsUrl)).json() as SentryReport[]
const connections = async (address: string) => /connect-src [^;]+/.exec((await fetch(address)).headers.get('content-security-policy')!)![0]

/** Opens "Your cafes" on an answer its page can't show, so our own code breaks; what the page asked for. */
async function openBrokenPage(host: string) {
  allowBrowserProblems(/TypeError|Unhandled|error/i)
  const page = await createPage()
  const asked: string[] = []
  page.on('request', request => asked.push(request.url()))
  await page.route(`${host}/api/**`, route => route.fulfill({ json: { user: { id: 'u1', name: 'សុខ ដារ៉ា', email: 'dara.sok@example.com' }, session: {} } }))
  const reported = page.waitForRequest(request => request.url().endsWith('/api/client-errors'))
  await page.goto(`${host}/cafes?phone=012345678`)
  await reported
  return { page, asked }
}

describe('error tracking', () => {
  it('is off by default: nothing is loaded or sent, and the policy names no other address', async () => {
    expect(await connections(`${off}/c/nuk`)).toBe('connect-src \'self\' blob:')
    const { page, asked } = await openBrokenPage(off)
    await page.waitForLoadState('networkidle')
    expect(asked.filter(address => address.endsWith(CHUNK) || !address.startsWith(off))).toEqual([])
    await page.close()
  })

  it('with a DSN, a customer\'s first visit still loads nothing for it', async () => {
    expect(await connections(`${on}/c/nuk`)).toBe(`connect-src 'self' blob: ${new URL(reportsUrl).origin}`)
    const page = await createPage()
    const asked: string[] = []
    page.on('request', request => asked.push(request.url()))
    await page.goto(`${on}/c/nuk`, { waitUntil: 'networkidle' })
    expect(asked.some(address => address.includes('/_nuxt/'))).toBe(true)
    expect(asked.filter(address => address.endsWith(CHUNK))).toEqual([])
    await page.close()
  })

  it('sends a page\'s error with its stack and nothing about the person', async () => {
    const { page } = await openBrokenPage(on)
    await expect.poll(async () => (await reports()).filter(one => one.event.platform === 'javascript').length).toBeGreaterThan(0)
    await page.close()
    const [report] = (await reports()).filter(one => one.event.platform === 'javascript')
    expect(report!.event).toMatchObject({ environment: 'local', tags: { area: 'site' }, exception: { values: [{ type: 'TypeError' }] } })
    expect(report!.event.exception.values[0]!.stacktrace.frames.at(-1)!.filename).toMatch(/^app:\/\/\/_nuxt\/[\w-]+\.js$/)
    expect(JSON.stringify(report)).not.toMatch(/ដារ៉ា|dara|012345678|\/cafes/)
    expect(report!.headers).not.toHaveProperty('cookie')
    expect(report!.headers).not.toHaveProperty('referer')
  })

  it('sends the test error the owner makes on staging (operations.md → Error tracking)', async () => {
    allowBrowserProblems(/Error/)
    const page = await createPage()
    await page.goto(`${on}/sign-in`, { waitUntil: 'networkidle' })
    const before = (await reports()).length
    await page.evaluate('void setTimeout(() => useNuxtApp().$router.push({ name: "sentry-test" }))')
    await expect.poll(async () => (await reports()).slice(before).map(one => one.event.exception.values[0]!.type)).toEqual(['Error'])
    await page.close()
  })

  it('sends a server error, but not a 404', async () => {
    const send = (path: string) => fetch(`${on}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ note: 'សុខ ដារ៉ា' }) })
    expect((await send('/api/does-not-exist')).status).toBeLessThan(500)
    // This server's Telegram settings are incomplete on purpose (global-setup.ts).
    const response = await send('/api/webhooks/telegram?phone=012345678')
    expect(response.status).toBe(500)
    const requestId = response.headers.get('x-request-id')
    await expect.poll(async () => (await reports()).filter(one => one.event.tags.request_id === requestId).length).toBe(1)
    const found = await reports()
    expect(found.filter(one => one.event.tags.request_id).length).toBe(1)
    expect(JSON.stringify(found)).not.toMatch(/ដារ៉ា|012345678/)
  })
})
