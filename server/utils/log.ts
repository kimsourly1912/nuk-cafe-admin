import type { H3Event } from 'h3'
import { errorParts, failedQueriesOf, withoutQueryValues } from '#server/utils/query-values'

type Level = 'debug' | 'info' | 'warn' | 'error'

/** Keys that must never reach a log line (docs/server/security.md → Logging and privacy). */
const SECRET_KEY = /pass(word)?|secret|token|cookie|authorization|session|api[-_]?key|signature|captcha[-_]?response/i
const MAX_STRING = 4000
const MAX_ENTRIES = 50
const MAX_DEPTH = 6

const safePath = (path: string) => path.split(/[?#]/)[0]!
  .replace(/\/(tables?|reset-password|verify-email)\/[^/]+/g, '/$1/[redacted]')

/** Query strings, URL credentials and common credential assignments never belong in diagnostics. */
function safeText(text: string): string {
  return withoutQueryValues(text.slice(0, MAX_STRING))
    .replace(/https?:\/\/[^\s"'<>]+/gi, (value) => {
      try {
        const url = new URL(value)
        url.username = ''
        url.password = ''
        url.search = ''
        url.hash = ''
        url.pathname = safePath(url.pathname)
        if (url.hostname === 'api.telegram.org') url.pathname = url.pathname.replace(/^\/bot[^/]+/, '/bot[redacted]')
        return url.toString()
      }
      catch { return '[redacted URL]' }
    })
    .replace(/\/[^\s"'<>]*[?#][^\s"'<>]*/g, safePath)
    .replace(/\/(tables?|reset-password|verify-email)\/[^\s/"'<>?#]+/g, '/$1/[redacted]')
    .replace(/\b(Bearer|Basic)\s+[^\s,"';}]+/gi, '$1 [redacted]')
    .replace(/\b(password|secret|[\w-]*token|api[-_]?key|authorization|cookie|session|signature|[\w-]*captcha[-_]?response)["']?\s*[:=]\s*["']?[^\s,;"'}]+/gi, '$1=[redacted]')
}

type Queries = ReturnType<typeof failedQueriesOf>

/** `queries`: the failed queries of the error this value belongs to, whose values are taken out of it. */
function redact(value: unknown, seen = new WeakSet<object>(), depth = 0, queries: Queries = []): unknown {
  if (typeof value === 'string') return safeText(queries.length ? withoutQueryValues(value, queries) : value)
  if (typeof value === 'bigint') return String(value)
  if (!value || typeof value !== 'object') return value
  if (seen.has(value)) return '[circular]'
  if (depth >= MAX_DEPTH) return '[truncated]'
  seen.add(value)
  const known = [...queries, ...failedQueriesOf(value)]
  if (value instanceof Error) {
    const { message, stack } = errorParts(value, known)
    return { name: safeText(value.name), message: safeText(message), stack: stack && safeText(stack), cause: redact(value.cause, seen, depth + 1, known) }
  }
  if (Array.isArray(value)) return value.slice(0, MAX_ENTRIES).map(item => redact(item, seen, depth + 1, known))
  return Object.fromEntries(Object.entries(value).slice(0, MAX_ENTRIES).map(([key, item]) => [
    safeText(key), SECRET_KEY.test(key) ? '[redacted]' : redact(item, seen, depth + 1, known),
  ]))
}

/**
 * One structured log line (JSON), with the request id, method and path when there is an event.
 * Workers Logs index these fields. Never pass request bodies, passwords, tokens or cookies.
 * Pass an error itself (`{ error }`), not its text: a failed query is then written with its SQL, the
 * database's reason and our stack lines, but never its values.
 */
export function log(level: Level, message: string, fields: Record<string, unknown> = {}, event?: H3Event) {
  const line = {
    ...redact(fields) as Record<string, unknown>,
    level,
    message: safeText(message),
    ...(event ? { requestId: redact(event.context.requestId), method: event.method, path: safeText(safePath(event.path)) } : {}),
  }
  const write = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log
  write(JSON.stringify(line))
}
