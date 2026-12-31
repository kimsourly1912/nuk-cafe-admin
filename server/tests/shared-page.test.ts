import { createApp, eventHandler, toWebHandler } from 'h3'
import type { H3Event } from 'h3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sharedPageAddress } from '#server/utils/shared-page'

describe('one render for every link to a shared page (D321)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each(['/c/nuk', '/c/nuk?item=1', '/c/nuk?item=2&utm_source=x', '/c/nuk/', '/c/nuk?'])('%s is the menu page', path => expect(sharedPageAddress(path)).toBe('/c/nuk'))
  it.each([
    ['/', '/'], ['/?utm_source=x', '/'], ['/#top', '/'],
    ['/terms', '/terms'], ['/terms?x=1', '/terms'], ['/terms/', '/terms'],
    ['/privacy', '/privacy'], ['/privacy?x=1&y=/terms', '/privacy'], ['/privacy/?x', '/privacy'],
  ])('%s is the platform\'s %s', (path, page) => expect(sharedPageAddress(path)).toBe(page))
  it.each(['', '//', '//terms', '/termsx?x=1', '/terms/x', '/Terms', '/privacy//', '/account?x=1', '/reset-password?token=x', '/platform?x=1', '/cafes?x=1', '/c', '/c/', '/c//', '/c/nuk/orders?x=1', '/api/c/nuk?x=1', '/table/abc?x=1', '/media/c/nuk'])('%s is not', path => expect(sharedPageAddress(path)).toBeUndefined())

  it('the cache\'s key and the render lose the query; the middlewares before them see it', async () => {
    vi.stubGlobal('defineNitroPlugin', (plugin: unknown) => plugin)
    const { default: plugin } = await import('#server/plugins/shared-page')
    const hooks: Record<string, (value: never) => void> = {}
    ;(plugin as unknown as (app: unknown) => void)({ hooks: { hook: (name: string, run: (value: never) => void) => (hooks[name] = run) } })

    const seen: string[] = []
    const app = createApp({ onRequest: event => hooks.request!(event as never) })
    app.use(eventHandler((event: H3Event) => {
      seen.push(event.path)
    }))
    app.use(eventHandler((event: H3Event) => {
      hooks['render:before']!({ event } as never)
      return { key: event.node.req.originalUrl, rendered: event.path, range: event.node.req.headers.range ?? null }
    }))
    const ask = async (path: string) => (await toWebHandler(app)(new Request(`https://cafe.example${path}`, { headers: { range: 'bytes=0-1' } }))).json()

    expect(await ask('/c/nuk?item=1&other=2')).toEqual({ key: '/c/nuk', rendered: '/c/nuk', range: null })
    expect(seen).toEqual(['/c/nuk?item=1&other=2'])
    expect(await ask('/terms?x=1')).toEqual({ key: '/terms', rendered: '/terms', range: null })
    expect(await ask('/?x=1')).toEqual({ key: '/', rendered: '/', range: null })
    expect(await ask('/c/nuk/orders?page=2')).toEqual({ key: '/c/nuk/orders?page=2', rendered: '/c/nuk/orders?page=2', range: 'bytes=0-1' })
  })
})
