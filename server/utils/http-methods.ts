import type { H3Event } from 'h3'
import { createError } from 'h3'

const METHODS = new Set(['GET', 'HEAD', 'DELETE', 'OPTIONS', 'POST', 'PUT', 'PATCH'])

/** 405 for a method no API here uses (D329). Before anything builds a `Request`, which refuses some of them (TRACE). */
export function requireKnownMethod(event: H3Event) {
  if (!METHODS.has(event.method)) throw createError({ statusCode: 405 })
}
