import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { twoFactor } from 'better-auth/plugins'

/** Better Auth's callback endpoint has a parameterized path, not a provider-specific path. */
export function isGoogleCallback(ctx: { path?: string, params?: Record<string, string | undefined> }) {
  return ctx.path?.startsWith('/callback/') === true && ctx.params?.id === 'google'
}

/** The endpoints that check an authenticator or a backup code. */
const isCodeCheck = (ctx: { path?: string }) => ctx.path?.startsWith('/two-factor/verify-') === true

/** Better Auth's cookie for a trusted device (`TRUST_DEVICE_COOKIE_NAME`, which it doesn't export). */
const TRUST_COOKIE = 'trust_device'

/** The request's cookies without one, split as Better Auth reads them. */
function withoutCookie(cookies: string, name: string) {
  return cookies.split(';').filter(part => part.split('=')[0]!.trim() !== name).join(';')
}

/**
 * Better Auth's two-step sign-in with our rules (D188, D262): Google gets the native challenge,
 * attempt limits, cookies and verification endpoints too, and every sign-in asks for a code. The
 * plugin has no option to turn trusted devices off (`trustDeviceMaxAge` only shortens new ones), so
 * the hooks below ignore both the request for one and its cookie.
 */
export function googleTwoFactor() {
  const plugin = twoFactor({ issuer: 'Angder' })
  const challenge = plugin.hooks.after[0]!
  const credentialSignIn = challenge.matcher
  challenge.matcher = ctx => credentialSignIn(ctx) || isGoogleCallback(ctx)
  const before = [
    {
      matcher: isCodeCheck,
      handler: createAuthMiddleware(async (ctx) => {
        // Over HTTP a code is for a sign-in or for turning two-step sign-in on. The server's own
        // calls (a support visit, D193) have no request and keep their own limit.
        if (ctx.request) {
          const session = await getSessionFromCtx(ctx, { disableCookieCache: true, disableRefresh: true })
          if ((session?.user as { twoFactorEnabled?: boolean | null } | undefined)?.twoFactorEnabled) {
            throw new APIError('BAD_REQUEST', { code: 'TOTP_ALREADY_ENABLED', message: 'You\'re signed in and two-step sign-in is already on. Reload the page.' })
          }
        }
        return { context: { body: { trustDevice: false } } }
      }),
    },
    {
      matcher: challenge.matcher,
      handler: createAuthMiddleware(async (ctx) => {
        const cookies = ctx.headers?.get('cookie')
        if (!cookies) return undefined
        return { context: { headers: new Headers({ cookie: withoutCookie(cookies, ctx.context.createAuthCookie(TRUST_COOKIE).name) }) } }
      }),
    },
  ]
  plugin.hooks.after.push({
    matcher: isGoogleCallback,
    handler: createAuthMiddleware(async (ctx) => {
      const result = ctx.context.returned as { twoFactorRedirect?: boolean } | undefined
      if (result?.twoFactorRedirect !== true) return undefined
      // The callback already validated this destination and saved it in its redirect response.
      // The native challenge hook deleted the provisional session and replaced its cookies.
      const location = ctx.context.responseHeaders?.get('location')
      const target = location ? new URL(location, ctx.context.baseURL) : null
      if (!target || target.origin !== new URL(ctx.context.baseURL).origin
        || !['/google-callback', '/sign-in'].includes(target.pathname)) {
        throw new APIError('BAD_REQUEST', { code: 'INVALID_CALLBACK_URL', message: 'Restart sign-in to continue.' })
      }
      target.searchParams.set('googleTwoFactor', '1')
      throw ctx.redirect(target.toString())
    }),
  })
  return { ...plugin, hooks: { ...plugin.hooks, before } }
}
