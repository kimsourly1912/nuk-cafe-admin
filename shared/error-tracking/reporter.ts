import type { ErrorEvent, Exception, StackParser } from '@sentry/core'
import { createEventEnvelope, createTransport, getEnvelopeEndpointWithUrlEncodedAuth, makeDsn, SDK_VERSION, uuid4 } from '@sentry/core'

/**
 * Sends unexpected errors to Sentry (D331), from the browser and the server alike. Loaded only when
 * the first error happens and a DSN is set.
 *
 * It uses Sentry's stack parser, envelope and transport, not its client: a client collects data by
 * itself and can send an error of its own without asking `beforeSend`. Here the event is built from
 * a fixed list of fields and nothing else can join it. An error's text is never sent, because no
 * redaction can recognise a name in it: only a few fixed descriptions of what JavaScript or the
 * database says. Workers Logs have the rest, by request id.
 */

export interface ErrorDetails {
  /** The part of the app: `admin`, `shop`, … or `job:<name>`. */
  area: string
  requestId?: string
}

export interface ErrorReporterOptions {
  dsn: string
  environment: string
  release: string
  platform: 'javascript' | 'node'
  stackParser: StackParser
  /** The address the source maps are uploaded under (`app:///…`) for a file of ours; undefined for anything else. */
  ownFile: (file: string) => string | undefined
  /** How often one error, and all errors together, are sent by this page load or Worker instance. */
  limits: { same: number, total: number }
}

const SEND_TIMEOUT_MS = 3000
/** An error and the causes behind it that are sent. */
const MAX_CHAIN = 3
/** How many causes are looked at: some are skipped below, and causes can point back at each other. */
const MAX_CAUSES = 10
const MAX_FRAMES = 50

/** Lost connections, stopped requests and files of an older build: nobody can fix those in the code. */
const EXPECTED_NAMES = new Set(['AbortError', 'TimeoutError', 'ChunkLoadError'])
const EXPECTED_TEXT = new RegExp([
  'failed to fetch', 'fetch failed', 'load failed', 'networkerror', 'network request failed', '<no response>',
  'network connection (was )?lost', 'connection (was )?(lost|reset|closed|refused)', 'client (has )?disconnected', 'appears to be offline',
  'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EPIPE',
  '(operation|request|signal) (was|is|has been) aborted',
  'dynamically imported module', 'importing a module script failed', 'unable to preload css',
].join('|'), 'i')

/** The only descriptions that are sent. Each is fixed text: the names and values around it are left out. */
const DESCRIPTIONS: [RegExp, string][] = [
  [/^Cannot read propert(y|ies) .*of undefined/, 'Cannot read properties of undefined'],
  [/^Cannot read propert(y|ies) .*of null/, 'Cannot read properties of null'],
  [/^Cannot set propert(y|ies) .*of (undefined|null)/, 'Cannot set properties of undefined or null'],
  [/is not a function/, 'Not a function'],
  [/is not a constructor/, 'Not a constructor'],
  [/is not iterable/, 'Not iterable'],
  [/is not defined$/, 'Not defined'],
  [/^Cannot access .* before initialization$/, 'Used before initialization'],
  [/^(undefined|null) is not an object/, 'Undefined or null is not an object'],
  [/Maximum call stack size exceeded|too much recursion/, 'Maximum call stack size exceeded'],
  [/UNIQUE constraint failed/, 'UNIQUE constraint failed'],
  [/FOREIGN KEY constraint failed/, 'FOREIGN KEY constraint failed'],
  [/NOT NULL constraint failed/, 'NOT NULL constraint failed'],
  [/CHECK constraint failed/, 'CHECK constraint failed'],
  [/no such (table|column)/, 'No such table or column'],
  [/^D1_/, 'Database error'],
]
const NO_DESCRIPTION = 'Text not sent; see the logs'

/** What a function name in our own code looks like, e.g. `async Object.placeOrder`: no number, address or sentence. */
const FUNCTION_NAME = /^(?=.{1,100}$)(?:(?:async|new|get|set) )*[a-z_$#<][\w$<>]*(?:\.[a-z_$#<][\w$<>]*)*$/i
const REQUEST_ID = /^(?:[0-9a-f]{16}(?:-[A-Z]{3})?|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/

function errorChain(error: Error): Error[] {
  const chain = [error]
  for (let looked = 0; chain.length < MAX_CHAIN && looked < MAX_CAUSES; looked++) {
    const cause = chain.at(-1)!.cause
    if (!(cause instanceof Error) || chain.includes(cause)) break
    // h3 wraps what a route throws and gives the wrapper the same stack: one error, not two.
    if (cause.stack === chain.at(-1)!.stack) chain.pop()
    chain.push(cause)
  }
  return chain
}

/** Whether this is a failure of ours: not a 4xx, a service known to be away, a lost connection or an old build. */
function isUnexpected(error: Error, chain: Error[]): boolean {
  const { statusCode, status = statusCode } = error as { statusCode?: unknown, status?: unknown }
  if (typeof status === 'number' && ((status >= 400 && status < 500) || status === 503)) return false
  return !chain.some(one => EXPECTED_NAMES.has(one.name) || EXPECTED_TEXT.test(one.message))
}

function errorType(error: Error): string {
  const known = (name: string | undefined) => name !== undefined && /^[A-Z]\w{0,40}(?:Error|Exception)$/.test(name)
  if (known(error.name)) return error.name
  const inStack = error.stack?.match(/^\w+/)?.[0]
  return known(inStack) ? inStack! : 'Error'
}

export function createErrorReporter(options: ErrorReporterOptions) {
  const dsn = makeDsn(options.dsn)
  const sent = new Map<string, number>()
  let total = 0

  function describe(error: Error): Exception {
    // Without the message, whose lines could look like stack lines.
    const stack = error.message ? (error.stack ?? '').replace(error.message, () => '') : error.stack ?? ''
    const frames = options.stackParser(stack).flatMap((frame) => {
      const filename = frame.filename && options.ownFile(frame.filename)
      if (!filename) return []
      const name = frame.function
      return [{ filename, abs_path: filename, function: name && FUNCTION_NAME.test(name) ? name : '?', lineno: frame.lineno, colno: frame.colno, in_app: true }]
    }).slice(-MAX_FRAMES)
    return {
      type: errorType(error),
      value: DESCRIPTIONS.find(([pattern]) => pattern.test(error.message))?.[1] ?? NO_DESCRIPTION,
      stacktrace: { frames },
      mechanism: { type: 'generic', handled: false },
    }
  }

  /** The same error: same type, reached the same way (every failed query is thrown at the same line). */
  function withinLimits(exception: Exception): boolean {
    const key = [exception.type, ...exception.stacktrace!.frames!.map(frame => `${frame.filename}:${frame.lineno}:${frame.colno}`)].join('|')
    const count = sent.get(key) ?? 0
    if (count >= options.limits.same || total >= options.limits.total) return false
    sent.set(key, count + 1)
    total++
    return true
  }

  /** Never throws; resolves when the report was sent, refused or given up on (3 seconds). */
  async function report(error: unknown, details: ErrorDetails): Promise<void> {
    try {
      if (!dsn || !(error instanceof Error)) return
      const chain = errorChain(error)
      if (!isUnexpected(error, chain) || chain.some(one => one.stack?.includes('-extension://'))) return
      const exceptions = chain.map(describe)
      // No line of ours anywhere: another site's script, an inline script or an extension's.
      const first = exceptions.find(exception => exception.stacktrace!.frames!.length)
      if (!first || !withinLimits(first)) return

      const { environment, release, platform } = options
      const requestId = details.requestId && REQUEST_ID.test(details.requestId) ? details.requestId : undefined
      const event: ErrorEvent = {
        type: undefined,
        event_id: uuid4(),
        timestamp: Date.now() / 1000,
        level: 'error',
        platform,
        environment,
        release,
        tags: { area: details.area, ...(requestId && { request_id: requestId }) },
        // Sentry lists the oldest cause first.
        exception: { values: exceptions.reverse() },
      }
      // `never`: Sentry must not fill in the address the request came from.
      const sdk = { name: 'sentry.javascript.core', version: SDK_VERSION, settings: { infer_ip: 'never' as const } }
      // One transport per report: a Worker may not wait for another request's connection.
      const transport = createTransport({ recordDroppedEvent: () => {} }, async ({ body }) => {
        const response = await fetch(getEnvelopeEndpointWithUrlEncodedAuth(dsn, undefined, sdk), {
          method: 'POST',
          body: body as BodyInit,
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
          ...(platform === 'javascript' && { keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer' }),
        })
        await response.body?.cancel()
        return { statusCode: response.status }
      })
      await transport.send(createEventEnvelope(event, dsn, { sdk }))
    }
    catch {
      // Sentry is away or refused: the error is in Workers Logs either way.
    }
  }

  return { report }
}
