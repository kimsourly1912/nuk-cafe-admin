import * as v from 'valibot'
import type { ClientErrorReport } from '#shared/contracts/client-errors'
import { clientErrorBuildSchema, CLIENT_ERROR_CODES } from '#shared/contracts/client-errors'
import { ApiError } from './api-error'

/** At most this many reports per page load: a broken loop mustn't flood the logs. */
export const CLIENT_ERROR_REPORT_LIMIT = 10

export interface ClientErrorReporterOptions {
  /** Sends one report (`POST /api/client-errors`); never throws. */
  send: (report: ClientErrorReport) => void
  /** The app area when the error occurred. */
  area: () => ClientErrorReport['area']
  build?: string
}

/**
 * Whether an error is worth a report (D149). Our API's failures (`ApiError`) are already logged by
 * the server; a cancelled request (`AbortError`) is on purpose.
 */
export function isReportable(error: unknown): boolean {
  if (error instanceof ApiError) return false
  if (error instanceof Error && error.name === 'AbortError') return false
  return error !== undefined && error !== null
}

/**
 * Turns uncaught browser errors into reports (D149). Deduplicate by source, code and area, with
 * at most `CLIENT_ERROR_REPORT_LIMIT` reports per page load.
 */
export function createClientErrorReporter(options: ClientErrorReporterOptions) {
  const seen = new Set<string>()
  const build = v.is(clientErrorBuildSchema, options.build) ? options.build : undefined

  function report(kind: ClientErrorReport['kind'], error: unknown) {
    if (seen.size >= CLIENT_ERROR_REPORT_LIMIT || !isReportable(error)) return
    const code = error instanceof Error ? CLIENT_ERROR_CODES.find(code => code === error.name) ?? 'OtherError' : 'NonError'
    const area = options.area()
    const key = `${kind}:${code}:${area}`
    if (seen.has(key)) return
    seen.add(key)
    options.send({ kind, code, area, ...(build && { build }) })
  }

  return { report }
}
