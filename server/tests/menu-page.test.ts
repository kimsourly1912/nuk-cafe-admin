import { createApp, eventHandler, toWebHandler } from 'h3'
import type { H3Event } from 'h3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { menuPageAddress } from '#server/utils/menu-page'

describe('one render for every link to a cafe\'s menu (D321)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each(['/c/nuk', '/c/nuk?item=1', '/c/nuk?item=2&utm_source=x', '/c/nuk/', '/c/nuk?'])('%s is the menu page', path => expect(menuPageAddress(path)).toBe('/c/nuk'))
  it.each(['/', '/c', '/c/', '/c/nuk/orders?x=1', '/api/c/nuk?x=1', '/table/abc?x=1', '/media/c/nuk'])('%s is not', path => expect(menuPageAddress(path)).toBeUndefined())

  it('the cache\'s key and the render lose the query; the middlewares before them see it', async () => {
    vi.stubGlobal('defineNitroPlugin', (plugin: unknown) => plugin)
    const { default: plugin } = await import('#server/plugins/menu-page')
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
    expect(await ask('/c/nuk/orders?page=2')).toEqual({ key: '/c/nuk/orders?page=2', rendered: '/c/nuk/orders?page=2', range: 'bytes=0-1' })
  })
})
