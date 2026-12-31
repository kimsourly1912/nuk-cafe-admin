import { defaultStackParser } from '@sentry/browser'
import { createErrorReporter } from '#shared/error-tracking/reporter'

type Reporter = ReturnType<typeof createErrorReporter>
let reporter: Reporter | undefined

/** `https://angder.app/_nuxt/abc.js` → `app:///_nuxt/abc.js`; only this site's own build files. */
export function ownBrowserFile(file: string, origin: string): string | undefined {
  const path = file.startsWith(`${origin}/`) ? file.slice(origin.length) : ''
  return /^\/_nuxt\/[\w.-]+\.js$/.test(path) ? `app://${path}` : undefined
}

/** Loaded at the first error only (`error-tracking.ts`). */
export function reportBrowserError(error: unknown, area: string, settings: { dsn: string, environment: string, release: string }) {
  reporter ??= createErrorReporter({
    ...settings,
    platform: 'javascript',
    stackParser: defaultStackParser,
    ownFile: file => ownBrowserFile(file, window.location.origin),
    limits: { same: 3, total: 10 },
  })
  return reporter.report(error, { area })
}
