import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from 'better-auth/api'
import { admin, anonymous, haveIBeenPwned, organization } from 'better-auth/plugins'
import type { AuthContext } from 'better-auth'
import type { ServerAuthConfig } from '@nuxtjs/better-auth/config'
import { verifyJWT } from 'better-auth/crypto'
import { tryGuardedBatch } from '#server/utils/batch'
import type { Db } from '#server/utils/batch'
import { clientAddress } from '#server/utils/client-address'
import { newId } from '#server/utils/ids'
import { log } from '#server/utils/log'
import { authEndpointAllowlist } from './auth-endpoints'
import { googleTwoFactor, isGoogleCallback } from './google-two-factor'
import { keepGuestProof } from './guest-proof'
import { MAIL_KINDS } from './identity.mail'
import { platformAc, platformRoles, tenantAc, tenantRoles } from './identity.permissions'
import { HUMAN_CHECK_HEADER, humanCheckAction } from '#shared/utils/human-check'
import { UNNAMED_GUEST } from '#shared/contracts/order-values'
import { trimInvisible } from '#shared/utils/text'
import { verifyHumanCheck } from './human-check'
import type { HumanCheckSettings } from './human-check'
import { accountProviders } from './identity.providers'
import type { GoogleAuthSettings } from './identity.providers'

const MINUTE = 60
const DAY = 24 * 60 * MINUTE

export interface IdentityAuthSettings {
  /** The database Better Auth uses (NuxtHub's), for the outbox and customer profiles. */
  db: Db
  /** Better Auth's secret: the key that hides receivers in the email counts (D327). */
  secret?: string
  /** The public site URL (`NUXT_PUBLIC_SITE_URL`); the only origin trusted besides dev origins. */
  siteUrl?: string
  /** Check new passwords against Have I Been Pwned. Off only in tests (it calls an external API). */
  checkBreachedPasswords?: boolean
  humanCheck?: HumanCheckSettings
  /** Google is enabled only with both private credentials and the public rollout flag. */
  google?: GoogleAuthSettings
}

interface AuthLimit { window: number, max: number }

/**
 * One address's limit; without a number, Better Auth's own for that route. Requests without an
 * address (local development) are not counted together.
 */
function perAddress(limit?: AuthLimit) {
  return (request: Request, own: AuthLimit) => clientAddress(request.headers.get('cf-connecting-ip')) ? limit ?? own : false
}

/**
 * Queues an account email (verification, reset); `platform:deliver-outbox` sends it. Past the
 * receiver's limit (D327) nothing is sent and the caller isn't told: the answer never says whether
 * an account exists.
 */
async function queueMail(settings: Pick<IdentityAuthSettings, 'db' | 'secret'>, kind: string, to: string, url: string) {
  const { db, secret = '' } = settings
  // Loaded here: the module reads this file to build the schema the repository imports.
  const { accountMailStatements } = await import('./account-mail.repository')
  const queued = await tryGuardedBatch(db, await accountMailStatements(db, secret, { kind, to, url }, new Date()))
  if (!queued) log('info', 'Account email not sent: the receiver\'s hourly limit', { kind })
}

/**
 * The user a password reset is for, from the token, remembered between the before and after hooks
 * of one request (they share `ctx.context`). Used to clear a temporary password once the reset
 * succeeded: the token is gone by then.
 */
const resetFor = new WeakMap<object, string>()

const passwordUnchanged = () => new APIError('BAD_REQUEST', { code: 'PASSWORD_UNCHANGED', message: 'Choose a password different from the current one' })

/**
 * Whether a reset link would keep an account's temporary password. Only for a link that still works
 * and an account on a temporary password: false otherwise, so Better Auth gives its own answer.
 */
async function keepsTemporaryPassword(ctx: { context: AuthContext }, token: string, newPassword: string): Promise<boolean> {
  const link = await ctx.context.internalAdapter.findVerificationValue(`reset-password:${token}`)
  if (!link || link.expiresAt < new Date()) return false
  const user = await ctx.context.internalAdapter.findUserById(link.value) as ProtectedAccountFlags | null
  if (!user?.mustChangePassword) return false
  const hash = (await ctx.context.internalAdapter.findCredentialAccount(link.value))?.password
  return Boolean(hash) && ctx.context.password.verify({ hash: hash!, password: newPassword })
}

/**
 * Where a confirmation link opened without the account's session goes: our own page, which asks for
 * the password and then confirms with the same token. Only the cafe page to come back to is taken
 * from the link's callback, never an address (the page checks it again).
 */
function confirmEmailPage(token: string, callbackURL: string) {
  const query = new URLSearchParams({ token })
  const from = callbackURL.includes('?') ? new URLSearchParams(callbackURL.slice(callbackURL.indexOf('?') + 1)).get('redirect') : null
  if (from) query.set('redirect', from)
  return `/email-verified?${query}`
}

/** Super admins must keep two-step sign-in (D188): `authorizePlatform` checks it, this keeps it on. */
const isSuperAdmin = (role: unknown) => typeof role === 'string' && role.split(',').some(r => r.trim() === 'superadmin')

/**
 * Why Google may not sign in to an account (D260, D299). The person has already proved the
 * account's verified email at Google, so the reason is theirs to know: each code tells the sign-in
 * page what to do instead. Better Auth forwards these codes as they are from the session hook; the
 * link validation sends them lowercased. The descriptions never reach the page (D261).
 */
const GOOGLE_REFUSALS = {
  GOOGLE_ACCOUNT_DISABLED: 'This account is disabled.',
  GOOGLE_TEMPORARY_PASSWORD: 'Sign in with your email and temporary password to choose a new one first.',
  GOOGLE_TWO_FACTOR_SETUP_REQUIRED: 'Sign in with your email and password to set up two-step sign-in first.',
  GOOGLE_PASSWORD_REQUIRED: 'Use email and password to sign in to this account.',
} as const
type GoogleRefusal = keyof typeof GOOGLE_REFUSALS

interface ProtectedAccountFlags {
  twoFactorEnabled?: boolean
  mustChangePassword?: boolean
  role?: string
  banned?: boolean | null
  banExpires?: Date | string | null
}

/** The answer for an account that isn't there: a deleted one is no different (D237). */
const deletedAccount = () => new APIError('UNAUTHORIZED', { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' })

async function isDeleted(ctx: { context: AuthContext }, userId: string): Promise<boolean> {
  const user = await ctx.context.internalAdapter.findUserById(userId) as { anonymizedAt?: Date | null } | null
  return Boolean(user?.anonymizedAt)
}

/** A ban first (it outlasts the others), then a temporary password, then a super admin's missing two-step sign-in. */
function googleRefusal(flags: ProtectedAccountFlags): GoogleRefusal | undefined {
  if (flags.banned && (!flags.banExpires || new Date(flags.banExpires).getTime() > Date.now())) return 'GOOGLE_ACCOUNT_DISABLED'
  if (flags.mustChangePassword) return 'GOOGLE_TEMPORARY_PASSWORD'
  if (isSuperAdmin(flags.role) && !flags.twoFactorEnabled) return 'GOOGLE_TWO_FACTOR_SETUP_REQUIRED'
  return undefined
}

/**
 * Better Auth's own log lines, written by `log` like ours. Of its details only an error is kept: the
 * others can hold what a query was given.
 */
function logAuth(level: 'debug' | 'info' | 'warn' | 'error', message: unknown, ...details: unknown[]) {
  const error = [message, ...details].find(one => one instanceof Error)
  log(level, `Better Auth: ${message instanceof Error ? message.name : String(message)}`, error ? { error } : {})
}

/**
 * Our Better Auth configuration (docs/server/security.md, D45, D47). `server/auth.config.ts` passes
 * it to `defineServerAuth`; the identity tests run it against the real migration.
 */
export function identityAuthOptions({ db, secret, siteUrl, checkBreachedPasswords = true, humanCheck, google }: IdentityAuthSettings) {
  return {
    // An OAuth failure without a usable state ignores errorCallbackURL. It must still end in the
    // popup's callback page, not Better Auth's error page or (in production) the home page.
    // `throw`: an unexpected error (a failed query) goes to our error handler, which logs it, reports
    // it and answers like every other route. Better Auth's own refusals stay its answers.
    onAPIError: { errorURL: '/google-callback', throw: true },
    logger: { log: logAuth },
    socialProviders: google && accountProviders(google).google
      ? {
          google: {
            clientId: google.clientId,
            clientSecret: google.clientSecret,
            prompt: 'select_account' as const,
            accessType: 'online' as const,
            // Redirect flow only: Better Auth validates the state cookie and exchanges the code.
            disableIdTokenSignIn: true,
            // No external avatar requests (the existing CSP permits same-origin images only).
            mapProfileToUser: () => ({ image: '' }),
          },
        }
      : {},
    // D260: one verified email can use either password or Google, on the same local account.
    account: { accountLinking: { enabled: true, requireLocalEmailVerified: true, allowDifferentEmails: false, updateUserInfoOnLink: false, trustedProviders: [] } },
    databaseHooks: {
      user: {
        create: {
          // A name nobody can see: the counter calls people by it. An account's name is given here only;
          // it can't be changed later, and a guest's and Google's aren't typed on our form.
          before: async (data, ctx) => {
            if (ctx?.path === '/sign-up/email' && !trimInvisible(data.name)) throw new APIError('BAD_REQUEST', { code: 'NAME_REQUIRED', message: 'Name is required' })
          },
        },
        update: {
          // A confirmation link confirms the email only in a browser signed in to that account (D316):
          // opening the link proves the inbox, the session proves the password. Here, at the write,
          // Better Auth has already accepted the token and found an unconfirmed account.
          before: async (data, ctx) => {
            if (!ctx || !data.emailVerified) return
            // Better Auth confirms an unconfirmed email when its linked Google account signs in. Here only
            // the link and a reset by email do (D316).
            if (ctx.path?.startsWith('/callback/') || ctx.path === '/sign-in/social') return { data: { emailVerified: false } }
            if (ctx.path !== '/verify-email') return
            const token = String(ctx.query?.token ?? '')
            const link = await verifyJWT<{ email?: string }>(token, ctx.context.secret)
            const session = await getSessionFromCtx(ctx)
            if (link?.email && session?.user.email.toLowerCase() === link.email.toLowerCase()) {
              // Loaded here: the module reads this file to build the schema the repository imports.
              const { confirmByLink } = await import('./accounts.confirm')
              // Our batch confirms it together with its guards; Better Auth's own write then changes nothing.
              if (await confirmByLink(db, session.user.id, session.session.id)) return { data: { emailVerified: undefined, updatedAt: new Date() } }
            }
            if (ctx.query?.callbackURL) throw ctx.redirect(confirmEmailPage(token, String(ctx.query.callbackURL)))
            throw new APIError('FORBIDDEN', { code: 'SIGN_IN_REQUIRED', message: 'Sign in to this account to confirm its email.' })
          },
        },
      },
      session: {
        create: {
          before: async (session, ctx) => {
            if (!ctx) return
            // A confirmation link never signs anyone in (D316): `autoSignInAfterVerification` is off, and
            // this holds if Better Auth reaches a session some other way.
            if (ctx.path === '/verify-email') throw new APIError('FORBIDDEN', { code: 'SIGN_IN_REQUIRED', message: 'Sign in to continue.' })
            if (!ctx.path?.startsWith('/callback/') && ctx.path !== '/sign-in/social') return
            const user = await ctx.context.internalAdapter.findUserById(session.userId)
            const flags = user as ProtectedAccountFlags | null
            // Google uses the native two-factor challenge through googleTwoFactor. Other OAuth
            // paths and protected accounts remain refused, each with its own reason (D299).
            const refusal = flags ? googleRefusal(flags) : 'GOOGLE_PASSWORD_REQUIRED'
            if (refusal) throw new APIError('FORBIDDEN', { code: refusal, message: GOOGLE_REFUSALS[refusal] })
            if (flags?.twoFactorEnabled && !isGoogleCallback(ctx)) {
              throw new APIError('FORBIDDEN', { code: 'GOOGLE_PASSWORD_REQUIRED', message: GOOGLE_REFUSALS.GOOGLE_PASSWORD_REQUIRED })
            }
          },
          // Read once the session is written, so a deletion at the same moment is either seen here or
          // finds the session itself.
          after: async (session, ctx) => {
            if (!ctx || !await isDeleted(ctx, session.userId)) return
            await ctx.context.internalAdapter.deleteSession(session.token)
            throw deletedAccount()
          },
        },
      },
      account: {
        create: {
          // Google is an identity provider, not a Google API integration. Keep no bearer tokens.
          before: async account => account.providerId === 'google'
            ? { data: { ...account, accessToken: null, refreshToken: null, idToken: null } }
            : undefined,
          // A password or Google sign-in added to an account at the moment it was deleted.
          after: async (account, ctx) => {
            if (!ctx || !await isDeleted(ctx, account.userId)) return
            await ctx.context.internalAdapter.deleteAccount(account.id)
            throw deletedAccount()
          },
        },
        update: {
          // A returning Google sign-in refreshes the account's token fields.
          before: async (account, ctx) => ctx?.path?.startsWith('/callback/')
            ? { data: { ...account, accessToken: null, refreshToken: null, idToken: null } }
            : undefined,
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      // Guests and unverified accounts can order (D156); verification still confirms account email.
      requireEmailVerification: false,
      resetPasswordTokenExpiresIn: 60 * MINUTE,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => queueMail({ db, secret }, MAIL_KINDS.resetPassword, user.email, url),
    },
    emailVerification: {
      sendOnSignUp: true,
      // The link needs the account's own session already (D316).
      autoSignInAfterVerification: false,
      expiresIn: DAY,
      sendVerificationEmail: async ({ user, url }) => queueMail({ db, secret }, MAIL_KINDS.verifyEmail, user.email, url),
    },
    // No customer profile at sign-up: an account is the platform's, and Better Auth's request names
    // no cafe. Each cafe's profile (member code) is made when the account first uses that cafe
    // (`ensureProfile` on `/api/c/<slug>/shop/me`, D137, D221), never in a cafe it didn't visit.
    // UUID v7 like every other table, so Better Auth's ids (users, tenants) pass readIdParam.
    advanced: {
      database: { generateId: () => newId() },
      // Rate limits count per client address (D103): `cf-connecting-ip`, which Cloudflare sets itself.
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
    },
    trustedOrigins: siteUrl ? [new URL(siteUrl).origin] : [],
    session: {
      // 90 days, extended once a day while used (D286): a customer stays signed in while they keep
      // coming back, and the idle-guest cleanup ends a guest's at the same 90 days (D236). A
      // workspace (admin, counter, console) takes a session for a day from sign-in, or 30 days for
      // an owner who chose Keep me signed in, checked on its requests (D243, D286,
      // `requireWorkspaceSession`): Better Auth's own renewal can't keep a shorter absolute limit.
      expiresIn: 90 * DAY,
      updateAge: DAY,
      additionalFields: {
        // Keep me signed in (D286): set by `POST /api/me/keep-signed-in` only, right after sign-in.
        // An owner's workspace session then lasts 30 days from sign-in instead of one. Never read by
        // the browser; only identity writes it.
        keepSignedIn: { type: 'boolean', required: false, defaultValue: false, input: false, returned: false },
        // When this session last confirmed its password before a dangerous action (D246,
        // `confirmation.service.ts`): per session, so it ends with it at sign-out. Never read by
        // the browser; only identity writes it.
        confirmedAt: { type: 'date', required: false, input: false, returned: false },
        // Wrong passwords given to that check since the last right one: at the limit the session
        // is ended, so a stolen session can't keep guessing (D246).
        confirmFailures: { type: 'number', required: false, defaultValue: 0, input: false, returned: false },
      },
    },
    user: {
      // This native validation seam covers creation AND returning OAuth identities.
      validateUserInfo: async ({ user, source }, ctx) => {
        if (source.oauth?.providerId === 'google' && user.emailVerified !== true) {
          return { error: 'google_email_unverified', errorDescription: 'Google must verify your email first.' }
        }
        if (source.oauth?.providerId === 'google' && source.action === 'link-account') {
          const stored = user.id ? await ctx.context.internalAdapter.findUserById(user.id) : null
          const flags = stored as (ProtectedAccountFlags & { emailVerified?: boolean }) | null
          // Refuse before creating the provider binding, as well as before issuing a session.
          if (!flags?.emailVerified) return { error: 'account_not_linked', errorDescription: 'Verify your account email before using Google.' }
          const refusal = googleRefusal(flags)
          if (refusal) return { error: refusal.toLowerCase(), errorDescription: GOOGLE_REFUSALS[refusal] }
        }
      },
      additionalFields: {
        // Set when an admin creates a staff account with a temporary password. Better Auth doesn't
        // enforce it: our access helpers refuse with PASSWORD_CHANGE_REQUIRED (security.md).
        mustChangePassword: { type: 'boolean', required: false, defaultValue: false, input: false },
        // When the daily cleanup emptied an idle guest (D229, D236): its name, sessions and sign-in
        // are gone; the row stays because its orders reference it. Account erasure will use it too.
        anonymizedAt: { type: 'date', required: false, input: false, returned: false },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const action = humanCheckAction(ctx.path)
        if (humanCheck?.enabled && action) {
          await verifyHumanCheck({
            action,
            token: ctx.headers?.get(HUMAN_CHECK_HEADER),
            address: ctx.headers?.get('cf-connecting-ip'),
            secret: humanCheck.secret,
            siteUrl,
          })
        }
        // Owners and staff may turn two-step sign-in off on their account security page (D242);
        // a super admin may not.
        if (ctx.path === '/two-factor/disable' && isSuperAdmin((await getSessionFromCtx(ctx))?.user.role)) {
          throw new APIError('FORBIDDEN', { code: 'TWO_FACTOR_REQUIRED', message: 'The platform team must keep two-step sign-in on.' })
        }
        // The form's rule, kept here too: a temporary password can't stay as the account's own.
        if (ctx.path === '/change-password' && ctx.body?.newPassword && ctx.body.newPassword === ctx.body.currentPassword) {
          throw passwordUnchanged()
        }
        if (ctx.path !== '/reset-password') return
        // The same rule for the emailed link. Refused here, before Better Auth uses up the link or
        // changes anything. The token is read as Better Auth reads it: the body's, else the query's.
        const token = ctx.body?.token || ctx.query?.token
        if (typeof token === 'string' && typeof ctx.body?.newPassword === 'string' && await keepsTemporaryPassword(ctx, token, ctx.body.newPassword)) {
          throw passwordUnchanged()
        }
        if (typeof ctx.body?.token !== 'string') return
        const verification = await ctx.context.internalAdapter.findVerificationValue(`reset-password:${ctx.body.token}`)
        if (verification?.value) resetFor.set(ctx.context, verification.value)
      }),
      // A temporary password is cleared once its owner replaces it, by changing it or by a reset
      // link (security.md → Staff onboarding). Only these routes: a password an admin sets stays
      // temporary.
      after: createAuthMiddleware(async (ctx) => {
        if (isAPIError(ctx.context.returned)) {
          // Its own 500 to a request: an answer, so the error handler never sees it.
          if (ctx.request && ctx.context.returned.status === 'INTERNAL_SERVER_ERROR') logAuth('error', ctx.context.returned)
          return
        }
        await keepGuestProof(ctx)
        const userId = ctx.path === '/change-password'
          ? ctx.context.session?.user.id
          : ctx.path === '/reset-password' ? resetFor.get(ctx.context) : undefined
        if (userId) await ctx.context.internalAdapter.updateUser(userId, { mustChangePassword: false })
        // The reset link reached the inbox, so it confirms the email too, and whatever was set up on
        // the account before that ends (D316). Nothing changes for an account confirmed already.
        if (userId && ctx.path === '/reset-password') {
          // Loaded here: the module reads this file to build the schema the repository imports.
          const { confirmByReset } = await import('./accounts.confirm')
          await confirmByReset(db, userId, () => ctx.context.password.hash(ctx.body.newPassword))
        }
        // Setting up two-step sign-in (D188) ends the account's other sessions: a device signed in
        // before it, with the password alone, must not count as two-step. Only setup swaps the
        // session (a sign-in's code check starts from none), so the old and new sessions differ.
        const before = ctx.context.session?.session
        const after = ctx.context.newSession
        if (ctx.path === '/two-factor/verify-totp' && before && after && after.session.token !== before.token) {
          for (const other of await ctx.context.internalAdapter.listSessions(after.user.id)) {
            if (other.token !== after.session.token) await ctx.context.internalAdapter.deleteSession(other.token)
          }
        }
      }),
    },
    rateLimit: {
      // On in every environment (D321).
      enabled: true,
      // A Worker instance's memory is not shared with other instances.
      storage: 'database',
      customRules: {
        '/sign-in/email': perAddress({ window: MINUTE, max: 5 }),
        '/sign-in/social': perAddress({ window: MINUTE, max: 5 }),
        '/sign-up/email': perAddress({ window: 10 * MINUTE, max: 5 }),
        '/request-password-reset': perAddress({ window: 10 * MINUTE, max: 3 }),
        '/reset-password': perAddress({ window: 10 * MINUTE, max: 5 }),
        '/send-verification-email': perAddress({ window: 10 * MINUTE, max: 3 }),
        '/change-password': perAddress({ window: MINUTE, max: 5 }),
        // Counted by RATE_LIMIT_GUESTS instead (server/utils/rate-limit.ts), sized for a cafe's shared Wi-Fi.
        '/sign-in/anonymous': false,
        // Asked on every page load (signed in or not), and nothing to guess: the cookie's token is
        // long and random. Counting it here would cost a D1 read and write per visit (D1 has one
        // writer), so RATE_LIMIT_SESSION counts it, without the database (D327).
        '/get-session': false,
        // Everything else keeps Better Auth's own numbers, two-step codes (3 in 10 seconds) included.
        // Last, because the first match applies.
        '/**': perAddress(),
      },
    },
    plugins: [
      // Over HTTP only the endpoints our pages use (`auth-endpoints.ts`); the server's calls go through.
      authEndpointAllowlist(),
      admin({
        ac: platformAc,
        roles: platformRoles,
        defaultRole: 'customer',
        adminRoles: ['superadmin'],
      }),
      organization({
        // A tenant (a cafe business) is an organization (D134); its branches are our own table.
        // Only super admins create tenants.
        ac: tenantAc,
        roles: tenantRoles,
        allowUserToCreateOrganization: user => user.role === 'superadmin',
        creatorRole: 'owner',
        // Tenants are suspended (status), never deleted: orders and reports reference them.
        disableOrganizationDeletion: true,
        schema: {
          organization: {
            additionalFields: {
              status: { type: 'string', required: false, defaultValue: 'active', input: false },
              // Why the platform paused it, for the platform team (D142); `null` while active.
              suspendedReason: { type: 'string', required: false, input: false },
              // The cafe's logo, an upload in its media (D143). No foreign key: Better Auth's fields
              // can't reference our tables (D134); the media feature attaches and releases it.
              logoAssetId: { type: 'string', required: false, input: false },
              // The lock for the tenant's own settings (D41).
              version: { type: 'number', required: false, defaultValue: 1, input: false },
            },
          },
        },
      }),
      haveIBeenPwned({ enabled: checkBreachedPasswords }),
      // Two-step sign-in (P1b, D188): an authenticator app's code (TOTP) or a backup code, after the
      // password or Google. Required for super admins (\`authorizePlatform\`); any account that turns it on is
      // asked for a code at every sign-in. No "trust this device" for the code: a sign-in lasts as
      // long as its session (90 days, or an owner's Keep me signed in, D286).
      googleTwoFactor(),
      // Guests (D156): Place order without an account signs the browser in as a guest, a user with
      // no email or password. Orders keep their owner, so "only your own orders" holds as before.
      anonymous({
        generateName: () => UNNAMED_GUEST,
        // Never deleted: their orders point at them (orders.customer_id is `restrict`).
        disableDeleteAnonymousUser: true,
        // No `onLinkAccount`: a sign-in never moves a guest's orders by itself (D317). The customer
        // site asks first, with the proof `keepGuestProof` sets aside.
      }),
    ] as const,
  } satisfies ServerAuthConfig
}
