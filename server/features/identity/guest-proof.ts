import type { createAuthMiddleware } from 'better-auth/api'
import { CUSTOMER_SIGN_IN_HEADER } from '#shared/utils/customer-sign-in'

/**
 * Proof that this browser held a guest's session (D156, D317). Signing in replaces the session
 * cookie, so on the customer site the guest's own signed session token is kept in a second HttpOnly
 * cookie until the person answers whether to add the guest's orders. Better Auth reads it back
 * like any session: signed, unexpired and still stored. No id from the browser is ever trusted.
 *
 * `identity.auth.ts` loads this at build time: no repository imports here.
 */
const GUEST_COOKIE = 'guest_session'
/** Unanswered after a day, the question goes and nothing has moved. */
const GUEST_COOKIE_SECONDS = 24 * 60 * 60

const SIGN_IN_PATHS = new Set<string>(['/sign-in/email', '/sign-up/email', '/sign-in/social'])

type AuthHookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0]

/**
 * After a successful sign-in step or sign-out. A sign-in on the customer site keeps the guest's
 * token (also before a two-step code or Google's page: while the guest is still the session, there
 * is nothing to ask). Any other sign-in forgets it, so the admin, the counter and the console never
 * ask. Signing out ends the kept guest session with the account's.
 */
export async function keepGuestProof(ctx: AuthHookContext): Promise<void> {
  const { secret, internalAdapter, authCookies, createAuthCookie } = ctx.context
  const kept = createAuthCookie(GUEST_COOKIE, { maxAge: GUEST_COOKIE_SECONDS })
  const keptToken = await ctx.getSignedCookie(kept.name, secret)
  const forget = () => ctx.setCookie(kept.name, '', { ...kept.attributes, maxAge: 0 })

  if (ctx.path === '/sign-out') {
    if (keptToken) await internalAdapter.deleteSession(keptToken)
    if (keptToken !== null) forget()
    return
  }
  if (!SIGN_IN_PATHS.has(ctx.path)) return

  const token = await ctx.getSignedCookie(authCookies.sessionToken.name, secret)
  const current = token ? await internalAdapter.findSession(token) : null
  if (ctx.headers?.get(CUSTOMER_SIGN_IN_HEADER) === '1') {
    if (token && current?.user.isAnonymous) {
      await ctx.setSignedCookie(kept.name, token, secret, kept.attributes)
      return
    }
    // Signed out in between: a two-step code tried again, or an account's session that ended.
    if (!current) return
  }
  if (keptToken !== null) forget()
}

/** The guest session this browser held, as the server found it stored. */
export interface GuestProof {
  guestId: string
  sessionId: string
}

/** The parts of our Better Auth server that reading the proof needs. */
interface SessionReader {
  $context: Promise<{
    authCookies: { sessionToken: { name: string } }
    createAuthCookie: (name: string) => { name: string, attributes: { path?: string, secure?: boolean, httpOnly?: boolean } }
  }>
  api: {
    getSession: (request: { headers: Headers, query: { disableRefresh: boolean, disableCookieCache: boolean } }) => Promise<{ session: { id: string }, user: { id: string, isAnonymous?: boolean | null } } | null>
  }
}

export async function guestCookie(auth: SessionReader) {
  return (await auth.$context).createAuthCookie(GUEST_COOKIE)
}

/** Reads the kept cookie's value as the session cookie it was. Anything but a live guest's is null. */
export async function readGuestProof(auth: SessionReader, cookieValue: string | undefined): Promise<GuestProof | null> {
  if (!cookieValue) return null
  const { authCookies } = await auth.$context
  const session = await auth.api.getSession({
    headers: new Headers({ cookie: `${authCookies.sessionToken.name}=${encodeURIComponent(cookieValue)}` }),
    query: { disableRefresh: true, disableCookieCache: true },
  })
  return session?.user.isAnonymous ? { guestId: session.user.id, sessionId: session.session.id } : null
}
