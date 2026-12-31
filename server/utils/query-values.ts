/**
 * Keeps a failed query's values out of text that leaves our code (docs/server/security.md → Logging
 * and privacy). Drizzle writes them into its error (`Failed query: <sql>\nparams: <values>`), and a
 * value can hold anything, even a line that looks like a stack line. So the error itself is read, not
 * only its text: what stays is the SQL with its placeholders, the database's reason and our stack lines.
 */

const REMOVED = '[removed]'
const MAX_CAUSES = 10

interface FailedQuery { query: string, params: unknown[] }

function isFailedQuery(value: unknown): value is FailedQuery {
  const { query, params } = (value ?? {}) as Partial<FailedQuery>
  return typeof query === 'string' && Array.isArray(params)
}

/** The failed queries an error and its causes carry. */
export function failedQueriesOf(error: unknown): FailedQuery[] {
  const found: FailedQuery[] = []
  for (let one = error, depth = 0; one && typeof one === 'object' && depth < MAX_CAUSES; one = (one as { cause?: unknown }).cause, depth++) {
    if (isFailedQuery(one)) found.push(one)
  }
  return found
}

/** What JavaScript calls a type, in D1's "Type 'object' not supported": not a value. */
const TYPE_NAME = /^(?:undefined|object|function|symbol|boolean|bigint)$/

function wholeWord(value: string): RegExp {
  const [before, after] = [/^[\p{L}\p{M}\p{N}_]/u.test(value), /[\p{L}\p{M}\p{N}_]$/u.test(value)]
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`${before ? '(?<![\\p{L}\\p{M}\\p{N}_])' : ''}${escaped}${after ? '(?![\\p{L}\\p{M}\\p{N}_])' : ''}`, 'gu')
}

/**
 * Text without the values of a failed query. From the text alone, everything after `params:` goes, as
 * nothing marks where the values end. `queries` (`failedQueriesOf`) also takes their values out of the
 * database's reason and a wrapper's message; a quoted part stays there only when the SQL has it too.
 */
export function withoutQueryValues(text: string, queries: readonly FailedQuery[] = []): string {
  let safe = text
    .replace(/(Failed query:[\s\S]*?(?:\s|\\n)params:)[\s\S]*/, `$1 ${REMOVED}`)
    // D1 refusing a value it can't store repeats the value.
    .replace(/(not supported for value)[\s\S]*/, `$1 ${REMOVED}`)
  if (!queries.length) return safe
  const inSql = (part: string) => queries.some(({ query }) => query.includes(part))
  const values = queries.flatMap(({ params }) => params.filter(param => ['string', 'number', 'bigint'].includes(typeof param)).map(String))
  // Longest first: one value can be part of another.
  for (const value of [...new Set(values)].sort((a, b) => b.length - a.length)) {
    if (!value || !safe.includes(value) || inSql(value)) continue
    // A short one as a whole word only, so the value `1` doesn't break up a word or a longer number.
    safe = value.length > 20 ? safe.replaceAll(value, REMOVED) : safe.replace(wholeWord(value), REMOVED)
  }
  // To the last quote, as a value can hold quotes itself.
  return safe.replace(/(["'])([\s\S]*)\1/g, (quoted, _mark, part: string) => inSql(part) || TYPE_NAME.test(part) ? quoted : REMOVED)
}

/** An error's message and stack without query values. `queries`: the ones known from an error it belongs to. */
export function errorParts(error: Error, queries: readonly FailedQuery[] = failedQueriesOf(error)): { message: string, stack: string | undefined } {
  const message = withoutQueryValues(error.message, queries)
  if (!queries.length && message === error.message) return { message, stack: error.stack }
  // The stack starts with the message. Taken out as it is, so no line of a value is left among the stack lines.
  const stack = error.message && error.stack?.includes(error.message)
    ? error.stack.replace(error.message, () => '')
    : error.stack && withoutQueryValues(error.stack, queries)
  return { message, stack }
}

/** An error as one text, for where only text fits. A failed query says the database's reason first. */
export function errorText(error: unknown): string {
  if (!(error instanceof Error)) return withoutQueryValues(String(error))
  const queries = failedQueriesOf(error)
  const { message } = errorParts(error, queries)
  let last = error
  for (let depth = 0; last.cause instanceof Error && depth < MAX_CAUSES; depth++) last = last.cause
  const reason = queries.length ? errorParts(last, queries).message : ''
  return reason && reason !== message ? `${reason} (${message})` : message
}

/** The error to throw on to a platform that writes it to its own log: the same one, or a failed query's without values. */
export function withoutValues(error: unknown): unknown {
  if (!(error instanceof Error)) return error
  const { message, stack } = errorParts(error)
  if (message === error.message && !failedQueriesOf(error).length) return error
  const clean = new Error(errorText(error))
  clean.stack = `Error: ${clean.message}\n${(stack ?? '').replace(/^.*\n/, '')}`
  return clean
}
