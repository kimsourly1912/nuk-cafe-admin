import type { H3Event } from 'h3'
import { admin, api, confirmed, idempotencyKey, platform } from '#server/orpc/base'
import { accountProviders, adminSession, banAccount, confirmIdentity, counterSession, createStaff, deleteAccount, disableStaff, endGuestSessionsStatement, forbidden, getPlatformAccount, getStaffMember, listStaff, resetStaffPassword, updateStaffAccess, keepSignedIn, listAccountSessions, listPlatformAccounts, passwordRange, platformSession, recordWorkspaceVisit, setTemporaryPassword, signedIn, signOutAccount, turnOffTwoFactor, unbanAccount } from '#server/features/identity'
import { addGuestOrders, guestOrdersGone, placersOf, cafesWithOrderInProgress, requireNoOrderInProgress } from '#server/features/orders'
import { sessionPlan } from '#server/features/plans'
import { supportSession, tenantSupport } from '#server/features/support'
import { endOrderReadyAlertsStatement, eraseOrderAlertNamesStatements } from '#server/features/notifications'
import { eraseStampsStatements } from '#server/features/stamps'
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
    const { user, stamp } = await accountSession(context.event)
    return listAccountSessions(useDb(), user, stamp?.id)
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

  /**
   * The guest is the one whose session this browser held (D317), never the input's. "No" moves
   * nothing. Either way that guest's session ends here, so the question isn't asked again.
   */
  answerGuestOrders: api.account.answerGuestOrders.handler(async ({ context, input }) => {
    const event = context.event
    const account = signedIn((await accountSession(event)).user)
    if (account.isAnonymous) throw forbidden()
    const guest = await guestProofOf(event)
    if (!guest) {
      await forgetGuestProof(event)
      if (input.add) throw guestOrdersGone()
      return { added: 0 }
    }
    const db = useDb()
    let added = 0
    if (input.add) added = await addGuestOrders(db, { accountId: account.id, guest, requestId: event.context.requestId as string | undefined })
    else await db.batch([endGuestSessionsStatement(db, guest.guestId)])
    await forgetGuestProof(event)
    return { added }
  }),

  /** In every cafe (D237); its orders stay with the cafes, without its name. 204: signed out. */
  deleteAccount: api.account.deleteAccount.handler(async ({ context, input }) => {
    const { user } = await accountSession(context.event)
    const db = useDb()
    await deleteAccount(db, user, input, {
      verifyPassword: passwordCheck(context.event),
      cafesWithOrderInProgress: () => cafesWithOrderInProgress(db, user?.id ?? ''),
      noOrderInProgress: requireNoOrderInProgress(db, user?.id ?? ''),
      cafeRequestErasure: eraseApplicantStatements(db, user?.id ?? ''),
      orderAlertErasure: [...eraseOrderAlertNamesStatements(db, user?.id ?? ''), endOrderReadyAlertsStatement(db, user?.id ?? '')],
      stampErasure: eraseStampsStatements(db, user?.id ?? '', new Date()),
      orderPlacers: placersOf(db, user?.id ?? ''),
      requestId: context.event.context.requestId as string | undefined,
    })
    // An unanswered question about this browser's guest orders ends with the account (D317).
    const guest = await guestProofOf(context.event)
    if (guest) await db.batch([endGuestSessionsStatement(db, guest.guestId)])
    await forgetGuestProof(context.event)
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

  /** A new temporary password, returned once. The super admin confirms their own password first (D246). */
  temporaryPassword: api.platform.accounts.temporaryPassword
    .use(platform({ account: ['reset-password'] }))
    .use(confirmed())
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
 * never fails the check. Of the cafe's plan it says only which paid features are in it (D328).
 */
export const counterSessionProcedures = api.counter.session.router({
  get: api.counter.session.get.handler(async ({ context }) => {
    const event = context.event
    const tenant = await requireTenant(event)
    const { user } = await workspaceSession(event)
    const db = useDb()
    const session = await counterSession(db, user, tenant.id)
    await recordWorkspaceVisit(db, tenant.id, user!.id).catch(error => log('warn', 'Workspace visit not recorded', { error }, event))
    const { features } = await sessionPlan(db, tenant.id)
    return { ...session, plan: { features } }
  }),
})

/**
 * The admin app's session check (D52): who is signed in, what they may do, and whether they must
 * change a temporary password first; the only admin procedure that answers while one is in place.
 * A super admin on a support visit gets a read-only session (P5, D193); an owner sees until when
 * platform support is allowed. A day from sign-in at most (D243). Records the owner's visit for the
 * Staff page's "Last active here" (D248); a support visit isn't one. The plan joins here: plans
 * knows no other feature, and the services stay about who is asking (D328).
 */
export const adminSessionProcedures = api.admin.session.router({
  get: api.admin.session.get.handler(async ({ context }) => {
    const event = context.event
    const tenant = await requireTenant(event)
    const { user } = await workspaceSession(event)
    const db = useDb()
    try {
      const session = await adminSession(db, user, tenant.id)
      await recordWorkspaceVisit(db, tenant.id, user!.id).catch(error => log('warn', 'Workspace visit not recorded', { error }, event))
      return { ...session, supportAllowedUntil: (await tenantSupport(db, tenant.id))?.expiresAt ?? null, plan: await sessionPlan(db, tenant.id) }
    }
    catch (error) {
      if ((error as { statusCode?: number }).statusCode !== 403 || tenant.paused) throw error
      const support = await supportSession(db, await supportRequestOf(event, tenant.id))
      if (!support) throw error
      return { ...support, plan: await sessionPlan(db, tenant.id) }
    }
  }),
})

const userIdOf = (event: H3Event) => readIdParam(event, 'userId', 'This staff member')

/** The cafe's staff (D49). Giving someone admin access asks for the password again (D246). */
export const adminStaffProcedures = api.admin.staff.router({
  list: api.admin.staff.list
    .use(admin({ staff: ['read'] }))
    .handler(({ context, input: { slug: _slug, ...query } }) => listStaff(useDb(), context.actor, query)),

  get: api.admin.staff.get
    .use(admin({ staff: ['read'] }))
    .handler(({ context }) => getStaffMember(useDb(), context.actor, userIdOf(context.event))),

  /** Admin access asks first (D246); a branch role alone doesn't. */
  create: api.admin.staff.create
    .use(admin({ staff: ['create'] }))
    .use(idempotencyKey())
    .handler(async ({ context, input: { slug: _slug, ...input } }) => {
      if (input.admin) await requireConfirmation(context.event)
      return createStaff(useDb(), context.actor, input, context.idempotencyKey)
    }),

  /** Asks only when it makes someone an admin who isn't one: the service knows who is (D246). */
  update: api.admin.staff.update
    .use(admin({ staff: ['update'] }))
    .handler(({ context, input: { slug: _s, userId: _u, ...input } }) =>
      updateStaffAccess(useDb(), context.actor, userIdOf(context.event), input, { confirmAdminGrant: () => requireConfirmation(context.event) })),

  disable: api.admin.staff.disable
    .use(admin({ staff: ['disable'] }))
    .handler(async ({ context, input: { slug: _s, userId: _u, ...input } }) => {
      await disableStaff(useDb(), context.actor, userIdOf(context.event), input)
    }),

  resetPassword: api.admin.staff.resetPassword
    .use(admin({ staff: ['reset-password'] }))
    .use(confirmed())
    .handler(({ context, input: { slug: _s, userId: _u, ...input } }) => resetStaffPassword(useDb(), context.actor, userIdOf(context.event), input)),
})
