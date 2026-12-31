import { globSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createApp, eventHandler, setResponseHeader, setResponseStatus, toWebHandler } from 'h3'
import type { EventHandler } from 'h3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isForeignPath } from '#server/utils/foreign-paths'
import { cafeRoutes } from '#server/tests/support/api-handler'

const root = fileURLToPath(new URL('../..', import.meta.url))
const files = (pattern: string, cwd: string) => globSync(pattern, { cwd: `${root}/${cwd}` }).map(file => file.replaceAll('\\', '/'))

/** The app's pages, its public files, and every route Nitro serves (our own and the modules', from the generated types). */
const pages = ['app/pages', 'tester-docs/app/pages'].flatMap(dir => files('**/*.vue', dir)).map(file => `/${file.replace(/\.vue$/, '').replace(/(?:^|\/)index$/, '')}`)
const publicFiles = files('**/*.*', 'public').map(file => `/${file}`)
const nitroRoutes = [...readFileSync(`${root}/.nuxt/types/nitro-routes.d.ts`, 'utf8').matchAll(/^ {4}'(\/[^']*)'/gm)].map(match => match[1]!)
  // The page renderer: the pages above.
  .filter(route => route !== '/**')
const routes = [...pages, ...publicFiles, ...nitroRoutes, ...cafeRoutes.map(route => `/api${route.path}`)]

describe('addresses of other software (D329)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('finds the app\'s routes', () => {
    for (const route of ['/', '/sign-in', '/c/[slug]', '/table/[token]', '/docs/[...slug]', '/robots.txt', '/pwa/icon-192.png', '/api/webhooks/telegram', '/api/auth/**', '/c/:slug/admin.webmanifest', '/api/c/{slug}/public/menu']) expect(routes).toContain(route)
  })

  // Whatever a cafe's address, a token or an id says: even another software's file name.
  it.each(['nuk', 'index.php', 'wp-login', '.env', '.git/config'])('never matches one of our routes, with "%s" for its parameters', (value) => {
    const addresses = routes.map(route => route.replace(/\[[^\]]+\]|\{\w+\}|:\w+|\*\*(?::\w+)?/g, value))
    expect(addresses.filter(address => isForeignPath(address) || isForeignPath(`${address}?next=/index.php`))).toEqual([])
  })

  it('never matches built files, well-known addresses, or an ordinary wrong address', () => {
    for (const path of ['/_nuxt/entry.abc.js', '/_nuxt/builds/latest.json', '/.well-known/assetlinks.json', '/.well-known/security.txt', '/media/cafe/photo.webp', '/favicon.ico', '/no-such-page', '/menu.html', '/php', '/c', '/sign-in?next=/wp-admin', '/a.phpx']) expect(isForeignPath(path), path).toBe(false)
  })

  const FOREIGN = ['/index.php', '/index.php?a=1', '/old/x.PHP', '/x.php/y', '/a.aspx', '/a.jsp', '/wp-login.php', '/wp-admin/', '/blog/wp-includes/x.xml', '/.env', '/.env.local', '/.git/config', '/app/.env', '/api.php']
  it.each(FOREIGN)('matches %s', (path) => {
    expect(isForeignPath(path)).toBe(true)
  })

  it('answers them with a short 404 before anything else runs, and lets every other request through', async () => {
    vi.stubGlobal('defineEventHandler', eventHandler)
    vi.stubGlobal('setResponseStatus', setResponseStatus)
    vi.stubGlobal('setResponseHeader', setResponseHeader)
    const middleware = (await import('#server/middleware/05.foreign-paths')).default as EventHandler
    const later = vi.fn(() => 'the app')
    const ask = toWebHandler(createApp().use(middleware).use(eventHandler(later)))

    const refused = await ask(new Request('https://cafe.example/.env'))
    expect([refused.status, refused.headers.get('content-type'), await refused.text()]).toEqual([404, 'text/plain; charset=utf-8', 'Not found'])
    expect(later).not.toHaveBeenCalled()
    expect(await (await ask(new Request('https://cafe.example/no-such-page'))).text()).toBe('the app')

    // First after the request id: before the limits, the cafe lookup and the pages.
    expect(files('*.ts', 'server/middleware').sort().slice(0, 2)).toEqual(['00.request-id.ts', '05.foreign-paths.ts'])
  })
})
