import type { H3Event } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { askApi, stubApiServer } from '#server/tests/support/api-handler'
import { createTestDb } from '#server/tests/support/db'
import { toErrorResponse } from '#server/utils/errors'

const state = vi.hoisted(() => ({ db: undefined as unknown }))
vi.mock('#server/utils/db', () => ({ useDb: () => state.db }))

/** A method our API doesn't use (D329). A fetch `Request` can't be made with the first two, so they are asked through the handler itself. */
describe('an HTTP method the API does not support', () => {
  beforeEach(async () => {
    const db = await createTestDb()
    state.db = db
    await stubApiServer({ db: () => db, session: () => null })
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each(['TRACE', 'CONNECT', 'PROPFIND'])('%s is 405 in our error body, not a server error', async (method) => {
    const { handleApiRequest } = await import('#server/orpc/handler')
    const event = { method, path: '/api/c/nuk/public/menu', context: {}, headers: new Headers(), node: { req: { headers: {} } } } as unknown as H3Event
    const error = await handleApiRequest(event).then(() => undefined, (thrown: unknown) => thrown)
    expect(toErrorResponse(error, 'request-1')).toEqual({ status: 405, isServerError: false, body: { statusCode: 405, message: 'Not found.', data: { code: 'NOT_FOUND', message: 'Not found.', requestId: 'request-1' } } })
  })

  it.each(['TRACE', 'CONNECT', 'PROPFIND'])('%s to the auth library\'s address is the same 405, before its route', async (method) => {
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
    const { default: middleware } = await import('#server/middleware/07.auth-methods')
    const ask = (path: string, asked = method) => () => (middleware as unknown as (event: { method: string, path: string }) => void)({ method: asked, path })
    for (const path of ['/api/auth', '/api/auth/', '/api/auth?x=1', '/api/auth/get-session', '/api/auth/sign-in/email?x=1']) {
      expect(ask(path)).toThrow(expect.objectContaining({ statusCode: 405 }))
      for (const known of ['GET', 'POST', 'OPTIONS', 'HEAD']) expect(ask(path, known)).not.toThrow()
    }
    // Other addresses answer it themselves.
    expect(ask('/api/authors')).not.toThrow()
  })

  it('a method another address uses is still 404 here', async () => {
    expect(await askApi({ name: '', method: 'PUT', path: '/no-such' }, { slug: 'nuk', branchId: 'b' })).toMatchObject({ code: 'no route' })
  })
})
