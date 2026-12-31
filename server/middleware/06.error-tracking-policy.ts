import { trackingOrigin } from '#shared/error-tracking/dsn'

/**
 * Lets the browser connect to Sentry when a DSN is set (D331): its one address joins `connect-src` of
 * the policy from `nuxt.config.ts`, which the route rules have set by now. Here and not there, so the
 * one setting switches both and they can't disagree. Without a DSN the policy stays as it is.
 */
export default defineEventHandler((event) => {
  const origin = trackingOrigin(useRuntimeConfig(event).public.sentry.dsn)
  const policy = origin && getResponseHeader(event, 'content-security-policy')
  if (typeof policy === 'string') setResponseHeader(event, 'content-security-policy', policy.replace(/connect-src [^;]+/, sources => `${sources} ${origin}`))
})
