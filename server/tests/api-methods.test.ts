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

  it('a method another address uses is still 404 here', async () => {
    expect(await askApi({ name: '', method: 'PUT', path: '/no-such' }, { slug: 'nuk', branchId: 'b' })).toMatchObject({ code: 'no route' })
  })
})
