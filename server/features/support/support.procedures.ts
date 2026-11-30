import { admin, api, platform } from '#server/orpc/base'
import { allowSupport, closeSupportVisits, endSupport, endSupportVisit, getCafeSupport, openSupportVisit } from '#server/features/support'

/** A super admin's support visit to a cafe (P5, D193), bound to the session that opened it. */
export const platformSupportProcedures = api.platform.support.router({
  /** After a fresh code from the super admin's authenticator app, checked by Better Auth against this session. */
  open: api.platform.support.open
    .use(platform({ support: ['open'] }))
    .handler(async ({ context, input }) => {
      const event = context.event
      const tenantId = readIdParam(event, 'tenantId', 'The cafe')
      const { sessionId } = await supportRequestOf(event, tenantId)
      if (!sessionId) throw createError({ statusCode: 401 })
      const verifyCode = () => serverAuth(event).api.verifyTOTP({ headers: event.headers, body: { code: input.code } }).then(() => true, () => false)
      const { visitId, ...opened } = await openSupportVisit(useDb(), { ...context.actor, sessionId }, tenantId, verifyCode)
      // The cafe's Telegram chats hear about it (D193); the browser only needs where to go.
      alertSupportOpened(event, tenantId, { visitId, userId: context.actor.userId, expiresAt: opened.expiresAt })
      return opened
    }),

  /** Leaves the cafe: closes this session's support visits there. */
  close: api.platform.support.close
    .use(platform({ support: ['open'] }))
    .handler(async ({ context }) => {
      const tenantId = readIdParam(context.event, 'tenantId', 'The cafe')
      const { sessionId } = await supportRequestOf(context.event, tenantId)
      if (sessionId) await closeSupportVisits(useDb(), { ...context.actor, sessionId }, tenantId)
      return { closed: true as const }
    }),
})

/** The owner allows, sees and ends platform support (P5, D193): `support:grant`, never a support visit's. */
export const adminSupportProcedures = api.admin.support.router({
  get: api.admin.support.get
    .use(admin({ support: ['grant'] }))
    .handler(({ context }) => getCafeSupport(useDb(), context.actor.tenantId)),

  allow: api.admin.support.allow
    .use(admin({ support: ['grant'] }))
    .handler(({ context }) => allowSupport(useDb(), context.actor)),

  end: api.admin.support.end
    .use(admin({ support: ['grant'] }))
    .handler(({ context }) => endSupport(useDb(), context.actor, readIdParam(context.event, 'grantId', 'This support access'))),

  /** One platform visit shut out now; the access and other visits stay. */
  endVisit: api.admin.support.endVisit
    .use(admin({ support: ['grant'] }))
    .handler(({ context }) => endSupportVisit(useDb(), context.actor, readIdParam(context.event, 'visitId', 'This visit'))),
})
