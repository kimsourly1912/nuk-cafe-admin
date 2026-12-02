import { expect } from 'vitest'
import type { ApiErrorBody } from '#shared/contracts/common'

/** Verify the public error envelope on the seeded HTTP server. */
export async function expectHttpError(response: Response, statusCode: number, code: string) {
  expect(response.status).toBe(statusCode)
  expect(response.headers.get('Content-Type')).toMatch(/^application\/json\b/)
  const body = await response.json() as { statusCode: number, message: string, data: ApiErrorBody }
  expect(body).toMatchObject({ statusCode, message: expect.any(String), data: { code, message: expect.any(String), requestId: expect.any(String) } })
  expect(body.data.message).toBe(body.message)
  expect(body.data.requestId).toBe(response.headers.get('X-Request-Id'))
  return body.data
}
