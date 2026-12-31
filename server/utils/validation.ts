import type { H3Event } from 'h3'
import { getQuery, getRouterParam } from 'h3'
import * as v from 'valibot'
import { apiError, ErrorCodes } from './errors'
import { readLimitedBody } from './request-body'

/** Largest JSON body a write accepts (docs/server/security.md → Request protection). */
export const MAX_JSON_BYTES = 64 * 1024

/**
 * The messages per field path. A caller names the fields, so a path can be `constructor` or
 * `__proto__`: never look one up on a plain object.
 */
export function groupFieldErrors(errors: readonly { path: string, message: string }[]): Record<string, string[]> {
  const byPath = new Map<string, string[]>()
  for (const { path, message } of errors) byPath.set(path, [...byPath.get(path) ?? [], message])
  return Object.fromEntries(byPath)
}

/**
 * Validates input with a Valibot schema, or throws 400 VALIDATION_FAILED with the messages per
 * field path (`name`, `variations.0.priceMinor`).
 */
export function parseInput<T extends v.GenericSchema>(schema: T, input: unknown): v.InferOutput<T> {
  const result = v.safeParse(schema, input)
  if (result.success) return result.output
  const fieldErrors = groupFieldErrors(result.issues.map(issue => ({ path: v.getDotPath(issue) ?? '', message: issue.message })))
  throw apiError(400, ErrorCodes.VALIDATION_FAILED, 'Some of the submitted data is invalid.', { fieldErrors })
}

/**
 * The JSON body, size-limited and validated. `maxBytes` raises the limit for one route; the
 * Cloudflare entry's `workerBodyLimit` must allow the same for its path.
 */
export async function readValidBody<T extends v.GenericSchema>(event: H3Event, schema: T, maxBytes = MAX_JSON_BYTES): Promise<v.InferOutput<T>> {
  const bytes = await readLimitedBody(event, maxBytes)
  let body: unknown
  try {
    body = bytes.length ? JSON.parse(new TextDecoder().decode(bytes)) : {}
  }
  catch {
    throw apiError(400, ErrorCodes.VALIDATION_FAILED, 'The request body is not valid JSON.')
  }
  return parseInput(schema, body ?? {})
}

/**
 * The query string, validated (values arrive as strings: use coercing schemas). `fixed` values
 * replace the caller's, e.g. the branch from the path on the counter's reports (D198).
 */
export function readValidQuery<T extends v.GenericSchema>(event: H3Event, schema: T, fixed: Record<string, string> = {}): v.InferOutput<T> {
  return parseInput(schema, { ...getQuery<Record<string, unknown>>(event), ...fixed })
}

const uuidSchema = v.pipe(v.string(), v.uuid())

/**
 * A route parameter that must be an id (UUID). Anything else is 404, not 400: a malformed id
 * can't name an existing record, and we don't explain id formats to callers.
 */
export function readIdParam(event: H3Event, name: string, what: string): string {
  const result = v.safeParse(uuidSchema, getRouterParam(event, name))
  if (!result.success) throw apiError(404, ErrorCodes.NOT_FOUND, `${what} was not found.`)
  return result.output
}
