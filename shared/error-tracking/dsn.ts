/**
 * The address Sentry's DSN sends to (`https://<key>@<host>/<project>`), for the connection policy.
 * Undefined when the setting is empty or not a DSN: error tracking is then fully off (D331).
 */
export function trackingOrigin(dsn: string | undefined): string | undefined {
  if (!dsn) return undefined
  try {
    const url = new URL(dsn)
    // Plain http only for a fake on this computer (the tests).
    const secure = url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname))
    return secure && url.username && /^\/\d+$/.test(url.pathname) ? url.origin : undefined
  }
  catch {
    return undefined
  }
}
