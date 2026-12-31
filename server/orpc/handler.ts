import type { H3Event } from 'h3'
import { createError, getRequestURL } from 'h3'
import { OpenAPIHandler } from '@orpc/openapi/fetch'
import type { ApiContext } from './base'
import { bodyLimitOf, LARGE_BODIES, pathParams, toApiError } from './bridge'
import { apiRouter } from './router'
import { apiError, ErrorCodes } from '#server/utils/errors'
import { procedureCostGroup } from '#server/utils/cost-groups'
import { worksWhilePaused } from '#server/utils/paused-cafe'
import { readLimitedBody } from '#server/utils/request-body'
import { MAX_JSON_BYTES } from '#server/utils/validation'

/** Where the error a procedure threw waits for Nitro's error handler (see `handleApiRequest`). */
const THROWN = Symbol('api:thrown')
const BODYLESS_METHODS = new Set(['GET', 'HEAD', 'DELETE', 'OPTIONS'])
const METHODS = new Set([...BODYLESS_METHODS, 'POST', 'PUT', 'PATCH'])

type EventContext = H3Event['context'] & { [THROWN]?: unknown }

const handler = new OpenAPIHandler<ApiContext>(apiRouter, {
  clientInterceptors: [
    async ({ context, procedure, path, next }) => {
      const event = context.event
      // Our access helpers read the cafe and ids from the route's parameters (`requireTenant`,
      // `readIdParam`): give them the ones in this procedure's path, never a body field.
      event.context.params = pathParams(procedure['~orpc'].route.path ?? '/', apiPathOf(event))
      // `requireTenant` lets a paused cafe through only for the procedures on that list (D323).
      event.context.worksWhilePaused = worksWhilePaused(procedure['~orpc'].route)
      // What the access checks count this request as (D325).
      event.context.costGroup = procedureCostGroup(path)
      try {
        return await next()
      }
      catch (error) {
        (event.context as EventContext)[THROWN] = toApiError(error)
        throw error
      }
    },
  ],
})

/**
 * Answers a request from the API contract (docs/plans/api-contract.md), or `undefined` when no
 * procedure matches (the caller then answers 404 as before). A failure is thrown as the same h3
 * error a file route would throw, so `server/error-handler.ts` still writes the body
 * (`ApiErrorBody`), logs 5xx and alerts the cafe.
 *
 * A method no API here uses is 405 first: `Request` refuses to be built with some of them (TRACE).
 */
export async function handleApiRequest(event: H3Event): Promise<Response | undefined> {
  if (!METHODS.has(event.method)) throw createError({ statusCode: 405 })
  const result = await handler.handle(await toRequest(event), { prefix: '/api', context: { event } })
  if (!result.matched) return undefined
  const thrown = (event.context as EventContext)[THROWN]
  if (thrown) throw thrown
  // A failure before any procedure ran (a body that isn't JSON) has oRPC's own body: answer ours.
  if (result.response.status >= 400) throw fromStatus(result.response.status)
  // A procedure that chose another success status (`answerWithStatus`, e.g. 200 for a replay).
  const status = event.context.apiStatus as number | undefined
  if (status && status !== result.response.status) return new Response(result.response.body, { status, headers: result.response.headers })
  return result.response
}

function fromStatus(status: number) {
  if (status === 400) return apiError(400, ErrorCodes.VALIDATION_FAILED, 'The request body is not valid JSON.')
  return createError({ statusCode: status })
}

/**
 * The request for oRPC, its body read with our size limit (docs/server/security.md → Request
 * protection) instead of trusting the stream to be small.
 */
async function toRequest(event: H3Event): Promise<Request> {
  const limit = bodyLimitOf(LARGE_BODIES, event.method, apiPathOf(event), MAX_JSON_BYTES)
  const body = BODYLESS_METHODS.has(event.method) ? undefined : await readLimitedBody(event, limit)
  return new Request(getRequestURL(event), { method: event.method, headers: event.headers, body: body?.byteLength ? body : undefined })
}

function apiPathOf(event: H3Event): string {
  return getRequestURL(event).pathname.replace(/^\/api(?=\/)/, '')
}
