import type { H3Event } from 'h3'
import { createStackParser } from '@sentry/core'
import { nodeStackLineParser } from '@sentry/core/server'
import type { ClientErrorReport } from '#shared/contracts/client-errors'
import { trackingOrigin } from '#shared/error-tracking/dsn'
import { createErrorReporter } from '#shared/error-tracking/reporter'
import { log } from '#server/utils/log'

/** The part of the app an address belongs to, page or API: the browser's names (`app/plugins/errors.ts`). */
export function errorAreaOf(address: string): ClientErrorReport['area'] {
  const path = address.split(/[?#]/)[0]!.replace(/^\/api(?=\/)/, '')
  const cafe = path.match(/^\/c\/[^/]+(?:\/([^/]+))?/)
  if (cafe) return cafe[1] === 'admin' || cafe[1] === 'counter' ? cafe[1] : 'shop'
  if (/^\/platform(?:\/|$)/.test(path)) return 'platform'
  return path.startsWith('/table/') ? 'table' : 'site'
}

/** A file of the built server, from any folder it runs in: `…/chunks/_/orders.mjs` → `app:///server/chunks/_/orders.mjs`. */
export function ownServerFile(file: string): string | undefined {
  if (file.includes('node_modules')) return undefined
  const path = file.match(/(?:^|\/)((?:chunks\/[\w./[\]-]+|index)\.mjs)$/)?.[1]
  return path && `app:///server/${path}`
}

/** One per Worker instance: its limits last as long as the instance. */
let reporter: ReturnType<typeof createErrorReporter> | undefined

/**
 * Sends an unexpected server error to Sentry (D331); does nothing without a DSN. Never throws and
 * gives up after 3 seconds, so a response never waits for it (`waitUntil`) and a job barely does.
 */
export async function trackServerError(error: unknown, source: { event?: H3Event } | { job: string }): Promise<void> {
  try {
    const { app, public: { sentry } } = useRuntimeConfig()
    if (!trackingOrigin(sentry.dsn)) return
    reporter ??= createErrorReporter({
      dsn: sentry.dsn,
      environment: sentry.environment,
      release: app.buildId,
      platform: 'node',
      stackParser: createStackParser(nodeStackLineParser()),
      ownFile: ownServerFile,
      limits: { same: 3, total: 30 },
    })
    const event = 'event' in source ? source.event : undefined
    const area = 'job' in source ? `job:${source.job}` : event ? errorAreaOf(event.path) : 'site'
    await reporter.report(error, { area, requestId: event?.context.requestId })
  }
  catch (failure) {
    log('warn', 'Could not report the error to Sentry', { error: failure instanceof Error ? failure.name : 'unknown' })
  }
}
