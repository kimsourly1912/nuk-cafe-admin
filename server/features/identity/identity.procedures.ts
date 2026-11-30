import type { H3Event } from 'h3'
import { api, confirmed, platform } from '#server/orpc/base'
import type { SessionStamp, SessionUser } from '#server/features/identity'
import { accountProviders, banAccount, confirmIdentity, counterSession, deleteAccount, getPlatformAccount, keepSignedIn, listAccountSessions, listPlatformAccounts, passwordRange, platformSession, recordWorkspaceVisit, setTemporaryPassword, signOutAccount, turnOffTwoFactor, unbanAccount } from '#server/features/identity'
import { hasOrderInProgress, requireNoOrderInProgress } from '#server/features/orders'
import { eraseApplicantStatements } from '#server/features/tenants'

/** Better Auth checks the password against this request's session. */
function passwordCheck(event: H3Event) {
  return (password: string) => serverAuth(event).api.verifyPassword({ headers: event.headers, body: { password } }).then(() => true, () => false)
}

/**
 * The account's own endpoints: platform routes, named after no cafe. The account is always the
 * session's, never the input's.
 */
export const accountProcedures = api.account.router({
  /** Current availability, instead of flags captured in a cached page or an older tab. */
  providers: api.account.providers.handler(({ context }) => {
    const config = useRuntimeConfig(context.event)
    setResponseHeader(context.event, 'Cache-Control', 'no-store')
    return accountProviders({ ...config.googleAuth, enabled: config.public.googleAuth.enabled })
  }),

  /** Public (sign-up has no session), rate limited like the public API; kept a day in the browser (D210). */
  passwordRange: api.account.passwordRange.handler(async ({ context, input }) => {
    const range = await passwordRange(input.prefix)
    setResponseHeader(context.event, 'Cache-Control', 'private, max-age=86400')
    return range
  }),

  /** Your devices (D243). Keeps no workspace's day limit: a customer's account may read it too. */
  sessions: api.account.sessions.handler(async ({ context }) => {
    const session = await getUserSession(context.event)
    return listAccountSessions(useDb(), session?.user as SessionUser | undefined, (session?.session as SessionStamp | undefined)?.id)
  }),

  /** Confirms this session for dangerous changes (D246), in the cafe's admin and the console alike. */
  confirm: api.account.confirm.handler(async ({ context, input }) => {
    const { user, sessionId } = await workspaceSession(context.event)
    return confirmIdentity(useDb(), user, sessionId, input, { verifyPassword: passwordCheck(context.event), requestId: context.event.context.requestId as string | undefined })
  }),

  /** Keep me signed in (D286): the server decides who may. */
  keepSignedIn: api.account.keepSignedIn.handler(async ({ context }) => {
    const { user, stamp } = await workspaceSession(context.event)
    return keepSignedIn(useDb(), user, stamp, { requestId: context.event.context.requestId as string | undefined })
  }),

  /** In every cafe (D237); its orders stay with the cafes, without its name. 204: signed out. */
  deleteAccount: api.account.deleteAccount.handler(async ({ context, input }) => {
    const session = await getUserSession(context.event)
    const user = (session?.user as SessionUser | undefined) ?? null
    const db = useDb()
    await deleteAccount(db, user, input, {
      verifyPassword: passwordCheck(context.event),
      hasOrderInProgress: () => hasOrderInProgress(db, user?.id ?? ''),
      noOrderInProgress: requireNoOrderInProgress(db, user?.id ?? ''),
      cafeRequestErasure: eraseApplicantStatements(db, user?.id ?? ''),
      requestId: context.event.context.requestId as string | undefined,
    })
    return undefined
  }),
})

/**
 * The console's session check (D142): who is signed in, and whether they must change a temporary
 * password first. The only platform procedure that answers while a temporary password is in
 * place, so it reads the session itself (`workspaceSession`: a day from sign-in, D243).
 */
export const platformSessionProcedures = api.platform.session.router({
  get: api.platform.session.get.handler(async ({ context }) => {
    const { user } = await workspaceSession(context.event)
    return platformSession(user)
  }),
})

/** The console's Accounts (D187). */
export const platformAccountsProcedures = api.platform.accounts.router({
  list: api.platform.accounts.list
    .use(platform({ account: ['read'] }))
    .handler(({ input }) => listPlatformAccounts(useDb(), input)),

  get: api.platform.accounts.get
    .use(platform({ account: ['read'] }))
    .handler(({ context }) => getPlatformAccount(useDb(), readIdParam(context.event, 'userId', 'The account'))),

  ban: api.platform.accounts.ban
    .use(platform({ account: ['ban'] }))
    .handler(({ context, input: { userId: _id, ...input } }) => banAccount(useDb(), context.actor, readIdParam(context.event, 'userId', 'The account'), input)),

  unban: api.platform.accounts.unban
    .use(platform({ account: ['ban'] }))
    .handler(({ context, input: { userId: _id, ...input } }) => unbanAccount(useDb(), context.actor, readIdParam(context.event, 'userId', 'The account'), input)),

  /** Ends every session the account has. No body: nothing about the account changes. */
  signOut: api.platform.accounts.signOut
    .use(platform({ account: ['sign-out'] }))
    .handler(({ context }) => signOutAccount(useDb(), context.actor, readIdParam(context.event, 'userId', 'The account'))),

  /** A new temporary password, returned once. */
  temporaryPassword: api.platform.accounts.temporaryPassword
    .use(platform({ account: ['reset-password'] }))
    .handler(({ context, input: { userId: _id, ...input } }) => setTemporaryPassword(useDb(), context.actor, readIdParam(context.event, 'userId', 'The account'), input)),

  /**
   * For someone who lost the authenticator and the backup codes (QA1, D247), signing them out
   * everywhere. It removes a protection, so the super admin confirms their own password first (D246).
   */
  turnOffTwoFactor: api.platform.accounts.turnOffTwoFactor
    .use(platform({ account: ['two-factor-off'] }))
    .use(confirmed())
    .handler(({ context, input: { userId: _id, ...input } }) => turnOffTwoFactor(useDb(), context.actor, readIdParam(context.event, 'userId', 'The account'), input)),
})

/**
 * The counter's session check (D102): the staff member and the branches they work at. Answers on a
 * temporary password too, so the app can ask for a new one; a day from sign-in (`workspaceSession`,
 * D243). Records the visit for the Staff page after letting the person in (D248); a failed record
 * never fails the check.
 */
export const counterSessionProcedures = api.counter.session.router({
  get: api.counter.session.get.handler(async ({ context }) => {
    const event = context.event
    const tenant = await requireTenant(event)
    const { user } = await workspaceSession(event)
    const db = useDb()
    const session = await counterSession(db, user, tenant.id)
    await recordWorkspaceVisit(db, tenant.id, user!.id).catch(error => log('warn', 'Workspace visit not recorded', { error: String(error) }, event))
    return session
  }),
})
