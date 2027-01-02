import { createError, isError } from 'h3'
import { ValidationError } from '@orpc/contract'
import { ORPCError } from '@orpc/server'
import { apiContract } from '#shared/contracts/api'
import { DESIGN_MAX_BODY_BYTES } from '#shared/contracts/menu-designs'
import { LAYOUT_MAX_BODY_BYTES } from '#shared/contracts/shop-layout'
import { apiError, ErrorCodes } from '#server/utils/errors'
import { decodeSegment } from '#server/utils/path-segment'
import { groupFieldErrors } from '#server/utils/validation'

/** The procedures whose body may be larger than `MAX_JSON_BYTES` (a whole shop layout, D273; a Menu Studio design, D345). */
export const LARGE_BODIES = [
  { route: apiContract.admin.layout.save['~orpc'].route, bytes: LAYOUT_MAX_BODY_BYTES },
  { route: apiContract.admin.menuDesigns.create['~orpc'].route, bytes: DESIGN_MAX_BODY_BYTES },
  { route: apiContract.admin.menuDesigns.save['~orpc'].route, bytes: DESIGN_MAX_BODY_BYTES },
]

/**
 * The values of a contract path's `{name}` segments in a request path, e.g.
 * `/c/{slug}/admin/cafe` + `/c/nuk/admin/cafe` → `{ slug: 'nuk' }`. Only called for a request oRPC
 * already matched to that path.
 */
export function pathParams(template: string, path: string): Record<string, string> {
  const names = template.split('/')
  const values = path.split('/')
  const params: Record<string, string> = {}
  names.forEach((name, index) => {
    const match = /^\{(\w+)\}$/.exec(name)
    if (match && values[index] !== undefined) params[match[1]!] = decodeSegment(values[index])
  })
  return params
}

/**
 * Whether a request path is one of a contract path's, e.g. `/c/{slug}/admin/cafe` and
 * `/c/nuk/admin/cafe`: the same segments, each `{name}` matching one non-empty segment.
 */
export function matchesPath(template: string, path: string): boolean {
  const names = template.split('/')
  const values = path.split('/')
  return names.length === values.length && names.every((name, index) => /^\{\w+\}$/.test(name) ? values[index] !== '' : name === values[index])
}

/**
 * The body limit of a request (docs/server/security.md → Request protection): `MAX_JSON_BYTES`,
 * or more for the few procedures that need it (`limits`, e.g. a shop layout's save). Read before
 * oRPC routes the request, so it matches the method and path itself.
 */
export function bodyLimitOf(limits: readonly { route: { method?: string, path?: string }, bytes: number }[], method: string, path: string, fallback: number): number {
  return limits.find(({ route }) => route.method === method && matchesPath(route.path ?? '', path))?.bytes ?? fallback
}

/**
 * Any failure as the h3 error our error handler expects (`server/error-handler.ts`):
 * - our own `apiError`s (and h3's errors) as they are;
 * - an input the contract refused: 400 `VALIDATION_FAILED` with the messages per field path, like
 *   `readValidBody`;
 * - anything else (an output that broke its contract, a bug) unchanged, which answers 500 and logs it.
 */
export function toApiError(error: unknown): unknown {
  if (isError(error)) return error
  if (error instanceof ORPCError && error.code === 'BAD_REQUEST') {
    const issues = error.cause instanceof ValidationError ? error.cause.issues : []
    if (!issues.length) return apiError(400, ErrorCodes.VALIDATION_FAILED, 'The request body is not valid JSON.')
    const fieldErrors = groupFieldErrors(issues.map(issue => ({
      path: (issue.path ?? []).map(segment => String(typeof segment === 'object' ? segment.key : segment)).join('.'),
      message: issue.message,
    })))
    return apiError(400, ErrorCodes.VALIDATION_FAILED, 'Some of the submitted data is invalid.', { fieldErrors })
  }
  if (error instanceof ORPCError && error.status < 500) return createError({ statusCode: error.status, message: error.message })
  return error
}
